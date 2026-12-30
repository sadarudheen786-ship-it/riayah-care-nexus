-- RiayahOS, step 4 (reviews and reputation): asking for a review at the right time, the
-- warning before a bad review, and the review library.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, after 0025. Safe to run more than once.
-- Nothing here writes to a patient or moves a lead. No review or rating is deleted.

DO $$
BEGIN
  IF to_regclass('public.content_posts') IS NULL THEN
    RAISE EXCEPTION 'Apply 0025_marketing.sql first, then this file.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. One more group of settings: our review links, and how many days to wait.
-- ---------------------------------------------------------------------------
ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_key_check;
ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_key_check
  CHECK (key IN ('ads', 'calls', 'insights', 'first_reply', 'reviews'));

-- ---------------------------------------------------------------------------
-- 2. The warning: a patient who is angry, complains or gave a low rating. One row for
--    each message, closed only with a note.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.complaint_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  -- As in urgent_alerts: "c:<communication>" or "m:<message>"; "p:<rating>" and
  -- "f:<feedback>" for what staff wrote down.
  message_key TEXT NOT NULL CHECK (length(message_key) <= 100),
  message_at TIMESTAMPTZ NOT NULL,
  reasons TEXT[] NOT NULL CHECK (
    cardinality(reasons) > 0 AND reasons <@ ARRAY['rating', 'angry', 'words']),
  -- What was found, in English, e.g. "refund".
  words TEXT[] NOT NULL DEFAULT '{}',
  message TEXT CHECK (length(message) <= 2000),
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  pulse_id UUID REFERENCES public.satisfaction_pulses(id) ON DELETE SET NULL,
  email_status TEXT NOT NULL DEFAULT 'waiting' CHECK (email_status IN ('waiting', 'sent', 'skipped')),
  emailed_at TIMESTAMPTZ,
  handled_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  handled_at TIMESTAMPTZ,
  handled_note TEXT CHECK (length(handled_note) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (case_id, message_key),
  CHECK (handled_at IS NULL OR btrim(coalesce(handled_note, '')) <> '')
);
CREATE INDEX IF NOT EXISTS complaint_alerts_open_idx ON public.complaint_alerts (case_id)
  WHERE handled_at IS NULL;

-- True when the message is new. A second sign in the same message joins the first one.
CREATE OR REPLACE FUNCTION public.raise_complaint(
  p_case_id UUID, p_key TEXT, p_at TIMESTAMPTZ, p_reason TEXT, p_words TEXT[],
  p_message TEXT, p_rating INTEGER DEFAULT NULL, p_pulse_id UUID DEFAULT NULL
) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.complaint_alerts
    (case_id, message_key, message_at, reasons, words, message, rating, pulse_id)
  VALUES (p_case_id, p_key, p_at, ARRAY[p_reason], coalesce(p_words, '{}'),
    nullif(btrim(left(p_message, 2000)), ''), p_rating, p_pulse_id)
  ON CONFLICT (case_id, message_key) DO NOTHING;
  IF FOUND THEN
    PERFORM private.log_case(p_case_id, 'complaint_event', jsonb_strip_nulls(jsonb_build_object(
      'event', 'raised', 'reason', p_reason, 'words', to_jsonb(p_words), 'rating', p_rating)), NULL);
    RETURN true;
  END IF;
  UPDATE public.complaint_alerts a
  SET reasons = a.reasons || p_reason, words = a.words || coalesce(p_words, '{}'),
    rating = coalesce(a.rating, p_rating), pulse_id = coalesce(a.pulse_id, p_pulse_id)
  WHERE a.case_id = p_case_id AND a.message_key = p_key AND a.handled_at IS NULL
    AND NOT p_reason = ANY (a.reasons);
  RETURN false;
END;
$$;

-- Closes everything the reader saw, and the low ratings that belong to it.
CREATE OR REPLACE FUNCTION public.close_complaints(
  p_case_id UUID, p_until TIMESTAMPTZ, p_note TEXT, p_by UUID
) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_note TEXT := btrim(left(coalesce(p_note, ''), 500));
  v_pulses UUID[];
  v_count INTEGER;
BEGIN
  IF v_note = '' THEN RAISE EXCEPTION 'Write a short note about what was done.'; END IF;
  WITH closed AS (
    UPDATE public.complaint_alerts
    SET handled_at = now(), handled_by = p_by, handled_note = v_note
    WHERE case_id = p_case_id AND handled_at IS NULL AND message_at <= p_until
    RETURNING pulse_id
  ) SELECT count(*), array_agg(pulse_id) FILTER (WHERE pulse_id IS NOT NULL)
    INTO v_count, v_pulses FROM closed;
  IF v_count = 0 THEN RETURN 0; END IF;
  UPDATE public.satisfaction_pulses
  SET handled_at = now(), handled_by = p_by, handled_note = v_note
  WHERE id = ANY (v_pulses) AND handled_at IS NULL;
  PERFORM private.log_case(p_case_id, 'complaint_event',
    jsonb_build_object('event', 'closed', 'note', v_note), p_by);
  RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Asking for a review.
-- ---------------------------------------------------------------------------
-- What staff know about one patient: the day of coming home, and the review they saw.
CREATE TABLE IF NOT EXISTS public.case_reviews (
  case_id UUID PRIMARY KEY REFERENCES public.cases(id) ON DELETE CASCADE,
  -- Empty: the day the lead reached "Aftercare follow-up" counts.
  home_on DATE,
  posted_on TEXT CHECK (posted_on IN ('google', 'facebook', 'other')),
  posted_at TIMESTAMPTZ,
  posted_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((posted_on IS NULL) = (posted_at IS NULL))
);

-- Each message at most once: the request, one for the companion, and one reminder.
CREATE TABLE IF NOT EXISTS public.review_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('request', 'companion', 'reminder')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'skipped')),
  busy_since TIMESTAMPTZ,
  -- As it was approved. Empty while it is a draft: its words are in the app.
  text_ar TEXT CHECK (length(text_ar) <= 4000),
  method TEXT CHECK (method IN ('whatsapp', 'phone')),
  decided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (case_id, kind),
  CHECK (status = 'draft' OR decided_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS review_requests_draft_idx ON public.review_requests (created_at)
  WHERE status = 'draft';

CREATE OR REPLACE FUNCTION private.back_home_on(p_case UUID)
RETURNS DATE LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(
    (SELECT r.home_on FROM public.case_reviews r WHERE r.case_id = p_case),
    (SELECT (max(a.created_at) AT TIME ZONE 'Asia/Kolkata')::DATE FROM public.ai_intake_audit a
     WHERE a.case_id = p_case AND a.action = 'stage_change'
       AND a.human_change ->> 'to' = 'follow_up'),
    (SELECT (max(a.created_at) AT TIME ZONE 'Asia/Kolkata')::DATE FROM public.ai_intake_audit a
     WHERE a.case_id = p_case AND a.action = 'stage_change'
       AND a.human_change ->> 'to' = 'closed'))
$$;

-- Why this patient may not be asked for a review, or nothing when it is fine.
CREATE OR REPLACE FUNCTION private.review_block(p_case UUID)
RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_case public.cases%ROWTYPE;
  v_rating INTEGER;
  -- All leads of this patient: after a finished journey, a message opens a new one.
  v_all UUID[];
BEGIN
  SELECT * INTO v_case FROM public.cases WHERE id = p_case AND deleted_at IS NULL;
  IF NOT FOUND OR v_case.status::TEXT IN ('lost', 'cancelled') THEN RETURN 'lost'; END IF;
  IF private.journey_step(v_case.workflow_stage) < 16 THEN RETURN 'stage'; END IF;
  IF EXISTS (SELECT 1 FROM public.case_reviews r WHERE r.case_id = p_case AND r.posted_at IS NOT NULL)
  THEN RETURN 'posted'; END IF;
  SELECT array_agg(c.id) INTO v_all FROM public.cases c
  WHERE c.id = p_case OR (c.person_id = v_case.person_id AND c.deleted_at IS NULL);
  IF EXISTS (SELECT 1 FROM public.complaint_alerts c WHERE c.case_id = ANY (v_all) AND c.handled_at IS NULL)
    OR EXISTS (SELECT 1 FROM public.satisfaction_pulses s
               WHERE s.case_id = ANY (v_all) AND s.rating <= 3 AND s.handled_at IS NULL)
  THEN RETURN 'open_complaint'; END IF;
  -- Somebody with an urgent medical message is not asked for a favour.
  IF EXISTS (SELECT 1 FROM public.urgent_alerts u WHERE u.case_id = ANY (v_all) AND u.handled_at IS NULL)
  THEN RETURN 'urgent'; END IF;
  SELECT x.rating INTO v_rating FROM (
    SELECT s.rating, s.rated_at AS at FROM public.satisfaction_pulses s
    WHERE s.case_id = ANY (v_all) AND s.rating IS NOT NULL
    UNION ALL
    SELECT f.rating, f.created_at FROM public.case_feedback f
    WHERE f.case_id = ANY (v_all) AND f.rating IS NOT NULL
  ) x ORDER BY x.at DESC LIMIT 1;
  IF v_rating <= 3 THEN RETURN 'low_rating'; END IF;
  -- Without a rating, a complaint that was solved still counts.
  IF v_rating IS NULL AND EXISTS (SELECT 1 FROM public.complaint_alerts c WHERE c.case_id = ANY (v_all))
  THEN RETURN 'complaint'; END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_state(p_case_id UUID)
RETURNS TABLE (block TEXT, home_on DATE)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.review_block(p_case_id), private.back_home_on(p_case_id)
$$;

-- The timed job: takes back drafts that may not be sent any more, and prepares new ones.
-- A patient who came home more than 90 days ago is not asked out of the blue.
CREATE OR REPLACE FUNCTION public.draft_review_requests(p_days INTEGER)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::DATE;
  v_new INTEGER;
  v_reminders INTEGER;
BEGIN
  DELETE FROM public.review_requests r
  WHERE r.status = 'draft' AND r.busy_since IS NULL AND private.review_block(r.case_id) IS NOT NULL;

  WITH home AS MATERIALIZED (
    SELECT c.id, c.person_id, private.back_home_on(c.id) AS home_on
    FROM public.cases c
    WHERE c.workflow_stage IN ('follow_up', 'closed') AND c.deleted_at IS NULL
      AND NOT coalesce(c.is_demo, false)
  ), ready AS MATERIALIZED (
    SELECT h.id, h.person_id FROM home h
    WHERE h.home_on BETWEEN v_today - 90 AND v_today - greatest(p_days, 0)
      AND private.review_block(h.id) IS NULL
  )
  INSERT INTO public.review_requests (case_id, kind)
  SELECT r.id, 'request' FROM ready r
  UNION ALL
  SELECT r.id, 'companion' FROM ready r JOIN public.persons p ON p.id = r.person_id
  WHERE length(regexp_replace(coalesce(p.emergency_contact_phone, ''), '\D', '', 'g')) >= 8
    AND NOT EXISTS (SELECT 1 FROM public.review_requests x
                    WHERE x.case_id = r.id AND x.kind = 'request' AND x.status = 'skipped')
  ON CONFLICT (case_id, kind) DO NOTHING;
  GET DIAGNOSTICS v_new = ROW_COUNT;

  INSERT INTO public.review_requests (case_id, kind)
  SELECT r.case_id, 'reminder' FROM public.review_requests r
  WHERE r.kind = 'request' AND r.status = 'sent'
    AND r.decided_at BETWEEN now() - interval '30 days' AND now() - interval '7 days'
    AND private.review_block(r.case_id) IS NULL
  ON CONFLICT (case_id, kind) DO NOTHING;
  GET DIAGNOSTICS v_reminders = ROW_COUNT;
  RETURN v_new + v_reminders;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. The review library: patient_reviews also takes Google reviews and videos, with tags
--    and with how the patient agreed. Only an approved one may be used.
-- ---------------------------------------------------------------------------
ALTER TABLE public.patient_reviews
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'text',
  ADD COLUMN IF NOT EXISTS case_id UUID REFERENCES public.cases(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS hospital_id UUID REFERENCES public.hospitals(id) ON DELETE SET NULL,
  -- In English, for the filter; country_ar is the same for patients.
  ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT '',
  -- The language it was written or spoken in.
  ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'ar',
  ADD COLUMN IF NOT EXISTS text_en TEXT,
  ADD COLUMN IF NOT EXISTS link TEXT,
  ADD COLUMN IF NOT EXISTS consent_method TEXT,
  ADD COLUMN IF NOT EXISTS consent_note TEXT,
  -- The patient also agreed to the name or the face, not only to the words.
  ADD COLUMN IF NOT EXISTS name_agreed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS person_name TEXT,
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.patient_reviews
  ALTER COLUMN feedback_id DROP NOT NULL,
  ALTER COLUMN text_ar DROP NOT NULL,
  ALTER COLUMN patient_agreed SET DEFAULT false,
  ALTER COLUMN approved_at DROP NOT NULL,
  ALTER COLUMN approved_at DROP DEFAULT,
  DROP CONSTRAINT IF EXISTS patient_reviews_text_ar_check,
  DROP CONSTRAINT IF EXISTS patient_reviews_patient_agreed_check,
  DROP CONSTRAINT IF EXISTS patient_reviews_words_check,
  DROP CONSTRAINT IF EXISTS patient_reviews_tags_check,
  DROP CONSTRAINT IF EXISTS patient_reviews_approved_check,
  DROP CONSTRAINT IF EXISTS patient_reviews_name_check;
ALTER TABLE public.patient_reviews
  ADD CONSTRAINT patient_reviews_words_check CHECK (
    (text_ar IS NULL OR (btrim(text_ar) <> '' AND length(text_ar) <= 2000))
    AND (text_en IS NULL OR (btrim(text_en) <> '' AND length(text_en) <= 2000))
    AND (link IS NULL OR (link ~ '^https://' AND length(link) <= 500))
    AND CASE kind WHEN 'video' THEN link IS NOT NULL
      ELSE text_ar IS NOT NULL OR text_en IS NOT NULL END),
  ADD CONSTRAINT patient_reviews_tags_check CHECK (
    kind IN ('text', 'google', 'video') AND language IN ('ar', 'en', 'other')
    AND length(country) <= 60
    AND (consent_method IS NULL OR (consent_method IN ('message', 'form', 'phone')
      AND btrim(coalesce(consent_note, '')) <> '' AND length(consent_note) <= 500))),
  ADD CONSTRAINT patient_reviews_approved_check CHECK (approved_at IS NULL OR patient_agreed),
  -- No name or face without the recorded consent.
  ADD CONSTRAINT patient_reviews_name_check CHECK (
    (NOT name_agreed OR (patient_agreed AND consent_method IS NOT NULL))
    AND (person_name IS NULL OR (name_agreed AND length(person_name) <= 100)));
CREATE INDEX IF NOT EXISTS patient_reviews_case_idx ON public.patient_reviews (case_id);

-- The tags of the reviews that were approved before.
UPDATE public.patient_reviews r
SET case_id = f.case_id,
  hospital_id = (SELECT h.hospital_id FROM public.case_hospital_ids h
                 WHERE h.case_id = f.case_id ORDER BY h.created_at DESC LIMIT 1),
  country = coalesce((SELECT v.en FROM (VALUES
    ('عمان', 'Oman'), ('الامارات', 'UAE'), ('السعوديه', 'Saudi Arabia'), ('الكويت', 'Kuwait'),
    ('قطر', 'Qatar'), ('البحرين', 'Bahrain')) AS v(ar, en)
    WHERE v.ar = translate(regexp_replace(r.country_ar, '[\u064b-\u0652\s]', '', 'g'), 'أإآة', 'اااه')), '')
FROM public.case_feedback f
WHERE f.id = r.feedback_id AND r.case_id IS NULL;

-- A post of the content calendar that shows a review. No foreign key on purpose: a post
-- whose review left the library must not look like a post without one.
ALTER TABLE public.content_posts ADD COLUMN IF NOT EXISTS review_id UUID;

CREATE OR REPLACE FUNCTION private.on_review_changed()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.approved_at IS NULL OR NEW.text_ar IS DISTINCT FROM OLD.text_ar
    OR NEW.person_name IS DISTINCT FROM OLD.person_name THEN
    -- It has to be looked at again before it is posted.
    UPDATE public.content_posts
    SET status = 'draft', approved_by = NULL, approved_at = NULL, updated_at = now()
    WHERE review_id = OLD.id AND status = 'approved';
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS on_review_changed ON public.patient_reviews;
CREATE TRIGGER on_review_changed AFTER UPDATE OR DELETE ON public.patient_reviews
  FOR EACH ROW EXECUTE FUNCTION private.on_review_changed();

-- ---------------------------------------------------------------------------
-- 5. Who may do what: staff read, the library is for admins, and only the server writes.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  f REGPROCEDURE;
BEGIN
  FOREACH t IN ARRAY ARRAY['complaint_alerts', 'case_reviews', 'review_requests'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS "Staff read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Staff read" ON public.%I FOR SELECT TO authenticated '
      || 'USING (private.is_staff(auth.uid()))', t);
  END LOOP;
  DROP POLICY IF EXISTS "Staff read" ON public.patient_reviews;
  DROP POLICY IF EXISTS "Admins read" ON public.patient_reviews;
  CREATE POLICY "Admins read" ON public.patient_reviews FOR SELECT TO authenticated
    USING (private.has_role(auth.uid(), 'admin'::public.app_role));

  FOR f IN SELECT p.oid::REGPROCEDURE FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'private'::REGNAMESPACE
      AND p.proname IN ('back_home_on', 'review_block', 'on_review_changed')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
  FOR f IN SELECT p.oid::REGPROCEDURE FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'public'::REGNAMESPACE
      AND p.proname IN ('raise_complaint', 'close_complaints', 'review_state', 'draft_review_requests')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END;
$$;

-- Let the API see everything new at once.
NOTIFY pgrst, 'reload schema';

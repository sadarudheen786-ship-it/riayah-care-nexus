-- RiayahOS, step 3 (marketing): the public page for a free second opinion, and the content
-- calendar.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, after 0024. Safe to run more than once.
-- Nothing here writes to a patient, moves a lead or deletes data.

DO $$
BEGIN
  IF to_regclass('public.report_consents') IS NULL THEN
    RAISE EXCEPTION 'Apply 0024_quality_and_consent.sql first, then this file.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. The page is a source of its own. The lead's first message says so by itself; this lets
--    staff also choose it by hand.
-- ---------------------------------------------------------------------------
ALTER TABLE public.cases DROP CONSTRAINT IF EXISTS cases_source_set_check;
ALTER TABLE public.cases ADD CONSTRAINT cases_source_set_check CHECK (source_set IS NULL
  OR source_set IN ('ad', 'second_opinion_page', 'organic', 'website', 'referral'));

-- ---------------------------------------------------------------------------
-- 2. Consent by the checkbox in the form.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  c TEXT;
BEGIN
  -- The two rules about the method, whatever they are called.
  FOR c IN SELECT conname FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.report_consents'::REGCLASS AND contype = 'c'
      AND pg_catalog.pg_get_constraintdef(oid) LIKE '%method%'
  LOOP
    EXECUTE format('ALTER TABLE public.report_consents DROP CONSTRAINT %I', c);
  END LOOP;
END;
$$;
ALTER TABLE public.report_consents
  ADD CONSTRAINT report_consents_method_check CHECK (method IN ('whatsapp', 'phone', 'form')),
  ADD CONSTRAINT report_consents_proof_check CHECK (given_at IS NULL
    OR (method IN ('whatsapp', 'form') AND btrim(coalesce(words, '')) <> '')
    OR (method = 'phone' AND btrim(coalesce(note, '')) <> ''));

-- The proof: the text above the checkbox word for word, the words beside the checkbox, and
-- the form itself. False when the consent is there already.
CREATE OR REPLACE FUNCTION public.record_form_consent(
  p_case_id UUID, p_communication_id UUID, p_text TEXT, p_words TEXT
) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF btrim(coalesce(p_text, '')) = '' OR btrim(coalesce(p_words, '')) = '' THEN
    RAISE EXCEPTION 'The text of the consent is missing.';
  END IF;
  INSERT INTO public.report_consents
    (case_id, asked_at, asked_text, given_at, method, communication_id, words)
  VALUES (p_case_id, clock_timestamp(), left(p_text, 2000), clock_timestamp(), 'form',
    p_communication_id, left(p_words, 500))
  ON CONFLICT (case_id) DO UPDATE
    SET asked_at = excluded.asked_at, asked_text = excluded.asked_text, asked_by = NULL,
      given_at = excluded.given_at, method = excluded.method, words = excluded.words, note = NULL,
      communication_id = excluded.communication_id, recorded_by = NULL
    WHERE public.report_consents.given_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM private.log_case(p_case_id, 'consent_event',
    jsonb_build_object('event', 'given', 'method', 'form', 'words', left(p_words, 500)), NULL);
  PERFORM private.advance_case(p_case_id, NULL);
  RETURN true;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. How often the public form was sent. The keys are scrambled: no phone or address is kept.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.form_hits (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key TEXT NOT NULL CHECK (length(key) <= 100),
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS form_hits_idx ON public.form_hits (key, at);

-- True, and counted, while there were fewer than p_limit in the last p_minutes.
CREATE OR REPLACE FUNCTION public.take_form_hit(p_key TEXT, p_limit INTEGER, p_minutes INTEGER)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_key, 25));
  DELETE FROM public.form_hits WHERE at < now() - interval '2 days';
  IF (SELECT count(*) FROM public.form_hits h
      WHERE h.key = p_key AND h.at > now() - make_interval(mins => p_minutes)) >= p_limit THEN
    RETURN false;
  END IF;
  INSERT INTO public.form_hits (key) VALUES (p_key);
  RETURN true;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. The content calendar: five posts a week. Only an admin approves; nothing is posted by
--    RiayahOS itself.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.content_weeks (
  week_start DATE PRIMARY KEY CHECK (extract(isodow FROM week_start) = 1),
  -- The posts that still have to be written, and how often the first one was tried.
  todo INTEGER[] NOT NULL DEFAULT '{1,2,3,4,5}',
  tries INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  note TEXT CHECK (length(note) <= 500),
  -- Empty for the Monday run.
  started_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.content_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  week_start DATE NOT NULL REFERENCES public.content_weeks(week_start) ON DELETE CASCADE,
  slot INTEGER NOT NULL CHECK (slot BETWEEN 1 AND 5),
  kind TEXT NOT NULL CHECK (kind IN ('reel', 'image', 'story')),
  platform TEXT NOT NULL CHECK (platform IN ('instagram', 'snapchat', 'tiktok')),
  -- The suggested day, and the time in the Gulf (UTC+4).
  post_on DATE NOT NULL,
  post_time TEXT NOT NULL CHECK (post_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  topic TEXT NOT NULL,
  question_ar TEXT NOT NULL CHECK (length(question_ar) <= 300),
  question_en TEXT NOT NULL CHECK (length(question_en) <= 300),
  caption_ar TEXT NOT NULL CHECK (length(caption_ar) <= 2200),
  caption_en TEXT NOT NULL CHECK (length(caption_en) <= 2200),
  visual TEXT NOT NULL CHECK (length(visual) <= 1000),
  hashtags TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(hashtags) <= 12),
  -- A reel: [{"show", "ar", "en"}]. A story: the question on the sticker.
  scenes JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(scenes) = 'array'),
  sticker_ar TEXT CHECK (length(sticker_ar) <= 200),
  sticker_en TEXT CHECK (length(sticker_en) <= 200),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'posted', 'skipped')),
  approved_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  posted_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  posted_at TIMESTAMPTZ,
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (week_start, slot),
  CHECK (post_on BETWEEN week_start AND week_start + 6),
  CHECK (status NOT IN ('approved', 'posted') OR approved_at IS NOT NULL)
);

-- ---------------------------------------------------------------------------
-- 5. Who may do what: staff read the calendar, and only the server writes.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  f REGPROCEDURE;
BEGIN
  FOREACH t IN ARRAY ARRAY['form_hits', 'content_weeks', 'content_posts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['content_weeks', 'content_posts'] LOOP
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS "Staff read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Staff read" ON public.%I FOR SELECT TO authenticated '
      || 'USING (private.is_staff(auth.uid()))', t);
  END LOOP;
  FOR f IN SELECT p.oid::REGPROCEDURE FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'public'::REGNAMESPACE
      AND p.proname IN ('record_form_consent', 'take_form_hit')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END;
$$;

-- Let the API see everything new at once.
NOTIFY pgrst, 'reload schema';

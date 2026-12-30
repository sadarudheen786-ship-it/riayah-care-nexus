-- RiayahOS, step 5 (patient care and operations): the arrival day, the emergency alert at
-- night, the discharge summary in simple Arabic, the discharge checklist and the daily
-- handover.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, after 0026. Safe to run more than once.
-- Nothing here writes to a patient. No lead is moved and nothing is deleted.

DO $$
BEGIN
  IF to_regclass('public.review_requests') IS NULL THEN
    RAISE EXCEPTION 'Apply 0026_reviews.sql first, then this file.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. New kinds of files, one more group of settings, and the hospital's emergency number.
-- ---------------------------------------------------------------------------
ALTER TYPE public.document_type ADD VALUE IF NOT EXISTS 'report_copies';
ALTER TYPE public.document_type ADD VALUE IF NOT EXISTS 'fit_to_fly_certificate';
ALTER TYPE public.document_type ADD VALUE IF NOT EXISTS 'medical_leave_letter';
ALTER TYPE public.document_type ADD VALUE IF NOT EXISTS 'companion_letter';

ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_key_check;
ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_key_check
  CHECK (key IN ('ads', 'calls', 'insights', 'first_reply', 'reviews', 'emergency'));

ALTER TABLE public.hospitals ADD COLUMN IF NOT EXISTS emergency_phone TEXT;

-- ---------------------------------------------------------------------------
-- 2. The arrival day: one plan for each lead, with the message to the patient.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.arrival_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL UNIQUE REFERENCES public.cases(id) ON DELETE CASCADE,
  driver_name TEXT,
  driver_phone TEXT,
  car TEXT,
  meeting_point TEXT,
  flight_number TEXT,
  visit_on DATE,
  -- Only when staff chose it: else it is the hospital that has the patient's number.
  hospital_id UUID REFERENCES public.hospitals(id) ON DELETE SET NULL,
  sim_ready BOOLEAN NOT NULL DEFAULT false,
  -- What the hospital was told: "date|flight|visit". Something else goes out as an update.
  informed_key TEXT,
  informed_at TIMESTAMPTZ,
  informed_hospital TEXT,
  -- The message to the patient, decided by staff.
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'skipped')),
  text_ar TEXT,
  method TEXT CHECK (method IN ('whatsapp', 'phone')),
  busy_since TIMESTAMPTZ,
  decided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 3. The emergency alert at night: rings the owner until somebody pressed "I'm on it".
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.night_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  words TEXT[] NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  last_attempt_at TIMESTAMPTZ,
  -- How the last try went out, in words for the admin.
  last_result TEXT,
  -- The fixed text that the patient got.
  patient_text TEXT,
  patient_text_at TIMESTAMPTZ,
  acked_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  acked_at TIMESTAMPTZ,
  -- Nobody pressed it, and a later message rings again in a row of its own.
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Five messages in one night ring once, not five times.
CREATE UNIQUE INDEX IF NOT EXISTS night_alerts_one_open_idx ON public.night_alerts (case_id)
  WHERE acked_at IS NULL AND closed_at IS NULL;

-- ---------------------------------------------------------------------------
-- 4. The discharge summary in simple Arabic: one for each uploaded file.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.discharge_translations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  document_id UUID NOT NULL UNIQUE REFERENCES public.documents(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'working', 'draft', 'failed', 'sent', 'skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ,
  -- Why there is no translation, in words for staff.
  note TEXT,
  -- Each line as written, with its Arabic.
  reading JSONB,
  text_ar TEXT,
  model TEXT,
  method TEXT CHECK (method IN ('whatsapp', 'phone')),
  busy_since TIMESTAMPTZ,
  decided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status <> 'draft' OR reading IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS discharge_translations_case_idx
  ON public.discharge_translations (case_id);

CREATE OR REPLACE FUNCTION private.on_discharge_summary()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.case_id IS NOT NULL AND NEW.document_type::TEXT = 'discharge_summary' THEN
    INSERT INTO public.discharge_translations (case_id, document_id)
    VALUES (NEW.case_id, NEW.id) ON CONFLICT (document_id) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS on_discharge_summary ON public.documents;
CREATE TRIGGER on_discharge_summary AFTER INSERT ON public.documents
  FOR EACH ROW EXECUTE FUNCTION private.on_discharge_summary();

-- Patients who are in hospital or just discharged today need one as well.
INSERT INTO public.discharge_translations (case_id, document_id)
SELECT d.case_id, d.id FROM public.documents d JOIN public.cases c ON c.id = d.case_id
WHERE d.document_type::TEXT = 'discharge_summary' AND d.deleted_at IS NULL
  AND c.deleted_at IS NULL AND private.journey_step(c.workflow_stage) IN (14, 15)
ON CONFLICT (document_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 5. The discharge checklist. Files tick their own line; the rest staff tick with a note.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.discharge_checks (
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  item TEXT NOT NULL CHECK (item IN ('bill_settled', 'report_copies', 'fit_to_fly',
    'medical_leave', 'companion_letter', 'medicines_explained', 'follow_up_date')),
  -- "requested": the patient asked for the letter, or flies home on on_date.
  state TEXT NOT NULL CHECK (state IN ('done', 'requested', 'not_needed')),
  note TEXT,
  on_date DATE,
  done_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  done_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, item)
);

-- p_since: when the lead reached "Discharged".
CREATE OR REPLACE FUNCTION private.discharge_items(p_case UUID, p_since TIMESTAMPTZ)
RETURNS TABLE (item TEXT, state TEXT, by_file BOOLEAN, missing TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH wanted (item, file, place) AS (VALUES
    ('bill_settled', 'final_bill', 1),
    ('report_copies', 'report_copies', 2),
    ('fit_to_fly', 'fit_to_fly_certificate', 3),
    ('medical_leave', 'medical_leave_letter', 4),
    ('companion_letter', 'companion_letter', 5),
    ('medicines_explained', NULL, 6),
    ('follow_up_date', NULL, 7),
    ('translation_sent', NULL, 8)
  ), known AS (
    SELECT w.item, w.place, c.state, c.on_date,
      w.file IS NOT NULL AND private.has_document(p_case, ARRAY[w.file], NULL) AS by_file
    FROM wanted w
    LEFT JOIN public.discharge_checks c ON c.case_id = p_case AND c.item = w.item
  ), judged AS (
    SELECT k.item, k.place, k.by_file, CASE
      WHEN k.by_file THEN NULL
      WHEN k.item = 'bill_settled' AND k.state IS DISTINCT FROM 'done'
        THEN 'the final bill settled (upload it, or tick it with a note)'
      WHEN k.item = 'report_copies' AND k.state IS DISTINCT FROM 'done'
        THEN 'copies of the reports uploaded'
      WHEN k.item = 'fit_to_fly' AND k.state IS NULL
        THEN 'the date of the flight home'
      WHEN k.item = 'fit_to_fly' AND k.state = 'requested'
        AND k.on_date <= (p_since AT TIME ZONE 'Asia/Kolkata')::DATE + 7
        THEN 'the fit-to-fly certificate uploaded (the flight home is within 7 days)'
      WHEN k.item = 'medical_leave' AND k.state = 'requested'
        THEN 'the medical leave letter uploaded'
      WHEN k.item = 'companion_letter' AND k.state = 'requested'
        THEN 'the letter for the companion uploaded'
      WHEN k.item = 'medicines_explained' AND k.state IS DISTINCT FROM 'done'
        THEN 'the medicines explained to the patient'
      WHEN k.item = 'follow_up_date' AND k.on_date IS NULL
        THEN 'the follow-up date'
      -- Every page of the summary is sent or skipped, and at least one is sent.
      WHEN k.item = 'translation_sent' AND NOT coalesce((
          SELECT bool_and(t.status IN ('sent', 'skipped')) AND bool_or(t.status = 'sent')
          FROM public.discharge_translations t JOIN public.documents d ON d.id = t.document_id
          WHERE t.case_id = p_case AND d.deleted_at IS NULL), false)
        THEN 'the discharge summary in Arabic sent to the patient'
      END AS missing,
      NOT k.by_file AND k.item IN ('fit_to_fly', 'medical_leave', 'companion_letter') AS optional
    FROM known k
  )
  SELECT j.item, CASE WHEN j.missing IS NOT NULL THEN 'missing'
    WHEN j.optional THEN 'not_needed' ELSE 'done' END, j.by_file, j.missing
  FROM judged j ORDER BY j.place
$$;

CREATE OR REPLACE FUNCTION public.get_discharge_checklist(p_case_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_since TIMESTAMPTZ;
BEGIN
  IF NOT private.is_staff(auth.uid()) THEN RAISE EXCEPTION 'Staff only.'; END IF;
  SELECT c.stage_changed_at INTO v_since FROM public.cases c
  WHERE c.id = p_case_id AND c.deleted_at IS NULL AND c.workflow_stage = 'discharge';
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN (
    SELECT jsonb_agg(jsonb_build_object(
      'item', i.item, 'state', i.state, 'byFile', i.by_file, 'set', c.state, 'note', c.note,
      'date', c.on_date, 'by', u.full_name, 'at', c.done_at))
    FROM private.discharge_items(p_case_id, v_since) i
    LEFT JOIN public.discharge_checks c ON c.case_id = p_case_id AND c.item = i.item
    LEFT JOIN public.users u ON u.id = c.done_by
  );
END;
$$;

-- p_state NULL takes the tick away.
CREATE OR REPLACE FUNCTION public.set_discharge_item(
  p_case_id UUID, p_item TEXT, p_state TEXT, p_note TEXT DEFAULT NULL, p_on DATE DEFAULT NULL
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by UUID := private.require_staff_case(p_case_id);
  v_note TEXT := nullif(btrim(left(coalesce(p_note, ''), 500)), '');
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::DATE;
BEGIN
  IF p_state IS NULL THEN
    DELETE FROM public.discharge_checks WHERE case_id = p_case_id AND item = p_item;
    IF NOT FOUND THEN RETURN; END IF;
  ELSE
    IF NOT coalesce(CASE p_item
      WHEN 'fit_to_fly' THEN p_state IN ('requested', 'not_needed')
      WHEN 'medical_leave' THEN p_state = 'requested'
      WHEN 'companion_letter' THEN p_state = 'requested'
      ELSE p_state = 'done' END, false) THEN
      RAISE EXCEPTION 'Upload the file: this is then ticked by itself.';
    END IF;
    IF p_item = 'follow_up_date' OR (p_item = 'fit_to_fly' AND p_state = 'requested') THEN
      IF p_on IS NULL OR p_on NOT BETWEEN v_today - 30 AND v_today + 730 THEN
        RAISE EXCEPTION 'Choose the date.';
      END IF;
    ELSIF p_state <> 'requested' AND v_note IS NULL THEN
      RAISE EXCEPTION 'Write a short note: what was done, and when.';
    END IF;
    INSERT INTO public.discharge_checks (case_id, item, state, note, on_date, done_by)
    VALUES (p_case_id, p_item, p_state, v_note, p_on, v_by)
    ON CONFLICT (case_id, item) DO UPDATE SET state = excluded.state, note = excluded.note,
      on_date = excluded.on_date, done_by = excluded.done_by, done_at = now();
  END IF;
  PERFORM private.log_case(p_case_id, 'discharge_item', jsonb_strip_nulls(jsonb_build_object(
    'item', p_item, 'state', coalesce(p_state, 'open'), 'note', v_note, 'date', p_on)), v_by);
  PERFORM private.advance_case(p_case_id, v_by);
END;
$$;

-- The last line of the checklist is ticked when the translation was sent.
CREATE OR REPLACE FUNCTION private.on_translation_decided()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.advance_case(NEW.case_id, NEW.decided_by);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS on_translation_decided ON public.discharge_translations;
CREATE TRIGGER on_translation_decided AFTER UPDATE OF status ON public.discharge_translations
  FOR EACH ROW WHEN (NEW.status IN ('sent', 'skipped') AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION private.on_translation_decided();

-- Messages that are not the follow-up after the discharge: a question for a rating (as in
-- 0024), and now also the fixed emergency text and the translated summary.
CREATE OR REPLACE FUNCTION private.is_rating_question(p_case UUID, p_body TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  -- By its own words, because it can also be sent from the phone and be saved there first.
  SELECT coalesce(p_body, '') ~ 'من (1|١) (إلى|الى) (5|٥)' OR EXISTS (
    SELECT 1 FROM public.satisfaction_pulses s
    WHERE s.case_id = p_case AND btrim(s.text_ar) = btrim(p_body)
  ) OR EXISTS (
    SELECT 1 FROM public.night_alerts n
    WHERE n.case_id = p_case AND btrim(n.patient_text) = btrim(p_body)
  ) OR EXISTS (
    SELECT 1 FROM public.discharge_translations t
    WHERE t.case_id = p_case AND btrim(t.text_ar) = btrim(p_body)
  )
$$;

-- ---------------------------------------------------------------------------
-- 6. The proof for each step, as in 0024, with one change: "Aftercare follow-up" also needs
--    the whole discharge checklist. An admin can still move the lead with a reason, which
--    is saved with what was missing (move_case_stage, 0019).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.missing_proof(
  p_case UUID, p_next INTEGER, p_since TIMESTAMPTZ, p_auto BOOLEAN DEFAULT false
) RETURNS TEXT[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_missing TEXT[] := '{}';
  v_has_uhid BOOLEAN;
BEGIN
  IF p_next IN (11, 12) THEN
    v_has_uhid := EXISTS (
      SELECT 1 FROM public.case_hospital_ids h
      WHERE h.case_id = p_case AND (NOT p_auto OR h.created_at > p_since)
    );
  END IF;

  CASE p_next
  WHEN 2 THEN -- Reports requested: an outgoing message to the patient (emails to hospitals are not).
    IF NOT EXISTS (
      SELECT 1 FROM public.communications c
      WHERE c.case_id = p_case AND c.deleted_at IS NULL AND c.direction = 'outgoing'
        AND c.provider IS DISTINCT FROM 'resend'
    ) AND NOT EXISTS (
      SELECT 1 FROM public.lead_messages m WHERE m.lead_id = p_case AND m.direction = 'outbound'
    ) THEN v_missing := ARRAY['a message sent to the patient']; END IF;

  WHEN 3 THEN -- Reports received
    -- (Every WhatsApp photo is first filed as a report; those count once the AI read one in it.)
    IF NOT EXISTS (
      SELECT 1 FROM public.documents d
      WHERE d.case_id = p_case AND d.deleted_at IS NULL AND d.document_type = 'medical_report'
        AND (d.uploaded_by IS NOT NULL OR d.notes IS DISTINCT FROM 'Received on WhatsApp.')
    ) AND NOT EXISTS (
      SELECT 1 FROM public.document_extractions x
      WHERE x.case_id = p_case AND x.status = 'completed' AND (
        x.processor_key IS DISTINCT FROM 'whatsapp_report_reader'
        OR (x.detected_document_type = 'medical_report'
            AND x.extraction ->> 'contains_medical_information' = 'true')
      )
    ) THEN v_missing := ARRAY['a medical report from the patient']; END IF;

  WHEN 4 THEN -- Medical review
    IF NOT EXISTS (
      SELECT 1 FROM public.report_consents r
      WHERE r.case_id = p_case AND (r.given_at IS NOT NULL OR r.already_sent)
    ) THEN v_missing := v_missing || 'the patient''s consent to share the reports'::TEXT; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.hospital_case_emails e WHERE e.case_id = p_case AND e.status <> 'failed'
    ) THEN v_missing := v_missing || 'the reports sent to a hospital'::TEXT; END IF;

  WHEN 5 THEN -- Hospital plan received
    IF NOT private.has_document(p_case, ARRAY['hospital_opinion'], NULL) AND NOT EXISTS (
      SELECT 1 FROM public.communications c
      WHERE c.case_id = p_case AND c.deleted_at IS NULL AND c.provider = 'resend_inbound'
        AND (
          c.provider_payload ->> 'hospital_case_email_id' IS NOT NULL
          OR EXISTS (
            SELECT 1 FROM public.hospital_case_emails e
            WHERE e.case_id = p_case AND e.status = 'replied'
          )
        )
    ) THEN v_missing := ARRAY['the hospital''s reply, or its estimate uploaded']; END IF;

  WHEN 6 THEN -- Quotation sent
    IF NOT EXISTS (SELECT 1 FROM public.patient_quotation_sends s WHERE s.case_id = p_case)
    THEN v_missing := ARRAY['the quotation sent to the patient (PDF or link)']; END IF;

  WHEN 7 THEN NULL; -- Patient deciding: always follows "Quotation sent".

  WHEN 8 THEN -- Confirmed
    IF NOT EXISTS (
      SELECT 1 FROM public.communications c
      WHERE c.case_id = p_case AND c.deleted_at IS NULL AND c.is_confirmation
    ) AND NOT EXISTS (
      SELECT 1 FROM public.lead_messages m WHERE m.lead_id = p_case AND m.is_confirmation
    ) THEN v_missing := v_missing || 'a patient message marked as confirmation'::TEXT; END IF;
    IF NOT private.has_document(p_case, ARRAY['passport'], NULL)
    THEN v_missing := v_missing || 'a passport copy uploaded'::TEXT; END IF;

  WHEN 9 THEN
    IF NOT private.has_document(p_case, ARRAY['visa_invitation_letter'], NULL)
    THEN v_missing := ARRAY['the visa invitation letter uploaded']; END IF;

  WHEN 10 THEN
    IF NOT private.has_document(p_case, ARRAY['flight_ticket'], NULL)
    THEN v_missing := ARRAY['the flight ticket uploaded']; END IF;

  WHEN 11 THEN -- Arrived in India
    IF NOT v_has_uhid AND NOT EXISTS (
      SELECT 1 FROM public.travel_checklist t
      WHERE t.case_id = p_case AND t.item = 'pickup_confirmed' AND t.done
    ) THEN
      v_missing := ARRAY['airport pickup confirmed on or after the flight date, or a hospital UHID'];
    END IF;

  WHEN 12 THEN
    IF NOT v_has_uhid AND NOT private.has_document(p_case, ARRAY['opd_note', 'hospital_update'], NULL)
    THEN v_missing := ARRAY['an OPD note or hospital update uploaded, or a hospital UHID']; END IF;

  WHEN 13 THEN
    IF NOT private.has_document(p_case, ARRAY['admission_record'], NULL) AND NOT EXISTS (
      SELECT 1 FROM public.case_hospital_ids h WHERE h.case_id = p_case AND h.ip_number IS NOT NULL
    ) THEN v_missing := ARRAY['the hospital''s IP number, or the admission record uploaded']; END IF;

  WHEN 14 THEN -- Surgery / treatment: news from the hospital since the admission
    IF NOT private.has_document(p_case, ARRAY['hospital_update'], p_since) AND NOT EXISTS (
      SELECT 1 FROM public.communications c
      WHERE c.case_id = p_case AND c.deleted_at IS NULL AND c.provider = 'resend_inbound'
        AND c.created_at > p_since
    ) THEN v_missing := ARRAY['a hospital update since the admission (email or file)']; END IF;

  WHEN 15 THEN
    IF NOT private.has_document(p_case, ARRAY['discharge_summary'], NULL)
    THEN v_missing := ARRAY['the discharge summary uploaded']; END IF;

  WHEN 16 THEN -- Aftercare: the discharge checklist, and a message to the patient since the
    -- discharge (not an automatic one)
    v_missing := ARRAY(
      SELECT i.missing FROM private.discharge_items(p_case, p_since) i WHERE i.missing IS NOT NULL
    );
    IF NOT EXISTS (
      SELECT 1 FROM public.communications c
      WHERE c.case_id = p_case AND c.deleted_at IS NULL AND c.direction = 'outgoing'
        AND c.provider IS DISTINCT FROM 'resend' AND c.created_at > p_since
        AND NOT private.is_rating_question(p_case, c.body)
    ) THEN v_missing := v_missing || 'a follow-up message sent since the discharge'::TEXT; END IF;

  WHEN 17 THEN
    IF NOT private.has_document(p_case, ARRAY['final_bill'], NULL)
      AND NOT EXISTS (SELECT 1 FROM public.case_feedback f WHERE f.case_id = p_case)
    THEN v_missing := ARRAY['the final bill uploaded, or the patient''s feedback written down']; END IF;

  ELSE v_missing := ARRAY['nothing: the journey is complete'];
  END CASE;
  RETURN v_missing;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. The handover at 19:00 India time: one for each staff member and day.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.handovers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  for_date DATE NOT NULL,
  -- The staff member's id; "nobody" for patients without a coordinator; "admin" for the
  -- email with everyone's.
  staff_key TEXT NOT NULL,
  staff_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  staff_name TEXT,
  body JSONB NOT NULL,
  email_status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (email_status IN ('waiting', 'sent', 'skipped', 'failed')),
  email_attempts INTEGER NOT NULL DEFAULT 0,
  emailed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (for_date, staff_key)
);

-- ---------------------------------------------------------------------------
-- 8. Who may do what: staff read, and only the server and the functions above write.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  f REGPROCEDURE;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'arrival_plans', 'night_alerts', 'discharge_translations', 'discharge_checks', 'handovers'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS "Staff read" ON public.%I', t);
    IF t <> 'handovers' THEN
      EXECUTE format('CREATE POLICY "Staff read" ON public.%I FOR SELECT TO authenticated '
        || 'USING (private.is_staff(auth.uid()))', t);
    END IF;
  END LOOP;
  -- Staff read their own handover, admins everyone's.
  CREATE POLICY "Staff read" ON public.handovers FOR SELECT TO authenticated USING (
    private.has_role(auth.uid(), 'admin'::public.app_role)
    OR (private.is_staff(auth.uid()) AND EXISTS (
      SELECT 1 FROM public.users u WHERE u.id = staff_id AND u.auth_user_id = auth.uid()))
  );
  FOR f IN SELECT p.oid::REGPROCEDURE FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'private'::REGNAMESPACE AND p.proname IN ('missing_proof',
      'is_rating_question', 'discharge_items', 'on_discharge_summary', 'on_translation_decided')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
  FOR f IN SELECT p.oid::REGPROCEDURE FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'public'::REGNAMESPACE
      AND p.proname IN ('get_discharge_checklist', 'set_discharge_item')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END;
$$;

-- Let the API see everything new at once.
NOTIFY pgrst, 'reload schema';

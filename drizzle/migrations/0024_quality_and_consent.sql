-- RiayahOS agents, step 2 (quality and consent): consent before reports go to a hospital, the
-- quotation checker's exceptions, the satisfaction pulse, and the promise tracker.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, after 0023. Safe to run more than once.
-- Nothing here writes to a patient, moves a lead or deletes data.

DO $$
BEGIN
  IF to_regclass('public.trust_packs') IS NULL THEN
    RAISE EXCEPTION 'Apply 0023_sales_agents.sql first, then this file.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. The patient's consent to share the reports with hospitals. One row for each lead.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.report_consents') IS NOT NULL THEN RETURN; END IF;
  CREATE TABLE public.report_consents (
    case_id UUID PRIMARY KEY REFERENCES public.cases(id) ON DELETE CASCADE,
    -- Was with a hospital before this rule began: shown as "Consent missing", never blocked.
    already_sent BOOLEAN NOT NULL DEFAULT false,
    -- The question, word for word, and when it went out.
    asked_at TIMESTAMPTZ,
    asked_text TEXT CHECK (length(asked_text) <= 2000),
    asked_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    given_at TIMESTAMPTZ,
    method TEXT CHECK (method IN ('whatsapp', 'phone')),
    -- The proof: the patient's own message, or what staff wrote about the call.
    communication_id UUID REFERENCES public.communications(id) ON DELETE SET NULL,
    words TEXT CHECK (length(words) <= 500),
    note TEXT CHECK (length(note) <= 500),
    -- Empty when the patient's message was recorded by itself.
    recorded_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (given_at IS NULL
      OR (method = 'whatsapp' AND btrim(coalesce(words, '')) <> '')
      OR (method = 'phone' AND btrim(coalesce(note, '')) <> ''))
  );
  -- Only now, the first time: later leads need the consent.
  INSERT INTO public.report_consents (case_id, already_sent)
  SELECT c.id, true FROM public.cases c
  WHERE private.journey_step(c.workflow_stage) >= 4
    OR EXISTS (SELECT 1 FROM public.hospital_case_emails e
               WHERE e.case_id = c.id AND e.status <> 'failed');
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. A quotation that an admin lets go out although the checker found something.
--    It counts for the saved version it was given for, and for those problems only.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.quotation_exceptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id UUID NOT NULL REFERENCES public.patient_quotations(id) ON DELETE CASCADE,
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  document_updated_at TIMESTAMPTZ NOT NULL,
  problems TEXT[] NOT NULL CHECK (cardinality(problems) > 0),
  reason TEXT NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 500),
  allowed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  allowed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quotation_exceptions_idx
  ON public.quotation_exceptions (quotation_id, document_updated_at);

-- ---------------------------------------------------------------------------
-- 3. The satisfaction pulse: a question for a rating at four moments of the journey.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.satisfaction_pulses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  moment TEXT NOT NULL CHECK (moment IN ('arrival', 'consultation', 'treatment', 'discharge')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'skipped')),
  busy_since TIMESTAMPTZ,
  -- As it was approved. Empty while it is a draft.
  text_ar TEXT CHECK (length(text_ar) <= 4000),
  method TEXT CHECK (method IN ('whatsapp', 'phone')),
  decided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  words TEXT CHECK (length(words) <= 1000),
  communication_id UUID REFERENCES public.communications(id) ON DELETE SET NULL,
  rated_at TIMESTAMPTZ,
  -- Empty when the patient's own message gave the rating.
  rated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  -- For a rating of 1 to 3: the email to the owner, and who solved it.
  owner_emailed_at TIMESTAMPTZ,
  handled_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  handled_at TIMESTAMPTZ,
  handled_note TEXT CHECK (length(handled_note) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (case_id, moment),
  CHECK ((rating IS NULL) = (rated_at IS NULL))
);
CREATE INDEX IF NOT EXISTS satisfaction_pulses_low_idx ON public.satisfaction_pulses (rated_at)
  WHERE rating <= 3 AND handled_at IS NULL;

-- A question for a rating is not a follow-up message.
CREATE OR REPLACE FUNCTION private.is_rating_question(p_case UUID, p_body TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  -- By its own words, because it can also be sent from the phone and be saved there first.
  SELECT coalesce(p_body, '') ~ 'من (1|١) (إلى|الى) (5|٥)' OR EXISTS (
    SELECT 1 FROM public.satisfaction_pulses s
    WHERE s.case_id = p_case AND btrim(s.text_ar) = btrim(p_body)
  )
$$;

-- The draft appears when the lead reaches the step. Its words are in the app.
CREATE OR REPLACE FUNCTION private.draft_pulse()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_moment TEXT := CASE NEW.workflow_stage::TEXT
    WHEN 'arrival' THEN 'arrival'
    WHEN 'op_consultation' THEN 'consultation'
    WHEN 'surgery' THEN 'treatment'
    WHEN 'discharge' THEN 'discharge'
  END;
BEGIN
  IF v_moment IS NULL
    OR private.journey_step(NEW.workflow_stage) <= private.journey_step(OLD.workflow_stage) THEN
    RETURN NULL;
  END IF;
  -- An older question that nobody sent is out of date now.
  UPDATE public.satisfaction_pulses SET status = 'skipped', decided_at = now()
  WHERE case_id = NEW.id AND status = 'draft' AND busy_since IS NULL;
  INSERT INTO public.satisfaction_pulses (case_id, moment) VALUES (NEW.id, v_moment)
  ON CONFLICT (case_id, moment) DO NOTHING;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- The lead must move even when this fails.
  RAISE WARNING 'draft_pulse failed: %', SQLSTATE;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS draft_pulse ON public.cases;
CREATE TRIGGER draft_pulse AFTER UPDATE OF workflow_stage ON public.cases
  FOR EACH ROW EXECUTE FUNCTION private.draft_pulse();

-- ---------------------------------------------------------------------------
-- 4. The promise tracker: what staff ticked themselves. The rest comes from proof.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_ticks (
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  service TEXT NOT NULL CHECK (service IN (
    'translator', 'support', 'opinion', 'appointments', 'visa', 'documents', 'airport',
    'accommodation', 'family', 'followUp', 'halalFood')),
  note TEXT NOT NULL CHECK (btrim(note) <> '' AND length(note) <= 500),
  done_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  done_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, service)
);

-- The services for which these leads have proof. Only the server asks.
CREATE OR REPLACE FUNCTION public.proven_services(p_case_ids UUID[])
RETURNS TABLE (case_id UUID, service TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.id, s.service
  FROM public.cases c
  CROSS JOIN (VALUES ('opinion'), ('appointments'), ('visa'), ('airport'), ('accommodation'),
    ('followUp')) AS s(service)
  WHERE c.id = ANY (p_case_ids) AND CASE s.service
    WHEN 'opinion' THEN private.has_document(c.id, ARRAY['hospital_opinion'], NULL)
      OR EXISTS (SELECT 1 FROM public.hospital_case_emails e
                 WHERE e.case_id = c.id AND e.status = 'replied')
    WHEN 'appointments' THEN private.has_document(c.id, ARRAY['opd_note'], NULL)
      OR EXISTS (SELECT 1 FROM public.case_hospital_ids h WHERE h.case_id = c.id)
    WHEN 'visa' THEN private.has_document(c.id, ARRAY['visa_invitation_letter'], NULL)
    WHEN 'airport' THEN EXISTS (SELECT 1 FROM public.travel_checklist t
      WHERE t.case_id = c.id AND t.item = 'pickup_confirmed' AND t.done)
    WHEN 'accommodation' THEN EXISTS (SELECT 1 FROM public.travel_checklist t
      WHERE t.case_id = c.id AND t.item = 'accommodation_booked' AND t.done)
    WHEN 'followUp' THEN EXISTS (
      SELECT 1 FROM public.communications m
      WHERE m.case_id = c.id AND m.deleted_at IS NULL AND m.direction = 'outgoing'
        AND m.provider IS DISTINCT FROM 'resend'
        AND NOT private.is_rating_question(c.id, m.body)
        AND m.created_at > (
          SELECT max(a.created_at) FROM public.ai_intake_audit a
          WHERE a.case_id = c.id AND a.action = 'stage_change'
            AND a.human_change ->> 'to' = 'discharge'))
    ELSE false
  END
$$;

-- ---------------------------------------------------------------------------
-- 5. The proof for each step, as in 0019, with two changes: "Medical review" also needs the
--    consent, and a question for a rating is not the follow-up after the discharge.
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

  WHEN 16 THEN -- Aftercare: a message to the patient since the discharge (not an automatic one)
    IF NOT EXISTS (
      SELECT 1 FROM public.communications c
      WHERE c.case_id = p_case AND c.deleted_at IS NULL AND c.direction = 'outgoing'
        AND c.provider IS DISTINCT FROM 'resend' AND c.created_at > p_since
        AND NOT private.is_rating_question(p_case, c.body)
    ) THEN v_missing := ARRAY['a follow-up message sent since the discharge']; END IF;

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
-- 6. What the server and staff do. Each one saves who and when, and logs it.
-- ---------------------------------------------------------------------------
-- The question went out: with the "report received" reply, or because staff sent it.
CREATE OR REPLACE FUNCTION public.record_consent_asked(p_case_id UUID, p_text TEXT, p_by UUID DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.report_consents (case_id, asked_at, asked_text, asked_by)
  VALUES (p_case_id, clock_timestamp(), left(p_text, 2000), p_by)
  ON CONFLICT (case_id) DO UPDATE
    SET asked_at = excluded.asked_at, asked_text = excluded.asked_text, asked_by = excluded.asked_by
    WHERE public.report_consents.given_at IS NULL;
  IF FOUND THEN
    PERFORM private.log_case(p_case_id, 'consent_event', jsonb_build_object('event', 'asked'), p_by);
  END IF;
END;
$$;

-- The patient answered yes. The server looked at the words; the message is the proof.
CREATE OR REPLACE FUNCTION public.record_consent_reply(p_case_id UUID, p_communication_id UUID, p_words TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.report_consents
  SET given_at = clock_timestamp(), method = 'whatsapp', communication_id = p_communication_id,
    words = left(p_words, 500), note = NULL, recorded_by = NULL
  WHERE case_id = p_case_id AND given_at IS NULL AND asked_at IS NOT NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM private.log_case(p_case_id, 'consent_event',
    jsonb_build_object('event', 'given', 'method', 'whatsapp', 'words', left(p_words, 500)), NULL);
  PERFORM private.advance_case(p_case_id, NULL);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_phone_consent(p_case_id UUID, p_note TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by UUID := private.require_staff_case(p_case_id);
  v_note TEXT := btrim(left(coalesce(p_note, ''), 500));
BEGIN
  IF v_note = '' THEN RAISE EXCEPTION 'Write a short note about the call.'; END IF;
  INSERT INTO public.report_consents (case_id, given_at, method, note, recorded_by)
  VALUES (p_case_id, clock_timestamp(), 'phone', v_note, v_by)
  ON CONFLICT (case_id) DO UPDATE
    SET given_at = excluded.given_at, method = excluded.method, note = excluded.note,
      recorded_by = excluded.recorded_by, words = NULL, communication_id = NULL
    WHERE public.report_consents.given_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'The consent is there already.'; END IF;
  PERFORM private.log_case(p_case_id, 'consent_event',
    jsonb_build_object('event', 'given', 'method', 'phone', 'note', v_note), v_by);
  PERFORM private.advance_case(p_case_id, v_by);
END;
$$;

-- Written down by mistake, or the patient took it back. What was sent stays sent.
CREATE OR REPLACE FUNCTION public.remove_report_consent(p_case_id UUID, p_reason TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by UUID := private.require_staff_case(p_case_id);
  v_reason TEXT := btrim(left(coalesce(p_reason, ''), 500));
BEGIN
  IF NOT private.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Only an admin can remove this proof.';
  END IF;
  IF v_reason = '' THEN RAISE EXCEPTION 'Type a reason.'; END IF;
  UPDATE public.report_consents
  SET already_sent = false, given_at = NULL, method = NULL, words = NULL, note = NULL,
    communication_id = NULL, recorded_by = NULL, asked_at = NULL, asked_text = NULL, asked_by = NULL
  WHERE case_id = p_case_id AND given_at IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no consent to remove.'; END IF;
  PERFORM private.log_case(p_case_id, 'consent_event',
    jsonb_build_object('event', 'removed', 'note', v_reason), v_by);
END;
$$;

CREATE OR REPLACE FUNCTION public.set_case_service(
  p_case_id UUID, p_service TEXT, p_done BOOLEAN, p_note TEXT DEFAULT NULL
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by UUID := private.require_staff_case(p_case_id);
  v_note TEXT := btrim(left(coalesce(p_note, ''), 500));
BEGIN
  IF p_done THEN
    IF v_note = '' THEN RAISE EXCEPTION 'Write a short note: what was done, and when.'; END IF;
    INSERT INTO public.service_ticks (case_id, service, note, done_by)
    VALUES (p_case_id, p_service, v_note, v_by)
    ON CONFLICT (case_id, service) DO UPDATE
      SET note = excluded.note, done_by = excluded.done_by, done_at = now();
  ELSE
    DELETE FROM public.service_ticks WHERE case_id = p_case_id AND service = p_service;
    IF NOT FOUND THEN RETURN; END IF;
  END IF;
  PERFORM private.log_case(p_case_id, 'service_event', jsonb_strip_nulls(jsonb_build_object(
    'service', p_service, 'done', p_done, 'note', nullif(v_note, ''))), v_by);
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Who may do what: staff read, and only the server and the functions above write.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  f REGPROCEDURE;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'report_consents', 'quotation_exceptions', 'satisfaction_pulses', 'service_ticks'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS "Staff read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Staff read" ON public.%I FOR SELECT TO authenticated '
      || 'USING (private.is_staff(auth.uid()))', t);
  END LOOP;
  FOR f IN SELECT p.oid::REGPROCEDURE FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'private'::REGNAMESPACE
      AND p.proname IN ('missing_proof', 'is_rating_question', 'draft_pulse')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
  FOR f IN SELECT p.oid::REGPROCEDURE FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'public'::REGNAMESPACE AND p.proname IN (
      'record_consent_asked', 'record_consent_reply', 'proven_services',
      'record_phone_consent', 'remove_report_consent', 'set_case_service')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %s', f, CASE
      WHEN f::TEXT ~ '(consent_asked|consent_reply|proven_services)' THEN 'service_role'
      ELSE 'authenticated' END);
  END LOOP;
END;
$$;

-- Let the API see everything new at once.
NOTIFY pgrst, 'reload schema';

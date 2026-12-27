-- One page per patient, with a strict journey: a lead moves one step at a time, and
-- only when the proof for the next step exists. The rules live here, in the database,
-- so no page, app or direct API call can go around them.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, after 0018. Safe to run more than once.
-- Existing leads keep their stage; the rules apply to moves from now on.

-- ---------------------------------------------------------------------------
-- 1. Case documents: the existing documents table, with the types the journey needs.
--    uploaded_by is there already, and created_at is the upload time.
-- ---------------------------------------------------------------------------
ALTER TYPE public.document_type ADD VALUE IF NOT EXISTS 'visa_invitation_letter';
ALTER TYPE public.document_type ADD VALUE IF NOT EXISTS 'flight_ticket';
ALTER TYPE public.document_type ADD VALUE IF NOT EXISTS 'opd_note';
ALTER TYPE public.document_type ADD VALUE IF NOT EXISTS 'admission_record';
ALTER TYPE public.document_type ADD VALUE IF NOT EXISTS 'hospital_update';
ALTER TYPE public.document_type ADD VALUE IF NOT EXISTS 'final_bill';

-- The date the document is about, e.g. the arrival date of a flight.
ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS document_date DATE;

-- Reports that staff upload are read by the AI like the ones from WhatsApp.
ALTER TABLE public.lead_intake_attachments
  DROP CONSTRAINT IF EXISTS lead_intake_attachments_source_check;
ALTER TABLE public.lead_intake_attachments
  ADD CONSTRAINT lead_intake_attachments_source_check CHECK (source IN
    ('instagram', 'facebook', 'whatsapp', 'website', 'lead_ad', 'email', 'staff'));

-- ---------------------------------------------------------------------------
-- 2. Cases: since when the lead is at its stage, and a pause for automatic moves
--    after an admin moved it back (until it is past that point again).
-- ---------------------------------------------------------------------------
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS stage_changed_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS stage_hold public.workflow_stage;

-- ---------------------------------------------------------------------------
-- 3. A patient's message marked as "yes, I confirm".
-- ---------------------------------------------------------------------------
ALTER TABLE public.communications
  ADD COLUMN IF NOT EXISTS is_confirmation BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS confirmed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ;
ALTER TABLE public.lead_messages
  ADD COLUMN IF NOT EXISTS is_confirmation BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS confirmed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ;

-- ---------------------------------------------------------------------------
-- 4. New tables. Staff read them; they are written only by the functions below.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.travel_checklist (
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  item TEXT NOT NULL CHECK (item IN (
    'passport_received', 'visa_letter_requested', 'visa_letter_uploaded',
    'flight_ticket_uploaded', 'pickup_arranged', 'accommodation_booked', 'pickup_confirmed'
  )),
  done BOOLEAN NOT NULL DEFAULT false,
  done_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  done_at TIMESTAMPTZ,
  PRIMARY KEY (case_id, item)
);

-- The number a hospital gives the patient (UHID / MRN), and the admission (IP) number.
CREATE TABLE IF NOT EXISTS public.case_hospital_ids (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE RESTRICT,
  uhid TEXT NOT NULL CHECK (btrim(uhid) <> '' AND length(uhid) <= 60),
  ip_number TEXT CHECK (ip_number IS NULL OR (btrim(ip_number) <> '' AND length(ip_number) <= 60)),
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (case_id, hospital_id)
);
CREATE INDEX IF NOT EXISTS case_hospital_ids_uhid_idx ON public.case_hospital_ids (lower(uhid));

-- A number the AI read in a hospital's reply or estimate. Only a proposal: it counts
-- for nothing until staff confirm it.
CREATE TABLE IF NOT EXISTS public.case_hospital_id_proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
  uhid TEXT NOT NULL CHECK (btrim(uhid) <> '' AND length(uhid) <= 60),
  ip_number TEXT CHECK (ip_number IS NULL OR length(ip_number) <= 60),
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'confirmed', 'dismissed')),
  decided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (case_id, hospital_id, uhid)
);

-- Every time staff sent a quotation to the patient, and whether the link was opened.
CREATE TABLE IF NOT EXISTS public.patient_quotation_sends (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id UUID NOT NULL REFERENCES public.patient_quotations(id) ON DELETE CASCADE,
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('pdf', 'link')),
  sent_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS patient_quotation_sends_case_idx
  ON public.patient_quotation_sends (case_id, sent_at DESC);

CREATE TABLE IF NOT EXISTS public.patient_quotation_views (
  quotation_id UUID PRIMARY KEY REFERENCES public.patient_quotations(id) ON DELETE CASCADE,
  first_opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  opens INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS public.case_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  feedback TEXT NOT NULL CHECK (btrim(feedback) <> '' AND length(feedback) <= 2000),
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  recorded_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS case_feedback_case_idx ON public.case_feedback (case_id);

-- Staff read. Only admins delete, and only where a delete makes sense.
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'travel_checklist', 'case_hospital_ids', 'case_hospital_id_proposals',
    'patient_quotation_sends', 'patient_quotation_views', 'case_feedback'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('DROP POLICY IF EXISTS "Staff read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Staff read" ON public.%I FOR SELECT TO authenticated '
      || 'USING (private.is_staff(auth.uid()))', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['case_hospital_ids', 'case_feedback'] LOOP
    EXECUTE format('GRANT DELETE ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS "Admins delete" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Admins delete" ON public.%I FOR DELETE TO authenticated '
      || 'USING (private.has_role(auth.uid(), ''admin''::public.app_role))', t);
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Proof cannot be added, changed or deleted by staff directly. The server adds
--    messages, readings and files; only admins can delete them.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['communications', 'documents', 'document_extractions'] LOOP
    EXECUTE format('REVOKE INSERT ON public.%I FROM authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS "Staff read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Staff read" ON public.%I FOR SELECT TO authenticated '
      || 'USING (private.is_staff(auth.uid()))', t);
    EXECUTE format('DROP POLICY IF EXISTS "Admins change" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Admins change" ON public.%I FOR UPDATE TO authenticated '
      || 'USING (private.has_role(auth.uid(), ''admin''::public.app_role)) '
      || 'WITH CHECK (private.has_role(auth.uid(), ''admin''::public.app_role))', t);
    EXECUTE format('DROP POLICY IF EXISTS "Admins delete" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Admins delete" ON public.%I FOR DELETE TO authenticated '
      || 'USING (private.has_role(auth.uid(), ''admin''::public.app_role))', t);
  END LOOP;
END;
$$;
DROP POLICY IF EXISTS "Staff can manage communications" ON public.communications;
DROP POLICY IF EXISTS "Staff can manage documents" ON public.documents;
DROP POLICY IF EXISTS "Staff can manage document extractions" ON public.document_extractions;

-- Deleting a lead would delete its proof as well.
DROP POLICY IF EXISTS "Only admins delete cases" ON public.cases;
CREATE POLICY "Only admins delete cases" ON public.cases AS RESTRICTIVE
  FOR DELETE TO authenticated USING (private.has_role(auth.uid(), 'admin'::public.app_role));

-- The private files themselves.
DROP POLICY IF EXISTS "Staff update patient intake files" ON storage.objects;
DROP POLICY IF EXISTS "Staff delete patient intake files" ON storage.objects;
DROP POLICY IF EXISTS "Admins update patient intake files" ON storage.objects;
CREATE POLICY "Admins update patient intake files" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'patient-intake' AND private.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (bucket_id = 'patient-intake' AND private.has_role(auth.uid(), 'admin'::public.app_role));
DROP POLICY IF EXISTS "Admins delete patient intake files" ON storage.objects;
CREATE POLICY "Admins delete patient intake files" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'patient-intake' AND private.has_role(auth.uid(), 'admin'::public.app_role));

-- ---------------------------------------------------------------------------
-- 6. The journey and the proof for each step.
-- ---------------------------------------------------------------------------
-- The step number, 1 to 17. Older in-between stages count as the step before them.
CREATE OR REPLACE FUNCTION private.journey_step(p_stage public.workflow_stage)
RETURNS INTEGER LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_stage::TEXT
    WHEN 'lead_captured' THEN 1
    WHEN 'reports_requested' THEN 2
    WHEN 'reports_received' THEN 3
    WHEN 'medical_review' THEN 4
    WHEN 'hospital_shortlist' THEN 4
    WHEN 'hospital_opinion_requested' THEN 4
    WHEN 'hospital_opinion_received' THEN 5
    WHEN 'quotation_prepared' THEN 5
    WHEN 'quotation_sent' THEN 6
    WHEN 'patient_decision' THEN 7
    WHEN 'confirmed' THEN 8
    WHEN 'visa_processing' THEN 9
    WHEN 'travel_booking' THEN 10
    WHEN 'arrival' THEN 11
    WHEN 'op_consultation' THEN 12
    WHEN 'admission' THEN 13
    WHEN 'surgery' THEN 14
    WHEN 'icu' THEN 14
    WHEN 'recovery' THEN 14
    WHEN 'discharge' THEN 15
    WHEN 'follow_up' THEN 16
    WHEN 'closed' THEN 17
  END
$$;

CREATE OR REPLACE FUNCTION private.journey_stage(p_step INTEGER)
RETURNS public.workflow_stage LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT (ARRAY[
    'lead_captured', 'reports_requested', 'reports_received', 'medical_review',
    'hospital_opinion_received', 'quotation_sent', 'patient_decision', 'confirmed',
    'visa_processing', 'travel_booking', 'arrival', 'op_consultation', 'admission',
    'surgery', 'discharge', 'follow_up', 'closed'
  ])[p_step]::public.workflow_stage
$$;

CREATE OR REPLACE FUNCTION private.has_document(p_case UUID, p_types TEXT[], p_since TIMESTAMPTZ)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.documents d
    WHERE d.case_id = p_case AND d.deleted_at IS NULL AND d.document_type::TEXT = ANY (p_types)
      AND (p_since IS NULL OR d.created_at > p_since)
  )
$$;

-- What is still missing before the lead may go to its NEXT step, in words for staff.
-- Empty when the proof is there. With p_auto, a UHID counts only when it was entered at
-- this very stage: a number known since the estimate must not move the lead by itself.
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
      SELECT 1 FROM public.hospital_case_emails e WHERE e.case_id = p_case AND e.status <> 'failed'
    ) THEN v_missing := ARRAY['the reports sent to a hospital']; END IF;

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
-- 7. Moving a lead. Nothing else can change a stage (see the guard below).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.current_staff_id()
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.id FROM public.users u WHERE auth.uid() IS NOT NULL AND u.auth_user_id = auth.uid() LIMIT 1
$$;

-- One line in the audit trail; the Timeline shows it. Nothing when the lead itself is
-- being deleted.
CREATE OR REPLACE FUNCTION private.log_case(p_case UUID, p_action TEXT, p_change JSONB, p_by UUID)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.ai_intake_audit (case_id, person_id, action, human_change, changed_by, created_at)
  SELECT c.id, c.person_id, p_action, p_change, p_by, clock_timestamp()
  FROM public.cases c WHERE c.id = p_case
$$;

CREATE OR REPLACE FUNCTION private.write_stage(
  p_case UUID, p_step INTEGER, p_by UUID, p_details JSONB
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_old public.cases%ROWTYPE;
  v_to public.workflow_stage := private.journey_stage(p_step);
  v_status public.case_status;
BEGIN
  SELECT * INTO STRICT v_old FROM public.cases WHERE id = p_case;
  v_status := (CASE
    WHEN p_step = 1 THEN 'new'
    WHEN p_step = 2 THEN 'awaiting_reports'
    WHEN p_step = 4 THEN 'awaiting_hospital_opinion'
    WHEN p_step = 6 THEN 'quotation_sent'
    WHEN p_step = 7 THEN 'awaiting_decision'
    WHEN p_step = 8 THEN 'confirmed'
    WHEN p_step IN (9, 10) THEN 'travel_planning'
    WHEN p_step BETWEEN 11 AND 14 THEN 'in_treatment'
    WHEN p_step IN (15, 16) THEN 'post_treatment'
    WHEN p_step = 17 THEN 'completed'
    ELSE 'in_review'
  END)::public.case_status;
  UPDATE public.cases SET
    workflow_stage = v_to,
    status = v_status,
    stage_changed_at = clock_timestamp(),
    stage_hold = CASE
      WHEN p_step < private.journey_step(v_old.workflow_stage)
        THEN private.journey_stage(greatest(
          private.journey_step(v_old.workflow_stage), private.journey_step(v_old.stage_hold)))
      WHEN p_step >= private.journey_step(v_old.stage_hold) THEN NULL
      ELSE v_old.stage_hold
    END
  WHERE id = p_case;
  PERFORM private.log_case(p_case, 'stage_change', jsonb_strip_nulls(jsonb_build_object(
    'from', v_old.workflow_stage, 'to', v_to,
    'previous_status', v_old.status, 'status', v_status
  ) || p_details), p_by);
END;
$$;

-- Moves a lead forward, step by step, for as long as the proof of the next step is there.
CREATE OR REPLACE FUNCTION private.advance_case(p_case UUID, p_by UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_case public.cases%ROWTYPE;
  v_next INTEGER;
BEGIN
  IF p_case IS NULL THEN RETURN; END IF;
  LOOP
    SELECT * INTO v_case FROM public.cases WHERE id = p_case FOR UPDATE;
    EXIT WHEN NOT FOUND OR v_case.deleted_at IS NOT NULL OR v_case.status IN ('lost', 'cancelled');
    v_next := private.journey_step(v_case.workflow_stage) + 1;
    -- Staff themselves say when a journey is completed.
    EXIT WHEN v_next >= 17;
    EXIT WHEN v_next <= private.journey_step(v_case.stage_hold);
    EXIT WHEN cardinality(private.missing_proof(p_case, v_next, v_case.stage_changed_at, true)) > 0;
    PERFORM private.write_stage(p_case, v_next, p_by, jsonb_build_object('automatic', true));
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  -- A message or file must be stored even if the move fails.
  RAISE WARNING 'advance_case failed: %', SQLSTATE;
END;
$$;

-- The page's "Move" button.
CREATE OR REPLACE FUNCTION public.move_case_stage(p_case_id UUID, p_stage TEXT, p_reason TEXT DEFAULT NULL)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_case public.cases%ROWTYPE;
  v_now INTEGER;
  v_to INTEGER;
  v_missing TEXT[];
  v_is_admin BOOLEAN := private.has_role(auth.uid(), 'admin'::public.app_role);
  v_reason TEXT := nullif(btrim(left(coalesce(p_reason, ''), 1000)), '');
  v_by UUID := private.current_staff_id();
BEGIN
  IF NOT private.is_staff(auth.uid()) THEN RAISE EXCEPTION 'Your role cannot move leads.'; END IF;
  SELECT * INTO v_case FROM public.cases WHERE id = p_case_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lead not found.'; END IF;
  IF v_case.status IN ('lost', 'cancelled') THEN
    RAISE EXCEPTION 'This lead is lost. Reopen it first.';
  END IF;
  BEGIN
    v_to := private.journey_step(p_stage::public.workflow_stage);
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Unknown stage.';
  END;
  v_now := private.journey_step(v_case.workflow_stage);
  IF v_to IS NULL THEN RAISE EXCEPTION 'Unknown stage.'; END IF;
  IF v_to = v_now THEN RAISE EXCEPTION 'The lead is already at this stage.'; END IF;

  IF v_to < v_now THEN
    IF NOT v_is_admin THEN RAISE EXCEPTION 'Only an admin can move a lead back.'; END IF;
    IF v_reason IS NULL THEN RAISE EXCEPTION 'Type a reason for moving the lead back.'; END IF;
    PERFORM private.write_stage(p_case_id, v_to, v_by,
      jsonb_build_object('moved_back', true, 'reason', v_reason));
  ELSIF v_to > v_now + 1 THEN
    RAISE EXCEPTION 'Stages cannot be skipped. Move one step at a time.';
  ELSE
    v_missing := private.missing_proof(p_case_id, v_to, v_case.stage_changed_at);
    IF cardinality(v_missing) = 0 THEN
      PERFORM private.write_stage(p_case_id, v_to, v_by, jsonb_build_object('note', v_reason));
    ELSIF NOT v_is_admin THEN
      RAISE EXCEPTION 'Waiting for: %.', array_to_string(v_missing, '; ');
    ELSIF v_reason IS NULL THEN
      RAISE EXCEPTION 'Waiting for: %. An admin can move it without proof only with a reason.',
        array_to_string(v_missing, '; ');
    ELSE
      PERFORM private.write_stage(p_case_id, v_to, v_by, jsonb_build_object(
        'without_proof', true, 'reason', v_reason, 'missing', to_jsonb(v_missing)));
    END IF;
    PERFORM private.advance_case(p_case_id, v_by);
  END IF;
  RETURN (SELECT c.workflow_stage::TEXT FROM public.cases c WHERE c.id = p_case_id);
END;
$$;

-- For the "Current step" card: the next step, what is missing, and since when.
CREATE OR REPLACE FUNCTION public.get_case_journey(p_case_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_case public.cases%ROWTYPE;
  v_next INTEGER;
BEGIN
  IF NOT private.is_staff(auth.uid()) THEN RAISE EXCEPTION 'Staff only.'; END IF;
  SELECT * INTO v_case FROM public.cases WHERE id = p_case_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_next := private.journey_step(v_case.workflow_stage) + 1;
  RETURN jsonb_build_object(
    'since', v_case.stage_changed_at,
    'next', private.journey_stage(v_next),
    'missing', CASE WHEN v_next > 17 THEN '[]'::JSONB
      ELSE to_jsonb(private.missing_proof(p_case_id, v_next, v_case.stage_changed_at)) END
  );
END;
$$;

-- The guard: the app's own roles cannot write a stage. The functions above run as the
-- owner of the database, so they can.
CREATE OR REPLACE FUNCTION private.guard_case_stage()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated', 'service_role') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.workflow_stage <> 'lead_captured' THEN
      RAISE EXCEPTION 'A new lead starts at "New lead".';
    END IF;
    NEW.stage_changed_at := now();
    NEW.stage_hold := NULL;
  ELSIF NEW.workflow_stage IS DISTINCT FROM OLD.workflow_stage
    OR NEW.stage_changed_at IS DISTINCT FROM OLD.stage_changed_at
    OR NEW.stage_hold IS DISTINCT FROM OLD.stage_hold THEN
    RAISE EXCEPTION 'A lead moves only when the proof for the next stage is there.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_case_stage ON public.cases;
CREATE TRIGGER guard_case_stage BEFORE INSERT OR UPDATE ON public.cases
  FOR EACH ROW EXECUTE FUNCTION private.guard_case_stage();

-- ---------------------------------------------------------------------------
-- 8. New proof: log it, tick the travel checklist, and move the lead by itself.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.tick_travel(p_case UUID, p_item TEXT, p_done BOOLEAN, p_by UUID)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.travel_checklist (case_id, item, done, done_by, done_at)
  SELECT c.id, p_item, p_done, p_by, clock_timestamp() FROM public.cases c WHERE c.id = p_case
  ON CONFLICT (case_id, item) DO UPDATE
    SET done = excluded.done, done_by = excluded.done_by, done_at = excluded.done_at
$$;

-- Messages, AI readings and hospital requests: other parts of the CRM log these already.
CREATE OR REPLACE FUNCTION private.on_case_event()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row JSONB := to_jsonb(NEW);
  v_by TEXT := coalesce(v_row ->> 'created_by', v_row ->> 'sent_by');
BEGIN
  PERFORM private.advance_case(
    coalesce(v_row ->> 'case_id', v_row ->> 'lead_id')::UUID, v_by::UUID);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS case_event ON public.communications;
CREATE TRIGGER case_event AFTER INSERT OR UPDATE OF case_id ON public.communications
  FOR EACH ROW EXECUTE FUNCTION private.on_case_event();
DROP TRIGGER IF EXISTS case_event ON public.lead_messages;
CREATE TRIGGER case_event AFTER INSERT ON public.lead_messages
  FOR EACH ROW EXECUTE FUNCTION private.on_case_event();
DROP TRIGGER IF EXISTS case_event ON public.document_extractions;
CREATE TRIGGER case_event AFTER INSERT OR UPDATE OF status, extraction ON public.document_extractions
  FOR EACH ROW EXECUTE FUNCTION private.on_case_event();
DROP TRIGGER IF EXISTS case_event ON public.hospital_case_emails;
CREATE TRIGGER case_event AFTER INSERT OR UPDATE OF status ON public.hospital_case_emails
  FOR EACH ROW EXECUTE FUNCTION private.on_case_event();

-- Uploaded files.
CREATE OR REPLACE FUNCTION private.check_document()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.document_type::TEXT = 'flight_ticket' AND NEW.document_date IS NULL THEN
    RAISE EXCEPTION 'Give the arrival date of the flight.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS check_document ON public.documents;
CREATE TRIGGER check_document BEFORE INSERT OR UPDATE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION private.check_document();

CREATE OR REPLACE FUNCTION private.on_document()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_doc public.documents%ROWTYPE := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  v_type TEXT := v_doc.document_type::TEXT;
  v_change JSONB := jsonb_strip_nulls(jsonb_build_object(
    'document_id', v_doc.id, 'document_type', v_type, 'title', v_doc.title,
    'document_date', v_doc.document_date));
  v_item TEXT := CASE v_type
    WHEN 'passport' THEN 'passport_received'
    WHEN 'visa_invitation_letter' THEN 'visa_letter_uploaded'
    WHEN 'flight_ticket' THEN 'flight_ticket_uploaded'
  END;
BEGIN
  IF v_doc.case_id IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    -- Files the CRM took from WhatsApp by itself have no uploader and are logged elsewhere.
    IF v_doc.uploaded_by IS NOT NULL THEN
      PERFORM private.log_case(v_doc.case_id, 'document_uploaded', v_change, v_doc.uploaded_by);
    END IF;
    IF v_item IS NOT NULL THEN
      PERFORM private.tick_travel(v_doc.case_id, v_item, true, v_doc.uploaded_by);
    END IF;
    PERFORM private.advance_case(v_doc.case_id, v_doc.uploaded_by);
  ELSIF (TG_OP = 'DELETE' AND OLD.deleted_at IS NULL)
    OR (TG_OP = 'UPDATE' AND OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) THEN
    PERFORM private.log_case(v_doc.case_id, 'document_deleted', v_change, private.current_staff_id());
    IF v_item IS NOT NULL AND NOT private.has_document(v_doc.case_id, ARRAY[v_type], NULL) THEN
      PERFORM private.tick_travel(v_doc.case_id, v_item, false, private.current_staff_id());
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS on_document ON public.documents;
CREATE TRIGGER on_document AFTER INSERT OR UPDATE OR DELETE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION private.on_document();

-- Other proof that an admin deletes.
CREATE OR REPLACE FUNCTION private.on_proof_deleted()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_old JSONB := to_jsonb(OLD);
BEGIN
  IF TG_OP = 'UPDATE' AND NOT (v_old ->> 'deleted_at' IS NULL
    AND to_jsonb(NEW) ->> 'deleted_at' IS NOT NULL) THEN
    RETURN NULL;
  END IF;
  PERFORM private.log_case((v_old ->> 'case_id')::UUID, 'proof_deleted', jsonb_strip_nulls(
    jsonb_build_object('kind', TG_TABLE_NAME, 'id', v_old ->> 'id', 'uhid', v_old ->> 'uhid')
  ), private.current_staff_id());
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS on_proof_deleted ON public.communications;
CREATE TRIGGER on_proof_deleted AFTER DELETE OR UPDATE OF deleted_at ON public.communications
  FOR EACH ROW EXECUTE FUNCTION private.on_proof_deleted();
DROP TRIGGER IF EXISTS on_proof_deleted ON public.document_extractions;
CREATE TRIGGER on_proof_deleted AFTER DELETE ON public.document_extractions
  FOR EACH ROW EXECUTE FUNCTION private.on_proof_deleted();
DROP TRIGGER IF EXISTS on_proof_deleted ON public.case_hospital_ids;
CREATE TRIGGER on_proof_deleted AFTER DELETE ON public.case_hospital_ids
  FOR EACH ROW EXECUTE FUNCTION private.on_proof_deleted();
DROP TRIGGER IF EXISTS on_proof_deleted ON public.case_feedback;
CREATE TRIGGER on_proof_deleted AFTER DELETE ON public.case_feedback
  FOR EACH ROW EXECUTE FUNCTION private.on_proof_deleted();

-- ---------------------------------------------------------------------------
-- 9. What staff do on the page. Each one checks the role, saves who and when, logs it,
--    and moves the lead when that was the missing proof.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.require_staff_case(p_case UUID)
RETURNS UUID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT private.is_staff(auth.uid()) THEN RAISE EXCEPTION 'Your role cannot change leads.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cases c WHERE c.id = p_case AND c.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Lead not found.';
  END IF;
  RETURN private.current_staff_id();
END;
$$;

CREATE OR REPLACE FUNCTION public.set_travel_item(p_case_id UUID, p_item TEXT, p_done BOOLEAN)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by UUID := private.require_staff_case(p_case_id);
  v_flight DATE;
BEGIN
  IF p_item IN ('passport_received', 'visa_letter_uploaded', 'flight_ticket_uploaded') THEN
    RAISE EXCEPTION 'Upload the file: this is then ticked by itself.';
  END IF;
  IF p_item = 'pickup_confirmed' THEN
    IF NOT p_done AND NOT private.has_role(auth.uid(), 'admin'::public.app_role) THEN
      RAISE EXCEPTION 'Only an admin can remove this proof.';
    END IF;
    SELECT max(d.document_date) INTO v_flight FROM public.documents d
    WHERE d.case_id = p_case_id AND d.deleted_at IS NULL AND d.document_type::TEXT = 'flight_ticket';
    IF p_done AND v_flight IS NULL THEN RAISE EXCEPTION 'Upload the flight ticket first.'; END IF;
    IF p_done AND (now() AT TIME ZONE 'Asia/Kolkata')::DATE < v_flight THEN
      RAISE EXCEPTION 'The flight is on %. Confirm the pickup on or after that day.',
        to_char(v_flight, 'DD Mon YYYY');
    END IF;
  END IF;
  PERFORM private.tick_travel(p_case_id, p_item, p_done, v_by);
  PERFORM private.log_case(p_case_id, 'travel_item',
    jsonb_build_object('item', p_item, 'done', p_done), v_by);
  PERFORM private.advance_case(p_case_id, v_by);
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_patient_confirmation(p_message_id UUID, p_confirmed BOOLEAN DEFAULT true)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_case UUID;
  v_in_lead_messages BOOLEAN := false;
  v_by UUID;
BEGIN
  SELECT c.case_id INTO v_case FROM public.communications c
  WHERE c.id = p_message_id AND c.direction = 'incoming' AND c.deleted_at IS NULL
    AND c.provider IS DISTINCT FROM 'resend_inbound';
  IF NOT FOUND THEN
    SELECT m.lead_id INTO v_case FROM public.lead_messages m
    WHERE m.id = p_message_id AND m.direction IS DISTINCT FROM 'outbound';
    v_in_lead_messages := FOUND;
  END IF;
  v_by := private.require_staff_case(v_case);
  IF NOT p_confirmed AND NOT private.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Only an admin can remove this proof.';
  END IF;
  IF v_in_lead_messages THEN
    UPDATE public.lead_messages SET is_confirmation = p_confirmed, confirmed_by = v_by,
      confirmed_at = now() WHERE id = p_message_id;
  ELSE
    UPDATE public.communications SET is_confirmation = p_confirmed, confirmed_by = v_by,
      confirmed_at = now() WHERE id = p_message_id;
  END IF;
  PERFORM private.log_case(v_case, 'confirmation_marked',
    jsonb_build_object('message_id', p_message_id, 'confirmed', p_confirmed), v_by);
  PERFORM private.advance_case(v_case, v_by);
END;
$$;

CREATE OR REPLACE FUNCTION public.save_hospital_patient_id(
  p_case_id UUID, p_hospital_id UUID, p_uhid TEXT, p_ip_number TEXT DEFAULT NULL
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by UUID := private.require_staff_case(p_case_id);
  v_uhid TEXT := btrim(coalesce(p_uhid, ''));
  v_ip TEXT := nullif(btrim(coalesce(p_ip_number, '')), '');
  v_old public.case_hospital_ids%ROWTYPE;
  v_hospital TEXT;
BEGIN
  IF v_uhid = '' THEN RAISE EXCEPTION 'Type the UHID.'; END IF;
  SELECT h.name INTO v_hospital FROM public.hospitals h WHERE h.id = p_hospital_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Choose the hospital.'; END IF;
  SELECT * INTO v_old FROM public.case_hospital_ids
  WHERE case_id = p_case_id AND hospital_id = p_hospital_id FOR UPDATE;
  IF v_old.ip_number IS NOT NULL AND v_ip IS NULL
    AND NOT private.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Only an admin can remove the IP number.';
  END IF;
  INSERT INTO public.case_hospital_ids (case_id, hospital_id, uhid, ip_number, created_by)
  VALUES (p_case_id, p_hospital_id, v_uhid, v_ip, v_by)
  ON CONFLICT (case_id, hospital_id) DO UPDATE
    SET uhid = excluded.uhid, ip_number = excluded.ip_number, updated_at = now();
  UPDATE public.case_hospital_id_proposals SET
    status = CASE WHEN uhid = v_uhid THEN 'confirmed' ELSE 'dismissed' END,
    decided_by = v_by, decided_at = now()
  WHERE case_id = p_case_id AND hospital_id = p_hospital_id AND status = 'waiting';
  IF v_old.id IS NULL OR v_old.uhid <> v_uhid OR v_old.ip_number IS DISTINCT FROM v_ip THEN
    PERFORM private.log_case(p_case_id, 'hospital_id_saved', jsonb_strip_nulls(jsonb_build_object(
      'hospital', v_hospital, 'uhid', v_uhid, 'ip_number', v_ip,
      'previous_uhid', nullif(v_old.uhid, v_uhid),
      'previous_ip_number', CASE WHEN v_old.ip_number IS DISTINCT FROM v_ip THEN v_old.ip_number END
    )), v_by);
  END IF;
  PERFORM private.advance_case(p_case_id, v_by);
END;
$$;

CREATE OR REPLACE FUNCTION public.dismiss_hospital_id_proposal(p_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by UUID := private.require_staff_case(
    (SELECT p.case_id FROM public.case_hospital_id_proposals p WHERE p.id = p_id));
BEGIN
  UPDATE public.case_hospital_id_proposals
  SET status = 'dismissed', decided_by = v_by, decided_at = now()
  WHERE id = p_id AND status = 'waiting';
END;
$$;

CREATE OR REPLACE FUNCTION public.record_quotation_sent(p_quotation_id UUID, p_method TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_quotation public.patient_quotations%ROWTYPE;
  v_by UUID;
BEGIN
  SELECT * INTO v_quotation FROM public.patient_quotations WHERE id = p_quotation_id;
  v_by := private.require_staff_case(v_quotation.case_id);
  IF v_quotation.document #>> '{review,needed}' = 'true' THEN
    RAISE EXCEPTION 'Check the quotation before it goes to the patient.';
  END IF;
  INSERT INTO public.patient_quotation_sends (quotation_id, case_id, method, sent_by)
  VALUES (p_quotation_id, v_quotation.case_id, p_method, v_by);
  PERFORM private.log_case(v_quotation.case_id, 'quotation_shared', jsonb_build_object(
    'number', v_quotation.quotation_number, 'method', p_method), v_by);
  PERFORM private.advance_case(v_quotation.case_id, v_by);
END;
$$;

-- Called by the server when a patient opens the private link.
CREATE OR REPLACE FUNCTION public.record_quotation_opened(p_quotation_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_opens INTEGER;
BEGIN
  INSERT INTO public.patient_quotation_views (quotation_id) VALUES (p_quotation_id)
  ON CONFLICT (quotation_id) DO UPDATE
    SET last_opened_at = now(), opens = public.patient_quotation_views.opens + 1
  RETURNING opens INTO v_opens;
  IF v_opens = 1 THEN
    PERFORM private.log_case(q.case_id, 'quotation_opened',
      jsonb_build_object('number', q.quotation_number), NULL)
    FROM public.patient_quotations q WHERE q.id = p_quotation_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_case_feedback(p_case_id UUID, p_feedback TEXT, p_rating INTEGER DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by UUID := private.require_staff_case(p_case_id);
BEGIN
  IF btrim(coalesce(p_feedback, '')) = '' THEN RAISE EXCEPTION 'Write what the patient said.'; END IF;
  INSERT INTO public.case_feedback (case_id, feedback, rating, recorded_by)
  VALUES (p_case_id, btrim(p_feedback), p_rating, v_by);
  PERFORM private.log_case(p_case_id, 'feedback_recorded',
    jsonb_strip_nulls(jsonb_build_object('rating', p_rating)), v_by);
END;
$$;

-- ---------------------------------------------------------------------------
-- 10. Who may call what.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  f REGPROCEDURE;
BEGIN
  FOR f IN SELECT p.oid::REGPROCEDURE FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'private'::REGNAMESPACE AND p.proname IN (
      'journey_step', 'journey_stage', 'has_document', 'missing_proof', 'current_staff_id',
      'log_case', 'write_stage', 'advance_case', 'guard_case_stage', 'tick_travel',
      'on_case_event', 'check_document', 'on_document', 'on_proof_deleted', 'require_staff_case')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
  FOR f IN SELECT p.oid::REGPROCEDURE FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'public'::REGNAMESPACE AND p.proname IN (
      'move_case_stage', 'get_case_journey', 'set_travel_item', 'mark_patient_confirmation',
      'save_hospital_patient_id', 'dismiss_hospital_id_proposal', 'record_quotation_sent',
      'record_quotation_opened', 'record_case_feedback')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    IF f::TEXT LIKE '%record_quotation_opened%' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    ELSE
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
    END IF;
  END LOOP;
END;
$$;

-- Let the API see everything new at once.
NOTIFY pgrst, 'reload schema';

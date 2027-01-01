-- RiayahOS: the consent step is gone. "Medical review" (step 4) needs only the reports sent to
-- a hospital, no longer the patient's recorded consent.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, after 0027 (or later). Safe to run more than once.
-- Nothing is deleted: the rows of report_consents and their history stay as they are, the app
-- only stops using them. Nothing here writes to a patient or a hospital.

DO $$
BEGIN
  IF to_regclass('public.handovers') IS NULL THEN
    RAISE EXCEPTION 'Apply 0027_patient_care.sql first, then this file.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. The proof for each step, as in 0027, with one change: step 4 without the consent.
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
-- 2. Leads whose reports are with a hospital already, and that waited only for the consent,
--    go on by the same proof rules as always. A lead that an admin moved back stays there.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_case UUID;
BEGIN
  FOR v_case IN
    SELECT c.id FROM public.cases c
    WHERE c.workflow_stage = 'reports_received' AND c.deleted_at IS NULL
      AND EXISTS (
        SELECT 1 FROM public.hospital_case_emails e WHERE e.case_id = c.id AND e.status <> 'failed'
      )
  LOOP
    PERFORM private.advance_case(v_case, NULL);
  END LOOP;
END;
$$;

-- Let the API see the change at once.
NOTIFY pgrst, 'reload schema';

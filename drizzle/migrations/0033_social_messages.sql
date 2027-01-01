-- RiayahOS: messages from Instagram and Facebook.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, as the last one, after 0032. Safe to run more than once.
-- The messages themselves need no change here: this file makes the search for a known
-- account fast, and lets staff join an Instagram or Facebook lead with the lead that the same
-- person already has. Nothing here writes to a patient.

-- ---------------------------------------------------------------------------
-- 1. Whose account it is: found by the account that wrote.
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_intake_events_handle
  ON public.lead_intake_events (provider, contact_handle, received_at DESC)
  WHERE contact_handle IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. Joins a young Instagram or Facebook lead with another lead of the same person.
--    The messages, files and readings move over; the emptied lead is hidden, not deleted.
--    Only staff may do it, and never for a lead with other work on it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.join_social_lead(p_from UUID, p_into UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by UUID := private.require_staff_case(p_from);
  v_from public.cases%ROWTYPE;
  v_into public.cases%ROWTYPE;
  v_link RECORD;
  v_found BOOLEAN;
  -- These go along with the patient.
  v_moves CONSTANT TEXT[] := ARRAY['communications', 'lead_messages', 'lead_intake_events',
    'lead_intake_attachments', 'documents', 'document_extractions', 'extracted_facts',
    'medical_reports', 'voice_transcripts', 'lead_attribution', 'tasks', 'follow_ups',
    'urgent_alerts'];
  -- These are history or are made again from the messages: they stay with the hidden lead.
  v_stays CONSTANT TEXT[] := ARRAY['ai_analysis', 'ai_intake_audit', 'ai_logs',
    'ai_triage_assessments', 'lead_ai_briefs', 'lead_conversation_state', 'reply_suggestions',
    'followup_readings', 'insight_readings', 'playbook_items', 'notifications'];
BEGIN
  PERFORM private.require_staff_case(p_into);
  IF p_from = p_into THEN RAISE EXCEPTION 'This is the same lead.'; END IF;
  -- Always in the same order, so that two people who join at once never block each other.
  PERFORM 1 FROM public.cases c WHERE c.id IN (p_from, p_into) ORDER BY c.id FOR UPDATE;
  SELECT * INTO v_from FROM public.cases c WHERE c.id = p_from AND c.deleted_at IS NULL;
  SELECT * INTO v_into FROM public.cases c WHERE c.id = p_into AND c.deleted_at IS NULL;
  IF v_from.id IS NULL OR v_into.id IS NULL THEN RAISE EXCEPTION 'Lead not found.'; END IF;
  IF v_into.status IN ('lost', 'cancelled', 'completed') THEN
    RAISE EXCEPTION 'The other lead is closed. Reopen it first.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.communications m
    WHERE m.case_id = p_from AND m.direction = 'incoming'
      AND m.provider IN ('meta_instagram', 'meta_page')
  ) THEN
    RAISE EXCEPTION 'Only a lead from Instagram or Facebook can be joined.';
  END IF;
  IF private.journey_step(v_from.workflow_stage) > 3 THEN
    RAISE EXCEPTION 'This lead is already too far in its journey to be joined.';
  END IF;

  -- Anything else that hangs on the lead would be lost from sight: then it is not joined.
  FOR v_link IN
    SELECT t.relname AS name, a.attname AS col, EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute p
      WHERE p.attrelid = k.conrelid AND p.attname = 'person_id' AND NOT p.attisdropped
    ) AS has_person
    FROM pg_catalog.pg_constraint k
    JOIN pg_catalog.pg_class t ON t.oid = k.conrelid
    JOIN pg_catalog.pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
    WHERE k.contype = 'f' AND k.confrelid = 'public.cases'::REGCLASS
      AND NOT t.relname = ANY (v_stays)
    -- The checks come before the moves.
    ORDER BY t.relname = ANY (v_moves), t.relname
  LOOP
    IF v_link.name = ANY (v_moves) THEN
      EXECUTE format('UPDATE public.%I SET %I = $2 %s WHERE %I = $1', v_link.name, v_link.col,
        CASE WHEN v_link.has_person THEN ', person_id = $3' ELSE '' END, v_link.col)
        USING p_from, p_into, v_into.person_id;
    ELSE
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE %I = $1)', v_link.name, v_link.col)
        INTO v_found USING p_from;
      IF v_found THEN
        RAISE EXCEPTION 'This lead has other work on it already (%), so it cannot be joined.',
          replace(v_link.name, '_', ' ');
      END IF;
    END IF;
  END LOOP;
  -- The first contact stays the one of the lead that is kept.
  UPDATE public.lead_attribution a SET is_first_touch = false
  WHERE a.case_id = p_into AND a.is_first_touch AND EXISTS (
    SELECT 1 FROM public.lead_attribution b
    WHERE b.case_id = p_into AND b.is_first_touch AND b.id <> a.id AND b.created_at < a.created_at
  );

  PERFORM private.log_case(p_into, 'leads_joined', jsonb_build_object(
    'from', v_from.case_number, 'from_id', p_from), v_by);
  PERFORM private.log_case(p_from, 'leads_joined', jsonb_build_object(
    'into', v_into.case_number, 'into_id', p_into), v_by);
  UPDATE public.cases SET deleted_at = now() WHERE id = p_from;
  UPDATE public.persons p SET deleted_at = now()
  WHERE p.id = v_from.person_id AND p.id <> v_into.person_id AND NOT EXISTS (
    SELECT 1 FROM public.cases c WHERE c.person_id = p.id AND c.deleted_at IS NULL
  );
  PERFORM private.advance_case(p_into, v_by);
END;
$$;
REVOKE ALL ON FUNCTION public.join_social_lead(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_social_lead(UUID, UUID) TO authenticated;

-- Let the API see everything new at once.
-- ---------------------------------------------------------------------------
-- One more setting: whether Meta approved "Human Agent" (replies up to 7 days).
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.app_settings') IS NOT NULL THEN
    ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_key_check;
    ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_key_check
      CHECK (key IN ('ads', 'calls', 'insights', 'first_reply', 'reviews', 'emergency',
        'special_days', 'templates', 'finance', 'invoice', 'embassies', 'assistant',
        'brand', 'brand_kit', 'social_messages'));
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

-- RiayahOS, step 6 (patient retention): the health calendar, the family health circle and
-- the messages on special days.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, after 0027. Safe to run more than once.
-- Nothing here writes to a patient. No lead is moved and nothing is deleted.

DO $$
BEGIN
  IF to_regclass('public.discharge_translations') IS NULL THEN
    RAISE EXCEPTION 'Apply 0027_patient_care.sql first, then this file.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. Two more groups of settings: the special days, and the templates approved by Meta.
-- ---------------------------------------------------------------------------
ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_key_check;
ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_key_check
  CHECK (key IN ('ads', 'calls', 'insights', 'first_reply', 'reviews', 'emergency',
    'special_days', 'templates'));

-- ---------------------------------------------------------------------------
-- 2. What a person may not get from us. For the person, not for one lead: after a finished
--    journey, a message opens a new lead.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.contact_rules (
  person_id UUID PRIMARY KEY REFERENCES public.persons(id) ON DELETE CASCADE,
  -- For good: nothing in RiayahOS takes it back.
  no_greetings_at TIMESTAMPTZ,
  no_greetings_from TEXT CHECK (no_greetings_from IN ('patient', 'staff')),
  do_not_contact_at TIMESTAMPTZ,
  passed_away_at TIMESTAMPTZ,
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 3. The health calendar: only what the hospital wrote, and only once staff confirmed it.
-- ---------------------------------------------------------------------------
-- One row for each hospital paper to read.
CREATE TABLE IF NOT EXISTS public.followup_readings (
  document_id UUID PRIMARY KEY REFERENCES public.documents(id) ON DELETE CASCADE,
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'working', 'done', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS followup_readings_case_idx ON public.followup_readings (case_id);

CREATE TABLE IF NOT EXISTS public.health_followups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  document_id UUID REFERENCES public.documents(id) ON DELETE SET NULL,
  -- The line of the paper, as the hospital wrote it.
  source_line TEXT NOT NULL CHECK (btrim(source_line) <> ''),
  -- The same in Arabic, for the patient.
  what_ar TEXT,
  due_on DATE,
  -- How the date was found, e.g. "6 weeks after 12 Jan".
  due_note TEXT,
  repeat_months INTEGER CHECK (repeat_months BETWEEN 1 AND 60),
  status TEXT NOT NULL DEFAULT 'suggested'
    CHECK (status IN ('suggested', 'confirmed', 'deleted', 'done')),
  decided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('confirmed', 'done')
    OR (due_on IS NOT NULL AND what_ar IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS health_followups_case_idx ON public.health_followups (case_id);
CREATE INDEX IF NOT EXISTS health_followups_due_idx ON public.health_followups (due_on)
  WHERE status = 'confirmed';
-- The same line of the same paper is suggested once, also when it is read again.
CREATE UNIQUE INDEX IF NOT EXISTS health_followups_line_idx
  ON public.health_followups (document_id, md5(source_line));

CREATE OR REPLACE FUNCTION private.on_followup_paper()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.followup_readings (document_id, case_id) VALUES (NEW.id, NEW.case_id)
  ON CONFLICT (document_id) DO NOTHING;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS on_followup_paper ON public.documents;
CREATE TRIGGER on_followup_paper AFTER INSERT ON public.documents
  FOR EACH ROW WHEN (NEW.case_id IS NOT NULL AND NEW.storage_path IS NOT NULL
    AND NEW.document_type::TEXT IN ('discharge_summary', 'hospital_update', 'opd_note', 'report_copies'))
  EXECUTE FUNCTION private.on_followup_paper();

-- The discharge summaries that are there already.
INSERT INTO public.followup_readings (document_id, case_id)
SELECT d.id, d.case_id FROM public.documents d
JOIN public.cases c ON c.id = d.case_id AND c.deleted_at IS NULL
WHERE d.document_type::TEXT = 'discharge_summary' AND d.deleted_at IS NULL
  AND d.storage_path IS NOT NULL
ON CONFLICT (document_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. The family health circle: a note is saved only with how the patient agreed. There is
--    no place for a phone number, because we never write to the family member.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.family_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  -- The message it came from; none for a note that staff wrote.
  message_key TEXT,
  relation TEXT NOT NULL CHECK (relation IN ('mother', 'father', 'wife', 'husband', 'son',
    'daughter', 'brother', 'sister', 'grandmother', 'grandfather', 'relative')),
  first_name TEXT,
  -- In the patient's own words. Empty once a suggestion was not saved.
  need TEXT,
  status TEXT NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested', 'saved', 'dismissed')),
  agreed_how TEXT,
  -- When staff want to offer help for this person.
  offer_on DATE,
  decided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (case_id, message_key, relation),
  CHECK (status <> 'saved' OR (length(btrim(coalesce(agreed_how, ''))) >= 3 AND need IS NOT NULL
    AND decided_at IS NOT NULL))
);

-- ---------------------------------------------------------------------------
-- 5. The messages to one patient that staff approve: a reminder of a follow-up, or an offer
--    for the family.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.retention_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  followup_id UUID REFERENCES public.health_followups(id) ON DELETE CASCADE,
  family_id UUID REFERENCES public.family_notes(id) ON DELETE CASCADE,
  -- The date it is about: the follow-up, or the day staff chose.
  for_date DATE NOT NULL,
  -- What fills the gaps of the template that Meta approved.
  params TEXT[] NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'skipped')),
  text_ar TEXT NOT NULL,
  method TEXT CHECK (method IN ('whatsapp', 'phone')),
  busy_since TIMESTAMPTZ,
  decided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(followup_id, family_id) = 1),
  UNIQUE (followup_id, for_date),
  UNIQUE (family_id, for_date)
);
CREATE INDEX IF NOT EXISTS retention_messages_case_idx ON public.retention_messages (case_id);

-- ---------------------------------------------------------------------------
-- 6. Special days: one batch for each day, approved by an admin as a whole.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.greeting_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- E.g. "eid_fitr:2027": a day that moves after the moon was seen keeps its batch.
  key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  for_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'skipped', 'done')),
  decided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status <> 'approved' OR (decided_by IS NOT NULL AND decided_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS public.greetings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.greeting_batches(id) ON DELETE CASCADE,
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  person_id UUID NOT NULL REFERENCES public.persons(id) ON DELETE CASCADE,
  template TEXT NOT NULL,
  params TEXT[] NOT NULL,
  text_ar TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'removed', 'sent', 'not_sent')),
  -- Why it did not go out, in words for the admin.
  note TEXT,
  busy_since TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  UNIQUE (batch_id, person_id)
);
CREATE INDEX IF NOT EXISTS greetings_case_idx ON public.greetings (case_id);

-- ---------------------------------------------------------------------------
-- 7. Who may not get a message, and why. All leads of the person count.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.message_blocks(p_person UUID)
RETURNS TEXT[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_rule public.contact_rules%ROWTYPE;
  v_all UUID[];
  v_rating INTEGER;
  v_found TEXT[] := '{}';
BEGIN
  SELECT * INTO v_rule FROM public.contact_rules WHERE person_id = p_person;
  IF v_rule.passed_away_at IS NOT NULL THEN v_found := v_found || 'passed_away'::TEXT; END IF;
  IF v_rule.do_not_contact_at IS NOT NULL THEN v_found := v_found || 'do_not_contact'::TEXT; END IF;
  IF v_rule.no_greetings_at IS NOT NULL THEN v_found := v_found || 'no_greetings'::TEXT; END IF;
  SELECT array_agg(c.id) INTO v_all FROM public.cases c
  WHERE c.person_id = p_person AND c.deleted_at IS NULL;
  IF v_all IS NULL THEN RETURN v_found; END IF;
  IF EXISTS (SELECT 1 FROM public.complaint_alerts a WHERE a.case_id = ANY (v_all) AND a.handled_at IS NULL)
  THEN v_found := v_found || 'complaint'::TEXT; END IF;
  IF EXISTS (SELECT 1 FROM public.urgent_alerts u WHERE u.case_id = ANY (v_all) AND u.handled_at IS NULL)
  THEN v_found := v_found || 'urgent'::TEXT; END IF;
  -- The newest rating counts, and a low one that nobody solved.
  SELECT x.rating INTO v_rating FROM (
    SELECT s.rating, s.rated_at AS at FROM public.satisfaction_pulses s
    WHERE s.case_id = ANY (v_all) AND s.rating IS NOT NULL
    UNION ALL
    SELECT f.rating, f.created_at FROM public.case_feedback f
    WHERE f.case_id = ANY (v_all) AND f.rating IS NOT NULL
  ) x ORDER BY x.at DESC LIMIT 1;
  IF v_rating <= 3 OR EXISTS (SELECT 1 FROM public.satisfaction_pulses s
    WHERE s.case_id = ANY (v_all) AND s.rating <= 3 AND s.handled_at IS NULL)
  THEN v_found := v_found || 'low_rating'::TEXT; END IF;
  RETURN v_found;
END;
$$;

CREATE OR REPLACE FUNCTION public.message_blocks(p_person_ids UUID[])
RETURNS TABLE (person_id UUID, reasons TEXT[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT x.id, private.message_blocks(x.id)
  FROM (SELECT DISTINCT unnest(p_person_ids) AS id) x
$$;

-- When the patient left the hospital: the date of the discharge summary, else the day the
-- lead moved there.
CREATE OR REPLACE FUNCTION private.treated_on(p_case UUID)
RETURNS DATE LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(
    (SELECT min(coalesce(d.document_date, (d.created_at AT TIME ZONE 'Asia/Kolkata')::DATE))
     FROM public.documents d
     WHERE d.case_id = p_case AND d.document_type::TEXT = 'discharge_summary'
       AND d.deleted_at IS NULL),
    (SELECT (min(a.created_at) AT TIME ZONE 'Asia/Kolkata')::DATE FROM public.ai_intake_audit a
     WHERE a.case_id = p_case AND a.action = 'stage_change'
       AND a.human_change ->> 'to' = 'discharge'),
    private.back_home_on(p_case))
$$;

-- Everybody who may get a greeting: past patients and those who travel now, newest first.
CREATE OR REPLACE FUNCTION public.greeting_people()
RETURNS TABLE (person_id UUID, case_id UUID, is_past BOOLEAN, treated_on DATE, reasons TEXT[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH found AS MATERIALIZED (
    SELECT c.person_id, c.id, c.created_at, private.journey_step(c.workflow_stage) AS step
    FROM public.cases c
    WHERE c.deleted_at IS NULL AND NOT coalesce(c.is_demo, false)
      AND c.status::TEXT NOT IN ('lost', 'cancelled') AND c.person_id IS NOT NULL
      AND private.journey_step(c.workflow_stage) >= 10
  ), blocks AS MATERIALIZED (
    SELECT p.id, private.message_blocks(p.id) AS reasons
    FROM (SELECT DISTINCT f.person_id AS id FROM found f) p
  )
  SELECT f.person_id, f.id, f.step >= 15,
    CASE WHEN f.step >= 15 THEN private.treated_on(f.id) END, b.reasons
  FROM found f JOIN blocks b ON b.id = f.person_id
  ORDER BY f.created_at DESC, f.id
$$;

-- The day a past patient left the hospital, for a follow-up counted from it.
CREATE OR REPLACE FUNCTION public.treated_on(p_case_id UUID)
RETURNS DATE LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.treated_on(p_case_id)
$$;

-- "Stop" from the patient. True when it is new.
CREATE OR REPLACE FUNCTION public.stop_greetings(p_case_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_person UUID;
BEGIN
  SELECT c.person_id INTO v_person FROM public.cases c WHERE c.id = p_case_id;
  IF v_person IS NULL THEN RETURN false; END IF;
  INSERT INTO public.contact_rules AS r (person_id, no_greetings_at, no_greetings_from)
  VALUES (v_person, clock_timestamp(), 'patient')
  ON CONFLICT (person_id) DO UPDATE
    SET no_greetings_at = excluded.no_greetings_at, no_greetings_from = 'patient',
        updated_at = clock_timestamp()
    WHERE r.no_greetings_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM private.log_case(p_case_id, 'patient_retention',
    jsonb_build_object('event', 'no_greetings', 'from', 'patient'), NULL);
  RETURN true;
END;
$$;

-- Staff mark it on the patient's page. Only an admin takes a mark back, and never "no greetings".
CREATE OR REPLACE FUNCTION public.set_contact_rule(p_case_id UUID, p_rule TEXT, p_on BOOLEAN)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by UUID := private.require_staff_case(p_case_id);
  v_person UUID;
  v_at TIMESTAMPTZ := CASE WHEN p_on THEN clock_timestamp() END;
BEGIN
  IF p_rule IS NULL OR p_on IS NULL OR p_rule NOT IN ('no_greetings', 'do_not_contact', 'passed_away')
  THEN RAISE EXCEPTION 'This cannot be marked.'; END IF;
  IF NOT p_on AND p_rule = 'no_greetings' THEN
    RAISE EXCEPTION 'No greetings is for good.';
  END IF;
  IF NOT p_on AND NOT private.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Only an admin can take this back.';
  END IF;
  SELECT c.person_id INTO v_person FROM public.cases c WHERE c.id = p_case_id;
  INSERT INTO public.contact_rules (person_id) VALUES (v_person) ON CONFLICT DO NOTHING;
  UPDATE public.contact_rules r SET
    no_greetings_from = CASE WHEN p_rule = 'no_greetings' AND r.no_greetings_at IS NULL
      THEN 'staff' ELSE r.no_greetings_from END,
    no_greetings_at = CASE WHEN p_rule = 'no_greetings'
      THEN coalesce(r.no_greetings_at, v_at) ELSE r.no_greetings_at END,
    do_not_contact_at = CASE WHEN p_rule = 'do_not_contact' THEN v_at ELSE r.do_not_contact_at END,
    passed_away_at = CASE WHEN p_rule = 'passed_away' THEN v_at ELSE r.passed_away_at END,
    updated_by = v_by, updated_at = clock_timestamp()
  WHERE r.person_id = v_person;
  PERFORM private.log_case(p_case_id, 'patient_retention',
    jsonb_build_object('event', CASE WHEN p_on THEN p_rule ELSE p_rule || '_off' END,
      'from', 'staff'), v_by);
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. A greeting or an offer for the family is not the follow-up after the discharge (0027).
-- ---------------------------------------------------------------------------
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
  ) OR EXISTS (
    SELECT 1 FROM public.greetings g
    WHERE g.case_id = p_case AND btrim(g.text_ar) = btrim(p_body)
  ) OR EXISTS (
    SELECT 1 FROM public.retention_messages r
    WHERE r.case_id = p_case AND r.family_id IS NOT NULL AND btrim(r.text_ar) = btrim(p_body)
  )
$$;

-- ---------------------------------------------------------------------------
-- 9. Who may do what: staff read, admins read the batches, and only the server and the
--    functions above write.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  f REGPROCEDURE;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'contact_rules', 'followup_readings', 'health_followups', 'family_notes',
    'retention_messages', 'greeting_batches', 'greetings'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS "Staff read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Staff read" ON public.%I FOR SELECT TO authenticated USING (%s)',
      t, CASE WHEN t IN ('greeting_batches', 'greetings')
        THEN 'private.has_role(auth.uid(), ''admin''::public.app_role)'
        ELSE 'private.is_staff(auth.uid())' END);
  END LOOP;
  FOR f IN SELECT p.oid::REGPROCEDURE FROM pg_catalog.pg_proc p
    WHERE (p.pronamespace = 'private'::REGNAMESPACE AND p.proname IN (
        'message_blocks', 'treated_on', 'on_followup_paper', 'is_rating_question'))
      OR (p.pronamespace = 'public'::REGNAMESPACE AND p.proname IN (
        'message_blocks', 'greeting_people', 'treated_on', 'stop_greetings', 'set_contact_rule'))
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
END;
$$;
GRANT EXECUTE ON FUNCTION public.message_blocks(UUID[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.greeting_people() TO service_role;
GRANT EXECUTE ON FUNCTION public.treated_on(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.stop_greetings(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_contact_rule(UUID, TEXT, BOOLEAN) TO authenticated;

-- Let the API see everything new at once.
NOTIFY pgrst, 'reload schema';

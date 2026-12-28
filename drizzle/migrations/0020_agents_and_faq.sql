-- RiayahOS agents, phase 1: the switches, the list of drafts to approve, and the
-- answers (FAQ) that the Follow-up agent may use.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, after 0019. Safe to run more than once.
-- Nothing here can move a lead: stages still move only through the rules of 0019.

DO $$
BEGIN
  IF to_regclass('public.patient_quotation_sends') IS NULL THEN
    RAISE EXCEPTION 'Apply 0019_case_journey_proof.sql first, then this file.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. One row per agent: on or off, and the days for the follow-ups.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agent_settings (
  agent TEXT PRIMARY KEY CHECK (agent IN ('hospital_chaser', 'follow_up')),
  is_on BOOLEAN NOT NULL DEFAULT true,
  -- Days without a patient message, smallest first. Only the Follow-up agent uses them.
  follow_up_days INTEGER[] NOT NULL DEFAULT '{1,3,7}'
    CHECK (cardinality(follow_up_days) BETWEEN 1 AND 5
      AND 1 <= ALL (follow_up_days) AND 60 >= ALL (follow_up_days)),
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.agent_settings (agent) VALUES ('hospital_chaser'), ('follow_up')
ON CONFLICT (agent) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. What an agent prepared for staff: a message to approve, a task, or a decision.
--    Only the server writes here; nothing goes to a patient without a staff member.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agent_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent TEXT NOT NULL CHECK (agent IN ('hospital_chaser', 'follow_up')),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('message', 'task', 'decision')),
  -- Why it was prepared, in words for staff.
  reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
  -- The patient's open question, in English.
  question TEXT,
  text_ar TEXT,
  text_en TEXT,
  -- The silence it belongs to: since when, and which follow-up day.
  round_at TIMESTAMPTZ NOT NULL,
  step_day INTEGER NOT NULL,
  -- The same follow-up is never prepared twice.
  dedupe_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'sent', 'skipped', 'done', 'withdrawn')),
  -- What was really sent, when staff changed the text.
  final_text TEXT,
  decided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (kind <> 'message' OR (btrim(coalesce(text_ar, '')) <> '' AND btrim(coalesce(text_en, '')) <> ''))
);
CREATE INDEX IF NOT EXISTS agent_drafts_case_idx ON public.agent_drafts (case_id, created_at DESC);
CREATE INDEX IF NOT EXISTS agent_drafts_waiting_idx ON public.agent_drafts (created_at)
  WHERE status = 'waiting';

-- ---------------------------------------------------------------------------
-- 3. The answers. An agent uses one only after an admin has checked it.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.faq_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_en TEXT NOT NULL CHECK (btrim(question_en) <> '' AND length(question_en) <= 200),
  question_ar TEXT NOT NULL CHECK (btrim(question_ar) <> '' AND length(question_ar) <= 200),
  answer_en TEXT NOT NULL CHECK (btrim(answer_en) <> '' AND length(answer_en) <= 800),
  answer_ar TEXT NOT NULL CHECK (btrim(answer_ar) <> '' AND length(answer_ar) <= 800),
  is_checked BOOLEAN NOT NULL DEFAULT false,
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- First texts for the owner to check. Only into an empty table, so that nothing
-- comes back after it was changed or deleted.
INSERT INTO public.faq_answers (question_en, question_ar, answer_en, answer_ar)
SELECT * FROM (VALUES
  ('Do you help with the medical visa?',
   'هل تساعدونا في التأشيرة العلاجية؟',
   'Yes. The hospital gives an invitation letter for the medical visa, for the patient and up to 3 companions. We arrange the letter for you. The embassy decides on the visa.',
   'نعم. المستشفى يعطيكم خطاب دعوة للتأشيرة العلاجية، للمريض ومعه حتى 3 مرافقين، وإحنا نرتب لكم الخطاب. وقرار التأشيرة يرجع للسفارة.'),
  ('Where will we stay?',
   'وين بنسكن؟',
   'We help you find a place to stay near the hospital that suits you and your family.',
   'نساعدكم تلقون سكن قريب من المستشفى يناسبكم ويناسب عايلتكم.'),
  ('Is there halal food and a mosque nearby?',
   'هل يتوفر أكل حلال ومسجد قريب؟',
   'Yes. Halal food is easy to find, and we show you the nearest mosque to your stay.',
   'نعم، الأكل الحلال متوفر، وندلكم على أقرب مسجد من سكنكم.'),
  ('How do we pay for the treatment?',
   'كيف ندفع تكاليف العلاج؟',
   'You pay for the treatment directly to the hospital, not to RiayahCare.',
   'الدفع للعلاج يكون مباشرة للمستشفى، مو لنا.'),
  ('Is there someone who speaks Arabic?',
   'هل يوجد مترجم عربي؟',
   'Yes. We arrange an Arabic translator to be with you at the hospital.',
   'نعم، نرتب لكم مترجم عربي يكون معكم في المستشفى.'),
  ('Will someone meet us at the airport?',
   'هل فيه أحد يستقبلنا في المطار؟',
   'Yes. Send us your flight details and we arrange for someone to meet you at the airport.',
   'نعم، أرسلوا لنا تفاصيل رحلتكم ونرتب لكم الاستقبال من المطار.'),
  ('What happens after we go home?',
   'كيف تكون المتابعة بعد رجوعنا؟',
   'We stay in touch with you after you return, and we pass your questions and reports to your doctor at the hospital.',
   'نبقى على تواصل معكم بعد رجوعكم، ونوصل أسئلتكم وتقاريركم لطبيبكم في المستشفى.')
) AS seed (question_en, question_ar, answer_en, answer_ar)
WHERE NOT EXISTS (SELECT 1 FROM public.faq_answers);

-- ---------------------------------------------------------------------------
-- 4. Who may do what: staff see the drafts; only admins see and change the
--    switches and the answers.
-- ---------------------------------------------------------------------------
ALTER TABLE public.agent_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.faq_answers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_settings, public.agent_drafts, public.faq_answers
  FROM anon, authenticated;
GRANT ALL ON public.agent_settings, public.agent_drafts, public.faq_answers TO service_role;
GRANT SELECT ON public.agent_drafts TO authenticated;
GRANT SELECT, UPDATE ON public.agent_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.faq_answers TO authenticated;

DROP POLICY IF EXISTS "Staff read agent drafts" ON public.agent_drafts;
CREATE POLICY "Staff read agent drafts" ON public.agent_drafts
  FOR SELECT TO authenticated USING (private.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Admins manage agent settings" ON public.agent_settings;
CREATE POLICY "Admins manage agent settings" ON public.agent_settings
  FOR ALL TO authenticated
  USING (private.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (private.has_role(auth.uid(), 'admin'::public.app_role));

DROP POLICY IF EXISTS "Admins manage answers" ON public.faq_answers;
CREATE POLICY "Admins manage answers" ON public.faq_answers
  FOR ALL TO authenticated
  USING (private.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (private.has_role(auth.uid(), 'admin'::public.app_role));

-- Let the API see everything new at once.
NOTIFY pgrst, 'reload schema';

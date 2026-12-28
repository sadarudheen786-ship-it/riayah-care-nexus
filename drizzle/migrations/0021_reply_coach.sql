-- The Reply coach: suggestions for staff next to the WhatsApp reply box, and alerts
-- when a patient's message has urgent medical words.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor. Safe to run more than once.
-- Nothing here writes to a patient or moves a lead.

-- ---------------------------------------------------------------------------
-- 1. One suggestion per lead and latest patient message, so that the AI is asked once.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reply_suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  -- The patient message it answers: "c:" + communications.id or "m:" + lead_messages.id.
  message_key TEXT NOT NULL,
  message_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'working' CHECK (status IN ('working', 'ready', 'failed')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  attempts INTEGER NOT NULL DEFAULT 1,
  -- Why there is no suggestion, in words for staff.
  note TEXT,
  result JSONB,
  model TEXT,
  ready_at TIMESTAMPTZ,
  -- When staff first saw it.
  shown_at TIMESTAMPTZ,
  feedback TEXT CHECK (feedback IN ('up', 'down')),
  feedback_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  feedback_at TIMESTAMPTZ,
  UNIQUE (case_id, message_key),
  CHECK (status <> 'ready' OR result IS NOT NULL)
);

-- ---------------------------------------------------------------------------
-- 2. Urgent medical words in a patient's message. Open until staff handled it.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.urgent_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  message_key TEXT NOT NULL,
  message_at TIMESTAMPTZ NOT NULL,
  words TEXT[] NOT NULL CHECK (cardinality(words) > 0),
  email_status TEXT NOT NULL DEFAULT 'waiting' CHECK (email_status IN ('waiting', 'sent', 'skipped')),
  emailed_at TIMESTAMPTZ,
  handled_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  handled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- One message never alerts twice.
  UNIQUE (case_id, message_key)
);
CREATE INDEX IF NOT EXISTS urgent_alerts_open_idx ON public.urgent_alerts (created_at)
  WHERE handled_at IS NULL;

-- ---------------------------------------------------------------------------
-- 3. Staff read both; only the server writes.
-- ---------------------------------------------------------------------------
ALTER TABLE public.reply_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.urgent_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reply_suggestions, public.urgent_alerts FROM anon, authenticated;
GRANT ALL ON public.reply_suggestions, public.urgent_alerts TO service_role;
GRANT SELECT ON public.reply_suggestions, public.urgent_alerts TO authenticated;

DROP POLICY IF EXISTS "Staff read reply suggestions" ON public.reply_suggestions;
CREATE POLICY "Staff read reply suggestions" ON public.reply_suggestions
  FOR SELECT TO authenticated USING (private.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Staff read urgent alerts" ON public.urgent_alerts;
CREATE POLICY "Staff read urgent alerts" ON public.urgent_alerts
  FOR SELECT TO authenticated USING (private.is_staff(auth.uid()));

-- Let the API see everything new at once.
NOTIFY pgrst, 'reload schema';

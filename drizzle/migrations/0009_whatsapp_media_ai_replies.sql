-- WhatsApp media download, AI reading and automatic replies.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner applies it
-- (npm --prefix scripts/migration run apply-schema applies only files not yet applied).
-- Safe to run once on a database that already has migrations 0000-0008.

-- 1. Automatic replies are logged in the lead's message history next to inbound messages.
ALTER TABLE public.lead_messages DROP CONSTRAINT IF EXISTS lead_messages_direction_check;
ALTER TABLE public.lead_messages
  ADD CONSTRAINT lead_messages_direction_check CHECK (direction IN ('inbound', 'outbound'));

-- 2. WhatsApp attachments can wait for download ("download pending") and for AI reading.
ALTER TABLE public.lead_intake_attachments
  ADD COLUMN download_status TEXT NOT NULL DEFAULT 'stored'
    CHECK (download_status IN ('stored', 'pending', 'failed')),
  ADD COLUMN provider_media_id TEXT,
  ADD COLUMN ai_status TEXT
    CHECK (ai_status IN ('pending', 'processing', 'completed', 'failed', 'unsupported', 'skipped')),
  ADD COLUMN status_note TEXT,
  ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX idx_lead_intake_attachments_pending
  ON public.lead_intake_attachments(download_status)
  WHERE download_status <> 'stored';

-- 3. Per-lead WhatsApp conversation state for automatic replies: new -> welcomed -> report_received.
--    `version` lets concurrent webhook deliveries claim a reply exactly once.
CREATE TABLE public.lead_conversation_state (
  lead_id UUID PRIMARY KEY REFERENCES public.cases(id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'whatsapp' CHECK (channel = 'whatsapp'),
  state TEXT NOT NULL CHECK (state IN ('new', 'welcomed', 'report_received')),
  language TEXT CHECK (language IN ('ar', 'en')),
  welcomed_at TIMESTAMPTZ,
  report_ack_at TIMESTAMPTZ,
  last_inbound_at TIMESTAMPTZ NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.lead_conversation_state TO authenticated;
GRANT ALL ON public.lead_conversation_state TO service_role;
REVOKE ALL ON public.lead_conversation_state FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.lead_conversation_state FROM authenticated;
ALTER TABLE public.lead_conversation_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Staff can read lead conversation state" ON public.lead_conversation_state
  FOR SELECT TO authenticated USING (private.is_staff(auth.uid()));

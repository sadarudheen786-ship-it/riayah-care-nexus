-- AI reading status for WhatsApp text messages, so a reading cut short by the daily free
-- Workers AI limit is kept "pending" and retried automatically (attachments already have
-- ai_status from 0009). Written for the claude/whatsapp-ai branch. NOT applied automatically:
-- the owner applies it (npm --prefix scripts/migration run apply-schema applies only files
-- not yet applied). Safe to run once after 0009.

ALTER TABLE public.lead_intake_events
  ADD COLUMN IF NOT EXISTS ai_status TEXT
    CHECK (ai_status IN ('pending', 'processing', 'completed', 'failed', 'skipped')),
  ADD COLUMN IF NOT EXISTS ai_status_note TEXT;

-- The retry job looks only at events still waiting for AI.
CREATE INDEX IF NOT EXISTS idx_lead_intake_events_ai_pending
  ON public.lead_intake_events(updated_at)
  WHERE ai_status IN ('pending', 'processing');

-- Attachments waiting for AI are picked oldest-touched first.
CREATE INDEX IF NOT EXISTS idx_lead_intake_attachments_ai_pending
  ON public.lead_intake_attachments(updated_at)
  WHERE ai_status IN ('pending', 'processing');

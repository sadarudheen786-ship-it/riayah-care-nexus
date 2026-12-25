-- Emails sent to hospital international desks asking for a medical opinion,
-- with reminder and reply tracking. Written by the server; staff can read.
CREATE TABLE IF NOT EXISTS public.hospital_case_emails (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  hospital_id UUID REFERENCES public.hospitals(id) ON DELETE SET NULL,
  hospital_name TEXT NOT NULL,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  provider_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'sent'
    CHECK (status IN ('sent', 'failed', 'replied', 'cancelled')),
  error_message TEXT,
  sent_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reminder_count INTEGER NOT NULL DEFAULT 0,
  last_reminder_at TIMESTAMPTZ,
  replied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hospital_case_emails_case_idx
  ON public.hospital_case_emails (case_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS hospital_case_emails_waiting_idx
  ON public.hospital_case_emails (status, reminder_count, sent_at);

ALTER TABLE public.hospital_case_emails ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can view hospital emails" ON public.hospital_case_emails;
CREATE POLICY "Staff can view hospital emails"
  ON public.hospital_case_emails FOR SELECT TO authenticated
  USING (private.is_staff(auth.uid()));

REVOKE ALL ON public.hospital_case_emails FROM anon;
GRANT SELECT ON public.hospital_case_emails TO authenticated;
GRANT ALL ON public.hospital_case_emails TO service_role;

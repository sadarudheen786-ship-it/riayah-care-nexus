-- What doctors answered: one row per lead and hospital, for the Doctors pages and
-- for "similar past cases" on a lead. Also the list of received hospital emails
-- that the timed job still has to read (it prepares the quotation as well).
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor. Safe to run more than once.

-- 1. The doctor's photo, in the private hospital-photos bucket.
ALTER TABLE public.doctors ADD COLUMN IF NOT EXISTS photo_path TEXT;

-- 2. Doctors' answers. The condition itself stays on the lead (cases).
CREATE TABLE IF NOT EXISTS public.doctor_opinions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
  doctor_id UUID REFERENCES public.doctors(id) ON DELETE SET NULL,
  treatment_plan TEXT,
  cost_low NUMERIC,
  cost_high NUMERIC,
  cost_currency TEXT,
  hospital_days_low INTEGER,
  hospital_days_high INTEGER,
  india_days_low INTEGER,
  india_days_high INTEGER,
  -- What the doctor asked for: reports, tests, questions.
  questions TEXT[] NOT NULL DEFAULT '{}',
  -- False while only the AI has read it; true once staff checked the quotation.
  is_checked BOOLEAN NOT NULL DEFAULT false,
  answered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (case_id, hospital_id)
);
CREATE INDEX IF NOT EXISTS doctor_opinions_doctor_idx
  ON public.doctor_opinions (doctor_id, answered_at DESC);

ALTER TABLE public.doctor_opinions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.doctor_opinions FROM anon, authenticated;
GRANT SELECT ON public.doctor_opinions TO authenticated;
GRANT ALL ON public.doctor_opinions TO service_role;
DROP POLICY IF EXISTS "Staff read doctor opinions" ON public.doctor_opinions;
CREATE POLICY "Staff read doctor opinions"
  ON public.doctor_opinions FOR SELECT TO authenticated
  USING (private.is_staff(auth.uid()));

-- 3. Received hospital emails for the timed job. Only the server uses this table.
CREATE TABLE IF NOT EXISTS public.hospital_reply_jobs (
  communication_id UUID PRIMARY KEY REFERENCES public.communications(id) ON DELETE CASCADE,
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'done', 'nothing', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_try_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  prepare_quotation BOOLEAN NOT NULL DEFAULT true,
  -- The quotation this job made or added to, and its updated_at right after. While
  -- they are equal nobody has edited it, so a second hospital's reply may be added.
  quotation_id UUID REFERENCES public.patient_quotations(id) ON DELETE SET NULL,
  quotation_version TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hospital_reply_jobs_waiting_idx
  ON public.hospital_reply_jobs (next_try_at) WHERE status = 'waiting';
ALTER TABLE public.hospital_reply_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hospital_reply_jobs FROM anon, authenticated;
GRANT ALL ON public.hospital_reply_jobs TO service_role;

-- 4. Replies received before today fill the doctors list, but make no quotations.
INSERT INTO public.hospital_reply_jobs (communication_id, case_id, prepare_quotation)
SELECT id, case_id, false
FROM public.communications
WHERE provider = 'resend_inbound' AND case_id IS NOT NULL AND deleted_at IS NULL
ON CONFLICT (communication_id) DO NOTHING;

NOTIFY pgrst, 'reload schema';

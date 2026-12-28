-- RiayahOS agents, step 1 (sales and conversion): the fixed first reply, the doctor video
-- call, and the trust pack with approved patient reviews.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, after 0022. Safe to run more than once.
-- Nothing here writes to a patient, changes a lead or deletes data.

DO $$
BEGIN
  IF to_regclass('public.app_settings') IS NULL OR to_regclass('public.case_feedback') IS NULL THEN
    RAISE EXCEPTION 'Apply 0019_case_journey_proof.sql and 0022_growth_agents.sql first, then this file.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. The texts of the first reply are one more group of settings: "first_reply".
-- ---------------------------------------------------------------------------
ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_key_check;
ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_key_check
  CHECK (key IN ('ads', 'calls', 'insights', 'first_reply'));

-- ---------------------------------------------------------------------------
-- 2. Up to two more photos of a hospital, next to its main photo.
-- ---------------------------------------------------------------------------
ALTER TABLE public.hospitals ADD COLUMN IF NOT EXISTS extra_photos TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE public.hospitals DROP CONSTRAINT IF EXISTS hospitals_extra_photos_check;
ALTER TABLE public.hospitals ADD CONSTRAINT hospitals_extra_photos_check
  CHECK (cardinality(extra_photos) <= 2);

-- ---------------------------------------------------------------------------
-- 3. Video calls with the hospital's doctor. Staff read; only the server writes.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.doctor_calls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  -- The request to the hospital: its email thread carries this call too.
  request_id UUID NOT NULL REFERENCES public.hospital_case_emails(id) ON DELETE CASCADE,
  hospital_name TEXT NOT NULL,
  hospital_name_ar TEXT,
  doctor_name TEXT,
  doctor_name_ar TEXT,
  slots TIMESTAMPTZ[] NOT NULL CHECK (cardinality(slots) = 3),
  -- The patient's time zone, from the phone's country code.
  time_zone TEXT NOT NULL,
  email_text TEXT NOT NULL CHECK (length(email_text) <= 4000),
  -- draft: the email waits for approval. asked: waits for the hospital. ready: the hospital
  -- replied, and the message to the patient waits for approval. confirmed: the patient knows.
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'asked', 'ready', 'confirmed', 'done', 'closed')),
  -- Set while a message is on its way, so that it goes out once.
  busy_since TIMESTAMPTZ,
  asked_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  asked_at TIMESTAMPTZ,
  -- What the hospital wrote, as a person reads it next to the time that was found in it.
  hospital_words TEXT,
  hospital_replied_at TIMESTAMPTZ,
  starts_at TIMESTAMPTZ,
  meeting_url TEXT CHECK (meeting_url ~ '^https://' AND length(meeting_url) <= 600),
  note TEXT,
  told_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  told_at TIMESTAMPTZ,
  -- The reminders one hour before: to the patient, and to the owner.
  patient_reminder TEXT CHECK (patient_reminder IN ('sent', 'email', 'not_possible')),
  owner_reminded_at TIMESTAMPTZ,
  outcome TEXT CHECK (outcome IN ('very_positive', 'has_questions', 'not_convinced')),
  outcome_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  outcome_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('confirmed', 'done') OR (starts_at IS NOT NULL AND meeting_url IS NOT NULL))
);
-- One open call for each hospital that a lead was sent to.
CREATE UNIQUE INDEX IF NOT EXISTS doctor_calls_one_open ON public.doctor_calls (request_id)
  WHERE status IN ('draft', 'asked', 'ready', 'confirmed');
CREATE INDEX IF NOT EXISTS doctor_calls_case_idx ON public.doctor_calls (case_id, created_at DESC);
CREATE INDEX IF NOT EXISTS doctor_calls_next_idx ON public.doctor_calls (starts_at)
  WHERE status = 'confirmed';

-- ---------------------------------------------------------------------------
-- 4. Patient reviews that may be shown to other patients. Only an admin approves one,
--    after the patient agreed. No names: only the treatment and the country.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.patient_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The feedback that staff wrote down in the patient's case.
  feedback_id UUID NOT NULL UNIQUE REFERENCES public.case_feedback(id) ON DELETE CASCADE,
  treatment TEXT NOT NULL CHECK (btrim(treatment) <> '' AND length(treatment) <= 200),
  country_ar TEXT NOT NULL DEFAULT '' CHECK (length(country_ar) <= 60),
  text_ar TEXT NOT NULL CHECK (btrim(text_ar) <> '' AND length(text_ar) <= 400),
  patient_agreed BOOLEAN NOT NULL CHECK (patient_agreed),
  approved_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 5. Trust packs: a message about the hospital and the doctor, after a quotation.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trust_packs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  quotation_id UUID REFERENCES public.patient_quotations(id) ON DELETE SET NULL,
  text_ar TEXT NOT NULL CHECK (length(text_ar) <= 4000),
  -- Photos in the hospital-photos bucket: [{"path": "...", "label": "..."}].
  photos JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_array_length(photos) <= 3),
  -- What RiayahOS does not know yet, for staff only.
  missing TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'skipped')),
  busy_since TIMESTAMPTZ,
  method TEXT CHECK (method IN ('whatsapp', 'phone')),
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS trust_packs_one_draft ON public.trust_packs (case_id)
  WHERE status = 'draft';
CREATE INDEX IF NOT EXISTS trust_packs_case_idx ON public.trust_packs (case_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 6. Who may do what: staff read, and only the server writes.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['doctor_calls', 'patient_reviews', 'trust_packs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS "Staff read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Staff read" ON public.%I FOR SELECT TO authenticated '
      || 'USING (private.is_staff(auth.uid()))', t);
  END LOOP;
END;
$$;

-- Let the API see everything new at once.
NOTIFY pgrst, 'reload schema';

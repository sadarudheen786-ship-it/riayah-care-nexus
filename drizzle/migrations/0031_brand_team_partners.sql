-- RiayahOS, step 9 (brand, team and partners): the brand settings and the brand kit, the
-- training scores, what we know of a hospital's market for the negotiation pack, and the
-- clinics in the Gulf that our patients came from.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, after 0030. Safe to run more than once.
-- Nothing here writes to a patient, a hospital or a clinic, no lead is moved and nothing
-- is deleted. No table here holds a patient's name, phone or report.

DO $$
BEGIN
  IF to_regclass('public.backup_runs') IS NULL THEN
    RAISE EXCEPTION 'Apply 0030_intelligence.sql first, then this file.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. Two more settings: how the company speaks, and the colours and fonts of the kit.
-- ---------------------------------------------------------------------------
ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_key_check;
ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_key_check
  CHECK (key IN ('ads', 'calls', 'insights', 'first_reply', 'reviews', 'emergency',
    'special_days', 'templates', 'finance', 'invoice', 'embassies', 'assistant',
    'brand', 'brand_kit'));

-- ---------------------------------------------------------------------------
-- 2. The files of the brand kit, in a private place that no login can open. The server
--    hands them to staff. There is no kind for hospital photos, on purpose.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.brand_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('logo', 'whatsapp_card', 'quotation_header', 'social_post')),
  name TEXT NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 120),
  path TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes > 0),
  added_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('brand-kit', 'brand-kit', false, 8388608,
  ARRAY['image/svg+xml', 'image/png', 'image/jpeg', 'image/webp', 'application/pdf'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- 3. Training. The lessons are made from the steps, texts and rules in use. A fingerprint
--    tells which version of a lesson was checked by the admin, and which one a quiz was about.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.training_checks (
  lesson TEXT PRIMARY KEY CHECK (lesson ~ '^[a-z_]{1,40}$'),
  fingerprint TEXT NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{16}$'),
  -- Empty for the version that was there first.
  checked_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.training_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  lesson TEXT NOT NULL CHECK (lesson ~ '^[a-z_]{1,40}$'),
  fingerprint TEXT NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{16}$'),
  -- Which five questions they were. The same five count once.
  seed TEXT NOT NULL CHECK (length(seed) BETWEEN 1 AND 40),
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 5),
  taken_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (staff_id, lesson, seed)
);

-- The proof rules as they are in the database now, for the lessons. No patient data.
CREATE OR REPLACE FUNCTION public.proof_rules()
RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.prosrc FROM pg_catalog.pg_proc p
  WHERE p.pronamespace = 'private'::REGNAMESPACE AND p.proname = 'missing_proof'
  ORDER BY p.pronargs DESC LIMIT 1
$$;

-- ---------------------------------------------------------------------------
-- 4. Negotiation pack: how many patients from abroad a hospital treats in a year.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hospital_market (
  hospital_id UUID PRIMARY KEY REFERENCES public.hospitals(id) ON DELETE CASCADE,
  patients_per_year INTEGER NOT NULL CHECK (patients_per_year BETWEEN 1 AND 1000000),
  source TEXT CHECK (length(source) <= 200),
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 5. Clinics and doctors in the Gulf. The numbers of patients are counted each time and not
--    saved. A row is made when the admin writes something down or a message goes out.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.clinic_partners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The name without spelling differences: "clinic:..." or "doctor:...".
  key TEXT NOT NULL UNIQUE CHECK (key ~ '^(clinic|doctor):.' AND length(key) <= 250),
  name TEXT NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 200),
  country TEXT CHECK (length(country) <= 100),
  city TEXT CHECK (length(city) <= 100),
  specialty TEXT CHECK (length(specialty) <= 200),
  email TEXT CHECK (length(email) <= 254),
  whatsapp TEXT CHECK (whatsapp ~ '^[1-9][0-9]{7,14}$'),
  note TEXT CHECK (length(note) <= 500),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN
    ('new', 'contacted', 'replied', 'meeting', 'partner', 'not_interested')),
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- What was approved and sent, one clinic at a time.
CREATE TABLE IF NOT EXISTS public.clinic_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinic_partners(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'whatsapp')),
  subject TEXT CHECK (length(subject) <= 200),
  body TEXT NOT NULL CHECK (btrim(body) <> '' AND length(body) <= 8000),
  status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  approved_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS clinic_messages_clinic
  ON public.clinic_messages (clinic_id, created_at DESC);
-- Only one message at all may be on its way: no bulk sending.
CREATE UNIQUE INDEX IF NOT EXISTS clinic_messages_one_at_a_time
  ON public.clinic_messages ((true)) WHERE status = 'sending';

-- ---------------------------------------------------------------------------
-- 6. Who may do what. Only the server writes. Staff see the kit, the state of the lessons and
--    their own scores; admins see everything.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'brand_files', 'training_checks', 'training_scores', 'hospital_market',
    'clinic_partners', 'clinic_messages'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS "Who may read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Who may read" ON public.%I FOR SELECT TO authenticated USING (%s)',
      t, CASE
        WHEN t IN ('brand_files', 'training_checks') THEN 'private.is_staff(auth.uid())'
        WHEN t = 'training_scores' THEN
          'private.has_role(auth.uid(), ''admin''::public.app_role) OR (private.is_staff(auth.uid()) '
          || 'AND staff_id IN (SELECT u.id FROM public.users u WHERE u.auth_user_id = auth.uid()))'
        ELSE 'private.has_role(auth.uid(), ''admin''::public.app_role)' END);
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.proof_rules() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.proof_rules() TO service_role;

-- Let the API see everything new at once.
NOTIFY pgrst, 'reload schema';

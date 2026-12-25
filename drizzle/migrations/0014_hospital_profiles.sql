-- Hospital profiles: a photo with its credit line, when the profile was last
-- checked, and several email contacts per hospital (opinion, admission, billing).
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor. Safe to run more than once.

-- 1. Profile fields on hospitals.
ALTER TABLE public.hospitals
  ADD COLUMN IF NOT EXISTS photo_path TEXT,
  ADD COLUMN IF NOT EXISTS photo_credit TEXT,
  ADD COLUMN IF NOT EXISTS photo_source_url TEXT,
  ADD COLUMN IF NOT EXISTS profile_checked_at DATE;

-- 2. Email contacts per hospital. "opinion" is used by Send to hospital.
CREATE TABLE IF NOT EXISTS public.hospital_contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'opinion'
    CHECK (purpose IN ('opinion', 'admission', 'billing', 'other')),
  label TEXT,
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hospital_contacts_hospital_idx
  ON public.hospital_contacts (hospital_id, purpose);
-- At most one default contact per hospital and purpose.
CREATE UNIQUE INDEX IF NOT EXISTS hospital_contacts_one_default_idx
  ON public.hospital_contacts (hospital_id, purpose) WHERE is_default;
-- The same address is listed once per purpose.
CREATE UNIQUE INDEX IF NOT EXISTS hospital_contacts_unique_email_idx
  ON public.hospital_contacts (hospital_id, purpose, lower(email));

ALTER TABLE public.hospital_contacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hospital_contacts FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.hospital_contacts TO authenticated;
GRANT ALL ON public.hospital_contacts TO service_role;

DROP POLICY IF EXISTS "Staff read hospital contacts" ON public.hospital_contacts;
CREATE POLICY "Staff read hospital contacts"
  ON public.hospital_contacts FOR SELECT TO authenticated
  USING (private.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Admins write hospital contacts" ON public.hospital_contacts;
CREATE POLICY "Admins write hospital contacts"
  ON public.hospital_contacts FOR ALL TO authenticated
  USING (private.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (private.has_role(auth.uid(), 'admin'::public.app_role));

-- 3. Private bucket for hospital photos (JPEG, PNG or WebP, up to 5 MB).
-- Staff see photos through short-lived signed URLs; only admins upload or change them.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'hospital-photos',
  'hospital-photos',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Staff read hospital photos" ON storage.objects;
CREATE POLICY "Staff read hospital photos" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'hospital-photos' AND private.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Admins upload hospital photos" ON storage.objects;
CREATE POLICY "Admins upload hospital photos" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'hospital-photos' AND private.has_role(auth.uid(), 'admin'::public.app_role)
  );

DROP POLICY IF EXISTS "Admins update hospital photos" ON storage.objects;
CREATE POLICY "Admins update hospital photos" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'hospital-photos' AND private.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (
    bucket_id = 'hospital-photos' AND private.has_role(auth.uid(), 'admin'::public.app_role)
  );

DROP POLICY IF EXISTS "Admins delete hospital photos" ON storage.objects;
CREATE POLICY "Admins delete hospital photos" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'hospital-photos' AND private.has_role(auth.uid(), 'admin'::public.app_role));

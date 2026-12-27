-- Patient quotations: the bilingual document a coordinator prepares for a lead,
-- and the hospital wording it reuses (Arabic name, "about" text, website page).
-- Kept apart from public.quotations, which holds RiayahCare's own fees and
-- profit: nothing in this table may ever carry them.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor. Safe to run more than once.

-- 1. Hospital wording for quotations: { nameAr, cityAr, about, centres, pageUrl }.
ALTER TABLE public.hospitals
  ADD COLUMN IF NOT EXISTS quotation_details JSONB;

-- 2. One row per quotation. "document" is checked by src/lib/quotation-draft.ts.
CREATE SEQUENCE IF NOT EXISTS public.patient_quotation_number_seq;
REVOKE ALL ON SEQUENCE public.patient_quotation_number_seq FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.patient_quotations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  quotation_number TEXT NOT NULL UNIQUE,
  document JSONB NOT NULL,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS patient_quotations_case_idx
  ON public.patient_quotations (case_id, created_at DESC);
CREATE INDEX IF NOT EXISTS patient_quotations_updated_idx
  ON public.patient_quotations (updated_at DESC);

-- 3. The database gives the number (Q-RC-2026-0001) and keeps it and the lead fixed.
CREATE OR REPLACE FUNCTION private.patient_quotation_before_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  n TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    n := nextval('public.patient_quotation_number_seq')::TEXT;
    NEW.quotation_number := 'Q-RC-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY')
      || '-' || lpad(n, greatest(4, length(n)), '0');
  ELSE
    NEW.quotation_number := OLD.quotation_number;
    NEW.case_id := OLD.case_id;
    NEW.created_by := OLD.created_by;
    NEW.created_at := OLD.created_at;
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.patient_quotation_before_write() FROM PUBLIC;

DROP TRIGGER IF EXISTS patient_quotation_before_write ON public.patient_quotations;
CREATE TRIGGER patient_quotation_before_write
  BEFORE INSERT OR UPDATE ON public.patient_quotations
  FOR EACH ROW EXECUTE FUNCTION private.patient_quotation_before_write();

-- 4. Staff only. No delete from the app.
ALTER TABLE public.patient_quotations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.patient_quotations FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.patient_quotations TO authenticated;
GRANT ALL ON public.patient_quotations TO service_role;

DROP POLICY IF EXISTS "Staff read patient quotations" ON public.patient_quotations;
CREATE POLICY "Staff read patient quotations"
  ON public.patient_quotations FOR SELECT TO authenticated
  USING (private.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Staff add patient quotations" ON public.patient_quotations;
CREATE POLICY "Staff add patient quotations"
  ON public.patient_quotations FOR INSERT TO authenticated
  WITH CHECK (private.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Staff change patient quotations" ON public.patient_quotations;
CREATE POLICY "Staff change patient quotations"
  ON public.patient_quotations FOR UPDATE TO authenticated
  USING (private.is_staff(auth.uid()))
  WITH CHECK (private.is_staff(auth.uid()));

-- Let the API see the new table and column at once.
NOTIFY pgrst, 'reload schema';

-- Private links to patient quotations: whoever has the link can open the
-- quotation on a phone without signing in, until its "valid until" date or until
-- staff turn the link off. One link per quotation, in its own table so that
-- making a link does not count as a change to the quotation.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, after 0016. Safe to run more than once.

CREATE TABLE IF NOT EXISTS public.patient_quotation_links (
  quotation_id UUID PRIMARY KEY
    REFERENCES public.patient_quotations(id) ON DELETE CASCADE,
  -- 64 random characters (244 random bits), so a link cannot be guessed.
  token TEXT NOT NULL UNIQUE
    DEFAULT replace(gen_random_uuid()::TEXT || gen_random_uuid()::TEXT, '-', ''),
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Staff only. Patients never read this table: the server looks the link up for them.
-- Staff may not choose or change a token, so it is always the random one above.
ALTER TABLE public.patient_quotation_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.patient_quotation_links FROM anon, authenticated;
GRANT SELECT, DELETE ON public.patient_quotation_links TO authenticated;
GRANT INSERT (quotation_id, created_by) ON public.patient_quotation_links TO authenticated;
GRANT ALL ON public.patient_quotation_links TO service_role;

DROP POLICY IF EXISTS "Staff read quotation links" ON public.patient_quotation_links;
CREATE POLICY "Staff read quotation links"
  ON public.patient_quotation_links FOR SELECT TO authenticated
  USING (private.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Staff make quotation links" ON public.patient_quotation_links;
CREATE POLICY "Staff make quotation links"
  ON public.patient_quotation_links FOR INSERT TO authenticated
  WITH CHECK (private.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Staff turn off quotation links" ON public.patient_quotation_links;
CREATE POLICY "Staff turn off quotation links"
  ON public.patient_quotation_links FOR DELETE TO authenticated
  USING (private.is_staff(auth.uid()));

-- Let the API see the new table at once.
NOTIFY pgrst, 'reload schema';

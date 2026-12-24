-- Finance is for admins only. Other staff can no longer read or change
-- finance rows, even through the API.
DROP POLICY IF EXISTS "Staff can manage finance" ON public.finance;
DROP POLICY IF EXISTS "Admins manage finance" ON public.finance;
CREATE POLICY "Admins manage finance"
  ON public.finance FOR ALL TO authenticated
  USING (private.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (private.has_role(auth.uid(), 'admin'::public.app_role));

-- Internal AI background: treatment options usually considered for the
-- condition the report states. Staff only; the hospital decides the plan.
ALTER TABLE public.lead_ai_briefs
  ADD COLUMN IF NOT EXISTS possible_treatments TEXT[] NOT NULL DEFAULT '{}'::TEXT[];

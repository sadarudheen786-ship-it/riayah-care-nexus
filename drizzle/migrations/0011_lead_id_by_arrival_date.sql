-- Lead IDs: RC-DDMMYYNN. DDMMYY is the day the lead arrived (India time) and NN is
-- the lead's place in the overall order of all leads, counting up from 01 and never
-- restarting (after 99 it continues 100, 101, ...). Example: lead 1 on 20 Dec 2026 is
-- RC-20122601; if the next lead arrives on 25 Dec it is RC-25122602.
-- Stored in cases.case_number (TEXT UNIQUE). Written for the claude/whatsapp-ai branch.
-- Safe to run more than once: it renumbers only automatic RC- IDs and empty ones, and
-- never touches a case_number set by hand.

-- Running lead number shared by all leads.
CREATE SEQUENCE IF NOT EXISTS public.lead_number_seq;
REVOKE ALL ON SEQUENCE public.lead_number_seq FROM anon, authenticated;

-- Replaced by the sequence (an earlier draft of this file counted per day).
DROP TABLE IF EXISTS public.lead_id_counters;

CREATE OR REPLACE FUNCTION public.format_lead_id(p_day DATE, p_number BIGINT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT 'RC-' || to_char(p_day, 'DDMMYY')
    || CASE WHEN p_number < 10 THEN '0' || p_number::text ELSE p_number::text END
$$;
DROP FUNCTION IF EXISTS public.format_lead_id(DATE, INTEGER);

-- Gives each new case the arrival date plus the next lead number.
CREATE OR REPLACE FUNCTION public.assign_lead_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.case_number IS NOT NULL AND btrim(NEW.case_number) <> '' THEN
    RETURN NEW;
  END IF;
  NEW.case_number := public.format_lead_id(
    (COALESCE(NEW.created_at, now()) AT TIME ZONE 'Asia/Kolkata')::date,
    nextval('public.lead_number_seq')
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cases_assign_lead_id ON public.cases;
CREATE TRIGGER trg_cases_assign_lead_id
  BEFORE INSERT ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.assign_lead_id();

-- Renumber existing leads in arrival order. Clear the automatic IDs first so the new
-- numbers never clash with old ones while they are being written.
UPDATE public.cases
SET case_number = NULL
WHERE case_number ~ '^RC-[0-9]{8,}$';

WITH numbered AS (
  SELECT id, created_at, ROW_NUMBER() OVER (ORDER BY created_at, id) AS n
  FROM public.cases
  WHERE case_number IS NULL OR btrim(case_number) = ''
)
UPDATE public.cases c
SET case_number = public.format_lead_id(
  (numbered.created_at AT TIME ZONE 'Asia/Kolkata')::date,
  numbered.n
)
FROM numbered
WHERE c.id = numbered.id;

-- New leads continue after the existing ones.
SELECT setval(
  'public.lead_number_seq',
  GREATEST((SELECT COUNT(*) FROM public.cases WHERE case_number ~ '^RC-[0-9]{8,}$'), 1),
  (SELECT COUNT(*) FROM public.cases WHERE case_number ~ '^RC-[0-9]{8,}$') > 0
);

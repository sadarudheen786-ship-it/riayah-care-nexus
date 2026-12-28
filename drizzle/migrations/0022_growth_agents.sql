-- RiayahOS agents, wave 1: where a lead came from and what the ads cost, the weekly
-- funnel, patient insights (the playbook), and call booking.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, after 0021. Safe to run more than once.
-- Nothing here writes to a patient or moves a lead.

DO $$
BEGIN
  IF to_regclass('public.faq_answers') IS NULL OR to_regclass('public.urgent_alerts') IS NULL THEN
    RAISE EXCEPTION 'Apply 0020_agents_and_faq.sql and 0021_reply_coach.sql first, then this file.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. Where a lead came from. The ad's id and headline have columns already.
-- ---------------------------------------------------------------------------
ALTER TABLE public.lead_attribution
  ADD COLUMN IF NOT EXISTS source_type TEXT,
  ADD COLUMN IF NOT EXISTS click_id TEXT;

-- What staff set by hand. Empty: RiayahOS works it out from the ad and the channel.
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS source_set TEXT;
ALTER TABLE public.cases DROP CONSTRAINT IF EXISTS cases_source_set_check;
ALTER TABLE public.cases ADD CONSTRAINT cases_source_set_check
  CHECK (source_set IS NULL OR source_set IN ('ad', 'organic', 'website', 'referral'));

-- Ad clicks of earlier WhatsApp leads are in the stored messages: fill them in once.
UPDATE public.lead_attribution a SET
  ad_id = CASE WHEN e.raw_payload #>> '{referral,source_type}' = 'ad'
    THEN e.raw_payload #>> '{referral,source_id}' END,
  ad_name = coalesce(a.ad_name, left(e.raw_payload #>> '{referral,headline}', 300)),
  referrer_url = coalesce(a.referrer_url, left(e.raw_payload #>> '{referral,source_url}', 1000)),
  source_type = e.raw_payload #>> '{referral,source_type}',
  click_id = left(e.raw_payload #>> '{referral,ctwa_clid}', 500)
FROM public.lead_intake_events e
WHERE e.id = a.intake_event_id
  AND a.source_type IS NULL AND a.ad_id IS NULL
  AND e.raw_payload #>> '{referral,source_type}' IS NOT NULL;

CREATE INDEX IF NOT EXISTS lead_attribution_ad_idx ON public.lead_attribution (ad_id)
  WHERE ad_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. The ads, and what was spent on each day. Admins only.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ads (
  ad_id TEXT PRIMARY KEY CHECK (btrim(ad_id) <> '' AND length(ad_id) <= 100),
  name TEXT CHECK (length(name) <= 200),
  campaign TEXT CHECK (length(campaign) <= 200),
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ad_spend (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  spent_on DATE NOT NULL,
  target TEXT NOT NULL CHECK (target IN ('ad', 'campaign')),
  -- The ad's id, or the campaign's name.
  target_key TEXT NOT NULL CHECK (btrim(target_key) <> '' AND length(target_key) <= 200),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  entered_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Entering a day again replaces it.
  UNIQUE (spent_on, target, target_key)
);

-- One row per group of settings: "ads" (currency), "calls" (hours), "insights" (on or off).
CREATE TABLE IF NOT EXISTS public.app_settings (
  key TEXT PRIMARY KEY CHECK (key IN ('ads', 'calls', 'insights')),
  value JSONB NOT NULL,
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The Monday email: one row per week, so that it goes out once.
CREATE TABLE IF NOT EXISTS public.weekly_reports (
  week_start DATE PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 3. Patient insights. Admins read; only the server writes.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.insight_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  from_at TIMESTAMPTZ NOT NULL,
  to_at TIMESTAMPTZ NOT NULL,
  -- Set for the Monday run, so that there is one a week.
  week_start DATE UNIQUE,
  status TEXT NOT NULL DEFAULT 'reading' CHECK (status IN ('reading', 'ready')),
  case_ids UUID[] NOT NULL DEFAULT '{}',
  todo UUID[] NOT NULL DEFAULT '{}',
  -- Conversations the AI could not read.
  unread UUID[] NOT NULL DEFAULT '{}',
  locked_until TIMESTAMPTZ,
  note TEXT,
  result JSONB,
  started_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
-- Only one run reads at a time.
CREATE UNIQUE INDEX IF NOT EXISTS insight_runs_one_reading ON public.insight_runs (status)
  WHERE status = 'reading';

-- What the AI read in one conversation. Kept until the conversation goes on.
CREATE TABLE IF NOT EXISTS public.insight_readings (
  case_id UUID PRIMARY KEY REFERENCES public.cases(id) ON DELETE CASCADE,
  message_key TEXT NOT NULL,
  result JSONB NOT NULL,
  model TEXT,
  read_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Replies that worked. The agents see one only after an admin approved it.
CREATE TABLE IF NOT EXISTS public.playbook_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The sent message it comes from.
  message_key TEXT NOT NULL UNIQUE,
  case_id UUID REFERENCES public.cases(id) ON DELETE CASCADE,
  worry TEXT NOT NULL,
  situation TEXT NOT NULL CHECK (btrim(situation) <> '' AND length(situation) <= 300),
  text_ar TEXT NOT NULL DEFAULT '' CHECK (length(text_ar) <= 1200),
  text_en TEXT NOT NULL DEFAULT '' CHECK (length(text_en) <= 1200),
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'approved', 'dismissed')),
  decided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status <> 'approved' OR (btrim(text_ar) <> '' AND btrim(text_en) <> ''))
);

-- A question that became a draft answer once does not come back after it was deleted.
CREATE TABLE IF NOT EXISTS public.faq_draft_topics (
  topic TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.faq_answers ADD COLUMN IF NOT EXISTS from_insights BOOLEAN NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------
-- 4. Calls. Staff read; only the server writes.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.call_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  slots TIMESTAMPTZ[] NOT NULL CHECK (cardinality(slots) BETWEEN 1 AND 3),
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 5 AND 120),
  -- The patient's time zone, from the phone's country code.
  time_zone TEXT NOT NULL,
  text_ar TEXT NOT NULL,
  text_en TEXT NOT NULL,
  -- draft: waits for approval. sent: the patient can choose. problem: staff have to look.
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'sending', 'sent', 'booking', 'booked', 'problem', 'closed')),
  note TEXT,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One offer at a time for each lead.
CREATE UNIQUE INDEX IF NOT EXISTS call_offers_one_open ON public.call_offers (case_id)
  WHERE status IN ('draft', 'sending', 'sent', 'booking', 'problem');

CREATE TABLE IF NOT EXISTS public.calls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id UUID NOT NULL UNIQUE REFERENCES public.call_offers(id) ON DELETE CASCADE,
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL CHECK (ends_at > starts_at),
  time_zone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'done', 'cancelled')),
  calendar TEXT NOT NULL DEFAULT 'waiting'
    CHECK (calendar IN ('waiting', 'saved', 'removing', 'removed', 'off')),
  -- The reminders one hour before: to the patient, and to the owner.
  patient_reminder TEXT CHECK (patient_reminder IN ('sent', 'email', 'not_possible')),
  owner_reminded_at TIMESTAMPTZ,
  outcome TEXT CHECK (outcome IN ('booked', 'thinking', 'not_interested')),
  outcome_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  outcome_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Two calls can never be at the same time.
  CONSTRAINT calls_no_overlap EXCLUDE USING gist (tstzrange(starts_at, ends_at) WITH &&)
    WHERE (status = 'booked')
);
CREATE INDEX IF NOT EXISTS calls_case_idx ON public.calls (case_id, starts_at DESC);
CREATE INDEX IF NOT EXISTS calls_open_idx ON public.calls (starts_at) WHERE status = 'booked';

-- The connection to the owner's Google Calendar. The key is encrypted by the app, and no
-- signed-in user can read this table, not even an admin.
CREATE TABLE IF NOT EXISTS public.google_calendar (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  email TEXT,
  secret TEXT NOT NULL,
  connected_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Google refused the key: it has to be connected again.
  broken_at TIMESTAMPTZ
);

-- ---------------------------------------------------------------------------
-- 5. Who may do what.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'ads', 'ad_spend', 'app_settings', 'weekly_reports', 'insight_runs', 'insight_readings',
    'playbook_items', 'faq_draft_topics', 'call_offers', 'calls', 'google_calendar'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  -- Admins only.
  FOREACH t IN ARRAY ARRAY['ads', 'ad_spend', 'app_settings', 'insight_runs', 'playbook_items'] LOOP
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS "Admins read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Admins read" ON public.%I FOR SELECT TO authenticated '
      || 'USING (private.has_role(auth.uid(), ''admin''::public.app_role))', t);
  END LOOP;
  -- All staff.
  FOREACH t IN ARRAY ARRAY['call_offers', 'calls'] LOOP
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS "Staff read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Staff read" ON public.%I FOR SELECT TO authenticated '
      || 'USING (private.is_staff(auth.uid()))', t);
  END LOOP;
END;
$$;

-- Let the API see everything new at once.
NOTIFY pgrst, 'reload schema';

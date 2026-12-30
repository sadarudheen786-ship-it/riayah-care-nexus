-- RiayahOS, step 8 (intelligence and productivity): the weekly review for the owner, the
-- assistant's log, the system health checks and the nightly backup.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, after 0029. Safe to run more than once.
-- Only admins can read what is saved here, and only the server writes it. Nothing here
-- writes to a patient or a hospital, no lead is moved and nothing is deleted.

DO $$
BEGIN
  IF to_regclass('public.incident_records') IS NULL THEN
    RAISE EXCEPTION 'Apply 0029_finance_and_risk.sql first, then this file.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. One more setting: the phone numbers that may ask the assistant.
-- ---------------------------------------------------------------------------
ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_key_check;
ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_key_check
  CHECK (key IN ('ads', 'calls', 'insights', 'first_reply', 'reviews', 'emergency',
    'special_days', 'templates', 'finance', 'invoice', 'embassies', 'assistant'));

-- ---------------------------------------------------------------------------
-- 2. The weekly review. One row for each Monday, so it is never sent twice.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.weekly_reviews (
  week_start DATE PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  -- What the email said, with the money. Saved even when the email could not go out.
  report JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 3. What was asked, and what was answered. The name comes from the setting; the phone
--    number itself is kept only there.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.assistant_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'app')),
  -- The id of the WhatsApp message, so that a second delivery is not answered again.
  message_id TEXT UNIQUE,
  asked_by TEXT NOT NULL CHECK (length(asked_by) <= 120),
  with_money BOOLEAN NOT NULL DEFAULT false,
  question TEXT NOT NULL CHECK (length(question) <= 1000),
  answer TEXT CHECK (length(answer) <= 4000),
  status TEXT NOT NULL DEFAULT 'answering' CHECK (status IN ('answering', 'answered', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (channel = 'app' OR message_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS assistant_log_newest ON public.assistant_log (created_at DESC);

-- ---------------------------------------------------------------------------
-- 4. System health: when something last worked, and what the last check found.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.system_signals (
  name TEXT PRIMARY KEY CHECK (name IN ('webhook', 'cron', 'email_ok', 'email_failed', 'checked')),
  at TIMESTAMPTZ NOT NULL,
  note TEXT CHECK (length(note) <= 300)
);

CREATE TABLE IF NOT EXISTS public.system_checks (
  name TEXT PRIMARY KEY
    CHECK (name IN ('webhook', 'email', 'cron', 'ai', 'database', 'backup')),
  is_ok BOOLEAN NOT NULL,
  note TEXT NOT NULL CHECK (length(note) <= 300),
  -- Since when it is as it is now.
  since TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- What the owner was told by email last. "unsent": a problem whose email did not go out.
  told TEXT NOT NULL DEFAULT 'ok' CHECK (told IN ('ok', 'problem', 'unsent')),
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 5. The nightly backup: one row for each night. The files are in a private place at
--    Cloudflare, not here.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.backup_runs (
  day DATE PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'exporting'
    CHECK (status IN ('exporting', 'testing', 'ok', 'failed')),
  -- For each table: [{ "table", "files", "rows", "bytes", "restored" }]
  tables JSONB NOT NULL DEFAULT '[]',
  row_count BIGINT NOT NULL DEFAULT 0,
  bytes BIGINT NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  busy_since TIMESTAMPTZ,
  note TEXT CHECK (length(note) <= 500),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

-- Every table with patient, lead, hospital or office data, also the ones that come later.
-- Left out: the key of Google Calendar (a secret), counters and what this file adds for
-- the health checks.
CREATE OR REPLACE FUNCTION public.backup_tables()
RETURNS TABLE (table_name TEXT, key_columns TEXT[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.relname::TEXT, array_agg(a.attname::TEXT ORDER BY k.n)
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_index i ON i.indrelid = c.oid AND i.indisprimary
  CROSS JOIN LATERAL unnest(i.indkey::SMALLINT[]) WITH ORDINALITY AS k(attnum, n)
  JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
  WHERE c.relnamespace = 'public'::REGNAMESPACE AND c.relkind = 'r'
    AND c.relname <> ALL (ARRAY['google_calendar', 'form_hits', 'dashboard_snapshots',
      'system_signals', 'system_checks', 'backup_runs'])
  GROUP BY c.relname
  ORDER BY c.relname
$$;

-- ---------------------------------------------------------------------------
-- 6. Who may do what: admins read, only the server writes.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'weekly_reviews', 'assistant_log', 'system_signals', 'system_checks', 'backup_runs'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS "Who may read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Who may read" ON public.%I FOR SELECT TO authenticated '
      || 'USING (private.has_role(auth.uid(), ''admin''::public.app_role))', t);
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.backup_tables() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backup_tables() TO service_role;

-- Let the API see everything new at once.
NOTIFY pgrst, 'reload schema';

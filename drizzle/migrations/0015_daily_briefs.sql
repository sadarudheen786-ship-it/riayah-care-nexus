-- Daily brief for the Command Center: one row per India day, written by the
-- */15 cron after 08:00 Asia/Kolkata (the unique brief_date makes it send once)
-- or by the admin's "Send brief now". Staff can read; only the server writes.
-- NOT applied automatically: the owner applies it in the Supabase SQL editor.
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS public.daily_briefs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brief_date DATE NOT NULL UNIQUE,
  body_text TEXT NOT NULL,
  body_html TEXT NOT NULL,
  -- When the email went out, and why not if it failed (no patient data in it).
  emailed_at TIMESTAMPTZ,
  email_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.daily_briefs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff read daily briefs" ON public.daily_briefs;
CREATE POLICY "Staff read daily briefs"
  ON public.daily_briefs FOR SELECT TO authenticated
  USING (private.is_staff(auth.uid()));

REVOKE ALL ON public.daily_briefs FROM anon;
GRANT SELECT ON public.daily_briefs TO authenticated;
GRANT ALL ON public.daily_briefs TO service_role;

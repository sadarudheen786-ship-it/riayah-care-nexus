-- RiayahOS, step 7 (finance and risk): the profit of each case, hospital commissions,
-- invoices, and the protocol for a serious complication.
-- Written for the claude/whatsapp-ai branch. NOT applied automatically: the owner
-- applies it in the Supabase SQL editor, after 0028. Safe to run more than once.
-- Everything about money can be read by admins only. Nothing here writes to a patient or a
-- hospital, no lead is moved and nothing is deleted.

DO $$
BEGIN
  IF to_regclass('public.greeting_batches') IS NULL THEN
    RAISE EXCEPTION 'Apply 0028_patient_retention.sql first, then this file.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. Three more groups of settings: the exchange rates, what is printed on an invoice, and
--    the embassies.
-- ---------------------------------------------------------------------------
ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_key_check;
ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_key_check
  CHECK (key IN ('ads', 'calls', 'insights', 'first_reply', 'reviews', 'emergency',
    'special_days', 'templates', 'finance', 'invoice', 'embassies'));

-- ---------------------------------------------------------------------------
-- 2. The money of a case. Every amount keeps the rate to INR of the day it was entered, so
--    that an old month never changes when a rate does.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.case_money (
  case_id UUID PRIMARY KEY REFERENCES public.cases(id) ON DELETE RESTRICT,
  service_fee NUMERIC(14,2) NOT NULL CHECK (service_fee >= 0),
  currency public.currency_code NOT NULL,
  inr_rate NUMERIC(14,6) NOT NULL CHECK (inr_rate > 0),
  agreed_on DATE NOT NULL,
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- What each hospital pays. Not in "hospitals", because all staff can read that table.
CREATE TABLE IF NOT EXISTS public.hospital_commission_rules (
  hospital_id UUID PRIMARY KEY REFERENCES public.hospitals(id) ON DELETE CASCADE,
  kind TEXT CHECK (kind IN ('percent', 'fixed')),
  percent NUMERIC(5,2) CHECK (percent > 0 AND percent <= 100),
  fixed_amount NUMERIC(14,2) CHECK (fixed_amount > 0),
  fixed_currency public.currency_code,
  accounts_email TEXT,
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (kind IS DISTINCT FROM 'percent' OR percent IS NOT NULL),
  CHECK (kind IS DISTINCT FROM 'fixed' OR (fixed_amount IS NOT NULL AND fixed_currency IS NOT NULL))
);

-- One for each hospital that treated the patient. Whether it is expected, invoiced, received
-- or overdue follows from the dates and from the payments below.
CREATE TABLE IF NOT EXISTS public.commissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE RESTRICT,
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE RESTRICT,
  bill_amount NUMERIC(14,2) NOT NULL CHECK (bill_amount > 0),
  bill_currency public.currency_code NOT NULL,
  bill_on DATE NOT NULL,
  -- The rule as it was on that day, e.g. "12% of the final bill".
  rule TEXT NOT NULL,
  expected_amount NUMERIC(14,2) NOT NULL CHECK (expected_amount > 0),
  currency public.currency_code NOT NULL,
  inr_rate NUMERIC(14,6) NOT NULL CHECK (inr_rate > 0),
  invoiced_on DATE,
  -- The admin accepted what came as the whole payment.
  settled_at TIMESTAMPTZ,
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (case_id, hospital_id)
);

-- ---------------------------------------------------------------------------
-- 3. Invoices. A number is taken once and never again; an invoice is cancelled, not deleted.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.invoice_numbers (
  year INTEGER PRIMARY KEY,
  last_number INTEGER NOT NULL CHECK (last_number > 0)
);

CREATE TABLE IF NOT EXISTS public.invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('service_fee', 'commission')),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE RESTRICT,
  commission_id UUID REFERENCES public.commissions(id) ON DELETE RESTRICT,
  currency public.currency_code NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  -- Empty: no tax line on the invoice.
  tax_rate NUMERIC(5,2) CHECK (tax_rate > 0 AND tax_rate <= 100),
  tax_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  total NUMERIC(14,2) NOT NULL CHECK (total = amount + tax_amount),
  issued_on DATE NOT NULL,
  -- What is printed on it: us, the receiver and what it is for, as on that day.
  details JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'cancelled')),
  -- The words that went with it to a patient.
  message TEXT,
  method TEXT CHECK (method IN ('whatsapp', 'email', 'phone')),
  busy_since TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  sent_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  cancel_reason TEXT,
  cancelled_at TIMESTAMPTZ,
  cancelled_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind = 'commission') = (commission_id IS NOT NULL)),
  CHECK (status <> 'sent' OR sent_at IS NOT NULL),
  CHECK (status <> 'cancelled'
    OR (length(btrim(coalesce(cancel_reason, ''))) >= 3 AND cancelled_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS invoices_case_idx ON public.invoices (case_id);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_one_for_commission
  ON public.invoices (commission_id) WHERE status <> 'cancelled';

CREATE OR REPLACE FUNCTION private.guard_invoice()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'An invoice is never deleted. Cancel it instead.'; END IF;
  IF OLD.status = 'cancelled' THEN RAISE EXCEPTION 'A cancelled invoice stays as it is.'; END IF;
  IF OLD.status = 'sent' AND NEW.status = 'draft' THEN
    RAISE EXCEPTION 'This invoice was sent already.';
  END IF;
  IF (NEW.id, NEW.number, NEW.kind, NEW.case_id, NEW.commission_id, NEW.currency, NEW.amount,
      NEW.tax_rate, NEW.tax_amount, NEW.total, NEW.issued_on, NEW.details, NEW.created_at)
    IS DISTINCT FROM (OLD.id, OLD.number, OLD.kind, OLD.case_id, OLD.commission_id, OLD.currency,
      OLD.amount, OLD.tax_rate, OLD.tax_amount, OLD.total, OLD.issued_on, OLD.details, OLD.created_at)
  THEN
    RAISE EXCEPTION 'An invoice cannot be changed. Cancel it and make a new one.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_invoice ON public.invoices;
CREATE TRIGGER guard_invoice BEFORE UPDATE OR DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION private.guard_invoice();

-- A commission counts as invoiced from the day its invoice went out.
CREATE OR REPLACE FUNCTION private.on_invoice_status()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'sent' THEN
    UPDATE public.commissions SET invoiced_on = (NEW.sent_at AT TIME ZONE 'Asia/Kolkata')::DATE
    WHERE id = NEW.commission_id;
  ELSIF NEW.status = 'cancelled' THEN
    UPDATE public.commissions SET invoiced_on = NULL WHERE id = NEW.commission_id;
    UPDATE public.commission_reminders SET status = 'skipped', decided_at = now()
    WHERE commission_id = NEW.commission_id AND status = 'draft';
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS on_invoice_status ON public.invoices;
CREATE TRIGGER on_invoice_status AFTER UPDATE OF status ON public.invoices
  FOR EACH ROW WHEN (NEW.commission_id IS NOT NULL AND NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION private.on_invoice_status();

-- The bill behind an invoice stays the bill of that invoice.
CREATE OR REPLACE FUNCTION private.guard_commission()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (NEW.expected_amount, NEW.currency, NEW.hospital_id, NEW.case_id)
    IS DISTINCT FROM (OLD.expected_amount, OLD.currency, OLD.hospital_id, OLD.case_id)
    AND (EXISTS (SELECT 1 FROM public.invoices i
      WHERE i.commission_id = OLD.id AND i.status <> 'cancelled')
    OR EXISTS (SELECT 1 FROM public.finance f
      WHERE f.commission_id = OLD.id AND f.deleted_at IS NULL)) THEN
    RAISE EXCEPTION 'There is an invoice or a payment for this commission. Cancel the invoice or remove the payment first.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_commission ON public.commissions;
CREATE TRIGGER guard_commission BEFORE UPDATE ON public.commissions
  FOR EACH ROW EXECUTE FUNCTION private.guard_commission();

-- ---------------------------------------------------------------------------
-- 4. Money that went out or came in: the "finance" table that is there since the start.
--    Expenses of a case (entry_type expense), and payments (payment for the service fee,
--    commission from a hospital).
-- ---------------------------------------------------------------------------
ALTER TABLE public.finance
  ADD COLUMN IF NOT EXISTS expense_kind TEXT,
  ADD COLUMN IF NOT EXISTS happened_on DATE,
  ADD COLUMN IF NOT EXISTS receipt_path TEXT,
  ADD COLUMN IF NOT EXISTS invoice_id UUID REFERENCES public.invoices(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS commission_id UUID REFERENCES public.commissions(id) ON DELETE RESTRICT;
ALTER TABLE public.finance DROP CONSTRAINT IF EXISTS finance_expense_kind_check;
ALTER TABLE public.finance ADD CONSTRAINT finance_expense_kind_check
  CHECK (expense_kind IN ('pickup', 'sim', 'stay', 'other'));
CREATE INDEX IF NOT EXISTS finance_invoice_idx ON public.finance (invoice_id);
CREATE INDEX IF NOT EXISTS finance_commission_idx ON public.finance (commission_id);
CREATE INDEX IF NOT EXISTS finance_happened_idx ON public.finance (happened_on);
-- Only the server writes; admins read ("Admins manage finance", 0012).
REVOKE ALL ON public.finance FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.finance FROM authenticated;

-- The reminder to a hospital that has not paid 30 days after the invoice.
CREATE TABLE IF NOT EXISTS public.commission_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  commission_id UUID NOT NULL REFERENCES public.commissions(id) ON DELETE CASCADE,
  -- Empty as long as the hospital has no accounts email.
  to_email TEXT,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'skipped')),
  busy_since TIMESTAMPTZ,
  decided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status = 'draft' OR decided_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS commission_reminders_idx ON public.commission_reminders (commission_id);
CREATE UNIQUE INDEX IF NOT EXISTS commission_reminders_one_draft
  ON public.commission_reminders (commission_id) WHERE status = 'draft';

-- Makes an invoice with the next number of the year, or none at all.
CREATE OR REPLACE FUNCTION public.create_invoice(
  p_kind TEXT, p_case UUID, p_commission UUID, p_amount NUMERIC, p_currency TEXT,
  p_tax_rate NUMERIC, p_issued_on DATE, p_prefix TEXT, p_details JSONB, p_by UUID
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_fee public.case_money%ROWTYPE;
  v_commission public.commissions%ROWTYPE;
  v_invoiced NUMERIC;
  v_tax NUMERIC := round(p_amount * coalesce(p_tax_rate, 0) / 100, 2);
  v_year INTEGER := extract(YEAR FROM p_issued_on);
  v_next INTEGER;
  v_id UUID;
BEGIN
  IF p_prefix !~ '^[A-Za-z0-9][A-Za-z0-9/-]{0,19}$' THEN
    RAISE EXCEPTION 'Check the invoice number format in Settings.';
  END IF;
  IF p_kind = 'service_fee' THEN
    SELECT * INTO v_fee FROM public.case_money WHERE case_id = p_case FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Enter the service fee first.'; END IF;
    IF v_fee.currency::TEXT <> p_currency THEN
      RAISE EXCEPTION 'The invoice must be in the agreed currency.';
    END IF;
    SELECT coalesce(sum(amount), 0) INTO v_invoiced FROM public.invoices
    WHERE case_id = p_case AND kind = 'service_fee' AND status <> 'cancelled';
    IF v_invoiced + p_amount > v_fee.service_fee THEN
      RAISE EXCEPTION 'That is more than the agreed fee. % % is not invoiced yet.',
        p_currency, v_fee.service_fee - v_invoiced;
    END IF;
  ELSE
    SELECT * INTO v_commission FROM public.commissions
    WHERE id = p_commission AND case_id = p_case FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Enter the final bill first.'; END IF;
    IF v_commission.currency::TEXT <> p_currency OR v_commission.expected_amount <> p_amount THEN
      RAISE EXCEPTION 'The commission changed. Open the page again.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.finance WHERE commission_id = p_commission AND deleted_at IS NULL)
    THEN
      RAISE EXCEPTION 'There is a payment for this commission already.';
    END IF;
  END IF;
  INSERT INTO public.invoice_numbers AS n (year, last_number) VALUES (v_year, 1)
  ON CONFLICT (year) DO UPDATE SET last_number = n.last_number + 1
  RETURNING last_number INTO v_next;
  INSERT INTO public.invoices (number, kind, case_id, commission_id, currency, amount, tax_rate,
    tax_amount, total, issued_on, details, created_by)
  VALUES (p_prefix || '-' || v_year || '-' || lpad(v_next::TEXT, greatest(4, length(v_next::TEXT)), '0'),
    p_kind, p_case, p_commission, p_currency::public.currency_code, p_amount, p_tax_rate,
    v_tax, p_amount + v_tax, p_issued_on, p_details, p_by)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Writes down a payment: for an invoice, or for a commission without an invoice from here.
CREATE OR REPLACE FUNCTION public.record_payment(
  p_invoice UUID, p_commission UUID, p_amount NUMERIC, p_on DATE, p_inr_rate NUMERIC,
  p_is_final BOOLEAN, p_by UUID
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_invoice public.invoices%ROWTYPE;
  v_commission public.commissions%ROWTYPE;
  v_commission_id UUID := p_commission;
  v_due NUMERIC;
  v_paid NUMERIC;
  v_id UUID;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Enter the amount that came.'; END IF;
  IF p_invoice IS NOT NULL THEN
    SELECT * INTO v_invoice FROM public.invoices WHERE id = p_invoice FOR UPDATE;
    IF NOT FOUND OR v_invoice.status = 'cancelled' THEN
      RAISE EXCEPTION 'This invoice is cancelled.';
    END IF;
    IF v_invoice.status <> 'sent' THEN RAISE EXCEPTION 'Send the invoice first.'; END IF;
    v_commission_id := v_invoice.commission_id;
    v_due := v_invoice.total;
    SELECT coalesce(sum(amount), 0) INTO v_paid FROM public.finance
    WHERE invoice_id = p_invoice AND deleted_at IS NULL;
  END IF;
  IF v_commission_id IS NOT NULL THEN
    SELECT * INTO v_commission FROM public.commissions WHERE id = v_commission_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Commission not found.'; END IF;
    IF p_invoice IS NULL THEN
      IF EXISTS (SELECT 1 FROM public.invoices
        WHERE commission_id = v_commission_id AND status <> 'cancelled') THEN
        RAISE EXCEPTION 'There is an invoice for this commission. Write the payment down there.';
      END IF;
      v_due := v_commission.expected_amount;
      SELECT coalesce(sum(amount), 0) INTO v_paid FROM public.finance
      WHERE commission_id = v_commission_id AND deleted_at IS NULL;
    END IF;
  END IF;
  IF v_due IS NULL THEN RAISE EXCEPTION 'Choose what was paid.'; END IF;
  IF v_paid + p_amount > v_due THEN
    RAISE EXCEPTION 'That is more than what is open: %.', v_due - v_paid;
  END IF;
  INSERT INTO public.finance (case_id, hospital_id, entry_type, currency, amount, fx_rate_to_inr,
    amount_inr, status, happened_on, paid_at, invoice_id, commission_id, created_by)
  VALUES (coalesce(v_invoice.case_id, v_commission.case_id), v_commission.hospital_id,
    (CASE WHEN v_commission_id IS NULL THEN 'payment' ELSE 'commission' END)::public.finance_type,
    coalesce(v_invoice.currency, v_commission.currency), p_amount, p_inr_rate,
    round(p_amount * p_inr_rate, 2), 'paid', p_on, now(), p_invoice, v_commission_id, p_by)
  RETURNING id INTO v_id;
  IF v_commission_id IS NOT NULL AND (p_is_final OR v_paid + p_amount = v_due) THEN
    UPDATE public.commissions SET settled_at = now() WHERE id = v_commission_id;
    UPDATE public.commission_reminders SET status = 'skipped', decided_at = now()
    WHERE commission_id = v_commission_id AND status = 'draft';
  END IF;
  RETURN v_id;
END;
$$;

-- Takes a line back that was written down by mistake. The line stays, marked.
CREATE OR REPLACE FUNCTION public.remove_money_line(p_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_commission UUID;
BEGIN
  UPDATE public.finance SET deleted_at = now(), status = 'cancelled'
  WHERE id = p_id AND deleted_at IS NULL
  RETURNING commission_id INTO v_commission;
  IF NOT FOUND THEN RAISE EXCEPTION 'This line is not there any more.'; END IF;
  UPDATE public.commissions SET settled_at = NULL WHERE id = v_commission;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_invoice(p_id UUID, p_reason TEXT, p_by UUID)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_invoice public.invoices%ROWTYPE;
BEGIN
  SELECT * INTO v_invoice FROM public.invoices WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found.'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Write why the invoice is cancelled.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.finance WHERE invoice_id = p_id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'There is a payment for this invoice. Remove the payment first.';
  END IF;
  UPDATE public.invoices SET status = 'cancelled', cancel_reason = btrim(p_reason),
    cancelled_at = now(), cancelled_by = p_by, busy_since = NULL
  WHERE id = p_id;
  RETURN v_invoice.number;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. A serious complication: who did what and when. No medical decision is made here.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.complication_protocols (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  started_from TEXT NOT NULL CHECK (started_from IN ('staff', 'alert')),
  -- What staff were told, in one line.
  reason TEXT,
  started_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- The email that no update came from the hospital for 6 hours.
  reminded_at TIMESTAMPTZ,
  summary TEXT,
  closed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  closed_at TIMESTAMPTZ,
  CHECK (closed_at IS NULL OR length(btrim(coalesce(summary, ''))) >= 10)
);
CREATE INDEX IF NOT EXISTS complication_protocols_case_idx
  ON public.complication_protocols (case_id);
CREATE UNIQUE INDEX IF NOT EXISTS complication_protocols_one_open
  ON public.complication_protocols (case_id) WHERE closed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.protocol_steps (
  protocol_id UUID NOT NULL REFERENCES public.complication_protocols(id) ON DELETE CASCADE,
  step TEXT NOT NULL CHECK (step IN ('owner_called', 'doctor_contacted', 'family_informed',
    'embassy_contacted', 'documents_saved')),
  state TEXT NOT NULL CHECK (state IN ('done', 'not_needed')),
  note TEXT,
  done_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  done_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (protocol_id, step),
  -- Only the embassy is not always needed.
  CHECK (state = 'done' OR step = 'embassy_contacted')
);

CREATE TABLE IF NOT EXISTS public.protocol_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  protocol_id UUID NOT NULL REFERENCES public.complication_protocols(id) ON DELETE CASCADE,
  -- What the hospital said, and who said it.
  body TEXT NOT NULL CHECK (btrim(body) <> ''),
  said_by TEXT,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS protocol_updates_idx
  ON public.protocol_updates (protocol_id, created_at);

-- The message to the family, which a person approves.
CREATE TABLE IF NOT EXISTS public.protocol_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  protocol_id UUID NOT NULL REFERENCES public.complication_protocols(id) ON DELETE CASCADE,
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  text_ar TEXT NOT NULL,
  text_en TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'skipped')),
  method TEXT CHECK (method IN ('whatsapp', 'phone')),
  busy_since TIMESTAMPTZ,
  decided_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS protocol_messages_one
  ON public.protocol_messages (protocol_id);

-- One for each closed protocol, for the monthly review by the admin.
CREATE TABLE IF NOT EXISTS public.incident_records (
  protocol_id UUID PRIMARY KEY REFERENCES public.complication_protocols(id) ON DELETE RESTRICT,
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE RESTRICT,
  month DATE NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ NOT NULL,
  summary TEXT NOT NULL,
  -- Minutes from the start; empty when it was never done.
  owner_minutes INTEGER,
  doctor_minutes INTEGER,
  family_minutes INTEGER,
  update_count INTEGER NOT NULL,
  longest_gap_minutes INTEGER NOT NULL,
  missing_steps TEXT[] NOT NULL,
  review_note TEXT,
  reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS incident_records_month_idx ON public.incident_records (month);

-- The open protocol, for a member of staff who may change its lead.
CREATE OR REPLACE FUNCTION private.open_protocol(p_id UUID)
RETURNS public.complication_protocols LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_protocol public.complication_protocols%ROWTYPE;
BEGIN
  SELECT * INTO v_protocol FROM public.complication_protocols WHERE id = p_id FOR UPDATE;
  PERFORM private.require_staff_case(v_protocol.case_id);
  IF v_protocol.closed_at IS NOT NULL THEN RAISE EXCEPTION 'This protocol is closed.'; END IF;
  RETURN v_protocol;
END;
$$;

CREATE OR REPLACE FUNCTION public.start_protocol(
  p_case_id UUID, p_from TEXT, p_reason TEXT, p_text_ar TEXT, p_text_en TEXT
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by UUID := private.require_staff_case(p_case_id);
  v_id UUID;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.cases c WHERE c.id = p_case_id
    AND private.journey_step(c.workflow_stage) BETWEEN 11 AND 15) THEN
    RAISE EXCEPTION 'This is for a patient who is in India.';
  END IF;
  INSERT INTO public.complication_protocols (case_id, started_from, reason, started_by)
  VALUES (p_case_id, p_from, nullif(btrim(p_reason), ''), v_by)
  ON CONFLICT (case_id) WHERE closed_at IS NULL DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RAISE EXCEPTION 'The protocol is open already.'; END IF;
  INSERT INTO public.protocol_messages (protocol_id, case_id, text_ar, text_en)
  VALUES (v_id, p_case_id, p_text_ar, p_text_en);
  PERFORM private.log_case(p_case_id, 'complication',
    jsonb_strip_nulls(jsonb_build_object('event', 'started', 'from', p_from,
      'detail', nullif(btrim(p_reason), ''))), v_by);
  RETURN v_id;
END;
$$;

-- p_state: done, not_needed, or NULL to take it back.
CREATE OR REPLACE FUNCTION public.set_protocol_step(
  p_id UUID, p_step TEXT, p_state TEXT, p_note TEXT
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_protocol public.complication_protocols%ROWTYPE := private.open_protocol(p_id);
  v_by UUID := private.current_staff_id();
BEGIN
  IF p_state IS NULL THEN
    DELETE FROM public.protocol_steps WHERE protocol_id = p_id AND step = p_step;
    IF NOT FOUND THEN RETURN; END IF;
  ELSE
    INSERT INTO public.protocol_steps (protocol_id, step, state, note, done_by, done_at)
    VALUES (p_id, p_step, p_state, nullif(btrim(p_note), ''), v_by, clock_timestamp())
    ON CONFLICT (protocol_id, step) DO NOTHING;
    -- Somebody else ticked it a moment ago: their time stays.
    IF NOT FOUND THEN RETURN; END IF;
  END IF;
  PERFORM private.log_case(v_protocol.case_id, 'complication', jsonb_strip_nulls(jsonb_build_object(
    'event', 'step', 'step', p_step, 'state', coalesce(p_state, 'open'),
    'detail', nullif(btrim(p_note), ''))), v_by);
END;
$$;

CREATE OR REPLACE FUNCTION public.add_protocol_update(p_id UUID, p_body TEXT, p_said_by TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_protocol public.complication_protocols%ROWTYPE := private.open_protocol(p_id);
  v_by UUID := private.current_staff_id();
BEGIN
  INSERT INTO public.protocol_updates (protocol_id, body, said_by, created_by, created_at)
  VALUES (p_id, btrim(p_body), nullif(btrim(p_said_by), ''), v_by, clock_timestamp());
  PERFORM private.log_case(v_protocol.case_id, 'complication',
    jsonb_strip_nulls(jsonb_build_object('event', 'update', 'detail', btrim(p_body))), v_by);
END;
$$;

CREATE OR REPLACE FUNCTION public.close_protocol(p_id UUID, p_summary TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_protocol public.complication_protocols%ROWTYPE := private.open_protocol(p_id);
  v_by UUID := private.current_staff_id();
  v_end TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF length(btrim(coalesce(p_summary, ''))) < 10 THEN
    RAISE EXCEPTION 'Write a short summary of what happened.';
  END IF;
  UPDATE public.complication_protocols
  SET summary = btrim(p_summary), closed_by = v_by, closed_at = v_end WHERE id = p_id;
  UPDATE public.protocol_messages SET status = 'skipped', decided_by = v_by, decided_at = v_end
  WHERE protocol_id = p_id AND status = 'draft';
  INSERT INTO public.incident_records (protocol_id, case_id, month, started_at, closed_at, summary,
    owner_minutes, doctor_minutes, family_minutes, update_count, longest_gap_minutes, missing_steps)
  SELECT p_id, v_protocol.case_id,
    date_trunc('month', v_protocol.started_at AT TIME ZONE 'Asia/Kolkata')::DATE,
    v_protocol.started_at, v_end, btrim(p_summary),
    max(s.minutes) FILTER (WHERE s.step = 'owner_called'),
    max(s.minutes) FILTER (WHERE s.step = 'doctor_contacted'),
    max(s.minutes) FILTER (WHERE s.step = 'family_informed'),
    (SELECT count(*) FROM public.protocol_updates u WHERE u.protocol_id = p_id),
    -- The longest time without news: from the start, between two updates, or until the end.
    (SELECT max(extract(EPOCH FROM g.at - g.before) / 60)::INTEGER FROM (
      SELECT t.at, lag(t.at) OVER (ORDER BY t.at) AS before FROM (
        SELECT v_protocol.started_at AS at UNION ALL SELECT v_end
        UNION ALL SELECT u.created_at FROM public.protocol_updates u WHERE u.protocol_id = p_id
      ) t) g),
    ARRAY(SELECT k.step FROM unnest(ARRAY['owner_called', 'doctor_contacted', 'family_informed',
      'embassy_contacted', 'documents_saved']) WITH ORDINALITY AS k (step, place)
      WHERE NOT EXISTS (SELECT 1 FROM public.protocol_steps d
        WHERE d.protocol_id = p_id AND d.step = k.step) ORDER BY k.place)
  FROM (SELECT d.step,
      (extract(EPOCH FROM d.done_at - v_protocol.started_at) / 60)::INTEGER AS minutes
    FROM public.protocol_steps d WHERE d.protocol_id = p_id) s;
  PERFORM private.log_case(v_protocol.case_id, 'complication',
    jsonb_build_object('event', 'closed', 'detail', btrim(p_summary)), v_by);
END;
$$;

-- The message went out: the family is informed.
CREATE OR REPLACE FUNCTION private.on_protocol_message()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.protocol_steps (protocol_id, step, state, done_by)
  VALUES (NEW.protocol_id, 'family_informed', 'done', NEW.decided_by)
  ON CONFLICT (protocol_id, step) DO NOTHING;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS on_protocol_message ON public.protocol_messages;
CREATE TRIGGER on_protocol_message AFTER UPDATE OF status ON public.protocol_messages
  FOR EACH ROW WHEN (NEW.status = 'sent' AND OLD.status <> 'sent')
  EXECUTE FUNCTION private.on_protocol_message();

-- ---------------------------------------------------------------------------
-- 6. These two messages are not the follow-up after a discharge (as in 0028).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.is_rating_question(p_case UUID, p_body TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  -- By its own words, because it can also be sent from the phone and be saved there first.
  SELECT coalesce(p_body, '') ~ 'من (1|١) (إلى|الى) (5|٥)' OR EXISTS (
    SELECT 1 FROM public.satisfaction_pulses s
    WHERE s.case_id = p_case AND btrim(s.text_ar) = btrim(p_body)
  ) OR EXISTS (
    SELECT 1 FROM public.night_alerts n
    WHERE n.case_id = p_case AND btrim(n.patient_text) = btrim(p_body)
  ) OR EXISTS (
    SELECT 1 FROM public.discharge_translations t
    WHERE t.case_id = p_case AND btrim(t.text_ar) = btrim(p_body)
  ) OR EXISTS (
    SELECT 1 FROM public.greetings g
    WHERE g.case_id = p_case AND btrim(g.text_ar) = btrim(p_body)
  ) OR EXISTS (
    SELECT 1 FROM public.retention_messages r
    WHERE r.case_id = p_case AND r.family_id IS NOT NULL AND btrim(r.text_ar) = btrim(p_body)
  ) OR EXISTS (
    SELECT 1 FROM public.protocol_messages m
    WHERE m.case_id = p_case AND btrim(m.text_ar) = btrim(p_body)
  ) OR EXISTS (
    SELECT 1 FROM public.invoices i
    WHERE i.case_id = p_case AND btrim(i.message) = btrim(p_body)
  )
$$;

-- ---------------------------------------------------------------------------
-- 7. Receipts and invoices as files: a private place that no login can open. The server
--    hands a file to an admin.
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('finance-files', 'finance-files', false, 10485760,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- 8. Who may do what: admins read the money and the incidents, staff read the protocol, and
--    only the server and the functions above write.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  f REGPROCEDURE;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'case_money', 'hospital_commission_rules', 'commissions', 'invoice_numbers', 'invoices',
    'commission_reminders', 'incident_records',
    'complication_protocols', 'protocol_steps', 'protocol_updates', 'protocol_messages'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    CONTINUE WHEN t = 'invoice_numbers';
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS "Who may read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Who may read" ON public.%I FOR SELECT TO authenticated USING (%s)',
      t, CASE WHEN t LIKE 'protocol\_%' OR t = 'complication_protocols'
        THEN 'private.is_staff(auth.uid())'
        ELSE 'private.has_role(auth.uid(), ''admin''::public.app_role)' END);
  END LOOP;
  FOR f IN SELECT p.oid::REGPROCEDURE FROM pg_proc p
    WHERE (p.pronamespace = 'private'::REGNAMESPACE AND p.proname IN (
        'guard_invoice', 'on_invoice_status', 'guard_commission', 'open_protocol',
        'on_protocol_message', 'is_rating_question'))
      OR (p.pronamespace = 'public'::REGNAMESPACE AND p.proname IN (
        'create_invoice', 'record_payment', 'remove_money_line', 'cancel_invoice',
        'start_protocol', 'set_protocol_step', 'add_protocol_update', 'close_protocol'))
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
END;
$$;
GRANT EXECUTE ON FUNCTION public.create_invoice(
  TEXT, UUID, UUID, NUMERIC, TEXT, NUMERIC, DATE, TEXT, JSONB, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_payment(
  UUID, UUID, NUMERIC, DATE, NUMERIC, BOOLEAN, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.remove_money_line(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_invoice(UUID, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.start_protocol(UUID, TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_protocol_step(UUID, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_protocol_update(UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.close_protocol(UUID, TEXT) TO authenticated;

-- Let the API see everything new at once.
NOTIFY pgrst, 'reload schema';

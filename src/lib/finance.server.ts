/**
 * The money on the server: fees, expenses, commissions and payments, the report, and the
 * reminders to hospitals. Only for admins: every caller checks that first. Never logs names
 * or amounts.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "./all-rows";
import { LEAD_COLUMNS, readLead } from "./calls.server";
import { findCaseHospital } from "./case-hospital.server";
import { claim, release } from "./doctor-calls.server";
import { escapeHtml } from "./email/hospital-email";
import { patientEmail } from "./email/patient-email";
import {
  OVERDUE_DAYS,
  buildReport,
  commissionReminder,
  commissionState,
  daysSince,
  expectedCommission,
  formatMoney,
  invoiceState,
  overdueText,
  rateOf,
  readInvoiceSettings,
  readRates,
  round2,
  ruleText,
  sumUp,
  type CommissionRule,
  type CommissionState,
  type ExpenseKind,
  type Group,
  type InvoiceDetails,
  type InvoiceKind,
  type InvoiceSettings,
  type InvoiceState,
  type MoneyCurrency,
  type MoneyItem,
  type OverdueLine,
  type Rates,
  type Report,
  type ReportCase,
  type Sums,
} from "./finance";
import { isMissingSchemaError } from "./hospital-profile";
import { addDays, indiaDate } from "./india-week";
import { SOURCE_LABELS } from "./lead-origin";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;
export const FINANCE_BUCKET = "finance-files";

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

/** Rules of the database, such as "more than the agreed fee", in their own words. */
export function readable(error: unknown): Error {
  const e = error as { code?: string; message?: string };
  if (e?.code === "P0001" && e.message) return new Error(e.message);
  return error as Error;
}

/* ---------- settings ---------- */

async function setting(admin: SupabaseClient, key: string): Promise<unknown> {
  const [row] = await rows(admin.from("app_settings").select("value").eq("key", key));
  return row?.value;
}
export const loadRates = async (admin: SupabaseClient): Promise<Rates> =>
  readRates(await setting(admin, "finance"));
export const loadInvoiceSettings = async (admin: SupabaseClient): Promise<InvoiceSettings | null> =>
  readInvoiceSettings(await setting(admin, "invoice"));

/** The rate of today; without one, nothing can be counted in INR. */
async function needRate(admin: SupabaseClient, currency: MoneyCurrency): Promise<number> {
  const rate = rateOf(await loadRates(admin), currency);
  if (!rate) {
    throw new Error(`Enter what 1 ${currency} is in INR first: Settings > Finance and invoices.`);
  }
  return rate;
}

export type HospitalRule = { rule: CommissionRule | null; accountsEmail: string | null };
export function readRule(row: Row | null | undefined): HospitalRule {
  const rule: CommissionRule | null =
    row?.kind === "percent"
      ? { kind: "percent", percent: Number(row.percent) }
      : row?.kind === "fixed"
        ? {
            kind: "fixed",
            amount: Number(row.fixed_amount),
            currency: row.fixed_currency as MoneyCurrency,
          }
        : null;
  return { rule, accountsEmail: text(row?.accounts_email) };
}

export async function loadRule(admin: SupabaseClient, hospitalId: string): Promise<HospitalRule> {
  const [row] = await rows(
    admin.from("hospital_commission_rules").select("*").eq("hospital_id", hospitalId),
  );
  return readRule(row);
}

/* ---------- everything that was written down ---------- */

export type Payment = {
  id: string;
  caseId: string;
  invoiceId: string | null;
  commissionId: string | null;
  amount: number;
  currency: MoneyCurrency;
  inr: number;
  on: string;
};
export type Expense = {
  id: string;
  caseId: string;
  kind: ExpenseKind;
  amount: number;
  currency: MoneyCurrency;
  inr: number;
  on: string;
  note: string | null;
  hasReceipt: boolean;
};
type Lead = { caseId: string; leadId: string; patient: string };
export type Commission = Lead & {
  id: string;
  hospitalId: string;
  hospital: string;
  bill: { amount: number; currency: MoneyCurrency; on: string };
  rule: string;
  expected: number;
  currency: MoneyCurrency;
  inrRate: number;
  invoicedOn: string | null;
  isSettled: boolean;
  state: CommissionState;
  /** The invoice from here that is not cancelled. */
  invoice: { id: string; number: string } | null;
  /** What still has to come, with the tax of the invoice. */
  open: number;
  payments: Payment[];
};
export type Invoice = Lead & {
  id: string;
  number: string;
  kind: InvoiceKind;
  commissionId: string | null;
  currency: MoneyCurrency;
  amount: number;
  total: number;
  issuedOn: string;
  state: InvoiceState;
  receiver: string;
  paid: number;
  payments: Payment[];
  sentAt: string | null;
  method: string | null;
  cancelReason: string | null;
  /** Sending was cut short, so it may have gone out. */
  isUnsure: boolean;
};
export type Fee = {
  caseId: string;
  amount: number;
  currency: MoneyCurrency;
  inrRate: number;
  agreedOn: string;
};
export type Ledger = {
  fees: Fee[];
  expenses: Expense[];
  payments: Payment[];
  commissions: Commission[];
  invoices: Invoice[];
};

const leadOf = (row: Row): Lead => {
  const lead = readLead(one(row.cases)!);
  return { caseId: lead.caseId, leadId: lead.leadId, patient: lead.name };
};

/** Of one lead, or of all. Newest first. */
export async function loadLedger(
  admin: SupabaseClient,
  caseId: string | null,
  now = new Date(),
): Promise<Ledger> {
  const today = indiaDate(now);
  const table = (name: string, columns: string, order: string) =>
    allRows((from, to) => {
      const query = admin.from(name).select(columns);
      return (caseId ? query.eq("case_id", caseId) : query)
        .order(order, { ascending: false })
        .range(from, to);
    });
  const [fees, lines, commissions, invoices] = await Promise.all([
    table("case_money", "*", "case_id"),
    table("finance", "*", "created_at"),
    table("commissions", `*, hospitals ( name ), cases ( ${LEAD_COLUMNS} )`, "created_at"),
    table("invoices", `*, cases ( ${LEAD_COLUMNS} )`, "created_at"),
  ]);
  const live = lines.filter((l) => !l.deleted_at && l.happened_on);
  const payments = live
    .filter((l) => l.entry_type === "payment" || l.entry_type === "commission")
    .map((l): Payment => ({
      id: l.id as string,
      caseId: l.case_id as string,
      invoiceId: text(l.invoice_id),
      commissionId: text(l.commission_id),
      amount: Number(l.amount),
      currency: l.currency as MoneyCurrency,
      inr: Number(l.amount_inr),
      on: l.happened_on as string,
    }));
  const sum = (of: Payment[]) => round2(of.reduce((s, p) => s + p.amount, 0));
  const settled = new Set(commissions.filter((c) => c.settled_at).map((c) => c.id));
  return {
    fees: fees.map((f) => ({
      caseId: f.case_id as string,
      amount: Number(f.service_fee),
      currency: f.currency as MoneyCurrency,
      inrRate: Number(f.inr_rate),
      agreedOn: f.agreed_on as string,
    })),
    expenses: live
      .filter((l) => l.entry_type === "expense")
      .map((l) => ({
        id: l.id as string,
        caseId: l.case_id as string,
        kind: (text(l.expense_kind) ?? "other") as ExpenseKind,
        amount: Number(l.amount),
        currency: l.currency as MoneyCurrency,
        inr: Number(l.amount_inr),
        on: l.happened_on as string,
        note: text(l.description),
        hasReceipt: Boolean(l.receipt_path),
      })),
    payments,
    commissions: commissions.map((c): Commission => {
      const invoice = invoices.find((i) => i.commission_id === c.id && i.status !== "cancelled");
      const own = payments.filter((p) => p.commissionId === c.id);
      const isSettled = Boolean(c.settled_at);
      const invoicedOn = text(c.invoiced_on);
      const due = Number(invoice?.total ?? c.expected_amount);
      return {
        ...leadOf(c),
        id: c.id as string,
        hospitalId: c.hospital_id as string,
        hospital: text(one(c.hospitals)?.name) ?? "Hospital",
        bill: {
          amount: Number(c.bill_amount),
          currency: c.bill_currency as MoneyCurrency,
          on: c.bill_on as string,
        },
        rule: c.rule as string,
        expected: Number(c.expected_amount),
        currency: c.currency as MoneyCurrency,
        inrRate: Number(c.inr_rate),
        invoicedOn,
        isSettled,
        state: commissionState({ invoicedOn, isSettled }, today),
        invoice: invoice ? { id: invoice.id as string, number: invoice.number as string } : null,
        open: isSettled ? 0 : round2(due - sum(own)),
        payments: own,
      };
    }),
    invoices: invoices.map((i): Invoice => {
      const own = payments.filter((p) => p.invoiceId === i.id);
      const paid = sum(own);
      return {
        ...leadOf(i),
        id: i.id as string,
        number: i.number as string,
        kind: i.kind as InvoiceKind,
        commissionId: text(i.commission_id),
        currency: i.currency as MoneyCurrency,
        amount: Number(i.amount),
        total: Number(i.total),
        issuedOn: i.issued_on as string,
        state: invoiceState({
          status: i.status as string,
          total: Number(i.total),
          paid,
          isSettled: settled.has(i.commission_id),
        }),
        receiver: (i.details as InvoiceDetails).buyer.name,
        paid,
        payments: own,
        sentAt: text(i.sent_at),
        method: text(i.method),
        cancelReason: text(i.cancel_reason),
        isUnsure: i.status === "draft" && Boolean(i.busy_since),
      };
    }),
  };
}

/**
 * What counts for the profit, without tax. The fee of a lost lead counts only as far as it
 * was paid.
 */
export function moneyItems(ledger: Ledger, lost: ReadonlySet<string>): MoneyItem[] {
  const invoices = new Map(ledger.invoices.map((i) => [i.id, i]));
  const net = (p: Payment) => {
    const invoice = p.invoiceId ? invoices.get(p.invoiceId) : null;
    return round2(invoice ? (p.inr * invoice.amount) / invoice.total : p.inr);
  };
  const isLost = (caseId: string) => lost.has(caseId);
  return [
    ...ledger.fees
      .filter((f) => f.amount > 0 && !isLost(f.caseId))
      .map((f) => ({
        caseId: f.caseId,
        date: f.agreedOn,
        kind: "fee" as const,
        inr: round2(f.amount * f.inrRate),
      })),
    ...ledger.payments
      .filter((p) => !p.commissionId && isLost(p.caseId))
      .map((p) => ({ caseId: p.caseId, date: p.on, kind: "fee" as const, inr: net(p) })),
    ...ledger.commissions.flatMap((c) => [
      {
        caseId: c.caseId,
        date: c.bill.on,
        kind: "expected" as const,
        inr: c.isSettled
          ? round2(c.payments.reduce((s, p) => s + net(p), 0))
          : round2(c.expected * c.inrRate),
        hospital: c.hospital,
      },
      ...c.payments.map((p) => ({
        caseId: c.caseId,
        date: p.on,
        kind: "received" as const,
        inr: net(p),
        hospital: c.hospital,
      })),
    ]),
    ...ledger.expenses.map((e) => ({
      caseId: e.caseId,
      date: e.on,
      kind: "expense" as const,
      inr: e.inr,
    })),
  ];
}

const isLostCase = (status: unknown) => status === "lost" || status === "cancelled";

/* ---------- one lead ---------- */

export type CaseMoney = {
  ledger: Ledger;
  sums: Sums;
  /** Of the fee, what no invoice asks for yet. */
  feeToInvoice: number;
  hospitals: { id: string; name: string }[];
  /** The one that treats the patient, when that is clear. */
  hospitalId: string | null;
  /** Final bills among the documents. */
  billCount: number;
  hasInvoiceSettings: boolean;
};

export async function loadCaseMoney(
  admin: SupabaseClient,
  caseId: string,
): Promise<CaseMoney | null> {
  let ledger: Ledger;
  try {
    ledger = await loadLedger(admin, caseId);
  } catch (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  const [[lead], plans, hospitals, bills, settings] = await Promise.all([
    rows(admin.from("cases").select("status").eq("id", caseId)),
    rows(admin.from("arrival_plans").select("hospital_id").eq("case_id", caseId)),
    rows(
      admin
        .from("hospitals")
        .select("id, name")
        .eq("is_active", true)
        .is("deleted_at", null)
        .order("name"),
    ),
    rows(
      admin
        .from("documents")
        .select("id")
        .eq("case_id", caseId)
        .eq("document_type", "final_bill")
        .is("deleted_at", null),
    ),
    loadInvoiceSettings(admin),
  ]);
  const { hospital } = await findCaseHospital(admin, caseId, text(plans[0]?.hospital_id));
  const lost = new Set(isLostCase(lead?.status) ? [caseId] : []);
  return {
    ledger,
    sums: sumUp(moneyItems(ledger, lost)),
    feeToInvoice: feeToInvoice(ledger, caseId),
    hospitals: hospitals.map((h) => ({ id: h.id as string, name: h.name as string })),
    hospitalId: hospital?.id ?? null,
    billCount: bills.length,
    hasInvoiceSettings: settings !== null,
  };
}

function feeToInvoice(ledger: Ledger, caseId: string): number {
  const fee = ledger.fees.find((f) => f.caseId === caseId)?.amount ?? 0;
  return round2(fee - invoicedFee(ledger));
}
const invoicedFee = (ledger: Ledger) =>
  ledger.invoices
    .filter((i) => i.kind === "service_fee" && i.state !== "cancelled")
    .reduce((sum, i) => sum + i.amount, 0);

export async function saveFee(
  admin: SupabaseClient,
  input: {
    caseId: string;
    amount: number;
    currency: MoneyCurrency;
    agreedOn: string;
    staffId: string | null;
  },
): Promise<string> {
  const ledger = await loadLedger(admin, input.caseId);
  const invoiced = invoicedFee(ledger);
  const before = ledger.fees[0];
  if (invoiced > 0 && (before?.currency !== input.currency || input.amount < invoiced)) {
    throw new Error(
      `${formatMoney(invoiced, before?.currency ?? input.currency)} is on an invoice already. Cancel that invoice first.`,
    );
  }
  // The rate of the agreement stays, unless the currency or the day changes.
  const isSame = before?.currency === input.currency && before.agreedOn === input.agreedOn;
  const { error } = await admin.from("case_money").upsert(
    {
      case_id: input.caseId,
      service_fee: input.amount,
      currency: input.currency,
      inr_rate: isSame ? before.inrRate : await needRate(admin, input.currency),
      agreed_on: input.agreedOn,
      updated_by: input.staffId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "case_id" },
  );
  if (error) throw error;
  return "Service fee saved.";
}

export async function addExpense(
  admin: SupabaseClient,
  input: {
    caseId: string;
    kind: ExpenseKind;
    amount: number;
    currency: MoneyCurrency;
    on: string;
    note: string | null;
    receipt: { bytes: Uint8Array; mimeType: string } | null;
    staffId: string | null;
  },
): Promise<string> {
  const rate = await needRate(admin, input.currency);
  const storage = admin.storage.from(FINANCE_BUCKET);
  let path: string | null = null;
  if (input.receipt) {
    const extension = input.receipt.mimeType.split("/")[1].replace("jpeg", "jpg");
    path = `receipts/${input.caseId}/${crypto.randomUUID()}.${extension}`;
    const { error } = await storage.upload(path, input.receipt.bytes, {
      contentType: input.receipt.mimeType,
    });
    if (error) throw new Error("The receipt could not be stored. Try again.");
  }
  const { error } = await admin.from("finance").insert({
    case_id: input.caseId,
    entry_type: "expense",
    expense_kind: input.kind,
    currency: input.currency,
    amount: input.amount,
    fx_rate_to_inr: rate,
    amount_inr: round2(input.amount * rate),
    description: input.note,
    status: "paid",
    happened_on: input.on,
    receipt_path: path,
    created_by: input.staffId,
  });
  if (error) {
    if (path) await storage.remove([path]);
    throw error;
  }
  return "Expense saved.";
}

export async function receiptUrl(admin: SupabaseClient, id: string): Promise<string> {
  const [row] = await rows(admin.from("finance").select("receipt_path").eq("id", id));
  const path = text(row?.receipt_path);
  if (!path) throw new Error("There is no receipt.");
  const { data, error } = await admin.storage.from(FINANCE_BUCKET).createSignedUrl(path, 60);
  if (error || !data) throw new Error("The receipt could not be opened.");
  return data.signedUrl;
}

/** The final bill, and the commission that follows from the hospital's rule. */
export async function saveBill(
  admin: SupabaseClient,
  input: {
    caseId: string;
    hospitalId: string;
    amount: number;
    currency: MoneyCurrency;
    on: string;
    staffId: string | null;
  },
): Promise<string> {
  const { rule } = await loadRule(admin, input.hospitalId);
  if (!rule) {
    throw new Error("Enter this hospital's commission first: Settings > Hospitals > the hospital.");
  }
  const expected = expectedCommission(input, rule);
  if (expected.amount <= 0) throw new Error("The commission of this bill is 0. Check the amount.");
  const { error } = await admin.from("commissions").upsert(
    {
      case_id: input.caseId,
      hospital_id: input.hospitalId,
      bill_amount: input.amount,
      bill_currency: input.currency,
      bill_on: input.on,
      rule: ruleText(rule),
      expected_amount: expected.amount,
      currency: expected.currency,
      inr_rate: await needRate(admin, expected.currency),
      updated_by: input.staffId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "case_id,hospital_id" },
  );
  if (error) throw readable(error);
  return `Saved. Expected commission: ${formatMoney(expected.amount, expected.currency)}.`;
}

/** For an invoice that was sent outside RiayahOS. Null takes it back. */
export async function markInvoiced(
  admin: SupabaseClient,
  id: string,
  on: string | null,
): Promise<string> {
  const live = await rows(
    admin.from("invoices").select("id").eq("commission_id", id).neq("status", "cancelled"),
  );
  if (live.length) throw new Error("There is an invoice from RiayahOS for this commission.");
  await rows(admin.from("commissions").update({ invoiced_on: on }).eq("id", id).select("id"));
  return on ? "Marked as invoiced." : "Marked as not invoiced.";
}

export async function recordPayment(
  admin: SupabaseClient,
  input: {
    invoiceId: string | null;
    commissionId: string | null;
    amount: number;
    on: string;
    isFinal: boolean;
    staffId: string | null;
  },
): Promise<string> {
  const [row] = await rows(
    input.invoiceId
      ? admin.from("invoices").select("currency").eq("id", input.invoiceId)
      : admin
          .from("commissions")
          .select("currency")
          .eq("id", input.commissionId ?? ""),
  );
  if (!row) throw new Error("Choose what was paid.");
  const { error } = await admin.rpc("record_payment", {
    p_invoice: input.invoiceId,
    p_commission: input.invoiceId ? null : input.commissionId,
    p_amount: input.amount,
    p_on: input.on,
    p_inr_rate: await needRate(admin, row.currency as MoneyCurrency),
    p_is_final: input.isFinal,
    p_by: input.staffId,
  });
  if (error) throw readable(error);
  return "Payment saved.";
}

export async function removeLine(admin: SupabaseClient, id: string): Promise<string> {
  const { error } = await admin.rpc("remove_money_line", { p_id: id });
  if (error) throw readable(error);
  return "Removed.";
}

/* ---------- the Finance page ---------- */

export type Reminder = {
  id: string;
  commissionId: string;
  leadId: string;
  hospital: string;
  hospitalId: string;
  toEmail: string | null;
  subject: string;
  body: string;
  isUnsure: boolean;
};
export type FinancePage = {
  commissions: Commission[];
  invoices: Invoice[];
  reminders: Reminder[];
  /** Leads with a final bill that nobody entered the amount of. */
  billsToEnter: Lead[];
};

export async function loadFinancePage(admin: SupabaseClient): Promise<FinancePage | null> {
  let ledger: Ledger;
  try {
    ledger = await loadLedger(admin, null);
  } catch (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  const [reminders, rules, bills] = await Promise.all([
    rows(admin.from("commission_reminders").select("*").eq("status", "draft").order("created_at")),
    rows(admin.from("hospital_commission_rules").select("hospital_id, accounts_email")),
    allRows((from, to) =>
      admin
        .from("documents")
        .select(`case_id, cases!inner ( ${LEAD_COLUMNS}, is_demo, deleted_at )`)
        .eq("document_type", "final_bill")
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .range(from, to),
    ),
  ]);
  const entered = new Set(ledger.commissions.map((c) => c.caseId));
  const waiting = new Map(
    bills
      .filter((b) => {
        const lead = one(b.cases);
        return !entered.has(b.case_id as string) && lead?.is_demo !== true && !lead?.deleted_at;
      })
      .map((b) => [b.case_id as string, leadOf(b)]),
  );
  return {
    commissions: ledger.commissions,
    invoices: ledger.invoices,
    reminders: reminders.flatMap((r) => {
      const c = ledger.commissions.find((x) => x.id === r.commission_id);
      if (!c) return [];
      return [
        {
          id: r.id as string,
          commissionId: c.id,
          leadId: c.leadId,
          hospital: c.hospital,
          hospitalId: c.hospitalId,
          toEmail: patientEmail(rules.find((x) => x.hospital_id === c.hospitalId)?.accounts_email),
          subject: r.subject as string,
          body: r.body as string,
          isUnsure: Boolean(r.busy_since),
        },
      ];
    }),
    billsToEnter: [...waiting.values()],
  };
}

/* ---------- the report ---------- */

export type FinanceReport = Report & { adNote: string | null };

export async function loadReport(
  admin: SupabaseClient,
  input: { from: string; to: string; group: Group },
): Promise<FinanceReport> {
  const { loadAdMoney, loadFunnelLeads } = await import("./funnel.server");
  const [ledger, cases, plans, ids, ads, rates] = await Promise.all([
    loadLedger(admin, null),
    allRows((from, to) =>
      admin
        .from("cases")
        .select(`${LEAD_COLUMNS}, status, specialty, is_demo, created_at`)
        .order("id")
        .range(from, to),
    ),
    allRows((from, to) =>
      admin
        .from("arrival_plans")
        .select("case_id, hospitals ( name )")
        .not("hospital_id", "is", null)
        .order("case_id")
        .range(from, to),
    ),
    allRows((from, to) =>
      admin
        .from("case_hospital_ids")
        .select("case_id, hospitals ( name )")
        .order("created_at")
        .range(from, to),
    ),
    loadAdMoney(admin, input),
    loadRates(admin),
  ]);
  const demo = new Set(cases.filter((c) => c.is_demo === true).map((c) => c.id));
  const lost = new Set(cases.filter((c) => isLostCase(c.status)).map((c) => c.id as string));
  const items = moneyItems(ledger, lost).filter(
    (i) => i.date >= input.from && i.date <= input.to && !demo.has(i.caseId),
  );
  const used = new Set(items.map((i) => i.caseId));
  const mine = cases.filter((c) => used.has(c.id as string));
  const days = mine.map((c) => indiaDate(c.created_at as string)).sort();
  // Country and source as in the Funnel.
  const leads = days.length
    ? await loadFunnelLeads(admin, { from: days[0], to: days[days.length - 1] })
    : [];
  const known = new Map(leads.map((l) => [l.caseId, l]));
  const hospitals = new Map<unknown, string | null>([
    ...ids.map((r) => [r.case_id, text(one(r.hospitals)?.name)] as const),
    ...plans.map((r) => [r.case_id, text(one(r.hospitals)?.name)] as const),
    ...ledger.commissions.map((c) => [c.caseId, c.hospital] as const),
  ]);
  const reportCases = mine.map((c): ReportCase => {
    const lead = readLead(c);
    const funnel = known.get(lead.caseId);
    return {
      caseId: lead.caseId,
      leadId: lead.leadId,
      name: lead.name,
      treatment: text(c.specialty) ?? "Not known",
      hospital: hospitals.get(lead.caseId) ?? "Not known",
      country: funnel?.country ?? "Not known",
      source: funnel ? SOURCE_LABELS[funnel.source] : "Not known",
    };
  });
  const adRate = rateOf(rates, ads.currency);
  const hasSpend = ads.spend.length > 0;
  return {
    ...buildReport({
      items,
      cases: reportCases,
      ads:
        adRate === null && hasSpend
          ? null
          : ads.spend.map((s) => ({ date: s.date, inr: s.amount * (adRate ?? 0) })),
      adSource: SOURCE_LABELS.ad,
      group: input.group,
    }),
    adNote:
      adRate === null && hasSpend
        ? `Your ad costs are in ${ads.currency}. Enter what 1 ${ads.currency} is in INR in Settings > Finance and invoices to see the profit after ads.`
        : null,
  };
}

/* ---------- reminders to hospitals, and the daily brief ---------- */

/** Prepares a reminder 30 days after the invoice, and again 30 days after the last one. */
export async function draftCommissionReminders(
  admin: SupabaseClient,
  now = new Date(),
): Promise<{ drafted: number }> {
  const today = indiaDate(now);
  let due: Row[];
  try {
    due = await rows(
      admin
        .from("commissions")
        .select("id")
        .is("settled_at", null)
        .lte("invoiced_on", addDays(today, -OVERDUE_DAYS))
        .limit(500),
    );
  } catch (error) {
    if (isMissingSchemaError(error)) return { drafted: 0 };
    throw error;
  }
  if (!due.length) return { drafted: 0 };
  const known = await rows(
    admin
      .from("commission_reminders")
      .select("commission_id, status, decided_at")
      .in(
        "commission_id",
        due.map((d) => d.id),
      ),
  );
  const isWaiting = (id: unknown) =>
    known.some(
      (r) =>
        r.commission_id === id &&
        (r.status === "draft" || addDays(indiaDate(r.decided_at as string), OVERDUE_DAYS) > today),
    );
  const open = new Set(due.map((d) => d.id).filter((id) => !isWaiting(id)));
  if (!open.size) return { drafted: 0 };
  const { senderDisplayName } = await import("./email/resend.server");
  const ledger = await loadLedger(admin, null, now);
  let drafted = 0;
  for (const c of ledger.commissions.filter((x) => open.has(x.id))) {
    const { error } = await admin.from("commission_reminders").insert({
      commission_id: c.id,
      ...commissionReminder({
        hospital: c.hospital,
        patient: c.patient,
        leadId: c.leadId,
        invoiceNumber: c.invoice?.number ?? null,
        invoicedOn: c.invoicedOn!,
        open: { amount: c.open, currency: c.currency },
        isPartPaid: c.payments.length > 0,
        senderName: senderDisplayName(),
      }),
    });
    // 23505: another run made it a moment ago.
    if (error && (error as { code?: string }).code !== "23505") throw error;
    if (!error) drafted += 1;
  }
  return { drafted };
}

/** An email about money. It is not saved in the lead's conversation, which all staff read. */
export async function emailAccounts(input: {
  to: string;
  subject: string;
  body: string;
  attachments?: { filename: string; content: string }[];
}): Promise<void> {
  const { sendEmail, senderMailbox } = await import("./email/resend.server");
  const sent = await sendEmail({
    to: [input.to],
    // A copy for the owner. Answers go to the owner's mailbox only.
    bcc: [senderMailbox()],
    subject: input.subject,
    text: input.body,
    html: `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#111827;font-size:15px;line-height:1.6;">${input.body
      .split(/\n{2,}/)
      .map((p) => `<p dir="auto">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
      .join("")}</body></html>`,
    attachments: input.attachments,
  });
  if (!sent.ok) throw new Error(sent.message);
}

export async function decideReminder(
  admin: SupabaseClient,
  input: { id: string; body: string | null; staffId: string | null },
): Promise<string> {
  await claim(admin, "commission_reminders", input.id, ["draft"]);
  let to: string | null = null;
  try {
    if (input.body !== null) {
      const [row] = await rows(
        admin
          .from("commission_reminders")
          .select("subject, commissions ( hospital_id, settled_at )")
          .eq("id", input.id),
      );
      const commission = one(row?.commissions);
      if (commission?.settled_at) throw new Error("This commission was paid in the meantime.");
      to = patientEmail((await loadRule(admin, commission?.hospital_id as string)).accountsEmail);
      if (!to) {
        throw new Error("Enter the hospital's accounts email first: Settings > Hospitals.");
      }
      await emailAccounts({ to, subject: row.subject as string, body: input.body });
    }
  } catch (error) {
    await release(admin, "commission_reminders", input.id);
    throw error;
  }
  const { error } = await admin
    .from("commission_reminders")
    .update({
      status: to ? "sent" : "skipped",
      to_email: to,
      ...(input.body === null ? {} : { body: input.body }),
      busy_since: null,
      decided_by: input.staffId,
      decided_at: new Date().toISOString(),
    })
    .eq("id", input.id);
  if (error) console.error("[finance] a decided reminder could not be marked.");
  return to ? "Reminder sent." : "Skipped. A new one is prepared in 30 days.";
}

export type OverdueMoney = {
  commissions: OverdueLine[];
  /** Invoices for the service fee that are not paid after as many days. */
  invoices: (Omit<OverdueLine, "hospital"> & { number: string })[];
  /** Everything together; null when an exchange rate is missing. */
  inr: number | null;
};

/** What should have been paid by now, the oldest first. Null before migration 0029. */
export async function loadOverdueMoney(
  admin: SupabaseClient,
  now: Date,
): Promise<OverdueMoney | null> {
  let ledger: Ledger;
  try {
    ledger = await loadLedger(admin, null, now);
  } catch (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  const today = indiaDate(now);
  const oldest = (a: { days: number }, b: { days: number }) => b.days - a.days;
  const commissions = ledger.commissions
    .filter((c) => c.state === "overdue")
    .map((c) => ({
      leadId: c.leadId,
      hospital: c.hospital,
      open: { amount: c.open, currency: c.currency },
      days: daysSince(c.invoicedOn!, today),
    }))
    .sort(oldest);
  const invoices = ledger.invoices
    .filter((i) => i.kind === "service_fee" && (i.state === "unpaid" || i.state === "part_paid"))
    .map((i) => ({
      leadId: i.leadId,
      number: i.number,
      open: { amount: round2(i.total - i.paid), currency: i.currency },
      days: daysSince(i.issuedOn, today),
    }))
    .filter((i) => i.days >= OVERDUE_DAYS)
    .sort(oldest);
  const all = [...commissions, ...invoices];
  const rates = all.length ? await loadRates(admin) : {};
  const amounts = all.map(({ open }) => {
    const rate = rateOf(rates, open.currency);
    return rate === null ? null : open.amount * rate;
  });
  return {
    commissions,
    invoices,
    inr: amounts.includes(null) ? null : amounts.reduce<number>((sum, a) => sum + a!, 0),
  };
}

/** The overdue commissions for the owner's email. Never saved with the brief that staff read. */
export async function overdueForBrief(
  admin: SupabaseClient,
  now: Date,
  url: string,
): Promise<{ text: string; html: string } | null> {
  const lines = ((await loadOverdueMoney(admin, now))?.commissions ?? []).map(overdueText);
  if (!lines.length) return null;
  const title = `Overdue commissions (${lines.length}), only for you`;
  return {
    text: `\n\n${title.toUpperCase()}\n${lines.map((l) => `- ${l}`).join("\n")}\n  Finance: ${url}/finance`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1f2937;max-width:640px"><h3 style="margin:16px 0 4px;font-size:14px;color:#b45309">${escapeHtml(title)}</h3><ul style="margin:6px 0 16px;padding-left:20px">${lines.map((l) => `<li style="margin:3px 0">${escapeHtml(l)}</li>`).join("")}</ul><p><a href="${escapeHtml(url)}/finance">Open Finance</a></p></div>`,
  };
}

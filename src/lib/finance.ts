/**
 * The money of RiayahCare: the profit of a case, hospital commissions and invoices.
 * Admins only. Business is counted in INR; every amount also keeps its own currency and the
 * rate of the day it was entered. Pure code, used on the pages and on the server.
 */

import { z } from "zod";
import { addDays, shortDate } from "./india-week";

export const NEEDS_FINANCE_MIGRATION =
  "This starts once migration 0029 (0029_finance_and_risk.sql) is applied in Supabase.";

/* ---------- currencies ---------- */

export const MONEY_CURRENCIES = [
  "INR",
  "OMR",
  "AED",
  "SAR",
  "QAR",
  "KWD",
  "BHD",
  "USD",
  "EUR",
  "GBP",
] as const;
export type MoneyCurrency = (typeof MONEY_CURRENCIES)[number];
/** What one unit is in INR, as the admin entered it. */
export type Rates = Partial<Record<MoneyCurrency, number>>;

export const ratesSchema = z.record(
  z.enum(MONEY_CURRENCIES),
  z.number().positive("A rate must be more than 0.").max(100_000),
);

export function readRates(value: unknown): Rates {
  const read = ratesSchema.safeParse((value as { rates?: unknown } | null)?.rates);
  return read.success ? read.data : {};
}

export const rateOf = (rates: Rates, currency: MoneyCurrency): number | null =>
  currency === "INR" ? 1 : (rates[currency] ?? null);

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function formatMoney(amount: number, currency: MoneyCurrency): string {
  const number = new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    minimumFractionDigits: Number.isInteger(round2(amount)) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(round2(amount)));
  return `${amount < 0 && round2(amount) !== 0 ? "−" : ""}${currency} ${number}`;
}
/** For the report, in whole rupees. */
export const inr = (amount: number) => formatMoney(Math.round(amount), "INR");

/* ---------- expenses ---------- */

export const EXPENSE_KINDS = {
  pickup: "Airport pickup",
  sim: "SIM card",
  stay: "Stay",
  other: "Other",
} as const;
export type ExpenseKind = keyof typeof EXPENSE_KINDS;
export const EXPENSE_KEYS = Object.keys(EXPENSE_KINDS) as [ExpenseKind, ...ExpenseKind[]];
export const MAX_RECEIPT_BYTES = 8 * 1024 * 1024;

/* ---------- commissions ---------- */

export type CommissionRule =
  { kind: "percent"; percent: number } | { kind: "fixed"; amount: number; currency: MoneyCurrency };

export function ruleText(rule: CommissionRule): string {
  return rule.kind === "percent"
    ? `${rule.percent}% of the final bill`
    : `Fixed amount, ${formatMoney(rule.amount, rule.currency)}`;
}

export function expectedCommission(
  bill: { amount: number; currency: MoneyCurrency },
  rule: CommissionRule,
): { amount: number; currency: MoneyCurrency } {
  return rule.kind === "percent"
    ? { amount: round2((bill.amount * rule.percent) / 100), currency: bill.currency }
    : { amount: rule.amount, currency: rule.currency };
}

export const OVERDUE_DAYS = 30;
export type CommissionState = "expected" | "invoiced" | "received" | "overdue";
export const COMMISSION_STATES: Record<CommissionState, string> = {
  expected: "Expected",
  invoiced: "Invoiced",
  received: "Received",
  overdue: "Overdue",
};

export function commissionState(
  c: { invoicedOn: string | null; isSettled: boolean },
  today: string,
): CommissionState {
  if (c.isSettled) return "received";
  if (!c.invoicedOn) return "expected";
  return today >= addDays(c.invoicedOn, OVERDUE_DAYS) ? "overdue" : "invoiced";
}

export function daysSince(date: string, today: string): number {
  return Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000);
}

export type ReminderInput = {
  hospital: string;
  patient: string;
  leadId: string;
  invoiceNumber: string | null;
  invoicedOn: string;
  open: { amount: number; currency: MoneyCurrency };
  isPartPaid: boolean;
  senderName: string;
};

/** The polite reminder to a hospital's accounts department. The admin approves it. */
export function commissionReminder(input: ReminderInput): { subject: string; body: string } {
  const about = input.invoiceNumber
    ? `invoice ${input.invoiceNumber}`
    : `our commission invoice of ${longDate(input.invoicedOn)}`;
  return {
    subject: `Payment reminder: ${input.invoiceNumber ?? "commission"} (${input.leadId})`,
    body: [
      `Dear accounts team of ${input.hospital},`,
      `This is a friendly reminder about ${about} for the patient ${input.patient} (our reference ${input.leadId}), sent on ${longDate(input.invoicedOn)}.`,
      `${input.isPartPaid ? "Thank you for the part that was paid. The amount still open is" : "According to our records, the open amount is"} ${formatMoney(input.open.amount, input.open.currency)}.`,
      "If the payment is already on its way, please ignore this message. Otherwise, could you kindly let us know when we can expect it, or whether you need anything from us?",
      `Thank you and kind regards,\n${input.senderName}\nRiayahCare`,
    ].join("\n\n"),
  };
}

export const longDate = (date: string) => `${shortDate(date)} ${date.slice(0, 4)}`;

/* ---------- invoices ---------- */

const line = (max: number) => z.string().trim().max(max);
export const invoiceSettingsSchema = z.object({
  name: line(120).min(2, "Enter your business name."),
  address: line(400).min(5, "Enter your address."),
  taxNumber: line(60),
  bank: line(600).min(5, "Enter the bank details for the invoice."),
  /** The start of the number; the year and the running number follow. */
  prefix: line(20).regex(
    /^[A-Za-z0-9][A-Za-z0-9/-]*$/,
    "The number format may have letters, digits, - and /.",
  ),
  /** Null: no tax line on the invoice. */
  taxRate: z
    .number()
    .positive("Leave the tax rate empty for no tax.")
    .max(100)
    .transform(round2)
    .nullable(),
});
export type InvoiceSettings = z.infer<typeof invoiceSettingsSchema>;
export const DEFAULT_PREFIX = "RC-INV";

export function readInvoiceSettings(value: unknown): InvoiceSettings | null {
  const read = invoiceSettingsSchema.safeParse(value);
  return read.success ? read.data : null;
}

export const invoiceNumber = (prefix: string, year: number, n: number) =>
  `${prefix}-${year}-${String(n).padStart(4, "0")}`;

export type InvoiceKind = "service_fee" | "commission";
type Both = { en: string; ar: string };
/** What is printed, kept with the invoice so that it never changes. */
export type InvoiceDetails = {
  seller: { name: string; address: string; taxNumber: string; bank: string };
  buyer: { name: string; address: string | null };
  /** The lead's number. */
  reference: string;
  patient: string;
  item: Both;
};
export type InvoiceDocument = {
  number: string;
  kind: InvoiceKind;
  issuedOn: string;
  currency: MoneyCurrency;
  amount: number;
  taxRate: number | null;
  taxAmount: number;
  total: number;
  isCancelled: boolean;
  details: InvoiceDetails;
};

export function serviceFeeItem(): Both {
  return {
    en: "Medical travel coordination service",
    ar: "خدمة تنسيق العلاج والسفر",
  };
}
export function commissionItem(input: {
  patient: string;
  bill: { amount: number; currency: MoneyCurrency };
  rule: string;
}): Both {
  const bill = formatMoney(input.bill.amount, input.bill.currency);
  return {
    en: `Referral commission for the patient ${input.patient}. Final bill ${bill}. ${input.rule}.`,
    ar: `عمولة إحالة المريض ${input.patient}. الفاتورة النهائية ${bill}.`,
  };
}

/** The words that go with an invoice to the patient. No amount: staff read the chat too. */
export function invoiceMessage(input: { number: string; name: string | null }): Both {
  return {
    ar: `السلام عليكم${input.name ? ` ${input.name}` : ""}، مرفق لكم فاتورة خدمات رعاية رقم ${input.number}. طريقة الدفع مكتوبة في الفاتورة، وإذا عندكم أي استفسار كلمونا. شكراً لثقتكم.`,
    en: `Hello${input.name ? ` ${input.name}` : ""}, attached is the RiayahCare service invoice ${input.number}. How to pay is written on the invoice. If you have any question, write to us. Thank you for your trust.`,
  };
}

export function commissionInvoiceEmail(input: {
  number: string;
  hospital: string;
  patient: string;
  leadId: string;
  total: { amount: number; currency: MoneyCurrency };
  senderName: string;
}): { subject: string; body: string } {
  return {
    subject: `Commission invoice ${input.number} (${input.leadId})`,
    body: [
      `Dear accounts team of ${input.hospital},`,
      `Please find attached our invoice ${input.number} over ${formatMoney(input.total.amount, input.total.currency)} for the patient ${input.patient} (our reference ${input.leadId}). The bank details are on the invoice.`,
      `Thank you and kind regards,\n${input.senderName}\nRiayahCare`,
    ].join("\n\n"),
  };
}

export type InvoiceState = "draft" | "unpaid" | "part_paid" | "paid" | "cancelled";
export const INVOICE_STATES: Record<InvoiceState, string> = {
  draft: "Not sent",
  unpaid: "Unpaid",
  part_paid: "Part paid",
  paid: "Paid",
  cancelled: "Cancelled",
};
export function invoiceState(invoice: {
  status: string;
  total: number;
  paid: number;
  /** For a commission: what came was accepted as the whole payment. */
  isSettled: boolean;
}): InvoiceState {
  if (invoice.status === "cancelled") return "cancelled";
  if (invoice.status !== "sent") return "draft";
  if (invoice.isSettled || round2(invoice.paid) >= invoice.total) return "paid";
  return invoice.paid > 0 ? "part_paid" : "unpaid";
}

/* ---------- profit ---------- */

export type MoneyItem = {
  caseId: string;
  /** The day in India on which it counts. */
  date: string;
  kind: "fee" | "expected" | "received" | "expense";
  inr: number;
  /** For a commission, the hospital that pays it. */
  hospital?: string;
};
export type Sums = {
  fee: number;
  expected: number;
  received: number;
  expenses: number;
  profit: number;
  expectedProfit: number;
};

/** Profit = fee + commission received − expenses. Expected: with the commission still to come. */
export function sumUp(items: readonly MoneyItem[]): Sums {
  const of = (kind: MoneyItem["kind"]) =>
    round2(items.reduce((sum, i) => (i.kind === kind ? sum + i.inr : sum), 0));
  const [fee, expected, received, expenses] = [
    of("fee"),
    of("expected"),
    of("received"),
    of("expense"),
  ];
  return {
    fee,
    expected,
    received,
    expenses,
    profit: round2(fee + received - expenses),
    expectedProfit: round2(fee + expected - expenses),
  };
}

export const GROUPS = {
  month: "Month",
  treatment: "Treatment",
  hospital: "Hospital",
  country: "Country",
  source: "Lead source",
  case: "Patient",
} as const;
export type Group = keyof typeof GROUPS;
export const GROUP_KEYS = Object.keys(GROUPS) as [Group, ...Group[]];

export type ReportCase = {
  caseId: string;
  leadId: string;
  name: string;
  treatment: string;
  hospital: string;
  country: string;
  source: string;
};
export type ReportRow = Sums & {
  key: string;
  label: string;
  cases: number;
  /** Null where ad spend cannot be told apart, such as by treatment. */
  adSpend: number | null;
  afterAds: number | null;
};
export type Report = { rows: ReportRow[]; total: ReportRow };

/** `ads` in INR; null when it is not known, for example without an exchange rate. */
export function buildReport(input: {
  items: readonly MoneyItem[];
  cases: readonly ReportCase[];
  ads: readonly { date: string; inr: number }[] | null;
  /** The lead source that the ads belong to. */
  adSource: string;
  group: Group;
}): Report {
  const { items, ads, group } = input;
  const cases = new Map(input.cases.map((c) => [c.caseId, c]));
  const keyOf = (item: MoneyItem): string => {
    if (group === "month") return item.date.slice(0, 7);
    if (group === "case") return item.caseId;
    if (group === "hospital" && item.hospital) return item.hospital;
    return cases.get(item.caseId)?.[group] ?? "Not known";
  };
  const groups = new Map<string, MoneyItem[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const spend = new Map<string, number>();
  if (ads && (group === "month" || group === "source")) {
    for (const ad of ads) {
      const key = group === "month" ? ad.date.slice(0, 7) : input.adSource;
      spend.set(key, (spend.get(key) ?? 0) + ad.inr);
    }
    for (const key of spend.keys()) if (!groups.has(key)) groups.set(key, []);
  }
  const canSplit = ads !== null && (group === "month" || group === "source");
  const row = (key: string, label: string, of: readonly MoneyItem[], ad: number | null) => {
    const sums = sumUp(of);
    return {
      key,
      label,
      ...sums,
      cases: new Set(of.map((i) => i.caseId)).size,
      adSpend: ad === null ? null : round2(ad),
      afterAds: ad === null ? null : round2(sums.profit - ad),
    };
  };
  const label = (key: string) => {
    if (group === "month") return monthLabel(key);
    const lead = group === "case" ? cases.get(key) : null;
    return lead ? `${lead.leadId} ${lead.name}` : key;
  };
  const rows = [...groups].map(([key, of]) =>
    row(key, label(key), of, canSplit ? (spend.get(key) ?? 0) : null),
  );
  rows.sort((a, b) =>
    group === "month"
      ? b.key.localeCompare(a.key)
      : b.profit - a.profit || a.label.localeCompare(b.label),
  );
  return {
    rows,
    total: row("total", "Total", items, ads ? ads.reduce((sum, a) => sum + a.inr, 0) : null),
  };
}

export const monthLabel = (month: string) =>
  new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/** A spreadsheet must take a name as text, also one that starts like a formula. */
function csvCell(value: string | number | null): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Opens in Excel with Arabic names intact, because of the mark at the start. */
export function reportCsv(report: Report, group: Group): string {
  const head = [
    GROUPS[group],
    "Patients",
    "Service fees (INR)",
    "Commission expected (INR)",
    "Commission received (INR)",
    "Expenses (INR)",
    "Profit (INR)",
    "Expected profit (INR)",
    "Ad spend (INR)",
    "Profit after ads (INR)",
  ];
  const lines = [...report.rows, report.total].map((r) => [
    r.label,
    r.cases,
    r.fee,
    r.expected,
    r.received,
    r.expenses,
    r.profit,
    r.expectedProfit,
    r.adSpend,
    r.afterAds,
  ]);
  return `\ufeff${[head, ...lines].map((cells) => cells.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/* ---------- the daily brief of the admin ---------- */

export type OverdueLine = {
  leadId: string;
  hospital: string;
  open: { amount: number; currency: MoneyCurrency };
  days: number;
};
export const overdueText = (o: OverdueLine) =>
  `${o.hospital}, ${o.leadId}: ${formatMoney(o.open.amount, o.open.currency)}, invoiced ${o.days} days ago`;

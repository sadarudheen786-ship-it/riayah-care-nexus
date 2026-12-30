/** Fees, expenses, commissions, invoices and the report. Every one of these is admin only. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  EXPENSE_KEYS,
  GROUP_KEYS,
  MAX_RECEIPT_BYTES,
  MONEY_CURRENCIES,
  NEEDS_FINANCE_MIGRATION,
  invoiceSettingsSchema,
  ratesSchema,
  round2,
  type InvoiceDocument,
  type InvoiceSettings,
  type Rates,
} from "./finance";
import type { CaseMoney, FinancePage, FinanceReport, HospitalRule } from "./finance.server";
import { isMissingSchemaError, sniffImageType } from "./hospital-profile";
import type { InvoiceDraft } from "./invoices.server";
import { requireAdmin } from "./require-admin";

type Done = { message: string };
const uuid = z.string().uuid();
const byId = z.object({ id: uuid });
const amount = z
  .number({ invalid_type_error: "Enter the amount." })
  .finite()
  .positive("Enter the amount.")
  .max(999_999_999, "This amount is too high.")
  .transform(round2);
const currency = z.enum(MONEY_CURRENCIES);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date.")
  .refine((d) => !Number.isNaN(Date.parse(d)), "Choose the date.");

/** The first problem in words, not zod's list. */
function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.output<T> {
  const read = schema.safeParse(input);
  if (!read.success) throw new Error(read.error.issues[0]?.message ?? "Check what you entered.");
  return read.data;
}

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

function fail(error: unknown): never {
  // 23514: the settings know these keys only from migration 0029 on.
  if (isMissingSchemaError(error) || (error as { code?: string } | null)?.code === "23514") {
    throw new Error(NEEDS_FINANCE_MIGRATION);
  }
  if (error instanceof Error) throw error;
  throw new Error("That did not work. Try again.");
}

/* ---------- one lead ---------- */

export const getCaseMoney = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: uuid }).parse(input))
  .handler(async ({ data, context }): Promise<CaseMoney | null> => {
    await requireAdmin(context);
    const { loadCaseMoney } = await import("./finance.server");
    return loadCaseMoney(await adminDb(), data.caseId).catch(fail);
  });

export const saveServiceFee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    parse(
      z.object({
        caseId: uuid,
        amount: z.number().finite().min(0, "Enter the fee.").max(999_999_999).transform(round2),
        currency,
        agreedOn: day,
      }),
      input,
    ),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { saveFee } = await import("./finance.server");
    return { message: await saveFee(await adminDb(), { ...data, staffId }).catch(fail) };
  });

export const saveExpense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    parse(
      z.object({
        caseId: uuid,
        kind: z.enum(EXPENSE_KEYS),
        amount,
        currency,
        on: day,
        note: z
          .string()
          .trim()
          .max(300)
          .transform((v) => v || null),
        receipt: z
          .string()
          .max(Math.ceil((MAX_RECEIPT_BYTES * 4) / 3) + 8, "The receipt is over 8 MB.")
          .nullable(),
      }),
      input,
    ),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    let receipt: { bytes: Uint8Array; mimeType: string } | null = null;
    if (data.receipt) {
      const { base64ToBytes } = await import("./intake/bytes");
      const bytes = base64ToBytes(data.receipt);
      const isPdf = String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-";
      const mimeType = isPdf ? "application/pdf" : sniffImageType(bytes);
      if (!mimeType) throw new Error("Use a photo (JPG or PNG) or a PDF for the receipt.");
      receipt = { bytes, mimeType };
    }
    const { addExpense } = await import("./finance.server");
    return {
      message: await addExpense(await adminDb(), { ...data, receipt, staffId }).catch(fail),
    };
  });

export const openReceipt = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => byId.parse(input))
  .handler(async ({ data, context }): Promise<{ url: string }> => {
    await requireAdmin(context);
    const { receiptUrl } = await import("./finance.server");
    return { url: await receiptUrl(await adminDb(), data.id).catch(fail) };
  });

/** An expense or a payment that was written down by mistake. */
export const removeMoneyLine = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => byId.parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    await requireAdmin(context);
    const { removeLine } = await import("./finance.server");
    return { message: await removeLine(await adminDb(), data.id).catch(fail) };
  });

export const saveFinalBill = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    parse(
      z.object({
        caseId: uuid,
        hospitalId: z.string().uuid("Choose the hospital."),
        amount,
        currency,
        on: day,
      }),
      input,
    ),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { saveBill } = await import("./finance.server");
    return { message: await saveBill(await adminDb(), { ...data, staffId }).catch(fail) };
  });

export const setInvoiced = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => parse(z.object({ id: uuid, on: day.nullable() }), input))
  .handler(async ({ data, context }): Promise<Done> => {
    await requireAdmin(context);
    const { markInvoiced } = await import("./finance.server");
    return { message: await markInvoiced(await adminDb(), data.id, data.on).catch(fail) };
  });

export const savePayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    parse(
      z.object({
        invoiceId: uuid.nullable(),
        commissionId: uuid.nullable(),
        amount,
        on: day,
        isFinal: z.boolean(),
      }),
      input,
    ),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { recordPayment } = await import("./finance.server");
    return { message: await recordPayment(await adminDb(), { ...data, staffId }).catch(fail) };
  });

/* ---------- invoices ---------- */

export const createInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    parse(z.object({ caseId: uuid, commissionId: uuid.nullable(), amount }), input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { makeInvoice } = await import("./invoices.server");
    return { message: await makeInvoice(await adminDb(), { ...data, staffId }).catch(fail) };
  });

export const getInvoiceDraft = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => byId.parse(input))
  .handler(async ({ data, context }): Promise<InvoiceDraft> => {
    await requireAdmin(context);
    const { loadInvoiceDraft } = await import("./invoices.server");
    return loadInvoiceDraft(await adminDb(), data.id).catch(fail);
  });

/** The address of the invoice's page, for five minutes. */
export const viewInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => byId.parse(input))
  .handler(async ({ data, context }): Promise<{ path: string }> => {
    await requireAdmin(context);
    const { invoicePath } = await import("./invoices.server");
    return { path: invoicePath(data.id) };
  });

export const createInvoicePdf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => byId.parse(input))
  .handler(async ({ data, context }): Promise<{ base64: string; fileName: string }> => {
    await requireAdmin(context);
    const { invoiceFileName, invoicePdf, loadInvoiceDocument } = await import("./invoices.server");
    const invoice = await loadInvoiceDocument(await adminDb(), data.id).catch(fail);
    if (!invoice) throw new Error("Invoice not found.");
    const pdf = await invoicePdf(data.id);
    return { base64: pdf.toString("base64"), fileName: invoiceFileName(invoice.number) };
  });

/** Public, for the page that is printed: null without a valid key. */
export const getPrintInvoice = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ key: z.string().max(300) }).parse(input))
  .handler(async ({ data }): Promise<InvoiceDocument | null> => {
    const { loadInvoiceDocument, readInvoiceKey } = await import("./invoices.server");
    const id = readInvoiceKey(data.key);
    return id ? loadInvoiceDocument(await adminDb(), id).catch(() => null) : null;
  });

export const approveInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    parse(
      z.object({
        id: uuid,
        way: z.enum(["whatsapp", "email", "phone"]),
        // Under a file, WhatsApp takes up to 1,024 characters.
        text: z.string().trim().min(1, "The message is empty.").max(4000),
      }),
      input,
    ),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context, "Only the admin can approve invoices.");
    if (!staffId) throw new Error("Your staff profile is missing.");
    if (data.way === "whatsapp" && data.text.length > 1000) {
      throw new Error("WhatsApp takes up to 1,000 characters with a file. Shorten the text.");
    }
    const { sendInvoice } = await import("./invoices.server");
    return { message: await sendInvoice(await adminDb(), { ...data, staffId }).catch(fail) };
  });

export const cancelInvoiceNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    parse(
      z.object({
        id: uuid,
        reason: z.string().trim().min(3, "Write why the invoice is cancelled.").max(300),
      }),
      input,
    ),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { cancelInvoice } = await import("./invoices.server");
    return { message: await cancelInvoice(await adminDb(), { ...data, staffId }).catch(fail) };
  });

/* ---------- the Finance page ---------- */

export const getFinance = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<FinancePage | null> => {
    await requireAdmin(context);
    const { loadFinancePage } = await import("./finance.server");
    return loadFinancePage(await adminDb()).catch(fail);
  });

export const getFinanceReport = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    parse(z.object({ from: day, to: day, group: z.enum(GROUP_KEYS) }), input),
  )
  .handler(async ({ data, context }): Promise<FinanceReport> => {
    await requireAdmin(context);
    const { loadReport } = await import("./finance.server");
    return loadReport(await adminDb(), data).catch(fail);
  });

export const decideCommissionReminder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    parse(
      z.object({
        id: uuid,
        /** Null: do not send it. */
        body: z.string().trim().min(1, "The email is empty.").max(4000).nullable(),
      }),
      input,
    ),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context, "Only the admin can approve this email.");
    const { decideReminder } = await import("./finance.server");
    return { message: await decideReminder(await adminDb(), { ...data, staffId }).catch(fail) };
  });

/* ---------- settings ---------- */

export type FinanceSettings = { isReady: boolean; rates: Rates; invoice: InvoiceSettings | null };

export const getFinanceSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<FinanceSettings> => {
    await requireAdmin(context);
    const admin = await adminDb();
    const probe = await admin.from("invoices").select("id").limit(1);
    if (probe.error) {
      if (isMissingSchemaError(probe.error)) return { isReady: false, rates: {}, invoice: null };
      throw new Error("The settings could not be read.");
    }
    const { loadInvoiceSettings, loadRates } = await import("./finance.server");
    const [rates, invoice] = await Promise.all([loadRates(admin), loadInvoiceSettings(admin)]);
    return { isReady: true, rates, invoice };
  });

async function saveSetting(key: string, value: unknown, staffId: string | null): Promise<void> {
  const { error } = await (
    await adminDb()
  )
    .from("app_settings")
    .upsert(
      { key, value, updated_by: staffId, updated_at: new Date().toISOString() },
      { onConflict: "key" },
    );
  if (error) fail(error);
}

export const saveRates = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => parse(ratesSchema, input))
  .handler(async ({ data, context }): Promise<Done> => {
    await saveSetting("finance", { rates: data }, await requireAdmin(context));
    return { message: "Rates saved. They count for what you enter from now on." };
  });

export const saveInvoiceSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => parse(invoiceSettingsSchema, input))
  .handler(async ({ data, context }): Promise<Done> => {
    await saveSetting("invoice", data, await requireAdmin(context));
    return { message: "Saved. New invoices use these details." };
  });

export const getHospitalRule = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => byId.parse(input))
  .handler(async ({ data, context }): Promise<HospitalRule | null> => {
    await requireAdmin(context);
    const { loadRule } = await import("./finance.server");
    try {
      return await loadRule(await adminDb(), data.id);
    } catch (error) {
      if (isMissingSchemaError(error)) return null;
      return fail(error);
    }
  });

export const saveHospitalRule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    parse(
      z.object({
        id: uuid,
        rule: z
          .discriminatedUnion("kind", [
            z.object({
              kind: z.literal("percent"),
              percent: z
                .number({ invalid_type_error: "Enter the percent." })
                .positive("Enter the percent.")
                .max(100, "The percent can be 100 at most.")
                .transform(round2),
            }),
            z.object({ kind: z.literal("fixed"), amount, currency }),
          ])
          .nullable(),
        accountsEmail: z.union([
          z.literal("").transform(() => null),
          z.string().trim().email("Check the accounts email.").max(200),
        ]),
      }),
      input,
    ),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { rule } = data;
    const { error } = await (await adminDb()).from("hospital_commission_rules").upsert(
      {
        hospital_id: data.id,
        kind: rule?.kind ?? null,
        percent: rule?.kind === "percent" ? rule.percent : null,
        fixed_amount: rule?.kind === "fixed" ? rule.amount : null,
        fixed_currency: rule?.kind === "fixed" ? rule.currency : null,
        accounts_email: data.accountsEmail,
        updated_by: staffId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "hospital_id" },
    );
    if (error) fail(error);
    return { message: "Commission saved. It counts for the next bill you enter." };
  });

/**
 * Invoices on the server: made with the next number, printed to a PDF, and sent once the
 * admin approves. Only for admins: every caller checks that first. Never logs names or amounts.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { INVOICE_PRINT_PATH } from "./auth-access";
import { loadLead } from "./calls.server";
import { claim, release } from "./doctor-calls.server";
import {
  commissionInvoiceEmail,
  commissionItem,
  invoiceMessage,
  serviceFeeItem,
  type InvoiceDetails,
  type InvoiceDocument,
  type InvoiceKind,
  type MoneyCurrency,
} from "./finance";
import {
  FINANCE_BUCKET,
  emailAccounts,
  loadInvoiceSettings,
  loadRule,
  readable,
} from "./finance.server";
import { patientEmail } from "./email/patient-email";
import { indiaDate } from "./india-week";
import { makeSignedKey, readSignedKey } from "./signed-key.server";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

/* ---------- the page that is printed ---------- */

const PURPOSE = "invoice-print:v1";

export function invoicePath(id: string, now = Date.now()): string {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("The invoice could not be opened.");
  return `${INVOICE_PRINT_PATH}#${makeSignedKey(PURPOSE, id, { secret, lifetimeMs: 5 * 60_000, now })}`;
}
export const readInvoiceKey = (key: string, now = Date.now()) =>
  readSignedKey(PURPOSE, key, process.env.SUPABASE_SERVICE_ROLE_KEY ?? "", now);

export async function loadInvoiceDocument(
  admin: SupabaseClient,
  id: string,
): Promise<InvoiceDocument | null> {
  const [row] = await rows(admin.from("invoices").select("*").eq("id", id));
  if (!row) return null;
  return {
    number: row.number as string,
    kind: row.kind as InvoiceKind,
    issuedOn: row.issued_on as string,
    currency: row.currency as MoneyCurrency,
    amount: Number(row.amount),
    taxRate: row.tax_rate === null ? null : Number(row.tax_rate),
    taxAmount: Number(row.tax_amount),
    total: Number(row.total),
    isCancelled: row.status === "cancelled",
    details: row.details as InvoiceDetails,
  };
}

export const invoiceFileName = (number: string) =>
  `Riayahcare-Invoice-${number.replace(/[^A-Za-z0-9-]/g, "-")}.pdf`;

export async function invoicePdf(id: string): Promise<Buffer> {
  const { printToPdf } = await import("./pdf.server");
  return printToPdf(invoicePath(id), "open the invoice with View and print it there.");
}

/* ---------- making one ---------- */

export async function makeInvoice(
  admin: SupabaseClient,
  input: {
    caseId: string;
    /** A commission; else the service fee. */
    commissionId: string | null;
    /** For a service fee: the whole of it, or a part. */
    amount: number;
    staffId: string | null;
    now?: Date;
  },
): Promise<string> {
  const settings = await loadInvoiceSettings(admin);
  if (!settings) {
    throw new Error("Enter your business details first: Settings > Finance and invoices.");
  }
  const lead = await loadLead(admin, input.caseId);
  let { amount } = input;
  let currency: string;
  let buyer: InvoiceDetails["buyer"] = { name: lead.name, address: null };
  let item = serviceFeeItem();
  if (input.commissionId) {
    const [c] = await rows(
      admin
        .from("commissions")
        .select("*, hospitals ( name, address )")
        .eq("id", input.commissionId),
    );
    if (!c) throw new Error("Enter the final bill first.");
    const hospital = c.hospitals as Row | null;
    amount = Number(c.expected_amount);
    currency = c.currency as string;
    buyer = { name: text(hospital?.name) ?? "Hospital", address: text(hospital?.address) };
    item = commissionItem({
      patient: lead.name,
      bill: { amount: Number(c.bill_amount), currency: c.bill_currency as MoneyCurrency },
      rule: c.rule as string,
    });
  } else {
    const [fee] = await rows(
      admin.from("case_money").select("currency").eq("case_id", input.caseId),
    );
    if (!fee) throw new Error("Enter the service fee first.");
    currency = fee.currency as string;
  }
  const { name, address, taxNumber, bank } = settings;
  const details: InvoiceDetails = {
    seller: { name, address, taxNumber, bank },
    buyer,
    reference: lead.leadId,
    patient: lead.name,
    item,
  };
  const { error } = await admin.rpc("create_invoice", {
    p_kind: input.commissionId ? "commission" : "service_fee",
    p_case: input.caseId,
    p_commission: input.commissionId,
    p_amount: amount,
    p_currency: currency,
    p_tax_rate: settings.taxRate,
    p_issued_on: indiaDate(input.now ?? new Date()),
    p_prefix: settings.prefix,
    p_details: details,
    p_by: input.staffId,
  });
  if ((error as { code?: string } | null)?.code === "23505") {
    throw new Error("There is an invoice for this commission already.");
  }
  if (error) throw readable(error);
  return "Invoice made. Look at it, then approve it.";
}

export async function cancelInvoice(
  admin: SupabaseClient,
  input: { id: string; reason: string; staffId: string | null },
): Promise<string> {
  const { data, error } = await admin.rpc("cancel_invoice", {
    p_id: input.id,
    p_reason: input.reason,
    p_by: input.staffId,
  });
  if (error) throw readable(error);
  return `Invoice ${data as string} is cancelled. Its number is not used again.`;
}

/* ---------- sending one ---------- */

export type InvoiceDraft = {
  /** The words that go with it. */
  text: string;
  /** For an Arabic text, what it says. */
  english: string | null;
  /** Where an email goes; null when there is no address. */
  email: string | null;
  isForPatient: boolean;
  isUnsure: boolean;
};

async function openInvoice(admin: SupabaseClient, id: string) {
  const [row] = await rows(admin.from("invoices").select("*").eq("id", id).eq("status", "draft"));
  if (!row) throw new Error("This invoice was sent or cancelled already.");
  const lead = await loadLead(admin, row.case_id as string);
  let accounts: string | null = null;
  if (row.commission_id) {
    const [c] = await rows(
      admin.from("commissions").select("hospital_id").eq("id", row.commission_id),
    );
    accounts = patientEmail((await loadRule(admin, c.hospital_id as string)).accountsEmail);
  }
  return { row, lead, accounts, details: row.details as InvoiceDetails };
}

async function hospitalEmail(row: Row, details: InvoiceDetails) {
  const { senderDisplayName } = await import("./email/resend.server");
  return commissionInvoiceEmail({
    number: row.number as string,
    hospital: details.buyer.name,
    patient: details.patient,
    leadId: details.reference,
    total: { amount: Number(row.total), currency: row.currency as MoneyCurrency },
    senderName: senderDisplayName(),
  });
}

/** What the admin reads and may change before it goes out. */
export async function loadInvoiceDraft(admin: SupabaseClient, id: string): Promise<InvoiceDraft> {
  const { row, lead, accounts, details } = await openInvoice(admin, id);
  const isUnsure = Boolean(row.busy_since);
  if (row.kind === "commission") {
    const { body } = await hospitalEmail(row, details);
    return { text: body, english: null, email: accounts, isForPatient: false, isUnsure };
  }
  const firstName = text((lead.person as Row | null)?.first_name);
  const words = invoiceMessage({ number: row.number as string, name: firstName });
  return {
    text: words.ar,
    english: words.en,
    email: patientEmail(lead.person?.email),
    isForPatient: true,
    isUnsure,
  };
}

export type SendWay = "whatsapp" | "email" | "phone";

/** Approved by the admin. "phone": the admin sent the PDF themselves. */
export async function sendInvoice(
  admin: SupabaseClient,
  input: { id: string; way: SendWay; text: string; staffId: string },
): Promise<string> {
  const { id, way, staffId } = input;
  const { row, lead, accounts, details } = await openInvoice(admin, id);
  const isForPatient = row.kind === "service_fee";
  if (way === "whatsapp" && !isForPatient) throw new Error("Send this invoice by email.");
  if (!isForPatient && way === "email" && !accounts) {
    throw new Error("Enter the hospital's accounts email first: Settings > Hospitals.");
  }
  await claim(admin, "invoices", id, ["draft"]);
  let message = "Written down as sent.";
  try {
    if (isForPatient) {
      // Saved first: the database must know this message by its words.
      await rows(admin.from("invoices").update({ message: input.text }).eq("id", id).select("id"));
    }
    if (way !== "phone") {
      const pdf = await invoicePdf(id);
      const fileName = invoiceFileName(row.number as string);
      const attachments = [{ filename: fileName, content: pdf.toString("base64") }];
      const { sendPatientEmail, sendPatientWhatsApp } = await import("./case-journey.server");
      const patient = {
        caseId: lead.caseId,
        personId: lead.personId,
        person: lead.person,
        staffId,
        text: input.text,
      };
      if (!isForPatient) {
        const { subject } = await hospitalEmail(row, details);
        await emailAccounts({ to: accounts!, subject, body: input.text, attachments });
        message = "Invoice sent to the hospital.";
      } else if (way === "email") {
        message = await sendPatientEmail(admin, { ...patient, attachments });
      } else {
        const storage = admin.storage.from(FINANCE_BUCKET);
        const path = `invoices/${id}.pdf`;
        const { error } = await storage.upload(path, pdf, {
          contentType: "application/pdf",
          upsert: true,
        });
        // WhatsApp fetches it within seconds.
        const link = error ? null : await storage.createSignedUrl(path, 60 * 60);
        if (!link?.data) throw new Error("The PDF could not be stored. Try again.");
        message = await sendPatientWhatsApp(admin, {
          ...patient,
          document: { url: link.data.signedUrl, fileName },
        });
      }
    }
  } catch (error) {
    await release(admin, "invoices", id);
    throw error;
  }
  const { error } = await admin
    .from("invoices")
    .update({
      status: "sent",
      method: way,
      sent_at: new Date().toISOString(),
      sent_by: staffId,
      busy_since: null,
    })
    .eq("id", id);
  if (error) {
    console.error("[invoices] a sent invoice could not be marked.");
    return "The invoice went out, but it could not be marked as sent. Do not send it again: press “I sent it myself”.";
  }
  return message;
}

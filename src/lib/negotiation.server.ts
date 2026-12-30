/** Reads the numbers of the negotiation pack. Admins only: every caller checks that first. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "./all-rows";
import { NEGOTIATION_PRINT_PATH } from "./auth-access";
import { treatingHospital } from "./case-hospital.server";
import { loadLedger } from "./finance.server";
import { isMissingSchemaError } from "./hospital-profile";
import { addDays, indiaDayStart } from "./india-week";
import { buildPack, type Pack } from "./negotiation";
import { HOSPITAL_MOMENTS } from "./pulse";
import { makeSignedKey, readSignedKey } from "./signed-key.server";

type Row = Record<string, unknown>;
type Page = Parameters<typeof allRows>[0];
export type Period = { hospitalId: string; from: string; to: string };
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Empty while the migration of that table is not applied. */
async function optional(page: Page): Promise<Row[]> {
  try {
    return await allRows(page);
  } catch (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
}
async function inParts(ids: readonly string[], read: (part: string[]) => Page): Promise<Row[]> {
  const found: Row[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    found.push(...(await optional(read(ids.slice(i, i + 100)))));
  }
  return found;
}

export async function loadPack(
  admin: SupabaseClient,
  { hospitalId, from, to }: Period,
  now = new Date(),
): Promise<Pack | null> {
  const start = indiaDayStart(from);
  const end = indiaDayStart(addDays(to, 1));
  const { data: hospital, error } = await admin
    .from("hospitals")
    .select("name")
    .eq("id", hospitalId)
    .maybeSingle();
  if (error) throw error;
  if (!hospital) return null;

  /** What happened to real leads in the period. */
  const inPeriod = (table: string, columns: string, at: string) =>
    optional((a, b) =>
      admin
        .from(table)
        .select(`${columns}, ${at}, cases!inner ( is_demo, deleted_at )`)
        .eq("cases.is_demo", false)
        .is("cases.deleted_at", null)
        .gte(at, start)
        .lt(at, end)
        .order("id")
        .range(a, b),
    );
  const [requests, moves, complaints, pulses, market, ledger] = await Promise.all([
    inPeriod("hospital_case_emails", "case_id, hospital_id, status, replied_at", "sent_at"),
    inPeriod("ai_intake_audit", "case_id, action, human_change", "created_at"),
    inPeriod("complaint_alerts", "case_id", "message_at"),
    inPeriod("satisfaction_pulses", "case_id, moment, rating", "rated_at"),
    optional((a, b) =>
      admin
        .from("hospital_market")
        .select("patients_per_year, source")
        .eq("hospital_id", hospitalId)
        .order("hospital_id")
        .range(a, b),
    ),
    // Before migration 0029 there are no bills.
    loadLedger(admin, null, now).catch((e: unknown) => {
      if (isMissingSchemaError(e)) return null;
      throw e;
    }),
  ]);

  const bills = (ledger?.commissions ?? []).filter(
    (c) => c.hospitalId === hospitalId && c.bill.on >= from && c.bill.on <= to,
  );
  const treatedMoves = moves.filter((m) => {
    const change = m.human_change as Row | null;
    return (
      m.action === "stage_change" &&
      !change?.moved_back &&
      ["admission", "surgery", "discharge"].includes(change?.to as string)
    );
  });
  const rated = pulses.filter(
    (p) =>
      typeof p.rating === "number" && (HOSPITAL_MOMENTS as readonly unknown[]).includes(p.moment),
  );
  // Whose patient it is, for everything that does not name the hospital itself.
  const unclear = [
    ...new Set([...treatedMoves, ...complaints, ...rated].map((r) => r.case_id as string)),
  ];
  const [numbers, emails, plans] = await Promise.all([
    inParts(
      unclear,
      (part) => (a, b) =>
        admin
          .from("case_hospital_ids")
          .select("case_id, hospital_id")
          .in("case_id", part)
          .order("created_at", { ascending: false })
          .order("id")
          .range(a, b),
    ),
    inParts(
      unclear,
      (part) => (a, b) =>
        admin
          .from("hospital_case_emails")
          .select("case_id, hospital_id, status")
          .in("case_id", part)
          .in("status", ["sent", "replied"])
          .order("id")
          .range(a, b),
    ),
    inParts(
      unclear,
      (part) => (a, b) =>
        admin
          .from("arrival_plans")
          .select("case_id, hospital_id")
          .in("case_id", part)
          .order("case_id")
          .range(a, b),
    ),
  ]);
  const isHere = (row: Row) => {
    const own = (list: Row[]) => list.filter((r) => r.case_id === row.case_id);
    return (
      treatingHospital(text(own(plans)[0]?.hospital_id), own(numbers), own(emails)) === hospitalId
    );
  };

  return buildPack({
    hospital: (hospital as { name: string }).name,
    from,
    to,
    requests: requests
      .filter(
        (r) => r.hospital_id === hospitalId && ["sent", "replied"].includes(r.status as string),
      )
      .map((r) => ({
        caseId: r.case_id as string,
        sentAt: r.sent_at as string,
        repliedAt: text(r.replied_at),
      })),
    treated: [
      ...treatedMoves.filter(isHere).map((m) => m.case_id as string),
      ...bills.map((c) => c.caseId),
    ],
    bills: bills.map((c) => ({
      bill: { amount: c.bill.amount, currency: c.bill.currency },
      expected: { amount: c.expected, currency: c.currency },
      received: c.payments.reduce((sum, p) => sum + p.amount, 0),
      overdue: c.state === "overdue" ? c.open : 0,
      invoicedOn: c.invoicedOn,
      paidOn: c.isSettled
        ? (c.payments
            .map((p) => p.on)
            .sort()
            .at(-1) ?? null)
        : null,
    })),
    complaints: complaints.filter(isHere).length,
    ratings: rated.filter(isHere).map((r) => r.rating as number),
    market: market[0]
      ? {
          patientsPerYear: Number(market[0].patients_per_year),
          source: text(market[0].source),
        }
      : null,
  });
}

/* ---------- the page that is printed ---------- */

const PURPOSE = "negotiation-print:v1";

function packPath({ hospitalId, from, to }: Period, now = Date.now()): string {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("The pack could not be opened.");
  return `${NEGOTIATION_PRINT_PATH}#${makeSignedKey(PURPOSE, `${hospitalId}_${from}_${to}`, {
    secret,
    lifetimeMs: 5 * 60_000,
    now,
  })}`;
}
export function readPackKey(key: string, now = Date.now()): Period | null {
  const id = readSignedKey(PURPOSE, key, process.env.SUPABASE_SERVICE_ROLE_KEY ?? "", now);
  const [hospitalId, from, to] = id?.split("_") ?? [];
  return hospitalId && from && to ? { hospitalId, from, to } : null;
}
export async function packPdf(period: Period): Promise<Buffer> {
  const { printToPdf } = await import("./pdf.server");
  return printToPdf(packPath(period), "print this page from the browser.");
}

/** The first reply: its fixed texts (admin), and how fast new leads got one (staff). */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { allRows } from "./all-rows";
import { readCallSettings } from "./calls";
import { tidyPatientName } from "./email/hospital-email";
import { WITH_PATIENT } from "./email/patient-email";
import {
  FIRST_REPLY_TEXTS,
  SUGGESTED_CONSENT,
  NEEDS_SALES_MIGRATION,
  SUGGESTED_TEXTS,
  firstReplies,
  firstReplyProblem,
  readFirstReply,
  weekAverages,
  type ConsentTexts,
  type FirstReplyLead,
  type FirstReplyTexts,
  type WeekAverage,
} from "./first-reply";
import { isMissingSchemaError } from "./hospital-profile";
import { addDays, indiaDate, indiaDayStart, weekStart } from "./india-week";
import { leadDisplayId } from "./phone-country";
import { requireAdmin } from "./require-admin";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/* ---------- settings (admin) ---------- */

export type FirstReplyPage = {
  /** False until migration 0023 is applied. */
  isReady: boolean;
  /** Null: these are suggestions that nobody approved yet. */
  approvedAt: string | null;
  isOn: boolean;
  texts: FirstReplyTexts;
  consent: ConsentTexts;
  /** False: the question for consent is a suggestion that nobody approved yet. */
  isConsentApproved: boolean;
  hasCallHours: boolean;
};

export const getFirstReplySettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<FirstReplyPage> => {
    await requireAdmin(context);
    const db = context.supabase as unknown as SupabaseClient;
    const [settings, newest] = await Promise.all([
      db.from("app_settings").select("key, value, updated_at").in("key", ["calls", "first_reply"]),
      db.from("trust_packs").select("id").limit(1),
    ]);
    const error = settings.error ?? newest.error;
    if (error && !isMissingSchemaError(error)) throw new Error("That did not work. Try again.");
    const rows = (settings.data ?? []) as Row[];
    const own = rows.find((r) => r.key === "first_reply");
    const saved = readFirstReply(own?.value);
    const { isOnByDefault } = await import("./whatsapp/auto-reply.server");
    return {
      isReady: !error,
      approvedAt: saved ? (own?.updated_at as string) : null,
      isOn: saved ? saved.isOn : isOnByDefault(),
      texts: saved?.texts ?? SUGGESTED_TEXTS,
      consent: saved?.consent ?? SUGGESTED_CONSENT,
      isConsentApproved: Boolean(saved?.consent),
      hasCallHours: readCallSettings(rows.find((r) => r.key === "calls")?.value) !== null,
    };
  });

const words = z.object({ ar: z.string().trim().max(1000), en: z.string().trim().max(1000) });

export const saveFirstReplySettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        isOn: z.boolean(),
        texts: z.object({
          welcome: words,
          report_received: words,
          call_open: words,
          call_closed: words,
        }),
        consent: words,
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<{ message: string }> => {
    const staffId = await requireAdmin(context);
    const all = { ...data.texts, consent: data.consent };
    for (const name of [...FIRST_REPLY_TEXTS, "consent"] as const) {
      for (const language of ["ar", "en"] as const) {
        const problem = firstReplyProblem(name, all[name][language]);
        if (problem) throw new Error(problem);
      }
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await (supabaseAdmin as unknown as SupabaseClient)
      .from("app_settings")
      .upsert(
        {
          key: "first_reply",
          value: data,
          updated_by: staffId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" },
      );
    // Before migration 0023 the table does not know this kind of setting (23514).
    if (error && (isMissingSchemaError(error) || error.code === "23514")) {
      throw new Error(NEEDS_SALES_MIGRATION);
    }
    if (error) throw new Error("That did not work. Try again.");
    return {
      message: data.isOn ? "Saved. New leads get these texts from now on." : "Saved, switched off.",
    };
  });

/* ---------- Command Center (staff) ---------- */

export type FirstReplyReport = {
  /** The newest leads of this week and last week. */
  leads: FirstReplyLead[];
  thisWeek: WeekAverage;
  lastWeek: WeekAverage;
};

export const getFirstReplies = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<FirstReplyReport> => {
    const db = context.supabase as unknown as SupabaseClient;
    const now = new Date();
    const since = indiaDayStart(addDays(weekStart(indiaDate(now)), -7));
    const ofNewLeads = (table: string, columns: string) =>
      db
        .from(table)
        .select(`id, ${columns}, cases!inner ( id )`)
        .eq("cases.is_demo", false)
        .is("cases.deleted_at", null)
        .gte("cases.created_at", since);
    const [cases, written, automatic] = await Promise.all([
      allRows((from, to) =>
        db
          .from("cases")
          .select("id, case_number, persons!cases_person_id_fkey ( first_name, last_name )")
          .eq("is_demo", false)
          .is("deleted_at", null)
          .gte("created_at", since)
          .order("id")
          .range(from, to),
      ),
      allRows((from, to) =>
        ofNewLeads("communications", "case_id, direction, occurred_at")
          .or(WITH_PATIENT)
          .is("deleted_at", null)
          .order("id")
          .range(from, to),
      ),
      allRows((from, to) =>
        ofNewLeads(
          "lead_messages",
          "lead_id, direction, received_at, auto:raw_payload->>auto_reply",
        )
          .order("id")
          .range(from, to),
      ),
    ]);
    const leads = firstReplies(
      cases.map((c) => {
        const person = (Array.isArray(c.persons) ? c.persons[0] : c.persons) as Row | null;
        const first = text(person?.first_name);
        const name = [first && !/^unknown$/i.test(first) ? first : null, text(person?.last_name)];
        return {
          caseId: c.id as string,
          leadId: leadDisplayId(text(c.case_number), c.id as string),
          name: tidyPatientName(name.filter(Boolean).join(" ")) ?? "Unnamed enquiry",
        };
      }),
      [
        ...written.map((m) => ({
          caseId: m.case_id as string,
          at: m.occurred_at as string,
          isFromPatient: m.direction === "incoming",
          isAutomatic: false,
        })),
        ...automatic.map((m) => ({
          caseId: m.lead_id as string,
          at: m.received_at as string,
          isFromPatient: m.direction === "inbound",
          isAutomatic: Boolean(m.auto),
        })),
      ],
    );
    return { leads: leads.slice(0, 40), ...weekAverages(leads, now) };
  });

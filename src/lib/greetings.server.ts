/**
 * Greetings on special days, on the server: prepared three days before, approved by an admin
 * as one batch, sent on the day. Who may not get one is looked up again before each message.
 * Never logs names, numbers or messages.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { readLead, LEAD_COLUMNS } from "./calls.server";
import { WITH_PATIENT } from "./email/patient-email";
import { sendPatientWhatsApp } from "./case-journey.server";
import { indiaDayRange } from "./command-center";
import { claim, release } from "./doctor-calls.server";
import { isMissingSchemaError } from "./hospital-profile";
import { addDays, indiaDate } from "./india-week";
import {
  PREPARE_DAYS,
  SEND_FROM_HOUR,
  SEND_UNTIL_HOUR,
  anniversariesBetween,
  blockText,
  countryOf,
  greetingsFor,
  readSpecialDays,
  specialDaysBetween,
  templateMeaning,
  type GreetingPerson,
  type NewGreeting,
  type SpecialDays,
  type TemplateKey,
  type TemplateStates,
} from "./retention";
import {
  approvedTemplate,
  loadBlocks,
  loadTemplateStates,
  logRetention,
  isRetentionReady,
} from "./retention.server";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}
/** The database takes and gives a limited number of rows at once. */
async function inChunks<T>(all: readonly T[], run: (some: T[]) => Promise<Row[]>): Promise<Row[]> {
  const found: Row[] = [];
  for (let i = 0; i < all.length; i += 100) found.push(...(await run(all.slice(i, i + 100))));
  return found;
}

const DAY_MS = 24 * 3_600_000;
/** A few in each run, within the Workers limits: up to 360 on one day. */
const SEND_PER_RUN = 10;

export async function loadSpecialDays(admin: SupabaseClient): Promise<SpecialDays> {
  const [row] = await rows(admin.from("app_settings").select("value").eq("key", "special_days"));
  return readSpecialDays(row?.value);
}

async function loadPeople(admin: SupabaseClient): Promise<GreetingPerson[]> {
  const found: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const page = await rows(admin.rpc("greeting_people").range(from, from + 999));
    found.push(...page);
    if (page.length < 1000) break;
  }
  const people = new Map(
    (
      await inChunks([...new Set(found.map((f) => f.person_id as string))], (ids) =>
        rows(
          admin
            .from("persons")
            .select(
              "id, first_name, nationality, country_of_residence, whatsapp_number, primary_phone",
            )
            .in("id", ids),
        ),
      )
    ).map((p) => [p.id as string, p]),
  );
  return found.map((f) => {
    const p = people.get(f.person_id as string);
    return {
      personId: f.person_id as string,
      caseId: f.case_id as string,
      firstName: text(p?.first_name),
      country: countryOf({
        nationality: text(p?.nationality),
        residence: text(p?.country_of_residence),
        phone: text(p?.whatsapp_number) ?? text(p?.primary_phone),
      }),
      isPast: f.is_past === true,
      treatedOn: text(f.treated_on),
      reasons: f.reasons as string[],
    };
  });
}

/* ---------- preparing ---------- */

/** One batch for each day. While nobody approved it, it follows the dates and the patients. */
export async function prepareGreetings(admin: SupabaseClient, now: Date): Promise<number> {
  const today = indiaDate(now);
  const until = addDays(today, PREPARE_DAYS);
  const days = await loadSpecialDays(admin);
  const [people, open] = await Promise.all([
    loadPeople(admin),
    rows(
      admin
        .from("greeting_batches")
        .select("id, key, for_date, status")
        .in("status", ["draft", "approved"]),
    ),
  ]);

  // A date that the admin changed or took out, e.g. because the moon was seen a day later.
  const known = specialDaysBetween(days, addDays(today, -400), addDays(today, 400));
  for (const batch of open) {
    if ((batch.key as string).startsWith("anniversary:")) continue;
    const planned = known.find((d) => d.key === batch.key);
    if (planned && planned.date === batch.for_date) continue;
    await rows(
      admin
        .from("greeting_batches")
        .update(planned ? { for_date: planned.date } : { status: "skipped" })
        .eq("id", batch.id)
        .in("status", ["draft", "approved"])
        .select("id"),
    );
  }
  // Nobody approved it in time.
  await rows(
    admin
      .from("greeting_batches")
      .update({ status: "skipped" })
      .eq("status", "draft")
      .lt("for_date", addDays(today, -1))
      .select("id"),
  );

  const wanted: { key: string; title: string; date: string; greetings: NewGreeting[] }[] = [
    ...specialDaysBetween(days, today, until).map((d) => ({
      key: d.key,
      title: d.title,
      date: d.date,
      greetings: greetingsFor(d, people),
    })),
    ...anniversariesBetween(people, today, until).map((a) => ({
      key: `anniversary:${a.date}`,
      title: "One year since the treatment",
      date: a.date,
      greetings: a.greetings,
    })),
  ];
  let prepared = 0;
  for (const { key, title, date, greetings } of wanted) {
    if (greetings.length) {
      await rows(
        admin
          .from("greeting_batches")
          .upsert({ key, title, for_date: date }, { onConflict: "key", ignoreDuplicates: true })
          .select("id"),
      );
    }
    const [batch] = await rows(admin.from("greeting_batches").select("id, status").eq("key", key));
    if (batch?.status !== "draft") continue;
    const id = batch.id as string;
    // Whoever may not get one any more goes out of the batch; a corrected text is written again.
    const kept = new Map(greetings.map((g) => [g.personId, g.text]));
    const there = await rows(
      admin
        .from("greetings")
        .select("id, person_id, text_ar")
        .eq("batch_id", id)
        .eq("status", "waiting"),
    );
    const gone = there
      .filter((g) => kept.get(g.person_id as string) !== g.text_ar)
      .map((g) => g.id as string);
    await inChunks(gone, (ids) =>
      rows(admin.from("greetings").delete().in("id", ids).select("id")),
    );
    const added = await inChunks(greetings, (some) =>
      rows(
        admin
          .from("greetings")
          .upsert(
            some.map((g) => ({
              batch_id: id,
              person_id: g.personId,
              case_id: g.caseId,
              template: g.template,
              params: g.params,
              text_ar: g.text,
            })),
            { onConflict: "batch_id,person_id", ignoreDuplicates: true },
          )
          .select("id"),
      ),
    );
    prepared += added.length;
  }
  return prepared;
}

/* ---------- sending ---------- */

const hourInIndia = (now: Date) =>
  (now.getTime() - Date.parse(indiaDayRange(now).start)) / 3_600_000;

/** The patient asked something in the last day and has no answer yet: that comes first. */
async function isWaitingForAnswer(admin: SupabaseClient, caseId: string, now: Date) {
  const [last] = await rows(
    admin
      .from("communications")
      .select("direction, occurred_at")
      .eq("case_id", caseId)
      .or(WITH_PATIENT)
      .is("deleted_at", null)
      .order("occurred_at", { ascending: false })
      .limit(1),
  );
  return (
    last?.direction === "incoming" &&
    now.getTime() - Date.parse(last.occurred_at as string) < DAY_MS
  );
}

/** On the day and the day after, from 11:00 to 20:00 India time, what an admin approved. */
export async function sendGreetings(
  admin: SupabaseClient,
  now: Date,
): Promise<{ sent: number; notSent: number }> {
  const result = { sent: 0, notSent: 0 };
  const today = indiaDate(now);
  const batches = await rows(
    admin
      .from("greeting_batches")
      .select("id, for_date, decided_by")
      .eq("status", "approved")
      .lte("for_date", today)
      .order("for_date"),
  );
  if (!batches.length) return result;
  const hour = hourInIndia(now);
  const isOpen = hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR;
  const states = await loadTemplateStates(admin);
  let left = SEND_PER_RUN;
  for (const batch of batches) {
    const lastDay = addDays(batch.for_date as string, 1);
    const isOver = today > lastDay || (today === lastDay && hour >= SEND_UNTIL_HOUR);
    if (isOver) {
      const missed = await rows(
        admin
          .from("greetings")
          .update({ status: "not_sent", note: "The day was over." })
          .eq("batch_id", batch.id)
          .eq("status", "waiting")
          .is("note", null)
          .select("id"),
      );
      const others = await rows(
        admin
          .from("greetings")
          .update({ status: "not_sent" })
          .eq("batch_id", batch.id)
          .eq("status", "waiting")
          .select("id"),
      );
      result.notSent += missed.length + others.length;
    } else if (isOpen) {
      const waiting = await rows(
        admin
          .from("greetings")
          .select("id, case_id, person_id, template, params, text_ar, busy_since, note")
          .eq("batch_id", batch.id)
          .eq("status", "waiting")
          // Those that had to wait come last, so that they hold nobody up.
          .order("note", { nullsFirst: true })
          .limit(left),
      );
      left -= waiting.length;
      for (const g of waiting) {
        const outcome = await sendOne(admin, g, states, batch.decided_by as string, now);
        if (outcome === "sent") result.sent += 1;
        else if (outcome === "not_sent") result.notSent += 1;
      }
    }
    const [open] = await rows(
      admin
        .from("greetings")
        .select("id")
        .eq("batch_id", batch.id)
        .eq("status", "waiting")
        .limit(1),
    );
    if (!open) {
      await rows(
        admin
          .from("greeting_batches")
          .update({ status: "done" })
          .eq("id", batch.id)
          .eq("status", "approved")
          .select("id"),
      );
    }
    if (left <= 0) break;
  }
  return result;
}

async function sendOne(
  admin: SupabaseClient,
  g: Row,
  states: TemplateStates,
  staffId: string,
  now: Date,
): Promise<"sent" | "not_sent" | "waits"> {
  const id = g.id as string;
  const caseId = g.case_id as string;
  const isCutShort = Boolean(g.busy_since);
  try {
    await claim(admin, "greetings", id, ["waiting"]);
  } catch {
    return "waits";
  }
  const finish = async (values: Row) => {
    await rows(
      admin
        .from("greetings")
        .update({ busy_since: null, ...values })
        .eq("id", id)
        .select("id"),
    );
  };
  const notSent = async (note: string) => {
    await finish({ status: "not_sent", note });
    return "not_sent" as const;
  };
  if (isCutShort) return notSent("Sending was cut short, so it may have gone out already.");
  try {
    const reasons = (await loadBlocks(admin, [g.person_id as string])).get(g.person_id as string);
    if (reasons?.length) return await notSent(`Not sent: ${blockText(reasons)}.`);
    const [found] = await rows(
      admin
        .from("cases")
        .select(LEAD_COLUMNS)
        .eq("id", caseId)
        .is("deleted_at", null)
        .not("status", "in", "(lost,cancelled)"),
    );
    if (!found) return await notSent("The lead is closed.");
    if (await isWaitingForAnswer(admin, caseId, now)) {
      await finish({ note: "Held back: the patient waits for an answer first." });
      return "waits";
    }
    const lead = readLead(found);
    await sendPatientWhatsApp(admin, {
      channel: "whatsapp",
      caseId,
      personId: lead.personId,
      person: lead.person as Row | null,
      staffId,
      text: g.text_ar as string,
      template: approvedTemplate(states, g.template as TemplateKey, g.params as string[]),
    });
  } catch (error) {
    const problem = error as { message?: string; isBusy?: boolean };
    if (problem.isBusy) {
      await release(admin, "greetings", id);
      return "waits";
    }
    if (/24 hours/.test(problem.message ?? "")) {
      // Meta may approve the template later today.
      await finish({ note: "Waits: Meta has not approved the template yet." });
      return "waits";
    }
    return notSent(problem.message?.slice(0, 300) ?? "It could not be sent.");
  }
  await finish({ status: "sent", note: null, sent_at: new Date().toISOString() });
  await logRetention(admin, caseId, { event: "greeting_sent" }, staffId);
  return "sent";
}

/** The cron step. */
export async function runGreetingsJob(admin: SupabaseClient, now = new Date()) {
  if (!(await isRetentionReady(admin))) return null;
  const prepared = await prepareGreetings(admin, now);
  return { prepared, ...(await sendGreetings(admin, now)) };
}

/* ---------- the admin's page ---------- */

export type Greeting = {
  id: string;
  leadId: string;
  name: string;
  text: { ar: string; en: string };
  status: "waiting" | "removed" | "sent" | "not_sent";
  note: string | null;
  /** The patient wrote in the last 24 hours, or Meta approved the text. */
  canGoOut: boolean;
};
export type GreetingBatch = {
  id: string;
  title: string;
  forDate: string;
  status: "draft" | "approved" | "skipped" | "done";
  greetings: Greeting[];
};

/** Open batches, and those of the last two weeks. Null before migration 0028. */
export async function loadBatches(
  admin: SupabaseClient,
  now = new Date(),
): Promise<GreetingBatch[] | null> {
  const { data, error } = await admin
    .from("greeting_batches")
    .select("id, title, for_date, status")
    .or(`status.in.(draft,approved),for_date.gte.${addDays(indiaDate(now), -14)}`)
    .order("for_date", { ascending: false });
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  const batches = (data ?? []) as Row[];
  if (!batches.length) return [];
  const states = await loadTemplateStates(admin);
  const all = await inChunks(
    batches.map((b) => b.id as string),
    (ids) =>
      rows(
        admin
          .from("greetings")
          .select(
            `id, batch_id, template, params, text_ar, status, note, cases!inner ( ${LEAD_COLUMNS} )`,
          )
          .in("batch_id", ids)
          .limit(1000),
      ),
  );
  const recent = new Set(
    (
      await inChunks([...new Set(all.map((g) => (one(g.cases) as Row).id as string))], (ids) =>
        rows(
          admin
            .from("communications")
            .select("case_id")
            .in("case_id", ids)
            .in("channel", ["whatsapp", "voice_note"])
            .eq("direction", "incoming")
            .is("deleted_at", null)
            .gte("occurred_at", new Date(now.getTime() - DAY_MS).toISOString())
            .limit(1000),
        ),
      )
    ).map((c) => c.case_id as string),
  );
  return batches.map((b) => ({
    id: b.id as string,
    title: b.title as string,
    forDate: b.for_date as string,
    status: b.status as GreetingBatch["status"],
    greetings: all
      .filter((g) => g.batch_id === b.id)
      .map((g): Greeting => {
        const lead = readLead(one(g.cases) as Row);
        const key = g.template as TemplateKey;
        return {
          id: g.id as string,
          leadId: lead.leadId,
          name: lead.name,
          text: { ar: g.text_ar as string, en: templateMeaning(key, g.params as string[]) },
          status: g.status as Greeting["status"],
          note: text(g.note),
          canGoOut: states[key] === "approved" || recent.has(lead.caseId),
        };
      })
      .sort((x, y) => x.name.localeCompare(y.name)),
  }));
}

/** Takes one patient out of a batch, or puts them back, until the message went out. */
export async function setRemoved(
  admin: SupabaseClient,
  input: { id: string; isRemoved: boolean },
): Promise<string> {
  const [found] = await rows(
    admin.from("greetings").select("greeting_batches!inner ( status )").eq("id", input.id),
  );
  if (!["draft", "approved"].includes(one(found?.greeting_batches)?.status as string)) {
    throw new Error("This batch is closed.");
  }
  const changed = await rows(
    admin
      .from("greetings")
      .update({ status: input.isRemoved ? "removed" : "waiting" })
      .eq("id", input.id)
      .eq("status", input.isRemoved ? "waiting" : "removed")
      .is("busy_since", null)
      .select("id"),
  );
  if (!changed.length) throw new Error("This message went out already, or changed just now.");
  return input.isRemoved ? "Taken out of the batch." : "Back in the batch.";
}

export async function decideBatch(
  admin: SupabaseClient,
  input: { id: string; decision: "approve" | "skip" | "undo"; seen: string[]; staffId: string },
): Promise<string> {
  const from = input.decision === "undo" ? "approved" : "draft";
  if (input.decision === "approve") {
    // Only what the admin had on the screen: somebody added meanwhile has to be seen first.
    const waiting = await rows(
      admin
        .from("greetings")
        .select("id")
        .eq("batch_id", input.id)
        .eq("status", "waiting")
        .limit(1000),
    );
    if (!waiting.length) throw new Error("There is nobody left in this batch.");
    if (waiting.some((g) => !input.seen.includes(g.id as string))) {
      throw new Error("The list changed just now. Look at it again, then approve it.");
    }
  }
  const to = { approve: "approved", skip: "skipped", undo: "draft" }[input.decision];
  const changed = await rows(
    admin
      .from("greeting_batches")
      .update({ status: to, decided_by: input.staffId, decided_at: new Date().toISOString() })
      .eq("id", input.id)
      .eq("status", from)
      .select("id"),
  );
  if (!changed.length) throw new Error("This batch was decided already.");
  if (input.decision === "skip") return "Nobody gets this message.";
  if (input.decision === "undo") return "Not approved any more. Nothing more goes out.";
  return "Approved. The messages go out on the day, from 11:00 India time.";
}

/**
 * Answers a question to the CRM. Reads only: there is no code here that changes a lead,
 * approves something or writes to a patient. The only thing sent is the answer, to the number
 * that asked. Every question and answer is kept in assistant_log. Never logs them elsewhere.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "./all-rows";
import { loadComing } from "./arrival.server";
import { HELP, needsText, readAskers, readQuestion, shortList, type Asker } from "./assistant";
import { LEAD_COLUMNS, readLead } from "./calls.server";
import { journeyStep } from "./case-journey";
import { indiaDayRange, isOpenLead } from "./command-center";
import { loadCommandCenter } from "./command-center.server";
import { appUrl } from "./daily-brief.server";
import { formatMoney } from "./finance";
import { loadOverdueMoney } from "./finance.server";
import { countryName } from "./funnel";
import { isMissingSchemaError } from "./hospital-profile";
import { addDays, indiaDate, shortDate } from "./india-week";
import { stageLabel } from "./lead-stages";
import { countryFromPhone } from "./phone-country";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export type Reader = {
  /** Reads leads: the signed-in user's own client, or the server's for WhatsApp. */
  db: SupabaseClient;
  admin: SupabaseClient;
  withMoney: boolean;
  now: Date;
};
export type Answer = { text: string; path: string };

const casePath = (leadId: string) => `/case-workspace/${encodeURIComponent(leadId)}`;

const COLUMNS =
  "id, case_number, person_id, status, workflow_stage, created_at, persons!cases_person_id_fkey ( first_name, last_name, whatsapp_number, primary_phone, email, country_of_residence )";

const loadLeads = (db: SupabaseClient, since?: string) =>
  allRows((from, to) => {
    const query = db.from("cases").select(COLUMNS).eq("is_demo", false).is("deleted_at", null);
    return (since ? query.gte("created_at", since) : query)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to);
  });

async function status({ db }: Reader, who: string): Promise<Answer> {
  const wanted = who.toLowerCase();
  const words = wanted.split(" ");
  const leads = (await loadLeads(db)).map((row) => ({ row, ...readLead(row) }));
  const byId = leads.filter((l) => l.leadId.toLowerCase() === wanted);
  const found = byId.length
    ? byId
    : leads.filter((l) => {
        const name = l.name.toLowerCase();
        return words.every((word) => name.includes(word));
      });
  if (!found.length) {
    return {
      text: `I found nobody for "${who}". Try the lead ID or another spelling.`,
      path: "/leads",
    };
  }
  const stage = (row: Row) => {
    const label = stageLabel(text(row.workflow_stage));
    return isOpenLead(row.status as string, row.workflow_stage as string) ||
      row.workflow_stage === "closed"
      ? label
      : `Closed (last stage: ${label})`;
  };
  if (found.length > 1) {
    return {
      text: [
        `${found.length} leads match "${who}". Ask again with the lead ID:`,
        ...shortList(found.map((l) => `${l.leadId} ${l.name}: ${stage(l.row)}`)),
      ].join("\n"),
      path: "/leads",
    };
  }
  const [lead] = found;
  const isOpen = isOpenLead(lead.row.status as string, lead.row.workflow_stage as string);
  return {
    text: [
      `${lead.leadId} ${lead.name}`,
      `Stage: ${stage(lead.row)}`,
      ...(isOpen ? [`Next: ${journeyStep(text(lead.row.workflow_stage)).todo}`] : []),
    ].join("\n"),
    path: casePath(lead.leadId),
  };
}

async function arrivals({ db, now }: Reader, days: "today" | "week"): Promise<Answer> {
  const today = indiaDate(now);
  const until = days === "today" ? today : addDays(today, 6);
  const coming = (await loadComing(db, now)).filter((c) => c.flightOn <= until);
  const when = days === "today" ? "today" : "in the next 7 days";
  if (!coming.length) return { text: `No arrivals ${when}.`, path: "/command-center" };
  const leads = new Map(
    (
      await allRows((from, to) =>
        db
          .from("cases")
          .select(LEAD_COLUMNS)
          .in(
            "id",
            coming.map((c) => c.caseId),
          )
          .order("id")
          .range(from, to),
      )
    ).map((row) => [row.id, readLead(row)]),
  );
  const lines = coming.flatMap((c) => {
    const lead = leads.get(c.caseId);
    if (!lead) return [];
    const missing = c.checks.filter((check) => !check.isDone).length;
    const ready = missing
      ? `${missing} ${missing === 1 ? "thing" : "things"} not ready`
      : "all ready";
    return [`${shortDate(c.flightOn)}, ${lead.leadId} ${lead.name}: ${ready}`];
  });
  return {
    text: [`Arrivals ${when}: ${lines.length}`, ...shortList(lines)].join("\n"),
    path: "/command-center",
  };
}

async function overdue(reader: Reader): Promise<Answer> {
  const { db, admin, now, withMoney } = reader;
  const [{ actions }, late, money] = await Promise.all([
    loadCommandCenter(db, admin, now),
    allRows((from, to) =>
      db
        .from("follow_ups")
        .select("id, cases!inner ( is_demo, deleted_at )")
        .in("status", ["scheduled", "rescheduled"])
        .is("deleted_at", null)
        .eq("cases.is_demo", false)
        .is("cases.deleted_at", null)
        .lt("due_at", indiaDayRange(now).start)
        .order("id")
        .range(from, to),
    ),
    withMoney ? loadOverdueMoney(admin, now) : null,
  ]);
  const hospitals = actions.filter((a) => a.reason === "hospital_overdue");
  const lines = [
    `Hospitals that have not replied: ${hospitals.length}`,
    ...shortList(hospitals.map((h) => h.text)),
    `Follow-ups that are late: ${late.length}`,
  ];
  if (money) {
    lines.push(
      `Commissions: ${money.commissions.length}`,
      ...shortList(
        money.commissions.map(
          (c) =>
            `${c.leadId}, ${c.hospital}: ${formatMoney(c.open.amount, c.open.currency)}, ${c.days} days`,
        ),
      ),
      `Invoices: ${money.invoices.length}`,
      ...shortList(
        money.invoices.map(
          (i) =>
            `${i.leadId}, ${i.number}: ${formatMoney(i.open.amount, i.open.currency)}, ${i.days} days`,
        ),
      ),
    );
  }
  return { text: lines.join("\n"), path: withMoney ? "/finance" : "/command-center" };
}

async function newLeads({ db, now }: Reader): Promise<Answer> {
  const leads = await loadLeads(db, indiaDayRange(now).start);
  if (!leads.length) return { text: "No new leads today.", path: "/leads" };
  const lines = leads.map((row) => {
    const lead = readLead(row);
    const country = countryName(
      text(lead.person?.country_of_residence) ?? countryFromPhone(lead.phone),
    );
    return `${lead.leadId} ${lead.name}, ${country === "Not known" ? "country not known" : country}`;
  });
  return {
    text: [`New leads today: ${leads.length}`, ...shortList(lines)].join("\n"),
    path: "/leads",
  };
}

export async function answerQuestion(asked: string, reader: Reader): Promise<Answer> {
  const question = readQuestion(asked);
  switch (question.kind) {
    case "needs": {
      const { actions } = await loadCommandCenter(reader.db, reader.admin, reader.now);
      return { text: needsText(actions), path: "/command-center" };
    }
    case "status":
      return status(reader, question.who);
    case "arrivals":
      return arrivals(reader, question.days);
    case "overdue":
      return overdue(reader);
    case "new_leads":
      return newLeads(reader);
    case "help":
      return { text: HELP, path: "/command-center" };
    case "unknown":
      return { text: `I did not understand that.\n${HELP}`, path: "/command-center" };
  }
}

export const withLink = (answer: Answer) => `${answer.text}\n${appUrl()}${answer.path}`;
export const NOT_NOW = "I could not read the CRM just now. Try again in a few minutes.";

/* ---------- on WhatsApp ---------- */

/** Who may ask. Nobody while the setting is empty. */
export async function loadAskers(admin: SupabaseClient): Promise<Asker[]> {
  const { data, error } = await admin.from("app_settings").select("value").eq("key", "assistant");
  if (error) {
    if (isMissingSchemaError(error)) return [];
    // Not "nobody": the owner's question would become a lead. WhatsApp delivers it again.
    throw error;
  }
  return readAskers(((data ?? []) as Row[])[0]?.value);
}

/** Answers one message. A second delivery of the same message is not answered again. */
export async function answerOnWhatsApp(
  admin: SupabaseClient,
  asker: Asker,
  message: { id: string; from: string; text: string | null },
  now = new Date(),
): Promise<"answered" | "duplicate" | "failed"> {
  const question = message.text?.trim().slice(0, 1000) || "(no text)";
  const { data: claimed, error } = await admin
    .from("assistant_log")
    .upsert(
      {
        channel: "whatsapp",
        message_id: message.id,
        asked_by: asker.name,
        with_money: asker.isAdmin,
        question,
      },
      { onConflict: "message_id", ignoreDuplicates: true },
    )
    .select("id");
  if (error) throw error;
  const id = ((claimed ?? []) as Row[])[0]?.id;
  if (!id) return "duplicate";
  let answer: string;
  let isOk = true;
  try {
    answer = message.text?.trim()
      ? withLink(
          await answerQuestion(question, { db: admin, admin, withMoney: asker.isAdmin, now }),
        )
      : `Send your question as text.\n${HELP}\n${appUrl()}/command-center`;
  } catch {
    isOk = false;
    answer = `${NOT_NOW}\n${appUrl()}/command-center`;
  }
  const { sendWhatsAppText } = await import("./whatsapp/send.server");
  const sent = await sendWhatsAppText(message.from, answer.slice(0, 4000));
  const status = isOk && sent.ok ? "answered" : "failed";
  await admin
    .from("assistant_log")
    .update({ answer: answer.slice(0, 4000), status })
    .eq("id", id);
  return status;
}

/* ---------- the log ---------- */

export type AskedQuestion = {
  id: string;
  channel: "whatsapp" | "app";
  askedBy: string;
  question: string;
  answer: string | null;
  status: "answering" | "answered" | "failed";
  at: string;
};

/** The newest first. Null before migration 0030. */
export async function loadAssistantLog(admin: SupabaseClient): Promise<AskedQuestion[] | null> {
  const { data, error } = await admin
    .from("assistant_log")
    .select("id, channel, asked_by, question, answer, status, created_at")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  return ((data ?? []) as Row[]).map((r) => ({
    id: r.id as string,
    channel: r.channel as AskedQuestion["channel"],
    askedBy: r.asked_by as string,
    question: r.question as string,
    answer: text(r.answer),
    status: r.status as AskedQuestion["status"],
    at: r.created_at as string,
  }));
}

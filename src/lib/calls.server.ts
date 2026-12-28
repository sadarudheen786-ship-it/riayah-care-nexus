/**
 * Calls with patients on the server: free times, the offer that staff approve, the
 * booking when the patient answers, and the reminders. What a patient gets without a
 * further approval is only the fixed confirmation and reminder. Never logs names,
 * numbers or messages.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CALL_ACTION,
  OFFER_DAYS,
  confirmationText,
  isFree,
  offerButtons,
  offerStillFits,
  offerText,
  pickSlots,
  placeOfPhone,
  placeOfZone,
  readButton,
  readCallSettings,
  readChoice,
  reminderText,
  slotLabel,
  type Busy,
  type CallEvent,
  type CallOutcome,
  type CallSettings,
} from "./calls";
import { sendPatientEmail, sendPatientWhatsApp } from "./case-journey.server";
import { appUrl, dailyBriefRecipients } from "./daily-brief.server";
import { DOCTOR_CALL_MINUTES } from "./doctor-calls";
import { escapeHtml, tidyPatientName } from "./email/hospital-email";
import { patientEmail } from "./email/patient-email";
import { busyTimes, removeEvent, saveEvent } from "./google-calendar.server";
import { isMissingSchemaError } from "./hospital-profile";
import { formatPhoneInternational, leadDisplayId } from "./phone-country";
import { whatsappNumber } from "./quotation-link";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const iso = (ms: number) => new Date(ms).toISOString();
const INDIA = "Asia/Kolkata";

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

export async function loadCallSettings(db: SupabaseClient): Promise<CallSettings | null> {
  const [row] = await rows(db.from("app_settings").select("value").eq("key", "calls"));
  return readCallSettings(row?.value);
}

async function logCall(
  admin: SupabaseClient,
  caseId: string,
  change: { event: CallEvent; at?: string; note?: string | null; outcome?: CallOutcome },
  staffId: string | null = null,
): Promise<void> {
  const { error } = await admin
    .from("ai_intake_audit")
    .insert({ case_id: caseId, action: CALL_ACTION, human_change: change, changed_by: staffId });
  if (error) console.error("[calls] a timeline entry could not be saved.");
}

/* ---------- the offer ---------- */

/** Times that are taken: booked calls, and times that another patient may still choose. */
async function takenTimes(admin: SupabaseClient, caseId: string, now: Date): Promise<Busy[]> {
  const [calls, offers, withDoctors] = await Promise.all([
    rows(
      admin
        .from("calls")
        .select("starts_at, ends_at")
        .eq("status", "booked")
        .gte("ends_at", now.toISOString()),
    ),
    rows(
      admin
        .from("call_offers")
        .select("slots, minutes")
        .in("status", ["draft", "sending", "sent", "booking"])
        .neq("case_id", caseId)
        .gte("created_at", iso(now.getTime() - 24 * HOUR_MS)),
    ),
    // The table comes with migration 0023; until then there are none.
    admin
      .from("doctor_calls")
      .select("starts_at")
      .eq("status", "confirmed")
      .gte("starts_at", now.toISOString()),
  ]);
  return [
    ...calls.map((c) => ({ from: c.starts_at as string, to: c.ends_at as string })),
    ...((withDoctors.data ?? []) as Row[]).map((c) => ({
      from: c.starts_at as string,
      to: iso(Date.parse(c.starts_at as string) + DOCTOR_CALL_MINUTES * MINUTE_MS),
    })),
    ...offers.flatMap((o) =>
      (o.slots as string[]).map((at) => ({
        from: at,
        to: iso(Date.parse(at) + Number(o.minutes) * MINUTE_MS),
      })),
    ),
  ];
}

type Person = Row | null | undefined;

/** Prepares three free times for staff to approve. It takes the place of an earlier offer. */
export async function draftOffer(
  admin: SupabaseClient,
  input: { caseId: string; person: Person; staffId: string | null; now?: Date },
): Promise<string> {
  const now = input.now ?? new Date();
  const settings = await loadCallSettings(admin);
  if (!settings) throw new Error("Set your call hours first: Settings, Calls and Google Calendar.");
  const [upcoming] = await rows(
    admin
      .from("calls")
      .select("starts_at")
      .eq("case_id", input.caseId)
      .eq("status", "booked")
      .gte("ends_at", now.toISOString())
      .limit(1),
  );
  if (upcoming) throw new Error("This patient already has a call. Cancel it first.");

  let note: string | null = null;
  const busy = await takenTimes(admin, input.caseId, now);
  try {
    const own = await busyTimes(
      admin,
      now.toISOString(),
      iso(now.getTime() + (OFFER_DAYS + 2) * 24 * HOUR_MS),
    );
    if (own) busy.push(...own);
    else note = "Google Calendar is not connected, so check these times in your own calendar.";
  } catch {
    note = "Google Calendar did not answer, so check these times in your own calendar.";
  }
  const place = placeOfPhone(
    text(input.person?.whatsapp_number) ?? text(input.person?.primary_phone),
  );
  const slots = pickSlots({ settings, busy, zone: place.zone, now });
  if (!slots.length) throw new Error("There is no free time in the next seven days.");

  const { error: closing } = await admin
    .from("call_offers")
    .update({ status: "closed", updated_at: now.toISOString() })
    .eq("case_id", input.caseId)
    .in("status", ["draft", "sent", "problem"]);
  if (closing) throw closing;
  const words = offerText(slots, place, settings.minutes);
  const { error } = await admin.from("call_offers").insert({
    case_id: input.caseId,
    slots,
    minutes: settings.minutes,
    time_zone: place.zone,
    text_ar: words.ar,
    text_en: words.en,
    note,
    created_by: input.staffId,
  });
  if ((error as { code?: string } | null)?.code === "23505") {
    throw new Error("An offer for this patient is on its way. Wait a moment.");
  }
  if (error) throw error;
  return "Three times are ready. Check the message, then approve it.";
}

/**
 * A patient asked for a call: times are prepared, and staff approve them as always.
 * Nothing is sent here. An offer that is open already stays as it is.
 */
export async function prepareWishedCall(admin: SupabaseClient, caseId: string): Promise<void> {
  const { data, error } = await admin
    .from("call_offers")
    .select("id")
    .eq("case_id", caseId)
    .in("status", ["draft", "sending", "sent", "booking"])
    .limit(1);
  if (error) {
    if (isMissingSchemaError(error)) return;
    throw error;
  }
  await logCall(admin, caseId, { event: "asked" });
  if (data?.length) return;
  const { person } = await loadLead(admin, caseId);
  await draftOffer(admin, { caseId, person, staffId: null });
}

type Staff = { personId: string; person: Person; staffId: string };

/** Sends the offer that a staff member approved. */
export async function sendOffer(
  admin: SupabaseClient,
  input: { offerId: string; caseId: string; text: string; staff: Staff; now?: Date },
): Promise<string> {
  const now = input.now ?? new Date();
  const [offer] = await rows(
    admin
      .from("call_offers")
      .select("slots, minutes, time_zone, text_ar")
      .eq("id", input.offerId)
      .eq("case_id", input.caseId)
      .eq("status", "draft"),
  );
  if (!offer) throw new Error("This offer was sent or closed already.");
  const slots = offer.slots as string[];
  const place = placeOfZone(offer.time_zone as string);
  if (!offerStillFits(input.text, slots, place)) {
    throw new Error("Keep the lines with the times as they are, or press “Other times”.");
  }
  const calls = await rows(admin.from("calls").select("starts_at, ends_at").eq("status", "booked"));
  const taken = calls.map((c) => ({ from: c.starts_at as string, to: c.ends_at as string }));
  if (
    slots.some(
      (at) =>
        Date.parse(at) < now.getTime() + 30 * MINUTE_MS ||
        !isFree(at, Number(offer.minutes), taken),
    )
  ) {
    throw new Error("One of these times is over or taken by now. Press “Other times”.");
  }
  const change = async (from: string, to: Row) =>
    rows(
      admin
        .from("call_offers")
        .update({ updated_at: new Date().toISOString(), ...to })
        .eq("id", input.offerId)
        .eq("status", from)
        .select("id"),
    );
  if (!(await change("draft", { status: "sending" })).length) {
    throw new Error("This offer was sent or closed already.");
  }
  let message: string;
  try {
    message = await sendPatientWhatsApp(admin, {
      caseId: input.caseId,
      ...input.staff,
      text: input.text,
      buttons: offerButtons(input.offerId, slots, place),
    });
  } catch (error) {
    await change("sending", { status: "draft" });
    throw error;
  }
  await change("sending", {
    status: "sent",
    text_ar: input.text,
    sent_at: now.toISOString(),
    sent_by: input.staff.staffId,
    note: null,
  });
  await logCall(
    admin,
    input.caseId,
    { event: "offered", note: slots.map((at) => slotLabel(at, INDIA).en).join("; ") },
    input.staff.staffId,
  );
  return message;
}

/* ---------- the patient answers ---------- */

export type CallLead = {
  caseId: string;
  leadId: string;
  personId: string;
  person: Person;
  name: string;
  phone: string | null;
};

export const LEAD_COLUMNS =
  "id, case_number, person_id, persons!cases_person_id_fkey ( first_name, last_name, whatsapp_number, primary_phone, email )";

export function readLead(row: Row): CallLead {
  const person = one(row.persons);
  const phone = whatsappNumber(text(person?.whatsapp_number), text(person?.primary_phone));
  return {
    caseId: row.id as string,
    leadId: leadDisplayId(text(row.case_number), row.id as string),
    personId: row.person_id as string,
    person,
    name:
      tidyPatientName(
        [text(person?.first_name), text(person?.last_name)].filter(Boolean).join(" "),
      ) ?? "Patient without a name",
    phone,
  };
}

export async function loadLead(admin: SupabaseClient, caseId: string): Promise<CallLead> {
  const [row] = await rows(admin.from("cases").select(LEAD_COLUMNS).eq("id", caseId));
  if (!row) throw new Error("Lead not found.");
  return readLead(row);
}

const caseLink = (leadId: string) => `${appUrl()}/case-workspace/${encodeURIComponent(leadId)}`;

async function saveCalendar(admin: SupabaseClient, callId: string, call: Row, lead: CallLead) {
  const isSaved = await saveEvent(admin, {
    callId,
    title: `Call ${lead.leadId}: ${lead.name}`,
    description: [
      `Lead ID: ${lead.leadId}`,
      `Name: ${lead.name}`,
      `Phone: ${formatPhoneInternational(lead.phone) ?? "not known"}`,
      `Patient's time: ${slotLabel(call.starts_at as string, call.time_zone as string).en}, ${placeOfZone(call.time_zone as string).en}`,
      `Case: ${caseLink(lead.leadId)}`,
    ].join("\n"),
    startsAt: call.starts_at as string,
    endsAt: call.ends_at as string,
  });
  if (isSaved) {
    // Only while it is still wanted: a call cancelled in the meantime stays "removing".
    await admin
      .from("calls")
      .update({ calendar: "saved" })
      .eq("id", callId)
      .eq("calendar", "waiting");
  }
  return isSaved;
}

/**
 * Books the call when a patient's message chooses one of the offered times. "none": the
 * message is something else, and is handled as every other message.
 */
export async function bookFromReply(
  admin: SupabaseClient,
  message: { caseId: string; text: string | null; buttonId: string | null; receivedAt: string },
  now = new Date(),
): Promise<"none" | "booked" | "problem"> {
  const button = readButton(message.buttonId);
  if (!button && readChoice(message.text, 3) === null) return "none";
  const { data, error } = await admin
    .from("call_offers")
    .select("id, slots, minutes, time_zone, sent_at")
    .eq("case_id", message.caseId)
    .eq("status", "sent")
    .limit(1);
  if (error) {
    if (isMissingSchemaError(error)) return "none";
    throw error;
  }
  const offer = ((data ?? []) as Row[])[0];
  // An old button, or a number that was written before the offer went out.
  if (!offer || (button && button.offerId !== offer.id)) return "none";
  if (Date.parse(message.receivedAt) < Date.parse(offer.sent_at as string) - 1000) return "none";
  const slots = offer.slots as string[];
  const choice = button ? button.choice : readChoice(message.text, slots.length);
  const at = choice ? slots[choice - 1] : undefined;
  if (!at) return "none";

  const offerId = offer.id as string;
  const change = (from: string, to: Row) =>
    rows(
      admin
        .from("call_offers")
        .update({ updated_at: new Date().toISOString(), ...to })
        .eq("id", offerId)
        .eq("status", from)
        .select("id"),
    );
  if (!(await change("sent", { status: "booking" })).length) return "none";
  const problem = async (note: string) => {
    await change("booking", { status: "problem", note });
    await logCall(admin, message.caseId, { event: "problem", at, note });
    return "problem" as const;
  };
  const chose = `The patient chose ${slotLabel(at, INDIA).en} (India time)`;
  try {
    if (Date.parse(at) < now.getTime() + 5 * MINUTE_MS) {
      return await problem(`${chose}, but that time is over. Offer other times.`);
    }
    const minutes = Number(offer.minutes);
    const endsAt = iso(Date.parse(at) + minutes * MINUTE_MS);
    // When Google does not answer, the call is booked and the event follows later.
    const own = await busyTimes(admin, at, endsAt).catch(() => null);
    if (own && !isFree(at, minutes, own)) {
      return await problem(
        `${chose}, but your Google Calendar is not free then. Offer other times.`,
      );
    }
    const call = {
      offer_id: offerId,
      case_id: message.caseId,
      starts_at: at,
      ends_at: endsAt,
      time_zone: offer.time_zone,
    };
    const { data: saved, error: failed } = await admin.from("calls").insert(call).select("id");
    if ((failed as { code?: string } | null)?.code === "23P01") {
      return await problem(`${chose}, but another call is booked then. Offer other times.`);
    }
    if (failed) throw failed;
    await change("booking", { status: "booked" });
    const callId = ((saved ?? []) as Row[])[0].id as string;
    const lead = await loadLead(admin, message.caseId);
    let note: string | null = null;
    try {
      await sendPatientWhatsApp(admin, {
        caseId: lead.caseId,
        personId: lead.personId,
        person: lead.person,
        staffId: null,
        text: confirmationText(at, placeOfZone(offer.time_zone as string)).ar,
      });
    } catch {
      note = "The confirmation could not be sent: please write to the patient.";
    }
    await logCall(admin, message.caseId, { event: "booked", at, note });
    const isInCalendar = await saveCalendar(admin, callId, call, lead).catch(() => false);
    if (!isInCalendar) await emailOwner(lead, call, "booked").catch(() => null);
    return "booked";
  } catch {
    console.error("[calls] a booking failed.");
    // The job looks at offers that were left like this, and knows whether a call is there.
    return "problem";
  }
}

/* ---------- reminders, and what was left undone ---------- */

const NOT_REMINDED =
  "The patient was not reminded: WhatsApp allows no message from RiayahOS more than 24 hours after the patient's last one. Remind them from your phone.";

export async function emailOwner(
  lead: CallLead,
  call: Row,
  kind: "booked" | "soon",
  extra: string | null = null,
  /** Of a video call with a doctor. */
  video: { lines: string[]; remind: string } | null = null,
): Promise<void> {
  const { emailSendingConfigured, sendEmail } = await import("./email/resend.server");
  const to = dailyBriefRecipients();
  if (!emailSendingConfigured() || !to.length) return;
  const at = call.starts_at as string;
  const place = placeOfZone(call.time_zone as string);
  const lines = [
    `${slotLabel(at, INDIA).en}, India time (patient: ${slotLabel(at, place.zone).en}, ${place.en})`,
    `${lead.leadId}, ${lead.name}`,
    `Phone: ${formatPhoneInternational(lead.phone) ?? "not known"}`,
    ...(video?.lines ?? []),
    ...(extra ? [extra] : []),
  ];
  const link = caseLink(lead.leadId);
  const remind = video?.remind ?? reminderText(at, place).ar;
  const whatsapp =
    extra && lead.phone ? `https://wa.me/${lead.phone}?text=${encodeURIComponent(remind)}` : null;
  const button = (href: string, label: string) =>
    `<p><a href="${escapeHtml(href)}" style="display:inline-block;background:#0e5f56;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;">${label}</a></p>`;
  const result = await sendEmail({
    to,
    subject:
      kind === "booked"
        ? `Call booked: ${lead.leadId}, ${slotLabel(at, INDIA).en}`
        : `${video ? "Doctor video call" : "Call"} soon: ${lead.leadId}, ${slotLabel(at, INDIA).en}`,
    text: [
      ...lines,
      "",
      `Open the case: ${link}`,
      ...(whatsapp ? [`Remind on WhatsApp: ${whatsapp}`] : []),
    ].join("\n"),
    html: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"></head><body style="font-family:Arial,sans-serif;font-size:16px;line-height:1.6;color:#14332e;">${lines
      .map((l) => `<p dir="auto" style="margin:0 0 8px;">${escapeHtml(l)}</p>`)
      .join(
        "",
      )}${button(link, "Open the case")}${whatsapp ? button(whatsapp, "Remind on WhatsApp") : ""}</body></html>`,
  });
  if (!result.ok) throw new Error(result.message);
}

/** The job runs every 15 minutes, so a reminder goes out 50 to 65 minutes before. */
export const REMIND_MS = 65 * MINUTE_MS;
const STUCK_MS = 5 * MINUTE_MS;

/** The reminders of one call, each at most once: first the patient, then the owner. */
export async function remindOfCall(
  admin: SupabaseClient,
  input: {
    table: "calls" | "doctor_calls";
    /** The status of a call that is still going to happen. */
    status: string;
    call: Row;
    text: string;
    now: Date;
    log: (event: "reminded" | "not_reminded", note: string | null) => Promise<void>;
    video?: { lines: string[]; remind: string };
    /** Why the patient is not reminded for now; only the owner is told. */
    hold?: string | null;
  },
): Promise<void> {
  const { table, call, now } = input;
  const callId = call.id as string;
  const lead = readLead(one(call.cases) as Row);
  let how = text(call.patient_reminder);
  if (!how && !input.hold) {
    // Claimed first, so that a patient is never reminded twice.
    const claimed = await rows(
      admin
        .from(table)
        .update({ patient_reminder: "sent" })
        .eq("id", callId)
        .eq("status", input.status)
        .is("patient_reminder", null)
        .select("id"),
    );
    if (!claimed.length) return;
    const params = {
      caseId: lead.caseId,
      personId: lead.personId,
      person: lead.person,
      staffId: null,
      text: input.text,
    };
    how = "sent";
    try {
      await sendPatientWhatsApp(admin, params);
    } catch {
      how = "not_possible";
      if (patientEmail(lead.person?.email)) {
        how = await sendPatientEmail(admin, params).then(
          () => "email",
          () => "not_possible",
        );
      }
      await admin.from(table).update({ patient_reminder: how }).eq("id", callId);
    }
    await input.log(
      how === "not_possible" ? "not_reminded" : "reminded",
      how === "email" ? "By email" : null,
    );
  }
  if (call.owner_reminded_at) return;
  const owner = await rows(
    admin
      .from(table)
      .update({ owner_reminded_at: now.toISOString() })
      .eq("id", callId)
      .is("owner_reminded_at", null)
      .select("id"),
  );
  if (!owner.length) return;
  await emailOwner(
    lead,
    call,
    "soon",
    input.hold ?? (how === "not_possible" ? NOT_REMINDED : null),
    input.video ?? null,
  ).catch(async () => {
    // Tried again at the next run, while the call is still ahead.
    await admin.from(table).update({ owner_reminded_at: null }).eq("id", callId);
  });
}

export async function runCallsJob(
  admin: SupabaseClient,
  now = new Date(),
): Promise<{ reminded: number } | null> {
  const nowIso = now.toISOString();
  const { data, error } = await admin
    .from("calls")
    .select(
      `id, case_id, starts_at, ends_at, time_zone, calendar, patient_reminder, owner_reminded_at, cases!calls_case_id_fkey ( ${LEAD_COLUMNS} )`,
    )
    .eq("status", "booked")
    .gte("starts_at", nowIso)
    .order("starts_at")
    .limit(100);
  if (error) {
    // The tables come with migration 0022.
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  const calls = (data ?? []) as Row[];
  const soon = calls.filter((c) => Date.parse(c.starts_at as string) <= now.getTime() + REMIND_MS);
  let reminded = 0;
  for (const call of soon) {
    if (call.patient_reminder && call.owner_reminded_at) continue;
    try {
      const at = call.starts_at as string;
      await remindOfCall(admin, {
        table: "calls",
        status: "booked",
        call,
        text: reminderText(at, placeOfZone(call.time_zone as string)).ar,
        now,
        log: (event, note) => logCall(admin, call.case_id as string, { event, at, note }),
      });
      reminded += 1;
    } catch {
      console.error("[calls] a reminder failed.");
    }
  }

  // Events that Google did not get, or that have to go.
  try {
    for (const call of calls.filter((c) => c.calendar === "waiting").slice(0, 3)) {
      if (!(await saveCalendar(admin, call.id as string, call, readLead(one(call.cases) as Row)))) {
        break;
      }
    }
    const old = await rows(admin.from("calls").select("id").eq("calendar", "removing").limit(3));
    for (const call of old) await dropEvent(admin, call.id as string);
  } catch {
    console.error("[calls] Google Calendar did not answer; it is tried again.");
  }

  // Offers that were cut short, and those whose times are all over.
  const open = await rows(
    admin
      .from("call_offers")
      .select("id, case_id, status, slots, updated_at")
      .in("status", ["sending", "booking", "sent"])
      .limit(200),
  );
  for (const offer of open) {
    const age = now.getTime() - Date.parse(offer.updated_at as string);
    const isOver = (offer.slots as string[]).every((at) => Date.parse(at) < now.getTime());
    let change: Row | null = null;
    if (offer.status === "sent" && isOver) change = { status: "closed", note: "No answer." };
    if (offer.status === "sending" && age > STUCK_MS) {
      change = {
        status: "problem",
        note: "It is not sure that this offer was sent. Look in the conversation.",
      };
    }
    if (offer.status === "booking" && age > STUCK_MS) {
      const booked = await rows(
        admin
          .from("calls")
          .select("id")
          .eq("offer_id", offer.id as string),
      );
      change = booked.length
        ? { status: "booked" }
        : { status: "problem", note: "The patient chose a time, but it could not be booked." };
    }
    if (!change) continue;
    await admin
      .from("call_offers")
      .update({ ...change, updated_at: nowIso })
      .eq("id", offer.id as string)
      .eq("status", offer.status as string);
  }
  return { reminded };
}

async function dropEvent(admin: SupabaseClient, callId: string): Promise<void> {
  const isRemoved = await removeEvent(admin, callId);
  await admin
    .from("calls")
    .update({ calendar: isRemoved ? "removed" : "off" })
    .eq("id", callId)
    .eq("calendar", "removing");
}

/* ---------- after the call ---------- */

export async function saveOutcome(
  admin: SupabaseClient,
  input: { callId: string; caseId: string; outcome: CallOutcome; staffId: string; now?: Date },
): Promise<string> {
  const now = (input.now ?? new Date()).toISOString();
  const saved = await rows(
    admin
      .from("calls")
      .update({
        status: "done",
        outcome: input.outcome,
        outcome_by: input.staffId,
        outcome_at: now,
      })
      .eq("id", input.callId)
      .eq("case_id", input.caseId)
      .in("status", ["booked", "done"])
      .lte("starts_at", now)
      .select("starts_at"),
  );
  if (!saved.length) throw new Error("The call has not started yet.");
  await logCall(
    admin,
    input.caseId,
    { event: "outcome", outcome: input.outcome, at: saved[0].starts_at as string },
    input.staffId,
  );
  return "Written down in the Timeline.";
}

export async function cancelCall(
  admin: SupabaseClient,
  input: { callId: string; caseId: string; staffId: string },
): Promise<string> {
  const saved = await rows(
    admin
      .from("calls")
      .update({ status: "cancelled", calendar: "removing" })
      .eq("id", input.callId)
      .eq("case_id", input.caseId)
      .eq("status", "booked")
      .select("starts_at"),
  );
  if (!saved.length) throw new Error("This call is not booked any more.");
  await logCall(
    admin,
    input.caseId,
    { event: "cancelled", at: saved[0].starts_at as string },
    input.staffId,
  );
  await dropEvent(admin, input.callId).catch(() => null);
  return "Call cancelled. Please tell the patient: nothing was sent.";
}

/* ---------- for the pages ---------- */

export type CallOffer = {
  id: string;
  status: "draft" | "sending" | "sent" | "booking" | "problem";
  slots: { patient: string; india: string }[];
  place: string;
  textAr: string;
  textEn: string;
  note: string | null;
  sentAt: string | null;
};
export type BookedCall = {
  id: string;
  startsAt: string;
  india: string;
  patient: string;
  hasStarted: boolean;
  reminder: "sent" | "email" | "not_possible" | null;
  isInCalendar: boolean;
  outcome: CallOutcome | null;
};
export type CallListItem = {
  caseId: string;
  leadId: string;
  name: string;
  offer: CallOffer | null;
  call: BookedCall | null;
};

function readOffer(row: Row): CallOffer {
  const place = placeOfZone(row.time_zone as string);
  return {
    id: row.id as string,
    status: row.status as CallOffer["status"],
    slots: (row.slots as string[]).map((at) => ({
      patient: slotLabel(at, place.zone).en,
      india: slotLabel(at, INDIA).en,
    })),
    place: place.en,
    textAr: row.text_ar as string,
    textEn: row.text_en as string,
    note: text(row.note),
    sentAt: text(row.sent_at),
  };
}

function readCall(row: Row, now: Date): BookedCall {
  const at = row.starts_at as string;
  const place = placeOfZone(row.time_zone as string);
  return {
    id: row.id as string,
    startsAt: at,
    india: slotLabel(at, INDIA).en,
    patient: `${slotLabel(at, place.zone).en}, ${place.en}`,
    hasStarted: Date.parse(at) <= now.getTime(),
    reminder: text(row.patient_reminder) as BookedCall["reminder"],
    isInCalendar: row.calendar === "saved",
    outcome: text(row.outcome) as CallOutcome | null,
  };
}

const OPEN_OFFERS = ["draft", "sending", "sent", "booking", "problem"];

/** Everything about calls that is open: of one lead, or of all of them. Null before 0022. */
export async function loadCalls(
  db: SupabaseClient,
  caseId: string | null,
  now = new Date(),
): Promise<CallListItem[] | null> {
  let offers = db
    .from("call_offers")
    .select(`*, cases!call_offers_case_id_fkey ( ${LEAD_COLUMNS} )`)
    .in("status", caseId ? OPEN_OFFERS : ["draft", "problem"])
    .order("created_at", { ascending: false })
    .limit(100);
  let calls = db
    .from("calls")
    .select(`*, cases!calls_case_id_fkey ( ${LEAD_COLUMNS} )`)
    // Of one lead, the last call stays to be seen with its result.
    .in("status", caseId ? ["booked", "done"] : ["booked"])
    .order("starts_at", { ascending: !caseId })
    .limit(caseId ? 1 : 100);
  if (caseId) {
    offers = offers.eq("case_id", caseId);
    calls = calls.eq("case_id", caseId);
  }
  const [offerRows, callRows] = await Promise.all([offers, calls]);
  const error = offerRows.error ?? callRows.error;
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  const items = new Map<string, CallListItem>();
  const itemFor = (row: Row): CallListItem | null => {
    const found = one(row.cases);
    if (!found) return null;
    const lead = readLead(found);
    const item = items.get(lead.caseId) ?? {
      caseId: lead.caseId,
      leadId: lead.leadId,
      name: lead.name,
      offer: null,
      call: null,
    };
    items.set(lead.caseId, item);
    return item;
  };
  for (const row of (callRows.data ?? []) as Row[]) {
    const item = itemFor(row);
    if (item) item.call ??= readCall(row, now);
  }
  for (const row of (offerRows.data ?? []) as Row[]) {
    const item = itemFor(row);
    if (item) item.offer ??= readOffer(row);
  }
  return [...items.values()];
}

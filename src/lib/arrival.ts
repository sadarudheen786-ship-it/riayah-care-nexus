/**
 * The arrival day: what must be ready the day before the flight, the fixed email to the
 * hospital and the fixed message to the patient. Pure code, no AI.
 */

import { indiaDayRange } from "./command-center";
import { addDays, indiaDate, shortDate } from "./india-week";

export const NEEDS_CARE_MIGRATION =
  "This starts once migration 0027 (0027_patient_care.sql) is applied in Supabase.";

export type ArrivalPlan = {
  driverName: string | null;
  driverPhone: string | null;
  car: string | null;
  meetingPoint: string | null;
  flightNumber: string | null;
  visitOn: string | null;
  hospitalId: string | null;
  isSimReady: boolean;
  /** What the hospital was told, as arrivalKey() writes it. */
  informedKey: string | null;
};
export const EMPTY_PLAN: ArrivalPlan = {
  driverName: null,
  driverPhone: null,
  car: null,
  meetingPoint: null,
  flightNumber: null,
  visitOn: null,
  hospitalId: null,
  isSimReady: false,
  informedKey: null,
};

/** "2026-12-28|EK 530|2026-12-29": when it changes, the hospital gets an update. */
export const arrivalKey = (flightOn: string, plan: ArrivalPlan) =>
  [flightOn, plan.flightNumber ?? "", plan.visitOn ?? ""].join("|");

/** The day before the flight and the day itself. */
export function isArrivalDue(flightOn: string, now: Date): boolean {
  const today = indiaDate(now);
  return flightOn === today || flightOn === addDays(today, 1);
}

const hourInIndia = (now: Date) =>
  Math.floor((now.getTime() - Date.parse(indiaDayRange(now).start)) / 3_600_000);

/**
 * Whether the hospital gets its email in this run: from 08:00 India time on the day before,
 * as soon as the flight number and the visit day are known, and from 16:00 without them.
 */
export function isInformDue(flightOn: string, plan: ArrivalPlan, now: Date): boolean {
  if (!isArrivalDue(flightOn, now) || plan.informedKey === arrivalKey(flightOn, plan)) return false;
  const hour = hourInIndia(now);
  if (hour < 8 || hour >= 21) return false;
  const isComplete = Boolean(plan.flightNumber && plan.visitOn);
  return isComplete || (plan.informedKey === null && (hour >= 16 || flightOn === indiaDate(now)));
}

export type ArrivalCheck = { item: string; label: string; isDone: boolean; missing: string };

/** The four checks of the day before the flight. */
export function arrivalChecks(plan: ArrivalPlan, isStayBooked: boolean): ArrivalCheck[] {
  const driver = [
    plan.driverName ? null : "name",
    plan.driverPhone ? null : "phone",
    plan.car ? null : "car",
  ].filter(Boolean);
  return [
    {
      item: "driver",
      label: "Driver assigned",
      isDone: !driver.length,
      missing: driver.length === 3 ? "driver" : `driver's ${driver.join(" and ")}`,
    },
    { item: "stay", label: "Stay booked", isDone: isStayBooked, missing: "stay" },
    {
      item: "hospital",
      label: "Hospital informed",
      isDone: plan.informedKey !== null,
      missing: "hospital not informed",
    },
    { item: "sim", label: "Indian SIM ready", isDone: plan.isSimReady, missing: "SIM card" },
  ];
}

/** "Arrives tomorrow (28 Dec). Missing: driver, stay". Null when all is ready. */
export function arrivalActionText(
  flightOn: string,
  checks: readonly ArrivalCheck[],
  now: Date,
): string | null {
  const missing = checks.filter((c) => !c.isDone).map((c) => c.missing);
  if (!missing.length) return null;
  const day = flightOn === indiaDate(now) ? "today" : "tomorrow";
  return `Arrives ${day} (${shortDate(flightOn)}). Missing: ${missing.join(", ")}`;
}

const longDate = (date: string, language: "ar" | "en") =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(language === "ar" ? "ar-EG" : "en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(language === "en" ? { year: "numeric" as const } : {}),
    timeZone: "UTC",
  });

export function hospitalArrivalText(input: {
  hospitalName: string;
  leadId: string;
  patientName: string | null;
  flightOn: string;
  plan: ArrivalPlan;
  senderName: string;
}): string {
  const { plan } = input;
  const who = input.patientName ? `${input.patientName} (${input.leadId})` : input.leadId;
  const isUpdate = plan.informedKey !== null;
  return [
    `Dear ${input.hospitalName} International Patient Desk,`,
    `${isUpdate ? "Please note a change. Our" : "Our"} patient ${who} arrives in India on ${longDate(input.flightOn, "en")}.`,
    [
      `Flight: ${plan.flightNumber ?? "we will confirm it"}`,
      `Expected first visit at your hospital: ${plan.visitOn ? longDate(plan.visitOn, "en") : "we will confirm it"}`,
    ].join("\n"),
    "Please expect the patient, and reply to this email if the day does not suit you.",
    `Thank you,\n${input.senderName}\nRiayahcare`,
  ].join("\n\n");
}

/** Null until the driver and the meeting point are known. */
export function patientArrivalText(
  flightOn: string,
  plan: ArrivalPlan,
): { ar: string; en: string } | null {
  const { driverName, driverPhone, car, meetingPoint } = plan;
  if (!driverName || !driverPhone || !car || !meetingPoint) return null;
  return {
    ar: [
      `حياكم الله. السائق بيكون بانتظاركم في المطار يوم ${longDate(flightOn, "ar")} إن شاء الله.`,
      [
        `السائق: ${driverName}`,
        `رقم الجوال: \u2066${driverPhone}\u2069`,
        `السيارة: ${car}`,
        `مكان اللقاء: ${meetingPoint}`,
      ].join("\n"),
      "إذا ما لقيتوا السائق، اتصلوا عليه أو اكتبوا لنا هنا. توصلون بالسلامة.",
    ].join("\n\n"),
    en: [
      `Welcome. The driver will wait for you at the airport on ${longDate(flightOn, "en")}.`,
      [
        `Driver: ${driverName}`,
        `Phone: ${driverPhone}`,
        `Car: ${car}`,
        `Meeting point: ${meetingPoint}`,
      ].join("\n"),
      "If you do not find the driver, call the driver or write to us here. Have a safe trip.",
    ].join("\n\n"),
  };
}

/* ---------- the timeline ---------- */

export const ARRIVAL_ACTION = "arrival_event";

export function arrivalEventText(change: Record<string, unknown>): {
  title: string;
  detail: string | null;
  byAi: boolean;
} {
  const hospital = typeof change.hospital === "string" ? change.hospital : "The hospital";
  const titles: Record<string, string> = {
    saved: "Arrival plan saved",
    informed: `${hospital} informed about the arrival`,
    informed_by_hand: "Hospital informed about the arrival by staff",
    sent: "Driver details sent to the patient",
    skipped: "Message with the driver details skipped",
  };
  return {
    title: titles[String(change.event)] ?? "Arrival plan changed",
    detail: typeof change.detail === "string" ? change.detail : null,
    byAi: false,
  };
}

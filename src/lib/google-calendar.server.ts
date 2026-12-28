/**
 * The owner's Google Calendar: free times are read from it, and booked calls are written
 * to it. The key from Google is encrypted before it is stored, in a table that no
 * signed-in user can read. Never logs a key, a name or a number.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appUrl } from "./daily-brief.server";
import type { Busy } from "./calls";

type Row = Record<string, unknown>;
const SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.freebusy",
];
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3";
const TIMEOUT_MS = 15_000;

function client(): { id: string; secret: string } | null {
  const id = process.env["GOOGLE_CLIENT_ID"]?.trim();
  const secret = process.env["GOOGLE_CLIENT_SECRET"]?.trim();
  return id && secret ? { id, secret } : null;
}
export const googleConfigured = () => client() !== null;
/** Where Google sends the admin back to. It has to be entered in the Google Cloud console. */
export const redirectUri = () => `${appUrl()}/settings/calls`;

/* ---------- connecting ---------- */

const STATE_MS = 10 * 60_000;
const sign = (payload: string, secret: string) =>
  createHmac("sha256", secret).update(`google-calendar-state:v1:${payload}`).digest("hex");

/** Only the admin who pressed "Connect" can finish, and only within ten minutes. */
export function makeState(userId: string, secret: string, now = Date.now()): string {
  const payload = `${userId}.${now + STATE_MS}.${randomBytes(8).toString("hex")}`;
  return `${payload}.${sign(payload, secret)}`;
}
export function isState(state: string, userId: string, secret: string, now = Date.now()): boolean {
  const at = state.lastIndexOf(".");
  const payload = state.slice(0, at);
  const given = Buffer.from(state.slice(at + 1));
  const expected = Buffer.from(sign(payload, secret));
  if (at < 0 || given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  const [owner, expiry] = payload.split(".");
  return owner === userId && Number(expiry) >= now;
}

export function connectUrl(userId: string): string {
  const app = client();
  if (!app) throw new Error("Google is not set up yet: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: app.id,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPES.join(" "),
    // Without these two Google gives a key that ends after an hour.
    access_type: "offline",
    prompt: "consent",
    state: makeState(userId, app.secret),
  }).toString();
  return url.toString();
}

const keyOf = (secret: string) =>
  createHash("sha256").update(`google-calendar:v1:${secret}`).digest();

export function encrypt(text: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyOf(secret), iv);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
}
export function decrypt(stored: string, secret: string): string {
  const [iv, tag, body] = stored.split(".").map((p) => Buffer.from(p, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", keyOf(secret), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}

async function askForToken(fields: Record<string, string>): Promise<Response> {
  const app = client();
  if (!app) throw new Error("Google is not set up.");
  return fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...fields, client_id: app.id, client_secret: app.secret }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** The address in Google's answer. It comes straight from Google, so it needs no check. */
function emailIn(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  try {
    const claims = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));
    return typeof claims.email === "string" ? claims.email : null;
  } catch {
    return null;
  }
}

export async function finishConnecting(
  admin: SupabaseClient,
  input: { code: string; state: string; userId: string; staffId: string | null },
): Promise<string | null> {
  const app = client();
  if (!app || !isState(input.state, input.userId, app.secret)) {
    throw new Error("This Google sign-in is too old. Press Connect again.");
  }
  const response = await askForToken({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: redirectUri(),
  });
  const body = (await response.json().catch(() => null)) as Row | null;
  if (!response.ok || typeof body?.refresh_token !== "string") {
    throw new Error("Google did not connect. Press Connect again.");
  }
  // Google lets people untick a permission.
  const granted = String(body.scope ?? "").split(" ");
  if (SCOPES.some((s) => s.startsWith("https:") && !granted.includes(s))) {
    throw new Error(
      "Tick both calendar permissions at Google, then it works. Press Connect again.",
    );
  }
  const email = emailIn(body.id_token);
  const { error } = await admin.from("google_calendar").upsert(
    {
      id: true,
      email,
      secret: encrypt(body.refresh_token, app.secret),
      connected_by: input.staffId,
      connected_at: new Date().toISOString(),
      broken_at: null,
    },
    { onConflict: "id" },
  );
  if (error) throw error;
  return email;
}

export type CalendarState = "not_set_up" | "off" | "on" | "broken";

export async function calendarState(
  admin: SupabaseClient,
): Promise<{ state: CalendarState; email: string | null }> {
  const { data, error } = await admin.from("google_calendar").select("email, broken_at").limit(1);
  if (error) throw error;
  const row = ((data ?? []) as Row[])[0];
  const email = (row?.email as string | null) ?? null;
  if (!googleConfigured()) return { state: "not_set_up", email: null };
  if (!row) return { state: "off", email: null };
  return { state: row.broken_at ? "broken" : "on", email };
}

/** Takes the permission back at Google as well. */
export async function disconnect(admin: SupabaseClient): Promise<void> {
  const { data } = await admin.from("google_calendar").select("secret").limit(1);
  const stored = ((data ?? []) as Row[])[0]?.secret;
  const app = client();
  if (typeof stored === "string" && app) {
    try {
      await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: decrypt(stored, app.secret) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      console.error("[calendar] the permission could not be taken back at Google.");
    }
  }
  const { error } = await admin.from("google_calendar").delete().eq("id", true);
  if (error) throw error;
}

/* ---------- using it ---------- */

/** A key for the next hour, or null when no calendar is connected. */
async function accessToken(admin: SupabaseClient): Promise<string | null> {
  const app = client();
  if (!app) return null;
  const { data, error } = await admin.from("google_calendar").select("secret, broken_at").limit(1);
  if (error) throw error;
  const row = ((data ?? []) as Row[])[0];
  if (!row || row.broken_at) return null;
  const markBroken = () =>
    admin
      .from("google_calendar")
      .update({ broken_at: new Date().toISOString() })
      .eq("id", true)
      // Not the new key of somebody who connected again in the meantime.
      .eq("secret", row.secret as string);
  let refresh: string;
  try {
    refresh = decrypt(row.secret as string, app.secret);
  } catch {
    // The client secret was changed.
    await markBroken();
    return null;
  }
  const response = await askForToken({ grant_type: "refresh_token", refresh_token: refresh });
  const body = (await response.json().catch(() => null)) as Row | null;
  if (response.ok && typeof body?.access_token === "string") return body.access_token;
  if (body?.error === "invalid_grant") {
    await markBroken();
    return null;
  }
  throw new Error("Google Calendar did not answer.");
}

async function call(token: string, method: string, path: string, body?: unknown) {
  return fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** When the owner is busy; null when no calendar is connected. Throws when Google fails. */
export async function busyTimes(
  admin: SupabaseClient,
  from: string,
  to: string,
): Promise<Busy[] | null> {
  const token = await accessToken(admin);
  if (!token) return null;
  const response = await call(token, "POST", "/freeBusy", {
    timeMin: from,
    timeMax: to,
    items: [{ id: "primary" }],
  });
  const body = (await response.json().catch(() => null)) as {
    calendars?: { primary?: { busy?: { start: string; end: string }[]; errors?: unknown[] } };
  } | null;
  const primary = body?.calendars?.primary;
  if (!response.ok || !primary?.busy || primary.errors?.length) {
    throw new Error("Google Calendar did not answer.");
  }
  return primary.busy.map((b) => ({ from: b.start, to: b.end }));
}

/** The same for each call, so that an event is never there twice. */
export const eventId = (callId: string) => `rc${callId.replace(/-/g, "").toLowerCase()}`;

export type CalendarEvent = {
  callId: string;
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
};

/** False when no calendar is connected. */
export async function saveEvent(admin: SupabaseClient, event: CalendarEvent): Promise<boolean> {
  const token = await accessToken(admin);
  if (!token) return false;
  const response = await call(token, "POST", "/calendars/primary/events", {
    id: eventId(event.callId),
    summary: event.title,
    description: event.description,
    start: { dateTime: event.startsAt, timeZone: "Asia/Kolkata" },
    end: { dateTime: event.endsAt, timeZone: "Asia/Kolkata" },
    reminders: {
      useDefault: false,
      overrides: [
        { method: "popup", minutes: 60 },
        { method: "popup", minutes: 10 },
      ],
    },
  });
  // 409: this call's event is there already.
  if (!response.ok && response.status !== 409) throw new Error("The event was not saved.");
  return true;
}

export async function removeEvent(admin: SupabaseClient, callId: string): Promise<boolean> {
  const token = await accessToken(admin);
  if (!token) return false;
  const response = await call(token, "DELETE", `/calendars/primary/events/${eventId(callId)}`);
  if (!response.ok && response.status !== 404 && response.status !== 410) {
    throw new Error("The event was not removed.");
  }
  return true;
}

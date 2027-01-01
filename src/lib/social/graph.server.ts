/**
 * Meta's API for Instagram Direct and Facebook Messenger, with the token of our Facebook Page
 * (the Instagram account is linked to it). Server only. The token is sent in a header, and
 * neither it nor a message is ever logged.
 */

import {
  META_APP_ID,
  META_GRAPH_URL,
  META_PAGE_ID,
  graphErrorMessage,
  isAppSubscribed,
} from "@/lib/meta-graph";
import {
  MAX_WHATSAPP_MEDIA_BYTES,
  readBounded,
  type MediaDownloadResult,
} from "@/lib/whatsapp/media.server";
import type { SocialChannel } from "./channels";
import { isMetaFileUrl } from "./payload";

const secretOf = (name: string) => process.env[name]?.trim() || null;
const systemToken = () => secretOf("META_SYSTEM_USER_TOKEN");
export const NOT_CONNECTED =
  "Instagram and Facebook are not connected yet: neither META_SYSTEM_USER_TOKEN nor META_PAGE_ACCESS_TOKEN is set.";

/**
 * The Page token that the system user's token gave us. Kept in memory only, and asked again
 * after an hour, after a change of the secret, or when Meta does not accept it any more.
 */
let cached: { from: string; token: string; until: number } | null = null;
const CACHE_MS = 60 * 60_000;

/** Meta repeats a wrong token in some error texts. None may reach a screen or a log. */
function withoutSecrets(text: string): string {
  let clean = text;
  for (const secret of [
    systemToken(),
    cached?.token,
    secretOf("META_PAGE_ACCESS_TOKEN"),
    secretOf("META_APP_SECRET"),
  ]) {
    if (secret) clean = clean.replaceAll(secret, "[hidden]");
  }
  return clean.replace(/\bEAA[\w-]{16,}/g, "[hidden]");
}

type GraphResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; message: string; isBadToken?: boolean };

async function ask(
  token: string,
  path: string,
  options: { body?: unknown; timeoutMs?: number } = {},
): Promise<GraphResult> {
  try {
    const response = await fetch(`${META_GRAPH_URL}/${path}`, {
      method: options.body === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    });
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (response.ok) return { ok: true, body: body ?? {} };
    return {
      ok: false,
      message: withoutSecrets(graphErrorMessage(body, `HTTP ${response.status}`)),
      // 190: the token is expired, changed or withdrawn. Meta did nothing with the request.
      isBadToken: (body?.error as { code?: unknown } | undefined)?.code === 190,
    };
  } catch {
    return { ok: false, message: "Meta did not answer. Look in the chat before you try again." };
  }
}

/** The token of our Page: from the system user when that is set, else the one that is set. */
async function pageToken(): Promise<{ ok: true; token: string } | { ok: false; message: string }> {
  const system = systemToken();
  if (!system) {
    const token = secretOf("META_PAGE_ACCESS_TOKEN");
    return token ? { ok: true, token } : { ok: false, message: NOT_CONNECTED };
  }
  if (cached?.from === system && cached.until > Date.now()) {
    return { ok: true, token: cached.token };
  }
  const found = await ask(system, `${META_PAGE_ID}?fields=access_token`, { timeoutMs: 8_000 });
  const token = found.ok ? found.body.access_token : null;
  if (typeof token !== "string" || !token) {
    const why = found.ok
      ? "Meta gave no Page token. Give the system user full control of the Page."
      : found.message;
    return { ok: false, message: `Getting the Page token with the system user: ${why}` };
  }
  cached = { from: system, token, until: Date.now() + CACHE_MS };
  return { ok: true, token };
}

/** Asks Meta as our Page. */
export async function graph(
  path: string,
  options: { body?: unknown; timeoutMs?: number } = {},
): Promise<GraphResult> {
  const page = await pageToken();
  if (!page.ok) return page;
  const result = await ask(page.token, path, options);
  if (result.ok || !result.isBadToken || !systemToken()) return result;
  cached = null;
  const fresh = await pageToken();
  return fresh.ok ? ask(fresh.token, path, options) : fresh;
}

export type SocialContent = { text: string } | { imageUrl: string };

/** `isHumanAgent`: a person answers after the 24 hours, with Meta's approval for that. */
export async function sendSocial(
  to: string,
  content: SocialContent,
  isHumanAgent: boolean,
): Promise<{ ok: true; messageId: string | null } | { ok: false; message: string }> {
  const sent = await graph("me/messages", {
    body: {
      recipient: { id: to },
      ...(isHumanAgent
        ? { messaging_type: "MESSAGE_TAG", tag: "HUMAN_AGENT" }
        : { messaging_type: "RESPONSE" }),
      message:
        "text" in content
          ? { text: content.text }
          : { attachment: { type: "image", payload: { url: content.imageUrl } } },
    },
  });
  if (!sent.ok) return sent;
  const id = sent.body.message_id;
  return { ok: true, messageId: typeof id === "string" ? id : null };
}

/** The name on the patient's profile, or the account name; null when Meta does not give it. */
export async function profileName(channel: SocialChannel, id: string): Promise<string | null> {
  const fields = channel === "instagram" ? "name,username" : "first_name,last_name";
  const found = await graph(`${encodeURIComponent(id)}?fields=${fields}`, { timeoutMs: 4_000 });
  if (!found.ok) return null;
  const word = (key: string) => {
    const value = found.body[key];
    return typeof value === "string" && value.trim() ? value.trim() : null;
  };
  const name = word("name") ?? [word("first_name"), word("last_name")].filter(Boolean).join(" ");
  return (name || word("username"))?.slice(0, 120) ?? null;
}

/** A file the patient sent, from Meta's short-lived link. */
export async function downloadSocialFile(
  url: string,
  fallbackMime: string,
): Promise<MediaDownloadResult> {
  if (!isMetaFileUrl(url)) {
    return { ok: false, reason: "failed", message: "This is not a link of Meta." };
  }
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) {
      return {
        ok: false,
        reason: "failed",
        message: `Meta did not return the file (HTTP ${response.status}). Open it in the app, or ask the patient to send it again.`,
      };
    }
    const bytes = await readBounded(response, MAX_WHATSAPP_MEDIA_BYTES);
    if (!bytes) return { ok: false, reason: "too_large", message: "The file is over 20 MB." };
    if (!bytes.byteLength) return { ok: false, reason: "failed", message: "The file is empty." };
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    const isKnown = type && !["application/octet-stream", "binary/octet-stream"].includes(type);
    return { ok: true, bytes, mimeType: isKnown ? type : fallbackMime };
  } catch {
    return { ok: false, reason: "failed", message: "The file download failed." };
  }
}

/* ---------- Settings ---------- */

/** What the Page tells this app about. Instagram messages come with the linked account. */
const PAGE_FIELDS = "messages,message_echoes,messaging_postbacks,messaging_referrals";

/** The permissions that receiving and answering messages needs. */
export const NEEDED_SCOPES = [
  "pages_messaging",
  "pages_manage_metadata",
  "pages_show_list",
  "instagram_basic",
  "instagram_manage_messages",
];

/** What Meta says about the Page token. Never the token itself. */
export type TokenCheck = {
  isValid: boolean;
  /** "PAGE" is the right one. */
  type: string | null;
  pageId: string | null;
  scopes: string[];
  missing: string[];
  /** ISO time, or null when it does not expire. */
  expiresAt: string | null;
  /** When Meta stops giving data until somebody signs in again. */
  dataExpiresAt: string | null;
};

const timeOf = (seconds: unknown) =>
  typeof seconds === "number" && seconds > 0 ? new Date(seconds * 1000).toISOString() : null;

async function checkToken(
  token: string,
): Promise<{ ok: true; check: TokenCheck } | { ok: false; message: string }> {
  const secret = secretOf("META_APP_SECRET");
  if (!secret) return { ok: false, message: "META_APP_SECRET is not set." };
  const path = `debug_token?input_token=${encodeURIComponent(token)}`;
  const answer = await ask(`${META_APP_ID}|${secret}`, path);
  if (!answer.ok) return { ok: false, message: answer.message };
  const data = answer.body.data as Record<string, unknown> | undefined;
  if (!data) return { ok: false, message: "Meta gave no answer about it." };
  // Only these fields leave this function.
  const scopes = Array.isArray(data.scopes)
    ? data.scopes.filter((s): s is string => typeof s === "string")
    : [];
  return {
    ok: true,
    check: {
      isValid: data.is_valid === true,
      type: typeof data.type === "string" ? data.type : null,
      pageId: data.profile_id ? String(data.profile_id) : null,
      scopes,
      missing: NEEDED_SCOPES.filter((s) => !scopes.includes(s)),
      expiresAt: timeOf(data.expires_at),
      dataExpiresAt: timeOf(data.data_access_expires_at),
    },
  };
}

export type SocialConnection = {
  hasToken: boolean;
  /** Which Worker secret is in use. */
  source: "system_user" | "page" | null;
  hasVerifyToken: boolean;
  hasAppSecret: boolean;
  token: TokenCheck | null;
  /** Null when Meta could not be asked. */
  page: string | null;
  instagram: string | null;
  isSubscribed: boolean;
  /** What Meta refused, each with the question we asked. */
  problems: string[];
};

export async function readConnection(): Promise<SocialConnection> {
  const isSet = (name: string) => secretOf(name) !== null;
  const source = systemToken() ? "system_user" : isSet("META_PAGE_ACCESS_TOKEN") ? "page" : null;
  const status: SocialConnection = {
    hasToken: source !== null,
    source,
    hasVerifyToken: isSet("META_VERIFY_TOKEN") || isSet("WHATSAPP_VERIFY_TOKEN"),
    hasAppSecret: isSet("META_APP_SECRET"),
    token: null,
    page: null,
    instagram: null,
    isSubscribed: false,
    problems: [],
  };
  if (!status.hasToken) return status;
  // What is true now, not an hour ago.
  cached = null;
  const own = await pageToken();
  // Without a Page token, what Meta says about the system user's token shows why.
  const checked = await checkToken(own.ok ? own.token : systemToken()!);
  const token = checked.ok ? checked.check : null;
  if (!own.ok) {
    const problems = [
      own.message,
      ...(checked.ok ? [] : [`Checking the token: ${checked.message}`]),
    ];
    return { ...status, token, problems };
  }
  // Three questions, so that one refusal does not hide the other answers. Reading the linked
  // Instagram account needs more permissions than messages do: it is asked only with them.
  const mayReadInstagram =
    !token || ["instagram_basic", "pages_read_engagement"].every((s) => token.scopes.includes(s));
  const [page, apps, linked] = await Promise.all([
    graph("me?fields=id,name"),
    graph("me/subscribed_apps"),
    mayReadInstagram ? graph("me?fields=instagram_business_account{username}") : null,
  ]);
  const account = linked?.ok
    ? (linked.body.instagram_business_account as { username?: unknown } | undefined)
    : undefined;
  const problems: Array<[string, { ok: boolean; message?: string } | null]> = [
    ["Checking the token", checked],
    ["Reading the Page name", page],
    ["Reading the webhook connection", apps],
    ["Reading the Instagram account", linked],
  ];
  return {
    ...status,
    token,
    page: page.ok && typeof page.body.name === "string" ? page.body.name : null,
    instagram: typeof account?.username === "string" ? account.username : null,
    isSubscribed: apps.ok && isAppSubscribed(apps.body, META_APP_ID),
    problems: problems.flatMap(([what, result]) =>
      result && !result.ok ? [`${what}: ${result.message}`] : [],
    ),
  };
}

/** Asks Meta to send the messages of our Page to this app. */
export async function subscribePage(): Promise<void> {
  const done = await graph("me/subscribed_apps", { body: { subscribed_fields: PAGE_FIELDS } });
  if (!done.ok) throw new Error(`Connecting the Page: ${done.message}`);
}

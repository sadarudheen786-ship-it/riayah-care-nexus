/**
 * Meta Graph API settings shared by the WhatsApp signup, webhooks and senders.
 * Meta retires each version about two years after release; bump it here only.
 * v25.0 was confirmed reachable from this project on 2026-09-12.
 */
export const META_GRAPH_VERSION = "v25.0";
export const META_GRAPH_URL = `https://graph.facebook.com/${META_GRAPH_VERSION}`;

/** The "Riayah Care CRM" Meta app. Public identifier, not a secret. */
export const META_APP_ID = "1430131428995420";

/** The "Riayah Care" Facebook Page. Public identifier, not a secret. */
export const META_PAGE_ID = "582347748293009";

/**
 * Embedded Signup configuration of type "WhatsApp Embedded Signup"
 * (coexistence onboarding). Public identifier, not a secret.
 */
export const META_SIGNUP_CONFIG_ID = "1887750865748541";

type SubscribedAppsResponse = {
  data?: Array<{
    whatsapp_business_api_data?: { id?: string; name?: string };
    id?: string;
  }>;
};

/** True when `GET /{waba_id}/subscribed_apps` already lists this app. */
export function isAppSubscribed(body: SubscribedAppsResponse, appId: string): boolean {
  return (body.data ?? []).some(
    (entry) => entry.whatsapp_business_api_data?.id === appId || entry.id === appId,
  );
}

export type SignupSession = { waba_id?: string; phone_number_id?: string; business_id?: string };

export type ParsedSignupEvent =
  | { kind: "finished"; event: string; data: SignupSession }
  | { kind: "cancelled"; event: string; step?: string }
  | { kind: "error"; event: string; message: string };

/**
 * Parse one Embedded Signup session-logging message (`type: "WA_EMBEDDED_SIGNUP"`).
 * Any event starting with FINISH counts as finished: FINISH, FINISH_ONLY_WABA,
 * FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING (coexistence) and FINISH_GRANT_ONLY_API_ACCESS.
 * Returns null for anything that is not a signup outcome.
 */
export function parseSignupEvent(raw: unknown): ParsedSignupEvent | null {
  let payload: unknown = raw;
  if (typeof raw === "string") {
    try {
      payload = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!payload || typeof payload !== "object") return null;
  const p = payload as {
    type?: unknown;
    event?: unknown;
    data?: Record<string, unknown> | null;
  };
  if (p.type !== "WA_EMBEDDED_SIGNUP" || typeof p.event !== "string") return null;
  const data = p.data ?? {};
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

  if (p.event.startsWith("FINISH")) {
    return {
      kind: "finished",
      event: p.event,
      data: {
        waba_id: str(data["waba_id"]),
        phone_number_id: str(data["phone_number_id"]),
        business_id: str(data["business_id"]),
      },
    };
  }
  if (p.event === "CANCEL") {
    return { kind: "cancelled", event: p.event, step: str(data["current_step"]) };
  }
  if (p.event === "ERROR") {
    return {
      kind: "error",
      event: p.event,
      message: str(data["error_message"]) ?? "Meta could not complete WhatsApp signup.",
    };
  }
  return null;
}

/**
 * WABA ids granted to a token, read from `GET /debug_token` granular_scopes.
 * Used when Embedded Signup returns a code but no session event with a waba_id.
 * `preferred` is returned first when it is among the granted ids.
 */
export function wabaIdsFromDebugToken(body: unknown, preferred?: string): string[] {
  const scopes =
    (
      body as {
        data?: { granular_scopes?: Array<{ scope?: unknown; target_ids?: unknown }> };
      } | null
    )?.data?.granular_scopes ?? [];
  const ids = new Set<string>();
  for (const s of scopes) {
    if (s.scope !== "whatsapp_business_management" && s.scope !== "whatsapp_business_messaging") {
      continue;
    }
    if (Array.isArray(s.target_ids)) {
      for (const id of s.target_ids) if (typeof id === "string" && id) ids.add(id);
    }
  }
  const list = [...ids];
  if (preferred && list.includes(preferred)) {
    return [preferred, ...list.filter((id) => id !== preferred)];
  }
  return list;
}

/** Meta's error message without anything secret (tokens never appear in Graph errors). */
export function graphErrorMessage(body: unknown, fallback: string): string {
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof message === "string" && message.trim() ? message.trim() : fallback;
}

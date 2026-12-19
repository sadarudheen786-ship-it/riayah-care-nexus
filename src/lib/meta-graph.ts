/**
 * Meta Graph API settings shared by the WhatsApp signup, webhooks and senders.
 * Meta retires each version about two years after release; bump it here only.
 * v25.0 was confirmed reachable from this project on 2026-09-12.
 */
export const META_GRAPH_VERSION = "v25.0";
export const META_GRAPH_URL = `https://graph.facebook.com/${META_GRAPH_VERSION}`;

/** The "Riayah Care CRM" Meta app. Public identifier, not a secret. */
export const META_APP_ID = "1430131428995420";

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

/** Meta's error message without anything secret (tokens never appear in Graph errors). */
export function graphErrorMessage(body: unknown, fallback: string): string {
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof message === "string" && message.trim() ? message.trim() : fallback;
}

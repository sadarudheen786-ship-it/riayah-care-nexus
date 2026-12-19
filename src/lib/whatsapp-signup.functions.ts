/**
 * Server functions supporting Meta WhatsApp Embedded Signup (coexistence).
 *
 * After signup it exchanges the returned code for a business token, reads the
 * WABA and phone numbers, and subscribes the Riayah Care CRM app to the WABA
 * so incoming messages reach our webhook. It never calls the phone number
 * `/register` endpoint: that would move the number off the WhatsApp Business
 * app on the phone and break coexistence. Stored secrets (access token, phone
 * number id, verify token) are never modified, and no secret value or token
 * is ever returned to the browser.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { hasAdminRole } from "@/lib/auth-access";
import {
  META_APP_ID,
  META_GRAPH_URL,
  graphErrorMessage,
  isAppSubscribed,
  wabaIdsFromDebugToken,
} from "@/lib/meta-graph";

/** Riayah Care's own WhatsApp Business Account, preferred when a token grants several. */
const OWN_WABA_ID = "1003235299095695";

const GRAPH = META_GRAPH_URL;

/** Outcome of one signup step, shown to the admin. Messages never contain secrets. */
type StepResult = { ok: boolean; message: string };

async function fetchJson(url: string, init?: RequestInit): Promise<{ ok: boolean; body: unknown }> {
  try {
    const res = await fetch(url, init);
    const body: unknown = await res.json().catch(() => null);
    return { ok: res.ok, body };
  } catch {
    return {
      ok: false,
      body: { error: { message: "Could not reach Meta. Check the connection and try again." } },
    };
  }
}

/**
 * Make sure the Riayah Care CRM app is subscribed to the WABA so Meta delivers
 * its message webhooks to us. Checks first, subscribes only when missing.
 */
async function ensureAppSubscribed(token: string, wabaId: string): Promise<StepResult> {
  const auth = { Authorization: `Bearer ${token}` };
  const current = await fetchJson(`${GRAPH}/${wabaId}/subscribed_apps`, { headers: auth });
  if (current.ok && isAppSubscribed(current.body as never, META_APP_ID)) {
    return {
      ok: true,
      message: "The app was already subscribed to this WhatsApp Business account.",
    };
  }

  const subscribe = await fetchJson(`${GRAPH}/${wabaId}/subscribed_apps`, {
    method: "POST",
    headers: auth,
  });
  const success = (subscribe.body as { success?: boolean } | null)?.success === true;
  if (subscribe.ok && success) {
    return {
      ok: true,
      message:
        "Subscribed the app to this WhatsApp Business account, so new messages reach RiayahOS.",
    };
  }
  return {
    ok: false,
    message: `Could not subscribe the app to the WhatsApp Business account: ${graphErrorMessage(subscribe.body, "Meta rejected the request.")}`,
  };
}

type PhoneInfo = {
  id: string;
  display_phone_number?: string;
  verified_name?: string;
  platform_type?: string;
  status?: string;
  code_verification_status?: string;
};

export type StoredConnection = {
  id: string;
  waba_id: string;
  waba_name: string | null;
  waba_status: string | null;
  phone_number_id: string | null;
  display_phone_number: string | null;
  verified_name: string | null;
  platform_type: string | null;
  phone_status: string | null;
  code_verification_status: string | null;
  coexistence: boolean;
  connection_status: string;
  last_error: string | null;
  connected_at: string;
  last_synced_at: string;
};

const signupInput = z.object({
  code: z.string().min(4).optional(),
  wabaId: z.string().min(3).optional(),
  phoneNumberId: z.string().min(3).optional(),
});

async function readGraph(token: string, wabaId: string) {
  const auth = { Authorization: `Bearer ${token}` };
  const [wabaRes, phoneRes] = await Promise.all([
    fetchJson(`${GRAPH}/${wabaId}?fields=id,name,account_review_status`, { headers: auth }),
    fetchJson(
      `${GRAPH}/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,platform_type,status,code_verification_status`,
      { headers: auth },
    ),
  ]);
  const wabaBody = (wabaRes.body ?? {}) as {
    id?: string;
    name?: string;
    account_review_status?: string;
  };
  const phoneBody = (phoneRes.body ?? {}) as { data?: PhoneInfo[] };

  return {
    waba: wabaRes.ok
      ? { id: wabaBody.id, name: wabaBody.name, status: wabaBody.account_review_status }
      : null,
    phones: phoneRes.ok ? (phoneBody.data ?? []) : [],
    readError: !wabaRes.ok
      ? graphErrorMessage(wabaRes.body, "Unable to read the WhatsApp Business Account.")
      : !phoneRes.ok
        ? graphErrorMessage(phoneRes.body, "Unable to read phone numbers.")
        : null,
  };
}

/**
 * Called after the Embedded Signup dialog completes.
 * Optionally exchanges the returned code for a business token when
 * META_APP_SECRET is configured, then reports and persists the current state
 * of the WABA and phone number.
 */
export const completeWhatsAppSignup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => signupInput.parse(input))
  .handler(async ({ data, context }) => {
    const { data: roleRows, error: roleError } = await context.supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId);
    if (roleError) throw new Error("Unable to verify integration permissions.");
    if (!hasAdminRole((roleRows ?? []).map((row) => row.role))) {
      throw new Error("Admin access is required to manage integrations.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const appSecret = process.env["META_APP_SECRET"];
    const storedToken = process.env["WHATSAPP_ACCESS_TOKEN"];

    let exchange: StepResult = {
      ok: false,
      message:
        "Signup completed. Token exchange is skipped because no Meta app secret is configured; the existing system-user token continues to be used.",
    };
    let signupToken: string | null = null;

    if (data.code && appSecret) {
      const url =
        `${GRAPH}/oauth/access_token?client_id=${META_APP_ID}` +
        `&client_secret=${encodeURIComponent(appSecret)}` +
        `&code=${encodeURIComponent(data.code)}`;
      const result = await fetchJson(url);
      const accessToken = (result.body as { access_token?: unknown } | null)?.access_token;
      if (result.ok && typeof accessToken === "string" && accessToken) {
        signupToken = accessToken;
        exchange = { ok: true, message: "Meta returned a business access token for this signup." };
      } else {
        exchange = {
          ok: false,
          message: `Meta rejected the signup code exchange: ${graphErrorMessage(result.body, "no token was returned.")}`,
        };
      }
    } else if (data.code && !appSecret) {
      exchange = {
        ok: false,
        message:
          "META_APP_SECRET is not set in Cloudflare, so the signup code could not be exchanged.",
      };
    }

    // Coexistence signups sometimes finish without a session event carrying the
    // waba_id. Find it from the permissions granted to the signup token instead.
    let wabaId = data.wabaId;
    if (!wabaId && signupToken && appSecret) {
      const debug = await fetchJson(
        `${GRAPH}/debug_token?input_token=${encodeURIComponent(signupToken)}` +
          `&access_token=${encodeURIComponent(`${META_APP_ID}|${appSecret}`)}`,
      );
      if (debug.ok) wabaId = wabaIdsFromDebugToken(debug.body, OWN_WABA_ID)[0];
    }

    const token = signupToken ?? storedToken ?? null;

    let subscription: StepResult = {
      ok: false,
      message:
        "Skipped subscribing the app: no WhatsApp Business account id or access token was available.",
    };
    if (token && wabaId) subscription = await ensureAppSubscribed(token, wabaId);

    let waba: { id?: string; name?: string; status?: string } | null = null;
    let phones: PhoneInfo[] = [];
    let readError: string | null = null;

    if (token && wabaId) {
      const result = await readGraph(token, wabaId);
      waba = result.waba;
      phones = result.phones;
      readError = result.readError;
    } else if (!wabaId) {
      readError = "Meta did not return a WhatsApp Business Account id for this signup.";
    }

    let saved: StoredConnection | null = null;

    if (wabaId) {
      const phone =
        phones.find((p) => p.id === data.phoneNumberId) ??
        phones.find((p) => p.id === process.env["WHATSAPP_PHONE_NUMBER_ID"]) ??
        phones[0] ??
        null;

      const platform = phone?.platform_type ?? null;
      const row = {
        waba_id: wabaId,
        waba_name: waba?.name ?? null,
        waba_status: waba?.status ?? null,
        phone_number_id: phone?.id ?? data.phoneNumberId ?? null,
        display_phone_number: phone?.display_phone_number ?? null,
        verified_name: phone?.verified_name ?? null,
        platform_type: platform,
        phone_status: phone?.status ?? null,
        code_verification_status: phone?.code_verification_status ?? null,
        coexistence: platform === "SMB_APP" || platform === "COEXISTENCE",
        connection_status: "connected",
        last_error: readError,
        last_synced_at: new Date().toISOString(),
      };

      const { data: upserted, error } = await supabaseAdmin
        .from("whatsapp_connections")
        .upsert(row, { onConflict: "waba_id,phone_number_id" })
        .select(
          "id,waba_id,waba_name,waba_status,phone_number_id,display_phone_number,verified_name,platform_type,phone_status,code_verification_status,coexistence,connection_status,last_error,connected_at,last_synced_at",
        )
        .maybeSingle();

      if (error) readError ??= `Could not save the connection: ${error.message}`;
      else saved = (upserted as StoredConnection | null) ?? null;
    }

    return {
      exchange,
      subscription,
      waba,
      phones,
      readError,
      saved,
      receivedPhoneNumberId: data.phoneNumberId ?? null,
    };
  });

/**
 * Read-only status of the WhatsApp connection: the saved Embedded Signup
 * result refreshed against Meta, plus the pre-existing credential setup.
 * No secret values are returned.
 */
export const getWhatsAppConnectionStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: roleRows, error: roleError } = await context.supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId);
    if (roleError) throw new Error("Unable to verify integration permissions.");
    if (!hasAdminRole((roleRows ?? []).map((row) => row.role))) {
      throw new Error("Admin access is required to manage integrations.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const accessToken = process.env["WHATSAPP_ACCESS_TOKEN"];
    const phoneNumberId = process.env["WHATSAPP_PHONE_NUMBER_ID"];
    const credentialsConfigured = Boolean(accessToken && phoneNumberId);

    const { data: rows } = await supabaseAdmin
      .from("whatsapp_connections")
      .select(
        "id,waba_id,waba_name,waba_status,phone_number_id,display_phone_number,verified_name,platform_type,phone_status,code_verification_status,coexistence,connection_status,last_error,connected_at,last_synced_at",
      )
      .order("last_synced_at", { ascending: false })
      .limit(1);

    let connection = (rows?.[0] as StoredConnection | undefined) ?? null;
    let error: string | null = null;

    // Refresh the saved connection against Meta so the hub shows live state.
    if (connection && accessToken) {
      const refreshed = await readGraph(accessToken, connection.waba_id);
      const phone =
        refreshed.phones.find((p) => p.id === connection?.phone_number_id) ?? refreshed.phones[0];
      if (phone || refreshed.waba) {
        const platform = phone?.platform_type ?? connection.platform_type;
        const update = {
          waba_name: refreshed.waba?.name ?? connection.waba_name,
          waba_status: refreshed.waba?.status ?? connection.waba_status,
          phone_number_id: phone?.id ?? connection.phone_number_id,
          display_phone_number: phone?.display_phone_number ?? connection.display_phone_number,
          verified_name: phone?.verified_name ?? connection.verified_name,
          platform_type: platform,
          phone_status: phone?.status ?? connection.phone_status,
          code_verification_status:
            phone?.code_verification_status ?? connection.code_verification_status,
          coexistence: platform === "SMB_APP" || platform === "COEXISTENCE",
          last_error: refreshed.readError,
          last_synced_at: new Date().toISOString(),
        };
        const { data: updated } = await supabaseAdmin
          .from("whatsapp_connections")
          .update(update)
          .eq("id", connection.id)
          .select(
            "id,waba_id,waba_name,waba_status,phone_number_id,display_phone_number,verified_name,platform_type,phone_status,code_verification_status,coexistence,connection_status,last_error,connected_at,last_synced_at",
          )
          .maybeSingle();
        connection = (updated as StoredConnection | null) ?? connection;
      }
      error = refreshed.readError;
    }

    let phone: PhoneInfo | null = null;
    if (!connection && credentialsConfigured) {
      const res = await fetchJson(
        `${GRAPH}/${phoneNumberId}?fields=id,display_phone_number,verified_name,platform_type,status,code_verification_status`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (res.ok) phone = res.body as PhoneInfo;
      else error = graphErrorMessage(res.body, "Meta request failed.");
    }

    return { credentialsConfigured, connection, phone, error };
  });

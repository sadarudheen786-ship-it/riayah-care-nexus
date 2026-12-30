/**
 * Rings the owner's phone through Twilio or Exotel. The owner sets the secrets. Only for
 * alerts to the owner, never to a patient. Never logs numbers.
 */

const env = (name: string) => process.env[name]?.trim() || null;

/** The owner's own phone, with the country code. */
export function ownerPhone(): string | null {
  const digits = (env("OWNER_PHONE") ?? "").replace(/\D/g, "").replace(/^00/, "");
  return digits.length >= 10 ? `+${digits}` : null;
}

type Request = { url: string; user: string; password: string; form: Record<string, string> };

function twilio(to: string, words: string): Request | null {
  const [sid, token, from] = ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER"].map(
    env,
  );
  if (!sid || !token || !from) return null;
  const spoken = words.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return {
    url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Calls.json`,
    user: sid,
    password: token,
    form: {
      To: to,
      From: from,
      Twiml: `<Response><Say>${spoken}</Say><Pause length="1"/><Say>${spoken}</Say></Response>`,
    },
  };
}

/** Exotel plays what its own app (flow) says, so the words are written there. */
function exotel(to: string): Request | null {
  const [sid, key, token, callerId, app] = [
    "EXOTEL_SID",
    "EXOTEL_API_KEY",
    "EXOTEL_API_TOKEN",
    "EXOTEL_CALLER_ID",
    "EXOTEL_APP_ID",
  ].map(env);
  if (!sid || !key || !token || !callerId || !app) return null;
  const host = env("EXOTEL_SUBDOMAIN") ?? "api.exotel.com";
  if (!/^api(\.[a-z]+)?\.exotel\.com$/.test(host)) return null;
  const account = encodeURIComponent(sid);
  return {
    url: `https://${host}/v1/Accounts/${account}/Calls/connect.json`,
    user: key,
    password: token,
    form: {
      From: to,
      CallerId: callerId,
      Url: `http://my.exotel.com/${account}/exoml/start_voice/${encodeURIComponent(app)}`,
    },
  };
}

const requestFor = (to: string, words: string) => twilio(to, words) ?? exotel(to);

/** Yes or no only; nothing of the secrets. */
export function callStatus(): { hasPhone: boolean; hasProvider: boolean } {
  return { hasPhone: ownerPhone() !== null, hasProvider: requestFor("+0", "") !== null };
}

/** True when the provider took the call. */
export async function callOwner(words: string): Promise<boolean> {
  const to = ownerPhone();
  const request = to ? requestFor(to, words) : null;
  if (!request) return false;
  try {
    const response = await fetch(request.url, {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${request.user}:${request.password}`)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(request.form).toString(),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) console.error(`[phone] the provider refused the call: ${response.status}`);
    return response.ok;
  } catch {
    console.error("[phone] the provider did not answer.");
    return false;
  }
}

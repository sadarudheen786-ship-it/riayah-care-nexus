import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  META_APP_ID,
  META_GRAPH_URL,
  META_SIGNUP_CONFIG_ID,
  graphErrorMessage,
  isAppSubscribed,
  parseSignupEvent,
  wabaIdsFromDebugToken,
} from "./meta-graph";

describe("Meta Graph settings", () => {
  it("uses the WhatsApp Embedded Signup configuration and a current API version", () => {
    assert.equal(META_SIGNUP_CONFIG_ID, "1887750865748541");
    assert.match(META_GRAPH_URL, /^https:\/\/graph\.facebook\.com\/v(2[5-9]|[3-9]\d)\.0$/);
  });
});

describe("WABA subscription check", () => {
  it("finds the app in the subscribed_apps list", () => {
    const body = {
      data: [
        { whatsapp_business_api_data: { id: "999", name: "Other app" } },
        { whatsapp_business_api_data: { id: META_APP_ID, name: "Riayah Care CRM" } },
      ],
    };
    assert.equal(isAppSubscribed(body, META_APP_ID), true);
  });

  it("reports not subscribed for an empty or different list", () => {
    assert.equal(isAppSubscribed({ data: [] }, META_APP_ID), false);
    assert.equal(isAppSubscribed({}, META_APP_ID), false);
    assert.equal(
      isAppSubscribed({ data: [{ whatsapp_business_api_data: { id: "999" } }] }, META_APP_ID),
      false,
    );
  });
});

describe("Graph error messages", () => {
  it("uses Meta's message when present and the fallback otherwise", () => {
    assert.equal(
      graphErrorMessage({ error: { message: " Invalid OAuth access token. " } }, "fallback"),
      "Invalid OAuth access token.",
    );
    assert.equal(graphErrorMessage({ error: {} }, "fallback"), "fallback");
    assert.equal(graphErrorMessage(null, "fallback"), "fallback");
    assert.equal(graphErrorMessage("not json", "fallback"), "fallback");
  });
});

describe("Embedded Signup session events", () => {
  it("treats the coexistence finish event as finished, with its ids", () => {
    const raw = JSON.stringify({
      type: "WA_EMBEDDED_SIGNUP",
      event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
      data: { waba_id: "1003235299095695", phone_number_id: "1103142389558693", business_id: "17" },
    });
    const parsed = parseSignupEvent(raw);
    assert.equal(parsed?.kind, "finished");
    assert.deepEqual(parsed && parsed.kind === "finished" ? parsed.data : null, {
      waba_id: "1003235299095695",
      phone_number_id: "1103142389558693",
      business_id: "17",
    });
  });

  it("accepts every FINISH variant and object payloads", () => {
    for (const event of ["FINISH", "FINISH_ONLY_WABA", "FINISH_GRANT_ONLY_API_ACCESS"]) {
      assert.equal(
        parseSignupEvent({ type: "WA_EMBEDDED_SIGNUP", event, data: { waba_id: "1" } })?.kind,
        "finished",
      );
    }
  });

  it("handles cancel and error, and ignores other messages", () => {
    const cancel = parseSignupEvent({
      type: "WA_EMBEDDED_SIGNUP",
      event: "CANCEL",
      data: { current_step: "PHONE_NUMBER_SETUP" },
    });
    assert.deepEqual(cancel, { kind: "cancelled", event: "CANCEL", step: "PHONE_NUMBER_SETUP" });
    const error = parseSignupEvent({
      type: "WA_EMBEDDED_SIGNUP",
      event: "ERROR",
      data: { error_message: "Boom" },
    });
    assert.equal(error?.kind === "error" ? error.message : null, "Boom");
    assert.equal(parseSignupEvent("not json"), null);
    assert.equal(parseSignupEvent({ type: "OTHER", event: "FINISH" }), null);
    assert.equal(parseSignupEvent(null), null);
  });
});

describe("WABA lookup from debug_token", () => {
  it("collects WhatsApp target ids and prefers our own WABA", () => {
    const body = {
      data: {
        granular_scopes: [
          { scope: "business_management", target_ids: ["555"] },
          { scope: "whatsapp_business_messaging", target_ids: ["222", "1003235299095695"] },
          { scope: "whatsapp_business_management", target_ids: ["222"] },
        ],
      },
    };
    assert.deepEqual(wabaIdsFromDebugToken(body, "1003235299095695"), ["1003235299095695", "222"]);
    assert.deepEqual(wabaIdsFromDebugToken(body), ["222", "1003235299095695"]);
    assert.deepEqual(wabaIdsFromDebugToken({}), []);
    assert.deepEqual(wabaIdsFromDebugToken(null), []);
  });
});

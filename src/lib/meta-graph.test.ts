import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  META_APP_ID,
  META_GRAPH_URL,
  META_SIGNUP_CONFIG_ID,
  graphErrorMessage,
  isAppSubscribed,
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

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  pageAfterSignIn,
  canManageLeads,
  hasAdminRole,
  isPatientPage,
  requiresPageAuthentication,
} from "./auth-access";

describe("application authentication access rules", () => {
  it("allows only the login and password-reset pages outside the session gate", () => {
    assert.equal(requiresPageAuthentication("/login"), false);
    assert.equal(requiresPageAuthentication("/reset-password"), false);
    assert.equal(requiresPageAuthentication("/"), true);
    assert.equal(requiresPageAuthentication("/leads"), true);
    assert.equal(requiresPageAuthentication("/integrations"), true);
    assert.equal(requiresPageAuthentication("/api/public/webhooks/whatsapp"), false);
  });

  it("opens a patient's private quotation link without a session, and nothing near it", () => {
    assert.equal(isPatientPage("/q/abc123"), true);
    assert.equal(requiresPageAuthentication("/q/abc123"), false);
    assert.equal(requiresPageAuthentication("/quotation-print"), false);
    assert.equal(requiresPageAuthentication("/invoice-print"), false);
    assert.equal(requiresPageAuthentication("/invoice-print/x"), true);
    assert.equal(requiresPageAuthentication("/negotiation-print"), false);
    assert.equal(requiresPageAuthentication("/negotiation-print/x"), true);
    for (const path of [
      "/quotation-print/x",
      "/q",
      "/q/",
      "/q/abc/edit",
      "/quotations",
      "/quotations/abc123",
    ]) {
      assert.equal(requiresPageAuthentication(path), true, path);
    }
  });

  it("grants integration administration only to the admin role", () => {
    assert.equal(hasAdminRole(["admin"]), true);
    assert.equal(hasAdminRole(["coordinator", "finance"]), false);
    assert.equal(hasAdminRole([]), false);
  });

  it("lets every staff role but viewer change leads, like the cases policy", () => {
    assert.equal(canManageLeads(["coordinator"]), true);
    assert.equal(canManageLeads(["medical_reviewer"]), true);
    assert.equal(canManageLeads(["admin"]), true);
    assert.equal(canManageLeads(["viewer"]), false);
    assert.equal(canManageLeads([]), false);
  });
});

describe("after signing in", () => {
  it("opens the page that was asked for", () => {
    for (const page of [
      "/case-workspace/RC-TEST0001?action=reply",
      "/leads?filter=unassigned",
      "/command-center",
    ]) {
      assert.equal(pageAfterSignIn(page), page);
    }
  });

  it("never leaves the app, and never comes back to the sign-in page", () => {
    for (const next of [
      undefined,
      7,
      "",
      "leads",
      "https://evil.test/",
      "//evil.test/",
      "/\\evil.test/",
      "/\t/evil.test/",
      "javascript:alert(1)",
      "/login",
      "/login?next=/login",
      "/api/x",
    ]) {
      assert.equal(pageAfterSignIn(next), "/", String(next));
    }
  });
});

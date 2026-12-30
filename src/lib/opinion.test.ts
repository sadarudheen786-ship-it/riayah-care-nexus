import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FORM_MESSAGES, PAGE, STEPS } from "@/components/opinion/opinion-text";
import { textProblem } from "./agents";
import { isAdminOnlyPath, requiresPageAuthentication } from "./auth-access";
import { consentEventText } from "./consent";
import { SUGGESTED_CONSENT } from "./first-reply";
import { buildFunnel, type FunnelLead } from "./funnel";
import { leadOrigin } from "./lead-origin";
import {
  formConsent,
  formMessage,
  fullPhone,
  opinionAttribution,
  opinionMessage,
  readOpinionMessage,
  readTracking,
  reportName,
  reportType,
  trackedLink,
} from "./opinion";
import { AD_DRAFTS } from "./opinion-ads";
import { makeSignedKey, readSignedKey } from "./signed-key.server";

const query = (text: string) => readTracking(new URLSearchParams(text));
const ad = query("utm_source=meta&utm_medium=paid&utm_campaign=second_opinion_oman&ad_id=12025001");

describe("the second opinion page: where a visitor came from", () => {
  it("reads the link, and leaves out an ad number that Meta did not fill in", () => {
    assert.deepEqual(
      [ad.source, ad.medium, ad.campaign, ad.adId],
      ["meta", "paid", "second_opinion_oman", "12025001"],
    );
    const link = new URL(trackedLink("https://example.test", "OM"));
    assert.equal(link.pathname, "/opinion");
    assert.equal(readTracking(link.searchParams).adId, null);
    assert.equal(readTracking(link.searchParams).campaign, "second_opinion_oman");
    assert.match(trackedLink("https://example.test", "SA"), /c=SA.*ad_id=\{\{ad\.id\}\}$/);
    assert.equal(query("utm_source=<script>(x)").source, "scriptx");
  });

  it("knows a WhatsApp message from the page again, in both languages", () => {
    for (const language of ["ar", "en"] as const) {
      const message = opinionMessage("ask", language, ad);
      assert.deepEqual(readOpinionMessage(message), ad);
      assert.deepEqual(readOpinionMessage(opinionMessage("ask", language, query(""))), query(""));
    }
    assert.match(opinionMessage("ask", "ar", ad), /^أبغى رأي طبي مجاني\n/);
    assert.equal(readOpinionMessage("أبغى رأي طبي مجاني"), null);
    assert.equal(readOpinionMessage(null), null);
  });

  it("is a source of its own in the funnel, and an ad behind it still costs", () => {
    const stored = { ad_id: ad.adId, utm_medium: "paid", utm_campaign: ad.campaign };
    const lead = { sourceSet: null, leadSource: "website" };
    const paid = leadOrigin(lead, {
      ...stored,
      source_type: opinionAttribution(ad).sourceType,
    });
    assert.equal(paid.source, "second_opinion_page");
    assert.equal(paid.adId, "12025001");
    assert.equal(paid.campaign, "second_opinion_oman");
    const free = leadOrigin(lead, { source_type: "second_opinion_page" });
    assert.deepEqual([free.source, free.adId, free.campaign], ["second_opinion_page", null, null]);
    assert.equal(leadOrigin({ ...lead, sourceSet: "referral" }, stored).source, "referral");

    const funnelLead = (origin: typeof paid): FunnelLead => ({
      createdAt: "2026-12-22T08:00:00Z",
      step: 0,
      source: origin.source,
      adId: origin.adId,
      adName: null,
      campaign: origin.campaign,
      country: "Oman",
      coordinatorId: null,
      isLost: false,
      lostReason: null,
    });
    const funnel = buildFunnel({
      leads: [funnelLead(paid), funnelLead(free)],
      spend: [{ date: "2026-12-22", target: "campaign", key: "second_opinion_oman", amount: 50 }],
      ads: [],
      filter: { from: "2026-12-01", to: "2026-12-31" },
    });
    const page = funnel.ads.find((row) => row.key === "source:second_opinion_page");
    assert.equal(page?.label, "Second opinion page");
    assert.equal(page?.counts[0], 2);
    assert.equal(funnel.costs?.perLead, 50);
  });
});

describe("the second opinion page: the form", () => {
  it("makes a full WhatsApp number", () => {
    assert.equal(fullPhone("9001 1009", "968"), "+96890011009");
    assert.equal(fullPhone("٩٠٠١١٠٠٩", "968"), "+96890011009");
    assert.equal(fullPhone("+968 9001-1009", "971"), "+96890011009");
    assert.equal(fullPhone("0096890011009", "968"), "+96890011009");
    assert.equal(fullPhone("96890011009", "968"), "+96890011009");
    assert.equal(fullPhone("050 123 4567", "971"), "+971501234567");
    assert.equal(fullPhone("44 7700 900123", ""), "+447700900123");
    for (const wrong of ["123", "call me", "07700900123", ""]) {
      assert.equal(fullPhone(wrong, ""), null, wrong);
    }
    assert.equal(fullPhone("9001", "968"), null);
  });

  it("shows the approved consent without how to answer in WhatsApp", () => {
    assert.match(formConsent(SUGGESTED_CONSENT.ar), /هل توافقون؟$/);
    assert.match(formConsent(SUGGESTED_CONSENT.en), /Do you agree\?$/);
    assert.match(formConsent(SUGGESTED_CONSENT.en), /^To ask suitable hospitals/);
    assert.equal(formConsent("Press the button to agree"), "Press the button to agree");
    assert.match(
      consentEventText({ event: "given", method: "form", words: "☑ x" }).title,
      /box in the form/,
    );
  });

  it("looks into a file for its type, not at its name", () => {
    const bytes = (...start: number[]) => new Uint8Array([...start, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(reportType(new TextEncoder().encode("%PDF-1.7 x"))?.ext, "pdf");
    assert.equal(reportType(bytes(0xff, 0xd8, 0xff))?.ext, "jpg");
    assert.equal(reportType(bytes(0x89, 0x50, 0x4e, 0x47))?.ext, "png");
    assert.equal(reportType(new TextEncoder().encode("<html><script>")), null);
    assert.equal(reportName("../../تقرير <b>.exe", 1, "pdf"), "تقرير b.pdf");
    assert.equal(reportName("???.pdf", 2, "pdf"), "report-2.pdf");
  });

  it("tells staff what the sender wrote", () => {
    const text = formMessage({ name: "Sample", condition: "ركبة", files: 2, country: "OM" });
    assert.match(text, /Country: Oman\nCondition: ركبة\nReport files: 2\n.*consent was ticked/);
  });

  it("gives a key for files that ends, and opens nothing else", () => {
    const options = { secret: "made-up", lifetimeMs: 1000, now: 0 };
    const key = makeSignedKey("files", "event-1", options);
    assert.equal(readSignedKey("files", key, "made-up", 500), "event-1");
    assert.equal(readSignedKey("files", key, "made-up", 1500), null);
    assert.equal(readSignedKey("other", key, "made-up", 500), null);
    assert.equal(readSignedKey("files", key.replace("event-1", "event-2"), "made-up", 500), null);
  });
});

describe("the second opinion page: words and access", () => {
  it("names no price, promise or medical claim", () => {
    const texts = [
      ...Object.values(PAGE),
      ...Object.values(FORM_MESSAGES),
      ...STEPS.flatMap((s) => [s.title, s.text]),
      ...AD_DRAFTS.flatMap((d) => [d.headline, d.text, d.button]),
    ];
    for (const { ar, en } of texts) {
      assert.equal(textProblem(ar), null, ar);
      assert.equal(textProblem(en), null, en);
      for (const text of [ar, en]) {
        if (/working days|أيام عمل/.test(text)) assert.match(text, /usually|عادةً/i);
      }
    }
    assert.equal(AD_DRAFTS.length, 3);
  });

  it("is open to everyone, and its ads only to admins", () => {
    assert.equal(requiresPageAuthentication("/opinion"), false);
    assert.equal(requiresPageAuthentication("/content"), true);
    assert.equal(isAdminOnlyPath("/funnel-ads"), true);
    assert.equal(isAdminOnlyPath("/settings/brand"), true);
    assert.equal(isAdminOnlyPath("/clinic-partners"), true);
    assert.equal(isAdminOnlyPath("/brand-kit"), false);
    assert.equal(isAdminOnlyPath("/training"), false);
    assert.equal(isAdminOnlyPath("/content"), false);
  });
});

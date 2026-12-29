/** Consent, ratings and promised services: the pure rules. Made-up data only. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SERVICES } from "@/components/quotation/quotation-text";
import { needsActionItems } from "./command-center";
import { CONSENT_BUTTON, mayShareReports, saysYes } from "./consent";
import {
  SUGGESTED_CONSENT,
  SUGGESTED_TEXTS,
  composeReply,
  firstReplyProblem,
  readFirstReply,
} from "./first-reply";
import { PULSE_MOMENTS, average, pulseText, readRating } from "./pulse";
import { SERVICE_KEYS, monthlyScores, serviceItems, servicePromise } from "./services";

describe("consent to share the reports", () => {
  it("takes only a clear yes", () => {
    for (const yes of [
      "نعم",
      "نعم.",
      "نعم، موافق",
      "موافق",
      "موافقة",
      "أوافق",
      "Yes",
      "yes, I agree",
      "نعم 👍",
      "موافق شكرا",
      "ايوه",
    ]) {
      assert.ok(saysYes(yes, null), yes);
    }
    for (const other of [
      "لا",
      "غير موافق",
      "لا أوافق",
      "نعم بس مو لكل المستشفيات",
      "yes but how much is it?",
      "نعم؟ ما فهمت",
      "👍",
      "",
      null,
    ]) {
      assert.ok(!saysYes(other, null), String(other));
    }
    assert.ok(saysYes("نعم، موافق", CONSENT_BUTTON));
    assert.ok(!saysYes("نعم", "call:wish"));
  });

  it("blocks new leads without consent, and never the earlier ones", () => {
    assert.ok(mayShareReports({ state: "given", isWarningOnly: false }));
    assert.ok(mayShareReports({ state: "missing", isWarningOnly: true }));
    assert.ok(!mayShareReports({ state: "asked", isWarningOnly: false }));
  });

  const settings = { isOn: true, texts: SUGGESTED_TEXTS, consent: SUGGESTED_CONSENT };
  const base = {
    kind: "report_received" as const,
    language: "ar" as const,
    settings,
    calls: null,
    isFirst: true,
    phone: "+96890000000",
    now: new Date("2026-12-28T06:00:00Z"),
  };

  it("asks under “report received” only, and only with an approved text", () => {
    for (const language of ["ar", "en"] as const) {
      assert.equal(firstReplyProblem("consent", SUGGESTED_CONSENT[language]), null);
      const asked = composeReply({ ...base, language, needsConsent: true });
      assert.ok(asked.text.endsWith(SUGGESTED_CONSENT[language]));
      assert.equal(asked.consentText, SUGGESTED_CONSENT[language]);
      assert.deepEqual(
        asked.buttons.map((b) => b.id),
        [CONSENT_BUTTON],
      );
      // WhatsApp takes at most 20 characters on a button and 1,024 above it.
      assert.ok(asked.buttons[0].title.length <= 20 && asked.text.length <= 1024);
    }
    assert.equal(composeReply({ ...base, needsConsent: false }).consentText, null);
    assert.equal(composeReply({ ...base, kind: "welcome", needsConsent: true }).consentText, null);
    const old = readFirstReply({ isOn: true, texts: SUGGESTED_TEXTS });
    assert.equal(old?.consent, null);
    assert.equal(composeReply({ ...base, settings: old, needsConsent: true }).consentText, null);
  });

  it("offers a call and asks for consent in one message, with the question last", () => {
    const day = { from: "10:00", to: "18:00" };
    const calls = { hours: [day, day, day, day, day, day, day], minutes: 15 };
    const both = composeReply({ ...base, calls, needsConsent: true });
    assert.equal(both.buttons.length, 2);
    assert.equal(both.buttons[0].id, CONSENT_BUTTON);
    assert.ok(both.text.endsWith(SUGGESTED_CONSENT.ar));
    assert.ok(both.text.length <= 1024);
  });
});

describe("ratings", () => {
  it("reads a rating only when it surely is one", () => {
    const ratings: Array<[string, number]> = [
      ["4", 4],
      ["٥", 5],
      ["4/5", 4],
      ["٣ من ٥", 3],
      ["5 شكرا", 5],
      ["⭐⭐⭐⭐", 4],
      ["خمسة", 5],
      ["2, السائق تأخر", 2],
      ["1. Nobody came to the airport", 1],
      ["5 👍", 5],
    ];
    for (const [text, rating] of ratings) assert.equal(readRating(text), rating, text);
    for (const text of [
      "6",
      "0",
      "10",
      "45",
      "3 days more?",
      "3-4",
      "2 , 4",
      "الحمد لله",
      "",
      null,
    ]) {
      assert.equal(readRating(text), null, String(text));
    }
  });

  it("asks in words that the database knows, without the AI", () => {
    for (const moment of PULSE_MOMENTS) {
      assert.match(pulseText(moment).ar, /من 1 إلى 5/);
      assert.ok(pulseText(moment).en.includes("from 1 to 5"));
    }
    assert.equal(average([5, 4, 4]), 4.3);
    assert.equal(average([]), null);
  });

  it("puts a low rating on top, also after the journey", () => {
    const items = needsActionItems({
      now: new Date("2026-12-28T10:00:00Z"),
      cases: [
        {
          caseId: "a",
          leadId: "RC-1",
          name: "Test",
          condition: null,
          status: "closed",
          workflowStage: "closed",
          coordinatorId: null,
          createdAt: "2026-12-01T00:00:00Z",
        } as never,
      ],
      messages: [],
      requests: [],
      reports: [],
      lowRatings: [
        { caseId: "a", rating: 2, moment: "Discharge", ratedAt: "2026-12-28T09:00:00Z" },
      ],
    });
    assert.deepEqual(
      items.map((i) => [i.reason, i.severity]),
      [["low_rating", 0]],
    );
    assert.match(items[0].text, /2 of 5: Discharge/);
  });
});

describe("promised services", () => {
  it("follows the services of the quotation, one for one", () => {
    assert.deepEqual(
      SERVICES.map((s) => s.icons[0]),
      [...SERVICE_KEYS],
    );
    for (const key of SERVICE_KEYS) assert.ok(servicePromise(key).length > 5);
  });

  it("counts proof and ticks", () => {
    const tick = { service: "translator", note: "Monday", by: "Test Staff", at: "2026-12-28" };
    const items = serviceItems(["visa"], [tick]);
    assert.deepEqual(
      items.filter((s) => s.isDone).map((s) => [s.key, s.isProven]),
      [
        ["translator", false],
        ["visa", true],
      ],
    );
  });

  it("averages completed journeys by month in India", () => {
    const score = (delivered: number, completedAt: string | null) => ({
      caseId: "a",
      leadId: "RC-1",
      name: "Test",
      stageLabel: "",
      delivered,
      missing: [],
      completedAt,
    });
    assert.deepEqual(
      monthlyScores([
        score(11, "2026-11-30T20:00:00Z"), // 1 December in India
        score(0, "2026-12-15T00:00:00Z"),
        score(11, "2026-11-10T00:00:00Z"),
        score(3, null),
      ]),
      [
        { month: "2026-12", patients: 2, percent: 50 },
        { month: "2026-11", patients: 1, percent: 100 },
      ],
    );
  });
});

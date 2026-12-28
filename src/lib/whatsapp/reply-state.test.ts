import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { autoReplyEnabled, replyText } from "@/lib/whatsapp-replies";
import { parseWhatsAppWebhook } from "./payload";
import {
  decideAutoReplies,
  detectLanguage,
  type ConversationState,
  type InboundForReply,
} from "./reply-state";

const NOW = new Date("2026-12-19T10:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const daysAgo = (days: number) => minutesAgo(days * 24 * 60);

const text = (body: string, receivedAt = minutesAgo(1)): InboundForReply => ({
  type: "text",
  text: body,
  hasReport: false,
  receivedAt,
});
const report = (receivedAt = minutesAgo(1)): InboundForReply => ({
  type: "document",
  text: null,
  hasReport: true,
  receivedAt,
});

/** Applies a decision the way the server stores it. */
function store(
  previous: ConversationState | null,
  decision: ReturnType<typeof decideAutoReplies>,
): ConversationState | null {
  if (!decision.next) return previous;
  return { ...decision.next, version: (previous?.version ?? 0) + 1 };
}

describe("automatic reply decisions", () => {
  it("welcomes a new contact once, in English by default", () => {
    const first = decideAutoReplies(null, text("Hello, I need treatment"), NOW);
    assert.deepEqual(first.replies, ["welcome"]);
    assert.equal(first.language, "en");
    assert.equal(first.next?.state, "welcomed");

    const second = decideAutoReplies(store(null, first), text("Are you there?"), NOW);
    assert.deepEqual(second.replies, [], "never a second welcome");
  });

  it("welcomes in Arabic when the patient writes in Arabic", () => {
    const decision = decideAutoReplies(null, text("السلام عليكم، أحتاج إلى علاج"), NOW);
    assert.deepEqual(decision.replies, ["welcome"]);
    assert.equal(decision.language, "ar");
  });

  it("does not send a second message right after the welcome", () => {
    const welcomed = store(null, decideAutoReplies(null, text("مرحبا"), NOW));
    assert.deepEqual(decideAutoReplies(welcomed, report(), NOW).replies, []);
  });

  it("does not welcome somebody we know, and says which reply is the first", () => {
    assert.equal(decideAutoReplies(null, text("مرحبا"), NOW).isFirst, true);
    assert.deepEqual(decideAutoReplies(null, { ...text("مرحبا"), isKnown: true }, NOW).replies, []);
  });

  it("writes Arabic when the first message has no words", () => {
    assert.equal(decideAutoReplies(null, report(), NOW).language, "ar");
  });

  it("acknowledges the first report once, after the welcome", () => {
    const earlier = new Date(NOW.getTime() - 10 * 60_000);
    const welcomed = store(null, decideAutoReplies(null, text("مرحبا", minutesAgo(11)), earlier));
    const firstReport = decideAutoReplies(welcomed, report(), NOW);
    assert.deepEqual(firstReport.replies, ["report_received"]);
    assert.equal(firstReport.language, "ar", "keeps the language the patient used");
    assert.equal(firstReport.next?.state, "report_received");

    const secondReport = decideAutoReplies(store(welcomed, firstReport), report(), NOW);
    assert.deepEqual(secondReport.replies, [], "never a second acknowledgement");
  });

  it("sends only the acknowledgement when a report is the very first message", () => {
    const decision = decideAutoReplies(null, report(), NOW);
    assert.deepEqual(decision.replies, ["report_received"]);
    const later = decideAutoReplies(store(null, decision), text("Thanks"), NOW);
    assert.deepEqual(later.replies, []);
  });

  it("starts a new conversation after 30 quiet days", () => {
    const old: ConversationState = {
      state: "report_received",
      language: "en",
      welcomed_at: daysAgo(45),
      report_ack_at: daysAgo(45),
      last_inbound_at: daysAgo(31),
      version: 3,
    };
    assert.deepEqual(decideAutoReplies(old, text("Hello again"), NOW).replies, ["welcome"]);

    const recent = { ...old, last_inbound_at: daysAgo(10) };
    assert.deepEqual(decideAutoReplies(recent, text("Hello again"), NOW).replies, []);
  });

  it("only replies inside the 24-hour window", () => {
    const late = decideAutoReplies(null, text("Hello", minutesAgo(25 * 60)), NOW);
    assert.deepEqual(late.replies, []);
    assert.equal(late.next?.state, "new", "state is tracked without replying");
  });

  it("never replies to reactions or other non-conversation events", () => {
    const decision = decideAutoReplies(
      null,
      { type: "reaction", text: null, hasReport: false, receivedAt: minutesAgo(1) },
      NOW,
    );
    assert.deepEqual(decision.replies, []);
    assert.equal(decision.next, null);
  });

  it("never sees delivery or read statuses, which the parser keeps out of messages", () => {
    const parsed = parseWhatsAppWebhook(
      {
        entry: [
          {
            changes: [
              {
                field: "messages",
                value: {
                  metadata: { phone_number_id: "1", display_phone_number: "15550000000" },
                  statuses: [{ id: "wamid.OUT", status: "read", timestamp: "1766145600" }],
                },
              },
            ],
          },
        ],
      },
      { phoneNumberId: "1" },
    );
    assert.equal(parsed.messages.length, 0);
    assert.equal(parsed.statuses.length, 1);
  });
});

describe("reply texts and switch", () => {
  it("is off unless explicitly on", () => {
    assert.equal(autoReplyEnabled(undefined), false);
    assert.equal(autoReplyEnabled("off"), false);
    assert.equal(autoReplyEnabled("true"), false);
    assert.equal(autoReplyEnabled(" ON "), true);
  });

  it("has both languages for both replies, with no prices or medical opinions", () => {
    for (const kind of ["welcome", "report_received"] as const) {
      for (const language of ["ar", "en"] as const) {
        const body = replyText(kind, language);
        assert.ok(body.length > 40);
        assert.equal(/\$|₹|AED|SAR|price/i.test(body), false);
      }
    }
    assert.match(replyText("welcome", "en"), /^Welcome to Riayah Care/);
    assert.equal(detectLanguage(replyText("welcome", "ar")), "ar");
  });
});

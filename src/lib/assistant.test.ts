/** The assistant: made-up names and numbers only. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  EXAMPLES,
  askerOf,
  askersSchema,
  needsText,
  readAskers,
  readQuestion,
  shortList,
} from "./assistant";
import type { ActionItem, ActionReason } from "./command-center";

const item = (n: number, reason: ActionReason, over: Partial<ActionItem> = {}): ActionItem => ({
  key: `${n}:${reason}`,
  caseId: String(n),
  leadId: `RC-${n}`,
  name: "Test Person",
  condition: "Kidney failure",
  reason,
  text: "Call now. The patient wrote about: chest pain",
  sinceAt: "2026-12-28T00:00:00Z",
  ageHours: 5,
  severity: 1,
  workflowStage: "lead_captured",
  whatsapp: "96890000001",
  ...over,
});

describe("the questions", () => {
  it("understands each question, also written a little differently", () => {
    const kinds: [string, unknown][] = [
      ["Who needs me today?", { kind: "needs" }],
      ["who needs me", { kind: "needs" }],
      ["Status RC-TEST-7", { kind: "status", who: "rc-test-7" }],
      ["status of  Test Person?", { kind: "status", who: "test person" }],
      ["rc-2026-0012", { kind: "status", who: "rc-2026-0012" }],
      ["status سالم", { kind: "status", who: "سالم" }],
      ["status", { kind: "help" }],
      ["arrivals today", { kind: "arrivals", days: "today" }],
      ["Arrivals this week!", { kind: "arrivals", days: "week" }],
      ["OVERDUE", { kind: "overdue" }],
      ["new leads today", { kind: "new_leads" }],
      ["Help", { kind: "help" }],
      ["mark RC-7 as confirmed", { kind: "unknown" }],
      ["", { kind: "unknown" }],
    ];
    for (const [asked, expected] of kinds) assert.deepEqual(readQuestion(asked), expected, asked);
    for (const example of EXAMPLES) assert.notEqual(readQuestion(example).kind, "unknown", example);
  });

  it("says who needs help once for each patient, without anything medical", () => {
    const text = needsText([
      item(1, "urgent_words"),
      item(1, "no_coordinator"),
      item(2, "patient_waiting", { ageHours: 75 }),
    ]);
    assert.equal(
      text,
      "2 patients need you:\n- RC-1 Test Person: call now, urgent message (5 h)\n- RC-2 Test Person: waits for a reply (3 days)",
    );
    assert.doesNotMatch(text, /kidney|chest|pain|9689/i);
    assert.equal(needsText([]), "Nobody needs you now.");
  });

  it("stays short", () => {
    const lines = shortList(Array.from({ length: 11 }, (_, i) => String(i)));
    assert.equal(lines.length, 9);
    assert.equal(lines[8], "and 3 more");
  });
});

describe("who may ask", () => {
  const saved = [{ name: "Test Owner", phone: "+91 90000 00001", isAdmin: true }];

  it("needs the whole number, not only the last digits", () => {
    const askers = readAskers({ numbers: saved });
    assert.equal(askerOf(askers, "919000000001")?.name, "Test Owner");
    assert.equal(askerOf(askers, "9689000000001"), null);
    assert.equal(askerOf(askers, "9000000001"), null);
    assert.deepEqual(readAskers(null), []);
    assert.deepEqual(readAskers({ numbers: "x" }), []);
  });

  it("refuses a number without the country code, without a name, or twice", () => {
    const message = (list: unknown) => askersSchema.safeParse(list).error?.issues[0].message;
    assert.match(message([{ ...saved[0], phone: "090000 0001" }]) ?? "", /country code/);
    assert.match(message([{ ...saved[0], name: " " }]) ?? "", /name/);
    assert.match(message([saved[0], { ...saved[0], phone: "00919000000001" }]) ?? "", /twice/);
    assert.equal(message(saved), undefined);
  });

  it("writes only its own log, and asks before a lead is made", () => {
    const server = readFileSync("src/lib/assistant.server.ts", "utf8");
    const writes = [...server.matchAll(/\.from\("(\w+)"\)\s*\.(insert|update|upsert|delete)\(/g)];
    assert.ok(writes.length >= 2);
    assert.deepEqual([...new Set(writes.map((w) => w[1]))], ["assistant_log"]);
    assert.equal(
      [...server.matchAll(/\.(insert|update|upsert|delete|rpc)\(/g)].length,
      writes.length,
    );
    // The only message goes back to the number that asked.
    assert.deepEqual(server.match(/sendWhatsApp\w+\([^)]*/g), [
      "sendWhatsAppText(message.from, answer.slice(0, 4000",
    ]);
    const webhook = readFileSync("src/routes/api/public/webhooks/whatsapp.ts", "utf8");
    assert.ok(
      webhook.indexOf("askerOf(askers, message.from)") <
        webhook.indexOf("await ingestIntakeEvent("),
    );
  });
});

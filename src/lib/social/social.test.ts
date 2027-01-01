/** Instagram and Facebook messages. Every account, name and text here is made up. */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { conversationKind, patientWaitingHours } from "@/lib/case-workspace";
import { chatChannel, messageParts, replyWindows, sourceChannel, timeLeft } from "./channels";
import { downloadSocialFile, readConnection, sendSocial } from "./graph.server";
import { isMetaFileUrl, parseSocialWebhook, socialStoragePath } from "./payload";
import { phoneKeys } from "./same-person";

const now = new Date("2027-01-10T12:00:00Z");
const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
const FILE = "https://cdn.fbsbx.com/v/t1/report%20one.pdf?sig=x";
const hook = (object: string, ...messaging: unknown[]) => ({
  object,
  entry: [{ id: "our-account", messaging }],
});
const event = (message: unknown, more = {}) => ({
  sender: { id: "patient-1" },
  recipient: { id: "our-account" },
  timestamp: now.getTime(),
  message,
  ...more,
});

describe("Instagram and Facebook webhook", () => {
  it("reads texts, several files and the ad that opened the chat", () => {
    const { messages } = parseSocialWebhook(
      hook(
        "instagram",
        event({
          mid: "m1",
          text: " السلام عليكم ",
          attachments: [
            { type: "image", payload: { url: "https://scontent.cdninstagram.com/a.jpg" } },
            { type: "file", payload: { url: FILE } },
          ],
          referral: { ad_id: "ad-1", ads_context_data: { ad_title: "Knee" } },
        }),
      ),
    );
    assert.equal(messages.length, 1);
    const [m] = messages;
    assert.deepEqual(
      [m.channel, m.id, m.from, m.text, m.receivedAt, m.ad],
      [
        "instagram",
        "m1",
        "patient-1",
        "السلام عليكم",
        now.toISOString(),
        { id: "ad-1", title: "Knee" },
      ],
    );
    assert.deepEqual(
      m.media.map((f) => [f.kind, f.mimeType, f.fileName]),
      [
        ["image", "image/jpeg", null],
        ["document", "application/pdf", "report one.pdf"],
      ],
    );
  });

  it("knows Facebook, our own replies, and messages taken back", () => {
    const parsed = parseSocialWebhook(
      hook(
        "page",
        event({ mid: "f1", text: "Hello" }),
        event(
          { mid: "f2", text: "Our reply", is_echo: true, app_id: 42 },
          { sender: { id: "our-account" }, recipient: { id: "patient-1" } },
        ),
        event({ mid: "f1", is_deleted: true }),
        { sender: { id: "patient-1" }, postback: { mid: "f3", title: "Get started" } },
      ),
      now,
    );
    assert.deepEqual(
      parsed.messages.map((m) => [m.channel, m.text]),
      [
        ["facebook", "Hello"],
        ["facebook", "Get started"],
      ],
    );
    assert.deepEqual(
      parsed.echoes.map((e) => [e.to, e.text, e.appId]),
      [["patient-1", "Our reply", "42"]],
    );
    assert.deepEqual(parsed.unsent, [{ channel: "facebook", id: "f1" }]);
  });

  it("makes no lead of a story mention, a read receipt or another webhook", () => {
    const mention = event({ mid: "s1", attachments: [{ type: "story_mention", payload: {} }] });
    assert.equal(parseSocialWebhook(hook("instagram", mention, { read: {} })).messages.length, 0);
    assert.equal(
      parseSocialWebhook(hook("whatsapp_business_account", event({ mid: "x", text: "a" }))).messages
        .length,
      0,
    );
    for (const odd of [null, {}, { object: "page" }, { object: "page", entry: [null, {}] }]) {
      assert.deepEqual(parseSocialWebhook(odd).messages, []);
    }
  });

  it("downloads only from Meta, and never takes a sticker for a report", async () => {
    assert.ok(isMetaFileUrl(FILE));
    for (const bad of [
      "http://cdn.fbsbx.com/a.pdf",
      "https://fbsbx.com.example.test/a.pdf",
      "https://example.test/fbcdn.net",
      "nothing",
    ]) {
      assert.equal(isMetaFileUrl(bad), false, bad);
      assert.equal((await downloadSocialFile(bad, "image/png")).ok, false);
    }
    const sticker = { type: "image", payload: { url: "https://x.fbcdn.net/a.png", sticker_id: 1 } };
    const [m] = parseSocialWebhook(
      hook("page", event({ mid: "t", attachments: [sticker] })),
    ).messages;
    assert.deepEqual([m.text, m.media], ["(Sticker)", []]);
  });

  it("gives files of long message numbers different places", async () => {
    const long = "a".repeat(300);
    const paths = await Promise.all(
      [`${long}1`, `${long}1#1`, `${long}2`].map((id) =>
        socialStoragePath("case", "instagram", id, "image/png"),
      ),
    );
    assert.equal(new Set(paths).size, 3);
    assert.match(paths[0], /^cases\/case\/instagram\/[0-9a-f]{40}\.png$/);
  });
});

describe("the time to reply", () => {
  const said = (
    channel: "whatsapp" | "instagram" | "facebook",
    hours: number,
    dir = "incoming",
  ) => ({
    channel,
    direction: dir,
    occurredAt: ago(hours),
  });

  it("closes after 24 hours, or 7 days with Human Agent but never on WhatsApp", () => {
    const messages = [
      said("instagram", 30),
      said("whatsapp", 40),
      said("instagram", 1, "outgoing"),
    ];
    const closed = replyWindows(messages, false, now);
    assert.deepEqual(
      closed.map((w) => [w.channel, w.until]),
      [
        ["instagram", null],
        ["whatsapp", null],
      ],
    );
    const [instagram, whatsapp] = replyWindows(messages, true, now);
    assert.deepEqual([instagram.isHumanAgent, timeLeft(instagram.until!, now)], [true, "5 d 18 h"]);
    assert.equal(whatsapp.until, null);
    assert.equal(replyWindows([said("facebook", 7 * 24 + 1)], true, now)[0].until, null);
    assert.equal(replyWindows([said("facebook", 2)], true, now)[0].isHumanAgent, false);
  });

  it("counts down to nothing", () => {
    assert.equal(timeLeft(ago(-23.5), now), "23 h 30 min");
    assert.equal(timeLeft(ago(-0.001), now), "1 min");
    assert.equal(timeLeft(ago(0), now), null);
  });

  it("knows whose chat a message is, and that a patient there waits", () => {
    assert.equal(chatChannel("voice_note", "meta_instagram"), "instagram");
    assert.equal(chatChannel("voice_note", "meta_whatsapp"), "whatsapp");
    assert.equal(chatChannel("email", "resend"), null);
    assert.equal(conversationKind("note", "hi", "meta_page"), "facebook");
    assert.equal(conversationKind("note", "hi", "manual_entry"), "other");
    assert.deepEqual(
      ["instagram", "messenger", "facebook_lead_ad", "website", null].map(sourceChannel),
      ["instagram", "facebook", "facebook", null, null],
    );
    assert.equal(
      patientWaitingHours([{ kind: "instagram", direction: "incoming", occurredAt: ago(3) }], now),
      3,
    );
  });
});

describe("long texts", () => {
  it("cuts for Instagram between paragraphs, and loses no word", () => {
    const paragraph = "نرحب بكم في رعاية ونساعدكم في كل خطوة من رحلة العلاج. ".repeat(6).trim();
    const text = [paragraph, paragraph, paragraph].join("\n\n");
    const parts = messageParts(text, "instagram");
    assert.ok(parts.length > 1);
    for (const part of parts) assert.ok(new TextEncoder().encode(part).byteLength <= 1000);
    assert.equal(parts.join(" ").replace(/\s+/g, " "), text.replace(/\s+/g, " "));
    assert.equal(parts[0], paragraph);
    assert.deepEqual(messageParts("Hello", "facebook"), ["Hello"]);
    assert.deepEqual(messageParts("  ", "facebook"), []);
  });

  it("never cuts an emoji in two", () => {
    const text = `a${"😀".repeat(600)}`;
    const parts = messageParts(text, "instagram");
    assert.equal(parts.join(""), text);
    assert.ok(parts.every((p) => !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(p)));
  });
});

describe("sending", () => {
  const original = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = original;
    delete process.env["META_PAGE_ACCESS_TOKEN"];
  });

  it("needs the token, keeps it out of the address, and uses the tag only when asked", async () => {
    assert.equal((await sendSocial("p", { text: "a" }, false)).ok, false);
    process.env["META_PAGE_ACCESS_TOKEN"] = "made-up";
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return Response.json({ message_id: "out-1" });
    }) as typeof fetch;
    assert.deepEqual(await sendSocial("p", { text: "a" }, false), { ok: true, messageId: "out-1" });
    await sendSocial("p", { text: "a" }, true);
    assert.ok(calls.every((c) => c.url.endsWith("/me/messages")));
    assert.deepEqual(
      calls.map((c) => [c.body.messaging_type, c.body.tag]),
      [
        ["RESPONSE", undefined],
        ["MESSAGE_TAG", "HUMAN_AGENT"],
      ],
    );
  });
});

describe("the same person", () => {
  it("finds phone numbers in what the patient wrote, also in Arabic digits", () => {
    assert.deepEqual(phoneKeys(["my number is +968 9000 1234"]), ["890001234", "90001234"]);
    assert.deepEqual(phoneKeys(["رقمي ٩٠٠٠١٢٣٤"]), ["90001234"]);
    assert.deepEqual(phoneKeys(["0501234567"]), ["501234567"]);
    assert.deepEqual(phoneKeys(["I am 45, pain for 10 years", null]), []);
  });
});

describe("the connection check", () => {
  const original = globalThis.fetch;
  const TOKEN = "EAAmadeuptokenmadeuptoken";
  const SECRET = "made-up-app-secret";
  const PERMISSION = "(#100) This endpoint requires the 'pages_read_engagement' permission";
  afterEach(() => {
    globalThis.fetch = original;
    delete process.env["META_PAGE_ACCESS_TOKEN"];
    delete process.env["META_APP_SECRET"];
  });
  const run = async (scopes: string[], answer: (path: string) => Response) => {
    process.env["META_PAGE_ACCESS_TOKEN"] = TOKEN;
    process.env["META_APP_SECRET"] = SECRET;
    const asked: string[] = [];
    globalThis.fetch = (async (url: string) => {
      const path = decodeURIComponent(url.split(/v\d+\.\d+\//)[1]);
      asked.push(path.split("input_token")[0]);
      if (!path.startsWith("debug_token")) return answer(path);
      return Response.json({
        data: {
          is_valid: true,
          type: "PAGE",
          profile_id: 77,
          scopes,
          expires_at: 0,
          data_access_expires_at: 1_800_000_000,
          input_token: TOKEN,
        },
      });
    }) as typeof fetch;
    const status = await readConnection();
    const text = JSON.stringify(status);
    assert.ok(!text.includes(TOKEN) && !text.includes(SECRET), "no secret leaves the server");
    return { status, asked };
  };

  it("shows the webhook connection even when Meta refuses to read the Page", async () => {
    const { status, asked } = await run(["pages_messaging", "pages_manage_metadata"], (path) =>
      path === "me/subscribed_apps"
        ? Response.json({ data: [{ id: "1430131428995420" }] })
        : Response.json({ error: { message: PERMISSION } }, { status: 400 }),
    );
    assert.equal(status.isSubscribed, true);
    assert.deepEqual(status.problems.length, 1);
    assert.match(status.problems[0], /^Reading the Page name: /);
    assert.ok(!asked.some((path) => path.includes("instagram")), "not asked without permission");
    assert.deepEqual(
      [status.token?.type, status.token?.pageId, status.token?.expiresAt, status.token?.missing],
      ["PAGE", "77", null, ["pages_show_list", "instagram_basic", "instagram_manage_messages"]],
    );
  });

  it("gets the Page token with the system user's token, once, and again when it is withdrawn", async () => {
    const SYSTEM = "EAAsystemmadeupsystemmadeup";
    process.env["META_SYSTEM_USER_TOKEN"] = SYSTEM;
    process.env["META_PAGE_ACCESS_TOKEN"] = "old-token-not-used";
    const calls: string[] = [];
    let given = 0;
    let isWithdrawn = false;
    let isRefused = false;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      const path = url.split(/v\d+\.\d+\//)[1];
      const used = (init.headers as Record<string, string>).Authorization.slice(7);
      calls.push(`${path} ${used}`);
      if (path === "582347748293009?fields=access_token") {
        if (isRefused) {
          const message = `No access with ${used}`;
          return Response.json({ error: { message, code: 10 } }, { status: 400 });
        }
        return Response.json({ access_token: `page-token-${++given}` });
      }
      if (path.startsWith("debug_token")) {
        return Response.json({ data: { is_valid: true, type: "SYSTEM_USER", scopes: [] } });
      }
      if (isWithdrawn && used === "page-token-1") {
        return Response.json({ error: { message: "Session over", code: 190 } }, { status: 400 });
      }
      return Response.json({ message_id: "m" });
    }) as typeof fetch;
    try {
      assert.ok((await sendSocial("p", { text: "a" }, false)).ok);
      assert.ok((await sendSocial("p", { text: "b" }, false)).ok);
      assert.deepEqual(calls, [
        `582347748293009?fields=access_token ${SYSTEM}`,
        "me/messages page-token-1",
        "me/messages page-token-1",
      ]);
      isWithdrawn = true;
      assert.ok((await sendSocial("p", { text: "c" }, false)).ok);
      assert.equal(calls.at(-1), "me/messages page-token-2");

      process.env["META_APP_SECRET"] = SECRET;
      const good = await readConnection();
      assert.equal(good.source, "system_user");
      assert.ok(!/EAA|page-token/.test(JSON.stringify(good)));

      // Refused: said clearly, without the token, and the old Page token is not used instead.
      isRefused = true;
      const bad = await readConnection();
      assert.equal(bad.token?.type, "SYSTEM_USER");
      assert.match(bad.problems[0], /system user: No access with \[hidden\]/);
      assert.ok(!JSON.stringify(bad).includes(SYSTEM));
      assert.equal((await sendSocial("p", { text: "d" }, false)).ok, false);
      assert.ok(!calls.some((call) => call.includes("old-token")));
    } finally {
      delete process.env["META_SYSTEM_USER_TOKEN"];
    }
  });

  it("hides a token that Meta repeats in an error", async () => {
    const { status } = await run(["instagram_basic", "pages_read_engagement"], () =>
      Response.json({ error: { message: `Malformed access token ${TOKEN}` } }, { status: 400 }),
    );
    assert.equal(status.problems.length, 3);
    assert.match(status.problems[0], /\[hidden\]/);
  });
});

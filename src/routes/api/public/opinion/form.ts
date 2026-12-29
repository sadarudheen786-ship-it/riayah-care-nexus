/** The form of the public second opinion page: makes a lead. See opinion.server.ts. */

import { createFileRoute } from "@tanstack/react-router";
import { runAfterResponse } from "@/lib/after-response.server";

const MAX_BODY_BYTES = 20_000;
const STATUS = {
  closed: 503,
  invalid: 400,
  phone: 400,
  outdated: 409,
  robot: 403,
  too_often: 429,
  failed: 500,
};
const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "cache-control": "no-store" } });

export const Route = createFileRoute("/api/public/opinion/form")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
          return json({ ok: false, problem: "invalid" }, 413);
        }
        try {
          const body = await request.text();
          if (body.length > MAX_BODY_BYTES) return json({ ok: false, problem: "invalid" }, 413);
          const { sendOpinionForm } = await import("@/lib/opinion.server");
          const { sent, later } = await sendOpinionForm(request, body);
          if (later) await runAfterResponse(request, "opinion", later);
          return json(sent, sent.ok ? 200 : STATUS[sent.problem]);
        } catch {
          console.error("[opinion] a form could not be saved.");
          return json({ ok: false, problem: "failed" }, 500);
        }
      },
    },
  },
});

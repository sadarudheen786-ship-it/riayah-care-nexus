/** One report file of a sent form, into private storage. See opinion.server.ts. */

import { createFileRoute } from "@tanstack/react-router";
import { runAfterResponse } from "@/lib/after-response.server";

const STATUS = { expired: 403, type: 415, size: 413, failed: 500 };
const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "cache-control": "no-store" } });

export const Route = createFileRoute("/api/public/opinion/file")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const { saveOpinionFile } = await import("@/lib/opinion.server");
          const saved = await saveOpinionFile(request);
          if (!saved.ok) return json(saved, STATUS[saved.problem]);
          if (saved.later) await runAfterResponse(request, "opinion", saved.later);
          return json({ ok: true });
        } catch {
          console.error("[opinion] a file could not be saved.");
          return json({ ok: false, problem: "failed" }, 500);
        }
      },
    },
  },
});

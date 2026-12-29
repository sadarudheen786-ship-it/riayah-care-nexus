/**
 * The public page for a free second opinion. Made on the server as plain HTML with a small
 * script (public/opinion.js), without the app itself, so that it opens fast on a phone.
 */

import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/opinion")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { renderOpinionPage } = await import("@/components/opinion/render.server");
        return new Response(await renderOpinionPage(new URL(request.url)), {
          headers: {
            "content-type": "text/html; charset=utf-8",
            // The hospitals' photo links in it stop working after some hours.
            "cache-control": "private, max-age=60",
            "referrer-policy": "strict-origin-when-cross-origin",
            "x-content-type-options": "nosniff",
            "x-frame-options": "DENY",
          },
        });
      },
    },
  },
});

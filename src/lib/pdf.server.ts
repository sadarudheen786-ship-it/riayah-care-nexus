/**
 * Prints one of our own pages to a PDF file with Cloudflare's browser (the BROWSER binding in
 * wrangler.json). The page marks itself with data-print-ready. Keys are never logged.
 */

import { getRequest } from "@tanstack/react-start/server";

/** The part of Cloudflare Browser Run used here. */
type BrowserBinding = {
  quickAction: (action: "pdf", options: Record<string, unknown>) => Promise<Response>;
};

/** `path` has its short-lived key after the "#", so that it never reaches a server log. */
export async function printToPdf(
  path: string,
  otherWay = "use Preview and Print or save PDF.",
): Promise<Buffer> {
  const tryAgain = `Could not make the PDF. Try again, or ${otherWay}`;
  const env = (globalThis as { __env__?: Record<string, unknown> }).__env__;
  const browser = env?.BROWSER as BrowserBinding | undefined;
  if (!browser) throw new Error(tryAgain);
  const { origin } = new URL(getRequest().url);
  let response: Response;
  try {
    response = await browser.quickAction("pdf", {
      url: `${origin}${path}`,
      viewport: { width: 1280, height: 1200 },
      gotoOptions: { waitUntil: "load", timeout: 30_000 },
      waitForSelector: { selector: "[data-print-ready]", timeout: 30_000 },
      pdfOptions: { printBackground: true, preferCSSPageSize: true },
    });
  } catch {
    console.error("[pdf] the browser could not be started.");
    throw new Error(tryAgain);
  }
  if (response.status === 429) {
    throw new Error(
      `Too many PDFs at once. Wait 10 seconds and try again. If it goes on, today's free limit is used up: ${otherWay}`,
    );
  }
  const file = Buffer.from(await response.arrayBuffer());
  if (!response.ok || file.subarray(0, 5).toString("latin1") !== "%PDF-") {
    console.error(`[pdf] no PDF came back (status ${response.status}).`);
    throw new Error(tryAgain);
  }
  return file;
}

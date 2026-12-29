/**
 * The quotation as a PDF file. Cloudflare's browser (the BROWSER binding in
 * wrangler.json) opens /quotation-print with a key that works for two minutes
 * and prints it, so the file is the same as the A4 document on screen.
 * Keys, names and conditions are never logged.
 */

import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PRINT_PATH } from "./auth-access";
import type { Quotation } from "./quotation";
import {
  doctorPhotoPaths,
  missingItems,
  quotationDraftSchema,
  toQuotation,
} from "./quotation-draft";
import { loadPhotos } from "./quotation-photos";

type Row = Record<string, unknown>;

/** The part of Cloudflare Browser Run used here. */
type BrowserBinding = {
  quickAction: (action: "pdf", options: Record<string, unknown>) => Promise<Response>;
};

const TRY_AGAIN = "Could not make the PDF. Try again, or use Preview and Print or save PDF.";

/** Staff only: row-level security decides whether the quotation is found. */
export const createQuotationPdf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<{ base64: string }> => {
    const db = context.supabase as unknown as SupabaseClient;
    const { data: found, error } = await db
      .from("patient_quotations")
      .select("document")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw error;
    if (!found) throw new Error("Quotation not found.");
    const draft = quotationDraftSchema.parse((found as Row).document);
    if (missingItems(draft).length) throw new Error("Fill in the missing things first.");
    const { requireCheckedQuotation } = await import("./quotation-check.server");
    await requireCheckedQuotation(db, data.id);

    const env = (globalThis as { __env__?: Record<string, unknown> }).__env__;
    const browser = env?.BROWSER as BrowserBinding | undefined;
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!browser || !secret) throw new Error(TRY_AGAIN);

    const { makePrintKey } = await import("./quotation-print-key.server");
    const { origin } = new URL(getRequest().url);
    let response: Response;
    try {
      response = await browser.quickAction("pdf", {
        // After the "#", so the key never reaches a server log.
        url: `${origin}${PRINT_PATH}#${makePrintKey(data.id, secret)}`,
        viewport: { width: 1280, height: 1200 },
        gotoOptions: { waitUntil: "load", timeout: 30_000 },
        waitForSelector: { selector: "[data-print-ready]", timeout: 30_000 },
        pdfOptions: { printBackground: true, preferCSSPageSize: true },
      });
    } catch {
      console.error("[quotation-pdf] the browser could not be started.");
      throw new Error(TRY_AGAIN);
    }
    if (response.status === 429) {
      throw new Error(
        "Too many PDFs at once. Wait 10 seconds and try again. If it goes on, today's free limit is used up: use Preview and Print or save PDF.",
      );
    }
    const file = Buffer.from(await response.arrayBuffer());
    if (!response.ok || file.subarray(0, 5).toString("latin1") !== "%PDF-") {
      console.error(`[quotation-pdf] no PDF came back (status ${response.status}).`);
      throw new Error(TRY_AGAIN);
    }
    return { base64: file.toString("base64") };
  });

/** Public, for the PDF maker's browser: null without a valid key. */
export const getPrintQuotation = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ key: z.string().max(300) }).parse(input))
  .handler(async ({ data }): Promise<Quotation | null> => {
    const { readPrintKey } = await import("./quotation-print-key.server");
    const id = readPrintKey(data.key, process.env.SUPABASE_SERVICE_ROLE_KEY ?? "");
    if (!id) return null;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as SupabaseClient;
    const { data: found, error } = await db
      .from("patient_quotations")
      .select("quotation_number, document")
      .eq("id", id)
      .maybeSingle();
    if (error || !found) return null;
    const row = found as Row;
    const draft = quotationDraftSchema.parse(row.document);
    const photos = await loadPhotos(
      db,
      [...new Set(draft.hospitals.map((h) => h.id))],
      doctorPhotoPaths(draft),
    );
    return toQuotation(draft, row.quotation_number as string, photos);
  });

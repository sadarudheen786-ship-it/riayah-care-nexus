import type { SupabaseClient } from "@supabase/supabase-js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadPageHospitals, readFormState } from "@/lib/opinion.server";
import { OpinionPage } from "./OpinionPage.server";

export async function renderOpinionPage(url: URL): Promise<string> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as unknown as SupabaseClient;
  const missing = (part: string) => () => {
    console.error(`[opinion] the page is shown without ${part}.`);
    return null;
  };
  // Whatever fails, the page still opens with its WhatsApp button.
  const [hospitals, state] = await Promise.all([
    loadPageHospitals(admin).catch(missing("the hospitals")),
    readFormState(admin).catch(missing("the form")),
  ]);
  const page = createElement(OpinionPage, {
    url,
    language: url.searchParams.get("lang") === "en" ? "en" : "ar",
    hospitals: hospitals ?? [],
    form: state?.form ?? null,
  });
  return `<!DOCTYPE html>${renderToStaticMarkup(page)}`;
}

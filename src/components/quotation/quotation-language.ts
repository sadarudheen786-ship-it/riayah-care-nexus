import { createContext, useContext } from "react";
import type { QuotationLanguage } from "@/lib/quotation";

/** The language that leads on every line of the quotation; the other one supports it. */
export const LeadLanguage = createContext<QuotationLanguage>("en");

/** Both languages in reading order, the leading one first. */
export function useLanguageOrder(): [QuotationLanguage, QuotationLanguage] {
  return useContext(LeadLanguage) === "ar" ? ["ar", "en"] : ["en", "ar"];
}

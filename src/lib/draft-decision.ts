/** What a person decides about a drafted message, as the server functions take it. */

import { z } from "zod";

const message = z
  .string()
  .trim()
  .min(1, "The message is empty.")
  .max(4000, "WhatsApp takes up to 4,000 characters in one message. Shorten it.");

export const draftDecision = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("send"), text: message }),
  z.object({ kind: z.literal("phone"), text: message }),
  z.object({ kind: z.literal("skip") }),
]);

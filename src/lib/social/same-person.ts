/** Finds the phone numbers in what a patient wrote, to suggest a lead they may have already. */

const DIGITS: Record<string, string> = Object.fromEntries(
  ["٠١٢٣٤٥٦٧٨٩", "۰۱۲۳۴۵۶۷۸۹"].flatMap((row) => [...row].map((d, i) => [d, String(i)])),
);

/** The last 8 or 9 digits of each number: Oman, Qatar, Kuwait and Bahrain have only 8. */
export function phoneKeys(texts: readonly unknown[]): string[] {
  const keys = new Set<string>();
  for (const text of texts) {
    if (typeof text !== "string") continue;
    const plain = text.replace(/[٠-٩۰-۹]/g, (d) => DIGITS[d]);
    for (const [found] of plain.matchAll(/\+?\d(?:[ \-()]?\d){7,14}(?!\d)/g)) {
      const digits = found.replace(/\D/g, "").replace(/^0+/, "");
      // Without the country code an 8-digit number is whole; a longer one ends the same.
      if (digits.length >= 8) keys.add(digits.slice(-Math.min(9, digits.length)));
      if (/^(968|974|965|973)\d{8}$/.test(digits)) keys.add(digits.slice(-8));
    }
  }
  return [...keys];
}

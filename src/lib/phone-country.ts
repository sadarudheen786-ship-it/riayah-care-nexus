/**
 * Guesses a country from an international phone number's calling code, for
 * display only. A phone code is not proof of where the patient lives (expats
 * keep home numbers), so callers label the result "from phone" and never save it
 * as the patient's country of residence.
 */

const CALLING_CODES: Array<[string, string]> = [
  // Longest codes first so "968" wins over "9".
  ["971", "UAE"],
  ["966", "Saudi Arabia"],
  ["968", "Oman"],
  ["965", "Kuwait"],
  ["974", "Qatar"],
  ["973", "Bahrain"],
  ["967", "Yemen"],
  ["964", "Iraq"],
  ["962", "Jordan"],
  ["961", "Lebanon"],
  ["963", "Syria"],
  ["249", "Sudan"],
  ["218", "Libya"],
  ["212", "Morocco"],
  ["213", "Algeria"],
  ["216", "Tunisia"],
  ["252", "Somalia"],
  ["880", "Bangladesh"],
  ["977", "Nepal"],
  ["94", "Sri Lanka"],
  ["92", "Pakistan"],
  ["93", "Afghanistan"],
  ["98", "Iran"],
  ["20", "Egypt"],
  ["91", "India"],
  ["44", "United Kingdom"],
  ["1", "USA / Canada"],
];

/** Digits only, without a leading "+" or "00" international prefix. */
function internationalDigits(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.startsWith("00") ? digits.slice(2) : digits;
}

/** The country for a phone number's calling code, or null when unknown or too short. */
export function countryFromPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = internationalDigits(phone);
  if (digits.length < 8) return null;
  const match = CALLING_CODES.find(([code]) => digits.startsWith(code));
  return match ? match[1] : null;
}

/** How the national part of a number is grouped, by calling code: [national length, group sizes]. */
const GROUPING: Record<string, [number, number[]]> = {
  "91": [10, [5, 5]],
  "971": [9, [2, 3, 4]],
  "966": [9, [2, 3, 4]],
  "968": [8, [4, 4]],
  "965": [8, [4, 4]],
  "974": [8, [4, 4]],
  "973": [8, [4, 4]],
  "20": [10, [2, 4, 4]],
  "92": [10, [3, 7]],
  "44": [10, [4, 6]],
  "1": [10, [3, 3, 4]],
};

/**
 * A phone number in international format for display, e.g. "+91 98765 43210".
 * Numbers with an unknown calling code keep their digits behind a "+"; numbers
 * too short to be international are shown as stored.
 */
export function formatPhoneInternational(phone: string | null | undefined): string | null {
  const raw = phone?.trim();
  if (!raw) return null;
  const digits = internationalDigits(raw);
  if (digits.length < 8) return raw;
  const match = CALLING_CODES.find(([code]) => digits.startsWith(code));
  if (!match) return `+${digits}`;
  const code = match[0];
  const national = digits.slice(code.length);
  const grouping = GROUPING[code];
  if (!grouping || grouping[0] !== national.length) {
    // Unknown length for this country: group in threes, last group up to four.
    const groups = national.match(/.{1,3}/g) ?? [national];
    if (groups.length > 1 && groups[groups.length - 1].length === 1) {
      groups[groups.length - 2] += groups.pop();
    }
    return `+${code} ${groups.join(" ")}`;
  }
  const parts: string[] = [];
  let at = 0;
  for (const size of grouping[1]) {
    parts.push(national.slice(at, at + size));
    at += size;
  }
  return `+${code} ${parts.join(" ")}`;
}

/**
 * The Lead ID staff see and quote: the case number when the database has one,
 * otherwise a short code made from the case id (e.g. RC-588459E6).
 */
export function leadDisplayId(caseNumber: string | null | undefined, caseId: string): string {
  const number = caseNumber?.trim();
  if (number) return number;
  return `RC-${caseId.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

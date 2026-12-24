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

/**
 * The Lead ID staff see and quote: the case number when the database has one,
 * otherwise a short code made from the case id (e.g. RC-588459E6).
 */
export function leadDisplayId(caseNumber: string | null | undefined, caseId: string): string {
  const number = caseNumber?.trim();
  if (number) return number;
  return `RC-${caseId.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

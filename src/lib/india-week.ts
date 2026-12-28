/** Days and weeks in India time. A week runs from Monday to Sunday. */

import { indiaDayRange } from "./command-center";

const DAY_MS = 24 * 3_600_000;
const noon = (date: string) => Date.parse(`${date}T12:00:00Z`);

/** "2026-12-28" plus a number of days. */
export function addDays(date: string, days: number): string {
  return new Date(noon(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The date in India of a moment. */
export const indiaDate = (at: Date | string) => indiaDayRange(new Date(at)).date;

/** The Monday of a date's week. */
export function weekStart(date: string): string {
  return addDays(date, -((new Date(noon(date)).getUTCDay() + 6) % 7));
}

/** When a day in India begins, as a moment. */
export const indiaDayStart = (date: string) =>
  new Date(Date.parse(`${date}T00:00:00+05:30`)).toISOString();

/** Monday from `hour`:00 India time until the end of that day. */
export function isMondayFrom(now: Date, hour: number): boolean {
  const date = indiaDate(now);
  return (
    weekStart(date) === date && now.getTime() >= Date.parse(indiaDayStart(date)) + hour * 3_600_000
  );
}

/** "28 Dec" */
export const shortDate = (date: string) =>
  new Date(noon(date)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

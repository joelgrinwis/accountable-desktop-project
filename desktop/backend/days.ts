/** Days are "YYYY-MM-DD" text, as the database keeps them, so no time zone can move one. */

const MS_PER_DAY = 86_400_000;
export const FIRST_DAY = "0001-01-01";
export const LAST_DAY = "9999-12-31";

function utc(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

export function toDate(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return utc(year!, month!, date!);
}

export function formatDay(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

/** The day some days on, or the calendar's last day if that would pass it. */
export function addDays(day: string, days: number): string {
  const moved = new Date(toDate(day).getTime() + days * MS_PER_DAY);
  if (moved.getUTCFullYear() > 9999) return LAST_DAY;
  if (moved.getUTCFullYear() < 1) return FIRST_DAY;
  return formatDay(moved);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toDate(to).getTime() - toDate(from).getTime()) / MS_PER_DAY);
}

export function isRealDay(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const year = Number(match[1]);
  return year >= 1 && formatDay(toDate(text)) === text;
}

export function lastDayOfMonth(year: number, month: number): number {
  return utc(year, month + 1, 0).getUTCDate();
}

/** The stored form of a moment: UTC, no zone, such as "2026-10-31 15:00:00.000000". */
export function storedTime(moment: Date): string {
  return moment.toISOString().replace("T", " ").replace("Z", "000").slice(0, 26);
}

/** A stored moment as a reply sends it, such as "2026-10-31T15:00:00Z". */
export function replyTime(stored: string): string {
  const [day, time] = stored.split(" ");
  const [clock, fraction = ""] = time!.split(".");
  const micro = fraction.replace(/0+$/, "");
  return `${day}T${clock}${micro ? `.${micro.padEnd(6, "0")}` : ""}Z`;
}

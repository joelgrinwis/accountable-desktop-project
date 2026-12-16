/** Days are "YYYY-MM-DD" and times are UTC, as the database keeps them. */

const pad = (value: number, size = 2) => String(value).padStart(size, "0");

export function parseDay(day: string): Date {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date));
}

export function formatDay(date: Date): string {
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function addDays(day: string, days: number): string {
  const date = parseDay(day);
  date.setUTCDate(date.getUTCDate() + days);
  return formatDay(date);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The day `months` months on, on the given day of the month, or the same day if none is given, never past the month's end. */
export function addMonths(day: string, months: number, dayOfMonth?: number): string {
  const date = parseDay(day);
  const index = date.getUTCFullYear() * 12 + date.getUTCMonth() + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const wanted = dayOfMonth ?? date.getUTCDate();
  return `${pad(year, 4)}-${pad(month)}-${pad(Math.min(wanted, daysInMonth(year, month)))}`;
}

/** A time as the database keeps it, such as "2026-10-31 09:48:00.000000". */
export function formatTime(time: Date): string {
  const iso = time.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)}.${pad(time.getUTCMilliseconds(), 3)}000`;
}

/** A working-hours time on a day of the computer's time zone, varied by number, in UTC. The hour repeats every 8 numbers. */
export function moment(day: string, number: number): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const local = new Date(year, month - 1, date, 9 + ((number * 5) % 8), (number * 17) % 60);
  return formatTime(local);
}

/** The day a UTC time falls on in the computer's zone... as stored times are UTC, this is the UTC day. */
export function dayOf(time: string): string {
  return time.slice(0, 10);
}

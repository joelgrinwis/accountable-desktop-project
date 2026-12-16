import { added, addDays, changed, type Values } from "./common.js";

/** A working-hours time on a local day, in UTC, varied by number (the Python sample's moment()). */
export function moment(day: string, number: number): Date {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, date, 9 + ((number * 5) % 8), (number * 17) % 60);
}

/** Added by the one user, and for one record in every few, changed since. */
export function putDownTo(number: number, addedAt: Date, today: string, every: number): Values {
  if (number % every !== 1) return added(addedAt);
  const changedOn = addDays(today, -(3 + ((number * 7) % 90)));
  return { ...added(addedAt), ...changed(moment(changedOn, number)) };
}

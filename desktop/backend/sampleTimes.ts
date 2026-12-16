/** What every area's sample data shares: the time a sample record was put down at. */
import { addDays } from "./dates.js";

/** A working-hours time on a local day, as the UTC moment it is, varied by number. */
export function moment(day: string, number: number): Date {
  const [year, month, date] = day.split("-").map(Number);
  const local = new Date(0);
  local.setFullYear(year!, month! - 1, date!);
  local.setHours(9 + ((number * 5) % 8), (number * 17) % 60, 0, 0);
  return local;
}

export type SampleTimes = { createdAt: Date; updatedAt: Date };

/** Added at one time, and for one record in every few, last changed some days before today. */
export function putDownTo(number: number, addedAt: Date, today: string, every: number): SampleTimes {
  if (number % every !== 1) return { createdAt: addedAt, updatedAt: addedAt };
  const changedOn = addDays(today, -(3 + ((number * 7) % 90)));
  return { createdAt: addedAt, updatedAt: moment(changedOn, number) };
}

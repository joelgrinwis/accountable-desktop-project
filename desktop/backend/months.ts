import { lastDayOfMonth } from "./dates.js";

/** The months every area's charts by month show: the last 12, ending with this one, and the 3 the forecast adds. */
export const COUNT = 12;
export const FORECAST = 3;
const LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type Month = { key: string; label: string; year: number; firstDay: string; lastDay: string };

export function monthKey(day: string): string {
  return day.slice(0, 7);
}

function counted(day: string): number {
  return Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
}

function monthOf(count: number): Month {
  const year = Math.floor(count / 12);
  const month = count % 12;
  const key = `${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}`;
  return {
    key,
    label: LABELS[month]!,
    year,
    firstDay: `${key}-01`,
    lastDay: `${key}-${String(lastDayOfMonth(year, month + 1)).padStart(2, "0")}`,
  };
}

function keyCount(key: string): number {
  return counted(`${key}-01`);
}

/** Oldest first, ending with today's month. */
export function lastMonths(today: string, count = COUNT): Month[] {
  const now = counted(today);
  return Array.from({ length: count }, (_, index) => monthOf(now - (count - 1 - index)));
}

/** The months after today's, oldest first. */
export function nextMonths(today: string, count = FORECAST): Month[] {
  const now = counted(today);
  return Array.from({ length: count }, (_, index) => monthOf(now + 1 + index));
}

/** How many months from one key to another, both included. */
export function countBetween(first: string, last: string): number {
  return keyCount(last) - keyCount(first) + 1;
}

export function between(first: string, last: string): Month[] {
  return Array.from({ length: countBetween(first, last) }, (_, index) => monthOf(keyCount(first) + index));
}

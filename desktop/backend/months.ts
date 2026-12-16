export const COUNT = 12;
export const FORECAST = 3;
const LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type Month = { key: string; label: string; year: number };

export function monthKey(day: string): string {
  return day.slice(0, 7);
}

const counted = (day: string): number => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

function month(count: number): Month {
  const year = Math.floor(count / 12);
  const index = count % 12;
  return { key: `${year}-${String(index + 1).padStart(2, "0")}`, label: LABELS[index]!, year };
}

/** Oldest first, ending with today's month, across the turn of a year. */
export function lastMonths(today: string, count = COUNT): Month[] {
  const now = counted(today);
  return Array.from({ length: count }, (_, index) => month(now - (count - 1 - index)));
}

export function nextMonths(today: string, count = FORECAST): Month[] {
  const now = counted(today);
  return Array.from({ length: count }, (_, index) => month(now + index + 1));
}

export const firstDay = (m: Month): string => `${m.key}-01`;

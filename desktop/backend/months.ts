const LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTH_COUNT = 12;
export const FORECAST = 3;

export type Month = { key: string; label: string; year: number };

/** Months since the start of year 0, so adding and taking away crosses the turn of a year. */
const counted = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

function monthOf(count: number): Month {
  const year = Math.floor(count / 12);
  const month = count % 12;
  return { key: `${year}-${String(month + 1).padStart(2, "0")}`, label: LABELS[month]!, year };
}

export const monthKey = (day: string) => day.slice(0, 7);

/** Oldest first, ending with today's month, across the turn of a year. */
export function lastMonths(today: string, count = MONTH_COUNT): Month[] {
  const now = counted(today);
  return Array.from({ length: count }, (_, index) => monthOf(now - (count - 1 - index)));
}

/** The months after today's, oldest first. */
export function nextMonths(today: string, count = FORECAST): Month[] {
  const now = counted(today);
  return Array.from({ length: count }, (_, index) => monthOf(now + 1 + index));
}

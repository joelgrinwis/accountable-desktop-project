import { createApp, type App } from "../app.js";
import { addDays } from "../common.js";
import { openDatabase, type Database } from "../database.js";
import type { Clock } from "../http.js";
import { fillSample } from "../sample.js";
import type { Body } from "../area-testing.js";

/** The days the sample data is seeded on in the tests: across a year's end, a leap day, month ends and the day the recordings were made. */
export const DAYS = ["2027-01-01", "2027-03-01", "2028-02-29", "2027-01-31", "2026-10-31", "2026-07-14"];

export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type Seeded = {
  today: string;
  database: Database;
  app: App;
  /** Every row of the table, in id order. */
  rows: (table: string) => Row[];
  /** What the app answers to a GET that day. */
  get: (url: string) => Promise<Body>;
};

const made = new Map<string, Seeded>();

/** A database filled with the sample data on this day, made once, since the tests only read it. */
export function seededOn(today: string, at = new Date(`${today}T12:00:00Z`)): Seeded {
  const key = `${today} ${at.toISOString()}`;
  const found = made.get(key);
  if (found) return found;
  const clock: Clock = { today: () => today, now: () => at };
  const database = openDatabase(":memory:");
  fillSample(database, clock);
  const app = createApp(database, clock);
  const seeded: Seeded = {
    today,
    database,
    app,
    rows: (table) => database.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as Row[],
    get: async (url) => (await app.request("GET", url)).body as Body,
  };
  made.set(key, seeded);
  return seeded;
}

/** The last `count` months up to the one of `today`, newest first, as YYYY-MM. */
export function monthsBack(today: string, count: number): string[] {
  const index = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1;
  return Array.from({ length: count }, (_, back) => {
    const at = index - back;
    return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`;
  });
}

export const monthOf = (day: string) => day.slice(0, 7);
/** The day a stored moment falls on, in the time zone the tests fix (UTC). */
export const dayOf = (at: string) => String(at).slice(0, 10);
export { addDays };

export function count<T>(items: Iterable<T>, by: (item: T) => string): Record<string, number> {
  const found: Record<string, number> = {};
  for (const item of items) found[by(item)] = (found[by(item)] ?? 0) + 1;
  return found;
}

/** The first move of a deal into a stage. */
export function firstMove(seeded: Seeded, dealId: number, stage: string): Row {
  const moves = seeded.rows("stage_changes").filter((row) => row.deal_id === dealId && row.to_stage === stage);
  return moves.reduce((first, row) => (row.changed_at < first.changed_at ? row : first));
}

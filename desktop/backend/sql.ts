import type { Database } from "./database.js";

type Param = string | number | bigint | null;
export type Row = Record<string, string | number | bigint | null>;

export function all<T = Row>(database: Database, sql: string, ...params: Param[]): T[] {
  return database.prepare(sql).all(...params) as T[];
}

export function get<T = Row>(database: Database, sql: string, ...params: Param[]): T | undefined {
  return database.prepare(sql).get(...params) as T | undefined;
}

/** Like all(), with every whole number a bigint, for sums that can pass what a number holds exactly. */
export function allBig(database: Database, sql: string, ...params: Param[]): Record<string, string | bigint | null>[] {
  const statement = database.prepare(sql);
  statement.setReadBigInts(true);
  return statement.all(...params) as Record<string, string | bigint | null>[];
}

export function run(database: Database, sql: string, ...params: Param[]): { id: number } {
  const result = database.prepare(sql).run(...params);
  return { id: Number(result.lastInsertRowid) };
}

/** Marks for a list of values, such as "?, ?, ?". */
export function marks(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

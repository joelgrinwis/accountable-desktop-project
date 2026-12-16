import { existsSync } from "node:fs";

import { type App, createApp } from "./app.js";
import { type Database, openDatabase } from "./database.js";
import { formatDay } from "./dates.js";
import type { Clock } from "./http.js";
import { fillSample } from "./sample.js";

/** The real clock: today is the day on the computer, in its own time zone. */
export const SYSTEM_CLOCK: Clock = {
  today: () => {
    const now = new Date();
    return formatDay(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
  },
  now: () => new Date(),
};

export type Running = { app: App; database: Database };

/** Opens the data file, and fills it with the sample data if it is a new one. */
export function startBackend(file: string, clock: Clock = SYSTEM_CLOCK): Running {
  const isNew = file === ":memory:" || !existsSync(file);
  const database = openDatabase(file);
  if (isNew) fillSample(database, clock);
  return { app: createApp(database, clock), database };
}

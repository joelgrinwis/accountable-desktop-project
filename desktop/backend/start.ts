import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";

import { type App, createApp } from "./app.js";
import { type Database, inTransaction, openDatabase } from "./database.js";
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

/**
 * A new file is built beside the real one and moved into place once it is full, so a start that stops partway
 * leaves no half-built file for the next start to take for the real one.
 */
function buildNewFile(file: string, clock: Clock): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const building = path.join(path.dirname(file), `${path.basename(file, path.extname(file))}.building.db`);
  rmSync(building, { force: true });
  const database = openDatabase(building);
  try {
    // One transaction, so filling is quick and a start that fails partway leaves nothing.
    inTransaction(database, () => fillSample(database, clock));
    database.close();
  } catch (error) {
    database.close();
    rmSync(building, { force: true });
    throw error;
  }
  renameSync(building, file);
}

/** Opens the data file, and fills it with the sample data if it is a new one. */
export function startBackend(file: string, clock: Clock = SYSTEM_CLOCK): Running {
  if (file === ":memory:") {
    const database = openDatabase(file);
    fillSample(database, clock);
    return { app: createApp(database, clock), database };
  }
  if (!existsSync(file)) buildNewFile(file, clock);
  const database = openDatabase(file);
  return { app: createApp(database, clock), database };
}

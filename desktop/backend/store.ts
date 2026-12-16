import { openDatabase, type Database } from "./database.js";
import { createApp, type App } from "./app.js";
import type { Clock } from "./http.js";
import { startAgain, type DataStart } from "./restart.js";
import { fillSample } from "./sample.js";
import { inTransaction } from "./database.js";

/** The computer's own date and time. */
export const SYSTEM_CLOCK: Clock = {
  today: () => {
    const now = new Date();
    const pad = (number: number) => String(number).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  },
  now: () => new Date(),
};

export type Store = {
  database: Database;
  app: App;
  startAgain: (kind: DataStart) => void;
};

/** Opens the app's SQLite file. A new file starts with the sample data, as the first start of the app does. */
export function openStore(file: string, clock: Clock = SYSTEM_CLOCK): Store {
  const database = openDatabase(file);
  const isNew = database.prepare("SELECT 1 FROM users LIMIT 1").get() === undefined;
  if (isNew) inTransaction(database, () => fillSample(database, clock));
  return {
    database,
    app: createApp(database, clock),
    startAgain: (kind) => startAgain(database, kind, clock),
  };
}

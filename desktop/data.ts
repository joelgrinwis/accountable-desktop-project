import { SYSTEM_CLOCK } from "./backend/start.js";
import type { Database } from "./backend/database.js";
import { startAgain, type DataStart } from "./backend/restart.js";

export type { DataStart };
export type DataActions = Record<DataStart, () => Promise<void>>;

/** What the menu's "start again" and "start empty" do to the app's data file. */
export function createDataActions(database: () => Database): DataActions {
  return {
    sample: async () => startAgain(database(), "sample", SYSTEM_CLOCK),
    empty: async () => startAgain(database(), "empty", SYSTEM_CLOCK),
  };
}

import { app } from "electron";
import path from "node:path";

import { openStore, type Store } from "./backend/store.js";
import type { DataStart } from "./backend/restart.js";

export type { DataStart };
export type DataActions = Record<DataStart, () => Promise<void>>;

let opened: Store | undefined;

/** The app's data, in its SQLite file in the usual folder for app data, opened the first time it's asked for. */
export function store(): Store {
  opened ??= openStore(path.join(app.getPath("userData"), "accountable.db"));
  return opened;
}

/** What the menu's "start again" and "start empty" do to the data. */
export const dataActions: DataActions = {
  sample: async () => store().startAgain("sample"),
  empty: async () => store().startAgain("empty"),
};

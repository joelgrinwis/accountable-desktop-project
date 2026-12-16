/**
 * What the menu's "start again" and "start empty" do to the data. The SQLite backend
 * (built in its own change) fills these in; until then there is no data to change.
 */
export type DataStart = "sample" | "empty";

export type DataActions = Record<DataStart, () => Promise<void>>;

async function notBuilt(): Promise<void> {
  throw new Error("The database isn't built into the app yet.");
}

export const dataActions: DataActions = { sample: notBuilt, empty: notBuilt };

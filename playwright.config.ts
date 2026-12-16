import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "@playwright/test";

const root = path.dirname(fileURLToPath(import.meta.url));
const database = process.env.ACCOUNTABLE_DB;

// scripts/test.mjs picks the path once and passes it down. A wrong one here
// would wipe real records when a test resets the database.
if (!database) {
  throw new Error(
    "ACCOUNTABLE_DB isn't set. Run the tests with npm test, or chosen end-to-end tests with npm run e2e.",
  );
}
const fromData = path.relative(path.join(root, "data"), path.resolve(database));
if (!fromData.startsWith("..") && !path.isAbsolute(fromData)) {
  throw new Error(`Refusing to run against ${database}: that's where real data lives.`);
}
// The slot holds this run's ports, apart from any other run on this computer, for as long as scripts/test.mjs runs.
if (!process.env.ACCOUNTABLE_TEST_SLOT) {
  throw new Error(
    "ACCOUNTABLE_TEST_SLOT isn't set. Run the tests with npm test, or chosen end-to-end tests with npm run e2e.",
  );
}

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.spec.ts",
  workers: Number(process.env.ACCOUNTABLE_TEST_WORKERS ?? 1),
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  timeout: 30_000,
  reporter: [
    ["list"],
    ["json", { outputFile: process.env.ACCOUNTABLE_E2E_REPORT }],
    // Kept after the run, with a screenshot of each failure. CI uploads it when a check fails.
    ["html", { outputFolder: process.env.ACCOUNTABLE_E2E_HTML, open: "never" }],
  ],
  outputDir: path.join(path.dirname(database), "playwright-results"),
  projects: [
    { name: "main", testIgnore: "stress.spec.ts" },
    // Timings only mean something on a quiet machine, so scripts/test.mjs runs these last and alone.
    { name: "speed", testMatch: "stress.spec.ts", fullyParallel: false },
  ],
  use: {
    viewport: { width: 1440, height: 900 },
    trace: "off",
  },
});

import type { Database } from "./database.js";
import type { Clock } from "./http.js";
import { USER } from "./app.js";
import { fillCrmSample } from "./crm/sample.js";
import { fillBillsSample } from "./bills/sample.js";
import { fillCompanySample } from "./company/sample.js";
import { fillProductSample } from "./products/sample.js";
import { fillQuoteSample } from "./quotes/sample.js";
import { fillInvoiceSample } from "./invoices/sample.js";

/** Each area's sample data, in the order the Python backend put it in: later areas point at earlier ones. */
const AREA_SAMPLES: ((database: Database, clock: Clock) => void)[] = [
  fillCrmSample,
  fillProductSample,
  fillBillsSample,
  fillCompanySample,
  fillQuoteSample,
  fillInvoiceSample,
];

/** The one user, so every record has someone who added it. */
export function addUser(database: Database, now: Date): void {
  const at = now.toISOString().slice(0, 19).replace("T", " ");
  database
    .prepare("INSERT OR IGNORE INTO users (id, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run(USER.id, USER.name, USER.email, at, at);
}

/** Fills a new database with the sample data, dated from today. */
export function fillSample(database: Database, clock: Clock): void {
  addUser(database, clock.now());
  for (const fill of AREA_SAMPLES) fill(database, clock);
}

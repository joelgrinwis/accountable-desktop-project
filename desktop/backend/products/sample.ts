import type { Database } from "../database.js";
import { addDays, changed, insert } from "../common.js";
import type { Clock } from "../http.js";
import { moment, putDownTo } from "../sample-time.js";
import { nameKey } from "./routes.js";

// name, unit price in cents, description, whether it's archived
const PRODUCTS: [string, number, string | null, boolean][] = [
  ["Standard license, per user per year", 48000, "One named user, with every module and updates.", false],
  ["Group-wide license, per site per year", 960000, "Unlimited users at one site.", false],
  ["Extra user seat, per month", 4950, "For seasonal staff, billed monthly on top of a license.", false],
  ["Annual support plan", 360000, "Email and phone support on weekdays, 9 to 5.", false],
  [
    "Premium support plan",
    780000,
    "Phone support around the clock, with a four-hour response.\nA named account manager and a yearly review.",
    false,
  ],
  ["Training day, on site", 125000, "Up to 12 people, at the customer's site. Travel is extra.", false],
  ["Training day, remote", 85000, "Up to 12 people, over video, in two half days.", false],
  ["Data migration, per system", 450000, "Moving the records from one old system, checked line by line.", false],
  ["Setup and configuration", 240000, null, false],
  ["Front desk kiosk", 114999, "A touch screen kiosk for check-ins, with a stand.", false],
  ["Label printer", 28995, "Thermal printer for shelf and parcel labels.", true],
  ["Phone system starter pack", 199000, "Six desk phones and a year of calls.", true],
];

const ADDED_DAYS_AGO = 300;

export function fillProductSample(database: Database, clock: Clock): void {
  const today = clock.today();
  for (const [number, [name, cents, description, archived]] of PRODUCTS.entries()) {
    const addedAt = moment(addDays(today, -(ADDED_DAYS_AGO - number * 20)), number);
    const authorship = putDownTo(number, addedAt, today, 3);
    if (archived) Object.assign(authorship, changed(moment(addDays(today, -(10 + number)), number + 1)));
    insert(database, "products", {
      name,
      name_key: nameKey(name),
      description,
      unit_price_cents: cents,
      active: archived ? 0 : 1,
      ...authorship,
    });
  }
}

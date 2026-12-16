/**
 * The sample suppliers and their bills, dated from a given day so a fresh copy always looks current.
 *
 * Six suppliers are added for the bills, and four of the CRM's customers send bills too. The CRM's
 * sample data goes in first, because these point at its organizations. Every bill is due 30 days after its
 * bill date. One due today or later is unpaid, and one due before today was paid a few days before its due
 * date, apart from nine left overdue.
 */
import { USER } from "../app.js";
import { billAdded, billPaid } from "../books/post.js";
import type { Database } from "../database.js";
import { addDays, storedTime } from "../days.js";
import type { Clock } from "../http.js";
import { lastMonths } from "../chartMonths.js";
import { moment, putDownTo } from "../sampleTimes.js";
import { all, run } from "../sql.js";
import { DUE_AFTER } from "./routes.js";
import { billNumberKey, type Category } from "./tables.js";

// name, website slug, industry, notes. None has contacts or deals.
export const SUPPLIERS: [string, string, string, string][] = [
  ["Kingsgate Properties", "kingsgate", "Real estate", "Our office landlord, at 48 Orchard Row."],
  ["Cloudline Hosting", "cloudline", "Software", "Hosting for our servers and backups, billed by use."],
  [
    "Northwind Software",
    "northwind",
    "Software",
    "The office software we use: a monthly subscription and a yearly license.",
  ],
  ["Fieldstone Development", "fieldstone", "Professional services", "Contract developers, billed monthly by the hour."],
  ["Wayfarer Travel", "wayfarer", "Travel", "Our travel agent, for trips to customers."],
  ["Signalbox Marketing", "signalbox", "Marketing", "Online ads, and our stand at the trade show."],
];

// The CRM's customers that also send us bills.
const CUSTOMERS = ["Saltmarsh Studio", "Ironwood Joinery", "Marlowe Insurance", "Stonebridge Accounting"];

// Each supplier numbers its bills its own way, counting up from here.
const NUMBERING: Record<string, [(count: number) => string, number]> = {
  "Kingsgate Properties": [(n) => `KP-${n}`, 2601],
  "Cloudline Hosting": [(n) => `CLH-${String(n).padStart(6, "0")}`, 4410],
  "Northwind Software": [(n) => `NS-${n}`, 10471],
  "Fieldstone Development": [(n) => `FD-${String(n).padStart(4, "0")}`, 318],
  "Wayfarer Travel": [(n) => `WT${n}`, 77120],
  "Signalbox Marketing": [(n) => `SB-${n}`, 1290],
  "Saltmarsh Studio": [(n) => `SS-${String(n).padStart(4, "0")}`, 141],
  "Ironwood Joinery": [(n) => `IJ-${n}`, 5530],
  "Marlowe Insurance": [(n) => `POL-${n}`, 88301],
  "Stonebridge Accounting": [(n) => `SA-${String(n).padStart(4, "0")}`, 2210],
};

// Hosting rises with use, oldest month first.
const HOSTING = [38000, 38650, 39120, 39800, 40240, 41075, 41630, 42310, 43085, 43900, 44720, 46000];
// A contractor's month of hours, oldest first.
const CONTRACTOR = [212500, 230000, 245000, 298750, 320000, 365000, 484500, 620000, 736250, 790000, 857500, 903750];
// Days before the seeding day, amount and tax in cents, and where to. Most carry tax.
const TRIPS: [number, number, number, string][] = [
  [5, 48000, 4260, "Train and hotel, visit to Lantern Hotels"],
  [18, 126500, 11227, "Flights and two nights, Kestrel Freight's depot"],
  [42, 214000, 18993, "Flights and three nights, Tallgrass Foods"],
  [61, 32000, 0, "Train, visit to Northlight Dental"],
  [83, 89500, 7943, "Flights, Brightwater Solar"],
  [104, 157000, 13934, "Flights and hotel, Summit Trail Outfitters"],
  [130, 240000, 21300, "Flights and four nights, Juniper Health"],
  [152, 41250, 0, "Train, visit to Harbor & Pine"],
  [176, 98000, 8698, "Flights, Oakhaven Care"],
  [199, 132500, 11759, "Flights and hotel, Willow Creek Schools"],
  [223, 67500, 5991, "Hotel, Fernhill Veterinary"],
  [251, 185000, 16419, "Flights and three nights, Lantern Hotels"],
  [287, 54000, 0, "Train and hotel, Copperline Electric"],
  [330, 112000, 9940, "Flights, Greyfriars Property"],
];
// The trips left overdue, which are due 12, 31, 74 and 100 days ago.
const OVERDUE_TRIP_DAYS = new Set([42, 61, 104, 130]);
// Online ads, in 9 of the 12 months: one dated from the seeding day and left overdue, and the rest on the
// 20th, with their months back.
const OVERDUE_ADS = [36, 195000] as const;
const ADS: [number, number][] = [
  [11, 150000],
  [10, 175000],
  [9, 210000],
  [8, 185000],
  [6, 240000],
  [5, 300000],
  [4, 265000],
  [3, 225000],
];

type SampleBill = {
  supplier: string;
  category: Category;
  billDate: string;
  amountCents: number;
  taxCents: number;
  notes: string | null;
  leftOverdue: boolean;
};

function bill(
  supplier: string,
  category: Category,
  billDate: string,
  amountCents: number,
  taxCents = 0,
  notes: string | null = null,
  leftOverdue = false,
): SampleBill {
  return { supplier, category, billDate, amountCents, taxCents, notes, leftOverdue };
}

/** That day of a month before this one. Every sample day is the 28th or sooner, so every month has it. */
export function onDay(today: string, monthsBack: number, day: number): string {
  const index = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1 - monthsBack;
  const year = String(Math.floor(index / 12)).padStart(4, "0");
  return `${year}-${String((index % 12) + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The last 12 of this day of the month, oldest first, none of them after today. */
export function lastTwelve(today: string, day: number): string[] {
  const latest = Number(today.slice(8, 10)) >= day ? 0 : 1;
  return Array.from({ length: 12 }, (_, index) => onDay(today, latest + 11 - index, day));
}

function monthly(today: string): SampleBill[] {
  const first = lastTwelve(today, 1);
  return [
    ...first.map((day) => bill("Kingsgate Properties", "office", day, 450000, 0, "Office rent, Suite 210")),
    ...first.map((day, index) => bill("Cloudline Hosting", "software", day, HOSTING[index]!)),
    ...lastTwelve(today, 3).map((day) =>
      bill("Northwind Software", "software", day, 124000, 11005, "Subscription, 25 seats"),
    ),
    ...lastTwelve(today, 28).map((day, index) =>
      bill("Fieldstone Development", "contractors", day, CONTRACTOR[index]!, 0, "Development work, billed by the hour"),
    ),
  ];
}

function quarterly(today: string): SampleBill[] {
  return [
    ...[11, 8, 5, 2].map((back) =>
      bill("Kingsgate Properties", "office", onDay(today, back, 15), 65000, 5769, "Quarterly deep clean"),
    ),
    ...[10, 7, 4, 1].map((back) =>
      bill("Stonebridge Accounting", "other", onDay(today, back, 10), 180000, 15975, "Quarterly accounts"),
    ),
  ];
}

function oneOffs(today: string): SampleBill[] {
  const ago = (days: number) => addDays(today, -days);
  return [
    bill("Marlowe Insurance", "other", ago(150), 640000, 0, "Yearly business insurance"),
    bill("Ironwood Joinery", "office", ago(110), 790000, 70113, "Desks and shelving for the office"),
    bill("Saltmarsh Studio", "marketing", ago(240), 285000, 0, "Brochure design"),
    bill("Northwind Software", "software", ago(212), 960000, 85200, "Yearly license renewal", true),
    bill("Signalbox Marketing", "marketing", ago(110), 1250000, 110938, "Stand at the trade show", true),
    bill("Saltmarsh Studio", "marketing", ago(75), 285000, 0, "Brochure design, second edition", true),
  ];
}

function trips(today: string): SampleBill[] {
  return TRIPS.map(([days, cents, tax, notes]) =>
    bill("Wayfarer Travel", "travel", addDays(today, -days), cents, tax, notes, OVERDUE_TRIP_DAYS.has(days)),
  );
}

function ads(today: string): SampleBill[] {
  const [days, cents] = OVERDUE_ADS;
  return [
    ...ADS.map(([back, amount]) =>
      bill("Signalbox Marketing", "marketing", onDay(today, back, 20), amount, 0, "Online ads"),
    ),
    bill("Signalbox Marketing", "marketing", addDays(today, -days), cents, 0, "Online ads", true),
  ];
}

/** All 85, oldest first. */
export function sampleBills(today: string): SampleBill[] {
  const every = [...monthly(today), ...quarterly(today), ...oneOffs(today), ...trips(today), ...ads(today)];
  return every.sort((a, b) => (a.billDate < b.billDate ? -1 : a.billDate > b.billDate ? 1 : 0));
}

/**
 * A few days before its due date, once that's passed, and never before its bill date or after today. Nor
 * before the cash flow's first day, where the opening balance starts, so the sample data moves no cash
 * before it and the books' Cash agrees with the cash flow's.
 */
export function paidOn(sample: SampleBill, number: number, today: string): string | null {
  const due = addDays(sample.billDate, DUE_AFTER);
  if (due >= today || sample.leftOverdue) return null;
  const paid = addDays(due, -(2 + (number % 5)));
  const first = lastMonths(today)[0]!.firstDay;
  return paid > first ? paid : first;
}

/** Added a day after its bill date, or on the seeding day if that's sooner; a paid bill was last changed when it was marked paid. */
function times(number: number, billDate: string, paid: string | null, today: string) {
  const day = addDays(billDate, 1);
  const addedAt = moment(day < today ? day : today, number);
  let found = putDownTo(number, addedAt, today, 3);
  if (found.updatedAt < addedAt) found = { createdAt: addedAt, updatedAt: addedAt };
  if (paid !== null) found = { ...found, updatedAt: moment(paid, number + 1) };
  return found;
}

function addSuppliers(database: Database, today: string): Record<string, number> {
  const addedAt = moment(addDays(today, -380), 2);
  const ids: Record<string, number> = {};
  for (const [number, [name, slug, industry, notes]] of SUPPLIERS.entries()) {
    const found = putDownTo(number, addedAt, today, 3);
    ids[name] = run(
      database,
      `INSERT INTO organizations (name, website, industry, notes, created_at, updated_at, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      name,
      `https://www.${slug}.example`,
      industry,
      notes,
      storedTime(found.createdAt),
      storedTime(found.updatedAt),
      USER.id,
      USER.id,
    ).id;
  }
  return ids;
}

function customerIds(database: Database): Record<string, number> {
  const rows = all<{ id: number; name: string }>(
    database,
    `SELECT id, name FROM organizations WHERE name IN (${CUSTOMERS.map(() => "?").join(", ")})`,
    ...CUSTOMERS,
  );
  return Object.fromEntries(rows.map((row) => [row.name, row.id]));
}

export function fillBillsSample(database: Database, clock: Clock): void {
  const today = clock.today();
  const supplierIds = { ...addSuppliers(database, today), ...customerIds(database) };
  const counted: Record<string, number> = {};
  for (const [number, sample] of sampleBills(today).entries()) {
    const [format, start] = NUMBERING[sample.supplier]!;
    const count = counted[sample.supplier] ?? 0;
    counted[sample.supplier] = count + 1;
    const billNumber = format(start + count);
    const paid = paidOn(sample, number, today);
    const { createdAt, updatedAt } = times(number, sample.billDate, paid, today);
    const { id } = run(
      database,
      `INSERT INTO bills (organization_id, bill_number, bill_number_key, bill_date, due_date, amount_cents, tax_cents,
         category, notes, paid_on, created_at, updated_at, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      supplierIds[sample.supplier]!,
      billNumber,
      billNumberKey(billNumber),
      sample.billDate,
      addDays(sample.billDate, DUE_AFTER),
      sample.amountCents,
      sample.taxCents,
      sample.category,
      sample.notes,
      paid,
      storedTime(createdAt),
      storedTime(updatedAt),
      USER.id,
      USER.id,
    );
    const totalCents = sample.amountCents + sample.taxCents;
    billAdded(database, {
      billId: id,
      on: sample.billDate,
      totalCents,
      category: sample.category,
      billNumber,
      supplier: sample.supplier,
      user: USER.id,
      now: createdAt,
    });
    if (paid !== null)
      billPaid(database, { billId: id, on: paid, totalCents, billNumber, user: USER.id, now: updatedAt });
  }
}

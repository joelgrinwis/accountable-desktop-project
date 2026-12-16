/**
 * The bills routes and the Money section's figures.
 *
 * Replies never say whether a bill is overdue: the page works that out from the due date and its own
 * today, so a bill turns overdue at midnight with nobody saving it.
 */
import { inTransaction, type Database } from "../database.js";
import { addDays, replyTime, storedTime } from "../days.js";
import { USER } from "../app.js";
import { HttpError, ok, type Context, type Reply, type Router } from "../http.js";
import { lastMonths, monthKey } from "../chartMonths.js";
import { all, get, run } from "../sql.js";
import {
  CHECK_THIS_FIELD,
  isStorable,
  MAX_CENTS,
  MAX_ID,
  Problems,
  bodyObject,
  optionalText,
  pathId,
  validDay,
  wholeNumber,
} from "../validation.js";
import { registerCash, registerLabels } from "../registry.js";
import { billAdded, billChanged, billDeleted } from "./books.js";
import { BILLS_CASH } from "./cash.js";
import { billLabels } from "./labels.js";
import { CATEGORIES, billNumberKey, type Category } from "./tables.js";

export const SUPPLIER_MESSAGE = "Choose a supplier";
const BILL_NUMBER_MESSAGE = "Enter the bill number";
const MAX_BILL_NUMBER_LENGTH = 50;
const BILL_NUMBER_TOO_LONG = `Keep the bill number to ${MAX_BILL_NUMBER_LENGTH} characters or fewer`;
const NUMBER_TAKEN = "This supplier already has a bill with this number";
const DUE_BEFORE_BILL = "The due date can't be before the bill date";
const PAID_IN_FUTURE = "The paid date can't be in the future";
const PAID_BEFORE_BILL = "The paid date can't be before the bill date";
const CENTS_MESSAGE = "Enter an amount in dollars and cents, such as 49.50";

const FIELD_MESSAGES: Record<string, string> = {
  organization_id: SUPPLIER_MESSAGE,
  bill_number: BILL_NUMBER_MESSAGE,
  bill_date: "Choose a bill date",
  due_date: "Choose a due date",
  amount_cents: CENTS_MESSAGE,
  tax_cents: CENTS_MESSAGE,
  category: "Choose a category",
};

/** Fixed, not the company's payment terms, which are what our customers get. */
export const DUE_AFTER = 30;
/** The Money section's timeline runs from today to this many days on, both days included. */
const DUE_WITHIN = 30;

type Bill = {
  id: number;
  organization_id: number;
  bill_number: string;
  bill_date: string;
  due_date: string;
  amount_cents: number;
  tax_cents: number;
  category: Category;
  notes: string | null;
  paid_on: string | null;
};
type BillRow = Bill & {
  supplier_name: string;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
  created_by_name: string | null;
  created_by_email: string | null;
  updated_by_name: string | null;
  updated_by_email: string | null;
};

const SELECT = `SELECT bills.*, organizations.name AS supplier_name,
    added_by.name AS created_by_name, added_by.email AS created_by_email,
    changed_by.name AS updated_by_name, changed_by.email AS updated_by_email
  FROM bills JOIN organizations ON organizations.id = bills.organization_id
  LEFT JOIN users AS added_by ON added_by.id = bills.created_by
  LEFT JOIN users AS changed_by ON changed_by.id = bills.updated_by`;

function person(id: string | null, name: string | null, email: string | null) {
  if (id === null || email === null) return null;
  return { id, name: (name ?? "").trim() || email };
}

function summary(row: BillRow) {
  return {
    id: row.id,
    organization: { id: row.organization_id, name: row.supplier_name },
    bill_number: row.bill_number,
    bill_date: row.bill_date,
    due_date: row.due_date,
    amount_cents: row.amount_cents,
    tax_cents: row.tax_cents,
    total_cents: row.amount_cents + row.tax_cents,
    category: row.category,
    notes: row.notes,
    paid_on: row.paid_on,
  };
}

function detail(row: BillRow) {
  return {
    ...summary(row),
    created_at: replyTime(row.created_at),
    created_by: person(row.created_by, row.created_by_name, row.created_by_email),
    updated_at: replyTime(row.updated_at),
    updated_by: person(row.updated_by, row.updated_by_name, row.updated_by_email),
  };
}

function find(database: Database, id: number): BillRow {
  const row = get<BillRow>(database, `${SELECT} WHERE bills.id = ?`, id);
  if (row === undefined) throw new HttpError(404, "Bill not found");
  return row;
}

/** 30 days after the bill date, or the calendar's last day for a bill dated within 30 days of it. */
export function dueDateFor(billDate: string): string {
  return addDays(billDate, DUE_AFTER);
}

function numberTaken(database: Database, organizationId: number, number: string, billId: number | null): boolean {
  const row = get(
    database,
    "SELECT id FROM bills WHERE organization_id = ? AND bill_number_key = ? AND id != ?",
    organizationId,
    billNumberKey(number),
    billId ?? 0,
  );
  return row !== undefined;
}

function supplierProblems(database: Database, bill: Bill, billId: number | null): Record<string, string> {
  if (get(database, "SELECT id FROM organizations WHERE id = ?", bill.organization_id) === undefined) {
    return { organization_id: SUPPLIER_MESSAGE };
  }
  return numberTaken(database, bill.organization_id, bill.bill_number, billId) ? { bill_number: NUMBER_TAKEN } : {};
}

function dateProblems(bill: Bill, today: string): Record<string, string> {
  const problems: Record<string, string> = {};
  if (bill.due_date < bill.bill_date) problems.due_date = DUE_BEFORE_BILL;
  if (bill.paid_on !== null && bill.paid_on > today) problems.paid_on = PAID_IN_FUTURE;
  else if (bill.paid_on !== null && bill.paid_on < bill.bill_date) problems.paid_on = PAID_BEFORE_BILL;
  return problems;
}

/** Checks the bill as it would be after the save, so a paid date is checked against a bill date changed with it. */
function check(database: Database, bill: Bill, today: string, billId: number | null): void {
  const fields = { ...supplierProblems(database, bill, billId), ...dateProblems(bill, today) };
  if (Object.keys(fields).length > 0) throw new HttpError(422, "Check the form.", fields);
}

// What a request can say about a bill, read and checked field by field.
type Reader = (value: unknown) => unknown;
const id: Reader = (value) => wholeNumber(value, 1, MAX_ID);
const day: Reader = (value) => validDay(value);
const cents: Reader = (value) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_CENTS ? value : undefined;
const category: Reader = (value) => (CATEGORIES.includes(value as Category) ? value : undefined);

function readBillNumber(value: unknown, problems: Problems): string | undefined {
  if (typeof value !== "string") return void problems.add("bill_number", BILL_NUMBER_MESSAGE);
  const text = value.trim();
  if (!text) return void problems.add("bill_number", BILL_NUMBER_MESSAGE);
  if ([...text].length > MAX_BILL_NUMBER_LENGTH) return void problems.add("bill_number", BILL_NUMBER_TOO_LONG);
  if (!isStorable(text)) return void problems.add("bill_number", "Use plain text here");
  return text;
}

function readNotes(value: unknown, problems: Problems): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return void problems.add("notes", CHECK_THIS_FIELD);
  if (!isStorable(value)) return void problems.add("notes", "Use plain text here");
  return optionalText(value);
}

function readTextFields(
  sent: Record<string, unknown>,
  found: Record<string, unknown>,
  problems: Problems,
  required: boolean,
): void {
  if (sent.bill_number === undefined) {
    if (required) problems.add("bill_number", BILL_NUMBER_MESSAGE);
  } else {
    const number = readBillNumber(sent.bill_number, problems);
    if (number !== undefined) found.bill_number = number;
  }
  if (sent.notes !== undefined) {
    const notes = readNotes(sent.notes, problems);
    if (notes !== undefined) found.notes = notes;
  }
  if (sent.paid_on !== undefined) {
    const paid = sent.paid_on === null ? null : day(sent.paid_on);
    if (paid === undefined) problems.add("paid_on", CHECK_THIS_FIELD);
    else found.paid_on = paid;
  }
}

/** The fields of a body that were sent and are good, with each bad one reported beside its name. */
function readFields(body: unknown, problems: Problems, required: boolean): Partial<Bill> {
  const sent = bodyObject(body, problems);
  const found: Record<string, unknown> = {};
  const readers: [string, Reader, boolean][] = [
    ["organization_id", id, true],
    ["bill_date", day, true],
    ["due_date", day, false],
    ["amount_cents", cents, true],
    ["tax_cents", cents, false],
    ["category", category, true],
  ];
  for (const [name, read, mustHave] of readers) {
    const value = sent[name];
    if (value === undefined) {
      if (required && mustHave) problems.add(name, FIELD_MESSAGES[name]!);
      continue;
    }
    if (value === null && name === "due_date" && required) continue;
    const good = read(value);
    if (good === undefined) problems.add(name, FIELD_MESSAGES[name]!);
    else found[name] = good;
  }
  readTextFields(sent, found, problems, required);
  return found as Partial<Bill>;
}

function listBills(context: Context): Reply {
  const raw = context.query.get("organization_id");
  const filter = raw === null ? undefined : wholeNumber(raw, 1, MAX_ID);
  if (raw !== null && filter === undefined) {
    throw new HttpError(422, "Check the form.", { organization_id: CHECK_THIS_FIELD });
  }
  const where = filter === undefined ? "" : "WHERE bills.organization_id = ?";
  const rows = all<BillRow>(
    context.database,
    `${SELECT} ${where} ORDER BY bills.due_date, bills.id`,
    ...(filter === undefined ? [] : [filter]),
  );
  return ok(rows.map(summary));
}

function addBill(context: Context): Reply {
  const { database, clock } = context;
  const problems = new Problems();
  const fields = readFields(context.body, problems, true);
  problems.throwIfAny();
  const bill = {
    ...fields,
    tax_cents: fields.tax_cents ?? 0,
    notes: fields.notes ?? null,
    paid_on: fields.paid_on ?? null,
    due_date: fields.due_date ?? dueDateFor(fields.bill_date!),
  } as Bill;
  const now = clock.now();
  const newId = inTransaction(database, () => {
    check(database, bill, clock.today(), null);
    const at = storedTime(now);
    const { id: created } = run(
      database,
      `INSERT INTO bills (organization_id, bill_number, bill_number_key, bill_date, due_date, amount_cents,
         tax_cents, category, notes, paid_on, created_at, updated_at, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bill.organization_id,
      bill.bill_number,
      billNumberKey(bill.bill_number),
      bill.bill_date,
      bill.due_date,
      bill.amount_cents,
      bill.tax_cents,
      bill.category,
      bill.notes,
      bill.paid_on,
      at,
      at,
      USER.id,
      USER.id,
    );
    const supplier = get<{ name: string }>(
      database,
      "SELECT name FROM organizations WHERE id = ?",
      bill.organization_id,
    );
    billAdded(database, created, bill, supplier?.name ?? null, USER.id, now);
    return created;
  });
  return { status: 201, body: detail(find(database, newId)) };
}

function editBill(context: Context): Reply {
  const { database, clock } = context;
  const billId = pathId(context.params, "bill_id");
  const problems = new Problems();
  const fields = readFields(context.body, problems, false);
  problems.throwIfAny();
  const now = clock.now();
  inTransaction(database, () => {
    const current = find(database, billId);
    const altered = Object.entries(fields).filter(([name, value]) => current[name as keyof Bill] !== value);
    if (altered.length === 0) return;
    const bill = { ...current, ...Object.fromEntries(altered) } as Bill;
    check(database, bill, clock.today(), billId);
    const columns = altered.map(([name]) => `${name} = ?`);
    const values = altered.map(([, value]) => value as string | number | null);
    if (fields.bill_number !== undefined && fields.bill_number !== current.bill_number) {
      columns.push("bill_number_key = ?");
      values.push(billNumberKey(fields.bill_number));
    }
    run(
      database,
      `UPDATE bills SET ${columns.join(", ")}, updated_at = ?, updated_by = ? WHERE id = ?`,
      ...values,
      storedTime(now),
      USER.id,
      billId,
    );
    billChanged(database, billId, current, bill, USER.id, now);
  });
  return ok(detail(find(database, billId)));
}

function deleteBill(context: Context): Reply {
  const { database, clock } = context;
  const billId = pathId(context.params, "bill_id");
  inTransaction(database, () => {
    find(database, billId);
    billDeleted(database, billId, USER.id, clock.now());
    run(database, "DELETE FROM bills WHERE id = ?", billId);
  });
  return { status: 204, body: null };
}

type Owing = {
  id: number;
  supplier: string;
  bill_number: string;
  due_date: string;
  category: Category;
  total_cents: number;
};

const figure = (owing: Owing[]) => ({
  total_cents: String(owing.reduce((sum, bill) => sum + BigInt(bill.total_cents), 0n)),
  count: owing.length,
});

/** Each of the last 12 months' bills by category, in the month of their bill date, paid or not. */
export function spending(dated: { bill_date: string; category: Category; total_cents: number }[], today: string) {
  const months = lastMonths(today).map((month) => ({
    month: month.key,
    label: month.label,
    total: 0n,
    categories: Object.fromEntries(CATEGORIES.map((each) => [each, 0n])) as Record<Category, bigint>,
  }));
  const byMonth = new Map(months.map((month) => [month.month, month]));
  for (const bill of dated) {
    const month = byMonth.get(monthKey(bill.bill_date));
    if (month === undefined) continue;
    month.total += BigInt(bill.total_cents);
    month.categories[bill.category] += BigInt(bill.total_cents);
  }
  return months.map((month) => ({
    month: month.month,
    label: month.label,
    total_cents: String(month.total),
    categories: Object.fromEntries(CATEGORIES.map((each) => [each, String(month.categories[each])])),
  }));
}

function money(context: Context): Reply {
  const { database, clock } = context;
  const today = clock.today();
  const since = `${lastMonths(today)[0]!.key}-01`;
  const unpaid = all<Owing>(
    database,
    `SELECT bills.id, organizations.name AS supplier, bills.bill_number, bills.due_date, bills.category,
       bills.amount_cents + bills.tax_cents AS total_cents
     FROM bills JOIN organizations ON organizations.id = bills.organization_id
     WHERE bills.paid_on IS NULL ORDER BY bills.due_date, bills.id`,
  );
  const dated = all<{ bill_date: string; category: Category; total_cents: number }>(
    database,
    "SELECT bill_date, category, amount_cents + tax_cents AS total_cents FROM bills WHERE bill_date >= ?",
    since,
  );
  const last = addDays(today, DUE_WITHIN);
  const due = unpaid.filter((bill) => bill.due_date >= today && bill.due_date <= last);
  return ok({
    today,
    owed: figure(unpaid),
    overdue: figure(unpaid.filter((bill) => bill.due_date < today)),
    due: { ...figure(due), bills: due },
    months: spending(dated, today),
  });
}

export function billRoutes(router: Router): void {
  registerCash(BILLS_CASH);
  registerLabels("bill", billLabels);
  registerLabels("bill_payment", billLabels);
  router.get("/api/bills", listBills);
  router.add("POST", "/api/bills", addBill);
  // Before /{bill_id}, so "dashboard" is never read as an id.
  router.get("/api/bills/dashboard", money);
  router.get("/api/bills/{bill_id}", (context) =>
    ok(detail(find(context.database, pathId(context.params, "bill_id")))),
  );
  router.add("PATCH", "/api/bills/{bill_id}", editBill);
  router.add("DELETE", "/api/bills/{bill_id}", deleteBill);
}

/**
 * The aged balances, GET /aged-balances/customers and /suppliers. Worked out from the invoices, payments
 * and bills, never the journal, so the books stay a separate check.
 */
import type { Database } from "../database.js";
import { HttpError, ok, type Context, type Reply, type Router } from "../http.js";
import { all } from "../sql.js";
import { Problems, validDay } from "../validation.js";
import { PARTS, aged, type Owed, type Row, type Totals } from "./ages.js";

const ON_MESSAGE = "Choose today or an earlier day";

/** Issued invoices from their issue date, for their total less the payments dated up to the day. */
function owedByCustomers(database: Database, on: string): Owed[] {
  const rows = all<{
    id: number;
    organization_id: number;
    name: string;
    number: string;
    due_date: string;
    owed: number;
  }>(
    database,
    `SELECT invoices.id, invoices.organization_id, organizations.name, invoices.number, invoices.due_date,
       invoices.total_cents - COALESCE(paid.paid, 0) AS owed
     FROM invoices
     JOIN organizations ON organizations.id = invoices.organization_id
     LEFT JOIN (SELECT invoice_id, SUM(amount_cents) AS paid FROM payments WHERE paid_on <= ? GROUP BY invoice_id) AS paid
       ON paid.invoice_id = invoices.id
     WHERE invoices.status = 'issued' AND invoices.issue_date <= ?`,
    on,
    on,
  );
  // Only a zero balance is left out. A negative one is shown, so the totals can't drift from the books.
  return rows
    .filter((row) => row.owed !== 0)
    .map((row) => ({
      id: row.id,
      organizationId: row.organization_id,
      organization: row.name,
      number: row.number,
      dueOn: row.due_date,
      cents: row.owed,
    }));
}

/** Bills from their bill date, for their total with tax, unless paid on or before the day. */
function owedToSuppliers(database: Database, on: string): Owed[] {
  const rows = all<{
    id: number;
    organization_id: number;
    name: string;
    bill_number: string;
    due_date: string;
    cents: number;
  }>(
    database,
    `SELECT bills.id, bills.organization_id, organizations.name, bills.bill_number, bills.due_date,
       bills.amount_cents + bills.tax_cents AS cents
     FROM bills JOIN organizations ON organizations.id = bills.organization_id
     WHERE bills.bill_date <= ? AND (bills.paid_on IS NULL OR bills.paid_on > ?)`,
    on,
    on,
  );
  return rows.map((row) => ({
    id: row.id,
    organizationId: row.organization_id,
    organization: row.name,
    number: row.bill_number,
    dueOn: row.due_date,
    cents: row.cents,
  }));
}

const partSums = (totals: Totals | Row) =>
  PARTS.map((part) => ({ key: part, cents: String(totals.parts[part].cents), count: totals.parts[part].count }));

function reply(owing: Owed[], today: string, on: string): Reply {
  const { rows, totals } = aged(owing, on);
  return ok({
    today,
    on,
    rows: rows.map((row) => ({
      id: row.id,
      name: row.name,
      parts: partSums(row),
      total_cents: String(row.total),
      oldest_days_past_due: row.oldest,
      items: row.items.map((item) => ({ ...item, cents: String(item.cents) })),
    })),
    totals: { parts: partSums(totals), total_cents: String(totals.total) },
  });
}

function dayShown(context: Context): string {
  const today = context.clock.today();
  const problems = new Problems();
  const raw = context.query.getAll("on").at(-1);
  const on = raw === undefined ? undefined : validDay(raw);
  if (raw !== undefined && on === undefined) problems.add("on", ON_MESSAGE);
  problems.throwIfAny();
  if (on !== undefined && on > today) throw new HttpError(422, "Check the form.", { on: ON_MESSAGE });
  return on ?? today;
}

export function agingRoutes(router: Router): void {
  router.get("/api/aged-balances/customers", (context) => {
    const on = dayShown(context);
    return reply(owedByCustomers(context.database, on), context.clock.today(), on);
  });
  router.get("/api/aged-balances/suppliers", (context) => {
    const on = dayShown(context);
    return reply(owedToSuppliers(context.database, on), context.clock.today(), on);
  });
}

import type { Database } from "../database.js";
import { type Context, HttpError, type Hold, ok, type Router } from "../http.js";
import { authorship, maybeUtcTime, pageOf, pathId, WITH_NAMES, type Row } from "../support.js";
import { expectedRevenue } from "./rules.js";
import * as timeline from "./timeline.js";

type LinkedDeal = { id: number; name: string; stage: string; value: number; close_date: string };

const linkedDeals = (database: Database, where: string, id: number): LinkedDeal[] =>
  database
    .prepare(`SELECT id, name, stage, value, close_date FROM deals WHERE ${where} ORDER BY close_date DESC, id DESC`)
    .all(id) as LinkedDeal[];

function count(database: Database, table: string, column: string, id: number): number {
  return (database.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${column} = ?`).get(id) as { n: number }).n;
}

/** The kinds of record that hold this one, in the order the areas give them, leaving out any with none. */
export function holding(database: Database, holds: readonly Hold[], held: string, id: number) {
  return holds
    .filter((hold) => hold.held === held)
    .map((hold) => ({ noun: hold.noun, count: count(database, hold.table, hold.column, id) }))
    .filter((item) => item.count > 0);
}

// Organizations

const ORGANIZATION_ROWS = `
  SELECT organizations.id, organizations.name, organizations.website, organizations.industry, organizations.notes,
         coalesce(contact_counts.n, 0) AS contact_count, coalesce(open_deals.n, 0) AS open_deal_count,
         coalesce(open_deals.value, 0) AS open_value, last.at AS last_activity
    FROM organizations
    LEFT JOIN (SELECT organization_id, count(*) AS n FROM contacts GROUP BY organization_id) AS contact_counts
      ON contact_counts.organization_id = organizations.id
    LEFT JOIN (SELECT organization_id, count(*) AS n, sum(value) AS value FROM deals
                WHERE stage IN ('new', 'qualified', 'proposal', 'negotiation') GROUP BY organization_id) AS open_deals
      ON open_deals.organization_id = organizations.id
    LEFT JOIN (${timeline.ORGANIZATION_LAST}) AS last ON last.organization_id = organizations.id
   ORDER BY organizations.name, organizations.id`;

export function organizationDetail(database: Database, id: number) {
  const names = WITH_NAMES("organizations");
  const row = database
    .prepare(`SELECT organizations.*, ${names.columns} FROM organizations ${names.joins} WHERE organizations.id = ?`)
    .get(id) as Row | undefined;
  if (row === undefined) throw new HttpError(404, "Organization not found");
  const contacts = database
    .prepare("SELECT id, name, job_title, status FROM contacts WHERE organization_id = ? ORDER BY name, id")
    .all(id);
  return {
    id: row.id,
    name: row.name,
    website: row.website,
    industry: row.industry,
    notes: row.notes,
    ...authorship(row as never),
    contacts,
    deals: linkedDeals(database, "organization_id = ?", id),
  };
}

// Contacts

const CONTACT_COLUMNS = `contacts.id, contacts.name, contacts.email, contacts.phone, contacts.job_title,
  contacts.organization_id, organizations.name AS organization_name, contacts.status`;

export function contactDetail(database: Database, id: number) {
  const names = WITH_NAMES("contacts");
  const row = database
    .prepare(
      `SELECT ${CONTACT_COLUMNS}, contacts.created_at, contacts.created_by, contacts.updated_at, contacts.updated_by, ${names.columns}
         FROM contacts LEFT JOIN organizations ON contacts.organization_id = organizations.id ${names.joins}
        WHERE contacts.id = ?`,
    )
    .get(id) as Row | undefined;
  if (row === undefined) throw new HttpError(404, "Contact not found");
  const {
    created_at,
    created_by,
    updated_at,
    updated_by,
    created_by_name,
    created_by_email,
    updated_by_name,
    updated_by_email,
    ...contact
  } = row;
  return {
    ...contact,
    ...authorship({
      created_at,
      created_by,
      updated_at,
      updated_by,
      created_by_name,
      created_by_email,
      updated_by_name,
      updated_by_email,
    } as never),
    deals: linkedDeals(database, "main_contact_id = ?", id),
  };
}

// Deals

const DEAL_COLUMNS = `deals.id, deals.name, deals.organization_id, organizations.name AS organization_name,
  deals.main_contact_id, contacts.name AS main_contact_name, deals.stage, deals.value, deals.probability,
  deals.close_date, deals.position`;
const DEAL_FROM = `deals LEFT JOIN organizations ON deals.organization_id = organizations.id
  LEFT JOIN contacts ON deals.main_contact_id = contacts.id`;

export function dealReply<T extends Row>(row: T): T & { expected_revenue: number } {
  return { ...row, expected_revenue: expectedRevenue(row.value as number, row.probability as number) };
}

/** A deal as the board lists it. */
export function dealRow(database: Database, id: number) {
  const row = database.prepare(`SELECT ${DEAL_COLUMNS} FROM ${DEAL_FROM} WHERE deals.id = ?`).get(id) as
    Row | undefined;
  if (row === undefined) throw new HttpError(404, "Deal not found");
  return dealReply(row);
}

export function dealDetail(database: Database, id: number) {
  const names = WITH_NAMES("deals");
  const row = database
    .prepare(
      `SELECT ${DEAL_COLUMNS}, deals.created_at, deals.created_by, deals.updated_at, deals.updated_by, ${names.columns}
         FROM ${DEAL_FROM} ${names.joins} WHERE deals.id = ?`,
    )
    .get(id) as Row | undefined;
  if (row === undefined) throw new HttpError(404, "Deal not found");
  const {
    created_at,
    created_by,
    updated_at,
    updated_by,
    created_by_name,
    created_by_email,
    updated_by_name,
    updated_by_email,
    ...deal
  } = row;
  return {
    ...dealReply(deal as Row),
    ...authorship({
      created_at,
      created_by,
      updated_at,
      updated_by,
      created_by_name,
      created_by_email,
      updated_by_name,
      updated_by_email,
    } as never),
  };
}

function timelineRoute(find: typeof timeline.forDeal) {
  return (context: Context) => {
    const { limit, offset } = pageOf(context, timeline.DEFAULT_LIMIT);
    return ok(find(context.database, pathId(context, "id"), limit, offset));
  };
}

export function recordRoutes(router: Router): void {
  router.get("/api/organizations", ({ database }) =>
    ok(
      (database.prepare(ORGANIZATION_ROWS).all() as Row[]).map((row) => ({
        ...row,
        last_activity: maybeUtcTime(row.last_activity as string | null),
      })),
    ),
  );
  router.get("/api/organizations/{id}", (context) => ok(organizationDetail(context.database, pathId(context, "id"))));
  router.get("/api/organizations/{id}/timeline", timelineRoute(timeline.forOrganization));
  router.get("/api/organizations/{id}/delete-impact", (context) => {
    const id = pathId(context, "id");
    organizationDetail(context.database, id);
    return ok({
      contacts: count(context.database, "contacts", "organization_id", id),
      deals: count(context.database, "deals", "organization_id", id),
      held_by: holding(context.database, context.holds, "organizations", id),
    });
  });

  router.get("/api/contacts", ({ database }) =>
    ok(
      (
        database
          .prepare(
            `SELECT ${CONTACT_COLUMNS}, last.at AS last_activity FROM contacts
               LEFT JOIN organizations ON contacts.organization_id = organizations.id
               LEFT JOIN (${timeline.CONTACT_LAST}) AS last ON last.contact_id = contacts.id
              ORDER BY contacts.name, contacts.id`,
          )
          .all() as Row[]
      ).map((row) => ({ ...row, last_activity: maybeUtcTime(row.last_activity as string | null) })),
    ),
  );
  router.get("/api/contacts/{id}", (context) => ok(contactDetail(context.database, pathId(context, "id"))));
  router.get("/api/contacts/{id}/timeline", timelineRoute(timeline.forContact));
  router.get("/api/contacts/{id}/delete-impact", (context) => {
    const id = pathId(context, "id");
    contactDetail(context.database, id);
    return ok({
      deals: count(context.database, "deals", "main_contact_id", id),
      activities: count(context.database, "activities", "contact_id", id),
    });
  });

  router.get("/api/deals", ({ database }) =>
    ok(
      (
        database
          .prepare(`SELECT ${DEAL_COLUMNS} FROM ${DEAL_FROM} ORDER BY deals.stage, deals.position, deals.id`)
          .all() as Row[]
      ).map(dealReply),
    ),
  );
  router.get("/api/deals/{id}", (context) => ok(dealDetail(context.database, pathId(context, "id"))));
  router.get("/api/deals/{id}/timeline", timelineRoute(timeline.forDeal));
  router.get("/api/deals/{id}/delete-impact", (context) => {
    const id = pathId(context, "id");
    const deal = dealDetail(context.database, id) as Row;
    return ok({
      activities: count(context.database, "activities", "deal_id", id),
      stage_changes: count(context.database, "stage_changes", "deal_id", id),
      won: deal.stage === "won",
      value: deal.value,
      held_by: holding(context.database, context.holds, "deals", id),
    });
  });
}

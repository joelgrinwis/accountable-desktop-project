import type { Database } from "../database.js";
import { HttpError } from "../http.js";
import { maybeUtcTime, person, utcTime } from "../support.js";
import { STAGE_NAMES, type Stage } from "./rules.js";

export const DEFAULT_LIMIT = 50;

type Param = string | number;
type Entry = {
  kind: string;
  id: number;
  at: string;
  type: string | null;
  description: string | null;
  from_stage: string | null;
  to_stage: string | null;
  follow_up_date: string | null;
  follow_up_done: number;
  contact_id: number | null;
  contact_name: string | null;
  deal_id: number | null;
  deal_name: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_by_email: string | null;
};

/** Both kinds of entry as one list. The scopes say which activities and which stage changes are wanted. */
function merged(activityScope: string, changeScope: string): string {
  return `
    SELECT 'activity' AS kind, activities.id AS id, activities.occurred_at AS at, activities.type AS type,
           activities.description AS description, NULL AS from_stage, NULL AS to_stage,
           activities.follow_up_date AS follow_up_date, activities.follow_up_done AS follow_up_done,
           activities.contact_id AS contact_id, contacts.name AS contact_name,
           activities.deal_id AS deal_id, deals.name AS deal_name, activities.created_by AS created_by
      FROM activities
      LEFT JOIN contacts ON activities.contact_id = contacts.id
      LEFT JOIN deals ON activities.deal_id = deals.id
     WHERE ${activityScope}
    UNION ALL
    SELECT 'stage_change', stage_changes.id, stage_changes.changed_at, NULL, NULL, stage_changes.from_stage,
           stage_changes.to_stage, NULL, 0, NULL, NULL, stage_changes.deal_id, deals.name, stage_changes.created_by
      FROM stage_changes JOIN deals ON deals.id = stage_changes.deal_id
     WHERE ${changeScope}`;
}

export function toEntry(row: Entry) {
  const description =
    row.kind === "stage_change"
      ? `Moved from ${STAGE_NAMES[row.from_stage as Stage]} to ${STAGE_NAMES[row.to_stage as Stage]}`
      : row.description;
  const about =
    row.deal_id !== null
      ? { kind: "deal", id: row.deal_id, name: row.deal_name }
      : { kind: "contact", id: row.contact_id, name: row.contact_name };
  return {
    kind: row.kind,
    id: row.id,
    at: utcTime(row.at),
    type: row.type,
    description,
    follow_up_date: row.follow_up_date,
    follow_up_done: Boolean(row.follow_up_done),
    about,
    created_by: person(row.created_by, row.created_by_name, row.created_by_email),
  };
}

const NEWEST_FIRST = "ORDER BY everything.at DESC, everything.kind, everything.id DESC";

function page(database: Database, union: string, params: Record<string, Param>, limit: number, offset: number) {
  const total = database.prepare(`SELECT count(*) AS n FROM (${union}) AS everything`).get(params) as { n: number };
  const rows = database
    .prepare(
      `SELECT everything.*, users.name AS created_by_name, users.email AS created_by_email
         FROM (${union}) AS everything LEFT JOIN users ON everything.created_by = users.id
         ${NEWEST_FIRST} LIMIT :limit OFFSET :offset`,
    )
    .all({ ...params, limit, offset }) as Entry[];
  return { entries: rows.map(toEntry), total: total.n };
}

function exists(database: Database, table: string, id: number, notFound: string): void {
  if (database.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) === undefined) throw new HttpError(404, notFound);
}

export function forDeal(database: Database, id: number, limit: number, offset: number) {
  exists(database, "deals", id, "Deal not found");
  return page(database, merged("activities.deal_id = :id", "stage_changes.deal_id = :id"), { id }, limit, offset);
}

const THEIR_DEALS = "SELECT id FROM deals WHERE main_contact_id = :id";

export function forContact(database: Database, id: number, limit: number, offset: number) {
  exists(database, "contacts", id, "Contact not found");
  const union = merged(
    `(activities.contact_id = :id OR activities.deal_id IN (${THEIR_DEALS}))`,
    `stage_changes.deal_id IN (${THEIR_DEALS})`,
  );
  return page(database, union, { id }, limit, offset);
}

export function forOrganization(database: Database, id: number, limit: number, offset: number) {
  exists(database, "organizations", id, "Organization not found");
  const contacts = "SELECT id FROM contacts WHERE organization_id = :id";
  const deals = `SELECT id FROM deals WHERE organization_id = :id OR main_contact_id IN (${contacts})`;
  const union = merged(
    `(activities.contact_id IN (${contacts}) OR activities.deal_id IN (${deals}))`,
    `stage_changes.deal_id IN (${deals})`,
  );
  return page(database, union, { id }, limit, offset);
}

export function recent(database: Database, now: string, limit: number) {
  const union = merged("activities.occurred_at <= :now", "stage_changes.changed_at <= :now");
  return page(database, union, { now }, limit, 0).entries;
}

/** The newest time on each deal's timeline, as the last activity of the records that hold it. */
export const DEAL_LAST = `
  SELECT deal_id, max(at) AS at FROM (
    SELECT deal_id, occurred_at AS at FROM activities WHERE deal_id IS NOT NULL
    UNION ALL SELECT deal_id, changed_at FROM stage_changes) GROUP BY deal_id`;

/** Each contact's newest activity, or newest entry on a deal where they're the main contact. */
export const CONTACT_LAST = `
  SELECT contact_id, max(at) AS at FROM (
    SELECT contact_id, occurred_at AS at FROM activities WHERE contact_id IS NOT NULL
    UNION ALL SELECT deals.main_contact_id, deal_last.at FROM deals JOIN (${DEAL_LAST}) AS deal_last ON deal_last.deal_id = deals.id
     WHERE deals.main_contact_id IS NOT NULL) GROUP BY contact_id`;

/** Each organization's newest entry, from its contacts' timelines and its own deals'. */
export const ORGANIZATION_LAST = `
  SELECT organization_id, max(at) AS at FROM (
    SELECT contacts.organization_id AS organization_id, contact_last.at AS at FROM contacts
      JOIN (${CONTACT_LAST}) AS contact_last ON contact_last.contact_id = contacts.id WHERE contacts.organization_id IS NOT NULL
    UNION ALL SELECT deals.organization_id, deal_last.at FROM deals
      JOIN (${DEAL_LAST}) AS deal_last ON deal_last.deal_id = deals.id WHERE deals.organization_id IS NOT NULL) GROUP BY organization_id`;

export { maybeUtcTime };

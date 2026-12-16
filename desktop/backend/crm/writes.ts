import { USER } from "../app.js";
import type { Database } from "../database.js";
import { formatTime } from "../dates.js";
import { writing } from "../common.js";
import { type Context, created, deleted, type Handler, HttpError, ok, type Router } from "../http.js";
import { fieldError, pathId, type Row, utcTime } from "../support.js";
import * as v from "../validate.js";
import { type Messages, readBody, type Schema } from "../validate.js";
import { contactDetail, dealDetail, dealRow, holding, organizationDetail } from "./records.js";
import { addDeal, changeStage, CLOSED_STAGES, isOpen, STAGES, type Stage } from "./rules.js";

const MESSAGES: Messages = {
  name: v.NAME_MESSAGE,
  organization_id: "Choose an organization",
  main_contact_id: "Choose a main contact",
  stage: "Choose a stage",
  status: "Choose a status",
  value: "Enter a whole number of dollars, zero or more",
  probability: "Enter a whole number from 0 to 100",
  close_date: "Choose a close date",
  type: "Choose a type",
  description: "Enter a description",
  occurred_at: "Choose when it happened",
  follow_up_date: "Enter a valid date",
};
const FUTURE_CLOSE = "A won or lost deal can't have a close date in the future";

const description: v.Parser<string> = (value) => {
  const found = v.optionalText(value);
  if (found === null) throw new v.Invalid(MESSAGES.description);
  return found;
};

const ORGANIZATION: Schema = {
  name: { parse: v.name, required: true },
  website: { parse: v.website, nullable: true },
  industry: { parse: v.optionalText, nullable: true },
  notes: { parse: v.optionalText, nullable: true },
};
const CONTACT: Schema = {
  name: { parse: v.name, required: true },
  organization_id: { parse: v.id, required: true, nullable: true },
  email: { parse: v.email, nullable: true },
  phone: { parse: v.optionalText, nullable: true },
  job_title: { parse: v.optionalText, nullable: true },
  status: { parse: v.oneOf("lead", "qualified", "customer"), default: "lead" },
};
const DEAL: Schema = {
  name: { parse: v.name, required: true },
  organization_id: { parse: v.id, required: true, nullable: true },
  main_contact_id: { parse: v.id, required: true, nullable: true },
  stage: { parse: v.oneOf(...STAGES), default: "new" },
  value: { parse: v.dollars, required: true },
  probability: { parse: v.probability, nullable: true },
  close_date: { parse: v.day, nullable: true },
};
const MOVE: Schema = {
  stage: { parse: v.oneOf(...STAGES), required: true },
  before_deal_id: { parse: v.id, nullable: true },
};
const ACTIVITY: Schema = {
  type: { parse: v.oneOf("note", "call", "email"), default: "note" },
  contact_id: { parse: v.id, nullable: true },
  deal_id: { parse: v.id, nullable: true },
  description: { parse: description, required: true },
  occurred_at: { parse: v.incomingTime, nullable: true },
  follow_up_date: { parse: v.day, nullable: true },
  follow_up_done: { parse: v.strictBoolean, default: false },
};

/** A required field that an edit may leave out but not blank: it is sent with a value or not at all. */
const notNull = (schema: Schema, ...names: string[]): Schema =>
  Object.fromEntries(
    Object.entries(schema).map(([field, spec]) => [field, names.includes(field) ? { ...spec, nullable: false } : spec]),
  );

const nowOf = (context: Context) => formatTime(context.clock.now());

/** The fields that would really alter the record: a save that alters nothing isn't a change. */
function alterations(fields: Record<string, unknown>, current: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([field, value]) => current[field] !== value));
}

function update(database: Database, table: string, id: number, altered: Record<string, unknown>, now: string): void {
  if (Object.keys(altered).length === 0) return;
  const names = Object.keys(altered);
  database
    .prepare(
      `UPDATE ${table} SET ${names.map((each) => `${each} = ?`).join(", ")}, updated_by = ?, updated_at = ? WHERE id = ?`,
    )
    .run(...(names.map((each) => toDatabase(altered[each])) as never[]), USER.id, now, id);
}

const toDatabase = (value: unknown) => (typeof value === "boolean" ? Number(value) : value);

function insertRecord(database: Database, table: string, values: Record<string, unknown>, now: string): number {
  const names = [...Object.keys(values), "created_at", "updated_at", "created_by", "updated_by"];
  const result = database
    .prepare(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`)
    .run(...([...Object.values(values).map(toDatabase), now, now, USER.id, USER.id] as never[]));
  return Number(result.lastInsertRowid);
}

function current(database: Database, table: string, id: number, notFound: string): Row {
  const row = database.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Row | undefined;
  if (row === undefined) throw new HttpError(404, notFound);
  return row;
}

function exists(database: Database, table: string, id: number): boolean {
  return database.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) !== undefined;
}

export const plural = (count: number, noun: string) =>
  count === 1 ? `1 ${noun}` : `${count} ${noun.endsWith("y") ? `${noun.slice(0, -1)}ies` : `${noun}s`}`;

export const listed = (items: string[]) =>
  items.length === 1 ? items[0]! : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** Stops the delete of a held record with a 409, in the words its dialog uses. */
function refuseIfHeld(context: Context, held: string, id: number, kind: string): void {
  const heldBy = holding(context.database, context.holds, held, id);
  if (heldBy.length > 0) {
    const what = listed(heldBy.map((item) => plural(item.count, item.noun)));
    throw new HttpError(409, `This ${kind} has ${what}, so it can't be deleted.`);
  }
}

function organizationRoutes(router: Router): void {
  router.post("/api/organizations", (context) => {
    const values = readBody(context.body, ORGANIZATION, MESSAGES, false);
    const id = insertRecord(context.database, "organizations", values, nowOf(context));
    return created(organizationDetail(context.database, id));
  });
  router.patch("/api/organizations/{id}", (context) => {
    const id = pathId(context, "id");
    const fields = readBody(context.body, notNull(ORGANIZATION, "name"), MESSAGES, true);
    update(
      context.database,
      "organizations",
      id,
      alterations(fields, current(context.database, "organizations", id, "Organization not found")),
      nowOf(context),
    );
    return ok(organizationDetail(context.database, id));
  });
  router.delete("/api/organizations/{id}", (context) => {
    const id = pathId(context, "id");
    current(context.database, "organizations", id, "Organization not found");
    refuseIfHeld(context, "organizations", id, "organization");
    context.database.prepare("DELETE FROM organizations WHERE id = ?").run(id);
    return deleted();
  });
}

function checkOrganization(database: Database, id: number): void {
  if (!exists(database, "organizations", id)) throw fieldError({ organization_id: MESSAGES.organization_id! });
}

function contactRoutes(router: Router): void {
  router.post("/api/contacts", (context) => {
    const values = readBody(context.body, notNull(CONTACT, "organization_id"), MESSAGES, false);
    checkOrganization(context.database, values.organization_id as number);
    const id = insertRecord(context.database, "contacts", values, nowOf(context));
    return created(contactDetail(context.database, id));
  });
  router.patch("/api/contacts/{id}", (context) => {
    const id = pathId(context, "id");
    const fields = readBody(context.body, notNull(CONTACT, "name", "status"), MESSAGES, true);
    const row = current(context.database, "contacts", id, "Contact not found");
    if ("organization_id" in fields) {
      const chosen = fields.organization_id as number | null;
      if (chosen !== null) checkOrganization(context.database, chosen);
      else if (row.organization_id !== null) throw fieldError({ organization_id: MESSAGES.organization_id! });
    }
    update(context.database, "contacts", id, alterations(fields, row), nowOf(context));
    return ok(contactDetail(context.database, id));
  });
  router.delete("/api/contacts/{id}", (context) => {
    const id = pathId(context, "id");
    current(context.database, "contacts", id, "Contact not found");
    context.database.prepare("DELETE FROM contacts WHERE id = ?").run(id);
    return deleted();
  });
}

/** A set link can be changed but not cleared, and a blank one can stay blank. */
function checkLinks(database: Database, fields: Record<string, unknown>, row?: Row): void {
  for (const [field, table] of [
    ["organization_id", "organizations"],
    ["main_contact_id", "contacts"],
  ] as const) {
    if (!(field in fields)) continue;
    const chosen = fields[field] as number | null;
    const found = chosen === null || exists(database, table, chosen);
    const cleared = chosen === null && (row === undefined || row[field] !== null);
    if (cleared || !found) throw fieldError({ [field]: MESSAGES[field]! });
  }
}

function checkCloseDate(stage: string, closeDate: string | null, today: string): void {
  if ((CLOSED_STAGES as readonly string[]).includes(stage) && closeDate !== null && closeDate > today)
    throw fieldError({ close_date: FUTURE_CLOSE });
}

/** Puts a deal just above another in the column, or at the end, and renumbers the column. */
function placeDeal(database: Database, dealId: number, stage: string, beforeDealId: number | null, now: string): void {
  const column = (
    database.prepare("SELECT id FROM deals WHERE stage = ? ORDER BY position, id").all(stage) as { id: number }[]
  ).map((row) => row.id);
  const order = column.filter((each) => each !== dealId);
  const at = beforeDealId !== null && order.includes(beforeDealId) ? order.indexOf(beforeDealId) : order.length;
  order.splice(at, 0, dealId);
  const renumber = database.prepare("UPDATE deals SET position = ? WHERE id = ?");
  order.forEach((each, place) => renumber.run(place, each));
  if (order.join() !== column.join())
    database.prepare("UPDATE deals SET updated_by = ?, updated_at = ? WHERE id = ?").run(USER.id, now, dealId);
}

function dealRoutes(router: Router): void {
  router.post("/api/deals", (context) => {
    const values = readBody(context.body, notNull(DEAL, "organization_id", "main_contact_id"), MESSAGES, false);
    const stage = values.stage as Stage;
    if (values.close_date === null && isOpen(stage)) throw fieldError({ close_date: MESSAGES.close_date! });
    checkCloseDate(stage, values.close_date as string | null, context.clock.today());
    checkLinks(context.database, values);
    const id = addDeal(
      context.database,
      {
        name: values.name as string,
        organizationId: values.organization_id as number,
        mainContactId: values.main_contact_id as number,
        stage,
        value: values.value as number,
        probability: values.probability as number | null,
        closeDate: values.close_date as string | null,
      },
      context.clock.today(),
      nowOf(context),
    );
    return created(dealDetail(context.database, id));
  });

  router.patch("/api/deals/{id}", (context) => {
    const id = pathId(context, "id");
    const fields = readBody(
      context.body,
      notNull(DEAL, "name", "stage", "value", "probability", "close_date"),
      MESSAGES,
      true,
    );
    const row = current(context.database, "deals", id, "Deal not found");
    checkLinks(context.database, fields, row);
    const today = context.clock.today();
    const now = nowOf(context);

    const stage = (fields.stage as Stage | undefined) ?? (row.stage as Stage);
    delete fields.stage;
    const moving = stage !== row.stage;
    let finalClose = (fields.close_date as string | undefined) ?? null;
    if (finalClose === null && !(moving && (CLOSED_STAGES as readonly string[]).includes(stage)))
      finalClose = row.close_date as string;
    checkCloseDate(stage, finalClose, today);

    // Links go first, so a deal won in this same edit reaches its new contact.
    const given: { probability?: number; closeDate?: string } = {};
    if (moving && "probability" in fields) given.probability = fields.probability as number;
    if (moving && "close_date" in fields) given.closeDate = fields.close_date as string;
    if (moving) {
      delete fields.probability;
      delete fields.close_date;
    }
    update(context.database, "deals", id, alterations(fields, row), now);
    if (moving) changeStage(context.database, id, stage, { today, now, ...given });
    return ok(dealDetail(context.database, id));
  });

  router.post("/api/deals/{id}/move", (context) => {
    const id = pathId(context, "id");
    const body = readBody(context.body, MOVE, MESSAGES, false);
    current(context.database, "deals", id, "Deal not found");
    const now = nowOf(context);
    const result = changeStage(context.database, id, body.stage as Stage, {
      today: context.clock.today(),
      now,
      toTop: false,
    });
    // A card dropped on itself stays put, unless it's changed column and isn't there yet.
    if (result.changed || body.before_deal_id !== id)
      placeDeal(context.database, id, body.stage as string, body.before_deal_id as number | null, now);
    return ok({
      deal: dealRow(context.database, id),
      changes: { close_date: result.closeDate, new_customer: result.newCustomer },
    });
  });

  router.delete("/api/deals/{id}", (context) => {
    const id = pathId(context, "id");
    current(context.database, "deals", id, "Deal not found");
    refuseIfHeld(context, "deals", id, "deal");
    context.database.prepare("DELETE FROM deals WHERE id = ?").run(id);
    return deleted();
  });
}

const ACTIVITY_COLUMNS = "id, type, contact_id, deal_id, description, occurred_at, follow_up_date, follow_up_done";

function activityReply(database: Database, id: number) {
  const row = database.prepare(`SELECT ${ACTIVITY_COLUMNS} FROM activities WHERE id = ?`).get(id) as Row;
  return { ...row, occurred_at: utcTime(row.occurred_at as string), follow_up_done: Boolean(row.follow_up_done) };
}

function activityRoutes(router: Router): void {
  router.post("/api/activities", (context) => {
    const values = readBody(context.body, ACTIVITY, MESSAGES, false);
    if ((values.contact_id === null) === (values.deal_id === null))
      throw fieldError({ contact_id: "Choose a contact or a deal, not both" });
    const now = nowOf(context);
    values.occurred_at = values.occurred_at ?? now;
    for (const [field, table] of [
      ["contact_id", "contacts"],
      ["deal_id", "deals"],
    ] as const) {
      const chosen = values[field] as number | null;
      if (chosen !== null && !exists(context.database, table, chosen))
        throw fieldError({ [field]: "That record no longer exists" });
    }
    return created(activityReply(context.database, insertRecord(context.database, "activities", values, now)));
  });
  router.patch("/api/activities/{id}", (context) => {
    const id = pathId(context, "id");
    const editable = Object.fromEntries(
      Object.entries(ACTIVITY).filter(([field]) => field !== "contact_id" && field !== "deal_id"),
    );
    const fields = readBody(
      context.body,
      notNull(editable, "type", "description", "occurred_at", "follow_up_done"),
      MESSAGES,
      true,
    );
    const row = current(context.database, "activities", id, "Activity not found");
    update(
      context.database,
      "activities",
      id,
      alterations(fields, { ...row, follow_up_done: Boolean(row.follow_up_done) }),
      nowOf(context),
    );
    return ok(activityReply(context.database, id));
  });
  router.delete("/api/activities/{id}", (context) => {
    const id = pathId(context, "id");
    current(context.database, "activities", id, "Activity not found");
    context.database.prepare("DELETE FROM activities WHERE id = ?").run(id);
    return deleted();
  });
}

/** Each write is one transaction, so a failure partway through leaves nothing changed. */
function inOneTransaction(router: Router): Router {
  const atomic =
    (handler: Handler): Handler =>
    (context) =>
      writing(context.database, () => handler(context));
  return Object.assign(Object.create(router) as Router, {
    post: (pattern: string, handler: Handler) => router.post(pattern, atomic(handler)),
    patch: (pattern: string, handler: Handler) => router.patch(pattern, atomic(handler)),
    delete: (pattern: string, handler: Handler) => router.delete(pattern, atomic(handler)),
  });
}

export function writeRoutes(plain: Router): void {
  const router = inOneTransaction(plain);
  organizationRoutes(router);
  contactRoutes(router);
  dealRoutes(router);
  activityRoutes(router);
}

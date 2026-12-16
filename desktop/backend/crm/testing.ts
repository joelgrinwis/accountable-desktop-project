/** What the CRM tests share: records put straight in the database, and the body of a new deal. */
import { createApp } from "../app.js";
import { type Body, NOW, type Reply, TODAY, type TestApp } from "../area-testing.js";
import type { Hold } from "../http.js";
import { insert, stored } from "../common.js";
import type { Values } from "../common.js";
import { addDeal, type Stage } from "./rules.js";

export const ORGS = "/api/organizations";
export const CONTACTS = "/api/contacts";
export const DEALS = "/api/deals";
export const ACTIVITIES = "/api/activities";

export const newDeal = (organization: number, contact: number, values: Body = {}): Body => ({
  name: "Annual support",
  organization_id: organization,
  main_contact_id: contact,
  stage: "new",
  value: 36000,
  close_date: "2026-12-18",
  ...values,
});

/** An organization and a contact in it. */
export function linked(t: TestApp): [number, number] {
  const organization = t.make.organization();
  return [organization, t.make.contact("Sam Carter", { organization_id: organization })];
}

/** A deal added through the rules, at the top of its column with its stage's usual probability. */
export function deal(t: TestApp, name = "Annual support", values: Values = {}): number {
  const row: Values = { stage: "new", value: 10000, close_date: "2026-12-01", ...values };
  return addDeal(
    t.database,
    {
      name,
      organizationId: (row.organization_id as number | undefined) ?? null,
      mainContactId: (row.main_contact_id as number | undefined) ?? null,
      stage: row.stage as Stage,
      value: row.value as number,
      probability: (row.probability as number | undefined) ?? null,
      closeDate: row.close_date as string,
    },
    TODAY,
    stored(NOW),
  );
}

/** A note, by default, put straight in the database. */
export function activity(t: TestApp, values: Values = {}): number {
  return insert(t.database, "activities", {
    type: "note",
    description: "Spoke to them",
    occurred_at: stored(NOW),
    follow_up_done: 0,
    created_at: stored(NOW),
    updated_at: stored(NOW),
    ...values,
  });
}

/** A moment in the way the database keeps it. */
export const at = (text: string): string => stored(new Date(`${text.replace(" ", "T")}Z`));

export const get = (t: TestApp, table: string, id: number): Body =>
  t.database.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as unknown as Body;

/** The app on the same data with other holds, as a later area would add them. */
export function withHolds(t: TestApp, holds: Hold[]): Pick<TestApp, "get" | "delete"> {
  const held = createApp(t.database, t.clock, holds);
  return {
    get: (url) => held.request("GET", url) as Promise<Reply>,
    delete: (url) => held.request("DELETE", url) as Promise<Reply>,
  };
}

import type { Database } from "../database.js";
import { USER } from "../app.js";

export const STAGES = ["new", "qualified", "proposal", "negotiation", "won", "lost"] as const;
export const OPEN_STAGES = STAGES.slice(0, 4);
export const CLOSED_STAGES = STAGES.slice(4);
export type Stage = (typeof STAGES)[number];

export const STAGE_NAMES: Record<Stage, string> = Object.fromEntries(
  STAGES.map((stage) => [stage, stage.charAt(0).toUpperCase() + stage.slice(1)]),
) as Record<Stage, string>;

export const USUAL_PROBABILITY: Record<Stage, number> = {
  new: 5,
  qualified: 20,
  proposal: 40,
  negotiation: 70,
  won: 100,
  lost: 0,
};

export const CONTACT_STATUSES = ["lead", "qualified", "customer"];
export const ACTIVITY_TYPES = ["note", "call", "email"];

export const isOpen = (stage: string) => (OPEN_STAGES as readonly string[]).includes(stage);

/** Value times probability, to the nearest dollar, with halves rounding up, in whole numbers. */
export function expectedRevenue(value: number, probability: number): number {
  return Math.floor((value * probability + 50) / 100);
}

export function isLate(stage: string, closeDate: string, today: string): boolean {
  return isOpen(stage) && closeDate < today;
}

function topPosition(database: Database, stage: string): number {
  const row = database.prepare("SELECT min(position) AS lowest FROM deals WHERE stage = ?").get(stage) as {
    lowest: number | null;
  };
  return row.lowest === null ? 0 : row.lowest - 1;
}

function makeCustomer(database: Database, contactId: number | null, now: string): void {
  if (contactId === null) return;
  database
    .prepare(
      "UPDATE contacts SET status = 'customer', updated_by = ?, updated_at = ? WHERE id = ? AND status <> 'customer'",
    )
    .run(USER.id, now, contactId);
}

export type NewDeal = {
  name: string;
  organizationId: number | null;
  mainContactId: number | null;
  stage: Stage;
  value: number;
  probability?: number | null;
  closeDate?: string | null;
};

/** Adds a deal at the top of its column. Nothing moved, so no stage change is recorded. */
export function addDeal(database: Database, deal: NewDeal, today: string, now: string): number {
  const probability = deal.probability ?? USUAL_PROBABILITY[deal.stage];
  const result = database
    .prepare(
      `INSERT INTO deals (name, organization_id, main_contact_id, stage, value, probability, close_date, position,
         created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      deal.name,
      deal.organizationId,
      deal.mainContactId,
      deal.stage,
      deal.value,
      probability,
      deal.closeDate ?? today,
      topPosition(database, deal.stage),
      now,
      now,
      USER.id,
      USER.id,
    );
  if (deal.stage === "won") makeCustomer(database, deal.mainContactId, now);
  return Number(result.lastInsertRowid);
}

export type StageOptions = {
  probability?: number | null;
  closeDate?: string | null;
  value?: number | null;
  toTop?: boolean;
};

/** The one way a deal changes stage. Returns false when the deal is already in that stage. */
export function changeStage(
  database: Database,
  dealId: number,
  newStage: Stage,
  today: string,
  now: string,
  options: StageOptions = {},
): boolean {
  const deal = database.prepare("SELECT * FROM deals WHERE id = ?").get(dealId) as {
    stage: string;
    main_contact_id: number | null;
  };
  const result: StageResult = { changed: false, closeDate: null, newCustomer: null };
  if (newStage === deal.stage) return result;
  database
    .prepare(
      "INSERT INTO stage_changes (deal_id, from_stage, to_stage, changed_at, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run(dealId, deal.stage, newStage, now, now, USER.id);
  const sets: Record<string, string | number | null> = {
    stage: newStage,
    probability: options.probability ?? USUAL_PROBABILITY[newStage],
    updated_by: USER.id,
    updated_at: now,
  };
  if ((CLOSED_STAGES as readonly string[]).includes(newStage)) {
    sets.close_date = options.closeDate ?? today;
    result.closeDate = sets.close_date;
  } else if (options.closeDate) sets.close_date = options.closeDate;
  if (options.toTop ?? true) sets.position = topPosition(database, newStage);
  if (options.value !== undefined && options.value !== null) sets.value = options.value;
  const names = Object.keys(sets);
  database
    .prepare(`UPDATE deals SET ${names.map((name) => `${name} = ?`).join(", ")} WHERE id = ?`)
    .run(...names.map((name) => sets[name]!), dealId);
  result.changed = true;
  if (newStage === "won") result.newCustomer = makeCustomer(database, deal.main_contact_id, now);
  return result;
}

import type { Database } from "../database.js";
import { changed, insert, one, scalar, stored, update, type Row } from "../common.js";
import { USER } from "../app.js";

/** A stand-in with the CRM's real behavior for what quotes need: the CRM's own file replaces it. */
export const STAGES = ["new", "qualified", "proposal", "negotiation", "won", "lost"];
export const OPEN_STAGES = STAGES.slice(0, 4);
export const CLOSED_STAGES = STAGES.slice(4);
export const USUAL_PROBABILITY: Record<string, number> = { new: 5, qualified: 20, proposal: 40, negotiation: 70, won: 100, lost: 0 };

export type StageResult = { changed: boolean; closeDate: string | null; newCustomer: string | null };

export function topPosition(database: Database, stage: string): number {
  const lowest = scalar(database, "SELECT MIN(position) FROM deals WHERE stage = ?", stage);
  return lowest === null ? 0 : lowest - 1;
}

function makeCustomer(database: Database, contactId: number | null, now: Date): string | null {
  if (contactId === null) return null;
  const contact = one<Row & { status: string; name: string }>(database, "SELECT * FROM contacts WHERE id = ?", contactId);
  if (!contact || contact.status === "customer") return null;
  update(database, "contacts", "id = ?", { status: "customer", ...changed(now) }, contactId);
  return contact.name;
}

export function changeStage(
  database: Database,
  dealId: number,
  newStage: string,
  options: { today: string; now: Date; value?: number },
): StageResult {
  const deal = one<Row & { stage: string; main_contact_id: number | null }>(database, "SELECT * FROM deals WHERE id = ?", dealId)!;
  if (newStage === deal.stage) return { changed: false, closeDate: null, newCustomer: null };
  insert(database, "stage_changes", {
    deal_id: dealId,
    from_stage: deal.stage,
    to_stage: newStage,
    changed_at: stored(options.now),
    created_at: stored(options.now),
    created_by: USER.id,
  });
  const values: Record<string, unknown> = {
    stage: newStage,
    probability: USUAL_PROBABILITY[newStage],
    ...changed(options.now),
    position: topPosition(database, newStage),
  };
  let closeDate: string | null = null;
  if (CLOSED_STAGES.includes(newStage)) {
    closeDate = options.today;
    values.close_date = closeDate;
  }
  if (options.value !== undefined) values.value = options.value;
  update(database, "deals", "id = ?", values, dealId);
  const newCustomer = newStage === "won" ? makeCustomer(database, deal.main_contact_id, options.now) : null;
  return { changed: true, closeDate, newCustomer };
}

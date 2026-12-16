import { daysBetween } from "../common.js";

export const DRAFT = "draft";
export const ISSUED = "issued";
export const VOID = "void";

export type ShowsAs = "draft" | "issued" | "part_paid" | "overdue" | "paid" | "void";
export type LateGroup = "not_due" | "1_30" | "31_60" | "61_90" | "over_90";

const LAST_DAYS: [LateGroup, number][] = [
  ["not_due", 0],
  ["1_30", 30],
  ["31_60", 60],
  ["61_90", 90],
];
export const GROUPS: LateGroup[] = [...LAST_DAYS.map(([group]) => group), "over_90"];

/** Nothing is owed on a draft or a void invoice. */
export function owed(status: string, totalCents: number | null, paidCents: number): number {
  if (status === DRAFT || status === VOID || totalCents === null) return 0;
  return totalCents - paidCents;
}

export function daysPastDue(dueDate: string, today: string): number {
  return Math.max(daysBetween(today, dueDate), 0);
}

export function showsAs(
  status: string,
  totalCents: number | null,
  paidCents: number,
  dueDate: string | null,
  today: string,
): ShowsAs {
  if (status === DRAFT || totalCents === null || dueDate === null) return "draft";
  if (status === VOID) return "void";
  if (paidCents >= totalCents) return "paid";
  if (today > dueDate) return "overdue";
  return paidCents > 0 ? "part_paid" : "issued";
}

export function daysLate(shown: ShowsAs, dueDate: string | null, today: string): number | null {
  if (shown !== "overdue" || dueDate === null) return null;
  return daysPastDue(dueDate, today);
}

export function lateGroup(dueDate: string, today: string): LateGroup {
  const late = daysPastDue(dueDate, today);
  for (const [group, lastDay] of LAST_DAYS) if (late <= lastDay) return group;
  return "over_90";
}

/** The organization's name, then Attn: and the main contact's name, then their email, each on its own line. */
export function billTo(organization: string | null, contact: string | null, email: string | null): string | null {
  const parts = [organization, contact ? `Attn: ${contact}` : null, email].filter((part): part is string =>
    Boolean(part),
  );
  return parts.length ? parts.join("\n") : null;
}

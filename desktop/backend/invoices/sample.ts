import type { Database } from "../database.js";
import { added, addDays, changed, daysBetween, insert, rows, stored, type Row, type Values } from "../common.js";
import * as books from "../books/post.js";
import { currentSettings, take, type Settings } from "../company/documents.js";
import * as tax from "../company/tax.js";
import type { Clock } from "../http.js";
import { lastMonths, monthKey } from "../months.js";
import { moment } from "../sample-time.js";
import { priceList, soldLines, type SampleLine } from "../sample-lines.js";
import { billTo, DRAFT, ISSUED, lateGroup, VOID } from "./figures.js";

// Days late for the overdue invoices, two in each group of How late, and the share of each paid.
const OVERDUE: [number, number][] = [
  [10, 0],
  [22, 30],
  [45, 40],
  [55, 0],
  [75, 0],
  [85, 50],
  [120, 25],
  [150, 0],
];
const VOIDED_DAYS_AGO = 120;
const PART_PAID_NOT_DUE = 2;
const KEPT_ISSUED = 2;
const DRAFTS: [number, number] = [2, 3];
const METHODS = ["bank_transfer", "card", "check"];
const AN_HOUR = 3_600_000;

type Deal = Row &
  Values & {
    won_at: string;
    organization_name: string | null;
    contact_name: string | null;
    contact_email: string | null;
  };
type Planned = {
  deal: Deal;
  issueDate: string | null;
  status: string;
  paid: [string, number][];
  voidedOn: string | null;
  leftUnpaid: boolean;
};

const minDay = (a: string, b: string): string => (a < b ? a : b);

function wonDeals(database: Database, today: string): Deal[] {
  const first = `${lastMonths(today)[0]!.key}-01`;
  return rows<Deal>(
    database,
    `SELECT deals.*, won.won_at, organizations.name AS organization_name, contacts.name AS contact_name, contacts.email AS contact_email
     FROM deals
     JOIN (SELECT deal_id, MIN(changed_at) AS won_at FROM stage_changes WHERE to_stage = 'won' GROUP BY deal_id) won ON won.deal_id = deals.id
     LEFT JOIN organizations ON deals.organization_id = organizations.id
     LEFT JOIN contacts ON deals.main_contact_id = contacts.id
     WHERE deals.stage = 'won' AND deals.close_date >= ? AND deals.close_date <= ?
     ORDER BY deals.close_date, deals.id`,
    first,
    today,
  );
}

function draftsOf(wins: Deal[], today: string): Set<number> {
  const thisMonth = [...wins].reverse().filter((deal) => monthKey(deal.close_date as string) === monthKey(today));
  const recent = thisMonth.filter((deal) => (deal.close_date as string) >= addDays(today, -6));
  const [fewest, most] = DRAFTS;
  const chosen = recent.length ? recent : thisMonth;
  return new Set([...chosen.slice(0, most), ...thisMonth.slice(0, fewest)].map((deal) => deal.id));
}

function latestOfEachMonth(wins: Deal[]): Set<number> {
  const latest = new Map<string, Deal>();
  for (const deal of wins) latest.set(monthKey(deal.close_date as string), deal);
  return new Set([...latest.values()].map((deal) => deal.id));
}

function closest(
  candidates: Planned[],
  daysLate: number,
  today: string,
  terms: number,
  avoid: Set<number | null>,
): Planned | null {
  const wanted = lateGroup(addDays(today, -daysLate), today);
  const fitting = candidates.filter(
    (plan) =>
      plan.issueDate !== null &&
      !avoid.has(plan.deal.organization_id as number | null) &&
      lateGroup(addDays(plan.issueDate, terms), today) === wanted,
  );
  const due = addDays(today, -(daysLate + terms));
  const distance = (plan: Planned): number => Math.abs(daysBetween(plan.issueDate ?? due, due));
  let best: Planned | null = null;
  for (const plan of fitting) if (best === null || distance(plan) < distance(best)) best = plan;
  return best;
}

function paidInFull(plan: Planned, total: number, number: number, today: string): void {
  const paidOn = minDay(addDays(plan.issueDate!, 5 + ((number * 7) % 21)), today);
  if (number % 2 === 0) {
    const later = minDay(addDays(paidOn, 5 + (number % 11)), today);
    const first = Math.floor((total * 3) / 5);
    plan.paid = [
      [paidOn, first],
      [later, total - first],
    ];
  } else plan.paid = [[paidOn, total]];
}

class Plan {
  plans: Planned[];
  private readonly latest: Set<number>;

  constructor(
    wins: Deal[],
    private readonly today: string,
    private readonly terms: number,
    private readonly totals: Map<number, number>,
  ) {
    const drafts = draftsOf(wins, today);
    this.plans = wins.map((deal) => ({
      deal,
      issueDate: drafts.has(deal.id) ? null : (deal.close_date as string),
      status: drafts.has(deal.id) ? DRAFT : ISSUED,
      paid: [],
      voidedOn: null,
      leftUnpaid: false,
    }));
    this.latest = latestOfEachMonth(wins);
    this.voidAndInvoiceAgain();
    this.pay();
  }

  private issued(): Planned[] {
    return this.plans.filter((plan) => plan.status === ISSUED && plan.paid.length === 0 && !plan.leftUnpaid);
  }

  private due(plan: Planned): string {
    return addDays(plan.issueDate!, this.terms);
  }

  private voidAndInvoiceAgain(): void {
    const older = this.issued().filter((plan) => plan.issueDate && this.due(plan) < this.today);
    const target = addDays(this.today, -VOIDED_DAYS_AGO);
    let voided = older[0]!;
    for (const plan of older) {
      if (Math.abs(daysBetween(plan.issueDate!, target)) < Math.abs(daysBetween(voided.issueDate!, target)))
        voided = plan;
    }
    voided.status = VOID;
    voided.voidedOn = addDays(voided.issueDate!, 3);
    const again: Planned = {
      deal: voided.deal,
      issueDate: addDays(voided.issueDate!, 4),
      status: ISSUED,
      paid: [],
      voidedOn: null,
      leftUnpaid: false,
    };
    this.plans.push(again);
    paidInFull(again, this.totals.get(voided.deal.id)!, 1, this.today);
  }

  private pay(): void {
    const oldest = this.issued()[0]!;
    const total = this.totals.get(oldest.deal.id)!;
    oldest.paid = [
      [oldest.issueDate!, Math.floor(total / 2)],
      [addDays(oldest.issueDate!, 12), total - Math.floor(total / 2)],
    ];
    this.overdue();
    const notDue = this.issued().filter((plan) => this.due(plan) >= this.today);
    const partPaid = Math.max(Math.min(PART_PAID_NOT_DUE, notDue.length - KEPT_ISSUED), 0);
    for (const [number, plan] of notDue.slice(0, partPaid).entries()) this.partPaid(plan, 30 + number * 5, 5 + number);
    const paidEarly = notDue.slice(partPaid, Math.max(notDue.length - KEPT_ISSUED, partPaid));
    const pastDue = this.issued().filter((plan) => paidEarly.includes(plan) || this.due(plan) < this.today);
    for (const [number, plan] of pastDue.entries())
      paidInFull(plan, this.totals.get(plan.deal.id)!, number, this.today);
    const late = pastDue.filter((plan) => !this.latest.has(plan.deal.id));
    if (late.length) late.at(-1)!.paid = [[this.today, this.totals.get(late.at(-1)!.deal.id)!]];
  }

  private overdue(): void {
    const inGroup = new Map<string, Set<number | null>>();
    for (const [daysLate, share] of OVERDUE) {
      const overdue = this.issued().filter((plan) => this.due(plan) < this.today);
      const mayBeUnpaid = overdue.filter((plan) => share || !this.latest.has(plan.deal.id));
      const group = lateGroup(addDays(this.today, -daysLate), this.today);
      if (!inGroup.has(group)) inGroup.set(group, new Set());
      const taken = inGroup.get(group)!;
      const chosen = closest(mayBeUnpaid, daysLate, this.today, this.terms, taken);
      if (chosen === null) continue;
      taken.add(chosen.deal.organization_id as number | null);
      if (share) this.partPaid(chosen, share, 6);
      else chosen.leftUnpaid = true;
    }
  }

  private partPaid(plan: Planned, share: number, daysAfter: number): void {
    const paidOn = minDay(addDays(plan.issueDate!, daysAfter), this.today);
    plan.paid = [[paidOn, Math.floor((this.totals.get(plan.deal.id)! * share) / 100)]];
  }
}

function reference(method: string, number: number): string | null {
  if (method === "bank_transfer" && number % 2 === 0) return `Wire ${4400 + ((number * 37) % 600)}`;
  if (method === "check") return `Check ${1100 + ((number * 13) % 400)}`;
  return null;
}

function issuedValues(
  plan: Planned,
  lines: SampleLine[],
  settings: Settings,
  database: Database,
  issuedAt: Date,
): Values {
  const totals = tax.totals(lines, settings.tax_rate);
  const taken = take(database, "invoice");
  const values: Values = {
    status: plan.status === VOID ? VOID : ISSUED,
    number: taken.number,
    issue_order: taken.count,
    issue_date: plan.issueDate,
    due_date: addDays(plan.issueDate!, settings.payment_terms_days),
    organization_id: plan.deal.organization_id,
    company_name: settings.company_name,
    company_address: settings.address,
    company_email: settings.email,
    company_phone: settings.phone,
    tax_label: settings.tax_label,
    tax_rate: settings.tax_rate,
    subtotal_cents: totals.subtotal_cents,
    tax_cents: totals.tax_cents,
    total_cents: totals.total_cents,
    issued_by: added(issuedAt).created_by,
    ...changed(issuedAt),
  };
  return values;
}

function write(
  database: Database,
  plan: Planned,
  lines: SampleLine[],
  settings: Settings,
  number: number,
  quoteId: number | null,
): void {
  const deal = plan.deal;
  const wonAt = new Date(`${deal.won_at.replace(" ", "T")}Z`).getTime() + AN_HOUR;
  const base = moment(plan.issueDate ?? (deal.close_date as string), number);
  const addedAt = new Date(Math.max(base.getTime(), wonAt));
  const issuedAt = new Date(addedAt.getTime() + AN_HOUR);
  const values: Values = {
    deal_id: deal.id,
    status: DRAFT,
    quote_id: quoteId,
    bill_to: billTo(deal.organization_name, deal.contact_name, deal.contact_email),
    ...added(addedAt),
  };
  if (plan.issueDate !== null) {
    Object.assign(values, issuedValues(plan, lines, settings, database, issuedAt));
    if (plan.voidedOn !== null) {
      const voidedAt = moment(plan.voidedOn, number);
      Object.assign(values, { voided_by: values.issued_by, voided_at: stored(voidedAt), ...changed(voidedAt) });
    }
  }
  const invoiceId = insert(database, "invoices", values);
  if (plan.issueDate !== null) {
    books.invoiceIssued(database, {
      invoiceId,
      on: plan.issueDate,
      subtotalCents: values.subtotal_cents as number,
      taxCents: values.tax_cents as number,
      totalCents: values.total_cents as number,
      number: values.number as string,
      now: issuedAt,
    });
    if (plan.voidedOn !== null) {
      books.reverse(database, books.invoiceSource(invoiceId), {
        event: "invoice_voided",
        now: new Date(`${(values.voided_at as string).replace(" ", "T")}Z`),
      });
    }
  }
  for (const [place, line] of lines.entries()) {
    insert(database, "invoice_lines", {
      invoice_id: invoiceId,
      position: place + 1,
      created_at: stored(addedAt),
      ...line,
    });
  }
  for (const [paidNumber, [paidOn, cents]] of plan.paid.entries()) {
    const method = METHODS[(number + paidNumber) % METHODS.length]!;
    const recordedAt = new Date(
      Math.max(moment(paidOn, number + paidNumber).getTime(), addedAt.getTime() + 2 * AN_HOUR),
    );
    const paymentId = insert(database, "payments", {
      invoice_id: invoiceId,
      paid_on: paidOn,
      amount_cents: cents,
      method,
      reference: reference(method, number),
      created_at: stored(recordedAt),
      created_by: added(recordedAt).created_by,
    });
    books.paymentRecorded(database, {
      paymentId,
      invoiceId,
      on: paidOn,
      cents,
      number: values.number as string,
      now: recordedAt,
    });
  }
}

export function fillInvoiceSample(database: Database, clock: Clock): void {
  const today = clock.today();
  const wins = wonDeals(database, today);
  const list = priceList(database);
  if (wins.length === 0 || list.size === 0) return;
  const settings = currentSettings(database);
  const lines = new Map(wins.map((deal) => [deal.id, soldLines(list, deal.value as number)]));
  const totals = new Map(wins.map((deal) => [deal.id, tax.totals(lines.get(deal.id)!, settings.tax_rate).total_cents]));
  const planned = new Plan(wins, today, settings.payment_terms_days, totals).plans;
  const inOrder = [...planned].sort((a, b) => {
    const [x, y] = [a.issueDate ?? "9999-12-31", b.issueDate ?? "9999-12-31"];
    return x < y ? -1 : x > y ? 1 : a.deal.id - b.deal.id;
  });
  const accepted = new Map(
    rows<{ deal_id: number; id: number }>(database, "SELECT deal_id, id FROM quotes WHERE status = 'accepted'").map(
      (row) => [row.deal_id, row.id],
    ),
  );
  for (const [number, plan] of inOrder.entries()) {
    const quoteId = accepted.get(plan.deal.id) ?? null;
    accepted.delete(plan.deal.id);
    write(database, plan, lines.get(plan.deal.id)!, settings, number, quoteId);
  }
}

import type { Database } from "../database.js";
import {
  added,
  addDays,
  changed,
  insert,
  localDay,
  one,
  rows,
  stored,
  daysBetween,
  type Row,
  type Values,
} from "../common.js";
import { take } from "../company/documents.js";
import type { Clock } from "../http.js";
import { moment } from "../sample-time.js";
import { linesToward, priceList, soldLines, type PriceList, type SampleLine } from "../sample-lines.js";
import { fixedDetails } from "./routes.js";

const VALID_FOR = 30;

// What happens to the quotes on each deal in Proposal and Negotiation, oldest first, deal by deal.
const PLAYS: string[][] = [
  ["sent"],
  ["draft"],
  ["sent", "draft"],
  ["sent"],
  ["draft"],
  ["sent", "sent"],
  ["draft"],
  ["sent"],
  ["declined after sending", "sent copy"],
  ["expired", "draft"],
  ["sent", "sent"],
  ["expired", "sent"],
  ["sent", "draft"],
  ["declined draft", "draft copy"],
  ["sent"],
  ["sent", "draft"],
];

type Plan = {
  dealId: number;
  status: string;
  quoteDate: string;
  lines: SampleLine[];
  createdAt: Date;
  validUntil: string | null;
  sentOn: string | null;
  decidedOn: string | null;
  changed: Values;
};

const asDate = (text: string): Date => new Date(`${text.replace(" ", "T")}Z`);
const later = (day: string, number: number, than: Date): Date => {
  const after = new Date(than.getTime() + 2 * 3_600_000);
  const at = moment(day, number);
  return at > after ? at : after;
};

function firstMoveTo(database: Database, dealId: number, stage: string): { changed_at: Date } {
  const row = one<Row & { changed_at: string }>(
    database,
    "SELECT changed_at FROM stage_changes WHERE deal_id = ? AND to_stage = ? ORDER BY changed_at LIMIT 1",
    dealId,
    stage,
  )!;
  return { changed_at: asDate(row.changed_at) };
}

function startOfMonth(today: string, monthsBack: number): string {
  const index = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1 - monthsBack;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}

function pricedByHand(lines: SampleLine[], percentOff: number): SampleLine[] {
  const [first, ...rest] = lines as [SampleLine, ...SampleLine[]];
  return [{ ...first, unit_price_cents: Math.floor((first.unit_price_cents * (100 - percentOff)) / 100) }, ...rest];
}

function accepted(database: Database, deal: Row & Values, number: number, list: PriceList): Plan {
  const proposal = firstMoveTo(database, deal.id, "proposal");
  const won = firstMoveTo(database, deal.id, "won");
  const quoteDate = addDays(localDay(proposal.changed_at), 1);
  return {
    dealId: deal.id,
    status: "accepted",
    quoteDate,
    lines: soldLines(list, deal.value as number),
    createdAt: moment(quoteDate, number),
    validUntil: null,
    sentOn: addDays(quoteDate, 1),
    decidedOn: deal.close_date as string,
    changed: changed(won.changed_at),
  };
}

function played(plan: Plan, play: string, number: number, today: string, laterDay: string): Plan {
  const day = plan.quoteDate;
  if (play === "draft" || play === "draft copy") {
    plan.status = "draft";
    if (number % 3 === 1) plan.changed = changed(new Date(plan.createdAt.getTime() + 3 * 3_600_000));
  } else if (play === "sent" || play === "sent copy" || play === "expired") {
    plan.status = "sent";
    plan.sentOn = day;
    plan.changed = changed(later(day, number + 1, plan.createdAt));
    if (play === "expired") {
      const shortened = addDays(today, -1) < addDays(day, 14) ? addDays(today, -1) : addDays(day, 14);
      plan.validUntil = shortened > day ? shortened : day;
    }
  } else {
    plan.status = "declined";
    plan.decidedOn = laterDay;
    plan.sentOn = play === "declined after sending" ? day : null;
    plan.changed = changed(later(laterDay, number + 1, plan.createdAt));
  }
  return plan;
}

function openQuotes(
  database: Database,
  deal: Row & Values,
  plays: string[],
  number: number,
  today: string,
  list: PriceList,
): Plan[] {
  const proposalDay = addDays(localDay(firstMoveTo(database, deal.id, "proposal").changed_at), 1);
  const firstDay = proposalDay < today ? proposalDay : today;
  const days = [firstDay, addDays(firstDay, Math.floor(daysBetween(today, firstDay) / 2))];
  const made: Plan[] = [];
  for (const [turn, play] of plays.entries()) {
    const quoteNumber = number + turn;
    let lines = linesToward(list, quoteNumber, (deal.value as number) * 90);
    if (play.endsWith("copy")) lines = pricedByHand(made.at(-1)!.lines, 5);
    else if (quoteNumber % 3 === 0) lines = pricedByHand(lines, 10);
    const plan: Plan = {
      dealId: deal.id,
      status: play,
      quoteDate: days[turn]!,
      lines,
      createdAt: moment(days[turn]!, quoteNumber),
      validUntil: null,
      sentOn: null,
      decidedOn: null,
      changed: {},
    };
    made.push(played(plan, play, quoteNumber, today, days.at(-1)!));
  }
  return made;
}

function plans(database: Database, today: string): Plan[] {
  const list = priceList(database);
  const quoting = ["proposal", "negotiation"];
  const openDeals = rows<Row & Values>(
    database,
    "SELECT * FROM deals WHERE stage IN ('proposal','negotiation') ORDER BY id",
  );
  const ordered = [...openDeals].sort(
    (a, b) => quoting.indexOf(a.stage as string) - quoting.indexOf(b.stage as string),
  );
  const all: Plan[] = [];
  for (const [place, deal] of ordered.entries()) {
    all.push(...openQuotes(database, deal, PLAYS[place % PLAYS.length]!, place * 2, today, list));
  }
  const since = startOfMonth(today, 2);
  const won = rows<Row & Values>(
    database,
    "SELECT * FROM deals WHERE stage = 'won' AND close_date >= ? ORDER BY id",
    since,
  );
  all.push(...won.map((deal, place) => accepted(database, deal, place, list)));
  return all.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

export function fillQuoteSample(database: Database, clock: Clock): void {
  const today = clock.today();
  for (const plan of plans(database, today)) {
    const details = plan.status !== "draft" ? fixedDetails(database, plan.dealId) : {};
    const quoteId = insert(database, "quotes", {
      number: take(database, "quote").number,
      deal_id: plan.dealId,
      status: plan.status,
      quote_date: plan.quoteDate,
      valid_until: plan.validUntil ?? addDays(plan.quoteDate, VALID_FOR),
      subtotal_cents: plan.lines.reduce((sum, line) => sum + line.quantity * line.unit_price_cents, 0),
      sent_on: plan.sentOn,
      decided_on: plan.decidedOn,
      ...details,
      ...added(plan.createdAt),
      ...plan.changed,
    });
    for (const [place, line] of plan.lines.entries()) {
      insert(database, "quote_lines", {
        quote_id: quoteId,
        position: place + 1,
        ...line,
        created_at: stored(plan.createdAt),
        updated_at: stored(plan.createdAt),
      });
    }
  }
}

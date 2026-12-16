/**
 * The cash flow, GET /cash-flow, and a month's list, GET /cash-flow/expected.
 *
 * Every figure is worked out from what the areas give each time it's asked for, with the backend's today,
 * and none is stored. The areas' cash comes from the registry, so this names none of them.
 */
import type { Database } from "../database.js";
import { addDays } from "../days.js";
import { HttpError, ok, type Context, type Reply, type Router } from "../http.js";
import { FORECAST, lastMonths, monthKey, nextMonths, type Month } from "../chartMonths.js";
import { allCash, type Cash, type CashItem, type Flow } from "../registry.js";
import { get, type Row } from "../sql.js";
import { Problems } from "../validation.js";

const MONTH_MESSAGE = "Choose a month, such as 2026-12";
const MONTH_PATTERN = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

type Sum = { cents: bigint; count: number };
const emptySums = (): Record<Flow, Sum> => ({
  in: { cents: 0n, count: 0 },
  out: { cents: 0n, count: 0 },
  likely: { cents: 0n, count: 0 },
});

/** One month's money, as it's folded together. */
type Tally = {
  moved: Record<Flow, Sum>;
  expected: Record<Flow, Sum>;
  /** What moved in it from the opening balance's date on, in less out, which its balance counts. */
  counted: bigint;
};
type Opening = { cents: bigint; on: string };

function readOpening(settings: Row): Opening | null {
  if (settings.opening_balance_on === null) return null;
  return { cents: BigInt(settings.opening_balance_cents as number), on: settings.opening_balance_on as string };
}

const net = (flow: Flow, cents: bigint) => (flow === "in" ? cents : -cents);

/** The later of the day and tomorrow, because the forecast starts tomorrow. */
function expectedOn(day: string, today: string): string {
  const tomorrow = addDays(today, 1);
  return day > tomorrow ? day : tomorrow;
}

/**
 * Each month's money in and out, and what moved from the opening balance's date up to the chart's first
 * day, which the first balance starts from.
 */
function foldMoved(
  database: Database,
  cash: readonly Cash[],
  tallies: Map<string, Tally>,
  firstDay: string,
  opening: Opening | null,
  today: string,
): bigint {
  const since = opening === null || firstDay < opening.on ? firstDay : opening.on;
  let before = 0n;
  for (const area of cash) {
    for (const day of area.moved?.(database, since) ?? []) {
      // The saves refuse a payment or a paid bill after today, so nothing has moved in the forecast.
      if (day.on > today) continue;
      const counted = opening !== null && day.on >= opening.on ? net(area.flow, day.cents) : 0n;
      if (day.on < firstDay) {
        before += counted;
        continue;
      }
      const tally = tallies.get(monthKey(day.on))!;
      tally.moved[area.flow].cents += day.cents;
      tally.moved[area.flow].count += day.count;
      tally.counted += counted;
    }
  }
  return before;
}

/** Everything each area expects, with the day it's expected, never before tomorrow. */
function* expectedItems(
  database: Database,
  cash: readonly Cash[],
  settings: Row,
  today: string,
): Generator<[Flow, string, CashItem]> {
  for (const area of cash) {
    for (const item of area.expected(database, settings)) yield [area.flow, expectedOn(item.paysOn, today), item];
  }
}

const kindOf = (index: number, current: number) =>
  index < current ? "past" : index === current ? "current" : "forecast";

type MonthReply = ReturnType<typeof monthReply>;

function monthReply(month: Month, tally: Tally, kind: string) {
  return {
    month: month.key,
    label: month.label,
    year: month.year,
    kind,
    in_cents: String(tally.moved.in.cents),
    in_count: tally.moved.in.count,
    out_cents: String(tally.moved.out.cents),
    out_count: tally.moved.out.count,
    expected_in_cents: String(tally.expected.in.cents),
    expected_in_count: tally.expected.in.count,
    expected_out_cents: String(tally.expected.out.cents),
    expected_out_count: tally.expected.out.count,
    likely_cents: String(tally.expected.likely.cents),
    likely_count: tally.expected.likely.count,
    balance_cents: null as string | null,
    balance_with_deals_cents: null as string | null,
  };
}

/** Each month's balance at its end, from the opening balance's month on. The likely deals are added up beside it, never into it. */
function addBalances(reply: MonthReply[], shown: Month[], tallies: Map<string, Tally>, start: bigint): void {
  let balance = start;
  let likely = 0n;
  for (const [index, month] of reply.entries()) {
    const tally = tallies.get(shown[index]!.key)!;
    balance += tally.counted + tally.expected.in.cents - tally.expected.out.cents;
    likely += tally.expected.likely.cents;
    month.balance_cents = String(balance);
    month.balance_with_deals_cents = String(balance + likely);
  }
}

function settingsRow(database: Database): Row {
  // A new database has no settings row until the company's sample data or its first save: no opening balance.
  return (
    get(database, "SELECT * FROM company_settings WHERE id = 1") ?? {
      opening_balance_on: null,
      opening_balance_cents: null,
    }
  );
}

function cashFlow(context: Context): Reply {
  const { database, clock } = context;
  const today = clock.today();
  const cash = allCash();
  const shown = [...lastMonths(today), ...nextMonths(today)];
  const tallies = new Map<string, Tally>(
    shown.map((month) => [month.key, { moved: emptySums(), expected: emptySums(), counted: 0n }]),
  );
  const settings = settingsRow(database);
  const opening = readOpening(settings);
  const before = foldMoved(database, cash, tallies, shown[0]!.firstDay, opening, today);
  for (const [flow, on, item] of expectedItems(database, cash, settings, today)) {
    // Anything expected after the third forecast month is left out, though it's still owed.
    const tally = tallies.get(monthKey(on));
    if (tally === undefined) continue;
    tally.expected[flow].cents += BigInt(item.cents);
    tally.expected[flow].count += 1;
  }
  const current = shown.length - FORECAST - 1;
  const reply = shown.map((month, index) => monthReply(month, tallies.get(month.key)!, kindOf(index, current)));
  if (opening === null) {
    return ok({
      today,
      opening: null,
      cash_today: null,
      forecast_end: null,
      forecast_end_with_deals: null,
      months: reply,
    });
  }
  // The line starts in the opening balance's month, and the months before it have no balance.
  const found = shown.findIndex((month) => month.lastDay >= opening.on);
  const starts = found === -1 ? shown.length : found;
  addBalances(reply.slice(starts), shown.slice(starts), tallies, opening.cents + before);
  const everyCounted = [...tallies.values()].reduce((sum, tally) => sum + tally.counted, 0n);
  return ok({
    today,
    opening: { balance_cents: String(opening.cents), on: opening.on },
    cash_today: String(opening.cents + before + everyCounted),
    forecast_end: reply.at(-1)!.balance_cents,
    forecast_end_with_deals: reply.at(-1)!.balance_with_deals_cents,
    months: reply,
  });
}

function group(found: [string, CashItem][]) {
  found.sort(([a, first], [b, second]) => (a < b ? -1 : a > b ? 1 : first.id - second.id));
  return {
    total_cents: String(found.reduce((sum, [, item]) => sum + BigInt(item.cents), 0n)),
    items: found.map(([on, item]) => ({
      id: item.id,
      name: item.name,
      organization: item.organization,
      due_on: item.dueOn,
      expected_on: on,
      cents: String(item.cents),
      days_paid_late: item.daysPaidLate,
    })),
  };
}

/** This month, from tomorrow, or one of the three after it. A past month's money has already moved. */
function expected(context: Context): Reply {
  const { database, clock } = context;
  const today = clock.today();
  const problems = new Problems();
  const month = context.query.getAll("month").at(-1);
  if (month === undefined || !MONTH_PATTERN.test(month)) problems.add("month", MONTH_MESSAGE);
  problems.throwIfAny();
  const listed = [...lastMonths(today, 1), ...nextMonths(today)].map((each) => each.key);
  if (!listed.includes(month!)) throw new HttpError(404, "That month isn't in the forecast");
  const found: Record<Flow, [string, CashItem][]> = { in: [], out: [], likely: [] };
  for (const [flow, on, item] of expectedItems(database, allCash(), settingsRow(database), today)) {
    if (monthKey(on) === month) found[flow].push([on, item]);
  }
  return ok({ month, coming_in: group(found.in), going_out: group(found.out), likely_deals: group(found.likely) });
}

export function cashFlowRoutes(router: Router): void {
  router.get("/api/cash-flow", cashFlow);
  router.get("/api/cash-flow/expected", expected);
}

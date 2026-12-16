import type { Database } from "../database.js";
import { ok, type Router } from "../http.js";
import { formatTime } from "../dates.js";
import { lastMonths, monthKey } from "../months.js";
import { expectedRevenue, isLate, isOpen, OPEN_STAGES } from "./rules.js";
import * as timeline from "./timeline.js";

const RECENT = 10;
// New to Won. Lost isn't a step on the way to a sale.
const FUNNEL_STAGES = ["new", "qualified", "proposal", "negotiation", "won"] as const;

type Deal = {
  id: number;
  stage: string;
  value: number;
  probability: number;
  close_date: string;
  furthest_before: number | null;
};

/** A percentage, with halves rounding up. Zero when there's nothing to divide by. */
const wholePercent = (part: number, whole: number) =>
  whole === 0 ? 0 : Math.floor((part * 200 + whole) / (whole * 2));
const sum = (deals: Deal[]) => deals.reduce((total, deal) => total + deal.value, 0);

function monthSeries(won: Deal[], today: string) {
  const months = lastMonths(today).map((month) => ({ month: month.key, label: month.label, revenue: 0, deals: 0 }));
  for (const deal of won) {
    const item = months.find((each) => each.month === monthKey(deal.close_date));
    if (item) {
      item.revenue += deal.value;
      item.deals += 1;
    }
  }
  return months;
}

/** Value that has reached each stage, from each deal's furthest stage so far. The history counts, so moving back removes nothing. */
function funnel(deals: Deal[]) {
  const reached = FUNNEL_STAGES.map(() => 0);
  for (const deal of deals) {
    const furthest = Math.max(Math.max(FUNNEL_STAGES.indexOf(deal.stage as never), 0), deal.furthest_before ?? 0);
    for (let place = 0; place <= furthest; place++) reached[place]! += deal.value;
  }
  return FUNNEL_STAGES.map((stage, place) => ({
    stage,
    value: reached[place]!,
    carried: place === 0 || reached[place - 1] === 0 ? null : wholePercent(reached[place]!, reached[place - 1]!),
  }));
}

function followUps(database: Database, today: string) {
  const rows = database
    .prepare(
      `SELECT activities.id, activities.description, activities.follow_up_date, activities.contact_id, contacts.name AS contact_name,
              activities.deal_id, deals.name AS deal_name
         FROM activities LEFT JOIN contacts ON activities.contact_id = contacts.id LEFT JOIN deals ON activities.deal_id = deals.id
        WHERE activities.follow_up_date IS NOT NULL AND activities.follow_up_done = 0
        ORDER BY activities.follow_up_date, activities.id`,
    )
    .all() as {
    id: number;
    description: string;
    follow_up_date: string;
    contact_id: number | null;
    contact_name: string;
    deal_id: number | null;
    deal_name: string;
  }[];
  const items = rows.map((row) => ({
    id: row.id,
    description: row.description,
    follow_up_date: row.follow_up_date,
    overdue: row.follow_up_date < today,
    about:
      row.deal_id !== null
        ? { kind: "deal", id: row.deal_id, name: row.deal_name }
        : { kind: "contact", id: row.contact_id, name: row.contact_name },
  }));
  const overdue = items.filter((item) => item.overdue).length;
  return { overdue, upcoming: items.length - overdue, items };
}

const FURTHEST_IN_HISTORY = `
  SELECT deal_id, max(CASE stage WHEN 'new' THEN 0 WHEN 'qualified' THEN 1 WHEN 'proposal' THEN 2 WHEN 'negotiation' THEN 3 WHEN 'won' THEN 4 END) AS place
    FROM (SELECT deal_id, from_stage AS stage FROM stage_changes UNION ALL SELECT deal_id, to_stage FROM stage_changes)
   GROUP BY deal_id`;

export function dashboardRoutes(router: Router): void {
  router.get("/api/dashboard", ({ database, clock }) => {
    const today = clock.today();
    const all = database
      .prepare(
        `SELECT deals.id, deals.stage, deals.value, deals.probability, deals.close_date, history.place AS furthest_before
           FROM deals LEFT JOIN (${FURTHEST_IN_HISTORY}) AS history ON history.deal_id = deals.id`,
      )
      .all() as Deal[];
    const waiting = followUps(database, today);
    const recent = timeline.recent(database, formatTime(clock.now()), RECENT);
    const open = all.filter((deal) => isOpen(deal.stage));
    const months = monthSeries(
      all.filter((deal) => deal.stage === "won"),
      today,
    );
    const openValue = sum(open);
    const expected = open.reduce((total, deal) => total + expectedRevenue(deal.value, deal.probability), 0);
    return ok({
      today,
      overdue_follow_ups: waiting.overdue,
      late_deals: open.filter((deal) => isLate(deal.stage, deal.close_date, today)).length,
      revenue_this_month: months.at(-1)!.revenue,
      revenue_last_month: months.at(-2)!.revenue,
      deals_won_this_month: months.at(-1)!.deals,
      deals_won_last_month: months.at(-2)!.deals,
      open_pipeline: openValue,
      open_deals: open.length,
      expected_revenue: expected,
      expected_share: wholePercent(expected, openValue),
      months,
      band: OPEN_STAGES.map((stage) => {
        const inStage = open.filter((deal) => deal.stage === stage);
        return { stage, value: sum(inStage), count: inStage.length };
      }),
      funnel: funnel(all),
      follow_ups: waiting,
      recent,
    });
  });
}

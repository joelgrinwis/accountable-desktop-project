import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { emptyApp, NOW, TODAY, type Body, type TestApp } from "../area-testing.js";
import { addDays, stored } from "../common.js";
import { activity, deal } from "./testing.js";

const dashboard = async (t: TestApp): Promise<Body> => {
  const reply = await t.get("/api/dashboard");
  expect(reply.status).toBe(200);
  return reply.body;
};
const month = (body: Body, key: string) => (body.months as Body[]).find((item) => item.month === key);
const hoursAgo = (hours: number) => stored(new Date(NOW.getTime() - hours * 3600_000));
const ahead = (days: number) => addDays(TODAY, days);

describe("the dashboard", () => {
  it("test_an_empty_database", async () => {
    const t = emptyApp();
    const body = await dashboard(t);
    expect(body.overdue_follow_ups).toBe(0);
    expect(body.late_deals).toBe(0);
    expect(body.revenue_this_month).toBe(0);
    expect(body.revenue_last_month).toBe(0);
    expect(body.deals_won_this_month).toBe(0);
    expect(body.open_pipeline).toBe(0);
    expect(body.open_deals).toBe(0);
    expect(body.expected_revenue).toBe(0);
    expect(body.expected_share).toBe(0);
    expect(body.months as Body[]).toHaveLength(12);
    expect((body.months as Body[]).every((item) => item.revenue === 0 && item.deals === 0)).toBe(true);
    expect((body.band as Body[]).map((stage) => stage.value)).toEqual([0, 0, 0, 0]);
    expect((body.funnel as Body[]).map((stage) => stage.value)).toEqual([0, 0, 0, 0, 0]);
    expect((body.funnel as Body[]).map((stage) => stage.carried)).toEqual([null, null, null, null, null]);
    expect(body.follow_ups).toEqual({ overdue: 0, upcoming: 0, items: [] });
    expect(body.recent).toEqual([]);
  });

  it("test_summary_counts", async () => {
    const t = emptyApp();
    deal(t, "Late one", { close_date: ahead(-1) });
    deal(t, "Late two", { stage: "proposal", close_date: ahead(-40) });
    deal(t, "Due today", { close_date: TODAY });
    deal(t, "Won long ago", { stage: "won", close_date: ahead(-40) });
    const plain = deal(t, "Plain");
    activity(t, { deal_id: plain, follow_up_date: ahead(-1) });
    activity(t, { deal_id: plain, follow_up_date: ahead(-9) });
    activity(t, { deal_id: plain, follow_up_date: ahead(-2), follow_up_done: 1 });
    activity(t, { deal_id: plain, follow_up_date: TODAY });

    const body = await dashboard(t);
    expect(body.overdue_follow_ups).toBe(2);
    expect(body.late_deals).toBe(2);
  });

  it("test_headline_figures", async () => {
    const t = emptyApp();
    deal(t, "This month", { stage: "won", value: 30000, close_date: "2026-10-02" });
    deal(t, "This month too", { stage: "won", value: 12000, close_date: "2026-10-30" });
    deal(t, "Last month", { stage: "won", value: 7000, close_date: "2026-09-30" });
    deal(t, "Open", { stage: "new", value: 1000 });
    deal(t, "Open too", { stage: "negotiation", value: 2000 });
    deal(t, "Lost", { stage: "lost", value: 9000, close_date: "2026-10-03" });

    const body = await dashboard(t);
    expect(body.revenue_this_month).toBe(42000);
    expect(body.revenue_last_month).toBe(7000);
    expect(body.deals_won_this_month).toBe(2);
    expect(body.deals_won_last_month).toBe(1);
    expect(body.open_pipeline).toBe(3000);
    expect(body.open_deals).toBe(2);
    expect(body.expected_revenue).toBe(50 + 1400);
    expect(body.expected_share).toBe(48);
  });

  it("test_the_expected_share_rounds_a_half_up", async () => {
    const t = emptyApp();
    deal(t, "Annual support", { value: 1000, probability: 25 });
    deal(t, "Annual support", { value: 1000, probability: 26 });
    expect((await dashboard(t)).expected_share).toBe(26);
  });

  it("test_the_pipeline_band", async () => {
    const t = emptyApp();
    deal(t, "One", { stage: "new", value: 1000 });
    deal(t, "Two", { stage: "new", value: 2000 });
    deal(t, "Three", { stage: "proposal", value: 5000 });
    deal(t, "Won", { stage: "won", value: 9000, close_date: TODAY });

    expect((await dashboard(t)).band).toEqual([
      { stage: "new", value: 3000, count: 2 },
      { stage: "qualified", value: 0, count: 0 },
      { stage: "proposal", value: 5000, count: 1 },
      { stage: "negotiation", value: 0, count: 0 },
    ]);
  });

  it("test_the_twelve_month_series_covers_the_current_month_with_gaps_as_zero", async () => {
    const t = emptyApp();
    deal(t, "Now", { stage: "won", value: 10, close_date: "2026-10-15" });
    deal(t, "Oldest kept", { stage: "won", value: 20, close_date: "2025-11-01" });
    deal(t, "Too old", { stage: "won", value: 40, close_date: "2025-10-31" });

    const body = await dashboard(t);

    const months = body.months as Body[];
    expect(months[0]!.month).toBe("2025-11");
    expect(months.at(-1)!.month).toBe("2026-10");
    expect(months.map((item) => item.label).slice(0, 3)).toEqual(["Nov", "Dec", "Jan"]);
    expect(month(body, "2026-10")!.revenue).toBe(10);
    expect(month(body, "2025-11")!.revenue).toBe(20);
    expect(month(body, "2026-05")).toEqual({ month: "2026-05", label: "May", revenue: 0, deals: 0 });
    expect(months.reduce((sum, item) => sum + (item.revenue as number), 0)).toBe(30);
  });

  it("test_month_boundaries", async () => {
    const t = emptyApp();
    deal(t, "Last of Sep", { stage: "won", value: 1, close_date: "2026-09-30" });
    deal(t, "First of Oct", { stage: "won", value: 2, close_date: "2026-10-01" });

    const body = await dashboard(t);
    expect(month(body, "2026-09")!.revenue).toBe(1);
    expect(month(body, "2026-10")!.revenue).toBe(2);
  });

  it("test_an_edited_close_date_moves_the_win_to_another_month", async () => {
    const t = emptyApp();
    const made = deal(t, "Annual support", { stage: "won", value: 500, close_date: "2026-10-20" });
    await t.patch(`/api/deals/${made}`, { close_date: "2026-09-20" });

    const body = await dashboard(t);
    expect(body.revenue_this_month).toBe(0);
    expect(body.revenue_last_month).toBe(500);
  });

  it("test_a_reopened_deal_leaves_the_revenue", async () => {
    const t = emptyApp();
    const made = deal(t, "Annual support", { stage: "won", value: 500, close_date: "2026-10-20" });
    expect((await dashboard(t)).revenue_this_month).toBe(500);

    await t.post(`/api/deals/${made}/move`, { stage: "proposal" });

    const body = await dashboard(t);
    expect(body.revenue_this_month).toBe(0);
    expect(body.open_pipeline).toBe(500);
  });

  it("test_a_deal_marked_won_counts_this_month", async () => {
    const t = emptyApp();
    const made = deal(t, "Annual support", { value: 800 });
    await t.post(`/api/deals/${made}/move`, { stage: "won" });
    const body = await dashboard(t);
    expect(body.revenue_this_month).toBe(800);
    expect(body.deals_won_this_month).toBe(1);
  });

  it("test_follow_up_order_overdue_oldest_first_then_upcoming", async () => {
    const t = emptyApp();
    const made = deal(t);
    for (const [description, days] of [
      ["Soon", 3],
      ["Very late", -9],
      ["Today", 0],
      ["Bit late", -1],
      ["Later", 8],
    ] as const)
      activity(t, { deal_id: made, description, follow_up_date: ahead(days) });

    const followUps = (await dashboard(t)).follow_ups as Body & { items: Body[] };

    expect(followUps.items.map((item) => item.description)).toEqual([
      "Very late",
      "Bit late",
      "Today",
      "Soon",
      "Later",
    ]);
    expect(followUps.items.map((item) => item.overdue)).toEqual([true, true, false, false, false]);
    expect([followUps.overdue, followUps.upcoming]).toEqual([2, 3]);
  });

  it("test_a_done_follow_up_leaves_the_list", async () => {
    const t = emptyApp();
    const logged = activity(t, { deal_id: deal(t), follow_up_date: TODAY });
    await t.patch(`/api/activities/${logged}`, { follow_up_done: true });
    expect(((await dashboard(t)).follow_ups as Body).items).toEqual([]);
  });

  it("test_follow_ups_link_to_their_contact_or_deal", async () => {
    const t = emptyApp();
    const contact = t.make.contact();
    const made = deal(t, "Linked deal", { main_contact_id: contact });
    activity(t, { deal_id: made, follow_up_date: TODAY });
    activity(t, { contact_id: contact, follow_up_date: TODAY });

    const about = (((await dashboard(t)).follow_ups as Body).items as Body[]).map((item) => item.about);
    expect(about).toEqual([
      { kind: "deal", id: made, name: "Linked deal" },
      { kind: "contact", id: contact, name: "Sam Carter" },
    ]);
  });

  it("test_recent_activity_is_the_ten_newest", async () => {
    const t = emptyApp();
    const made = deal(t);
    for (let hours = 0; hours < 14; hours++)
      activity(t, { deal_id: made, description: `${hours}h ago`, occurred_at: hoursAgo(hours) });

    const recent = (await dashboard(t)).recent as Body[];
    expect(recent.map((entry) => entry.description)).toEqual(Array.from({ length: 10 }, (_, hours) => `${hours}h ago`));
  });

  it("test_recent_activity_includes_stage_changes", async () => {
    const t = emptyApp();
    const made = deal(t);
    activity(t, { deal_id: made, description: "Earlier", occurred_at: hoursAgo(1) });
    await t.post(`/api/deals/${made}/move`, { stage: "qualified" });

    const recent = (await dashboard(t)).recent as Body[];
    expect(recent.map((entry) => entry.description)).toEqual(["Moved from New to Qualified", "Earlier"]);
  });

  it("test_recent_activity_leaves_out_future_entries", async () => {
    const t = emptyApp();
    const made = deal(t);
    activity(t, { deal_id: made, description: "Tomorrow", occurred_at: hoursAgo(-24) });
    activity(t, { deal_id: made, description: "Now", occurred_at: hoursAgo(0) });

    expect(((await dashboard(t)).recent as Body[]).map((entry) => entry.description)).toEqual(["Now"]);
  });

  it("test_a_new_follow_up_shows_at_once", async () => {
    const t = emptyApp();
    const made = deal(t);
    await t.post("/api/activities", { description: "Call back", deal_id: made, follow_up_date: "2026-11-02" });
    expect((((await dashboard(t)).follow_ups as Body).items as Body[]).map((item) => item.description)).toEqual([
      "Call back",
    ]);
  });

  it("test_the_dashboard_uses_the_fixed_today", async () => {
    const t = emptyApp();
    expect((await dashboard(t)).today).toBe("2026-10-31");
  });

  it("test_recent_activity_says_who_added_each_entry", async () => {
    const t = emptyApp();
    const made = deal(t);
    activity(t, { deal_id: made, description: "From before sign-in", occurred_at: hoursAgo(1) });
    await t.post(`/api/deals/${made}/move`, { stage: "qualified" });
    const me = (await t.get("/api/me")).body;

    const recent = (await dashboard(t)).recent as Body[];

    expect(recent.map((entry) => entry.created_by)).toEqual([{ id: me.id, name: me.name }, null]);
    expect(me.id).toBe(USER.id);
  });
});

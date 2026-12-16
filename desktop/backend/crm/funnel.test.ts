import { describe, expect, it } from "vitest";

import { emptyApp, TODAY, type TestApp } from "../area-testing.js";
import { deal } from "./testing.js";

type Step = { stage: string; value: number; carried: number | null };
const steps = async (t: TestApp): Promise<Step[]> => (await t.get("/api/dashboard")).body.funnel as unknown as Step[];
const values = async (t: TestApp) => Object.fromEntries((await steps(t)).map((step) => [step.stage, step.value]));
const carried = async (t: TestApp) => (await steps(t)).map((step) => step.carried);
const move = async (t: TestApp, id: number, stage: string) =>
  expect((await t.post(`/api/deals/${id}/move`, { stage })).status).toBe(200);

describe("the funnel", () => {
  it("test_the_funnel_runs_from_new_to_won_with_no_lost_step", async () => {
    const t = emptyApp();
    expect(Object.keys(await values(t))).toEqual(["new", "qualified", "proposal", "negotiation", "won"]);
  });

  it("test_every_deal_counts_for_new", async () => {
    const t = emptyApp();
    deal(t, "Annual support", { value: 100 });
    deal(t, "Annual support", { value: 200, stage: "lost", close_date: TODAY });
    expect((await values(t)).new).toBe(300);
  });

  it("test_skipped_stages_count", async () => {
    const t = emptyApp();
    await move(t, deal(t, "Annual support", { value: 100 }), "negotiation");
    expect(await values(t)).toEqual({ new: 100, qualified: 100, proposal: 100, negotiation: 100, won: 0 });
  });

  it("test_a_deal_moved_backwards_keeps_its_furthest_stage", async () => {
    const t = emptyApp();
    const id = deal(t, "Annual support", { value: 100 });
    await move(t, id, "negotiation");
    await move(t, id, "qualified");
    expect((await values(t)).negotiation).toBe(100);
  });

  it("test_a_lost_deal_counts_up_to_the_furthest_stage_before_it_was_lost", async () => {
    const t = emptyApp();
    const id = deal(t, "Annual support", { value: 100 });
    await move(t, id, "proposal");
    await move(t, id, "lost");
    expect(await values(t)).toEqual({ new: 100, qualified: 100, proposal: 100, negotiation: 0, won: 0 });
  });

  it("test_a_lost_deal_that_went_back_first_keeps_its_furthest_stage", async () => {
    const t = emptyApp();
    const id = deal(t, "Annual support", { value: 100 });
    await move(t, id, "negotiation");
    await move(t, id, "new");
    await move(t, id, "lost");
    expect((await values(t)).negotiation).toBe(100);
  });

  it("test_a_deal_lost_straight_from_new_counts_for_new_only", async () => {
    const t = emptyApp();
    await move(t, deal(t, "Annual support", { value: 100 }), "lost");
    expect(await values(t)).toEqual({ new: 100, qualified: 0, proposal: 0, negotiation: 0, won: 0 });
  });

  it("test_a_deal_added_at_won_counts_all_the_way", async () => {
    const t = emptyApp();
    deal(t, "Annual support", { value: 100, stage: "won", close_date: TODAY });
    expect(await values(t)).toEqual({ new: 100, qualified: 100, proposal: 100, negotiation: 100, won: 100 });
  });

  it("test_a_deal_added_at_lost_counts_for_new_only", async () => {
    const t = emptyApp();
    deal(t, "Annual support", { value: 100, stage: "lost", close_date: TODAY });
    expect((await values(t)).qualified).toBe(0);
  });

  it("test_a_won_deal_reopened_still_counts_for_won", async () => {
    const t = emptyApp();
    const id = deal(t, "Annual support", { value: 100 });
    await move(t, id, "won");
    await move(t, id, "proposal");
    expect((await values(t)).won).toBe(100);
  });

  it("test_the_percentage_carried_forward", async () => {
    const t = emptyApp();
    deal(t, "Annual support", { value: 300 });
    deal(t, "Annual support", { value: 100, stage: "negotiation" });
    expect(await carried(t)).toEqual([null, 25, 100, 100, 0]);
  });

  it("test_the_percentage_after_a_stage_with_no_value", async () => {
    const t = emptyApp();
    deal(t, "Annual support", { value: 100 });
    expect(await carried(t)).toEqual([null, 0, null, null, null]);
  });
});

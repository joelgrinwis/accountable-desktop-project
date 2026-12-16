import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { emptyApp, NOW, TODAY, type Body, type TestApp } from "../area-testing.js";
import { stored } from "../common.js";
import { deal, get } from "./testing.js";

const column = (t: TestApp, stage: string): string[] =>
  (t.database.prepare("SELECT name FROM deals WHERE stage = ? ORDER BY position").all(stage) as { name: string }[]).map(
    (row) => row.name,
  );
const positions = (t: TestApp, stage: string): number[] =>
  (
    t.database.prepare("SELECT position FROM deals WHERE stage = ? ORDER BY position").all(stage) as {
      position: number;
    }[]
  ).map((row) => row.position);
const stageChangeCount = (t: TestApp): number =>
  (t.database.prepare("SELECT COUNT(*) AS n FROM stage_changes").get() as { n: number }).n;

const move = (t: TestApp, id: number, stage: string, before: number | null = null) =>
  t.post(`/api/deals/${id}/move`, { stage, before_deal_id: before });

/** Each new deal goes in at the top, so they are added bottom first. */
function makeColumn(t: TestApp, stage: string, names: string[]): Record<string, number> {
  return Object.fromEntries([...names].reverse().map((name) => [name, deal(t, name, { stage })]));
}

describe("a move on the board", () => {
  it("test_a_move_to_a_chosen_place", async () => {
    const t = emptyApp();
    const target = makeColumn(t, "qualified", ["A", "B", "C"]);
    const moved = deal(t, "Moved", { stage: "new" });

    const reply = await move(t, moved, "qualified", target.B!);

    expect(reply.status).toBe(200);
    expect(column(t, "qualified")).toEqual(["A", "Moved", "B", "C"]);
    expect(column(t, "new")).toEqual([]);
  });

  it("test_a_move_to_the_top", async () => {
    const t = emptyApp();
    const target = makeColumn(t, "qualified", ["A", "B"]);
    const moved = deal(t, "Moved", { stage: "new" });
    await move(t, moved, "qualified", target.A!);
    expect(column(t, "qualified")).toEqual(["Moved", "A", "B"]);
  });

  it("test_a_move_to_the_end_of_a_column", async () => {
    const t = emptyApp();
    makeColumn(t, "qualified", ["A", "B"]);
    const moved = deal(t, "Moved", { stage: "new" });
    await move(t, moved, "qualified", null);
    expect(column(t, "qualified")).toEqual(["A", "B", "Moved"]);
  });

  it("test_a_move_into_an_empty_column", async () => {
    const t = emptyApp();
    const moved = deal(t, "Moved", { stage: "new" });
    const reply = await move(t, moved, "proposal", null);
    expect(reply.status).toBe(200);
    expect(column(t, "proposal")).toEqual(["Moved"]);
  });

  it("test_a_place_in_another_column_falls_back_to_the_end", async () => {
    const t = emptyApp();
    makeColumn(t, "qualified", ["A"]);
    const stranger = deal(t, "Elsewhere", { stage: "lost", close_date: TODAY });
    const moved = deal(t, "Moved", { stage: "new" });
    await move(t, moved, "qualified", stranger);
    expect(column(t, "qualified")).toEqual(["A", "Moved"]);
  });

  it("test_moving_within_a_column_changes_only_the_place", async () => {
    const t = emptyApp();
    const inColumn = makeColumn(t, "proposal", ["A", "B", "C"]);
    const c = inColumn.C!;
    const before = get(t, "deals", c);

    const reply = await move(t, c, "proposal", inColumn.A!);

    expect(reply.status).toBe(200);
    expect(column(t, "proposal")).toEqual(["C", "A", "B"]);
    const after = get(t, "deals", c);
    expect([after.stage, after.probability, after.close_date]).toEqual([
      before.stage,
      before.probability,
      before.close_date,
    ]);
    expect(stageChangeCount(t)).toBe(0);
  });

  it("test_moving_down_within_a_column", async () => {
    const t = emptyApp();
    const inColumn = makeColumn(t, "proposal", ["A", "B", "C"]);
    await move(t, inColumn.A!, "proposal", inColumn.C!);
    expect(column(t, "proposal")).toEqual(["B", "A", "C"]);
    await move(t, inColumn.B!, "proposal", null);
    expect(column(t, "proposal")).toEqual(["A", "C", "B"]);
  });

  it("test_a_hand_set_probability_stays_on_a_move_within_a_column", async () => {
    const t = emptyApp();
    const a = makeColumn(t, "proposal", ["A", "B"]).A!;
    await t.patch(`/api/deals/${a}`, { probability: 33 });
    await move(t, a, "proposal", null);
    expect(get(t, "deals", a).probability).toBe(33);
  });

  it("test_dropping_a_card_on_itself_leaves_it_there", async () => {
    const t = emptyApp();
    const inColumn = makeColumn(t, "proposal", ["A", "B", "C"]);
    const reply = await move(t, inColumn.B!, "proposal", inColumn.B!);
    expect(reply.status).toBe(200);
    expect(column(t, "proposal")).toEqual(["A", "B", "C"]);
  });

  it("test_a_card_moved_across_columns_above_itself_goes_to_the_end", async () => {
    const t = emptyApp();
    makeColumn(t, "qualified", ["A", "B"]);
    const moved = deal(t, "Moved", { stage: "new" });

    expect((await move(t, moved, "qualified", moved)).status).toBe(200);

    expect(column(t, "qualified")).toEqual(["A", "B", "Moved"]);
    expect(positions(t, "qualified")).toEqual([0, 1, 2]);
  });

  it("test_renumbering_leaves_a_clean_column", async () => {
    const t = emptyApp();
    const inColumn = makeColumn(t, "proposal", ["A", "B", "C"]);
    await move(t, inColumn.C!, "proposal", inColumn.A!);
    expect(positions(t, "proposal")).toEqual([0, 1, 2]);
  });

  it("test_a_move_across_columns_follows_the_stage_rules_and_says_what_changed", async () => {
    const t = emptyApp();
    const contact = t.make.contact();
    const id = deal(t, "Moved", { stage: "negotiation", main_contact_id: contact });

    const body = (await move(t, id, "won")).body as Body & { deal: Body };

    expect(body.deal.stage).toBe("won");
    expect(body.deal.probability).toBe(100);
    expect(body.deal.close_date).toBe(TODAY);
    expect(body.changes).toEqual({ close_date: TODAY, new_customer: "Sam Carter" });
    expect(stageChangeCount(t)).toBe(1);
  });

  it("test_a_move_records_who_made_it_on_the_stage_change_the_deal_and_the_new_customer", async () => {
    const t = emptyApp();
    const contact = t.make.contact();
    const id = deal(t, "Moved", { stage: "negotiation", main_contact_id: contact });
    const me = (await t.get("/api/me")).body.id;

    await move(t, id, "won");

    const change = t.database.prepare("SELECT created_by FROM stage_changes WHERE deal_id = ?").get(id) as Body;
    expect(change.created_by).toBe(me);
    expect(me).toBe(USER.id);
    expect([get(t, "deals", id).updated_by, get(t, "deals", id).updated_at]).toEqual([me, stored(NOW)]);
    expect([get(t, "contacts", contact).updated_by, get(t, "contacts", contact).updated_at]).toEqual([me, stored(NOW)]);
  });

  it("test_a_move_says_nothing_extra_when_nothing_else_changed", async () => {
    const t = emptyApp();
    const id = deal(t, "Moved");
    expect((await move(t, id, "qualified")).body.changes).toEqual({ close_date: null, new_customer: null });
  });

  it("test_a_form_stage_change_and_a_new_deal_go_to_the_top", async () => {
    const t = emptyApp();
    makeColumn(t, "proposal", ["A", "B"]);
    const edited = deal(t, "Edited", { stage: "new" });
    await t.patch(`/api/deals/${edited}`, { stage: "proposal" });
    expect(column(t, "proposal")).toEqual(["Edited", "A", "B"]);

    deal(t, "Added", { stage: "proposal" });
    expect(column(t, "proposal")).toEqual(["Added", "Edited", "A", "B"]);
  });

  it("test_two_moves_in_a_row_leave_a_clean_column", async () => {
    const t = emptyApp();
    const target = makeColumn(
      t,
      "proposal",
      Array.from({ length: 10 }, (_, number) => `Deal ${number}`),
    );
    const movers = Array.from({ length: 10 }, (_, number) => deal(t, `Mover ${number}`, { stage: "new" }));
    const anchor = target["Deal 5"]!;

    const replies = await Promise.all(movers.map((id) => move(t, id, "proposal", anchor)));

    expect(replies.every((reply) => reply.status === 200)).toBe(true);
    expect(positions(t, "proposal")).toEqual(Array.from({ length: 20 }, (_, number) => number));
    expect(new Set(column(t, "proposal")).size).toBe(20);
    expect(column(t, "new")).toEqual([]);
  });
});

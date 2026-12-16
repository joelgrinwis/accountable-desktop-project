import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { emptyApp, NOW, TODAY, type Body, type TestApp } from "../area-testing.js";
import { stored, writing } from "../common.js";
import {
  addDeal,
  changeStage,
  expectedRevenue,
  isLate,
  type Stage,
  type StageOptions,
  USUAL_PROBABILITY,
} from "./rules.js";
import { deal, get } from "./testing.js";

const CASES = JSON.parse(
  readFileSync(new URL("../../../shared/expected-revenue-cases.json", import.meta.url), "utf8"),
) as {
  value: number;
  probability: number;
  expected: number;
  why: string;
}[];

const EXPECTED_CLOSE = "2026-12-01";

const move = (t: TestApp, id: number, stage: string, given: Partial<StageOptions> = {}) =>
  changeStage(t.database, id, stage as Stage, { today: TODAY, now: stored(NOW), ...given });

const history = (t: TestApp, id: number): [string, string][] =>
  (
    t.database.prepare("SELECT from_stage, to_stage FROM stage_changes WHERE deal_id = ? ORDER BY id").all(id) as {
      from_stage: string;
      to_stage: string;
    }[]
  ).map((row) => [row.from_stage, row.to_stage]);

const dealRow = (t: TestApp, id: number): Body => get(t, "deals", id);
const contactRow = (t: TestApp, id: number): Body => get(t, "contacts", id);

describe("shared cases", () => {
  for (const each of CASES) {
    it(`test_shared_cases[${each.why}]`, () => {
      expect(expectedRevenue(each.value, each.probability)).toBe(each.expected);
    });
  }

  it("test_only_open_deals_count_towards_the_total", async () => {
    const t = emptyApp();
    deal(t, "One", { stage: "new", value: 1000, probability: 5 });
    deal(t, "Two", { stage: "negotiation", value: 1010, probability: 5 });
    deal(t, "Three", { stage: "won", value: 99999, probability: 100 });
    deal(t, "Four", { stage: "lost", value: 99999, probability: 0 });
    expect((await t.get("/api/dashboard")).body.expected_revenue).toBe(50 + 51);
  });
});

describe("changing a deal's stage", () => {
  for (const [stage, probability] of [
    ["qualified", 20],
    ["proposal", 40],
    ["negotiation", 70],
  ] as const) {
    it(`test_to_an_open_stage[${stage}-${probability}]`, () => {
      const t = emptyApp();
      const contact = t.make.contact("Sam Carter", { status: "lead" });
      const id = deal(t, "Annual support", { main_contact_id: contact, close_date: EXPECTED_CLOSE });

      move(t, id, stage);

      const row = dealRow(t, id);
      expect([row.stage, row.probability, row.close_date]).toEqual([stage, probability, EXPECTED_CLOSE]);
      expect(contactRow(t, contact).status).toBe("lead");
      expect(history(t, id)).toEqual([["new", stage]]);
    });
  }

  it("test_to_won", () => {
    const t = emptyApp();
    const contact = t.make.contact("Sam Carter", { status: "lead" });
    const id = deal(t, "Annual support", { stage: "negotiation", main_contact_id: contact });

    const result = move(t, id, "won");

    const row = dealRow(t, id);
    expect([row.stage, row.probability, row.close_date]).toEqual(["won", 100, TODAY]);
    expect(contactRow(t, contact).status).toBe("customer");
    expect(history(t, id)).toEqual([["negotiation", "won"]]);
    expect(result.newCustomer).toBe("Sam Carter");
    expect(result.closeDate).toBe(TODAY);
  });

  it("test_to_lost", () => {
    const t = emptyApp();
    const contact = t.make.contact("Sam Carter", { status: "qualified" });
    const id = deal(t, "Annual support", { stage: "proposal", main_contact_id: contact });

    move(t, id, "lost");

    const row = dealRow(t, id);
    expect([row.stage, row.probability, row.close_date]).toEqual(["lost", 0, TODAY]);
    expect(contactRow(t, contact).status).toBe("qualified");
    expect(history(t, id)).toEqual([["proposal", "lost"]]);
  });

  for (const closed of ["won", "lost"]) {
    it(`test_from_closed_back_to_an_open_stage[${closed}]`, () => {
      const t = emptyApp();
      const contact = t.make.contact("Sam Carter", { status: "customer" });
      const id = deal(t, "Annual support", { stage: closed, main_contact_id: contact, close_date: "2026-09-01" });

      move(t, id, "proposal");

      const row = dealRow(t, id);
      expect([row.stage, row.probability, row.close_date]).toEqual(["proposal", 40, "2026-09-01"]);
      expect(contactRow(t, contact).status).toBe("customer");
      expect(history(t, id)).toEqual([[closed, "proposal"]]);
    });
  }

  it("test_a_probability_given_in_the_request_is_kept", () => {
    const t = emptyApp();
    const id = deal(t);
    move(t, id, "proposal", { probability: 55 });
    expect(dealRow(t, id).probability).toBe(55);
  });

  it("test_a_close_date_given_in_the_request_is_kept", () => {
    const t = emptyApp();
    const id = deal(t);
    move(t, id, "won", { closeDate: "2026-10-20" });
    expect(dealRow(t, id).close_date).toBe("2026-10-20");
  });

  it("test_a_value_given_is_set_on_the_deal", () => {
    // As accepting a quote passes the quote's value (Q22).
    const t = emptyApp();
    const id = deal(t, "Annual support", { stage: "proposal", value: 24000 });
    move(t, id, "won", { value: 48001 });
    expect([dealRow(t, id).stage, dealRow(t, id).value]).toEqual(["won", 48001]);
  });

  it("test_without_a_value_the_deals_value_stays", () => {
    const t = emptyApp();
    const id = deal(t, "Annual support", { stage: "proposal", value: 24000 });
    move(t, id, "won");
    expect(dealRow(t, id).value).toBe(24000);
  });

  it("test_a_hand_set_probability_goes_when_the_stage_changes", () => {
    const t = emptyApp();
    const id = deal(t, "Annual support", { probability: 33 });
    expect(dealRow(t, id).probability).toBe(33);
    move(t, id, "qualified");
    expect(dealRow(t, id).probability).toBe(20);
  });

  it("test_naming_the_current_stage_changes_nothing", () => {
    const t = emptyApp();
    const id = deal(t, "Annual support", { stage: "proposal", probability: 33, close_date: EXPECTED_CLOSE });
    const before = dealRow(t, id);

    const result = move(t, id, "proposal");

    expect(result.changed).toBe(false);
    expect(dealRow(t, id)).toEqual(before);
    expect(history(t, id)).toEqual([]);
  });

  it("test_a_won_deal_with_no_main_contact", () => {
    const t = emptyApp();
    const id = deal(t, "Annual support", { stage: "negotiation" });
    const result = move(t, id, "won");
    expect(dealRow(t, id).stage).toBe("won");
    expect(result.newCustomer).toBeNull();
  });

  it("test_winning_with_a_contact_who_is_already_a_customer_reports_no_change", () => {
    const t = emptyApp();
    const contact = t.make.contact("Sam Carter", { status: "customer" });
    const id = deal(t, "Annual support", { main_contact_id: contact });
    expect(move(t, id, "won").newCustomer).toBeNull();
  });

  it("test_a_reopened_deal_leaves_its_contact_a_customer", () => {
    const t = emptyApp();
    const contact = t.make.contact("Sam Carter", { status: "lead" });
    const id = deal(t, "Annual support", { main_contact_id: contact });
    move(t, id, "won");
    move(t, id, "qualified");
    expect(contactRow(t, contact).status).toBe("customer");
  });

  it("test_moving_to_qualified_leaves_the_contacts_status_alone", () => {
    const t = emptyApp();
    const contact = t.make.contact("Sam Carter", { status: "lead" });
    const id = deal(t, "Annual support", { main_contact_id: contact });
    move(t, id, "qualified");
    expect(contactRow(t, contact).status).toBe("lead");
  });

  it("test_a_deal_added_at_won_makes_its_contact_a_customer_with_no_stage_change", () => {
    const t = emptyApp();
    const contact = t.make.contact("Sam Carter", { status: "lead" });
    const id = deal(t, "Annual support", { stage: "won", main_contact_id: contact, close_date: TODAY });
    expect(contactRow(t, contact).status).toBe("customer");
    expect(history(t, id)).toEqual([]);
    expect(dealRow(t, id).probability).toBe(100);
  });

  it("test_a_failure_partway_leaves_nothing_changed", () => {
    const t = emptyApp();
    const contact = t.make.contact("Sam Carter", { status: "lead" });
    const id = deal(t, "Annual support", { stage: "negotiation", main_contact_id: contact });
    const before = dealRow(t, id);

    expect(() =>
      writing(t.database, () => {
        move(t, id, "won");
        throw new Error("the power went out");
      }),
    ).toThrow("the power went out");

    expect(dealRow(t, id)).toEqual(before);
    expect(contactRow(t, contact).status).toBe("lead");
    expect(history(t, id)).toEqual([]);
  });

  it("test_a_stage_change_puts_the_deal_at_the_top_of_its_new_column", () => {
    const t = emptyApp();
    const first = deal(t, "First", { stage: "proposal" });
    const second = deal(t, "Second", { stage: "proposal" });
    const moved = deal(t, "Moved", { stage: "new" });
    move(t, moved, "proposal");
    const tops = [first, second, moved].sort(
      (a, b) => (dealRow(t, a).position as number) - (dealRow(t, b).position as number),
    );
    expect(tops[0]).toBe(moved);
  });

  it("test_a_stage_change_records_who_made_it_on_the_change_the_deal_and_the_new_customer", () => {
    const t = emptyApp();
    const contact = t.make.contact("Sam Carter", { status: "lead" });
    const id = deal(t, "Annual support", { stage: "negotiation", main_contact_id: contact });

    move(t, id, "won");

    const change = t.database.prepare("SELECT created_by FROM stage_changes WHERE deal_id = ?").get(id) as Body;
    expect(change.created_by).toBe(USER.id);
    expect([dealRow(t, id).updated_by, dealRow(t, id).updated_at]).toEqual([USER.id, stored(NOW)]);
    expect([contactRow(t, contact).updated_by, contactRow(t, contact).updated_at]).toEqual([USER.id, stored(NOW)]);
  });

  it("test_winning_with_a_contact_who_is_already_a_customer_isnt_a_change_to_them", () => {
    const t = emptyApp();
    const contact = t.make.contact("Sam Carter", { status: "customer" });
    const before = contactRow(t, contact);
    move(t, deal(t, "Annual support", { main_contact_id: contact }), "won");
    expect(contactRow(t, contact)).toEqual(before);
  });

  it("test_naming_the_current_stage_records_nobody", () => {
    const t = emptyApp();
    const id = deal(t, "Annual support", { stage: "proposal" });
    t.database.prepare("UPDATE deals SET updated_by = NULL WHERE id = ?").run(id);
    move(t, id, "proposal");
    expect(dealRow(t, id).updated_by).toBeNull();
  });

  it("test_a_deal_added_at_won_makes_its_contact_a_customer_by_whoever_added_it", () => {
    const t = emptyApp();
    const contact = t.make.contact("Sam Carter", { status: "lead" });
    addDeal(
      t.database,
      { name: "Won at once", organizationId: null, mainContactId: contact, stage: "won", value: 100 },
      TODAY,
      stored(NOW),
    );
    expect([contactRow(t, contact).updated_by, contactRow(t, contact).updated_at]).toEqual([USER.id, stored(NOW)]);
  });

  it("test_late_means_open_and_before_today", () => {
    expect(isLate("proposal", "2026-10-30", TODAY)).toBe(true);
    expect(isLate("proposal", TODAY, TODAY)).toBe(false);
    expect(isLate("won", "2026-10-30", TODAY)).toBe(false);
    expect(isLate("lost", "2026-10-30", TODAY)).toBe(false);
  });

  it("test_usual_probabilities_are_the_intents", () => {
    expect(USUAL_PROBABILITY).toEqual({ new: 5, qualified: 20, proposal: 40, negotiation: 70, won: 100, lost: 0 });
  });
});

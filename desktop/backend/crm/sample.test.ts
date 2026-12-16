import { describe, expect, it } from "vitest";

import { clockOn } from "../testing.js";
import { type Body } from "../area-testing.js";
import { openDatabase, type Database } from "../database.js";
import { addDays } from "../common.js";
import { addUser } from "../sample.js";
import { USER } from "../user.js";
import { fillCrmSample } from "./sample.js";
import { isLate, OPEN_STAGES } from "./rules.js";

const DAYS = ["2027-01-01", "2027-03-01", "2028-02-29", "2027-01-31", "2026-10-31", "2026-07-14"];

const rowsOf = (database: Database, table: string): Body[] =>
  database.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as unknown as Body[];

type Seeded = {
  today: string;
  organizations: Body[];
  contacts: Body[];
  deals: Body[];
  activities: Body[];
  stageChanges: Body[];
  users: Body[];
};

function seed(today: string): Seeded {
  const clock = clockOn(today);
  const database = openDatabase(":memory:");
  addUser(database, clock.now());
  fillCrmSample(database, clock);
  return {
    today,
    organizations: rowsOf(database, "organizations"),
    contacts: rowsOf(database, "contacts"),
    deals: rowsOf(database, "deals"),
    activities: rowsOf(database, "activities"),
    stageChanges: rowsOf(database, "stage_changes"),
    users: rowsOf(database, "users"),
  };
}

// The rows for one seeding day. The tests only read them, so each day is seeded once.
const seededDays = new Map<string, Seeded>();
const seeded = (day: string): Seeded => {
  if (!seededDays.has(day)) seededDays.set(day, seed(day));
  return seededDays.get(day)!;
};

const hour = (moment: unknown) => Number(String(moment).slice(11, 13));
const monthOf = (day: unknown) => String(day).slice(0, 7);
const monthsBack = (today: string, count: number): string[] => {
  const index = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1;
  return Array.from({ length: count }, (_, back) => {
    const at = index - back;
    return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`;
  });
};
const tally = <T>(items: T[], key: (item: T) => string) => {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return counts;
};
const limitFor = (today: string) => `${addDays(today, 1)} 14:00:00.000000`;

for (const day of DAYS) {
  describe(`the CRM's sample data on ${day}`, () => {
    const data = () => seeded(day);

    it(`test_activity_types_are_spread_through_the_working_day[${day}]`, () => {
      for (const kind of ["call", "email", "note"]) {
        const hours = new Set(
          data()
            .activities.filter((row) => row.type === kind)
            .map((row) => hour(row.occurred_at)),
        );
        expect(hours.size).toBeGreaterThanOrEqual(6);
      }
    });

    it(`test_at_least_six_industries[${day}]`, () => {
      expect(new Set(data().organizations.map((row) => row.industry)).size).toBeGreaterThanOrEqual(6);
    });

    it(`test_every_status[${day}]`, () => {
      expect(new Set(data().contacts.map((row) => row.status))).toEqual(new Set(["lead", "qualified", "customer"]));
    });

    it(`test_every_won_deals_main_contact_is_a_customer[${day}]`, () => {
      const status = new Map(data().contacts.map((row) => [row.id, row.status]));
      for (const deal of data().deals.filter((row) => row.stage === "won"))
        expect(status.get(deal.main_contact_id)).toBe("customer");
    });

    it(`test_open_deals[${day}]`, () => {
      const { today } = data();
      const open = data().deals.filter((row) => (OPEN_STAGES as readonly string[]).includes(row.stage as string));
      expect(open).toHaveLength(36);
      expect(new Set(open.map((row) => row.stage))).toEqual(new Set(OPEN_STAGES));
      expect(
        open.filter((row) => isLate(row.stage as string, row.close_date as string, today)).length,
      ).toBeGreaterThanOrEqual(5);

      const index = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1;
      const coming = new Set(open.map((row) => monthOf(row.close_date)));
      for (const ahead of [1, 2, 3]) {
        const at = index + ahead;
        expect(coming.has(`${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`)).toBe(true);
      }
    });

    it(`test_closed_deals[${day}]`, () => {
      const stages = tally(data().deals, (row) => row.stage as string);
      expect(stages.get("won")).toBe(32);
      expect(stages.get("lost")).toBe(12);
    });

    it(`test_a_win_in_every_month_with_none_in_the_future[${day}]`, () => {
      const { today } = data();
      const won = data().deals.filter((row) => row.stage === "won");
      expect(won.every((row) => (row.close_date as string) <= today)).toBe(true);
      const months = tally(won, (row) => monthOf(row.close_date));
      for (const month of monthsBack(today, 12)) expect(months.get(month) ?? 0).toBeGreaterThanOrEqual(1);
      const allowed = new Set(monthsBack(today, 12));
      expect([...months.keys()].every((month) => allowed.has(month))).toBe(true);
    });

    it(`test_lost_deals_are_never_in_the_future[${day}]`, () => {
      const lost = data().deals.filter((row) => row.stage === "lost");
      expect(lost.every((row) => (row.close_date as string) <= data().today)).toBe(true);
    });

    it(`test_at_least_two_wins_this_month[${day}]`, () => {
      const { today } = data();
      const thisMonth = data().deals.filter((row) => row.stage === "won" && monthOf(row.close_date) === monthOf(today));
      expect(thisMonth.length).toBeGreaterThanOrEqual(2);
    });

    it(`test_revenue_trends_upward[${day}]`, () => {
      const revenue = new Map<string, number>();
      for (const row of data().deals.filter((each) => each.stage === "won"))
        revenue.set(monthOf(row.close_date), (revenue.get(monthOf(row.close_date)) ?? 0) + (row.value as number));
      const series = monthsBack(data().today, 12)
        .reverse()
        .map((month) => revenue.get(month) ?? 0);
      const sum = (part: number[]) => part.reduce((a, b) => a + b, 0);
      expect(sum(series.slice(6))).toBeGreaterThan(sum(series.slice(0, 6)));
    });

    it(`test_activities[${day}]`, () => {
      const { today } = data();
      const rows = data().activities;
      expect(new Set(rows.map((row) => row.type))).toEqual(new Set(["note", "call", "email"]));
      const waiting = rows.filter((row) => row.follow_up_date && !row.follow_up_done);
      expect(waiting.filter((row) => (row.follow_up_date as string) < today).length).toBeGreaterThanOrEqual(6);
      expect(waiting.filter((row) => (row.follow_up_date as string) >= today).length).toBeGreaterThanOrEqual(10);
    });

    it(`test_nothing_logged_is_in_the_future[${day}]`, () => {
      expect(data().activities.every((row) => (row.occurred_at as string) < limitFor(data().today))).toBe(true);
    });

    it(`test_every_deal_has_a_full_stage_history[${day}]`, () => {
      const changes = new Map<unknown, Body[]>();
      for (const row of [...data().stageChanges].sort((a, b) => (a.id as number) - (b.id as number)))
        changes.set(row.deal_id, [...(changes.get(row.deal_id) ?? []), row]);

      for (const deal of data().deals) {
        const steps = changes.get(deal.id) ?? [];
        if (deal.stage === "new") {
          expect(steps).toEqual([]);
          continue;
        }
        expect(steps.length, String(deal.name)).toBeGreaterThan(0);
        expect(steps[0]!.from_stage).toBe("new");
        expect(steps.at(-1)!.to_stage).toBe(deal.stage);
        for (const [index, after] of steps.slice(1).entries()) {
          const before = steps[index]!;
          expect(before.to_stage).toBe(after.from_stage);
          expect((before.changed_at as string) < (after.changed_at as string)).toBe(true);
        }
      }
    });

    it(`test_only_example_addresses[${day}]`, () => {
      for (const row of data().contacts) expect(String(row.email).endsWith(".example")).toBe(true);
      for (const row of data().organizations) expect(String(row.website).endsWith(".example")).toBe(true);
    });

    it(`test_won_and_lost_columns_start_newest_first[${day}]`, () => {
      for (const stage of ["won", "lost"]) {
        const column = data()
          .deals.filter((row) => row.stage === stage)
          .sort((a, b) => (a.position as number) - (b.position as number));
        const dates = column.map((row) => row.close_date as string);
        expect(dates).toEqual([...dates].sort().reverse());
      }
    });

    it(`test_the_four_made_up_teammates_with_robin_having_no_name[${day}]`, () => {
      // There is one user now, not four made-up teammates.
      expect(data().users.map((row) => [row.name, row.email])).toEqual([[USER.name, USER.email]]);
      expect(data().users.map((row) => row.id)).toEqual([USER.id]);
    });

    it(`test_no_teammate_shares_a_name_with_a_sample_contact[${day}]`, () => {
      const contactWords = new Set(data().contacts.flatMap((row) => String(row.name).split(" ")));
      expect(USER.name.split(" ").filter((word) => contactWords.has(word))).toEqual([]);
    });

    it(`test_every_record_and_stage_change_is_put_down_to_a_teammate[${day}]`, () => {
      for (const kind of ["organizations", "contacts", "deals", "activities"] as const)
        for (const row of data()[kind]) {
          expect(row.created_by, kind).toBe(USER.id);
          expect(row.updated_by, kind).toBe(USER.id);
        }
      expect(new Set(data().stageChanges.map((row) => row.created_by))).toEqual(new Set([USER.id]));
    });

    it(`test_each_teammate_added_some_of_each_kind[${day}]`, () => {
      for (const kind of ["organizations", "contacts", "deals", "activities"] as const) {
        expect(data()[kind].length, kind).toBeGreaterThan(0);
        expect(new Set(data()[kind].map((row) => row.created_by)), kind).toEqual(new Set([USER.id]));
      }
    });

    for (const kind of ["organizations", "contacts", "deals"] as const) {
      it(`test_some_records_were_last_changed_by_another_teammate_since[${day}-${kind}]`, () => {
        // Changed since they were added, by the one user.
        const changed = data()[kind].filter((row) => row.updated_at !== row.created_at);
        expect(changed.length).toBeGreaterThanOrEqual(5);
        expect(changed.every((row) => (row.updated_at as string) > (row.created_at as string))).toBe(true);
      });

      it(`test_records_nobody_changed_have_one_moment_for_both_times[${day}-${kind}]`, () => {
        const unchanged = data()[kind].filter((row) => row.updated_at === row.created_at);
        expect(unchanged.length).toBeGreaterThan(0);
        expect(unchanged.every((row) => row.updated_by === row.created_by)).toBe(true);
      });
    }

    for (const kind of ["organizations", "contacts", "deals", "activities"] as const) {
      it(`test_nothing_was_changed_before_it_was_added_or_after_today[${day}-${kind}]`, () => {
        for (const row of data()[kind]) {
          expect((row.created_at as string) <= (row.updated_at as string)).toBe(true);
          expect((row.updated_at as string) < limitFor(data().today)).toBe(true);
        }
      });
    }
  });
}

describe("the CRM's sample data, in general", () => {
  it("test_dates_follow_the_seeding_day", () => {
    const database = openDatabase(":memory:");
    addUser(database, clockOn("2026-10-31").now());
    fillCrmSample(database, clockOn("2026-10-31"));
    const latest = () => (database.prepare("SELECT max(close_date) AS day FROM deals").get() as { day: string }).day;
    const early = latest();
    wipe(database);
    fillCrmSample(database, clockOn("2027-02-14"));
    expect(latest() > early).toBe(true);
  });

  it("test_the_same_content_each_time", () => {
    const database = openDatabase(":memory:");
    addUser(database, clockOn().now());
    const snapshot = () =>
      JSON.stringify([
        database.prepare("SELECT name, stage, value, close_date FROM deals ORDER BY id").all(),
        database.prepare("SELECT name, email FROM contacts ORDER BY id").all(),
        database.prepare("SELECT type, description FROM activities ORDER BY id").all(),
      ]);
    fillCrmSample(database, clockOn());
    const first = snapshot();
    wipe(database);
    fillCrmSample(database, clockOn());
    expect(snapshot()).toBe(first);
  });
});

function wipe(database: Database): void {
  for (const table of ["activities", "stage_changes", "deals", "contacts", "organizations"])
    database.exec(`DELETE FROM ${table}`);
}

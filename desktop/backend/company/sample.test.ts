import { describe, expect, it } from "vitest";

import { USER, createApp } from "../app.js";
import { openDatabase } from "../database.js";
import { check } from "./logo.js";
import { SAMPLE_COMPANY } from "./sample.js";
import { fillSample } from "../sample.js";
import { stored } from "../common.js";
import { DAYS, seededOn } from "../sample-data/testing.js";

// The sample company, for each of the days the data is seeded on.

const COMPANY = {
  company_name: "Plainsong Systems",
  address: "48 Orchard Row, Suite 210\nBrooklyn, NY 11201",
  email: "accounts@plainsong.example",
  phone: "(718) 555-0142",
  tax_label: "Sales tax",
  tax_rate: 8875,
  payment_terms_days: 30,
  quote_prefix: "QT-",
  invoice_prefix: "INV-",
  invoice_design: "banner",
  accent_color: "#0E6B6B",
};

describe("the sample company", () => {
  it("test_a_new_database_gets_the_sample_company_from_dana_whitfield_on_the_seeding_day", () => {
    // The sample company is saved by the one user, at the moment of seeding.
    const seededAt = new Date("2027-03-01T14:03:00Z");
    const database = openDatabase(":memory:");
    const clock = { today: () => "2027-03-01", now: () => seededAt };
    fillSample(database, clock);
    createApp(database, clock);
    const settings = database.prepare("SELECT * FROM company_settings").all() as Record<string, unknown>[];
    expect(settings).toHaveLength(1);
    expect(Object.fromEntries(Object.keys(COMPANY).map((name) => [name, settings[0]![name]]))).toEqual(COMPANY);
    expect(settings[0]!.updated_by).toBe(USER.id);
    expect(settings[0]!.updated_at).toBe(stored(seededAt));
    expect(database.prepare("SELECT media_type FROM company_logo").all()).toEqual([{ media_type: "image/png" }]);
    expect((database.prepare("SELECT COUNT(*) AS n FROM invoices").get() as { n: number }).n).toBe(33);
  });

  it("test_the_sample_company_points_at_nothing_real", () => {
    expect(SAMPLE_COMPANY.email.endsWith(".example")).toBe(true);
    expect(SAMPLE_COMPANY.phone).toMatch(/^\(\d{3}\) 555-01\d\d$/); // 555-0100 to 555-0199
  });

  describe.each(DAYS)("seeded on %s", (day) => {
    const seeded = seededOn(day);

    it("test_the_sample_companys_opening_balance_is_as_of_the_cash_flows_first_day", () => {
      // 11 months before the month of seeding, so the line covers the whole year, across the turn of a year too.
      const year = Number(day.slice(0, 4));
      const month = Number(day.slice(5, 7));
      const expected = `${month < 12 ? year - 1 : year}-${String((month % 12) + 1).padStart(2, "0")}-01`;
      const [settings] = seeded.rows("company_settings");
      expect(settings!.opening_balance_cents).toBe(4_000_000);
      expect(settings!.opening_balance_on).toBe(expected);
    });

    it("test_the_sample_cash_balance_covers_the_year_and_the_forecast_and_stays_above_zero", async () => {
      // So the cash flow shows a year of history and three months of forecast from the first visit.
      const flow = (await seeded.get("/api/cash-flow")) as { months: Record<string, string | number | null>[] };
      expect(flow.months.every((month) => month.balance_cents !== null && Number(month.balance_cents) > 0)).toBe(true);
      expect(flow.months.slice(0, 11).every((month) => Number(month.in_cents) > 0)).toBe(true);
      const ahead = flow.months
        .slice(-4)
        .reduce((sum, month) => sum + Number(month.expected_in_cents) + Number(month.expected_out_cents), 0);
      expect(ahead).toBeGreaterThan(0);
    });

    it("test_the_sample_logo_passes_the_logo_check", () => {
      const kept = seeded.rows("company_logo");
      expect(kept).toHaveLength(1);
      expect(check(Buffer.from(kept[0]!.image))).toEqual({ media_type: "image/png", width: 600, height: 200 });
      expect([kept[0]!.media_type, kept[0]!.width, kept[0]!.height]).toEqual(["image/png", 600, 200]);
    });
  });
});

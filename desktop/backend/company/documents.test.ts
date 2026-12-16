import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { run } from "../common.js";
import { writing } from "../common.js";
import { emptyApp } from "../area-testing.js";
import { currentSettings, take, type DocumentKind } from "./documents.js";
import * as tax from "./tax.js";

type Case = { why: string; lines: [number, number][]; rate: string; subtotal: number; tax: number; total: number };
const CASES = JSON.parse(readFileSync(new URL("../../../shared/totals-cases.json", import.meta.url), "utf8")) as Case[];

const thousandths = (rate: string): number => Math.round(Number(rate) * 1000);

describe("tax", () => {
  for (const c of CASES) {
    it(`test_shared_cases (${c.why})`, () => {
      const lines = c.lines.map(([quantity, price]) => ({ quantity, unit_price_cents: price }));
      expect(tax.totals(lines, thousandths(c.rate))).toEqual({
        subtotal_cents: c.subtotal,
        tax_cents: c.tax,
        total_cents: c.total,
      });
    });
  }

  it("test_a_lines_amount_is_its_quantity_times_its_unit_price", () => {
    expect(tax.lineAmount({ quantity: 3, unit_price_cents: 4950 })).toBe(14850);
  });

  it("test_the_most_any_amount_can_be_stays_a_number_the_browser_holds_exactly", () => {
    const most = tax.totals([{ quantity: 1, unit_price_cents: tax.MAX_SUBTOTAL_CENTS }], thousandths("100"));
    expect(most.total_cents).toBeLessThanOrEqual(2 ** 53 - 1);
  });

  for (const quantity of [1, 7, tax.MAX_QUANTITY]) {
    it(`test_a_quantity_is_a_whole_number_from_1_to_a_million (${quantity})`, () => {
      expect(tax.quantity(quantity)).toBe(quantity);
    });
  }

  for (const quantity of [0, -1, tax.MAX_QUANTITY + 1, 1.5, "2", true, null]) {
    it(`test_anything_else_is_refused_as_a_quantity (${String(quantity)})`, () => {
      expect(() => tax.quantity(quantity)).toThrow();
    });
  }
});

describe("document numbers", () => {
  const take_ = (database: ReturnType<typeof emptyApp>["database"], kind: DocumentKind) =>
    writing(database, () => take(database, kind).number);

  it("test_each_kind_counts_from_1_on_its_own_with_its_prefix", () => {
    const { database } = emptyApp();
    expect([1, 2, 3].map(() => take_(database, "quote"))).toEqual(["QT-0001", "QT-0002", "QT-0003"]);
    expect(take_(database, "invoice")).toBe("INV-0001");
    expect(take_(database, "quote")).toBe("QT-0004");
  });

  it("test_a_number_has_the_prefix_the_settings_have_when_its_taken", () => {
    const { database } = emptyApp();
    take_(database, "invoice");
    run(database, "UPDATE company_settings SET invoice_prefix = ?", "BILL-");
    expect(take_(database, "invoice")).toBe("BILL-0002");
  });

  it("test_a_number_past_9999_takes_another_figure", () => {
    const { database } = emptyApp();
    run(
      database,
      "INSERT INTO number_counters (kind, last_number, created_at, updated_at) VALUES ('quote', 9999, 'x', 'x')",
    );
    expect(take_(database, "quote")).toBe("QT-10000");
  });

  it("test_a_save_that_fails_gives_its_number_back", () => {
    const { database } = emptyApp();
    expect(() =>
      writing(database, () => {
        take(database, "invoice");
        throw new Error("The invoice couldn't be saved");
      }),
    ).toThrow();
    expect(take_(database, "invoice")).toBe("INV-0001");
  });

  it("test_later_areas_read_the_settings_as_saved", () => {
    const { database } = emptyApp();
    take_(database, "quote");
    run(
      database,
      "UPDATE company_settings SET company_name = ?, tax_label = ?, tax_rate = ?, payment_terms_days = ?",
      "Plainsong Systems",
      "VAT",
      8875,
      14,
    );
    const saved = currentSettings(database);
    expect([saved.company_name, saved.tax_label, saved.tax_rate, saved.payment_terms_days, saved.quote_prefix]).toEqual(
      ["Plainsong Systems", "VAT", 8875, 14, "QT-"],
    );
  });
});

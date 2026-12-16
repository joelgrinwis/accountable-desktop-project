import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { one } from "../common.js";
import { billing, emptyApp, fieldsOf, TODAY, type Body, type TestApp } from "../area-testing.js";
import { PICTURES } from "./pictures.js";
import { contrastWithWhite, rateText } from "./settings.js";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../../shared/${name}`, import.meta.url), "utf8"));
const CASES = read("settings-cases.json") as {
  tax_rates: { accepted: [string, number, string][]; refused: [string, string][] };
  prefixes: { accepted: [string, string][]; refused: [string, string][] };
  clashes: [string, string, boolean][];
};
const ACCENT = read("accent-cases.json") as {
  accepted: [string, string][];
  refused: [string, string][];
  messages: Record<string, string>;
};

const SETTINGS = "/api/settings";
const SAVED_AT = "2026-10-31T15:00:00Z";
const RATE_MESSAGES: Record<string, string> = {
  range: "Enter a rate from 0 to 100%",
  decimals: "Use at most three decimal places",
};
const TERMS_MESSAGE = "Enter a whole number of days from 0 to 365";
const CLASH_MESSAGE = "Clashes with the quote prefix. Neither can start with the other, ignoring capitals";
const PREFIX_MESSAGES: Record<string, Record<string, string>> = {
  quote_prefix: { blank: "Enter a prefix, such as QT-", characters: "Use up to 10 letters, digits and hyphens" },
  invoice_prefix: { blank: "Enter a prefix, such as INV-", characters: "Use up to 10 letters, digits and hyphens" },
};
const EVERY_FIELD = {
  company_name: "Plainsong Systems",
  address: "48 Orchard Row, Suite 210\nBrooklyn, NY 11201",
  email: "accounts@plainsong.example",
  phone: "(718) 555-0142",
  tax_label: "VAT",
  tax_rate: "7.25",
  payment_terms_days: 14,
  quote_prefix: "EST-",
  invoice_prefix: "BILL-",
  invoice_design: "ledger",
  accent_color: "#0E6B6B",
};
const OPENING = {
  notAnAmount: "Enter an amount in dollars and cents, such as 25,000.00",
  pastLimit: "Keep the opening balance within $1 trillion either way",
  noAmount: "Enter the opening balance",
  noDate: "Choose the date of the opening balance",
  future: "The date can't be in the future",
};
const TRILLION = 100_000_000_000_000;
const AS_OF = { opening_balance_cents: 4_000_000, opening_balance_on: "2025-12-01" };

const saved = (reply: { status: number; body: Body }): Body => {
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body;
};
const stored = (t: TestApp): Body => one(t.database, "SELECT * FROM company_settings") as unknown as Body;
const named = async () => {
  const t = emptyApp();
  saved(await t.patch(SETTINGS, { company_name: "Plainsong Systems" }));
  return t;
};
const png = (name = "png600x200") => PICTURES[name] as string;

describe("starting values and reading", () => {
  it("test_a_database_nobody_has_saved_has_the_defaults_and_no_one_recorded", async () => {
    const t = emptyApp();
    const { updated_at, ...settings } = saved(await t.get(SETTINGS));
    expect(String(updated_at).endsWith("Z")).toBe(true);
    expect(settings).toEqual({
      company_name: null,
      address: null,
      email: null,
      phone: null,
      tax_label: "Sales tax",
      tax_rate: "0",
      payment_terms_days: 30,
      quote_prefix: "QT-",
      invoice_prefix: "INV-",
      invoice_design: "classic",
      accent_color: "#073B4C",
      logo: null,
      opening_balance_cents: null,
      opening_balance_on: null,
      updated_by: null,
    });
  });

  it("test_a_save_keeps_every_field_and_says_who_saved_it_and_when", async () => {
    const t = emptyApp();
    const settings = saved(await t.patch(SETTINGS, EVERY_FIELD));
    expect(settings).toEqual({
      ...EVERY_FIELD,
      logo: null,
      opening_balance_cents: null,
      opening_balance_on: null,
      updated_at: SAVED_AT,
      updated_by: { id: USER.id, name: USER.name },
    });
    expect(saved(await t.get(SETTINGS))).toEqual(settings);
  });
});

describe("the company name", () => {
  it("test_while_no_name_is_saved_a_save_without_one_is_refused", async () => {
    const t = emptyApp();
    expect(fieldsOf(await t.patch(SETTINGS, { tax_rate: "5" }))).toEqual({ company_name: "Enter the company name" });
    expect(stored(t)).toBeUndefined();
  });

  it("test_once_a_name_is_saved_a_save_of_the_rate_alone_works", async () => {
    const t = await named();
    expect(saved(await t.patch(SETTINGS, { tax_rate: "5" })).tax_rate).toBe("5");
    expect(stored(t).company_name).toBe("Plainsong Systems");
  });

  for (const name of ["", "   ", null, 7]) {
    it(`test_the_name_cant_be_cleared (${JSON.stringify(name)})`, async () => {
      const t = await named();
      expect(fieldsOf(await t.patch(SETTINGS, { company_name: name }))).toEqual({
        company_name: "Enter the company name",
      });
      expect(stored(t).company_name).toBe("Plainsong Systems");
    });
  }

  it("test_a_missing_name_and_a_clash_are_both_reported", async () => {
    const t = emptyApp();
    expect(fieldsOf(await t.patch(SETTINGS, { invoice_prefix: "qt-" }))).toEqual({
      company_name: "Enter the company name",
      invoice_prefix: CLASH_MESSAGE,
    });
  });
});

describe("the tax rate", () => {
  for (const [typed, thousandths, shown] of CASES.tax_rates.accepted) {
    it(`test_each_accepted_rate_is_kept_exactly (${JSON.stringify(typed)})`, async () => {
      const t = await named();
      expect(saved(await t.patch(SETTINGS, { tax_rate: typed })).tax_rate).toBe(shown);
      expect(stored(t).tax_rate).toBe(thousandths);
      expect(saved(await t.get(SETTINGS)).tax_rate).toBe(shown);
    });
  }

  for (const [typed, message] of CASES.tax_rates.refused) {
    it(`test_each_refused_rate_gets_its_message (${JSON.stringify(typed)})`, async () => {
      const t = await named();
      expect(fieldsOf(await t.patch(SETTINGS, { tax_rate: typed }))).toEqual({ tax_rate: RATE_MESSAGES[message] });
      expect(stored(t).tax_rate).toBe(0);
    });
  }

  for (const [number, thousandths] of [
    [8.875, 8875],
    [8.5, 8500],
    [0, 0],
    [100, 100000],
    [0.001, 1],
    [7.25, 7250],
  ] as const) {
    it(`test_each_rate_sent_as_a_number_is_read_from_its_digits (${number})`, async () => {
      const t = await named();
      saved(await t.patch(SETTINGS, { tax_rate: number }));
      expect(stored(t).tax_rate).toBe(thousandths);
    });
  }

  for (const [number, message] of [
    [150, "range"],
    [-1, "range"],
    [true, "range"],
    [null, "range"],
    [[8], "range"],
    [{ value: 8 }, "range"],
    [8.8751, "decimals"],
  ] as const) {
    it(`test_each_refused_rate_sent_as_something_other_than_text_gets_its_message (${JSON.stringify(number)})`, async () => {
      const t = await named();
      expect(fieldsOf(await t.patch(SETTINGS, { tax_rate: number }))).toEqual({ tax_rate: RATE_MESSAGES[message] });
    });
  }

  it("test_a_rate_with_more_than_three_places_is_refused_not_rounded", async () => {
    const t = await named();
    saved(await t.patch(SETTINGS, { tax_rate: "8.875" }));
    expect(fieldsOf(await t.patch(SETTINGS, { tax_rate: "8.8749" }))).toEqual({ tax_rate: RATE_MESSAGES.decimals });
    expect(stored(t).tax_rate).toBe(8875);
  });

  for (const [thousandths, text] of [
    [8875, "8.875"],
    [8500, "8.5"],
    [0, "0"],
    [100000, "100"],
    [1, "0.001"],
  ] as const) {
    it(`test_a_rate_is_written_out_with_no_trailing_zeros (${text})`, () => {
      expect(rateText(thousandths)).toBe(text);
    });
  }
});

describe("the opening balance", () => {
  const balance = (t: TestApp) => [stored(t).opening_balance_cents, stored(t).opening_balance_on];

  for (const cents of [4_000_000, -425_000, 0, 1, TRILLION, -TRILLION]) {
    it(`test_an_opening_balance_and_its_date_are_saved_together_below_zero_too (${cents})`, async () => {
      const t = await named();
      const settings = saved(
        await t.patch(SETTINGS, { opening_balance_cents: cents, opening_balance_on: "2025-12-01" }),
      );
      expect([settings.opening_balance_cents, settings.opening_balance_on]).toEqual([cents, "2025-12-01"]);
      expect(saved(await t.get(SETTINGS))).toEqual(settings);
      expect(balance(t)).toEqual([cents, "2025-12-01"]);
    });
  }

  it("test_an_amount_without_a_date_is_refused", async () => {
    const t = await named();
    expect(fieldsOf(await t.patch(SETTINGS, { opening_balance_cents: 4_000_000 }))).toEqual({
      opening_balance_on: OPENING.noDate,
    });
    expect(balance(t)).toEqual([null, null]);
  });

  it("test_a_date_without_an_amount_is_refused", async () => {
    const t = await named();
    expect(fieldsOf(await t.patch(SETTINGS, { opening_balance_on: "2025-12-01" }))).toEqual({
      opening_balance_cents: OPENING.noAmount,
    });
    expect(balance(t)).toEqual([null, null]);
  });

  for (const [cleared, problem] of [
    ["opening_balance_on", { opening_balance_on: OPENING.noDate }],
    ["opening_balance_cents", { opening_balance_cents: OPENING.noAmount }],
  ] as const) {
    it(`test_clearing_one_of_a_saved_pair_is_refused (${cleared})`, async () => {
      const t = await named();
      saved(await t.patch(SETTINGS, AS_OF));
      expect(fieldsOf(await t.patch(SETTINGS, { [cleared]: null }))).toEqual(problem);
      expect(balance(t)).toEqual([4_000_000, "2025-12-01"]);
    });
  }

  it("test_clearing_both_removes_the_opening_balance", async () => {
    const t = await named();
    saved(await t.patch(SETTINGS, AS_OF));
    const settings = saved(await t.patch(SETTINGS, { opening_balance_cents: null, opening_balance_on: null }));
    expect([settings.opening_balance_cents, settings.opening_balance_on]).toEqual([null, null]);
    expect(balance(t)).toEqual([null, null]);
  });

  for (const cents of [TRILLION + 1, -TRILLION - 1, 1e30, -1e30]) {
    it(`test_an_amount_past_a_trillion_either_way_gets_its_own_message (${cents})`, async () => {
      const t = await named();
      const reply = await t.patch(SETTINGS, { opening_balance_cents: cents, opening_balance_on: "2025-12-01" });
      expect(fieldsOf(reply)).toEqual({ opening_balance_cents: OPENING.pastLimit });
      expect(balance(t)).toEqual([null, null]);
    });
  }

  for (const cents of [49.5, "4950", true, "abc", [4950]]) {
    it(`test_an_amount_that_isnt_whole_cents_is_refused_not_rounded (${JSON.stringify(cents)})`, async () => {
      const t = await named();
      const reply = await t.patch(SETTINGS, { opening_balance_cents: cents, opening_balance_on: "2025-12-01" });
      expect(fieldsOf(reply)).toEqual({ opening_balance_cents: OPENING.notAnAmount });
      expect(balance(t)).toEqual([null, null]);
    });
  }

  for (const on of ["2025-13-01", "2025-02-30", "yesterday", "", true, [2025, 12, 1]]) {
    it(`test_a_date_that_isnt_one_is_refused (${JSON.stringify(on)})`, async () => {
      const t = await named();
      const reply = await t.patch(SETTINGS, { opening_balance_cents: 4_000_000, opening_balance_on: on });
      expect(fieldsOf(reply)).toEqual({ opening_balance_on: OPENING.noDate });
    });
  }

  it("test_a_date_of_today_is_kept_and_tomorrow_is_refused", async () => {
    const t = await named();
    saved(await t.patch(SETTINGS, { opening_balance_cents: 4_000_000, opening_balance_on: TODAY }));
    const reply = await t.patch(SETTINGS, { opening_balance_cents: 4_000_000, opening_balance_on: "2026-11-01" });
    expect(fieldsOf(reply)).toEqual({ opening_balance_on: OPENING.future });
    expect(balance(t)).toEqual([4_000_000, TODAY]);
  });

  it("test_a_date_that_was_fine_when_it_was_saved_stays_fine", async () => {
    const t = await named();
    t.clock.day = "2026-11-05";
    saved(await t.patch(SETTINGS, { opening_balance_cents: 4_000_000, opening_balance_on: "2026-11-05" }));
    t.clock.day = "2026-11-04";
    const every = { opening_balance_cents: -125, opening_balance_on: "2026-11-05", tax_rate: "5" };
    expect(saved(await t.patch(SETTINGS, every)).opening_balance_cents).toBe(-125);
  });

  it("test_a_save_of_other_settings_keeps_a_saved_opening_balance", async () => {
    const t = await named();
    saved(await t.patch(SETTINGS, AS_OF));
    const settings = saved(await t.patch(SETTINGS, { tax_rate: "5", payment_terms_days: 14 }));
    expect([settings.opening_balance_cents, settings.opening_balance_on]).toEqual([4_000_000, "2025-12-01"]);
  });
});

describe("payment terms", () => {
  for (const days of [0, 365]) {
    it(`test_payment_terms_at_either_limit_are_saved (${days})`, async () => {
      const t = await named();
      expect(saved(await t.patch(SETTINGS, { payment_terms_days: days })).payment_terms_days).toBe(days);
    });
  }

  for (const days of [-1, 366, 400, 30.5, "30", true, null]) {
    it(`test_payment_terms_past_the_limits_or_not_whole_days_are_refused (${JSON.stringify(days)})`, async () => {
      const t = await named();
      expect(fieldsOf(await t.patch(SETTINGS, { payment_terms_days: days }))).toEqual({
        payment_terms_days: TERMS_MESSAGE,
      });
      expect(stored(t).payment_terms_days).toBe(30);
    });
  }
});

describe("prefixes", () => {
  const other = { quote_prefix: "invoice_prefix", invoice_prefix: "quote_prefix" } as const;

  for (const field of ["quote_prefix", "invoice_prefix"] as const) {
    for (const [typed, kept] of CASES.prefixes.accepted) {
      it(`test_each_accepted_prefix_is_kept_as_typed (${field}, ${typed})`, async () => {
        const t = await named();
        expect(saved(await t.patch(SETTINGS, { [field]: typed, [other[field]]: "9" }))[field]).toBe(kept);
        expect(stored(t)[field]).toBe(kept);
      });
    }
    for (const [typed, message] of CASES.prefixes.refused) {
      it(`test_each_refused_prefix_gets_its_message (${field}, ${JSON.stringify(typed)})`, async () => {
        const t = await named();
        expect(fieldsOf(await t.patch(SETTINGS, { [field]: typed }))).toEqual({
          [field]: PREFIX_MESSAGES[field]![message],
        });
      });
    }
    it(`test_a_prefix_sent_as_null_is_blank (${field})`, async () => {
      const t = await named();
      expect(fieldsOf(await t.patch(SETTINGS, { [field]: null }))).toEqual({ [field]: PREFIX_MESSAGES[field]!.blank });
    });
  }

  for (const [quote, invoice, clash] of CASES.clashes) {
    it(`test_prefixes_that_could_share_a_number_are_refused_either_way_round (${quote}, ${invoice})`, async () => {
      const t = await named();
      for (const sent of [
        { quote_prefix: quote, invoice_prefix: invoice },
        { quote_prefix: invoice, invoice_prefix: quote },
      ]) {
        const reply = await t.patch(SETTINGS, sent);
        if (clash) expect(fieldsOf(reply)).toEqual({ invoice_prefix: CLASH_MESSAGE });
        else expect(saved(reply).quote_prefix).toBe(sent.quote_prefix);
      }
    });
  }

  it("test_a_prefix_sent_alone_is_checked_against_the_saved_one", async () => {
    const t = await named();
    expect(fieldsOf(await t.patch(SETTINGS, { quote_prefix: "inv-" }))).toEqual({ invoice_prefix: CLASH_MESSAGE });
    expect(fieldsOf(await t.patch(SETTINGS, { invoice_prefix: "Q" }))).toEqual({ invoice_prefix: CLASH_MESSAGE });
    expect([stored(t).quote_prefix, stored(t).invoice_prefix]).toEqual(["QT-", "INV-"]);
  });

  it("test_a_new_prefix_cant_be_one_a_number_of_the_other_kind_already_starts_with", async () => {
    const b = await billing();
    const quote = await b.t.post("/api/quotes", {
      deal_id: b.t.make.deal("Open"),
      lines: [{ product_id: b.products["Pro license"], quantity: 1, unit_price_cents: 100 }],
    });
    expect(quote.status, JSON.stringify(quote.body)).toBe(201);
    expect(quote.body.number).toBe("QT-0001");
    saved(await b.t.patch(SETTINGS, { quote_prefix: "EST-" }));
    for (const prefix of ["QT-", "qt-", "Q", "QT-00"]) {
      expect(fieldsOf(await b.t.patch(SETTINGS, { invoice_prefix: prefix }))).toEqual({
        invoice_prefix: "Clashes with quote QT-0001, which starts with it, ignoring capitals",
      });
    }
    saved(await b.t.patch(SETTINGS, { invoice_prefix: "QT-1" }));
    expect(stored(b.t).invoice_prefix).toBe("QT-1");
  });

  it("test_a_new_quote_prefix_is_checked_against_the_invoices_numbers_too", async () => {
    const t = await named();
    t.make.invoice(t.make.deal("Won", { stage: "won" }), { status: "issued", number: "INV-0007" });
    saved(await t.patch(SETTINGS, { invoice_prefix: "BILL-" }));
    expect(fieldsOf(await t.patch(SETTINGS, { quote_prefix: "inv" }))).toEqual({
      quote_prefix: "Clashes with invoice INV-0007, which starts with it, ignoring capitals",
    });
    expect(stored(t).quote_prefix).toBe("QT-");
  });

  it("test_a_prefix_left_as_it_is_isnt_checked_against_the_numbers_again", async () => {
    const t = await named();
    t.make.invoice(t.make.deal("Won", { stage: "won" }), { status: "issued", number: "QT-0001" });
    saved(await t.patch(SETTINGS, { payment_terms: 14 }));
    expect(saved(await t.patch(SETTINGS, { quote_prefix: "EST-" })).quote_prefix).toBe("EST-");
  });
});

describe("the optional fields", () => {
  it("test_spaces_at_the_ends_are_dropped_and_the_address_keeps_its_lines", async () => {
    const t = await named();
    const settings = saved(
      await t.patch(SETTINGS, {
        company_name: "  Plainsong Systems ",
        address: "\n 48 Orchard Row\nSuite 210\n\nBrooklyn \n",
        phone: " (718) 555-0142 ",
        tax_label: " VAT ",
      }),
    );
    expect(settings.company_name).toBe("Plainsong Systems");
    expect(settings.address).toBe("48 Orchard Row\nSuite 210\n\nBrooklyn");
    expect([settings.phone, settings.tax_label]).toEqual(["(718) 555-0142", "VAT"]);
  });

  for (const blank of ["", "   ", null]) {
    it(`test_an_optional_field_left_blank_is_saved_blank (${JSON.stringify(blank)})`, async () => {
      const t = await named();
      saved(await t.patch(SETTINGS, { address: "48 Orchard Row", email: "a@b.example", phone: "1", tax_label: "VAT" }));
      const sent = { address: blank, email: blank, phone: blank, tax_label: blank };
      const settings = saved(await t.patch(SETTINGS, sent));
      for (const name of Object.keys(sent)) {
        expect(settings[name]).toBeNull();
        expect(stored(t)[name]).toBeNull();
      }
    });
  }

  for (const email of ["accounts", "accounts@plainsong", "two words@plainsong.example"]) {
    it(`test_an_email_that_doesnt_look_like_one_is_refused (${email})`, async () => {
      const t = await named();
      expect(fieldsOf(await t.patch(SETTINGS, { email }))).toEqual({ email: "Enter a valid email address" });
    });
  }

  it("test_every_bad_field_gets_its_own_message", async () => {
    const t = await named();
    const reply = await t.patch(SETTINGS, {
      email: "accounts",
      tax_rate: "150",
      payment_terms_days: 400,
      quote_prefix: "QT_",
    });
    expect(fieldsOf(reply)).toEqual({
      email: "Enter a valid email address",
      tax_rate: RATE_MESSAGES.range,
      payment_terms_days: TERMS_MESSAGE,
      quote_prefix: PREFIX_MESSAGES.quote_prefix!.characters,
    });
  });
});

describe("who last changed them", () => {
  it("test_a_save_that_changes_nothing_leaves_who_and_when_alone", async () => {
    const t = emptyApp();
    saved(await t.patch(SETTINGS, EVERY_FIELD));
    t.clock.at = new Date("2026-11-02T09:30:00Z");
    const unchanged = saved(await t.patch(SETTINGS, { ...EVERY_FIELD, tax_rate: "7.250" }));
    expect(unchanged.updated_at).toBe(SAVED_AT);
  });

  it("test_who_saved_comes_from_the_app_never_the_body", async () => {
    const t = emptyApp();
    const settings = saved(
      await t.patch(SETTINGS, { ...EVERY_FIELD, updated_by: "x", updated_at: "2020-01-01T00:00:00Z", id: 2 }),
    );
    expect((settings.updated_by as Body).id).toBe(USER.id);
    expect(settings.updated_at).toBe(SAVED_AT);
    expect(stored(t).id).toBe(1);
  });
});

describe("the one row", () => {
  for (const id of [2, null]) {
    it(`test_a_second_row_cant_be_added (${id})`, async () => {
      const t = await named();
      const insert = () =>
        id === null
          ? t.database.prepare("INSERT INTO company_settings (company_name) VALUES ('Another')").run()
          : t.database.prepare("INSERT INTO company_settings (id, company_name) VALUES (2, 'Another')").run();
      expect(insert).toThrow();
      expect((t.database.prepare("SELECT COUNT(*) AS n FROM company_settings").get() as { n: number }).n).toBe(1);
    });
  }
});

describe("the design, the accent color and the logo", () => {
  it("test_the_accent_colors_messages_are_the_shared_ones_the_page_shows", () => {
    expect(ACCENT.messages).toEqual({
      format: "Enter a color as # and six hex digits, such as #0E6B6B",
      light: "Too light to read on white. Choose a darker color",
    });
  });

  for (const design of ["classic", "banner", "ledger"]) {
    it(`test_each_design_is_saved (${design})`, async () => {
      const t = await named();
      expect(saved(await t.patch(SETTINGS, { invoice_design: design })).invoice_design).toBe(design);
    });
  }

  for (const design of ["Classic", "modern", "", null, 1]) {
    it(`test_any_other_design_is_refused (${JSON.stringify(design)})`, async () => {
      const t = await named();
      expect(fieldsOf(await t.patch(SETTINGS, { invoice_design: design }))).toEqual({
        invoice_design: "Choose a design",
      });
    });
  }

  for (const [typed, kept] of ACCENT.accepted) {
    it(`test_each_accepted_accent_color_is_kept_in_capitals (${typed})`, async () => {
      const t = await named();
      expect(saved(await t.patch(SETTINGS, { accent_color: typed })).accent_color).toBe(kept);
      expect(stored(t).accent_color).toBe(kept);
    });
  }

  for (const [typed, message] of ACCENT.refused) {
    it(`test_each_refused_accent_color_gets_its_message (${JSON.stringify(typed)})`, async () => {
      const t = await named();
      expect(fieldsOf(await t.patch(SETTINGS, { accent_color: typed }))).toEqual({
        accent_color: ACCENT.messages[message],
      });
      expect(stored(t).accent_color).toBe("#073B4C");
    });
  }

  for (const color of [null, 7, ["#073B4C"]]) {
    it(`test_an_accent_color_that_isnt_text_is_refused (${JSON.stringify(color)})`, async () => {
      const t = await named();
      expect(fieldsOf(await t.patch(SETTINGS, { accent_color: color }))).toEqual({
        accent_color: ACCENT.messages.format,
      });
    });
  }

  it("test_the_contrast_is_wcags", () => {
    expect(contrastWithWhite("#767676")).toBeCloseTo(4.54, 2);
    expect(contrastWithWhite("#777777")).toBeCloseTo(4.48, 2);
    expect(contrastWithWhite("#000000")).toBeCloseTo(21, 5);
  });

  it("test_a_logo_is_saved_and_read_back_with_its_type_and_size_but_never_its_bytes", async () => {
    const t = await named();
    const settings = saved(await t.patch(SETTINGS, { logo: png() }));
    expect(settings.logo).toEqual({ media_type: "image/png", width: 600, height: 200 });
    expect(saved(await t.get(SETTINGS)).logo).toEqual(settings.logo);
    expect(JSON.stringify((await t.get(SETTINGS)).body)).not.toContain(png());
  });

  it("test_with_no_logo_its_route_is_a_404", async () => {
    const t = emptyApp();
    expect((await t.get(`${SETTINGS}/logo`)).status).toBe(404);
  });

  it("test_leaving_the_logo_out_keeps_it_and_null_removes_it", async () => {
    const t = await named();
    await t.patch(SETTINGS, { logo: png() });
    expect((saved(await t.patch(SETTINGS, { phone: "555-0100" })).logo as Body).width).toBe(600);
    expect(saved(await t.patch(SETTINGS, { logo: null })).logo).toBeNull();
    expect((await t.get(`${SETTINGS}/logo`)).status).toBe(404);
  });

  it("test_a_new_logo_replaces_the_old_one", async () => {
    const t = await named();
    await t.patch(SETTINGS, { logo: png() });
    expect((saved(await t.patch(SETTINGS, { logo: png("png300") })).logo as Body).width).toBe(300);
    expect((t.database.prepare("SELECT COUNT(*) AS n FROM company_logo").get() as { n: number }).n).toBe(1);
  });

  it("test_saving_or_removing_the_logo_sets_when_the_settings_last_changed", async () => {
    const t = await named();
    t.clock.at = new Date("2026-11-02T09:30:00Z");
    expect(saved(await t.patch(SETTINGS, { logo: png() })).updated_at).toBe("2026-11-02T09:30:00Z");
    t.clock.at = new Date("2026-11-03T09:30:00Z");
    expect(saved(await t.patch(SETTINGS, { logo: png() })).updated_at).toBe("2026-11-02T09:30:00Z");
    expect(saved(await t.patch(SETTINGS, { logo: null })).updated_at).toBe("2026-11-03T09:30:00Z");
    t.clock.at = new Date("2026-11-04T09:30:00Z");
    expect(saved(await t.patch(SETTINGS, { logo: null })).updated_at).toBe("2026-11-03T09:30:00Z");
  });

  const png2001 = Buffer.from(PICTURES.png2001x1 as string, "base64").toString("base64");
  for (const [logo, message] of [
    ["not base64 at all!", "Choose a PNG or JPEG image"],
    [Buffer.from("This is not a picture.\n").toString("base64"), "Choose a PNG or JPEG image"],
    [Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>").toString("base64"), "Choose a PNG or JPEG image"],
    [12, "Choose a PNG or JPEG image"],
    [png2001, "Choose an image no more than 2,000 pixels wide or tall"],
    [Buffer.alloc(1024 * 1024 + 1).toString("base64"), "Choose an image of 1 MB or less"],
  ] as const) {
    it(`test_a_logo_that_isnt_a_small_png_or_jpeg_is_refused_and_nothing_changes (${message})`, async () => {
      const t = await named();
      await t.patch(SETTINGS, { logo: png() });
      expect(fieldsOf(await t.patch(SETTINGS, { logo, phone: "555-0100" }))).toEqual({ logo: message });
      expect((saved(await t.get(SETTINGS)).logo as Body).width).toBe(600);
      expect(stored(t).phone).toBeNull();
    });
  }
});

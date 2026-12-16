import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { one } from "../common.js";
import { emptyApp, type Body, type TestApp } from "../area-testing.js";
import { currentLogo, currentSettings } from "./documents.js";
import { PICTURES } from "./pictures.js";

// More of what the settings save: a rate sent as a number, who changed them and when, the logo's route and what the documents read.

const CASES = JSON.parse(readFileSync(new URL("../../../shared/settings-cases.json", import.meta.url), "utf8")) as {
  tax_rates: { accepted: [string, number, string][] };
};
const SETTINGS = "/api/settings";
const JSON_NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;
const AS_OF = { opening_balance_cents: 4_000_000, opening_balance_on: "2025-12-01" };
const png = (name = "png600x200") => PICTURES[name] as string;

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
const ME = { id: USER.id, name: USER.name };

describe("the tax rate sent as a number", () => {
  for (const [typed, thousandths] of CASES.tax_rates.accepted.filter(([text]) => JSON_NUMBER.test(text.trim()))) {
    it(`test_each_accepted_rate_sent_as_a_number_is_kept_the_same (${typed})`, async () => {
      const t = await named();
      saved(await t.patch(SETTINGS, { tax_rate: JSON.parse(typed) }));
      expect(stored(t).tax_rate).toBe(thousandths);
    });
  }
});

describe("who changed the settings", () => {
  it("test_entering_an_opening_balance_records_who_did_and_saving_it_again_changes_nothing", async () => {
    const t = await named();
    saved(await t.patch(SETTINGS, AS_OF));
    expect(stored(t).updated_by).toBe(USER.id);
    const at = stored(t).updated_at;
    t.clock.at = new Date("2026-11-02T09:00:00Z");
    saved(await t.patch(SETTINGS, AS_OF));
    expect([stored(t).updated_by, stored(t).updated_at]).toEqual([USER.id, at]);
  });

  it("test_a_save_that_changes_one_field_records_who_made_it", async () => {
    const t = await named();
    expect(saved(await t.patch(SETTINGS, { phone: "(718) 555-0199" })).updated_by).toEqual(ME);
  });

  it("test_saving_or_removing_the_logo_sets_who_last_changed_the_settings", async () => {
    const t = await named();
    t.clock.at = new Date("2026-11-02T09:30:00Z");
    const added = saved(await t.patch(SETTINGS, { logo: png() }));
    expect([added.updated_by, added.updated_at]).toEqual([ME, "2026-11-02T09:30:00Z"]);
    t.clock.at = new Date("2026-11-03T09:30:00Z");
    const sameAgain = saved(await t.patch(SETTINGS, { logo: png() }));
    expect([sameAgain.updated_by, sameAgain.updated_at]).toEqual([ME, "2026-11-02T09:30:00Z"]);
    const removed = saved(await t.patch(SETTINGS, { logo: null }));
    expect([removed.updated_by, removed.updated_at]).toEqual([ME, "2026-11-03T09:30:00Z"]);
    t.clock.at = new Date("2026-11-04T09:30:00Z");
    const nothingToRemove = saved(await t.patch(SETTINGS, { logo: null }));
    expect([nothingToRemove.updated_by, nothingToRemove.updated_at]).toEqual([ME, "2026-11-03T09:30:00Z"]);
  });
});

describe("the logo and what the documents read", () => {
  it("test_the_logos_route_sends_its_bytes_with_the_type_found_and_nosniff", async () => {
    const t = await named();
    const data = Buffer.from(png("png300"), "base64");
    await t.patch(SETTINGS, { logo: data.toString("base64") });
    const reply = await t.get(`${SETTINGS}/logo`);
    expect(reply.status).toBe(200);
    expect(Buffer.compare(Buffer.from(reply.body as unknown as Uint8Array), data)).toBe(0);
    expect(reply.headers).toMatchObject({ "content-type": "image/png", "x-content-type-options": "nosniff" });
  });

  it("test_the_design_and_color_are_in_the_settings_documents_read", async () => {
    const t = await named();
    await t.patch(SETTINGS, { invoice_design: "banner", accent_color: "#0e6b6b", logo: png() });
    const settings = currentSettings(t.database);
    const current = currentLogo(t.database);
    expect([settings.invoice_design, settings.accent_color]).toEqual(["banner", "#0E6B6B"]);
    expect(current).not.toBeNull();
    expect(Buffer.compare(Buffer.from(current!.image), Buffer.from(png(), "base64"))).toBe(0);
    expect([current!.media_type, current!.width, current!.height]).toEqual(["image/png", 600, 200]);
  });

  it("test_with_no_logo_documents_read_none", () => {
    expect(currentLogo(emptyApp().database)).toBeNull();
  });
});

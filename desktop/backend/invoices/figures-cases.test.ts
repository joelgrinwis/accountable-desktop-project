import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { billing, pagesText, row, type Billing, type Body, type Reply } from "../area-testing.js";

// Quotes' and invoices' figures: each line's amount, the subtotal, the tax and the total, on a document's page,
// in the lists and on its PDF, through each change of status and of the tax rate. A change that moves any figure by a cent fails here.

type Case = { lines: [number, number][]; rate: string; subtotal: number; tax: number; total: number; why: string };
const CASES: Case[] = JSON.parse(
  readFileSync(path.resolve(fileURLToPath(import.meta.url), "../../../../shared/totals-cases.json"), "utf8"),
);
const CAN_BE_ISSUED = CASES.filter((each) => each.total > 0);

type Sums = [number, number, number];
const sums = (reply: Body): Sums => [reply.subtotal_cents, reply.tax_cents, reply.total_cents] as Sums;
const amounts = (reply: Body) => (reply.lines as Body[]).map((line) => line.amount_cents);
const dollars = (cents: number) =>
  `$${Math.floor(cents / 100).toLocaleString("en-US")}.${String(cents % 100).padStart(2, "0")}`;
const lineAmounts = (lines: [number, number][]) => lines.map(([quantity, price]) => quantity * price);

/** The reply's body, once it has said yes. */
function ok(reply: Reply): Body {
  expect([200, 201], JSON.stringify(reply.body)).toContain(reply.status);
  return reply.body;
}
const get = async (b: Billing, url: string) => ok(await b.t.get(url));
const rowsOf = async (b: Billing, url: string) => (await b.t.get(url)).body as unknown as Body[];

/** The money on a PDF from its Subtotal on: the subtotal, the tax, the total, then Paid and Balance due if shown. */
async function pdfTotals(b: Billing, url: string): Promise<string[]> {
  const reply = await b.t.get(`${url}/pdf`);
  expect(reply.status).toBe(200);
  const text = (await pagesText(reply.body)).join("\n");
  return text.slice(text.indexOf("Subtotal")).match(/\$[\d,]+\.\d\d/g) ?? [];
}

const openDeal = (b: Billing) =>
  b.t.make.deal("Renewal", { stage: "proposal", organization_id: b.organization, main_contact_id: b.contact });

describe("every shared case, through each route that shows it", () => {
  it.each(CASES)(
    "test_a_quote_gives_each_shared_case_on_its_page_in_the_list_and_on_its_pdf ($why)",
    async (shared) => {
      const b = await billing();
      ok(await b.t.patch("/api/settings", { tax_rate: shared.rate }));
      const deal = openDeal(b);
      const product = b.products["Pro license"];
      const lines = shared.lines.map(([quantity, price]) => ({
        product_id: product,
        quantity,
        unit_price_cents: price,
      }));
      const expected: Sums = [shared.subtotal, shared.tax, shared.total];

      const quote = ok(await b.t.post("/api/quotes", { deal_id: deal, lines }));
      const url = `/api/quotes/${quote.id}`;
      expect(amounts(quote)).toEqual(lineAmounts(shared.lines));
      expect(sums(quote)).toEqual(expected);
      expect(sums(await get(b, url))).toEqual(expected);
      expect(quote.tax_rate).toBe(shared.rate);
      const [listed] = await rowsOf(b, "/api/quotes");
      expect(sums(listed)).toEqual(expected);
      expect(await pdfTotals(b, url)).toEqual(expected.map(dollars));

      if (lines.length) {
        const sent = ok(await b.t.post(`${url}/send`));
        expect(sums(sent)).toEqual(expected);
        expect(sums(await get(b, url))).toEqual(expected);
        const [again] = await rowsOf(b, "/api/quotes");
        expect(sums(again)).toEqual(expected);
        expect(await pdfTotals(b, url)).toEqual(expected.map(dollars));
      }
    },
  );

  it.each(CASES)("test_an_invoice_draft_gives_each_shared_case_on_its_page_and_in_the_list ($why)", async (shared) => {
    const b = await billing();
    ok(await b.t.patch("/api/settings", { tax_rate: shared.rate }));
    const draft = await b.draft();
    const url = `/api/invoices/${draft.id}`;
    const lines = shared.lines.map(([quantity, price]) => b.line("Pro license", { quantity, unit_price_cents: price }));

    const saved = ok(await b.t.patch(url, { lines }));
    expect(amounts(saved)).toEqual(lineAmounts(shared.lines));
    expect(sums(saved)).toEqual([shared.subtotal, shared.tax, shared.total]);
    expect(sums(await get(b, url))).toEqual([shared.subtotal, shared.tax, shared.total]);
    expect(saved.tax_rate).toBe(shared.rate);
    expect([saved.owed_cents, saved.paid_cents]).toEqual([0, 0]);
    const [listed] = await rowsOf(b, "/api/invoices");
    expect([listed.total_cents, listed.owed_cents]).toEqual([shared.total, 0]);
  });

  it.each(CAN_BE_ISSUED)(
    "test_an_issued_invoice_gives_each_shared_case_on_its_page_in_the_list_and_on_its_pdf ($why)",
    async (shared) => {
      const b = await billing();
      ok(await b.t.patch("/api/settings", { tax_rate: shared.rate }));
      const lines = shared.lines.map(([quantity, price]) =>
        b.line("Pro license", { quantity, unit_price_cents: price }),
      );
      const expected: Sums = [shared.subtotal, shared.tax, shared.total];

      const issued = await b.issued(lines);
      const url = `/api/invoices/${issued.id}`;
      expect(amounts(issued)).toEqual(lineAmounts(shared.lines));
      expect(sums(issued)).toEqual(expected);
      expect(sums(await get(b, url))).toEqual(expected);
      expect([issued.owed_cents, issued.paid_cents]).toEqual([shared.total, 0]);
      const [listed] = await rowsOf(b, "/api/invoices");
      expect([listed.total_cents, listed.owed_cents]).toEqual([shared.total, shared.total]);
      expect(await pdfTotals(b, url)).toEqual(expected.map(dollars));
    },
  );
});

describe("a document's figures through its life", () => {
  /** What the quote's page and its row in the list show, which have to agree. */
  async function quoteFigures(b: Billing, quote: Body) {
    const page = await get(b, `/api/quotes/${quote.id}`);
    const listed = (await rowsOf(b, "/api/quotes")).find((each) => each.id === quote.id) as Body;
    expect(sums(listed)).toEqual(sums(page));
    return { status: page.status, rate: page.tax_rate, amounts: amounts(page), sums: sums(page) };
  }

  it("test_a_quotes_figures_through_its_life", async () => {
    const b = await billing();
    const deal = openDeal(b);
    const p = b.products;
    const quote = ok(
      await b.t.post("/api/quotes", {
        deal_id: deal,
        lines: [
          { product_id: p["Annual support plan"], quantity: 12, unit_price_cents: 48000 },
          { product_id: p["Training day"], quantity: 2, unit_price_cents: 125000 },
          { product_id: p["Pro license"], quantity: 3, unit_price_cents: 4950 },
        ],
      }),
    );
    // 12 x $480.00 + 2 x $1,250.00 + 3 x $49.50 = $8,408.50, and 8.875% of that is $746.254375.
    expect(await quoteFigures(b, quote)).toEqual({
      status: "draft",
      rate: "8.875",
      amounts: [576000, 250000, 14850],
      sums: [840850, 74625, 915475],
    });

    // One more on the third line: $8,458.00, and 8.875% of that is $750.6475.
    const lines = (quote.lines as Body[]).map((line) => ({
      id: line.id,
      description: line.description,
      quantity: line.quantity,
      unit_price_cents: line.unit_price_cents,
    }));
    lines[2].quantity = 4;
    ok(await b.t.patch(`/api/quotes/${quote.id}`, { lines }));
    expect((await quoteFigures(b, quote)).sums).toEqual([845800, 75065, 920865]);

    // A draft follows the settings' rate.
    ok(await b.t.patch("/api/settings", { tax_rate: "5" }));
    expect(await quoteFigures(b, quote)).toEqual({
      status: "draft",
      rate: "5",
      amounts: [576000, 250000, 19800],
      sums: [845800, 42290, 888090],
    });

    // Sending fixes the rate as it is then, and a later change leaves it.
    ok(await b.t.post(`/api/quotes/${quote.id}/send`));
    ok(await b.t.patch("/api/settings", { tax_rate: "10" }));
    expect(await quoteFigures(b, quote)).toEqual({
      status: "sent",
      rate: "5",
      amounts: [576000, 250000, 19800],
      sums: [845800, 42290, 888090],
    });

    // A copy is a draft, at the rate as it is now.
    const copy = ok(await b.t.post(`/api/quotes/${quote.id}/copy`));
    expect(await quoteFigures(b, copy)).toEqual({
      status: "draft",
      rate: "10",
      amounts: [576000, 250000, 19800],
      sums: [845800, 84580, 930380],
    });

    // Declining a draft fixes its rate too.
    ok(await b.t.post(`/api/quotes/${copy.id}/decline`));
    ok(await b.t.patch("/api/settings", { tax_rate: "0" }));
    expect(await quoteFigures(b, copy)).toEqual({
      status: "declined",
      rate: "10",
      amounts: [576000, 250000, 19800],
      sums: [845800, 84580, 930380],
    });

    // Accepting keeps the figures, and the deal's value is the subtotal in whole dollars.
    const accepted = ok(await b.t.post(`/api/quotes/${quote.id}/accept`));
    expect(sums(accepted.quote as Body)).toEqual([845800, 42290, 888090]);
    expect((accepted.deal as Body).value).toBe(8458);
    expect(row(b.t, "SELECT value FROM deals WHERE id = ?", deal).value).toBe(8458);
    expect((await quoteFigures(b, quote)).sums).toEqual([845800, 42290, 888090]);
  });

  /** What the invoice's page and its row in the list show, which have to agree. */
  async function invoiceFigures(b: Billing, invoice: Body) {
    const page = await get(b, `/api/invoices/${invoice.id}`);
    const listed = (await rowsOf(b, "/api/invoices")).find((each) => each.id === invoice.id) as Body;
    expect([listed.total_cents, listed.owed_cents, listed.shows_as]).toEqual([
      page.total_cents,
      page.owed_cents,
      page.shows_as,
    ]);
    return {
      shows_as: page.shows_as,
      rate: page.tax_rate,
      amounts: amounts(page),
      sums: sums(page),
      paid: page.paid_cents,
      owed: page.owed_cents,
    };
  }

  it("test_an_invoices_figures_through_its_life", async () => {
    const b = await billing();
    const draft = await b.draft();
    const url = `/api/invoices/${draft.id}`;
    ok(
      await b.t.patch(url, {
        lines: [
          b.line("Pro license", { quantity: 2 }),
          b.line("Annual support plan"),
          b.line("Training day", { unit_price_cents: 125700 }),
        ],
      }),
    );
    // 2 x $49.50 + $3,600.00 + $1,257.00 = $4,956.00, and 8.875% of it is $439.845.
    expect(await invoiceFigures(b, draft)).toEqual({
      shows_as: "draft",
      rate: "8.875",
      amounts: [9900, 360000, 125700],
      sums: [495600, 43985, 539585],
      paid: 0,
      owed: 0,
    });

    // A draft follows the settings' rate.
    ok(await b.t.patch("/api/settings", { tax_rate: "5" }));
    expect((await invoiceFigures(b, draft)).sums).toEqual([495600, 24780, 520380]);

    // Issuing fixes the figures as they are then, and a later change leaves them.
    ok(await b.t.post(`${url}/issue`));
    ok(await b.t.patch("/api/settings", { tax_rate: "10" }));
    expect(await invoiceFigures(b, draft)).toEqual({
      shows_as: "issued",
      rate: "5",
      amounts: [9900, 360000, 125700],
      sums: [495600, 24780, 520380],
      paid: 0,
      owed: 520380,
    });
    expect(await pdfTotals(b, url)).toEqual(["$4,956.00", "$247.80", "$5,203.80"]);

    // A payment takes what's owed down and leaves the total, and the PDF adds Paid and Balance due.
    await b.pay(draft, 100000);
    expect(await invoiceFigures(b, draft)).toEqual({
      shows_as: "part_paid",
      rate: "5",
      amounts: [9900, 360000, 125700],
      sums: [495600, 24780, 520380],
      paid: 100000,
      owed: 420380,
    });
    expect(await pdfTotals(b, url)).toEqual(["$4,956.00", "$247.80", "$5,203.80", "$1,000.00", "$4,203.80"]);

    await b.pay(draft, 420380);
    expect(await invoiceFigures(b, draft)).toEqual({
      shows_as: "paid",
      rate: "5",
      amounts: [9900, 360000, 125700],
      sums: [495600, 24780, 520380],
      paid: 520380,
      owed: 0,
    });
    expect(await pdfTotals(b, url)).toEqual(["$4,956.00", "$247.80", "$5,203.80", "$5,203.80", "$0.00"]);
  });

  it("test_a_void_invoice_keeps_its_figures_and_owes_nothing", async () => {
    const b = await billing();
    const issued = await b.issued([b.line("Training day")]);
    const url = `/api/invoices/${issued.id}`;
    ok(await b.t.post(`${url}/void`));
    expect(await invoiceFigures(b, issued)).toEqual({
      shows_as: "void",
      rate: "8.875",
      amounts: [125000],
      sums: [125000, 11094, 136094],
      paid: 0,
      owed: 0,
    });
    expect(await pdfTotals(b, url)).toEqual(["$1,250.00", "$110.94", "$1,360.94"]);
  });
});

describe("where a new line's figures come from", () => {
  const LINE_KEYS = ["name", "description", "quantity", "unit_price_cents", "amount_cents"];
  const picked = (line: Body) => Object.fromEntries(LINE_KEYS.map((key) => [key, line[key]]));

  it("test_an_invoice_line_sent_with_only_its_product_takes_one_at_the_products_price", async () => {
    const b = await billing();
    const draft = await b.draft();
    const saved = ok(await b.t.patch(`/api/invoices/${draft.id}`, { lines: [b.line("Training day")] }));
    const [line, ...rest] = saved.lines as Body[];
    expect(rest).toEqual([]);
    expect(picked(line)).toEqual({
      name: "Training day",
      description: "Up to 12 people",
      quantity: 1,
      unit_price_cents: 125000,
      amount_cents: 125000,
    });
    expect(sums(saved)).toEqual([125000, 11094, 136094]);
  });

  it("test_a_quote_line_needs_its_quantity_and_price_sent_and_takes_no_description_from_the_product", async () => {
    const b = await billing();
    const deal = openDeal(b);
    const training = b.products["Training day"];
    const refused = await b.t.post("/api/quotes", { deal_id: deal, lines: [{ product_id: training }] });
    expect(refused.status).toBe(422);
    expect(refused.body.fields).toEqual({
      "lines.0.quantity": "Enter a whole number from 1 to 1,000,000",
      "lines.0.unit_price_cents": "Enter a price in dollars and cents, such as 49.50",
    });

    const quote = ok(
      await b.t.post("/api/quotes", {
        deal_id: deal,
        lines: [{ product_id: training, quantity: 2, unit_price_cents: 99 }],
      }),
    );
    expect(picked((quote.lines as Body[])[0])).toEqual({
      name: "Training day",
      description: null,
      quantity: 2,
      unit_price_cents: 99,
      amount_cents: 198,
    });
    // 8.875% of $1.98 is 17.5725 cents.
    expect(sums(quote)).toEqual([198, 18, 216]);
  });
});

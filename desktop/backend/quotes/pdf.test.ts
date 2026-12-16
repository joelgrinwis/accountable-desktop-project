import { describe, expect, it } from "vitest";

import { money } from "../../../frontend/src/company/layout.js";
import {
  aLogo,
  billing,
  emptyApp,
  imagesPerPage,
  readBack,
  recorded,
  squash,
  type Billing,
  type Body,
  type Reply,
} from "../area-testing.js";

// The quote's PDF through the API: laid out as an invoice is, in the design, accent color and logo Company settings have
// when it's downloaded, with the quote's own words. The recordings show what each page says.

const LONG_NAME =
  "Implementation services for the warehouse rollout, including data migration, two rounds of user acceptance testing and go-live support";
const LONG_DESCRIPTION =
  "Covers the discovery workshops, the configuration of every site and the training of each shift lead, with a named consultant on call through the first month after go-live.\nTravel is billed separately.";
const SPARSE_SETTINGS = { address: "", email: "", phone: "", tax_label: "", tax_rate: "0" };

function ok(reply: Reply): Body {
  expect([200, 201], JSON.stringify(reply.body)).toContain(reply.status);
  return reply.body;
}

const openDeal = (b: Billing) =>
  b.t.make.deal("Renewal", { stage: "proposal", organization_id: b.organization, main_contact_id: b.contact });
const aLine = (
  b: Billing,
  product: keyof Billing["products"],
  quantity: number,
  price: number,
  more: Body = {},
): Body => ({
  product_id: b.products[product],
  quantity,
  unit_price_cents: price,
  ...more,
});
const threeLines = (b: Billing) => [
  aLine(b, "Annual support plan", 12, 48000),
  aLine(b, "Training day", 2, 125000),
  aLine(b, "Pro license", 3, 4950),
];
const addQuote = async (b: Billing, deal: number, lines: Body[]) =>
  ok(await b.t.post("/api/quotes", { deal_id: deal, lines }));
const send = async (b: Billing, quote: Body) => ok(await b.t.post(`/api/quotes/${quote.id}/send`));

async function download(b: Billing, quote: Body): Promise<Reply> {
  const reply = await b.t.get(`/api/quotes/${quote.id}/pdf`);
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply;
}
const pagesOf = async (b: Billing, quote: Body) => readBack((await download(b, quote)).body);
const textOf = async (b: Billing, quote: Body) => (await pagesOf(b, quote)).join(" ");

describe("the quote's PDF says what the figures say", () => {
  it("test_the_pdf_shows_each_line_and_the_figures_the_reply_gives", async () => {
    const b = await billing();
    const quote = await addQuote(b, openDeal(b), threeLines(b));
    const text = await textOf(b, quote);
    for (const line of quote.lines as Body[]) {
      const figures = `${(line.quantity as number).toLocaleString("en-US")} ${money(line.unit_price_cents as number)} ${money(line.amount_cents as number)}`;
      expect(text).toContain(`${line.name} ${figures}`);
    }
    const [subtotal, tax, total] = ["subtotal_cents", "tax_cents", "total_cents"].map((key) =>
      money(quote[key] as number),
    );
    expect(text).toContain(`Subtotal ${subtotal} Sales tax (8.875%) ${tax} Total ${total}`);
  });

  it("test_a_sent_quote_keeps_its_details_and_a_draft_follows_the_settings", async () => {
    const b = await billing();
    const sent = await send(b, await addQuote(b, openDeal(b), threeLines(b)));
    const draft = ok(await b.t.post(`/api/quotes/${sent.id}/copy`));
    const before = await textOf(b, sent);
    await b.t.patch("/api/settings", { company_name: "Plainsong Ltd", address: "", tax_rate: "5" });

    expect(await textOf(b, sent)).toBe(before);
    expect(before.startsWith("Plainsong Systems 48 Orchard Row")).toBe(true);
    expect(before).not.toContain("DRAFT");
    const after = await textOf(b, draft);
    expect(after.startsWith("Plainsong Ltd accounts@plainsong.example")).toBe(true);
    expect(after).toContain("Quote DRAFT ");
    expect(after).toContain("Sales tax (5%) $420.43");
  });

  it("test_the_look_is_the_settings_at_the_download_whatever_the_quotes_status", async () => {
    const b = await billing();
    const quote = await send(b, await addQuote(b, openDeal(b), threeLines(b)));
    expect(await imagesPerPage((await download(b, quote)).body)).toEqual([0]);

    await b.t.patch("/api/settings", { invoice_design: "banner", logo: aLogo() });
    const pdf = (await download(b, quote)).body;
    // The banner leads with the title and number, and shows the quote's total where an invoice shows its balance.
    const text = (await readBack(pdf)).join(" ");
    expect(text.startsWith(`Quote ${quote.number} Date Oct 31, 2026 Valid until `)).toBe(true);
    expect(text).toContain(`Total ${money(quote.total_cents as number)} Plainsong Systems`);
    expect(await imagesPerPage(pdf)).toEqual([1]);
  });

  // Short enough not to wrap anywhere it goes, so the text reads back on one row.
  const TYPED = "<b>Rush</b> **bold** {nb}";
  const MORE_MARKUP = "__under__ -- &amp; [link](https://x.example)";

  it("test_typed_text_shows_exactly_as_typed_never_as_markup", async () => {
    const b = await billing();
    await b.t.patch("/api/settings", { company_name: `Co ${TYPED}`, address: `Street ${TYPED}\nTown` });
    const organization = b.t.make.organization(`Org ${TYPED}`);
    const deal = b.t.make.deal("Rush job", { stage: "proposal", organization_id: organization });
    const product = b.t.make.product(`Name ${TYPED}`);
    const description = `First ${TYPED}\n${MORE_MARKUP}\n\nAfter a gap`;
    const quote = await addQuote(b, deal, [{ product_id: product, quantity: 1, unit_price_cents: 100, description }]);
    const text = await textOf(b, quote);
    for (const typed of [`Co ${TYPED}`, `Street ${TYPED}\nTown`, `Org ${TYPED}`, `Name ${TYPED}`]) {
      expect(text).toContain(squash(typed));
    }
    expect(text).toContain(squash(`First ${TYPED}\n${MORE_MARKUP}\nAfter a gap`));
  });

  it("test_a_character_the_fonts_lack_is_left_blank_with_the_rest_as_typed", async () => {
    const b = await billing();
    const line = aLine(b, "Pro license", 1, 4950, { description: "Acme 漢 Ltd \u{1f600} end" });
    const text = await textOf(b, await addQuote(b, openDeal(b), [line]));
    expect(text).toContain("Acme Ltd end");
    expect(text).not.toContain("\u0000");
    expect(text).not.toContain("漢");
  });

  it("test_a_description_taller_than_a_page_carries_on_over_the_next", async () => {
    const b = await billing();
    const rows = Array.from({ length: 90 }, (_, number) => `Row ${number}`);
    const lines = [aLine(b, "Pro license", 1, 100, { description: rows.join("\n") }), aLine(b, "Training day", 1, 100)];
    const pages = await pagesOf(b, await addQuote(b, openDeal(b), lines));
    expect(pages.length).toBeGreaterThan(1);
    expect((pages.join(" ").match(/Row \d+/g) ?? []).join("|")).toBe(rows.join("|"));
    expect(pages[pages.length - 1]).toContain("Training day 1 $1.00 $1.00");
  });

  it("test_a_drafts_pdf_waits_for_a_company_name", async () => {
    const t = emptyApp();
    const quote = ok(await t.post("/api/quotes", { deal_id: t.make.deal("Renewal", { stage: "proposal" }) }));
    const reply = await t.get(`/api/quotes/${quote.id}/pdf`);
    expect([reply.status, reply.body]).toEqual([409, { detail: "Add the company's name in Company settings first." }]);
  });
});

describe("what each quote's PDF holds", () => {
  it("test_a_sent_quote_and_the_draft_it_was", async () => {
    const b = await billing();
    const quote = await addQuote(b, openDeal(b), [
      aLine(b, "Annual support plan", 12, 48000, { description: "One named user, with every module." }),
      aLine(b, "Training day", 2, 125000, { description: "Up to 12 people\nat the customer's site" }),
      aLine(b, "Pro license", 3, 4950),
    ]);
    const draft = await pagesOf(b, quote);
    await send(b, quote);
    const sent = await pagesOf(b, quote);
    expect(sent).toEqual(recorded("quote-sent"));
    // The draft differs only in the DRAFT mark under its title.
    expect(draft).toEqual(sent.map((page) => page.replace("Quote", "Quote DRAFT")));
  });

  it("test_a_quote_with_only_a_company_name_and_nobody_to_prepare_it_for", async () => {
    const b = await billing();
    ok(await b.t.patch("/api/settings", SPARSE_SETTINGS));
    const walkIn = b.t.make.deal("Walk-in sale", { stage: "new" });
    const quote = await addQuote(b, walkIn, [aLine(b, "Pro license", 1, 4950)]);
    expect(await pagesOf(b, quote)).toEqual(recorded("quote-sparse"));
  });

  it("test_a_quote_with_text_that_wraps_and_the_widest_figures", async () => {
    const b = await billing();
    ok(await b.t.patch("/api/settings", { tax_rate: "100" }));
    const lines = [
      { product_id: b.t.make.product(LONG_NAME), quantity: 1, unit_price_cents: 0, description: LONG_DESCRIPTION },
      { product_id: b.t.make.product("Enterprise platform"), quantity: 1_000_000, unit_price_cents: 100_000_000 },
    ];
    expect(await pagesOf(b, await addQuote(b, openDeal(b), lines))).toEqual(recorded("quote-long-text"));
  });

  it("test_a_quote_of_100_lines", async () => {
    const b = await billing();
    const lines = Array.from({ length: 100 }, (_, index) => ({
      product_id: b.t.make.product(`Product ${String(index + 1).padStart(3, "0")}`),
      quantity: index + 1,
      unit_price_cents: 4950 + index + 1,
      description: `Seat ${index + 1}`,
    }));
    expect(await pagesOf(b, await addQuote(b, openDeal(b), lines))).toEqual(recorded("quote-100-lines"));
  });
});

describe("the file itself", () => {
  it("test_a_quote_pdf_is_letter_sized_named_by_its_number_and_draws_the_logo", async () => {
    const b = await billing();
    ok(await b.t.patch("/api/settings", { logo: aLogo() }));
    const quote = await addQuote(b, openDeal(b), threeLines(b));
    const reply = await download(b, quote);
    expect(reply.headers).toMatchObject({
      "content-type": "application/pdf",
      "content-disposition": 'attachment; filename="QT-0001.pdf"',
    });
    const { getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(reply.body as unknown as Uint8Array));
    expect((await pdf.getPage(1)).view).toEqual([0, 0, 612, 792]);
    expect(pdf.numPages).toBe(1);
    const text = Buffer.from(reply.body as unknown as Uint8Array).toString("latin1");
    for (const font of [
      "InstrumentSans-Regular",
      "InstrumentSans-SemiBold",
      "JetBrainsMono-Regular",
      "JetBrainsMono-Medium",
    ]) {
      expect(text).toContain(font);
    }
    expect(await imagesPerPage(reply.body)).toEqual([1]);
    expect((await pdf.getMetadata()).info).toMatchObject({ Title: "QT-0001" });
  });
});

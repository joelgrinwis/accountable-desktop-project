import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";

import { layOut, money, type DocumentValues } from "../../../frontend/src/company/layout.js";
import { addDays } from "../common.js";
import { draw } from "../pdf.js";
import {
  aLogo,
  billing,
  imagesPerPage,
  pagesText,
  readBack,
  recorded,
  squash,
  TODAY,
  type Billing,
  type Body,
  type Reply,
} from "../area-testing.js";

// The invoice's PDF through the API: its text read back from the file against the figures the API gives, what each
// page says as recorded, and the file itself.

const LONG_NAME =
  "Implementation services for the warehouse rollout, including data migration, two rounds of user acceptance testing and go-live support";
const LONG_DESCRIPTION =
  "Covers the discovery workshops, the configuration of every site and the training of each shift lead, with a named consultant on call through the first month after go-live.\nTravel is billed separately.";
const SPARSE_SETTINGS = { address: "", email: "", phone: "", tax_label: "", tax_rate: "0" };
const FONTS = ["InstrumentSans-Regular", "InstrumentSans-SemiBold", "JetBrainsMono-Regular", "JetBrainsMono-Medium"];
const DESIGNS = ["classic", "banner", "ledger"];

function ok(reply: Reply): Body {
  expect([200, 201], JSON.stringify(reply.body)).toContain(reply.status);
  return reply.body;
}

async function download(b: Billing, invoice: Body): Promise<Reply> {
  const reply = await b.t.get(`/api/invoices/${invoice.id}/pdf`);
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply;
}
const bytesOf = (reply: Reply) => reply.body as unknown as Uint8Array;
const pagesOf = async (b: Billing, invoice: Body) => readBack((await download(b, invoice)).body);
const textOf = async (b: Billing, invoice: Body) => (await pagesOf(b, invoice)).join(" ");

/** 2 x $49.50, $3,600.00 and $1,257.00, so the 8.875% tax is $439.845 and rounds up to $439.85. */
const threeLines = (b: Billing) =>
  b.issued([
    b.line("Pro license", { quantity: 2 }),
    b.line("Annual support plan"),
    b.line("Training day", { unit_price_cents: 125700 }),
  ]);

/** Issued today and part paid, so its totals end with Paid and Balance due. */
async function threeLineInvoice(b: Billing): Promise<Body> {
  const invoice = await b.issued([
    b.line("Pro license", { quantity: 2 }),
    b.line("Annual support plan", { description: "Phone and email\nNext business day" }),
    b.line("Training day", { unit_price_cents: 125700 }),
  ]);
  await b.pay(invoice, 100000);
  return invoice;
}

const hundredLines = (b: Billing) =>
  Array.from({ length: 100 }, (_, index) => ({
    product_id: b.t.make.product(`Product ${String(index + 1).padStart(3, "0")}`),
    quantity: index + 1,
    unit_price_cents: 4950 + index + 1,
    description: `Seat ${index + 1}`,
  }));

describe("what the PDF holds", () => {
  for (const design of DESIGNS) {
    for (const withLogo of [true, false]) {
      it(`test_each_design_holds_the_figures_the_api_gives (${design}, ${withLogo ? "with a logo" : "without"})`, async () => {
        const b = await billing();
        await b.t.patch("/api/settings", { invoice_design: design, logo: withLogo ? aLogo() : null });
        const invoice = await threeLines(b);
        const reply = await download(b, invoice);
        expect(reply.headers).toMatchObject({
          "content-type": "application/pdf",
          "content-disposition": 'attachment; filename="INV-0001.pdf"',
        });
        expect(Buffer.from(bytesOf(reply)).subarray(0, 4).toString()).toBe("%PDF");
        const pages = await readBack(reply.body);
        expect(pages).toHaveLength(1);
        const text = pages.join(" ");
        for (const each of String(invoice.bill_to).split("\n")) expect(text).toContain(squash(each));
        for (const line of invoice.lines as Body[]) {
          expect(text).toContain(line.name as string);
          expect(text).toContain(money(line.amount_cents as number));
        }
        const figures = ["subtotal_cents", "tax_cents", "total_cents"].map((key) => invoice[key]);
        expect(figures).toEqual([495600, 43985, 539585]);
        for (const cents of figures) expect(text).toContain(money(cents as number));
        for (const word of ["INV-0001", "Sales tax (8.875%)", "Plainsong Systems"]) expect(text).toContain(word);
        expect(await imagesPerPage(reply.body)).toEqual([withLogo ? 1 : 0]);
      });
    }
  }

  it("test_markup_typed_into_an_invoice_comes_back_as_typed", async () => {
    const b = await billing();
    const draft = await b.draft();
    const markup = '<font color="red">x</font>';
    ok(
      await b.t.post(`/api/invoices/${draft.id}/issue`, {
        bill_to: "<b>Acme</b> & Co",
        lines: [b.line("Pro license", { description: markup })],
      }),
    );
    const text = await textOf(b, draft);
    expect(text).toContain("<b>Acme</b> & Co");
    expect(text).toContain(markup);
  });

  it("test_paid_overdue_and_void_marks", async () => {
    const b = await billing();
    const paid = await b.issued();
    await b.pay(paid, paid.total_cents as number);
    const overdue = await b.issued([], { on: addDays(TODAY, -45) });
    const voided = ok(await b.t.post(`/api/invoices/${(await b.issued()).id}/void`));
    const plain = await b.issued();
    const marks = { PAID: paid, OVERDUE: overdue, VOID: voided };
    const words = (text: string) => new Set(text.split(" "));
    for (const [word, invoice] of Object.entries(marks)) {
      const text = await textOf(b, invoice);
      expect(words(text).has(word), word).toBe(true);
      for (const other of ["PAID", "OVERDUE", "VOID"].filter((each) => each !== word)) {
        expect(words(text).has(other), `${word} has no ${other}`).toBe(false);
      }
    }
    expect(((await textOf(b, voided)).match(/VOID/g) ?? []).length).toBe(2);
    const bare = words(await textOf(b, plain));
    expect(["PAID", "OVERDUE", "VOID"].filter((word) => bare.has(word))).toEqual([]);
  });

  it("test_once_anything_is_paid_the_totals_add_paid_and_balance_due", async () => {
    const b = await billing();
    const invoice = await b.issued([b.line("Annual support plan")]);
    await b.pay(invoice, 100000);
    const text = await textOf(b, invoice);
    expect(text).toContain("Paid");
    expect(text).toContain("$1,000.00");
    expect(text).toContain("Balance due");
    expect(text).toContain("$2,919.50");
  });

  it("test_the_look_follows_the_settings_and_the_words_stay_as_issued", async () => {
    const b = await billing();
    const invoice = await b.issued();
    await b.t.patch("/api/settings", { company_name: "Renamed Ltd", invoice_design: "ledger" });
    const text = await textOf(b, invoice);
    expect(text).toContain("Plainsong Systems");
    expect(text).not.toContain("Renamed Ltd");
  });

  it("test_a_draft_has_no_pdf", async () => {
    const b = await billing();
    const reply = await b.t.get(`/api/invoices/${(await b.draft()).id}/pdf`);
    expect([reply.status, reply.body]).toEqual([409, { detail: "A draft has no PDF. Issue it first." }]);
    expect((await b.t.get("/api/invoices/999/pdf")).status).toBe(404);
  });

  it("test_the_fonts_are_carried_in_the_file_cut_down_and_its_title_is_the_number", async () => {
    const b = await billing();
    const reply = await download(b, await b.issued());
    const pdf = await getDocumentProxy(new Uint8Array(bytesOf(reply)));
    expect((await pdf.getMetadata()).info).toMatchObject({ Title: "INV-0001" });
    const text = Buffer.from(bytesOf(reply)).toString("latin1");
    // A subset's name starts with its own tag, and its font file is carried in the PDF.
    const names = [...text.matchAll(/\/FontName \/([A-Z]{6})\+([\w-]+)/g)].map((found) => found[2]);
    expect(names.length).toBeGreaterThanOrEqual(3);
    expect(text.match(/\/FontFile2/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("test_100_lines_run_over_pages_with_the_headings_and_the_page_on_each", async () => {
    const cases = JSON.parse(
      readFileSync(
        path.resolve(fileURLToPath(import.meta.url), "../../../../shared/document-layout-cases.json"),
        "utf8",
      ),
    ).cases as { name: string; document: DocumentValues }[];
    const found = cases.find((each) => each.name === "100 lines over several pages")!;
    const pages = await pagesText(await draw(layOut(found.document), { title: "INV-0042", logo: null }));
    expect(pages).toHaveLength(5);
    pages.forEach((page, index) => {
      const text = squash(page);
      expect(text).toContain("Description");
      expect(text).toContain("Unit price");
      expect(text).toContain(`INV-0042, page ${index + 1} of 5`);
    });
    expect(squash(pages[4])).toContain("Line 100 for a stretch of work");
  });

  for (const design of DESIGNS) {
    it(`test_a_description_taller_than_a_page_is_all_on_the_pdf (${design})`, async () => {
      // 60 short lines, 479 characters, as the limit allows: the description carries on to the next page.
      const b = await billing();
      await b.t.patch("/api/settings", { invoice_design: design });
      const described = Array.from({ length: 60 }, (_, index) => `Item ${String(index + 1).padStart(2, "0")}`);
      const product = b.t.make.product("Hardware bundle", {
        unit_price_cents: 125000,
        description: described.join("\n"),
      });
      const invoice = await b.issued([{ product_id: product }]);
      const pages = await readBack((await download(b, invoice)).body);
      expect(pages).toHaveLength(2);
      expect(pages.join(" ").match(/Item \d\d/g) ?? []).toEqual(described);
      expect(pages[1]).toContain("Item 60");
    });
  }
});

describe("what each invoice's PDF says", () => {
  it.each(DESIGNS)("test_one_invoice_in_each_design_as_the_settings_have_it_at_the_download (%s)", async (design) => {
    const b = await billing();
    const invoice = await threeLineInvoice(b);
    await b.t.patch("/api/settings", { invoice_design: design });
    expect(await pagesOf(b, invoice)).toEqual(recorded(`invoice-${design}`));
  });

  it("test_a_paid_an_overdue_and_a_void_invoice (invoice-paid)", async () => {
    const b = await billing();
    const invoice = await b.issued();
    await b.pay(invoice, invoice.total_cents as number);
    expect(await pagesOf(b, invoice)).toEqual(recorded("invoice-paid"));
  });

  it("test_a_paid_an_overdue_and_a_void_invoice (invoice-overdue)", async () => {
    const b = await billing();
    const invoice = await b.issued([], { on: addDays(TODAY, -45) });
    expect(await pagesOf(b, invoice)).toEqual(recorded("invoice-overdue"));
  });

  it("test_a_paid_an_overdue_and_a_void_invoice (invoice-void)", async () => {
    const b = await billing();
    const invoice = ok(await b.t.post(`/api/invoices/${(await b.issued()).id}/void`));
    expect(await pagesOf(b, invoice)).toEqual(recorded("invoice-void"));
  });

  it("test_an_invoice_with_only_a_company_name_and_a_typed_bill_to", async () => {
    const b = await billing();
    ok(await b.t.patch("/api/settings", SPARSE_SETTINGS));
    const draft = await b.draft();
    ok(
      await b.t.post(`/api/invoices/${draft.id}/issue`, {
        bill_to: "Walk-in customer",
        lines: [b.line("Pro license")],
      }),
    );
    expect(await pagesOf(b, draft)).toEqual(recorded("invoice-sparse"));
  });

  it("test_an_invoice_with_text_that_wraps_and_the_widest_figures", async () => {
    const b = await billing();
    ok(await b.t.patch("/api/settings", { tax_rate: "100" }));
    const invoice = await b.issued([
      { product_id: b.t.make.product(LONG_NAME), unit_price_cents: 0, description: LONG_DESCRIPTION },
      { product_id: b.t.make.product("Enterprise platform"), quantity: 1_000_000, unit_price_cents: 100_000_000 },
    ]);
    expect(await pagesOf(b, invoice)).toEqual(recorded("invoice-long-text"));
  });

  it("test_an_invoice_of_100_lines", async () => {
    const b = await billing();
    const invoice = await b.issued(hundredLines(b));
    expect(await pagesOf(b, invoice)).toEqual(recorded("invoice-100-lines"));
  });
});

describe("the file itself", () => {
  it("test_an_invoice_pdf_is_letter_sized_named_and_titled_by_its_number_and_the_same_file_each_time", async () => {
    const b = await billing();
    const invoice = await threeLineInvoice(b);
    const reply = await download(b, invoice);
    expect(reply.headers).toMatchObject({
      "content-type": "application/pdf",
      "content-disposition": 'attachment; filename="INV-0001.pdf"',
    });
    expect(Buffer.compare(Buffer.from(bytesOf(await download(b, invoice))), Buffer.from(bytesOf(reply)))).toBe(0);
    const pdf = await getDocumentProxy(new Uint8Array(bytesOf(reply)));
    expect((await pdf.getPage(1)).view).toEqual([0, 0, 612, 792]);
    expect(pdf.numPages).toBe(1);
    expect((await pdf.getMetadata()).info).toMatchObject({ Title: "INV-0001", Creator: "Accountable" });
    const text = Buffer.from(bytesOf(reply)).toString("latin1");
    for (const font of FONTS) expect(text).toContain(font);
    expect(await imagesPerPage(reply.body)).toEqual([0]);
  });

  it("test_an_invoice_pdf_draws_the_logo_once_on_its_first_page", async () => {
    const b = await billing();
    ok(await b.t.patch("/api/settings", { logo: aLogo() }));
    const invoice = await b.issued(hundredLines(b));
    const counts = await imagesPerPage((await download(b, invoice)).body);
    expect(counts[0]).toBe(1);
    expect(counts.slice(1).every((count) => count === 0)).toBe(true);
    expect(counts.length).toBeGreaterThan(1);
  });
});

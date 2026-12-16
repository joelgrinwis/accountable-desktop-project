import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractText, getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";

import type { DocumentValues } from "../../frontend/src/company/layout.js";
import { documentPdf, pdfReply } from "./pdf.js";

// What the Python backend's PDFs said, recorded before it changed. The text must be the same, apart from line and page breaks.
const RECORDS = path.resolve(fileURLToPath(import.meta.url), "../../../backend/tests/characterization");

function recorded(name: string): string[] {
  const text = readFileSync(path.join(RECORDS, `${name}.txt`), "utf8");
  return text
    .split(/^--- page \d+ ---\n/m)
    .slice(1)
    .map((page) => squash(page));
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

async function readBack(bytes: Uint8Array): Promise<string[]> {
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(bytes)));
  return text.map(squash);
}

const COMPANY = {
  name: "Plainsong Systems",
  address: "48 Orchard Row\nBrooklyn, NY 11201",
  email: "accounts@plainsong.example",
  phone: "(718) 555-0142",
};
const SPARSE_COMPANY = { name: "Plainsong Systems", address: null, email: null, phone: null };
const TAX = { tax_label: "Sales tax", tax_rate: "8.875" };

type Line = DocumentValues["lines"][number];
const line = (name: string, quantity: number, price: number, description: string | null = null): Line => ({
  name,
  description,
  quantity,
  unit_price_cents: price,
});

/** The sums a document shows: the tax once, on the subtotal, to the nearest cent with halves up. */
function figures(lines: Line[], ratePercent: number) {
  const subtotal = lines.reduce((sum, each) => sum + each.quantity * each.unit_price_cents, 0);
  const tax = Math.floor((subtotal * Math.round(ratePercent * 1000) + 50_000) / 100_000);
  return { lines, subtotal_cents: subtotal, tax_cents: tax, total_cents: subtotal + tax };
}

const LOOK = { design: "classic", accent: "#0E6B6B", logo: null } as const;

function quote(overrides: Partial<DocumentValues> & { lines: Line[] }): DocumentValues {
  return {
    kind: "quote",
    ...LOOK,
    company: COMPANY,
    number: "QT-0001",
    date: "2026-10-31",
    end_date: "2026-11-30",
    recipient: "Harbor & Pine\nSam Carter\nsam@harbor.example",
    paid_cents: 0,
    ...TAX,
    mark: null,
    ...figures(overrides.lines, Number(overrides.tax_rate ?? TAX.tax_rate)),
    ...overrides,
  };
}

function invoice(overrides: Partial<DocumentValues> & { lines: Line[] }): DocumentValues {
  return {
    ...quote(overrides),
    kind: "invoice",
    number: "INV-0001",
    recipient: "Harbor & Pine\nAttn: Sam Carter\nsam@harbor.example",
    ...overrides,
  };
}

const THREE_LINES = [
  line("Annual support plan", 12, 48000, "One named user, with every module."),
  line("Training day", 2, 125000, "Up to 12 people\nat the customer's site"),
  line("Pro license", 3, 4950),
];
const INVOICE_LINES = [
  line("Pro license", 2, 4950, "One named user"),
  line("Annual support plan", 1, 360000, "Phone and email\nNext business day"),
  line("Training day", 1, 125700, "Up to 12 people"),
];
const ONE_LINE = [line("Pro license", 1, 4950, "One named user")];
const LONG_NAME =
  "Implementation services for the warehouse rollout, including data migration, two rounds of user acceptance testing and go-live support";
const LONG_DESCRIPTION =
  "Covers the discovery workshops, the configuration of every site and the training of each shift lead, with a named consultant on call through the first month after go-live.\nTravel is billed separately.";
const LONG_LINES = [line(LONG_NAME, 1, 0, LONG_DESCRIPTION), line("Enterprise platform", 1_000_000, 100_000_000)];
const HUNDRED = Array.from({ length: 100 }, (_, index) =>
  line(`Product ${String(index + 1).padStart(3, "0")}`, index + 1, 4950 + index + 1, `Seat ${index + 1}`),
);

describe("a quote's PDF has the text the Python backend's had", () => {
  it("sent, and as the draft it was", async () => {
    const sent = await readBack(await documentPdf(quote({ lines: THREE_LINES }), null));
    expect(sent).toEqual(recorded("quote-sent"));
    const draft = await readBack(await documentPdf(quote({ lines: THREE_LINES, mark: "draft" }), null));
    expect(draft).toEqual(sent.map((page) => page.replace("Quote", "Quote DRAFT")));
  });

  it("with only a company name and nobody to prepare it for", async () => {
    const values = quote({
      lines: [line("Pro license", 1, 4950, null)],
      company: SPARSE_COMPANY,
      recipient: null,
      tax_label: "",
      tax_rate: "0",
      mark: "draft",
    });
    expect(await readBack(await documentPdf(values, null))).toEqual(recorded("quote-sparse"));
  });

  it("with text that wraps and the widest figures", async () => {
    const values = quote({ lines: LONG_LINES, tax_rate: "100", mark: "draft" });
    expect(await readBack(await documentPdf(values, null))).toEqual(recorded("quote-long-text"));
  });

  it("of 100 lines", async () => {
    const values = quote({ lines: HUNDRED, mark: "draft" });
    expect(await readBack(await documentPdf(values, null))).toEqual(recorded("quote-100-lines"));
  });
});

describe("an invoice's PDF has the text the Python backend's had", () => {
  it.each(["classic", "banner", "ledger"] as const)("in the %s design", async (design) => {
    const values = invoice({ lines: INVOICE_LINES, design, paid_cents: 100000 });
    expect(await readBack(await documentPdf(values, null))).toEqual(recorded(`invoice-${design}`));
  });

  it.each([
    ["invoice-paid", { mark: "paid", paid: true }],
    ["invoice-overdue", { mark: "overdue", paid: false, date: "2026-09-16", end_date: "2026-10-16" }],
    ["invoice-void", { mark: "void", paid: false }],
  ] as const)("%s", async (name, how) => {
    const values = invoice({ lines: ONE_LINE, ...how, paid_cents: 0 });
    if ("paid" in how && how.paid) values.paid_cents = values.total_cents;
    expect(await readBack(await documentPdf(values, null))).toEqual(recorded(name));
  });

  it("with only a company name and a typed Bill to", async () => {
    const values = invoice({
      lines: ONE_LINE,
      company: SPARSE_COMPANY,
      recipient: "Walk-in customer",
      tax_label: "",
      tax_rate: "0",
    });
    expect(await readBack(await documentPdf(values, null))).toEqual(recorded("invoice-sparse"));
  });

  it("with text that wraps and the widest figures", async () => {
    const values = invoice({ lines: LONG_LINES, tax_rate: "100" });
    expect(await readBack(await documentPdf(values, null))).toEqual(recorded("invoice-long-text"));
  });

  it("of 100 lines", async () => {
    expect(await readBack(await documentPdf(invoice({ lines: HUNDRED }), null))).toEqual(recorded("invoice-100-lines"));
  });
});

describe("the file itself", () => {
  it("is letter sized, titled by its number, and the same file each time", async () => {
    const values = invoice({ lines: INVOICE_LINES });
    const first = await documentPdf(values, null);
    expect(Buffer.compare(first, await documentPdf(values, null))).toBe(0);
    const pdf = await getDocumentProxy(new Uint8Array(first));
    const page = await pdf.getPage(1);
    expect(page.view).toEqual([0, 0, 612, 792]);
    const { info } = await pdf.getMetadata();
    expect(info).toMatchObject({ Title: "INV-0001", Creator: "Accountable" });
    const text = first.toString("latin1");
    expect(text).toContain("InstrumentSans-Regular");
    expect(text).not.toContain("Helvetica");
  });

  it("draws the logo once, on the first page", async () => {
    const logo = readFileSync(path.resolve(fileURLToPath(import.meta.url), "../../../assets/accountable.jpg"));
    const values = invoice({ lines: HUNDRED, logo: { width: 600, height: 200 } });
    const bytes = await documentPdf(values, { image: logo });
    const text = bytes.toString("latin1");
    expect(text.match(/\/Subtype \/Image/g)).toHaveLength(1);
  });

  it("is a download named after its number", async () => {
    const reply = await pdfReply(quote({ lines: THREE_LINES }), null);
    expect(reply.headers).toEqual({
      "content-type": "application/pdf",
      "content-disposition": 'attachment; filename="QT-0001.pdf"',
    });
  });
});

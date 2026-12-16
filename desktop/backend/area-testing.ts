import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { expect } from "vitest";
import { createApp, type App } from "./app.js";
import { insert, stored, type Values } from "./common.js";
import { openDatabase, type Database } from "./database.js";
import type { Clock } from "./http.js";
import { nameKey } from "./products/routes.js";
import { USER } from "./app.js";

export const TODAY = "2026-10-31";
export const NOW = new Date("2026-10-31T15:00:00Z");
export const NOW_TEXT = "2026-10-31T15:00:00Z";

export type Body = Record<string, unknown>;
export type Reply = { status: number; body: Body; headers?: Record<string, string> };

/** A list reply's records. */
export const list = (reply: Reply): Body[] => reply.body as unknown as Body[];
/** The message beside each bad field of a 422. */
export const fieldsOf = (reply: Reply): unknown => {
  expect(reply.status, JSON.stringify(reply.body)).toBe(422);
  return reply.body.fields;
};

export type TestApp = {
  app: App;
  database: Database;
  clock: Clock & { at: Date; day: string };
  get: (url: string) => Promise<Reply>;
  post: (url: string, body?: unknown) => Promise<Reply>;
  patch: (url: string, body?: unknown) => Promise<Reply>;
  delete: (url: string) => Promise<Reply>;
  make: Make;
};

/** The user and nothing else, as a new database starts: the area tests put in what they need. */
export function emptyApp(): TestApp {
  const database = openDatabase(":memory:");
  const at = stored(NOW);
  database
    .prepare("INSERT INTO users (id, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run(USER.id, USER.name, USER.email, at, at);
  const clock = {
    at: NOW,
    day: TODAY,
    today() {
      return this.day;
    },
    now() {
      return this.at;
    },
  };
  const app = createApp(database, clock);
  const send = (method: string, url: string, body?: unknown) => app.request(method, url, body) as Promise<Reply>;
  return {
    app,
    database,
    clock,
    get: (url) => send("GET", url),
    post: (url, body) => send("POST", url, body ?? {}),
    patch: (url, body) => send("PATCH", url, body ?? {}),
    delete: (url) => send("DELETE", url),
    make: new Make(database),
  };
}

const added = { created_by: USER.id, updated_by: USER.id, created_at: stored(NOW), updated_at: stored(NOW) };

/** Puts records straight in the database, so a test can focus on one thing. */
export class Make {
  constructor(private readonly database: Database) {}

  organization(name = "Harbor & Pine", values: Values = {}): number {
    return insert(this.database, "organizations", { name, ...added, ...values });
  }

  contact(name = "Sam Carter", values: Values = {}): number {
    return insert(this.database, "contacts", { name, status: "lead", ...added, ...values });
  }

  deal(name = "Annual support", values: Values = {}): number {
    return insert(this.database, "deals", {
      name,
      stage: "new",
      value: 10000,
      probability: 5,
      close_date: "2026-12-01",
      position: 0,
      ...added,
      ...values,
    });
  }

  product(name = "Pro license", values: Values = {}): number {
    return insert(this.database, "products", {
      name,
      name_key: nameKey(name),
      unit_price_cents: 4950,
      active: 1,
      ...added,
      ...values,
    });
  }

  invoice(dealId: number, values: Values = {}): number {
    return insert(this.database, "invoices", { deal_id: dealId, status: "draft", ...added, ...values });
  }

  payment(invoiceId: number, amountCents: number, paidOn = TODAY, values: Values = {}): number {
    return insert(this.database, "payments", {
      invoice_id: invoiceId,
      amount_cents: amountCents,
      paid_on: paidOn,
      method: "card",
      created_at: stored(NOW),
      ...values,
    });
  }
}

export const PLAINSONG = {
  company_name: "Plainsong Systems",
  address: "48 Orchard Row, Suite 210\nBrooklyn, NY 11201",
  email: "accounts@plainsong.example",
  phone: "(718) 555-0142",
  tax_label: "Sales tax",
  tax_rate: "8.875",
};

export const row = (t: TestApp, sql: string, ...params: (string | number)[]): Body =>
  t.database.prepare(sql).get(...params) as unknown as Body;
export const count = (t: TestApp, table: string): number =>
  (t.database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

export type Billing = {
  t: TestApp;
  organization: number;
  contact: number;
  deal: number;
  products: Record<string, number>;
  draft: (deal?: number) => Promise<Body>;
  line: (product: "Pro license" | "Annual support plan" | "Training day", values?: Body) => Body;
  issued: (lines?: Body[], options?: { on?: string; deal?: number }) => Promise<Body>;
  pay: (invoice: Body, cents: number, on?: string, values?: Body) => Promise<Body>;
};

/** A won deal for Harbor & Pine, with Sam Carter as its main contact, three products and the company's name saved. */
export async function billing(): Promise<Billing> {
  const t = emptyApp();
  const organization = t.make.organization("Harbor & Pine");
  const contact = t.make.contact("Sam Carter", { email: "sam@harbor.example", organization_id: organization });
  const deal = t.make.deal("Annual support", {
    stage: "won",
    close_date: TODAY,
    organization_id: organization,
    main_contact_id: contact,
  });
  const products = {
    "Pro license": t.make.product("Pro license", { unit_price_cents: 4950, description: "One named user" }),
    "Annual support plan": t.make.product("Annual support plan", { unit_price_cents: 360000 }),
    "Training day": t.make.product("Training day", { unit_price_cents: 125000, description: "Up to 12 people" }),
  };
  const saved = await t.patch("/api/settings", {
    company_name: "Plainsong Systems",
    address: "48 Orchard Row\nBrooklyn, NY 11201",
    email: "accounts@plainsong.example",
    phone: "(718) 555-0142",
    tax_label: "Sales tax",
    tax_rate: "8.875",
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const line = (product: keyof typeof products, values: Body = {}): Body => ({
    product_id: products[product],
    ...values,
  });
  const draft = async (other?: number) => {
    const reply = await t.post("/api/invoices", { deal_id: other ?? deal });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    return reply.body;
  };
  const on = async <T>(day: string, work: () => Promise<T>): Promise<T> => {
    t.clock.day = day;
    try {
      return await work();
    } finally {
      t.clock.day = TODAY;
    }
  };
  return {
    t,
    organization,
    contact,
    deal,
    products,
    draft,
    line,
    async issued(lines = [], options = {}) {
      const invoice = await draft(options.deal);
      const reply = await on(options.on ?? TODAY, () =>
        t.post(`/api/invoices/${invoice.id}/issue`, { lines: lines.length ? lines : [line("Pro license")] }),
      );
      expect(reply.status, JSON.stringify(reply.body)).toBe(200);
      return reply.body;
    },
    async pay(invoice, cents, day = TODAY, values = {}) {
      const body = { paid_on: day, amount_cents: cents, method: "bank_transfer", ...values };
      const reply = await on(day, () => t.post(`/api/invoices/${invoice.id}/payments`, body));
      expect(reply.status, JSON.stringify(reply.body)).toBe(201);
      return reply.body;
    },
  };
}

/** A PDF's text, page by page, read back through its fonts. */
export async function pagesText(pdf: unknown): Promise<string[]> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(pdf as Uint8Array)));
  return text;
}

/** A solid #0E6B6B logo, 600 by 200, as a PNG in base64, which is how the settings take one. */
export function aLogo(): string {
  const width = 600;
  const height = 200;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * (width * 3 + 1) + 1;
    for (let x = 0; x < width; x++) rows.set([0x0e, 0x6b, 0x6b], start + x * 3);
  }
  const chunk = (kind: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(kind), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return png.toString("base64");
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** The pages as backend/tests/characterization/<name>.txt records them, each under its own --- page N --- heading. */
export function recorded(name: string): string[] {
  const file = new URL(`../../backend/tests/characterization/${name}.txt`, import.meta.url);
  return readFileSync(file, "utf8")
    .split(/^--- page \d+ ---\n/m)
    .slice(1)
    .map(squash);
}

/** Each page's text with its line and page breaks folded into spaces. */
export async function readBack(pdf: unknown): Promise<string[]> {
  return (await pagesText(pdf)).map(squash);
}

/** How many images each page draws. */
export async function imagesPerPage(pdf: unknown): Promise<number[]> {
  const { getDocumentProxy, getResolvedPDFJS } = await import("unpdf");
  const { OPS } = await getResolvedPDFJS();
  const document = await getDocumentProxy(new Uint8Array(pdf as Uint8Array));
  const counts: number[] = [];
  for (let number = 1; number <= document.numPages; number++) {
    const { fnArray } = await (await document.getPage(number)).getOperatorList();
    counts.push(
      fnArray.filter((op: number) => op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject).length,
    );
  }
  return counts;
}

/** Each embedded font's name, without the tag a subset's name starts with. */
export function fontNames(pdf: unknown): Set<string> {
  const text = Buffer.from(pdf as Uint8Array).toString("latin1");
  return new Set([...text.matchAll(/\/BaseFont\s*\/(?:[A-Z]{6}\+)?([\w-]+)/g)].map((found) => found[1]!));
}

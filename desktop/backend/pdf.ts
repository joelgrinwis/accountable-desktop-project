/**
 * A quote's or an invoice's PDF: laid out by the shared layout (the same one the pages' previews
 * draw from) and drawn with PDFKit (V24 to V28, Q30 to Q32).
 *
 * Drawing decides nothing: every place comes from the layout. Text is drawn as plain text, so
 * anything typed shows exactly as typed. The fonts are carried in the file, cut down to the
 * characters it uses, so it looks the same on any computer.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";

import fontsJson from "../../shared/document-fonts.json" with { type: "json" };
import {
  DESIGNS,
  layOut,
  widthOf,
  type DocumentValues,
  type FontKey,
  type Item,
  type Page,
  type TextItem,
} from "../../frontend/src/company/layout.js";
import type { Reply } from "./http.js";

const FOLDER = path.join(path.dirname(fileURLToPath(import.meta.url)), "fonts");
const FONT_FILES = Object.fromEntries(
  Object.entries(fontsJson.fonts).map(([key, font]) => [key, path.join(FOLDER, font.file)]),
) as Record<FontKey, string>;
const SHOWN = new Set([...fontsJson.characters, "\n"]);
// Fixed, so the same document gives the same file, with no date in it.
const MADE_ON = new Date(0);

/** A saved logo: its image's bytes, a PNG or a JPEG. */
export type Logo = { image: Uint8Array };

/** The text with each character the fonts can't draw left out, so the PDF leaves it blank rather than print a box (Q31). */
function printable<T>(value: T): T {
  if (typeof value === "string") return [...value].filter((character) => SHOWN.has(character)).join("") as T;
  if (Array.isArray(value)) return value.map(printable) as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, printable(item)])) as T;
  }
  return value;
}

function drawText(pdf: PDFKit.PDFDocument, item: TextItem): void {
  pdf.save();
  pdf.fillColor(item.color);
  if (item.opacity !== undefined) pdf.fillOpacity(item.opacity);
  pdf.font(FONT_FILES[item.font]).fontSize(item.size);
  let x = item.x;
  const y = item.y;
  // The layout's own widths place a right or centered text, as they broke its lines.
  const width = widthOf(item.text, item.font, item.size);
  const shift = item.anchor === "end" ? width : item.anchor === "middle" ? width / 2 : 0;
  if (item.angle) {
    pdf.translate(item.x, y).rotate(-item.angle);
    x = 0;
  }
  pdf.text(item.text, x - shift, item.angle ? 0 : y, { lineBreak: false, baseline: "alphabetic", ...NO_FEATURES });
  pdf.restore();
}

// Kerning and ligatures would move letters off the widths the layout measured with.
const NO_FEATURES = { features: { kern: false, liga: false, clig: false, calt: false } as unknown as [] };

function drawItem(pdf: PDFKit.PDFDocument, item: Item, logo: Uint8Array | null): void {
  if (item.kind === "text") return drawText(pdf, item);
  if (item.kind === "block") {
    pdf.save().fillColor(item.color);
    if (item.radius) pdf.roundedRect(item.x, item.y, item.width, item.height, item.radius).fill();
    else pdf.rect(item.x, item.y, item.width, item.height).fill();
    pdf.restore();
    return;
  }
  if (logo) pdf.image(Buffer.from(logo), item.x, item.y, { width: item.width, height: item.height });
}

/** The PDF's bytes for pages already laid out. */
export function draw(pages: Page[], options: { title: string; logo: Uint8Array | null }): Promise<Buffer> {
  const { width, height } = DESIGNS.page;
  const pdf = new PDFDocument({
    size: [width, height],
    margin: 0,
    autoFirstPage: false,
    // Started in the document's own font, so the file names no font it doesn't carry, such as Helvetica.
    font: FONT_FILES.sans,
    info: { Title: options.title, Creator: "Accountable", Producer: "Accountable", CreationDate: MADE_ON },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
  });
  try {
    for (const items of pages) {
      pdf.addPage();
      for (const item of items) drawItem(pdf, item, options.logo);
    }
  } finally {
    pdf.end();
  }
  return done;
}

/** The document laid out and drawn now. */
export function documentPdf(values: DocumentValues, logo: Logo | null): Promise<Buffer> {
  const document = printable(values);
  return draw(layOut(document), { title: document.number ?? "", logo: logo?.image ?? null });
}

/** The document as a download named after its number, such as QT-0004.pdf. A number is a prefix's letters, digits and hyphens and its figures, so the name needs no escaping. */
export async function pdfReply(values: DocumentValues, logo: Logo | null): Promise<Reply> {
  const bytes = await documentPdf(values, logo);
  return {
    status: 200,
    body: new Uint8Array(bytes),
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${values.number ?? "document"}.pdf"`,
    },
  };
}

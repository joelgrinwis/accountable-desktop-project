import type { Database } from "../database.js";
import { HttpError, ok, type Context, type Reply, type Router } from "../http.js";
import {
  added,
  addDays,
  alterations,
  authorship,
  changed,
  conflict,
  insert,
  invalid,
  moment,
  notFound,
  one,
  pathId,
  queryId,
  rows,
  scalar,
  sent,
  stored,
  update,
  withNames,
  writing,
  type Row,
  type Values,
} from "../common.js";
import * as v from "../forms.js";
import { companyIn, currentLogo, currentSettings, detailsNow, take, type Settings } from "../company/documents.js";
import { look, type Design, type DocumentValues } from "../../../frontend/src/company/layout.js";
import { pdfReply } from "../pdf.js";
import {
  documentFigures,
  linesOf,
  QUOTE_LINES,
  sameLines,
  savedLine,
  writeLines,
  type LineReply,
  type LineToSave,
} from "../company/lines.js";
import { rateText } from "../company/settings.js";
import * as tax from "../company/tax.js";
import { changeStage, isOpen } from "../crm/rules.js";

export const MAX_LINES = 100;
const LINES_MESSAGE = `Keep the quote to ${MAX_LINES} lines or fewer`;
const PRICE_MESSAGE = "Enter a price in dollars and cents, such as 49.50";
const BEFORE_THE_QUOTE_DATE = "Choose a date on or after the quote's date";
const VALID_UNTIL_PASSED = "Choose a valid-until date from today on.";
const ARCHIVED_PRODUCT = "This product is archived. Choose another.";
const CHOOSE_A_PRODUCT = "Choose a product";
const NOT_ON_THE_QUOTE = "This line isn't on the quote";

export const FIELD_MESSAGES: Record<string, string> = {
  deal_id: "Choose an open deal",
  valid_until: "Choose a valid-until date",
  lines: LINES_MESSAGE,
  product_id: CHOOSE_A_PRODUCT,
  quantity: tax.QUANTITY_MESSAGE,
  unit_price_cents: PRICE_MESSAGE,
  description: "Use plain text here",
};

const DEAL_CLOSED_FOR_NEW = "This deal is closed, so it can't take a new quote.";
const DEAL_CLOSED_FOR_SENDING = "This deal is closed, so its quotes can't be sent.";
const DEAL_CLOSED_FOR_ACCEPTING = "This deal is closed, so its quotes can't be accepted.";
const NO_ORGANIZATION = "Give the deal an organization before sending its quote.";
const NO_LINES = "Add a line before sending the quote.";
const NO_COMPANY_NAME = "Add the company's name in Company settings first.";

const cantChange = (number: string, status: string): string =>
  `${number} has been ${status}, so it can't be changed. Copy it to make a new draft.`;
const notSentYet = (number: string): string => `${number} is a draft. Mark it as sent before accepting it.`;
const alreadyAccepted = (number: string): string => `This deal already has an accepted quote, ${number}.`;

const LINE: v.Spec = {
  id: { check: v.nullable(v.id) },
  product_id: { check: v.nullable(v.id) },
  description: { check: v.optionalText },
  quantity: { check: tax.quantity, required: true },
  unit_price_cents: { check: v.cents, required: true },
};
const lines = v.list("lines", LINE, FIELD_MESSAGES, { max: MAX_LINES, message: LINES_MESSAGE });

const CREATE: v.Spec = {
  deal_id: { check: v.id, required: true },
  valid_until: { check: v.nullable(v.isoDate) },
  lines: { check: lines },
};
const UPDATE: v.Spec = { valid_until: { check: v.isoDate }, lines: { check: lines } };

type LineIn = {
  id?: number | null;
  product_id?: number | null;
  description?: string | null;
  quantity: number;
  unit_price_cents: number;
};
type QuoteRow = Row & Values;

const VALID_FOR_DAYS = 30;

function find(database: Database, id: number): QuoteRow {
  const names = withNames("quotes");
  const quote = one<QuoteRow>(
    database,
    `SELECT quotes.*, ${names.columns},
            deals.name AS deal_name, deals.stage AS deal_stage, deals.organization_id AS deal_organization_id,
            organizations.name AS organization_now, contacts.name AS contact_now, contacts.email AS contact_email_now
     FROM quotes ${names.joins}
     JOIN deals ON quotes.deal_id = deals.id
     LEFT JOIN organizations ON deals.organization_id = organizations.id
     LEFT JOIN contacts ON deals.main_contact_id = contacts.id
     WHERE quotes.id = ?`,
    id,
  );
  if (!quote) throw notFound("Quote");
  return quote;
}

type WhoNow = { organization_now: string | null; contact_now: string | null; contact_email_now: string | null };

function whoNow(row: WhoNow): Values {
  return {
    prepared_for_organization: row.organization_now,
    prepared_for_contact: row.contact_now,
    prepared_for_email: row.contact_email_now,
  };
}

function dealWho(database: Database, dealId: number): WhoNow {
  return one<WhoNow & { id: number }>(
    database,
    `SELECT deals.id, organizations.name AS organization_now, contacts.name AS contact_now, contacts.email AS contact_email_now
     FROM deals LEFT JOIN organizations ON deals.organization_id = organizations.id
     LEFT JOIN contacts ON deals.main_contact_id = contacts.id WHERE deals.id = ?`,
    dealId,
  )!;
}

/** The company's details, the tax and Prepared for as the settings and the deal have them now. */
export function fixedDetails(database: Database, dealId: number): Values {
  return { ...detailsNow(currentSettings(database)), ...whoNow(dealWho(database, dealId)) };
}

function detailsOf(database: Database, quote: QuoteRow): Values {
  return quote.status !== "draft"
    ? quote
    : { ...detailsNow(currentSettings(database)), ...whoNow(quote as unknown as WhoNow) };
}

function shown(details: Values) {
  return {
    company: companyIn(details),
    prepared_for: {
      organization: details.prepared_for_organization,
      contact: details.prepared_for_contact,
      email: details.prepared_for_email,
    },
    tax_label: details.tax_label,
    tax_rate: rateText(details.tax_rate as number),
  };
}

export type QuoteDocument = ReturnType<typeof quoteDocument>;

export function quoteDocument(database: Database, quote: QuoteRow) {
  const details = detailsOf(database, quote);
  const figures = documentFigures(linesOf(database, QUOTE_LINES, quote.id), details.tax_rate as number);
  return {
    number: quote.number,
    quote_date: quote.quote_date,
    valid_until: quote.valid_until,
    ...shown(details),
    lines: figures.lines,
    subtotal_cents: figures.totals.subtotal_cents,
    tax_cents: figures.totals.tax_cents,
    total_cents: figures.totals.total_cents,
  };
}

function detail(database: Database, quote: QuoteRow) {
  return {
    ...quoteDocument(database, quote),
    ...authorship(quote),
    id: quote.id,
    status: quote.status,
    deal: { id: quote.deal_id, name: quote.deal_name, stage: quote.deal_stage },
    sent_on: quote.sent_on,
    decided_on: quote.decided_on,
  };
}

/** A quote with everything its PDF and its page show, for the PDF's route. */
export function quoteForPdf(database: Database, id: number) {
  const quote = find(database, id);
  return { quote, document: quoteDocument(database, quote), draft: quote.status === "draft" };
}

function recipient(prepared: QuoteDocument["prepared_for"]): string | null {
  const parts = [prepared.organization, prepared.contact, prepared.email].filter((part) => part);
  return parts.length ? parts.join("\n") : null;
}

/** The quote as the layout takes it, in the look Company settings have. */
export function layoutValues(document: QuoteDocument, look: Values, draft: boolean): Values {
  return {
    kind: "quote",
    ...look,
    company: document.company,
    number: document.number,
    date: document.quote_date,
    end_date: document.valid_until,
    recipient: recipient(document.prepared_for),
    lines: document.lines,
    subtotal_cents: document.subtotal_cents,
    tax_cents: document.tax_cents,
    total_cents: document.total_cents,
    paid_cents: 0,
    tax_label: document.tax_label,
    tax_rate: document.tax_rate,
    mark: draft ? "draft" : null,
  };
}

/** How quotes and invoices look now, and the logo they carry, from Company settings. */
function lookNow(database: Database) {
  const settings = currentSettings(database);
  const logo = currentLogo(database);
  const shown = look({ invoice_design: settings.invoice_design as Design, accent_color: settings.accent_color, logo });
  return { shown, logo };
}

function pdfRoute(context: Context): Promise<Reply> {
  const { document, draft } = quoteForPdf(context.database, pathId(context.params.quote_id, "quote_id"));
  // A draft carries the company as it is now, which may still have no name.
  if (!document.company.name) throw conflict(NO_COMPANY_NAME);
  const { shown, logo } = lookNow(context.database);
  return pdfReply(layoutValues(document, shown as unknown as Values, draft) as unknown as DocumentValues, logo);
}

const refuseUnlessDraft = (quote: QuoteRow): void => {
  if (quote.status !== "draft") throw conflict(cantChange(quote.number as string, quote.status as string));
};
const refuseIfClosed = (stage: string, message: string): void => {
  if (!isOpen(stage)) throw conflict(message);
};
const checkValidUntil = (validUntil: string, quoteDate: string): void => {
  if (validUntil < quoteDate) throw invalid({ valid_until: BEFORE_THE_QUOTE_DATE });
};

function linesToSave(database: Database, quoteId: number | null, sentLines: LineIn[]): LineToSave[] {
  const current = new Map(quoteId === null ? [] : linesOf(database, QUOTE_LINES, quoteId).map((row) => [row.id, row]));
  const wanted = [
    ...new Set(sentLines.filter((line) => line.id == null && line.product_id != null).map((line) => line.product_id!)),
  ];
  const found = new Map(
    wanted.length
      ? rows(database, `SELECT * FROM products WHERE id IN (${wanted.map(() => "?").join(",")})`, ...wanted).map(
          (row) => [row.id, row],
        )
      : [],
  );
  const problems: Record<string, string> = {};
  const result: LineToSave[] = [];
  for (const [place, line] of sentLines.entries()) {
    let productId: number;
    let name: string;
    if (line.id != null) {
      const kept = current.get(line.id);
      if (!kept) {
        problems[`lines.${place}.id`] = NOT_ON_THE_QUOTE;
        continue;
      }
      current.delete(line.id);
      productId = kept.product_id as number;
      name = kept.name as string;
    } else {
      const product = line.product_id != null ? found.get(line.product_id) : undefined;
      if (!product || !product.active) {
        problems[`lines.${place}.product_id`] = product ? ARCHIVED_PRODUCT : CHOOSE_A_PRODUCT;
        continue;
      }
      productId = product.id;
      name = product.name as string;
    }
    result.push({
      id: line.id ?? null,
      product_id: productId,
      name,
      description: line.description ?? null,
      quantity: line.quantity,
      unit_price_cents: line.unit_price_cents,
    });
  }
  if (Object.keys(problems).length > 0) throw invalid(problems);
  return result;
}

function subtotalOf(lines: LineToSave[]): number {
  const subtotal = tax.subtotal(lines);
  if (subtotal > tax.MAX_SUBTOTAL_CENTS) throw invalid({ lines: tax.SUBTOTAL_MESSAGE });
  return subtotal;
}

function addDraft(
  database: Database,
  dealId: number,
  validUntil: string,
  lines: LineToSave[],
  today: string,
  now: Date,
): number {
  const subtotal = subtotalOf(lines);
  const id = insert(database, "quotes", {
    number: take(database, "quote").number,
    deal_id: dealId,
    status: "draft",
    quote_date: today,
    valid_until: validUntil,
    subtotal_cents: subtotal,
    ...added(now),
  });
  writeLines(database, QUOTE_LINES, id, lines, stored(now));
  return id;
}

function list(context: Context): Reply {
  const dealId = queryId(context.query, "deal_id");
  const organizationId = queryId(context.query, "organization_id");
  const where: string[] = [];
  const params: number[] = [];
  if (dealId !== null) {
    where.push("quotes.deal_id = ?");
    params.push(dealId);
  }
  if (organizationId !== null) {
    where.push("deals.organization_id = ?");
    params.push(organizationId);
  }
  const quotes = rows<Row & Values>(
    context.database,
    `SELECT quotes.*, deals.name AS deal_name, deals.stage AS deal_stage, deals.organization_id,
            organizations.name AS organization_name
     FROM quotes JOIN deals ON quotes.deal_id = deals.id
     LEFT JOIN organizations ON deals.organization_id = organizations.id
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY quotes.id DESC`,
    ...params,
  );
  const rateNow = currentSettings(context.database).tax_rate;
  return ok(
    quotes.map((row) => {
      const sums = tax.onSubtotal(
        row.subtotal_cents as number,
        row.status === "draft" ? rateNow : (row.tax_rate as number),
      );
      return {
        id: row.id,
        number: row.number,
        status: row.status,
        deal_id: row.deal_id,
        deal_name: row.deal_name,
        deal_stage: row.deal_stage,
        organization_id: row.organization_id,
        organization_name: row.organization_name,
        quote_date: row.quote_date,
        valid_until: row.valid_until,
        subtotal_cents: row.subtotal_cents,
        tax_cents: sums.tax_cents,
        total_cents: sums.total_cents,
      };
    }),
  );
}

function newQuote(context: Context): Reply {
  const dealId = pathId(context.params.deal_id, "deal_id");
  const deal = one<Row & Values & WhoNow>(
    context.database,
    `SELECT deals.id, deals.name, deals.stage, organizations.name AS organization_now, contacts.name AS contact_now,
            contacts.email AS contact_email_now
     FROM deals LEFT JOIN organizations ON deals.organization_id = organizations.id
     LEFT JOIN contacts ON deals.main_contact_id = contacts.id WHERE deals.id = ?`,
    dealId,
  );
  if (!deal) throw notFound("Deal");
  const details = { ...detailsNow(currentSettings(context.database)), ...whoNow(deal) };
  const view = shown(details);
  return ok({
    deal: { id: deal.id, name: deal.name, stage: deal.stage },
    company: view.company,
    prepared_for: view.prepared_for,
    tax_label: view.tax_label,
    tax_rate: view.tax_rate,
  });
}

function add(context: Context): Reply {
  const values = v.read(context.body, CREATE, FIELD_MESSAGES);
  const { today, now } = moment(context.clock);
  const validUntil = (values.valid_until as string | null | undefined) ?? addDays(today, VALID_FOR_DAYS);
  checkValidUntil(validUntil, today);
  return writing(context.database, () => {
    const stage = scalar<string>(context.database, "SELECT stage FROM deals WHERE id = ?", values.deal_id as number);
    if (stage === null) throw invalid({ deal_id: FIELD_MESSAGES.deal_id! });
    refuseIfClosed(stage, DEAL_CLOSED_FOR_NEW);
    const lines = linesToSave(context.database, null, (values.lines as LineIn[] | undefined) ?? []);
    const id = addDraft(context.database, values.deal_id as number, validUntil, lines, today, now);
    return { status: 201, body: detail(context.database, find(context.database, id)) };
  });
}

function save(context: Context): Reply {
  const id = pathId(context.params.quote_id, "quote_id");
  const values = v.read(context.body, UPDATE, FIELD_MESSAGES);
  const { now } = moment(context.clock);
  return writing(context.database, () => {
    const quote = find(context.database, id);
    refuseUnlessDraft(quote);
    const fields: Values = {};
    if ("valid_until" in values) {
      checkValidUntil(values.valid_until as string, quote.quote_date as string);
      fields.valid_until = values.valid_until;
    }
    let linesChanged = false;
    if ("lines" in values) {
      const lines = linesToSave(context.database, id, values.lines as LineIn[]);
      fields.subtotal_cents = subtotalOf(lines);
      linesChanged = !sameLines(linesOf(context.database, QUOTE_LINES, id), lines);
      if (linesChanged) writeLines(context.database, QUOTE_LINES, id, lines, stored(now));
    }
    const altered = alterations(fields, quote);
    if (Object.keys(altered).length > 0 || linesChanged) {
      update(context.database, "quotes", "id = ?", { ...altered, ...changed(now) }, id);
    }
    return ok(detail(context.database, find(context.database, id)));
  });
}

function send(context: Context): Reply {
  const id = pathId(context.params.quote_id, "quote_id");
  const { today, now } = moment(context.clock);
  return writing(context.database, () => {
    const quote = find(context.database, id);
    refuseUnlessDraft(quote);
    refuseIfClosed(quote.deal_stage as string, DEAL_CLOSED_FOR_SENDING);
    if (quote.deal_organization_id === null) throw conflict(NO_ORGANIZATION);
    if (linesOf(context.database, QUOTE_LINES, id).length === 0) throw conflict(NO_LINES);
    if ((quote.valid_until as string) < today) throw invalid({ valid_until: VALID_UNTIL_PASSED });
    const details = fixedDetails(context.database, quote.deal_id as number);
    if (details.company_name === null) throw conflict(NO_COMPANY_NAME);
    update(context.database, "quotes", "id = ?", { status: "sent", sent_on: today, ...details, ...changed(now) }, id);
    return ok(detail(context.database, find(context.database, id)));
  });
}

function decline(context: Context): Reply {
  const id = pathId(context.params.quote_id, "quote_id");
  const { today, now } = moment(context.clock);
  return writing(context.database, () => {
    const quote = find(context.database, id);
    if (quote.status !== "draft" && quote.status !== "sent")
      throw conflict(cantChange(quote.number as string, quote.status as string));
    const fixed = quote.status === "draft" ? fixedDetails(context.database, quote.deal_id as number) : {};
    update(
      context.database,
      "quotes",
      "id = ?",
      { status: "declined", decided_on: today, ...fixed, ...changed(now) },
      id,
    );
    return ok(detail(context.database, find(context.database, id)));
  });
}

function accept(context: Context): Reply {
  const id = pathId(context.params.quote_id, "quote_id");
  const { today, now } = moment(context.clock);
  return writing(context.database, () => {
    const database = context.database;
    const quote = find(database, id);
    if (quote.status === "draft") throw conflict(notSentYet(quote.number as string));
    if (quote.status !== "sent") throw conflict(cantChange(quote.number as string, quote.status as string));
    refuseIfClosed(quote.deal_stage as string, DEAL_CLOSED_FOR_ACCEPTING);
    const accepted = scalar<string>(
      database,
      "SELECT number FROM quotes WHERE deal_id = ? AND status = 'accepted'",
      quote.deal_id as number,
    );
    if (accepted !== null) throw conflict(alreadyAccepted(accepted));
    const declined = rows<{ number: string }>(
      database,
      "SELECT number FROM quotes WHERE deal_id = ? AND status = 'sent' AND id != ? ORDER BY id",
      quote.deal_id as number,
      id,
    ).map((row) => row.number);
    const decided = { decided_on: today, ...changed(now) };
    update(
      database,
      "quotes",
      "deal_id = ? AND status = 'sent' AND id != ?",
      { status: "declined", ...decided },
      quote.deal_id as number,
      id,
    );
    update(database, "quotes", "id = ?", { status: "accepted", ...decided }, id);
    const value = Math.floor(((quote.subtotal_cents as number) + 50) / 100);
    const won = changeStage(database, quote.deal_id as number, "won", { today, now: stored(now), value });
    return ok({
      quote: detail(database, find(database, id)),
      deal: { id: quote.deal_id, name: quote.deal_name, value },
      changes: { close_date: won.closeDate, new_customer: won.newCustomer, declined },
    });
  });
}

function copy(context: Context): Reply {
  const id = pathId(context.params.quote_id, "quote_id");
  const { today, now } = moment(context.clock);
  return writing(context.database, () => {
    const original = find(context.database, id);
    refuseIfClosed(original.deal_stage as string, DEAL_CLOSED_FOR_NEW);
    const lines = linesOf(context.database, QUOTE_LINES, id).map((row) => ({ ...savedLine(row), id: null }));
    const copyId = addDraft(
      context.database,
      original.deal_id as number,
      addDays(today, VALID_FOR_DAYS),
      lines,
      today,
      now,
    );
    return { status: 201, body: detail(context.database, find(context.database, copyId)) };
  });
}

export function quoteRoutes(router: Router): void {
  router.get("/api/quotes", list);
  router.get("/api/quotes/new/{deal_id}", newQuote);
  router.add("POST", "/api/quotes", add);
  router.get("/api/quotes/{quote_id}", (context) =>
    ok(detail(context.database, find(context.database, pathId(context.params.quote_id, "quote_id")))),
  );
  router.add("PATCH", "/api/quotes/{quote_id}", save);
  router.get("/api/quotes/{quote_id}/pdf", pdfRoute);
  router.add("POST", "/api/quotes/{quote_id}/send", send);
  router.add("POST", "/api/quotes/{quote_id}/decline", decline);
  router.add("POST", "/api/quotes/{quote_id}/accept", accept);
  router.add("POST", "/api/quotes/{quote_id}/copy", copy);
}

export type { LineReply, Settings };
export { HttpError, sent };

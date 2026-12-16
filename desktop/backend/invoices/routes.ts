import type { Database } from "../database.js";
import { ok, type Context, type Reply, type Router } from "../http.js";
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
  MAX_CENTS,
  notFound,
  one,
  pathId,
  person,
  queryId,
  rows,
  run,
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
import { registerCash, registerLabels } from "../registry.js";
import { INVOICES_CASH } from "./cash.js";
import { labels as invoiceLabels } from "./labels.js";
import * as books from "../books/post.js";
import * as characters from "../company/characters.js";
import { companyIn, currentLogo, currentSettings, detailsNow, take, type Settings } from "../company/documents.js";
import { look, type Design, type DocumentValues } from "../../../frontend/src/company/layout.js";
import { pdfReply } from "../pdf.js";
import {
  documentFigures,
  INVOICE_LINES,
  linesOf,
  sameLines,
  savedLine,
  writeLines,
  type LineToSave,
} from "../company/lines.js";
import { rateText } from "../company/settings.js";
import * as tax from "../company/tax.js";
import { lastMonths, monthKey } from "../months.js";
import * as figures from "./figures.js";
import { DRAFT, ISSUED, VOID } from "./figures.js";

export const MAX_LINES = 100;
const MAX_BILL_TO_LINES = 6;
const MAX_BILL_TO_CHARACTERS = 500;
const MAX_DESCRIPTION = 1000;
const MAX_REFERENCE = 100;

const BILL_TO_BLANK = "Enter who the invoice is for";
const BILL_TO_TOO_LONG = "Keep the Bill to to 6 lines and 500 characters";
const DESCRIPTION_TOO_LONG = "Keep the description to 1,000 characters or fewer";
const PRICE_MESSAGE = "Enter a price in dollars and cents, such as 49.50";
const NO_LINES = "Add a line before issuing";
const TOO_MANY_LINES = "An invoice can have up to 100 lines";
const PRODUCT_MESSAGE = "Choose an active product";
const DEAL_MESSAGE = "Choose a won deal";
const NOTHING_TO_PAY = "The total must be more than $0.00 to issue.";
const NO_ORGANIZATION = "This deal has no organization. Choose one on the deal before issuing.";
const NO_COMPANY_NAME = "Enter the company's name in Company settings before issuing.";
const DATE_MESSAGE = "Enter the date it was paid";
const DATE_IN_FUTURE = "A payment can't be dated in the future";
const DATE_BEFORE_ISSUE = "A payment can't be dated before the invoice was issued";
const AMOUNT_MESSAGE = "Enter an amount more than $0.00";
const METHOD_MESSAGE = "Choose how it was paid";
const REFERENCE_TOO_LONG = "Keep the reference to 100 characters or fewer";
const ISSUED_MESSAGE = "This invoice has been issued, so it can't be changed.";
const NOT_WON = "Only a won deal can start an invoice.";
const HAS_PAYMENTS = "This invoice has payments, so it can't be voided.";
const DRAFTS_ARENT_VOIDED = "A draft is deleted rather than voided.";
const ALREADY_VOID = "This invoice is already void.";
const NO_PAYMENT_TAKEN = "A draft or a void invoice can't take a payment.";
export const DRAFT_HAS_NO_PDF = "A draft has no PDF. Issue it first.";

const quoteNotAccepted = (number: string): string => `${number} hasn't been accepted, so it can't be invoiced.`;
const quoteHasAnInvoice = (number: string, invoice: string | null): string =>
  `${number} already has ${invoice ? `an invoice, ${invoice}` : "a draft invoice"}.`;
const quoteDealNotWon = (number: string): string =>
  `This deal is no longer won. Move it back to Won to invoice ${number}.`;

export const FIELD_MESSAGES: Record<string, string> = {
  bill_to: BILL_TO_TOO_LONG,
  description: DESCRIPTION_TOO_LONG,
  quantity: tax.QUANTITY_MESSAGE,
  unit_price_cents: PRICE_MESSAGE,
  product_id: PRODUCT_MESSAGE,
  deal_id: DEAL_MESSAGE,
  paid_on: DATE_MESSAGE,
  amount_cents: AMOUNT_MESSAGE,
  method: METHOD_MESSAGE,
  reference: REFERENCE_TOO_LONG,
};

const METHODS = ["bank_transfer", "card", "check", "cash", "other"];

const billToFits = (value: string | null): boolean =>
  value === null ||
  (v.length(value) <= MAX_BILL_TO_CHARACTERS && (value.match(/\n/g)?.length ?? 0) < MAX_BILL_TO_LINES);
const descriptionFits = (value: string | null): boolean => value === null || v.length(value) <= MAX_DESCRIPTION;

function atMost(count: number, message: string): v.Check {
  return (value) => {
    const text = v.optionalText(value) as string | null;
    if (text !== null && v.length(text) > count) throw new v.Refusal(message);
    return text;
  };
}

const billToCheck: v.Check = (value) => {
  const text = v.optionalText(value) as string | null;
  if (!billToFits(text)) throw new v.Refusal(BILL_TO_TOO_LONG);
  return text;
};

const DRAFT_LINE: v.Spec = {
  id: { check: v.nullable(v.id) },
  product_id: { check: v.nullable(v.id) },
  description: { check: atMost(MAX_DESCRIPTION, DESCRIPTION_TOO_LONG) },
  quantity: { check: tax.quantity },
  unit_price_cents: { check: v.cents },
};
const DRAFT_SPEC: v.Spec = {
  bill_to: { check: billToCheck },
  lines: {
    check: v.list("lines", DRAFT_LINE, FIELD_MESSAGES, { max: MAX_LINES, message: TOO_MANY_LINES, before: true }),
  },
};
const NEW_INVOICE: v.Spec = { deal_id: { check: v.id, required: true } };

const amount = v.strictInt(1, tax.MAX_TOTAL_CENTS);
const PAYMENT: v.Spec = {
  paid_on: { check: v.isoDate },
  amount_cents: { check: amount },
  method: {
    check: (value) => {
      if (typeof value !== "string" || !METHODS.includes(value)) throw new Error("not a method");
      return value;
    },
  },
  reference: { check: atMost(MAX_REFERENCE, REFERENCE_TOO_LONG) },
};

const refuse = conflict;

type InvoiceRow = Row & Values;

const SELECT_LINKS = `
  invoices.*, deals.name AS deal_name, deals.stage AS deal_stage, deals.organization_id AS deal_organization_id,
  deal_organization.name AS deal_organization_name, issued_to.name AS organization_name`;
const JOIN_LINKS = `
  JOIN deals ON invoices.deal_id = deals.id
  LEFT JOIN organizations deal_organization ON deals.organization_id = deal_organization.id
  LEFT JOIN organizations issued_to ON invoices.organization_id = issued_to.id`;

export function getRow(database: Database, id: number): InvoiceRow {
  const names = withNames("invoices");
  const row = one<InvoiceRow>(
    database,
    `SELECT ${SELECT_LINKS}, ${names.columns},
            issuer.name AS issued_by_name, issuer.email AS issued_by_email,
            voider.name AS voided_by_name, voider.email AS voided_by_email
     FROM invoices ${JOIN_LINKS} ${names.joins}
     LEFT JOIN users issuer ON invoices.issued_by = issuer.id
     LEFT JOIN users voider ON invoices.voided_by = voider.id
     WHERE invoices.id = ?`,
    id,
  );
  if (!row) throw notFound("Invoice");
  return row;
}

function organization(row: InvoiceRow) {
  const [id, name] =
    row.status === DRAFT
      ? [row.deal_organization_id, row.deal_organization_name]
      : [row.organization_id, row.organization_name];
  return id === null ? null : { id, name };
}

function rowFields(row: InvoiceRow, totalCents: number, paidCents: number, today: string) {
  const statusTotal = row.status === DRAFT ? null : totalCents;
  return {
    id: row.id,
    number: row.number,
    issue_order: row.issue_order,
    shows_as: figures.showsAs(row.status as string, statusTotal, paidCents, row.due_date as string | null, today),
    deal: { id: row.deal_id, name: row.deal_name },
    organization: organization(row),
    bill_to: row.bill_to,
    issue_date: row.issue_date,
    due_date: row.due_date,
    total_cents: totalCents,
    owed_cents: figures.owed(row.status as string, statusTotal, paidCents),
    quote_id: row.quote_id,
  };
}

function paymentsOf(database: Database, invoiceId: number) {
  return rows<Row & Values>(
    database,
    `SELECT payments.*, recorder.name AS recorder_name, recorder.email AS recorder_email
     FROM payments LEFT JOIN users recorder ON payments.created_by = recorder.id
     WHERE payments.invoice_id = ? ORDER BY payments.paid_on, payments.id`,
    invoiceId,
  ).map((row) => ({
    id: row.id,
    paid_on: row.paid_on,
    amount_cents: row.amount_cents as number,
    method: row.method,
    reference: row.reference,
    created_at: sent(row.created_at),
    created_by: person(row.created_by, row.recorder_name, row.recorder_email),
  }));
}

function writtenOn(database: Database, row: InvoiceRow): { details: Values; settings: Settings } {
  const settings = currentSettings(database);
  return { details: row.status === DRAFT ? detailsNow(settings) : row, settings };
}

export function detail(database: Database, invoiceId: number, today: string) {
  const row = getRow(database, invoiceId);
  const lines = linesOf(database, INVOICE_LINES, invoiceId);
  const paid = paymentsOf(database, invoiceId);
  const { details } = writtenOn(database, row);
  const rate = details.tax_rate as number;
  const figuresOf = documentFigures(lines, rate);
  let totals = figuresOf.totals;
  if (row.status !== DRAFT) {
    totals = {
      subtotal_cents: row.subtotal_cents as number,
      tax_cents: row.tax_cents as number,
      total_cents: row.total_cents as number,
    };
  }
  const paidCents = paid.reduce((sum, payment) => sum + payment.amount_cents, 0);
  const fields = rowFields(row, totals.total_cents, paidCents, today);
  const quote =
    row.quote_id === null
      ? null
      : one<Row & Values>(database, "SELECT * FROM quotes WHERE id = ?", row.quote_id as number)!;
  return {
    ...fields,
    ...authorship(row),
    status: row.status,
    days_late: figures.daysLate(fields.shows_as, row.due_date as string | null, today),
    deal_stage: row.deal_stage,
    quote: quote && {
      id: quote.id,
      number: quote.number,
      tax_label: quote.tax_label,
      tax_rate: rateText(quote.tax_rate as number),
    },
    company: companyIn(details),
    tax_label: details.tax_label,
    tax_rate: rateText(rate),
    lines: figuresOf.lines,
    subtotal_cents: totals.subtotal_cents,
    tax_cents: totals.tax_cents,
    paid_cents: paidCents,
    payments: paid,
    issued_by: person(row.issued_by, row.issued_by_name, row.issued_by_email),
    voided_by: person(row.voided_by, row.voided_by_name, row.voided_by_email),
    voided_at: sent(row.voided_at),
  };
}

export type InvoiceDetail = ReturnType<typeof detail>;

/** How quotes and invoices look now, and the logo they carry, from Company settings. */
function lookNow(database: Database) {
  const settings = currentSettings(database);
  const logo = currentLogo(database);
  const shown = look({ invoice_design: settings.invoice_design as Design, accent_color: settings.accent_color, logo });
  return { shown, logo };
}

function pdfRoute(context: Context): Promise<Reply> {
  const invoice = detail(context.database, pathId(context.params.invoice_id, "invoice_id"), context.clock.today());
  if (invoice.status === DRAFT) throw conflict(DRAFT_HAS_NO_PDF);
  const { shown, logo } = lookNow(context.database);
  return pdfReply(layoutValues(invoice, shown as unknown as Values) as unknown as DocumentValues, logo);
}

const MARKS: Record<string, string> = { draft: "draft", paid: "paid", overdue: "overdue", void: "void" };

/** The invoice as the layout takes it, in the look Company settings have. */
export function layoutValues(invoice: InvoiceDetail, look: Values): Values {
  return {
    kind: "invoice",
    ...look,
    company: invoice.company,
    number: invoice.number,
    date: invoice.issue_date,
    end_date: invoice.due_date,
    recipient: invoice.bill_to,
    lines: invoice.lines,
    subtotal_cents: invoice.subtotal_cents,
    tax_cents: invoice.tax_cents,
    total_cents: invoice.total_cents,
    paid_cents: invoice.paid_cents,
    tax_label: invoice.tax_label,
    tax_rate: invoice.tax_rate,
    mark: MARKS[invoice.shows_as] ?? null,
  };
}

function list(context: Context): Reply {
  const dealId = queryId(context.query, "deal_id");
  const organizationId = queryId(context.query, "organization_id");
  const quoteId = queryId(context.query, "quote_id");
  const where: string[] = [];
  const params: number[] = [];
  if (dealId !== null) {
    where.push("invoices.deal_id = ?");
    params.push(dealId);
  }
  if (quoteId !== null) {
    where.push("invoices.quote_id = ?");
    params.push(quoteId);
  }
  if (organizationId !== null) {
    where.push("(invoices.organization_id = ? OR (invoices.status = 'draft' AND deals.organization_id = ?))");
    params.push(organizationId, organizationId);
  }
  const invoices = rows<InvoiceRow>(
    context.database,
    `SELECT ${SELECT_LINKS}, COALESCE(paid.paid, 0) AS paid, COALESCE(subtotals.subtotal, 0) AS subtotal
     FROM invoices ${JOIN_LINKS}
     LEFT JOIN (SELECT invoice_id, SUM(amount_cents) AS paid FROM payments GROUP BY invoice_id) paid ON paid.invoice_id = invoices.id
     LEFT JOIN (SELECT invoice_id, SUM(quantity * unit_price_cents) AS subtotal FROM invoice_lines GROUP BY invoice_id) subtotals
       ON subtotals.invoice_id = invoices.id
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY invoices.id DESC`,
    ...params,
  );
  const rate = currentSettings(context.database).tax_rate;
  return ok(
    invoices.map((row) => {
      const total =
        row.status === DRAFT ? tax.onSubtotal(row.subtotal as number, rate).total_cents : (row.total_cents as number);
      return rowFields(row, total, row.paid as number, context.clock.today());
    }),
  );
}

function start(context: Context): Reply {
  const values = v.read(context.body, NEW_INVOICE, FIELD_MESSAGES);
  const { today, now } = moment(context.clock);
  return writing(context.database, () => {
    const deal = one<Row & Values>(
      context.database,
      `SELECT deals.*, organizations.name AS organization_name, contacts.name AS contact_name, contacts.email AS contact_email
       FROM deals LEFT JOIN organizations ON deals.organization_id = organizations.id
       LEFT JOIN contacts ON deals.main_contact_id = contacts.id WHERE deals.id = ?`,
      values.deal_id as number,
    );
    if (!deal) throw invalid({ deal_id: DEAL_MESSAGE });
    if (deal.stage !== "won") throw refuse(NOT_WON);
    const id = insert(context.database, "invoices", {
      deal_id: deal.id,
      status: DRAFT,
      bill_to: figures.billTo(
        deal.organization_name as string | null,
        deal.contact_name as string | null,
        deal.contact_email as string | null,
      ),
      ...added(now),
    });
    return { status: 201, body: detail(context.database, id, today) };
  });
}

function existingInvoice(database: Database, quoteId: number): { id: number; number: string | null } | undefined {
  return one<Row & { number: string | null }>(database, "SELECT id, number FROM invoices WHERE quote_id = ?", quoteId);
}

function startFromQuote(context: Context): Reply {
  const quoteId = pathId(context.params.quote_id, "quote_id");
  const { today, now } = moment(context.clock);
  return writing(context.database, () => {
    const database = context.database;
    const quote = one<Row & Values>(
      database,
      "SELECT quotes.*, deals.stage AS deal_stage FROM quotes JOIN deals ON quotes.deal_id = deals.id WHERE quotes.id = ?",
      quoteId,
    );
    if (!quote) throw notFound("Quote");
    if (quote.status !== "accepted") throw refuse(quoteNotAccepted(quote.number as string));
    const existing = existingInvoice(database, quoteId);
    if (existing) throw refuse(quoteHasAnInvoice(quote.number as string, existing.number));
    if (quote.deal_stage !== "won") throw refuse(quoteDealNotWon(quote.number as string));
    const id = insert(database, "invoices", {
      deal_id: quote.deal_id,
      quote_id: quote.id,
      status: DRAFT,
      bill_to: figures.billTo(
        quote.prepared_for_organization as string | null,
        quote.prepared_for_contact as string | null,
        quote.prepared_for_email as string | null,
      ),
      ...added(now),
    });
    const copied = linesOf(database, { table: "quote_lines", document: "quote_id" }, quoteId).map((row) => ({
      ...savedLine(row),
      id: null,
    }));
    writeLines(database, INVOICE_LINES, id, copied, stored(now));
    return { status: 201, body: detail(database, id, today) };
  });
}

function draftOf(database: Database, id: number): InvoiceRow {
  const row = getRow(database, id);
  if (row.status !== DRAFT) throw refuse(ISSUED_MESSAGE);
  return row;
}

type DraftLineIn = {
  id?: number | null;
  product_id?: number | null;
  description?: string | null;
  quantity?: number;
  unit_price_cents?: number;
};

function resolvedLines(database: Database, invoiceId: number, sentLines: DraftLineIn[]): LineToSave[] {
  const saved = new Map(linesOf(database, INVOICE_LINES, invoiceId).map((row) => [row.id, row]));
  const wanted = [
    ...new Set(
      sentLines
        .filter((line) => !(line.id != null && saved.has(line.id)) && line.product_id != null)
        .map((line) => line.product_id!),
    ),
  ];
  const onThePriceList = new Map(
    wanted.length
      ? rows<Row & Values>(
          database,
          `SELECT * FROM products WHERE active = 1 AND id IN (${wanted.map(() => "?").join(",")})`,
          ...wanted,
        ).map((row) => [row.id, row])
      : [],
  );
  const resolved: LineToSave[] = [];
  const problems: Record<string, string> = {};
  const kept = new Set<number>();
  for (const [place, line] of sentLines.entries()) {
    let start: LineToSave;
    if (line.id != null && saved.has(line.id) && !kept.has(line.id)) {
      kept.add(line.id);
      start = savedLine(saved.get(line.id)!);
    } else if (line.product_id != null && onThePriceList.has(line.product_id)) {
      const product = onThePriceList.get(line.product_id)!;
      start = {
        id: null,
        product_id: product.id,
        name: product.name as string,
        description: product.description as string | null,
        quantity: 1,
        unit_price_cents: product.unit_price_cents as number,
      };
    } else {
      problems[`lines.${place}.product_id`] = PRODUCT_MESSAGE;
      continue;
    }
    // Only what was sent: a description, quantity or price left out keeps the line's own.
    if ("description" in line) start.description = line.description ?? null;
    if (line.quantity !== undefined) start.quantity = line.quantity;
    if (line.unit_price_cents !== undefined) start.unit_price_cents = line.unit_price_cents;
    resolved.push(start);
  }
  if (Object.keys(problems).length > 0) throw invalid(problems);
  return resolved;
}

function textProblem(value: string | null, fits: (value: string | null) => boolean, tooLong: string): string | null {
  if (!fits(value)) return tooLong;
  const found = characters.unprintable(value);
  return found.length ? characters.fieldMessage(found) : null;
}

function checkText(billTo: string | null, lines: LineToSave[]): void {
  const problems: Record<string, string> = {};
  const bill = textProblem(billTo, billToFits, BILL_TO_TOO_LONG);
  if (bill) problems.bill_to = bill;
  for (const [place, line] of lines.entries()) {
    const description = textProblem(line.description, descriptionFits, DESCRIPTION_TOO_LONG);
    if (description) problems[`lines.${place}.description`] = description;
    const found = characters.unprintable(line.name);
    if (found.length) problems[`lines.${place}.name`] = characters.lineNameMessage(found);
  }
  if (Object.keys(problems).length > 0) throw invalid(problems);
}

function saveDraftBody(database: Database, draft: InvoiceRow, body: Values, now: Date): void {
  const sentFields: Values = "bill_to" in body ? { bill_to: body.bill_to } : {};
  const savedLines = linesOf(database, INVOICE_LINES, draft.id);
  const lines =
    "lines" in body ? resolvedLines(database, draft.id, body.lines as DraftLineIn[]) : savedLines.map(savedLine);
  if (tax.subtotal(lines) > tax.MAX_SUBTOTAL_CENTS) throw invalid({ subtotal: tax.SUBTOTAL_MESSAGE });
  checkText(("bill_to" in sentFields ? sentFields.bill_to : draft.bill_to) as string | null, lines);
  const altered = alterations(sentFields, draft);
  const linesAltered = !sameLines(savedLines, lines);
  if (linesAltered) writeLines(database, INVOICE_LINES, draft.id, lines, stored(now));
  if (Object.keys(altered).length > 0 || linesAltered)
    update(database, "invoices", "id = ?", { ...altered, ...changed(now) }, draft.id);
}

function saveDraft(context: Context): Reply {
  const id = pathId(context.params.invoice_id, "invoice_id");
  const body = v.read(context.body, DRAFT_SPEC, FIELD_MESSAGES);
  const { today, now } = moment(context.clock);
  return writing(context.database, () => {
    saveDraftBody(context.database, draftOf(context.database, id), body, now);
    return ok(detail(context.database, id, today));
  });
}

const COPIED_DETAILS: [keyof Settings, string][] = [
  ["company_name", "company name"],
  ["address", "address"],
  ["email", "email"],
  ["phone", "phone"],
  ["tax_label", "tax label"],
];

function companyProblem(settings: Settings): string | null {
  if (!settings.company_name) return NO_COMPANY_NAME;
  for (const [field, words] of COPIED_DETAILS) {
    const found = characters.unprintable(settings[field] as string | null);
    if (found.length) return characters.companyMessage(words, found);
  }
  return null;
}

function refuseWhatCantBeIssued(draft: InvoiceRow, lines: Row[], settings: Settings): void {
  const problems: Record<string, string> = {};
  if (!draft.bill_to) problems.bill_to = BILL_TO_BLANK;
  if (lines.length === 0) problems.lines = NO_LINES;
  const company = companyProblem(settings);
  if (lines.length > 0 && tax.totals(lines as unknown as tax.Amounted[], settings.tax_rate).total_cents === 0)
    problems.form = NOTHING_TO_PAY;
  else if (draft.deal_organization_id === null) problems.form = NO_ORGANIZATION;
  else if (company) problems.form = company;
  if (Object.keys(problems).length > 0) throw invalid(problems);
}

function issue(database: Database, invoiceId: number, today: string, now: Date): void {
  const draft = getRow(database, invoiceId);
  const lines = linesOf(database, INVOICE_LINES, invoiceId);
  const settings = currentSettings(database);
  refuseWhatCantBeIssued(draft, lines, settings);
  const totals = tax.totals(lines as unknown as tax.Amounted[], settings.tax_rate);
  const taken = take(database, "invoice");
  update(
    database,
    "invoices",
    "id = ?",
    {
      status: ISSUED,
      number: taken.number,
      issue_order: taken.count,
      issue_date: today,
      due_date: addDays(today, settings.payment_terms_days),
      organization_id: draft.deal_organization_id,
      ...detailsNow(settings),
      subtotal_cents: totals.subtotal_cents,
      tax_cents: totals.tax_cents,
      total_cents: totals.total_cents,
      issued_by: added(now).created_by,
      ...changed(now),
    },
    invoiceId,
  );
  books.invoiceIssued(database, {
    invoiceId,
    on: today,
    subtotalCents: totals.subtotal_cents,
    taxCents: totals.tax_cents,
    totalCents: totals.total_cents,
    number: taken.number,
    now,
  });
}

function issueRoute(context: Context): Reply {
  const id = pathId(context.params.invoice_id, "invoice_id");
  const body = v.read(context.body, DRAFT_SPEC, FIELD_MESSAGES);
  const { today, now } = moment(context.clock);
  return writing(context.database, () => {
    saveDraftBody(context.database, draftOf(context.database, id), body, now);
    issue(context.database, id, today, now);
    return ok(detail(context.database, id, today));
  });
}

function voidRoute(context: Context): Reply {
  const id = pathId(context.params.invoice_id, "invoice_id");
  const { today, now } = moment(context.clock);
  return writing(context.database, () => {
    const database = context.database;
    const row = getRow(database, id);
    if (row.status === DRAFT) throw refuse(DRAFTS_ARENT_VOIDED);
    if (row.status === VOID) throw refuse(ALREADY_VOID);
    if (scalar(database, "SELECT COUNT(*) FROM payments WHERE invoice_id = ?", id)) throw refuse(HAS_PAYMENTS);
    update(
      database,
      "invoices",
      "id = ?",
      { status: VOID, voided_by: added(now).created_by, voided_at: stored(now), ...changed(now) },
      id,
    );
    books.reverse(database, books.invoiceSource(id), { event: "invoice_voided", now });
    return ok(detail(database, id, today));
  });
}

function deleteDraft(context: Context): Reply {
  const id = pathId(context.params.invoice_id, "invoice_id");
  return writing(context.database, () => {
    draftOf(context.database, id);
    run(context.database, "DELETE FROM invoices WHERE id = ?", id);
    return { status: 204, body: null };
  });
}

const dollars = (cents: number): string =>
  `$${Math.floor(cents / 100).toLocaleString("en-US")}.${String(cents % 100).padStart(2, "0")}`;

function recordPayment(context: Context): Reply {
  const id = pathId(context.params.invoice_id, "invoice_id");
  const body = v.read(context.body, PAYMENT, FIELD_MESSAGES);
  const { today, now } = moment(context.clock);
  return writing(context.database, () => {
    const database = context.database;
    const invoice = getRow(database, id);
    if (invoice.status !== ISSUED) throw refuse(NO_PAYMENT_TAKEN);
    const paid = scalar(database, "SELECT COALESCE(SUM(amount_cents), 0) FROM payments WHERE invoice_id = ?", id) ?? 0;
    const owed = figures.owed(invoice.status as string, invoice.total_cents as number, paid);
    const problems: Record<string, string> = {};
    for (const field of ["paid_on", "amount_cents", "method"])
      if (!(field in body)) problems[field] = FIELD_MESSAGES[field]!;
    const paidOn = body.paid_on as string | undefined;
    const cents = body.amount_cents as number | undefined;
    if (paidOn !== undefined && paidOn > today) problems.paid_on = DATE_IN_FUTURE;
    else if (paidOn !== undefined && paidOn < (invoice.issue_date as string)) problems.paid_on = DATE_BEFORE_ISSUE;
    if (cents !== undefined && cents > owed) problems.amount_cents = `That's more than the ${dollars(owed)} still owed`;
    if (Object.keys(problems).length > 0) throw invalid(problems);
    const paymentId = insert(database, "payments", {
      invoice_id: id,
      paid_on: paidOn,
      amount_cents: cents,
      method: body.method,
      reference: (body.reference as string | null | undefined) ?? null,
      created_by: added(now).created_by,
      created_at: stored(now),
    });
    books.paymentRecorded(database, {
      paymentId,
      invoiceId: id,
      on: paidOn!,
      cents: cents!,
      number: invoice.number as string,
      now,
    });
    return { status: 201, body: detail(database, id, today) };
  });
}

function deletePayment(context: Context): Reply {
  const id = pathId(context.params.invoice_id, "invoice_id");
  const paymentId = pathId(context.params.payment_id, "payment_id");
  const { today, now } = moment(context.clock);
  return writing(context.database, () => {
    const database = context.database;
    getRow(database, id);
    if (scalar(database, "SELECT id FROM payments WHERE id = ? AND invoice_id = ?", paymentId, id) === null) {
      throw notFound("Payment");
    }
    books.reverse(database, books.paymentSource(paymentId, id), { event: "payment_deleted", now });
    run(database, "DELETE FROM payments WHERE id = ? AND invoice_id = ?", paymentId, id);
    return ok(detail(database, id, today));
  });
}

function money(context: Context): Reply {
  const { database } = context;
  const today = context.clock.today();
  const issued = rows<Row & Values>(
    database,
    `SELECT invoices.total_cents, invoices.due_date, COALESCE(paid.paid, 0) AS paid FROM invoices
     LEFT JOIN (SELECT invoice_id, SUM(amount_cents) AS paid FROM payments GROUP BY invoice_id) paid ON paid.invoice_id = invoices.id
     WHERE invoices.status = 'issued'`,
  );
  const groups = new Map(figures.GROUPS.map((group) => [group, { cents: 0n, count: 0 }]));
  for (const row of issued) {
    const owed = figures.owed(ISSUED, row.total_cents as number, row.paid as number);
    if (owed > 0) {
      const group = groups.get(figures.lateGroup(row.due_date as string, today))!;
      group.cents += BigInt(owed);
      group.count += 1;
    }
  }
  const shown = lastMonths(today);
  const byMonth = new Map(
    shown.map((month) => [month.key, { month: month.key, label: month.label, cents: 0n, count: 0 }]),
  );
  const payments = rows<{ paid_on: string; cents: string; count: number }>(
    database,
    `SELECT paid_on, CAST(SUM(amount_cents) AS TEXT) AS cents, COUNT(*) AS count FROM payments WHERE paid_on >= ? AND paid_on <= ? GROUP BY paid_on`,
    `${shown[0]!.key}-01`,
    today,
  );
  for (const payment of payments) {
    const month = byMonth.get(monthKey(payment.paid_on))!;
    month.cents += BigInt(payment.cents);
    month.count += payment.count;
  }
  const total = (items: { cents: bigint; count: number }[]) => ({
    cents: String(items.reduce((sum, item) => sum + item.cents, 0n)),
    count: items.reduce((sum, item) => sum + item.count, 0),
  });
  const all = [...groups.values()];
  return ok({
    owed: total(all),
    overdue: total([...groups.entries()].filter(([group]) => group !== "not_due").map(([, sum]) => sum)),
    groups: [...groups.entries()].map(([key, sum]) => ({ key, cents: String(sum.cents), count: sum.count })),
    payments: [...byMonth.values()].map((month) => ({ ...month, cents: String(month.cents) })),
  });
}

export function invoiceRoutes(router: Router): void {
  registerCash(INVOICES_CASH);
  registerLabels("invoice", invoiceLabels);
  router.get("/api/invoices/money", money);
  router.get("/api/invoices", list);
  router.add("POST", "/api/invoices", start);
  router.add("POST", "/api/invoices/from-quote/{quote_id}", startFromQuote);
  router.get("/api/invoices/{invoice_id}", (context) =>
    ok(detail(context.database, pathId(context.params.invoice_id, "invoice_id"), context.clock.today())),
  );
  router.get("/api/invoices/{invoice_id}/pdf", pdfRoute);
  router.add("PATCH", "/api/invoices/{invoice_id}", saveDraft);
  router.add("POST", "/api/invoices/{invoice_id}/issue", issueRoute);
  router.add("POST", "/api/invoices/{invoice_id}/void", voidRoute);
  router.add("DELETE", "/api/invoices/{invoice_id}", deleteDraft);
  router.add("POST", "/api/invoices/{invoice_id}/payments", recordPayment);
  router.add("DELETE", "/api/invoices/{invoice_id}/payments/{payment_id}", deletePayment);
}

export { MAX_CENTS };

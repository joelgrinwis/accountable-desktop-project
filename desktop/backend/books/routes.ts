/**
 * The books' reads: a balance on a date, totals by month and the entries behind a figure. Each is a fixed
 * few queries however many entries there are. Nothing here writes.
 */
import type { Database } from "../database.js";
import { replyTime } from "../days.js";
import { HttpError, ok, type Context, type Query, type Reply, type Router } from "../http.js";
import { between, countBetween, lastMonths, monthKey, type Month } from "../chartMonths.js";
import { allLabels } from "../registry.js";
import { all, allBig, get, marks } from "../sql.js";
import { CHECK_THIS_FIELD, MAX_ID, Problems, isStorable, validDay, wholeNumber } from "../validation.js";
import * as accounts from "./accounts.js";
import { BILL, BILL_PAYMENT, KINDS } from "./post.js";
import * as pnl from "./profitAndLoss.js";

const DATE_MESSAGE = "Enter a date, such as 2026-12-31";
const MONTH_MESSAGE = "Choose a month, such as 2026-12";
const RANGE_MESSAGE = "The first month can't be after the last";
const TOO_MANY_MONTHS = "Choose up to 60 months";
const ACCOUNT_MESSAGE = "Choose one of the books' accounts";
const LIMIT_MESSAGE = "Choose a number from 1 to 500";
const KIND_MESSAGE = "Choose a kind of record: invoice, payment, bill, bill_payment or opening_balance";
const SOURCE_MESSAGE = "Enter a record's number";
const TOGETHER_MESSAGE = "Give the kind and the record's number together";
const SEARCH_MESSAGE = "Search for 1 to 100 characters";
const PERIOD_MESSAGE = "Choose a month, quarter or year";
const FIGURE_MESSAGE = "Choose a figure from the statement";
const FUTURE_MESSAGE = "The date can't be in the future";

const MAX_MONTHS = 60;
const FIRST_MONTH = "1000-01";
const DEFAULT_LIMIT = 100;
const MONTH_PATTERN = /^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/;

type Totals = Map<string, [bigint, bigint]>;
const text = (value: string | bigint | null) => String(value);

// Reading the query: a bad value is reported beside its name, and every bad one is reported together.

/** A parameter's last value, as FastAPI reads a single one. */
function last(query: Query, name: string): string | undefined {
  return query.getAll(name).at(-1);
}

function readDay(query: Query, name: string, problems: Problems, required = false): string | undefined {
  const value = last(query, name);
  if (value === undefined) {
    if (required) problems.add(name, DATE_MESSAGE);
    return undefined;
  }
  const day = validDay(value);
  if (day === undefined) problems.add(name, DATE_MESSAGE);
  return day;
}

function readMonth(query: Query, name: string, problems: Problems): string | undefined {
  const value = last(query, name);
  if (value === undefined) return undefined;
  if (!MONTH_PATTERN.test(value)) problems.add(name, MONTH_MESSAGE);
  return MONTH_PATTERN.test(value) ? value : undefined;
}

function readLimit(query: Query, problems: Problems): { limit: number; offset: number } {
  const rawLimit = last(query, "limit");
  const limit = rawLimit === undefined ? DEFAULT_LIMIT : wholeNumber(rawLimit, 1, 500);
  if (limit === undefined) problems.add("limit", LIMIT_MESSAGE);
  const rawOffset = last(query, "offset");
  const offset = rawOffset === undefined ? 0 : wholeNumber(rawOffset, 0, MAX_ID);
  if (offset === undefined) problems.add("offset", CHECK_THIS_FIELD);
  return { limit: limit ?? DEFAULT_LIMIT, offset: offset ?? 0 };
}

function fieldError(fields: Record<string, string>): HttpError {
  return new HttpError(422, "Check the form.", fields);
}

// The queries.

/** Each account's debits and credits over the entries dated up to `until`, or before `before`. */
function byAccount(database: Database, bounds: { until?: string; before?: string }): Totals {
  const conditions: string[] = [];
  const values: string[] = [];
  if (bounds.until !== undefined) {
    conditions.push("journal_entries.entry_date <= ?");
    values.push(bounds.until);
  }
  if (bounds.before !== undefined) {
    conditions.push("journal_entries.entry_date < ?");
    values.push(bounds.before);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const rows = allBig(
    database,
    `SELECT journal_lines.account, COALESCE(SUM(debit_cents), 0) AS debits, COALESCE(SUM(credit_cents), 0) AS credits
     FROM journal_lines JOIN journal_entries ON journal_entries.id = journal_lines.entry_id ${where}
     GROUP BY journal_lines.account`,
    ...values,
  );
  return new Map(rows.map((row) => [row.account as string, [row.debits as bigint, row.credits as bigint]]));
}

/** Each day's debits and credits by account, over the days from `start` to `end`. */
function daily(database: Database, start: string, end: string, only: string[] = []): Map<string, Totals> {
  const filter = only.length > 0 ? `AND journal_lines.account IN (${marks(only.length)})` : "";
  const rows = allBig(
    database,
    `SELECT journal_entries.entry_date AS day, journal_lines.account, SUM(debit_cents) AS debits, SUM(credit_cents) AS credits
     FROM journal_lines JOIN journal_entries ON journal_entries.id = journal_lines.entry_id
     WHERE journal_entries.entry_date >= ? AND journal_entries.entry_date <= ? ${filter}
     GROUP BY journal_entries.entry_date, journal_lines.account`,
    start,
    end,
    ...only,
  );
  const days = new Map<string, Totals>();
  for (const row of rows) {
    const day = days.get(row.day as string) ?? new Map();
    day.set(row.account as string, [row.debits as bigint, row.credits as bigint]);
    days.set(row.day as string, day);
  }
  return days;
}

function balances(context: Context): Reply {
  const problems = new Problems();
  const on = readDay(context.query, "on", problems);
  problems.throwIfAny();
  const day = on ?? context.clock.today();
  const totals = byAccount(context.database, { until: day });
  return ok({
    on: day,
    accounts: accounts.CHART.map((account) => ({
      key: account.key,
      name: account.name,
      type: account.type,
      balance_cents: text(accounts.balance(account.key, ...(totals.get(account.key) ?? [0n, 0n]))),
    })),
  });
}

function monthRange(today: string, first: string | undefined, lastKey: string | undefined) {
  const end = lastKey ?? monthKey(today);
  const start =
    first ?? (lastMonths(`${end}-01`)[0]!.key > FIRST_MONTH ? lastMonths(`${end}-01`)[0]!.key : FIRST_MONTH);
  if (start > end) throw fieldError({ from: RANGE_MESSAGE });
  if (countBetween(start, end) > MAX_MONTHS) throw fieldError({ to: TOO_MANY_MONTHS });
  return between(start, end);
}

function totalsByMonth(context: Context): Reply {
  const problems = new Problems();
  const first = readMonth(context.query, "from", problems);
  const lastKey = readMonth(context.query, "to", problems);
  problems.throwIfAny();
  const wanted = monthRange(context.clock.today(), first, lastKey);
  const start = wanted[0]!.firstDay;
  const end = wanted.at(-1)!.lastDay;
  const before = byAccount(context.database, { before: start });
  const days = daily(context.database, start, end);
  const debits = new Map(wanted.map((month) => [month.key, new Map(accounts.KEYS.map((key) => [key, 0n]))]));
  const credits = new Map(wanted.map((month) => [month.key, new Map(accounts.KEYS.map((key) => [key, 0n]))]));
  for (const [day, totals] of days) {
    for (const [key, [debit, credit]] of totals) {
      const month = monthKey(day);
      debits.get(month)!.set(key, debits.get(month)!.get(key)! + debit);
      credits.get(month)!.set(key, credits.get(month)!.get(key)! + credit);
    }
  }
  const running = new Map(accounts.KEYS.map((key) => [key, before.get(key) ?? ([0n, 0n] as [bigint, bigint])]));
  const months = wanted.map((month) => {
    for (const key of accounts.KEYS) {
      const [d, c] = running.get(key)!;
      running.set(key, [d + debits.get(month.key)!.get(key)!, c + credits.get(month.key)!.get(key)!]);
    }
    return {
      month: month.key,
      label: month.label,
      year: month.year,
      accounts: accounts.KEYS.map((key) => ({
        key,
        debit_cents: text(debits.get(month.key)!.get(key)!),
        credit_cents: text(credits.get(month.key)!.get(key)!),
        balance_cents: text(accounts.balance(key, ...running.get(key)!)),
      })),
    };
  });
  return ok({ months });
}

type EntryRow = {
  id: number;
  entry_date: string;
  kind: string;
  source_id: number;
  event: string;
  link: string;
  description: string;
  document: string | null;
  reverses_id: number | null;
  created_by: string | null;
  created_at: string;
  reversed_by_id: number | null;
  created_by_name: string | null;
  created_by_email: string | null;
  matching?: number;
};
type EntryLine = { account: string; debit_cents: number; credit_cents: number };

/** The conditions on entries for the page and its count. Every list of entries behind a figure is decided here. */
function matching(
  wanted: string[],
  first: string | undefined,
  lastDay: string | undefined,
  search?: string,
  record?: { kind: string; sourceId: number },
): { sql: string; values: (string | number)[] } {
  const conditions: string[] = [];
  const values: (string | number)[] = [];
  if (first !== undefined) {
    conditions.push("journal_entries.entry_date >= ?");
    values.push(first);
  }
  if (lastDay !== undefined) {
    conditions.push("journal_entries.entry_date <= ?");
    values.push(lastDay);
  }
  if (wanted.length > 0) {
    conditions.push(
      `EXISTS (SELECT 1 FROM journal_lines WHERE journal_lines.entry_id = journal_entries.id AND journal_lines.account IN (${marks(wanted.length)}))`,
    );
    values.push(...wanted);
  }
  if (search !== undefined) {
    const escaped = search.replaceAll("/", "//").replaceAll("%", "/%").replaceAll("_", "/_");
    conditions.push(
      `(lower(journal_entries.description) LIKE '%' || lower(?) || '%' ESCAPE '/' OR lower(journal_entries.document) LIKE '%' || lower(?) || '%' ESCAPE '/')`,
    );
    values.push(escaped, escaped);
  }
  if (record !== undefined) {
    // A bill's paid entries have the bill as their source too.
    const kinds = record.kind === BILL ? [BILL, BILL_PAYMENT] : [record.kind];
    conditions.push(`journal_entries.kind IN (${marks(kinds.length)})`, "journal_entries.source_id = ?");
    values.push(...kinds, record.sourceId);
  }
  return { sql: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "", values };
}

function pageOf(
  database: Database,
  where: { sql: string; values: (string | number)[] },
  limit: number,
  offset: number,
  options: { counted?: boolean; order?: string } = {},
): EntryRow[] {
  const count = options.counted ? ", COUNT(*) OVER () AS matching" : "";
  return all<EntryRow>(
    database,
    `SELECT journal_entries.*, reversal.id AS reversed_by_id, users.name AS created_by_name,
       users.email AS created_by_email${count}
     FROM journal_entries
     LEFT JOIN journal_entries AS reversal ON reversal.reverses_id = journal_entries.id
     LEFT JOIN users ON users.id = journal_entries.created_by
     ${where.sql} ORDER BY ${options.order ?? "journal_entries.entry_date DESC, journal_entries.id"} LIMIT ? OFFSET ?`,
    ...where.values,
    limit,
    offset,
  );
}

function linesOf(database: Database, ids: number[]): Map<number, EntryLine[]> {
  const found = new Map<number, EntryLine[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return found;
  const rows = all<EntryLine & { entry_id: number }>(
    database,
    `SELECT entry_id, account, debit_cents, credit_cents FROM journal_lines WHERE entry_id IN (${marks(ids.length)}) ORDER BY id`,
    ...ids,
  );
  for (const row of rows) {
    found
      .get(row.entry_id)!
      .push({ account: row.account, debit_cents: row.debit_cents, credit_cents: row.credit_cents });
  }
  return found;
}

/** What each entry's source is called, one read for each kind however many ids. */
function namesOf(database: Database, entries: { kind: string; source_id: number }[]): Map<string, string> {
  const wanted = new Map<string, Set<number>>();
  for (const { kind, source_id } of entries) {
    if (allLabels().has(kind)) wanted.set(kind, (wanted.get(kind) ?? new Set()).add(source_id));
  }
  const names = new Map<string, string>();
  for (const [kind, ids] of wanted) {
    const found = allLabels().get(kind)!(
      database,
      [...ids].sort((a, b) => a - b),
    );
    for (const [id, name] of found) names.set(`${kind}:${id}`, name);
  }
  return names;
}

function entryFields(row: EntryRow, lines: EntryLine[], names: Map<string, string>) {
  const email = row.created_by_email;
  return {
    id: row.id,
    entry_date: row.entry_date,
    kind: row.kind,
    source_id: row.source_id,
    event: row.event,
    link: row.link,
    description: row.description,
    document: row.document,
    reverses_id: row.reverses_id,
    reversed_by_id: row.reversed_by_id,
    created_by:
      row.created_by === null || email === null
        ? null
        : { id: row.created_by, name: (row.created_by_name ?? "").trim() || email },
    created_at: replyTime(row.created_at),
    lines,
    label: names.get(`${row.kind}:${row.source_id}`) ?? null,
  };
}

function readSearch(query: Query, problems: Problems): string | undefined {
  const raw = last(query, "q");
  if (raw === undefined) return undefined;
  const value = raw.trim();
  if ([...value].length < 1 || [...value].length > 100) problems.add("q", SEARCH_MESSAGE);
  else if (!isStorable(value)) problems.add("q", "Use plain text here");
  else return value;
  return undefined;
}

function entries(context: Context): Reply {
  const { database, query } = context;
  const problems = new Problems();
  const first = readDay(query, "from", problems);
  const lastDay = readDay(query, "to", problems);
  const keys = query.getAll("account");
  const search = readSearch(query, problems);
  const kind = last(query, "kind");
  if (kind !== undefined && !KINDS.includes(kind)) problems.add("kind", KIND_MESSAGE);
  const rawSource = last(query, "source_id");
  const sourceId = rawSource === undefined ? undefined : wholeNumber(rawSource, 1, MAX_ID);
  if (rawSource !== undefined && sourceId === undefined) problems.add("source_id", SOURCE_MESSAGE);
  const { limit, offset } = readLimit(query, problems);
  problems.throwIfAny();
  if ((kind === undefined) !== (sourceId === undefined)) {
    throw fieldError({ [kind === undefined ? "kind" : "source_id"]: TOGETHER_MESSAGE });
  }
  if (keys.some((key) => !accounts.BY_KEY.has(key))) throw fieldError({ account: ACCOUNT_MESSAGE });
  const record = kind !== undefined && sourceId !== undefined ? { kind, sourceId } : undefined;
  const where = matching(keys, first, lastDay, search, record);
  // Narrowed to one record's entries they come oldest first, as a panel shows them.
  const order = record
    ? "journal_entries.entry_date, journal_entries.id"
    : "journal_entries.entry_date DESC, journal_entries.id DESC";
  const page = pageOf(database, where, limit, offset, { order });
  const total = get<{ count: number }>(
    database,
    `SELECT COUNT(*) AS count FROM journal_entries ${where.sql}`,
    ...where.values,
  )!;
  const lines = linesOf(
    database,
    page.map((row) => row.id),
  );
  const names = namesOf(database, page);
  return ok({ total: total.count, entries: page.map((row) => entryFields(row, lines.get(row.id)!, names)) });
}

function folded(lines: EntryLine[]): Totals {
  const totals: Totals = new Map();
  for (const line of lines) {
    const [debits, credits] = totals.get(line.account) ?? [0n, 0n];
    totals.set(line.account, [debits + BigInt(line.debit_cents), credits + BigInt(line.credit_cents)]);
  }
  return totals;
}

/** Revenue's and each expense account's debits and credits over the entries dated in the range. */
function rangeTotals(database: Database, first: string, lastDay: string): Totals {
  const rows = allBig(
    database,
    `SELECT journal_lines.account, SUM(debit_cents) AS debits, SUM(credit_cents) AS credits
     FROM journal_lines JOIN journal_entries ON journal_entries.id = journal_lines.entry_id
     WHERE journal_entries.entry_date >= ? AND journal_entries.entry_date <= ?
       AND journal_lines.account IN (${marks(pnl.ACCOUNTS.length)})
     GROUP BY journal_lines.account`,
    first,
    lastDay,
    ...pnl.ACCOUNTS,
  );
  return new Map(rows.map((row) => [row.account as string, [row.debits as bigint, row.credits as bigint]]));
}

function figureEntries(context: Context): Reply {
  const { database, query } = context;
  const problems = new Problems();
  const figure = last(query, "figure");
  if (figure === undefined || !pnl.FIGURES.includes(figure)) problems.add("figure", FIGURE_MESSAGE);
  const first = readDay(query, "from", problems, true);
  const lastDay = readDay(query, "to", problems, true);
  const { limit, offset } = readLimit(query, problems);
  problems.throwIfAny();
  const where = matching(pnl.figureAccounts(figure!), first, lastDay);
  const page = pageOf(database, where, limit, offset, { counted: true });
  const totals = rangeTotals(database, first!, lastDay!);
  const lines = linesOf(
    database,
    page.map((row) => row.id),
  );
  const names = namesOf(database, page);
  return ok({
    figure,
    count: page[0]?.matching ?? 0,
    total: text(pnl.amountOf(figure!, totals)),
    entries: page.map((row) => ({
      ...entryFields(row, lines.get(row.id)!, names),
      amount: text(pnl.amountOf(figure!, folded(lines.get(row.id)!))),
    })),
  });
}

function ledger(context: Context): Reply {
  const { database, params } = context;
  const key = params.key!;
  const account = accounts.BY_KEY.get(key);
  if (account === undefined) throw new HttpError(404, "Account not found");
  const problems = new Problems();
  const { limit, offset } = readLimit(context.query, problems);
  problems.throwIfAny();
  const amount =
    account.type === "asset" || account.type === "expense"
      ? "journal_lines.debit_cents - journal_lines.credit_cents"
      : "journal_lines.credit_cents - journal_lines.debit_cents";
  const page = allBig(
    database,
    `SELECT * FROM (
       SELECT journal_lines.id, journal_lines.entry_id, journal_lines.debit_cents, journal_lines.credit_cents,
         journal_entries.entry_date, journal_entries.kind, journal_entries.event, journal_entries.description,
         journal_entries.document, journal_entries.link, journal_entries.reverses_id, reversal.id AS reversed_by_id,
         SUM(${amount}) OVER (ORDER BY journal_entries.entry_date, journal_entries.id, journal_lines.id) AS running
       FROM journal_lines
       JOIN journal_entries ON journal_entries.id = journal_lines.entry_id
       LEFT JOIN journal_entries AS reversal ON reversal.reverses_id = journal_entries.id
       WHERE journal_lines.account = ?
     ) ORDER BY entry_date DESC, entry_id DESC, id DESC LIMIT ? OFFSET ?`,
    key,
    limit,
    offset,
  );
  const [totals] = allBig(
    database,
    `SELECT COUNT(*) AS count, COALESCE(SUM(debit_cents), 0) AS debits, COALESCE(SUM(credit_cents), 0) AS credits,
       MAX(journal_entries.entry_date) AS latest
     FROM journal_lines JOIN journal_entries ON journal_entries.id = journal_lines.entry_id
     WHERE journal_lines.account = ?`,
    key,
  );
  return ok({
    key,
    name: account.name,
    type: account.type,
    balance_cents: text(accounts.balance(key, totals!.debits as bigint, totals!.credits as bigint)),
    total: Number(totals!.count),
    last_entry_date: totals!.latest,
    lines: page.map((row) => ({
      id: Number(row.id),
      entry_id: Number(row.entry_id),
      entry_date: row.entry_date,
      kind: row.kind,
      event: row.event,
      description: row.description,
      document: row.document,
      link: row.link,
      is_reversal: row.reverses_id !== null,
      is_reversed: row.reversed_by_id !== null,
      debit_cents: Number(row.debit_cents),
      credit_cents: Number(row.credit_cents),
      balance_cents: text(row.running),
    })),
  });
}

/** The day of the books' earliest entry on Revenue or an expense account. */
function earliest(database: Database): string | null {
  const row = get<{ day: string | null }>(
    database,
    `SELECT MIN(journal_entries.entry_date) AS day FROM journal_entries
     JOIN journal_lines ON journal_lines.entry_id = journal_entries.id
     WHERE journal_lines.account IN (${marks(pnl.ACCOUNTS.length)})`,
    ...pnl.ACCOUNTS,
  );
  return row!.day;
}

function amounts(found: pnl.Figures) {
  return {
    revenue_cents: text(found.revenue),
    categories: accounts.EXPENSE_ACCOUNTS.map((key, index) => ({
      category: accounts.categoryOf(key),
      name: accounts.BY_KEY.get(key)!.name,
      cents: text(found.categories[index]!),
    })),
    expenses_cents: text(found.expenses),
    profit_cents: text(found.profit),
    margin_tenths: found.margin,
  };
}

function periodFigures(period: pnl.Period, found: pnl.Figures) {
  return { kind: period.kind, label: pnl.labelOf(period), first: period.first, last: period.last, ...amounts(found) };
}

function foldByMonth(days: Map<string, Totals>, wanted: Month[]): Map<string, Totals> {
  const byMonth = new Map<string, Totals>(wanted.map((month) => [month.key, new Map()]));
  for (const [day, totals] of days) {
    const into = byMonth.get(monthKey(day))!;
    for (const [key, [debits, credits]] of totals) {
      const old = into.get(key) ?? [0n, 0n];
      into.set(key, [old[0] + debits, old[1] + credits]);
    }
  }
  return byMonth;
}

/** The whole Profit and loss page in four reads: the last 12 months, the period and the one before it, and the earliest entry. */
function profitAndLoss(context: Context): Reply {
  const { database, query } = context;
  const today = context.clock.today();
  const problems = new Problems();
  const rawPeriod = last(query, "period");
  const kind = (rawPeriod ?? "month") as pnl.PeriodKind;
  if (!pnl.KINDS.includes(kind)) problems.add("period", PERIOD_MESSAGE);
  const on = readDay(query, "on", problems);
  problems.throwIfAny();
  if (on !== undefined && on > today) throw fieldError({ on: FUTURE_MESSAGE });
  const shown = pnl.periodContaining(kind, on ?? today);
  const earlier = pnl.before(shown);
  const later = pnl.after(shown);
  const wanted = lastMonths(today);
  const days = daily(database, wanted[0]!.firstDay, wanted.at(-1)!.lastDay, pnl.ACCOUNTS);
  const nowTotals = rangeTotals(database, shown.first, shown.last);
  const beforeTotals = earlier ? rangeTotals(database, earlier.first, earlier.last) : new Map();
  const first = earliest(database);
  const byMonth = foldByMonth(days, wanted);
  const now = pnl.figuresOf(nowTotals);
  const previous = pnl.figuresOf(beforeTotals);
  const changes = pnl.changesBetween(previous, now);
  return ok({
    today,
    months: wanted.map((month) => ({
      month: month.key,
      label: month.label,
      year: month.year,
      first: month.firstDay,
      last: month.lastDay,
      ...amounts(pnl.figuresOf(byMonth.get(month.key)!)),
    })),
    period: {
      ...periodFigures(shown, now),
      current: shown.first <= today && today <= shown.last,
      back_on: earlier && first !== null && first < shown.first ? earlier.first : null,
      forward_on: later && later.first <= today ? later.first : null,
      changes,
    },
    previous: earlier ? periodFigures(earlier, previous) : null,
  });
}

export function booksRoutes(router: Router): void {
  router.get("/api/books/balances", balances);
  router.get("/api/books/months", totalsByMonth);
  router.get("/api/books/entries", entries);
  router.get("/api/books/profit-and-loss", profitAndLoss);
  router.get("/api/books/profit-and-loss/entries", figureEntries);
  router.get("/api/books/accounts/{key}/ledger", ledger);
}

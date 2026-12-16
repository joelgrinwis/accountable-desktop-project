import type { Database } from "./database.js";
import { type Context, ok, type Router } from "./http.js";
import { fieldError } from "./support.js";

const SHOWN = 5;
const LONGEST = 100;

type Found = { id: number; name: string; detail: string | null; extra: string | null; kind: string };

/** One kind of record the search finds, as its area describes it. */
export type Kind = {
  /** The reply's key for this kind, such as "deals". Kinds come in the reply in the order given. */
  name: string;
  /** A select of id, name, detail and extra for the records whose names hold the text, given the SQL that says so for a column. */
  found: (holding: (column: string) => string) => string;
  /** One row as the reply shows it. */
  result: (row: Found) => unknown;
};

const holding = (column: string) => `lower(${column}) LIKE '%' || :text || '%' ESCAPE '/'`;

/** The text to look for, escaped so % and _ match only themselves, and lowered as the database lowers. */
function searchText(context: Context): string {
  const value = (context.query.get("q") ?? "").trim();
  if (!context.query.has("q")) throw fieldError({ q: "Check this field" });
  if (value.length < 1 || value.length > LONGEST) throw fieldError({ q: `Search for 1 to ${LONGEST} characters` });
  if (value.includes("\0")) throw fieldError({ q: "Use plain text here" });
  return value;
}

const lowerAscii = (text: string) => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

function escapeLike(text: string): string {
  return lowerAscii(text).replaceAll("/", "//").replaceAll("%", "/%").replaceAll("_", "/_");
}

/** Letters before their accents, so Émile sorts among the Es. */
const alphabetical = (name: string) => name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Names that start with the text first, then the rest, each alphabetically. */
function inOrder(rows: Found[], text: string): Found[] {
  const start = text.toLowerCase();
  const key = (row: Found) => (row.name.toLowerCase().startsWith(start) ? 0 : 1);
  return [...rows].sort(
    (a, b) =>
      key(a) - key(b) || compare(alphabetical(a.name), alphabetical(b.name)) || compare(a.name, b.name) || a.id - b.id,
  );
}

function matching(database: Database, kinds: readonly Kind[], text: string): Found[] {
  const selects = kinds.map((kind) => `SELECT found.*, '${kind.name}' AS kind FROM (${kind.found(holding)}) AS found`);
  return database.prepare(selects.join(" UNION ALL ")).all({ text: escapeLike(text) }) as Found[];
}

/** GET /api/search over these kinds, with a group for each in the reply, in their order. */
export function searchRoutes(router: Router, kinds: readonly Kind[]): void {
  router.get("/api/search", (context) => {
    const text = searchText(context);
    const rows = inOrder(matching(context.database, kinds, text), text);
    return ok(
      Object.fromEntries(
        kinds.map((kind) => {
          const own = rows.filter((row) => row.kind === kind.name);
          return [kind.name, { count: own.length, results: own.slice(0, SHOWN).map(kind.result) }];
        }),
      ),
    );
  });
}

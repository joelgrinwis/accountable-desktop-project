import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

import { createApp, type App } from "./app.js";
import { openDatabase } from "./database.js";
import type { Clock } from "./http.js";
import { fillSample } from "./sample.js";

/**
 * The new backend answers like the Python one did (INTENT.md, criterion 2). The recordings were made
 * from the Python backend with the clock fixed, and don't change.
 */
const RECORDINGS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../backend/reference/recordings");
const FIXED_NOW = new Date("2026-10-31T15:00:00Z");
const CLOCK: Clock = { today: () => "2026-10-31", now: () => FIXED_NOW };

/**
 * The parts of the API no area has brought over yet. An area takes its line out when its routes are
 * in, and the test fails if a route is in while its line is still here, or the other way round.
 */
const PENDING = ["/api/invoices", "/api/products", "/api/quotes", "/api/search", "/api/settings"];

/**
 * Answers that can't be the same until another area's sample data or holds are in: bills bring the suppliers
 * (organizations 25 and up), and quotes, invoices and bills hold deals and organizations. A recording matching
 * one of these may differ for now. The area that brings the data takes its entry out, and the test for the
 * entry fails once nothing differs any more, so none stays by mistake.
 */
const WAITING_FOR_OTHER_AREAS = [
  { pattern: /^\/api\/deals\/\d+\/delete-impact$/, waitingFor: "the holds of quotes and invoices" },
  { pattern: /^\/api\/organizations\/\d+\/delete-impact$/, waitingFor: "the holds of quotes and invoices" },
  {
    pattern:
      /^\/api\/(books\/(balances|months|entries|profit-and-loss(\/entries)?|accounts\/(cash|receivable|revenue|tax_payable|owners_equity)\/ledger)|aged-balances\/customers|cash-flow(\/expected)?)$/,
    waitingFor: "the invoices, payments and opening balance",
  },
];
const waitingFor = (url: string) => WAITING_FOR_OTHER_AREAS.find(({ pattern }) => pattern.test(url));

type Recording = { path: string; query: Record<string, string>; status: number; body: unknown };

// Who added or changed a record is always the one user now, so it is left out of the comparison.
const WHO = new Set(["created_by", "updated_by", "issued_by", "voided_by"]);

function withoutWho(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutWho);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !WHO.has(key))
      .map(([key, inner]) => [key, withoutWho(inner)]),
  );
}

const recordings: Recording[] = readdirSync(RECORDINGS)
  .filter((file) => file.endsWith(".json"))
  .map((file) => JSON.parse(readFileSync(path.join(RECORDINGS, file), "utf8")) as Recording);

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, inner]) => [key, sorted(inner)]),
  );
}

function isPending(url: string): boolean {
  return PENDING.some((prefix) => url === prefix || url.startsWith(`${prefix}/`));
}

function toPattern(url: string): string {
  return url.replace(/\/\d+(?=\/|$)/g, "/{id}");
}

describe("the new backend against the Python backend's recorded answers", () => {
  let app: App;
  beforeAll(() => {
    const database = openDatabase(":memory:");
    fillSample(database, CLOCK);
    app = createApp(database, CLOCK);
  });

  const registered = (url: string) => {
    const wanted = toPattern(url).split("/");
    return app.router.patterns().some(({ method, pattern }) => {
      const parts = pattern.replace(/\{[^}]+\}/g, "{id}").split("/");
      return (
        method === "GET" &&
        parts.length === wanted.length &&
        parts.every((part, i) => part === wanted[i] || part === "{id}")
      );
    });
  };

  it("lists as pending exactly the parts that no route answers", () => {
    const wrong = recordings
      .filter((recording) => isPending(recording.path) === registered(recording.path))
      .map((recording) => recording.path);
    expect(wrong).toEqual([]);
  });

  const stillDiffering = new Set<RegExp>();

  for (const recording of recordings.filter((each) => !isPending(each.path))) {
    const query = new URLSearchParams(recording.query as Record<string, string>).toString();
    const url = query ? `${recording.path}?${query}` : recording.path;
    it(`answers GET ${url} as before`, async () => {
      const reply = await app.request("GET", url);
      const waiting = waitingFor(recording.path);
      const same =
        reply.status === recording.status &&
        JSON.stringify(sorted(withoutWho(reply.body))) === JSON.stringify(sorted(withoutWho(recording.body)));
      if (waiting && !same) return void stillDiffering.add(waiting.pattern);
      expect(reply.status).toBe(recording.status);
      expect(withoutWho(reply.body)).toEqual(withoutWho(recording.body));
    });
  }

  for (const { pattern, waitingFor: other } of WAITING_FOR_OTHER_AREAS) {
    it(`still waits for ${other}`, () => {
      expect(stillDiffering.has(pattern)).toBe(true);
    });
  }
});

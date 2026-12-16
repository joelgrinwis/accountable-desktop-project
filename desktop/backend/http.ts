import type { Database } from "./database.js";

export type Query = URLSearchParams;

/** What a route handler gets: the database, the clock, and the request. */
/** A kind of record that holds another, such as an invoice holding its deal, so the held one can't be deleted. */
export type Hold = {
  /** The table that is held: "deals" or "organizations". */
  held: string;
  /** The holding table and its column that points at the held record. */
  table: string;
  column: string;
  /** One holding record, as the delete dialog names it, such as "invoice". */
  noun: string;
};

export type Context = {
  database: Database;
  clock: Clock;
  holds: readonly Hold[];
  params: Record<string, string>;
  query: Query;
  body: unknown;
};

export type Clock = { today: () => string; now: () => Date };

/** An answer: JSON, unless the body is bytes, such as a PDF, which come with the headers that say what they are. */
export type Reply = { status: number; body: unknown; headers?: Record<string, string> };
export type Handler = (context: Context) => Reply | Promise<Reply>;

/** An answer with a status other than 200, such as a 404 or a 422 with a message beside each field. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }

  toReply(): Reply {
    return {
      status: this.status,
      body: this.fields ? { detail: this.message, fields: this.fields } : { detail: this.message },
    };
  }
}

export const ok = (body: unknown): Reply => ({ status: 200, body });
export const created = (body: unknown): Reply => ({ status: 201, body });
/** A delete that worked: no body. */
export const deleted = (): Reply => ({ status: 204, body: null });

type Route = { method: string; segments: string[]; handler: Handler };

function match(route: Route, method: string, parts: string[]): Record<string, string> | undefined {
  if (route.method !== method || route.segments.length !== parts.length) return undefined;
  const params: Record<string, string> = {};
  for (const [index, segment] of route.segments.entries()) {
    if (segment.startsWith("{")) params[segment.slice(1, -1)] = parts[index]!;
    else if (segment !== parts[index]) return undefined;
  }
  return params;
}

export class Router {
  private readonly routes: Route[] = [];

  add(method: string, pattern: string, handler: Handler): void {
    this.routes.push({ method, segments: pattern.split("/").filter(Boolean), handler });
  }

  get(pattern: string, handler: Handler): void {
    this.add("GET", pattern, handler);
  }

  post(pattern: string, handler: Handler): void {
    this.add("POST", pattern, handler);
  }

  patch(pattern: string, handler: Handler): void {
    this.add("PATCH", pattern, handler);
  }

  delete(pattern: string, handler: Handler): void {
    this.add("DELETE", pattern, handler);
  }

  /** Every route's method and pattern, as the Python backend's OpenAPI listed them. */
  patterns(): { method: string; pattern: string }[] {
    return this.routes.map((route) => ({ method: route.method, pattern: `/${route.segments.join("/")}` }));
  }

  async dispatch(
    base: Omit<Context, "params" | "query" | "body">,
    method: string,
    url: string,
    body?: unknown,
  ): Promise<Reply> {
    const { pathname, searchParams } = new URL(url, "http://app");
    const parts = pathname.split("/").filter(Boolean);
    for (const route of this.routes) {
      const params = match(route, method, parts);
      if (params === undefined) continue;
      try {
        return await route.handler({ ...base, params, query: searchParams, body });
      } catch (error) {
        if (error instanceof HttpError) return error.toReply();
        // A crash answers in plain JSON and gives nothing away; a write that failed was rolled back by its transaction.
        console.error(error);
        return { status: 500, body: { detail: "Something went wrong." } };
      }
    }
    return { status: 404, body: { detail: "Not Found" } };
  }
}

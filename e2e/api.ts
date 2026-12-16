import type { APIRequestContext, ElectronApplication, Page } from "@playwright/test";

import { ORIGIN } from "./app";

// The built app answers its own API inside the app, with no network port, so a test reaches
// it the way the page does: through the app's own address, from inside the app's main process.

/** Sent with a test's own calls, so the routes a test sets on the page never see them. */
const DIRECT = "x-e2e-direct";

type Held = { id: number; url: string; method: string; headers: [string, string][]; body: string | null };
type Answer = { status: number; headers: [string, string][]; body: string };
type Action =
  | { kind: "continue" }
  | { kind: "abort"; reason?: string }
  | { kind: "fulfill"; status: number; headers: Record<string, string>; body: string };

type Hooks = {
  routing: boolean;
  next: () => Promise<Held>;
  answer: (id: number, action: Action) => void;
  original: (id: number) => Promise<Answer>;
};

declare global {
  // Set by e2e/app-main.mjs in the app's main process.
  var __e2e: Hooks;
}

/** The part of Playwright's response that the tests use. */
export class Reply {
  constructor(
    private readonly address: string,
    private readonly code: number,
    private readonly answered: [string, string][],
    private readonly content: Buffer,
  ) {}

  url() {
    return this.address;
  }
  status() {
    return this.code;
  }
  ok() {
    return this.code >= 200 && this.code < 300;
  }
  headers() {
    return Object.fromEntries(this.answered);
  }
  async body() {
    return this.content;
  }
  async text() {
    return this.content.toString("utf8");
  }
  async json() {
    return JSON.parse(this.content.toString("utf8"));
  }
}

function absolute(path: string) {
  return path.startsWith("/") ? `${ORIGIN}${path}` : path;
}

/** The calls a test makes on the API, as Playwright types them. */
export type Api = Pick<APIRequestContext, "get" | "post" | "patch" | "put" | "delete">;

/** What the page's API client is for tests: the same methods as Playwright's, answered by the app. */
export class ApiClient {
  constructor(private readonly electron: ElectronApplication) {}

  private async send(method: string, path: string, options: { data?: unknown } = {}) {
    const url = absolute(path);
    const body = options.data === undefined ? undefined : JSON.stringify(options.data);
    const answer = await this.electron.evaluate(
      async ({ net }, input) => {
        const reply = await net.fetch(input.url, {
          method: input.method,
          headers: { ...(input.body === undefined ? {} : { "content-type": "application/json" }), [input.direct]: "1" },
          body: input.body,
        });
        return {
          status: reply.status,
          headers: [...reply.headers] as [string, string][],
          body: Buffer.from(await reply.arrayBuffer()).toString("base64"),
        };
      },
      { url, method, body, direct: DIRECT },
    );
    return new Reply(url, answer.status, answer.headers, Buffer.from(answer.body, "base64"));
  }

  get(path: string) {
    return this.send("GET", path);
  }
  post(path: string, options?: { data?: unknown }) {
    return this.send("POST", path, options);
  }
  patch(path: string, options?: { data?: unknown }) {
    return this.send("PATCH", path, options);
  }
  put(path: string, options?: { data?: unknown }) {
    return this.send("PUT", path, options);
  }
  delete(path: string) {
    return this.send("DELETE", path);
  }
}

export type Matcher = string | RegExp | ((url: URL) => boolean);

/** Playwright's own rule for a glob: ** goes across folders, * stays inside one. */
function globToRegExp(glob: string) {
  const escape = (text: string) => text.replace(/[.+^${}()|[\]\\?]/g, "\\$&");
  const inFolder = (part: string) => part.split("*").map(escape).join("[^/]*");
  return new RegExp(`^${glob.split("**").map(inFolder).join(".*")}$`);
}

function matches(matcher: Matcher, url: string) {
  if (typeof matcher === "string") return globToRegExp(matcher.startsWith("/") ? absolute(matcher) : matcher).test(url);
  if (matcher instanceof RegExp) return matcher.test(url);
  return matcher(new URL(url));
}

/** What a route's handler gets: Playwright's names for the same few things. */
export class Route {
  private settled?: (action: Action) => void;
  readonly done = new Promise<Action>((resolve) => (this.settled = resolve));

  constructor(
    private readonly held: Held,
    private readonly electron: ElectronApplication,
  ) {}

  request() {
    const { held } = this;
    return {
      url: () => held.url,
      method: () => held.method,
      headers: () => Object.fromEntries(held.headers),
      postData: () => held.body,
      postDataJSON: () => (held.body === null ? null : JSON.parse(held.body)),
    };
  }

  async continue() {
    this.settled?.({ kind: "continue" });
  }

  async abort(reason?: string) {
    this.settled?.({ kind: "abort", reason: reason === "connectionrefused" ? "ERR_CONNECTION_REFUSED" : undefined });
  }

  /** What the app itself answers to this request, to change or hand back unchanged. */
  async fetch() {
    const answer = await this.electron.evaluate((_electron, id) => globalThis.__e2e.original(id), this.held.id);
    return new Reply(this.held.url, answer.status, answer.headers, Buffer.from(answer.body, "base64"));
  }

  async fulfill(
    options: {
      status?: number;
      contentType?: string;
      headers?: Record<string, string>;
      body?: string;
      response?: Reply;
    } = {},
  ) {
    const { response } = options;
    const headers = { ...(response?.headers() ?? {}), ...options.headers };
    if (options.contentType) headers["content-type"] = options.contentType;
    const body = response ? await response.body() : Buffer.from(options.body ?? "");
    this.settled?.({
      kind: "fulfill",
      status: options.status ?? response?.status() ?? 200,
      headers,
      body: body.toString("base64"),
    });
  }
}

type Handler = (route: Route) => unknown;

/**
 * Gives a page Playwright's page.route and page.unroute for the app's own addresses, which Playwright
 * can't see into. The app asks the test about each request while a route is set, and the newest
 * route that matches answers, as in Playwright.
 */
export function addRouting(page: Page, electron: ElectronApplication) {
  const routes: { matcher: Matcher; handler: Handler }[] = [];
  let pumping = false;

  async function dispatch(held: Held) {
    const found = [...routes].reverse().find((each) => matches(each.matcher, held.url));
    if (!found) return electron.evaluate((_e, id) => globalThis.__e2e.answer(id, { kind: "continue" }), held.id);
    const route = new Route(held, electron);
    void Promise.resolve(found.handler(route)).catch(() => route.continue());
    const action = await route.done;
    return electron.evaluate((_e, input) => globalThis.__e2e.answer(input.id, input.action), { id: held.id, action });
  }

  async function pump() {
    pumping = true;
    try {
      for (;;) {
        const held = await electron.evaluate(() => globalThis.__e2e.next());
        void dispatch(held).catch(() => undefined);
      }
    } catch {
      // The app was closed.
    }
  }

  const routing = (on: boolean) => electron.evaluate((_e, value) => (globalThis.__e2e.routing = value), on);

  page.route = (async (matcher: Matcher, handler: Handler) => {
    routes.push({ matcher, handler });
    await routing(true);
    if (!pumping) void pump();
  }) as unknown as Page["route"];

  page.unroute = (async (matcher: Matcher) => {
    const at = routes.findIndex((each) => each.matcher === matcher);
    if (at >= 0) routes.splice(at, 1);
    if (routes.length === 0) await routing(false);
  }) as unknown as Page["unroute"];
}

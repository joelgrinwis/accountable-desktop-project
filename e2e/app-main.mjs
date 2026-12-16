// The tests start the built app through this file instead of its own main file. It lets a test
// answer the app's own API requests itself, to simulate a failure, and then loads the app as built.
// The app's code is untouched, and with no test asking, every request goes where it always does.

import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { protocol } = require("electron");

/** Requests waiting for the test's answer, and the test's call waiting for the next of them. */
const waiting = new Map();
const arrivals = [];
let listener = null;
let lastId = 0;

/** What the test uses, through the app's main process. */
globalThis.__e2e = {
  /** The address of the debugging port the test launcher opened, for the check that no other port is. */
  inspectorUrl: () => require("node:inspector").url(),

  /** Switches on asking the test about every request, or off, so the app answers by itself. */
  routing: false,

  /** The next request, as soon as there is one. */
  next() {
    if (arrivals.length > 0) return Promise.resolve(arrivals.shift());
    return new Promise((resolve) => (listener = resolve));
  },

  /** Lets a held request go on to the app, or answers it, or fails it. */
  answer(id, action) {
    waiting.get(id)?.resolve(action);
  },

  /** What the app itself answers to a held request, for a test that changes it a little. */
  async original(id) {
    const held = waiting.get(id);
    const reply = await held.handler(held.request.clone());
    return {
      status: reply.status,
      headers: [...reply.headers],
      body: Buffer.from(await reply.arrayBuffer()).toString("base64"),
    };
  },
};

function describe(id, request, body) {
  return { id, url: request.url, method: request.method, headers: [...request.headers], body };
}

async function ask(handler, request) {
  const id = ++lastId;
  const body = request.method === "GET" || request.method === "HEAD" ? null : await request.clone().text();
  const answered = new Promise((resolve) => waiting.set(id, { resolve, handler, request }));
  const description = describe(id, request, body);
  if (listener) {
    listener(description);
    listener = null;
  } else {
    arrivals.push(description);
  }
  const action = await answered;
  waiting.delete(id);
  return action;
}

function toResponse(action) {
  const body = action.body === undefined ? null : Buffer.from(action.body, "base64");
  return new Response(action.status === 204 ? null : body, { status: action.status, headers: action.headers });
}

const handle = protocol.handle.bind(protocol);
protocol.handle = (scheme, handler) =>
  handle(scheme, async (request) => {
    // A test's own calls to the API carry this header, and no route a test sets on the page sees them.
    if (!globalThis.__e2e.routing || request.headers.has("x-e2e-direct")) return handler(request);
    const action = await ask(handler, request);
    if (action.kind === "abort") throw new Error(`net::${action.reason ?? "ERR_FAILED"}`);
    if (action.kind === "fulfill") return toResponse(action);
    return handler(request);
  });

const main = path.resolve(import.meta.dirname, "../desktop/dist/desktop/main.js");
await import(pathToFileURL(main).href);

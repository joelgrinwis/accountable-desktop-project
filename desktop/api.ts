/**
 * The JSON API the frontend calls, answered inside the app by the backend's router,
 * with no network port open.
 */

import { USER } from "./backend/app.js";
import type { Reply } from "./backend/http.js";
import { store } from "./data.js";

function respond(reply: Reply): Response {
  if (reply.body instanceof Uint8Array) return new Response(new Uint8Array(reply.body), reply);
  return new Response(JSON.stringify(reply.body), {
    status: reply.status,
    headers: reply.headers ?? { "content-type": "application/json" },
  });
}

async function bodyOf(request: Request): Promise<unknown> {
  if (request.method === "GET" || request.method === "HEAD") return undefined;
  const text = await request.text();
  return text ? (JSON.parse(text) as unknown) : undefined;
}

export async function answerApi(request: Request): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  if (request.method === "GET" && pathname === "/api/me") return respond({ status: 200, body: USER });
  return respond(await store().app.request(request.method, pathname + search, await bodyOf(request)));
}

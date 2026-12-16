/**
 * The JSON API the frontend calls, answered inside the app by the backend in desktop/backend.
 */
import type { App } from "./backend/app.js";

function json(status: number, body: unknown, headers?: Record<string, string>): Response {
  if (status === 204) return new Response(null, { status });
  // Bytes, such as a PDF, come with the headers that say what they are.
  if (body instanceof Uint8Array) return new Response(new Uint8Array(body), { status, headers });
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function bodyOf(request: Request): Promise<unknown> {
  if (request.method === "GET" || request.method === "DELETE") return undefined;
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export async function answerApi(app: App, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const reply = await app.request(request.method, `${url.pathname}${url.search}`, await bodyOf(request));
  return json(reply.status, reply.body, reply.headers);
}

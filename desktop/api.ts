/**
 * The JSON API the frontend calls, answered inside the app. This is only a stand-in:
 * the real backend moves here in a later change, and until then only /me has an answer.
 */

/** The one user of the desktop app (INTENT.md). The email is a guess: INTENT.md gives only the name. */
export const USER = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Joel Grinwis",
  email: "joel@accountable.example",
  initials: "JG",
} as const;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export function answerApi(method: string, path: string): Response {
  if (method === "GET" && path === "/api/me") return json(200, USER);
  return json(501, { detail: "This part of Accountable Desktop isn't built yet." });
}

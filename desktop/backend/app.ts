import type { Database } from "./database.js";
import { type Clock, Router } from "./http.js";
import { crmRoutes } from "./crm/routes.js";
import { agingRoutes } from "./aging/routes.js";
import { billRoutes } from "./bills/routes.js";
import { booksRoutes } from "./books/routes.js";
import { cashFlowRoutes } from "./cashflow/routes.js";

/** The only person who uses the desktop app (INTENT.md). The email is a guess: INTENT.md gives only the name. */
export const USER = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Joel Grinwis",
  email: "joel@accountable.example",
  initials: "JG",
} as const;

/** Each area adds its routes here. */
const AREAS: ((router: Router) => void)[] = [crmRoutes, billRoutes, booksRoutes, cashFlowRoutes, agingRoutes];

export type App = {
  router: Router;
  request: (method: string, url: string, body?: unknown) => Promise<{ status: number; body: unknown }>;
};

export function createApp(database: Database, clock: Clock): App {
  const router = new Router();
  for (const addRoutes of AREAS) addRoutes(router);
  return { router, request: (method, url, body) => router.dispatch({ database, clock }, method, url, body) };
}

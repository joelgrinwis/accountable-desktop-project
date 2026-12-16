import type { Database } from "./database.js";
import { type Clock, type Hold, ok, Router } from "./http.js";
import { crmRoutes } from "./crm/routes.js";
import { settingsRoutes } from "./company/settings.js";
import { productRoutes } from "./products/routes.js";
import { quoteRoutes } from "./quotes/routes.js";
import { invoiceRoutes } from "./invoices/routes.js";
import { agingRoutes } from "./aging/routes.js";
import { billRoutes } from "./bills/routes.js";
import { booksRoutes } from "./books/routes.js";
import { cashFlowRoutes } from "./cashflow/routes.js";

import { USER } from "./user.js";

export { USER };

/** Each area adds its routes here. */
const AREAS: ((router: Router) => void)[] = [
  crmRoutes,
  productRoutes,
  settingsRoutes,
  quoteRoutes,
  invoiceRoutes,
  billRoutes,
  booksRoutes,
  cashFlowRoutes,
  agingRoutes,
];

/** Each area adds what holds a deal or an organization here, in the order its dialog lists them. */
const HOLDS: Hold[] = [
  { held: "deals", table: "quotes", column: "deal_id", noun: "quote" },
  { held: "deals", table: "invoices", column: "deal_id", noun: "invoice" },
  { held: "organizations", table: "invoices", column: "organization_id", noun: "invoice" },
  { held: "organizations", table: "bills", column: "organization_id", noun: "bill" },
];

export type App = {
  router: Router;
  request: (method: string, url: string, body?: unknown) => Promise<{ status: number; body: unknown }>;
};

export function createApp(database: Database, clock: Clock, extraHolds: readonly Hold[] = []): App {
  const router = new Router();
  router.get("/api/me", () => ok(USER));
  for (const addRoutes of AREAS) addRoutes(router);
  return {
    router,
    request: (method, url, body) =>
      router.dispatch({ database, clock, holds: [...HOLDS, ...extraHolds] }, method, url, body),
  };
}

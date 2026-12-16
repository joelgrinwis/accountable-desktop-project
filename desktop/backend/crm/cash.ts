import type { Database } from "../database.js";
import { rows } from "../common.js";
import { addDays } from "../days.js";
import type { Cash, CashItem } from "../registry.js";
import type { Row } from "../sql.js";
import { OPEN_STAGES, expectedRevenue } from "./rules.js";

/**
 * The open deals as the cash flow's likely deals: each one's expected revenue, expected on its close date
 * plus the payment terms. They're shown apart from the forecast, never in it. A date near the calendar's end
 * is kept as its last day, which is long after the forecast.
 */
function expected(database: Database, settings: Row): CashItem[] {
  const terms = (settings.payment_terms_days as number | undefined) ?? 30;
  const marks = OPEN_STAGES.map(() => "?").join(", ");
  return rows<{
    id: number;
    name: string;
    organization: string | null;
    close_date: string;
    value: number;
    probability: number;
  }>(
    database,
    `SELECT deals.id, deals.name, organizations.name AS organization, deals.close_date, deals.value, deals.probability
     FROM deals LEFT JOIN organizations ON organizations.id = deals.organization_id
     WHERE deals.stage IN (${marks})`,
    ...OPEN_STAGES,
  ).map((row) => ({
    id: row.id,
    name: row.name,
    organization: row.organization,
    dueOn: row.close_date,
    paysOn: addDays(row.close_date, terms),
    // Whole dollars, in cents as the rest of the cash flow is.
    cents: expectedRevenue(row.value, row.probability) * 100,
    daysPaidLate: null,
  }));
}

export const CRM_CASH: Cash = { flow: "likely", expected };

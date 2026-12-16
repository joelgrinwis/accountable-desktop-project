import type { Kind } from "../search.js";

/** What the top bar's search looks for in the CRM: organizations, contacts and deals, by name. */
export const CRM_SEARCH_KINDS: Kind[] = [
  {
    name: "organizations",
    found: (holding) =>
      `SELECT id, name, industry AS detail, NULL AS extra FROM organizations WHERE ${holding("name")}`,
    result: (row) => ({ id: row.id, name: row.name, industry: row.detail }),
  },
  {
    name: "contacts",
    found: (holding) =>
      `SELECT contacts.id, contacts.name, organizations.name AS detail, NULL AS extra FROM contacts
         LEFT JOIN organizations ON contacts.organization_id = organizations.id WHERE ${holding("contacts.name")}`,
    result: (row) => ({ id: row.id, name: row.name, organization_name: row.detail }),
  },
  {
    name: "deals",
    found: (holding) =>
      `SELECT deals.id, deals.name, organizations.name AS detail, deals.stage AS extra FROM deals
         LEFT JOIN organizations ON deals.organization_id = organizations.id WHERE ${holding("deals.name")}`,
    result: (row) => ({ id: row.id, name: row.name, stage: row.extra, organization_name: row.detail }),
  },
];

import type { Kind } from "../search.js";

/** What the top bar's search looks for among products: active ones only, by name, with their price. */
export const PRODUCT_SEARCH_KINDS: Kind[] = [
  {
    name: "products",
    found: (holding) =>
      `SELECT id, name, CAST(unit_price_cents AS TEXT) AS detail, NULL AS extra FROM products
         WHERE active AND ${holding("name")}`,
    result: (row) => ({ id: row.id, name: row.name, unit_price_cents: Number(row.detail) }),
  },
];

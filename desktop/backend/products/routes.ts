import { HttpError, ok, type Context, type Reply, type Router } from "../http.js";
import {
  added,
  alterations,
  authorship,
  changed,
  insert,
  invalid,
  moment,
  notFound,
  one,
  pathId,
  rows,
  update,
  withNames,
  writing,
  type Row,
} from "../common.js";
import * as v from "../forms.js";
import { CRM_SEARCH_KINDS } from "../crm/search.js";
import { searchRoutes } from "../search.js";
import { PRODUCT_SEARCH_KINDS } from "./search.js";

export const NAME_TAKEN = "A product with this name already exists";
export const ARCHIVED_NAME_TAKEN = "An archived product has this name. Restore it or choose another.";
export const MAX_NAME_LENGTH = 200;
const NAME_TOO_LONG = `Keep the name to ${MAX_NAME_LENGTH} characters or fewer`;

export const FIELD_MESSAGES = {
  name: "Enter a name",
  unit_price_cents: "Enter a price in dollars and cents, such as 49.50",
  active: "Choose whether the product is active",
};

/** The name with its case taken out in any language, and normalized, so "PRO LICENSE" clashes with "Pro license". */
export function nameKey(name: string): string {
  return name.toUpperCase().toLowerCase().normalize("NFC");
}

const productName: v.Check = (value) => {
  const trimmed = v.name("Enter a name")(value) as string;
  if (v.length(trimmed) > MAX_NAME_LENGTH) throw new v.Refusal(NAME_TOO_LONG);
  return trimmed;
};

const CREATE: v.Spec = {
  name: { check: productName, required: true },
  description: { check: v.optionalText },
  unit_price_cents: { check: v.cents, required: true },
};
const UPDATE: v.Spec = {
  name: { check: productName },
  description: { check: v.optionalText },
  unit_price_cents: { check: v.cents },
  active: { check: v.boolean },
};

function row(product: Row) {
  return {
    id: product.id,
    name: product.name,
    description: product.description,
    unit_price_cents: product.unit_price_cents,
    active: Boolean(product.active),
  };
}

function find(context: Context, id: number): Row {
  const names = withNames("products");
  const product = one(
    context.database,
    `SELECT products.*, ${names.columns} FROM products ${names.joins} WHERE products.id = ?`,
    id,
  );
  if (!product) throw notFound("Product");
  return product;
}

function detail(product: Row) {
  return { ...row(product), ...authorship(product) };
}

/** The error for a name another product has, archived ones included. A product's own name doesn't count. */
function checkName(context: Context, name: string, productId: number | null): void {
  const holder = one<{ active: number }>(
    context.database,
    "SELECT active FROM products WHERE name_key = ? AND id != ?",
    nameKey(name),
    productId ?? 0,
  );
  if (holder) throw invalid({ name: holder.active ? NAME_TAKEN : ARCHIVED_NAME_TAKEN });
}

function list(context: Context): Reply {
  const products = rows(context.database, "SELECT * FROM products ORDER BY name, id");
  return ok(products.map(row));
}

function add(context: Context): Reply {
  const values = v.read(context.body, CREATE, FIELD_MESSAGES);
  const { now } = moment(context.clock);
  return writing(context.database, () => {
    checkName(context, values.name as string, null);
    const id = insert(context.database, "products", {
      name: values.name,
      name_key: nameKey(values.name as string),
      description: values.description ?? null,
      unit_price_cents: values.unit_price_cents,
      active: 1,
      ...added(now),
    });
    return { status: 201, body: detail(find(context, id)) };
  });
}

function edit(context: Context): Reply {
  const id = pathId(context.params.product_id, "product_id");
  const values = v.read(context.body, UPDATE, FIELD_MESSAGES);
  const { now } = moment(context.clock);
  return writing(context.database, () => {
    const current = find(context, id);
    const fields = { ...values };
    if ("active" in fields) fields.active = fields.active ? 1 : 0;
    const altered = alterations(fields, current);
    if (typeof altered.name === "string") {
      checkName(context, altered.name, id);
      altered.name_key = nameKey(altered.name);
    }
    if (Object.keys(altered).length > 0)
      update(context.database, "products", "id = ?", { ...altered, ...changed(now) }, id);
    return ok(detail(find(context, id)));
  });
}

export function productRoutes(router: Router): void {
  searchRoutes(router, [...CRM_SEARCH_KINDS, ...PRODUCT_SEARCH_KINDS]);
  router.get("/api/products", list);
  router.add("POST", "/api/products", add);
  router.get("/api/products/{product_id}", (context) =>
    ok(detail(find(context, pathId(context.params.product_id, "product_id")))),
  );
  router.add("PATCH", "/api/products/{product_id}", edit);
}

export { HttpError };

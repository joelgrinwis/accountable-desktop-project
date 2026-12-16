import type { Database } from "./database.js";
import { rows, type Row } from "./common.js";

/** A line of a sample quote or invoice, with the columns both areas' line tables have. */
export type SampleLine = {
  product_id: number;
  name: string;
  description: string | null;
  quantity: number;
  unit_price_cents: number;
};

export type PriceList = Map<string, Row>;

/** The active products, by name. */
export function priceList(database: Database): PriceList {
  return new Map(rows(database, "SELECT * FROM products WHERE active = 1").map((row) => [row.name as string, row]));
}

// Each bundle's lines: the first line's quantity grows to bring the lines near a value, and the rest are as given.
const BUNDLES: [string, number][][] = [
  [
    ["Standard license, per user per year", 0],
    ["Training day, remote", 2],
    ["Setup and configuration", 1],
    ["Annual support plan", 1],
  ],
  [
    ["Extra user seat, per month", 0],
    ["Data migration, per system", 1],
    ["Training day, on site", 1],
  ],
  [
    ["Standard license, per user per year", 0],
    ["Premium support plan", 1],
    ["Training day, on site", 1],
  ],
  [
    ["Front desk kiosk", 0],
    ["Setup and configuration", 1],
    ["Training day, remote", 1],
  ],
  [
    ["Group-wide license, per site per year", 0],
    ["Training day, on site", 2],
    ["Annual support plan", 1],
  ],
];

const line = (product: Row, quantity: number): SampleLine => ({
  product_id: product.id,
  name: product.name as string,
  description: product.description as string | null,
  quantity,
  unit_price_cents: product.unit_price_cents as number,
});

const price = (product: Row): number => product.unit_price_cents as number;

/** The number's bundle, its first quantity grown to bring the subtotal up to the target without passing it. */
export function linesToward(list: PriceList, number: number, targetCents: number): SampleLine[] {
  for (let turn = 0; turn < BUNDLES.length; turn++) {
    const bundle = BUNDLES[(number + turn) % BUNDLES.length]!.map(
      ([name, quantity]) => [list.get(name)!, quantity] as [Row, number],
    );
    const [[first], ...rest] = [bundle[0]!, ...bundle.slice(1)];
    while (
      rest.length > 1 &&
      price(first) + rest.reduce((sum, [product, quantity]) => sum + price(product) * quantity, 0) > targetCents
    ) {
      const candidates = rest.slice(0, -1);
      let biggest = candidates[0]!;
      for (const each of candidates) if (price(each[0]) * each[1] > price(biggest[0]) * biggest[1]) biggest = each;
      rest.splice(rest.indexOf(biggest), 1);
    }
    const fixed = rest.reduce((sum, [product, quantity]) => sum + price(product) * quantity, 0);
    if (price(first) + fixed <= targetCents) {
      const grown = Math.floor((targetCents - fixed) / price(first));
      return [[first, grown] as [Row, number], ...rest].map(([product, quantity]) => line(product, quantity));
    }
  }
  throw new Error(`No bundle fits ${targetCents} cents`);
}

/** The lines a won deal was sold with, worth its value in whole dollars to the cent. */
export function soldLines(list: PriceList, value: number): SampleLine[] {
  const cents = value * 100;
  const all = linesToward(list, Math.floor(value / 1000), cents);
  const last = all.at(-1)!;
  const short = cents - all.reduce((sum, each) => sum + each.quantity * each.unit_price_cents, 0);
  return [...all.slice(0, -1), { ...last, unit_price_cents: last.unit_price_cents + short }];
}

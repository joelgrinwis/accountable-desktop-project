import { describe, expect, it } from "vitest";

import { emptyApp } from "../area-testing.js";

// What the database itself refuses when a name gets past the app's check.

describe("the database's own check of a product's name", () => {
  const howMany = (t: ReturnType<typeof emptyApp>) =>
    (t.database.prepare("SELECT COUNT(*) AS n FROM products").get() as { n: number }).n;

  it.each([true, false])("test_the_database_refuses_an_add_that_gets_past_the_check (active %s)", (active) => {
    const t = emptyApp();
    t.make.product("Pro license", { active: active ? 1 : 0 });
    expect(() => t.make.product("PRO LICENSE", { unit_price_cents: 1 })).toThrow(/UNIQUE/);
    expect(howMany(t)).toBe(1);
  });

  it("test_the_database_refuses_a_rename_that_gets_past_the_check", () => {
    const t = emptyApp();
    t.make.product("Pro license");
    const training = t.make.product("Training day");
    const rename = (name: string, key: string) =>
      t.database.prepare("UPDATE products SET name = ?, name_key = ? WHERE id = ?").run(name, key, training);
    expect(() => rename("pro LICENSE", "pro license")).toThrow(/UNIQUE/);
    expect((t.database.prepare("SELECT name FROM products WHERE id = ?").get(training) as { name: string }).name).toBe(
      "Training day",
    );
    expect(() => rename("Training days", "training days")).not.toThrow();
  });
});

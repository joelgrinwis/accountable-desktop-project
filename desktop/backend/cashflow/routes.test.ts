import { describe, expect, it } from "vitest";

import { registerCash } from "../registry.js";
import { run } from "../sql.js";
import { addBill, newApp, type Json } from "../testing.js";

async function cashFlow(app: ReturnType<typeof newApp>, url = "/api/cash-flow"): Promise<Json> {
  return (await app.request("GET", url)).body;
}

function openingBalance(app: ReturnType<typeof newApp>, cents: number, on: string) {
  run(
    app.database,
    "UPDATE company_settings SET opening_balance_cents = ?, opening_balance_on = ? WHERE id = 1",
    cents,
    on,
  );
}

describe("the cash flow", () => {
  it("has 12 past months and 3 forecast ones, and no balances without an opening balance", async () => {
    const body = await cashFlow(newApp());
    expect(body.months).toHaveLength(15);
    expect(body.months.map((month: Json) => month.kind).filter((kind: string) => kind === "current")).toHaveLength(1);
    expect(body.months[12].kind).toBe("forecast");
    expect(body).toMatchObject({ opening: null, cash_today: null, forecast_end: null });
    expect(body.months[0].balance_cents).toBeNull();
  });

  it("counts the bills paid, and expects the unpaid ones from tomorrow on", async () => {
    const app = newApp();
    await addBill(app, { bill_number: "PAID", bill_date: "2026-09-01", paid_on: "2026-09-10" });
    await addBill(app, { bill_number: "LATE", bill_date: "2026-08-01" });
    await addBill(app, { bill_number: "SOON", bill_date: "2026-10-25" });
    const body = await cashFlow(app);
    const september = body.months.find((month: Json) => month.month === "2026-09");
    expect(september).toMatchObject({ out_cents: "10500", out_count: 1, kind: "past" });
    const november = body.months.find((month: Json) => month.month === "2026-11");
    // The overdue bill is expected tomorrow, and the other falls due on the 24th.
    expect(november).toMatchObject({ expected_out_cents: "21000", expected_out_count: 2, kind: "forecast" });
  });

  it("starts the balance from the opening balance and runs it through the forecast", async () => {
    const app = newApp();
    openingBalance(app, 100000, "2026-09-01");
    await addBill(app, { bill_number: "PAID", bill_date: "2026-09-01", paid_on: "2026-09-10" });
    await addBill(app, { bill_number: "SOON", bill_date: "2026-10-25" });
    const body = await cashFlow(app);
    expect(body.opening).toEqual({ balance_cents: "100000", on: "2026-09-01" });
    expect(body.cash_today).toBe("89500");
    expect(body.forecast_end).toBe("79000");
    expect(body.forecast_end_with_deals).toBe("79000");
    expect(body.months[0].balance_cents).toBeNull();
    const september = body.months.find((month: Json) => month.month === "2026-09");
    expect(september.balance_cents).toBe("89500");
  });

  it("adds the likely deals beside the balance and takes in what other areas register", async () => {
    const app = newApp();
    registerCash({
      flow: "likely",
      expected: () => [
        {
          id: 7,
          name: "Big deal",
          organization: "Acme",
          dueOn: "2026-12-10",
          paysOn: "2026-12-10",
          cents: 5000,
          daysPaidLate: null,
        },
      ],
    });
    openingBalance(app, 1000, "2026-01-01");
    const body = await cashFlow(app);
    expect(body.forecast_end).toBe("1000");
    expect(body.forecast_end_with_deals).toBe("6000");
    const list = await cashFlow(app, "/api/cash-flow/expected?month=2026-12");
    expect(list.likely_deals).toEqual({
      total_cents: "5000",
      items: [
        {
          id: 7,
          name: "Big deal",
          organization: "Acme",
          due_on: "2026-12-10",
          expected_on: "2026-12-10",
          cents: "5000",
          days_paid_late: null,
        },
      ],
    });
  });

  it("lists a month's expected bills, and refuses a month outside the forecast", async () => {
    const app = newApp();
    await addBill(app, { bill_number: "SOON", bill_date: "2026-10-25" });
    const list = await cashFlow(app, "/api/cash-flow/expected?month=2026-11");
    expect(list.going_out.items).toMatchObject([
      {
        name: "SOON",
        organization: "Northwind Software",
        due_on: "2026-11-24",
        expected_on: "2026-11-24",
        cents: "10500",
      },
    ]);
    expect((await app.request("GET", "/api/cash-flow/expected?month=2026-05")).status).toBe(404);
    expect((await app.request("GET", "/api/cash-flow/expected?month=soon")).body).toMatchObject({
      fields: { month: "Choose a month, such as 2026-12" },
    });
    expect((await app.request("GET", "/api/cash-flow/expected")).status).toBe(422);
  });
});

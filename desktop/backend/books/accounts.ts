/** The chart of accounts: fixed, kept here and not in the database. */

export type AccountType = "asset" | "liability" | "equity" | "revenue" | "expense";
export type Account = { key: string; name: string; type: AccountType };

export const CASH = "cash";
export const RECEIVABLE = "receivable";
export const PAYABLE = "payable";
export const TAX_PAYABLE = "tax_payable";
export const OWNERS_EQUITY = "owners_equity";
export const REVENUE_ACCOUNT = "revenue";

export const CHART: readonly Account[] = [
  { key: CASH, name: "Cash", type: "asset" },
  { key: RECEIVABLE, name: "Receivable", type: "asset" },
  { key: PAYABLE, name: "Payable", type: "liability" },
  { key: TAX_PAYABLE, name: "Tax payable", type: "liability" },
  { key: OWNERS_EQUITY, name: "Owner's equity", type: "equity" },
  { key: REVENUE_ACCOUNT, name: "Revenue", type: "revenue" },
  { key: "expense_software", name: "Software", type: "expense" },
  { key: "expense_contractors", name: "Contractors", type: "expense" },
  { key: "expense_travel", name: "Travel", type: "expense" },
  { key: "expense_office", name: "Office", type: "expense" },
  { key: "expense_marketing", name: "Marketing", type: "expense" },
  { key: "expense_other", name: "Other", type: "expense" },
];

export const KEYS = CHART.map((account) => account.key);
export const BY_KEY = new Map(CHART.map((account) => [account.key, account]));
export const EXPENSE_ACCOUNTS = CHART.filter((account) => account.type === "expense").map((account) => account.key);

export function expenseFor(category: string): string {
  return `expense_${category}`;
}

export function categoryOf(key: string): string {
  return key.replace(/^expense_/, "");
}

/** Above zero when the account is on its usual side: debits for assets and expenses. */
export function balance(key: string, debits: bigint, credits: bigint): bigint {
  const type = BY_KEY.get(key)!.type;
  return type === "asset" || type === "expense" ? debits - credits : credits - debits;
}

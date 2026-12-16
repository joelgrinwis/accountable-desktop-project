/** The sentence for each event an entry records, written once when the entry is posted. */

export const WITH_DOCUMENT: Record<string, string> = {
  invoice_issued: "Invoice {} issued",
  payment_recorded: "Payment received on {}",
  bill_added: "Bill {}",
  bill_paid: "Bill {} paid",
  invoice_voided: "Invoice {} voided",
  payment_deleted: "Payment deleted from {}",
  bill_changed: "Bill {} changed",
  bill_unpaid: "Bill {} marked unpaid",
  bill_deleted: "Bill {} deleted",
};
export const WITHOUT_DOCUMENT: Record<string, string> = {
  invoice_issued: "Invoice issued",
  payment_recorded: "Payment received",
  bill_added: "Bill added",
  bill_paid: "Bill paid",
  invoice_voided: "Invoice voided",
  payment_deleted: "Payment deleted",
  bill_changed: "Bill changed",
  bill_unpaid: "Bill marked unpaid",
  bill_deleted: "Bill deleted",
};
const OPENING: Record<string, string> = {
  opening_balance_set: "Opening balance set",
  opening_balance_changed: "Opening balance changed",
  opening_balance_cleared: "Opening balance cleared",
};

/** A line of plain words for the event. A new bill's names its supplier when it's known. */
export function describe(event: string, document: string | null, supplier?: string | null): string {
  if (event in OPENING) return OPENING[event]!;
  if (document === null) return WITHOUT_DOCUMENT[event]!;
  if (event === "bill_added" && supplier) return `Bill ${document} from ${supplier}`;
  return WITH_DOCUMENT[event]!.replace("{}", () => document);
}

import { describe as suite, expect, it } from "vitest";

import { WITHOUT_DOCUMENT, WITH_DOCUMENT, describe } from "./describe.js";

const WORDS: [string, string | null, string | null, string][] = [
  ["invoice_issued", "INV-0007", null, "Invoice INV-0007 issued"],
  ["payment_recorded", "INV-0007", null, "Payment received on INV-0007"],
  ["bill_added", "4417", "Northwind Software", "Bill 4417 from Northwind Software"],
  ["bill_added", "4417", null, "Bill 4417"],
  ["bill_paid", "4417", null, "Bill 4417 paid"],
  ["opening_balance_set", null, null, "Opening balance set"],
  ["invoice_voided", "INV-0007", null, "Invoice INV-0007 voided"],
  ["payment_deleted", "INV-0007", null, "Payment deleted from INV-0007"],
  ["bill_changed", "4417", null, "Bill 4417 changed"],
  ["bill_unpaid", "4417", null, "Bill 4417 marked unpaid"],
  ["bill_deleted", "4417", null, "Bill 4417 deleted"],
  ["opening_balance_changed", null, null, "Opening balance changed"],
  ["opening_balance_cleared", null, null, "Opening balance cleared"],
  ["invoice_issued", null, null, "Invoice issued"],
  ["bill_deleted", null, null, "Bill deleted"],
];

suite("the wording (J4)", () => {
  it.each(WORDS)("test_each_events_sentence_with_and_without_a_document", (event, document, supplier, sentence) => {
    expect(describe(event, document, supplier)).toBe(sentence);
  });

  it("test_every_event_has_words_with_and_without_a_document", () => {
    expect(Object.keys(WITH_DOCUMENT).sort()).toEqual(Object.keys(WITHOUT_DOCUMENT).sort());
  });
});

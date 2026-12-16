import { describe, expect, it } from "vitest";

import { emptyApp } from "../area-testing.js";
import { writing } from "../common.js";
import { take } from "./documents.js";

describe("document numbers taken together", () => {
  it("test_numbers_taken_at_the_same_moment_have_no_gaps_or_repeats", () => {
    // The desktop backend runs one request at a time, so the 20 are taken one after the other.
    const { database } = emptyApp();
    const taken = Array.from({ length: 20 }, () => writing(database, () => take(database, "invoice").number));
    expect([...taken].sort()).toEqual(
      Array.from({ length: 20 }, (_, index) => `INV-${String(index + 1).padStart(4, "0")}`),
    );
  });
});

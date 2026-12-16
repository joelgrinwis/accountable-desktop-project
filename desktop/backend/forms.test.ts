import { describe, expect, it } from "vitest";

import { HttpError } from "./http.js";
import { list, name, read, Refusal, strictInt, text, type Check, type Spec } from "./forms.js";

// The errors shown beside a field (F2), for flat bodies and for fields inside a list (V8).
const MESSAGES = { name: "Enter a name", quantity: "Enter a whole number from 1 to 1,000,000", lines: "Add a line" };

const LINE: Spec = {
  quantity: { check: strictInt(1, 1_000_000) },
  description: {
    check: ((value) => {
      if (typeof value === "string" && value.length > 5) throw new Refusal("Keep it short");
      return text(value);
    }) as Check,
  },
};

/** The message beside each field of the 422 a read gives. */
function problems(spec: Spec, body: unknown): Record<string, string> {
  try {
    read(body, spec, MESSAGES);
  } catch (error) {
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(422);
    return (error as HttpError).fields!;
  }
  throw new Error("expected a refusal");
}

const withLines = (lines: unknown): Record<string, string> =>
  problems({ lines: { check: list("lines", LINE, MESSAGES, { max: 10, message: "Too many" }) } }, { lines });

describe("the message beside a field", () => {
  it("test_a_flat_bodys_keys_are_its_fields", () => {
    const spec: Spec = {
      name: { check: name("Enter a name") },
      q: {
        check: () => {
          throw new Refusal("Too long");
        },
      },
    };
    expect(problems(spec, { name: 5, q: "x" })).toEqual({ name: "Enter a name", q: "Too long" });
  });

  it("test_a_field_in_a_list_is_keyed_by_its_whole_place_and_takes_its_own_names_message", () => {
    const found = withLines([
      { quantity: 1, description: "a" },
      { quantity: 1, description: "a" },
      { quantity: "x", description: "a" },
    ]);
    expect(found).toEqual({ "lines.2.quantity": "Enter a whole number from 1 to 1,000,000" });
    expect(withLines([{ quantity: 1, description: 5 }])).toEqual({ "lines.0.description": "Check this field" });
  });

  it("test_a_list_item_thats_not_a_record_takes_the_lists_message", () => {
    expect(withLines([{ quantity: 1, description: "a" }, "not a record"])).toEqual({ "lines.1": "Add a line" });
  });

  it("test_a_check_of_its_own_gives_its_own_message_inside_a_list_too", () => {
    const line = { quantity: 1, description: "a" };
    expect(withLines([line, line, line, { quantity: 1, description: "far too long" }])).toEqual({
      "lines.3.description": "Keep it short",
    });
  });

  it("test_a_bad_body_as_a_whole_is_keyed_body", () => {
    expect(problems({ name: { check: name("Enter a name") } }, ["not a record"])).toEqual({ body: "Check this field" });
  });

  it("test_the_first_message_for_a_field_wins", () => {
    // A field has one message, whichever of its checks fails first.
    const spec: Spec = {
      name: {
        check: (value) => {
          name("Enter a name")(value);
          throw new Refusal("Other");
        },
      },
    };
    expect(problems(spec, { name: 5 })).toEqual({ name: "Enter a name" });
  });
});

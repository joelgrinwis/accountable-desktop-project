import { describe, expect, it } from "vitest";

import {
  DESIGNS,
  day,
  layOut,
  money,
  quantity,
  taxText,
  widthOf,
  wrap,
  type DocumentValues,
  type Item,
  type Page,
} from "../../../frontend/src/company/layout.js";
import layoutCases from "../../../shared/document-layout-cases.json" with { type: "json" };

// The layout: the shared cases, and what every layout keeps to.

type Case = { name: string; document: DocumentValues; pages: string[][] };
const CASES = layoutCases.cases as unknown as Case[];
const PAGE = DESIGNS.page;
const named = (name: string): DocumentValues => CASES.find((each) => each.name === name)!.document;
const SHORT = named("a short invoice in Classic");

/** WCAG's contrast of a #RRGGBB color against white. */
function contrastWithWhite(color: string): number {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const value = parseInt(color.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * red! + 0.7152 * green! + 0.0722 * blue! + 0.05);
}

const texts = (pages: Page[]) => pages.map((page) => page.flatMap((item) => (item.kind === "text" ? [item.text] : [])));
const allTexts = (name: string) => texts(layOut(named(name)));

function horizontalExtent(item: Item): [number, number] {
  if (item.kind !== "text") return [item.x, item.x + item.width];
  const width = widthOf(item.text, item.font, item.size);
  const start = { start: item.x, end: item.x - width, middle: item.x - width / 2 }[item.anchor ?? "start"];
  return [start, start + width];
}

describe("the layout", () => {
  it.each(CASES.map((each) => [each.name, each] as const))(
    "test_each_case_gives_its_lines_on_its_pages (%s)",
    (_name, each) => {
      expect(texts(layOut(each.document))).toEqual(each.pages);
    },
  );

  it.each(CASES.map((each) => [each.name, each] as const))(
    "test_every_item_stays_inside_the_pages_margins (%s)",
    (_name, each) => {
      for (const page of layOut(each.document)) {
        for (const item of page) {
          const [left, right] = horizontalExtent(item);
          if (item.kind === "block") {
            // A block may run to the paper's edge, as Banner's does.
            expect(left).toBeGreaterThanOrEqual(0);
            expect(right).toBeLessThanOrEqual(PAGE.width);
            expect(item.y + item.height).toBeLessThanOrEqual(PAGE.bottom);
          } else if (!("angle" in item && item.angle)) {
            expect(left).toBeGreaterThanOrEqual(PAGE.left);
            expect(right).toBeLessThanOrEqual(PAGE.right + 1e-9);
            expect(item.y <= PAGE.bottom || item.y === PAGE.footer.y, JSON.stringify(item)).toBe(true);
          }
        }
      }
    },
  );

  it("test_the_void_mark_is_on_every_page", () => {
    const pages = layOut({ ...named("100 lines over several pages"), mark: "void" });
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) {
      const marks = page.filter((item) => item.kind === "text" && item.angle);
      expect(marks).toHaveLength(1);
      const mark = marks[0]!;
      expect(mark).toMatchObject({ text: "VOID", opacity: 0.14, anchor: "middle" });
    }
  });

  it("test_100_lines_carry_on_with_their_headings_and_the_page_at_the_foot", () => {
    const pages = allTexts("100 lines over several pages");
    expect(pages).toHaveLength(5);
    pages.forEach((page, index) => {
      expect(page.at(-1)).toBe(`INV-0042, page ${index + 1} of 5`);
      const start = page.indexOf("Description");
      expect(page.slice(start, start + 4)).toEqual(["Description", "Qty", "Unit price", "Amount"]);
    });
    expect(pages[4]).toContain("Subtotal");
    expect(pages[3]).not.toContain("Subtotal");
  });

  it.each(["Classic", "Banner", "Ledger"])(
    "test_a_line_taller_than_a_page_carries_on_with_its_figures_beside_its_first_part (%s)",
    (design) => {
      // A description of up to 1,000 characters can run past a page, so it carries on to the next.
      const [first, second] = allTexts(`a line taller than a page, in ${design}`) as [string[], string[]];
      expect(first[first.indexOf("Hardware bundle") + 1]).toBe("Item 01");
      expect([...first, ...second].filter((text) => text.startsWith("Item "))).toEqual(
        Array.from({ length: 60 }, (_, index) => `Item ${String(index + 1).padStart(2, "0")}`),
      );
      expect(second.slice(0, 4)).toEqual(["Description", "Qty", "Unit price", "Amount"]);
      expect(second[4]!.startsWith("Item ")).toBe(true);
      expect([first, second].map((page) => page.filter((text) => text === "$2,500.00").length)).toEqual([1, 0]);
      expect(second[second.indexOf("Item 60") + 1]).toBe("Subtotal");
    },
  );

  it("test_totals_that_dont_fit_move_together_to_a_new_page_with_no_headings", () => {
    const last = allTexts("totals that don't fit after the last line move to a new page").at(-1)!;
    expect(last.slice(0, 2)).toEqual(["Subtotal", "$452.85"]);
    expect(last).not.toContain("Description");
  });

  const LOGOS = [
    { width: 600, height: 200 },
    { width: 100, height: 400 },
    { width: 2000, height: 1 },
  ];
  for (const design of ["classic", "banner", "ledger"] as const) {
    for (const logo of LOGOS) {
      it(`test_each_design_fits_the_logo_inside_2_by_0_75_inches_keeping_its_shape (${design}, ${logo.width}x${logo.height})`, () => {
        const placed = layOut({ ...SHORT, design, logo })[0]!.filter((item) => item.kind === "logo");
        expect(placed).toHaveLength(1);
        const { width, height } = placed[0] as { width: number; height: number };
        expect(width).toBeLessThanOrEqual(144);
        expect(height).toBeLessThanOrEqual(54);
        expect(Math.max(width / 144, height / 54)).toBeCloseTo(1, 6);
        expect(width / height).toBeCloseTo(logo.width / logo.height, 6);
      });
    }

    it(`test_with_no_logo_its_space_is_left_out (${design})`, () => {
      const withLogo = layOut({ ...SHORT, design })[0]!;
      const without = layOut({ ...SHORT, design, logo: null })[0]!;
      expect(without.filter((item) => item.kind === "logo")).toEqual([]);
      const topOf = (page: Page, text: string) => page.find((item) => item.kind === "text" && item.text === text)!.y;
      expect(topOf(without, "Plainsong Systems")).toBeLessThanOrEqual(topOf(withLogo, "Plainsong Systems"));
      if (design !== "ledger") {
        // The company's name stands where the logo was.
        const logo = withLogo.find((item) => item.kind === "logo") as { y: number; height: number };
        expect(topOf(without, "Plainsong Systems")).toBeLessThan(logo.y + logo.height);
      }
    });

    it(`test_the_accent_color_is_used_and_every_color_reads_on_white (${design})`, () => {
      const colors = new Set(
        layOut({ ...SHORT, design, accent: "#767676" })[0]!.flatMap((item) =>
          item.kind === "text" ? [item.color] : [],
        ),
      );
      expect(colors.has("#767676")).toBe(true);
      for (const color of colors)
        if (color !== "#FFFFFF") expect(contrastWithWhite(color), color).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("test_a_paid_overdue_or_void_invoice_has_its_mark_in_its_own_color", () => {
    const marks = [
      ["paid", "#047A5B"],
      ["overdue", "#D23E62"],
      ["void", "#5B6970"],
      ["draft", "#5B6970"],
    ] as const;
    for (const [mark, color] of marks) {
      const page = layOut({ ...SHORT, mark })[0]!;
      const shown = page.filter((item) => item.kind === "text" && item.text === mark.toUpperCase() && !item.angle);
      expect(shown).toHaveLength(1);
      expect((shown[0] as { color: string }).color).toBe(color);
    }
    const bare = layOut(SHORT)[0]!.filter(
      (item) => item.kind === "text" && ["PAID", "OVERDUE", "VOID"].includes(item.text),
    );
    expect(bare).toEqual([]);
  });

  it.each([
    ["one two three", 1000, ["one two three"]],
    // JetBrains Mono at 10pt is 6pt a character, so 42pt holds seven and 41.9 six.
    ["one two three", 42, ["one two", "three"]],
    ["one two three", 41.9, ["one", "two", "three"]],
    ["one   two", 1000, ["one   two"]],
    ["   indented", 1000, ["   indented"]],
    ["trailing   ", 1000, ["trailing"]],
    ["a\n\nb", 1000, ["a", "", "b"]],
    ["abcdefghij", 24, ["abcd", "efgh", "ij"]],
    ["ab abcdefghij", 24, ["ab", "abcd", "efgh", "ij"]],
    ["W", 1, ["W"]],
    ["", 100, [""]],
  ])("test_lines_break_at_spaces_and_a_long_word_between_characters (%j in %ipt)", (text, width, lines) => {
    expect(wrap(text, "mono", 10, width)).toEqual(lines);
  });

  it("test_figures_and_dates_are_written_as_invoices_write_them", () => {
    expect([0, 5, 4950, 125000, 10 ** 14].map(money)).toEqual([
      "$0.00",
      "$0.05",
      "$49.50",
      "$1,250.00",
      "$1,000,000,000,000.00",
    ]);
    expect([quantity(1000000), day("2026-01-05"), taxText(null, "8.875")]).toEqual([
      "1,000,000",
      "Jan 5, 2026",
      "Tax (8.875%)",
    ]);
  });
});

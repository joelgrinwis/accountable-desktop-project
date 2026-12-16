/** In the order every list, chart and legend shows the bill categories. */
export const CATEGORIES = ["software", "contractors", "travel", "office", "marketing", "other"] as const;
export type Category = (typeof CATEGORIES)[number];

/**
 * The number with its case taken out in any language, so "INV-0042" clashes with "inv-0042" from the same
 * supplier, and normalized, so an accented letter typed as one character clashes with the same letter
 * typed as a letter and an accent.
 */
export function billNumberKey(number: string): string {
  return number.toLocaleUpperCase("en-US").toLowerCase().normalize("NFC");
}

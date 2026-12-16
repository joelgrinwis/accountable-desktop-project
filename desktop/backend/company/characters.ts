import { DOCUMENT_CHARACTERS } from "./document-characters.js";

const SHOWN = new Set([...DOCUMENT_CHARACTERS, "\n"]);

/** The characters in the text that invoices can't show, each once, in the order they come. */
export function unprintable(text: string | null | undefined): string[] {
  const found: string[] = [];
  for (const character of text ?? "") if (!SHOWN.has(character) && !found.includes(character)) found.push(character);
  return found;
}

/** The text with each character the fonts can't draw left out. */
export function printable(text: string | null): string | null {
  return text === null ? null : [...text].filter((character) => SHOWN.has(character)).join("");
}

function named(character: string): string {
  if (character === "\t") return "a tab";
  if (/^\p{Z}$/u.test(character)) return "an unusual space";
  if (/^\p{C}$/u.test(character)) return "an invisible character";
  return `"${character}"`;
}

function nameAll(characters: string[]): string {
  const names = [...new Set(characters.map(named))];
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

export function fieldMessage(characters: string[]): string {
  return `Invoices can't show ${nameAll(characters)}. Take ${characters.length === 1 ? "it" : "them"} out to save`;
}

export function lineNameMessage(characters: string[]): string {
  return `Invoices can't show ${nameAll(characters)}. Remove this line, rename the product and add it again`;
}

export function companyMessage(field: string, characters: string[]): string {
  return `The ${field} in Company settings has ${nameAll(characters)}, which invoices can't show. Change it there before issuing.`;
}

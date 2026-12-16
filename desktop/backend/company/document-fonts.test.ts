import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as fontkit from "fontkit";
import { describe, expect, it } from "vitest";

import { fieldMessage, lineNameMessage, companyMessage, unprintable } from "./characters.js";
import fontsJson from "../../../shared/document-fonts.json" with { type: "json" };

// shared/document-fonts.json against the font files, and the characters invoices can show.

const FOLDER = path.resolve(fileURLToPath(import.meta.url), "../../fonts");
const FILES: Record<string, string> = {
  sans: "InstrumentSans-Regular.ttf",
  sans_semibold: "InstrumentSans-SemiBold.ttf",
  serif: "InstrumentSerif-Regular.ttf",
  mono: "JetBrainsMono-Regular.ttf",
  mono_medium: "JetBrainsMono-Medium.ttf",
};

const open = (name: string) => fontkit.openSync(path.join(FOLDER, name)) as fontkit.Font;
/** Control, format and unassigned characters draw nothing, so none counts as one a font can show. */
const drawable = (character: string) => !/^\p{C}$/u.test(character);

/** What the JSON holds: the characters every font has, and each font's units per em and its width for each of them. */
function describeFonts() {
  const read = Object.fromEntries(Object.entries(FILES).map(([key, name]) => [key, open(name)]));
  const sets = Object.values(read).map((font) => new Set(font.characterSet));
  const shown = [...sets[0]!].filter((code) => sets.every((set) => set.has(code))).sort((a, b) => a - b);
  const characters = shown.map((code) => String.fromCodePoint(code)).filter(drawable);
  return {
    characters: characters.join(""),
    fonts: Object.fromEntries(
      Object.entries(read).map(([key, font]) => [
        key,
        {
          file: FILES[key],
          units_per_em: font.unitsPerEm,
          widths: Object.fromEntries(
            characters.map((character) => [
              character,
              Math.trunc(font.glyphForCodePoint(character.codePointAt(0)!).advanceWidth),
            ]),
          ),
        },
      ]),
    ),
  };
}

describe("the fonts", () => {
  it("test_the_json_is_what_the_font_files_give", () => {
    expect(describeFonts()).toEqual(fontsJson);
  });

  it("test_each_font_file_is_there_with_its_licence", () => {
    for (const name of Object.values(FILES)) expect(existsSync(path.join(FOLDER, name)), name).toBe(true);
    for (const family of ["InstrumentSans", "InstrumentSerif", "JetBrainsMono"]) {
      const licence = readFileSync(path.join(FOLDER, `${family}-OFL.txt`), "utf8");
      expect(licence, family).toContain("SIL OPEN FONT LICENSE Version 1.1");
    }
  });

  it("test_every_font_has_a_width_for_every_character_shown", () => {
    for (const [key, font] of Object.entries(fontsJson.fonts)) {
      expect(new Set(Object.keys(font.widths)), key).toEqual(new Set([...fontsJson.characters]));
      expect(font.units_per_em, key).toBe(1000);
    }
    const mono = Object.entries(fontsJson.fonts).filter(([key]) => key.startsWith("mono"));
    expect(new Set(mono.map(([, font]) => (font.widths as Record<string, number>)["0"]))).toEqual(new Set([600]));
  });
});

describe("the characters invoices can show", () => {
  const SHOWN = [
    ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    ..."abcxyz",
    ..."0123456789",
    ..."éÉñÑüßçøåŁłğşČž",
    ..."$€©®™£–—“”‘’…&<>%",
    " ",
  ];
  it.each(SHOWN)("test_letters_with_their_accents_digits_and_common_symbols_are_shown (%j)", (character) => {
    expect(unprintable(character)).toEqual([]);
  });

  it.each(["\u{1f600}", "漢", "ي", "\t", "\r", "\u200b", "\u2003", "\x07"])(
    "test_emoji_other_scripts_and_controls_arent (%j)",
    (character) => {
      expect(unprintable(character)).toEqual([character]);
    },
  );

  it("test_a_line_break_is_fine", () => {
    expect(unprintable("Harbor & Pine\nAttn: Sam")).toEqual([]);
  });

  it("test_each_character_is_named_once_in_the_order_it_comes", () => {
    const found = unprintable("漢 Acme \u{1f600} 漢\t ي\t");
    expect(found).toEqual(["漢", "\u{1f600}", "\t", "ي"]);
    expect(fieldMessage(found)).toBe('Invoices can\'t show "漢", "\u{1f600}", a tab and "ي". Take them out to save');
  });

  it("test_the_messages", () => {
    expect(fieldMessage(["漢"])).toBe('Invoices can\'t show "漢". Take it out to save');
    expect(lineNameMessage(["漢"])).toBe(
      'Invoices can\'t show "漢". Remove this line, rename the product and add it again',
    );
    expect(companyMessage("address", ["漢"])).toBe(
      'The address in Company settings has "漢", which invoices can\'t show. Change it there before issuing.',
    );
  });

  it("test_characters_no_one_can_see_get_a_name_and_one_name_for_several", () => {
    expect(fieldMessage(["\u200b", "\u200c"])).toContain("an invisible character.");
    expect(fieldMessage(["\u2003"])).toContain("an unusual space.");
  });
});

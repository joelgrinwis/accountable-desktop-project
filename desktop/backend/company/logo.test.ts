import { describe, expect, it } from "vitest";

import { check, MAX_BYTES, NOT_AN_IMAGE, TOO_BIG, TOO_MANY_PIXELS } from "./logo.js";
import { PICTURES } from "./pictures.js";

const picture = (name: string) => Buffer.from(PICTURES[name] as string, "base64");

function refusal(data: Buffer): unknown {
  try {
    check(data);
  } catch (error) {
    return (error as { fields?: { logo?: string } }).fields?.logo;
  }
  throw new Error("The logo was accepted");
}

/** A small, real PNG whose header says it's this size, as a decompression bomb's would. */
function claiming(width: number, height: number): Buffer {
  const real = picture("png1");
  const chunk = Buffer.concat([Buffer.from("IHDR"), Buffer.alloc(8), real.subarray(24, 29)]);
  chunk.writeUInt32BE(width, 4);
  chunk.writeUInt32BE(height, 8);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(chunk));
  return Buffer.concat([real.subarray(0, 12), chunk, crc, real.subarray(33)]);
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

describe("logo", () => {
  for (const [name, mediaType, width, height] of [
    ["png600x200", "image/png", 600, 200],
    ["jpeg300x120", "image/jpeg", 300, 120],
    ["rgba40", "image/png", 40, 40],
    ["png2000", "image/png", 2000, 2000],
    ["jpeg1x2000", "image/jpeg", 1, 2000],
  ] as const) {
    it(`test_a_png_and_a_jpeg_are_kept_with_what_pillow_found (${name})`, () => {
      expect(check(picture(name))).toEqual({ media_type: mediaType, width, height });
    });
  }

  it("test_a_text_file_named_logo_png_is_refused", () => {
    expect(refusal(Buffer.from("This is not a picture, whatever its name says.\n"))).toBe(NOT_AN_IMAGE);
  });

  it("test_an_svg_is_refused", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>';
    expect(refusal(Buffer.from(svg))).toBe(NOT_AN_IMAGE);
  });

  for (const kind of ["gif", "webp", "bmp", "tiff"]) {
    it(`test_other_image_formats_are_refused (${kind})`, () => {
      expect(refusal(picture(kind))).toBe(NOT_AN_IMAGE);
    });
  }

  it("test_a_file_of_1_mb_and_a_byte_is_refused", () => {
    expect(refusal(Buffer.concat([Buffer.from("\x89PNG", "latin1"), Buffer.alloc(MAX_BYTES - 3)]))).toBe(TOO_BIG);
  });

  it("test_a_png_wider_or_taller_than_2000_pixels_is_refused", () => {
    expect(refusal(picture("png2001x1"))).toBe(TOO_MANY_PIXELS);
    expect(refusal(picture("jpeg1x2001"))).toBe(TOO_MANY_PIXELS);
  });

  it("test_a_small_png_claiming_20000_by_20000_is_refused_before_its_unpacked", () => {
    const bomb = claiming(20_000, 20_000);
    expect(bomb.length).toBeLessThan(100);
    expect(refusal(bomb)).toBe(TOO_MANY_PIXELS);
  });

  it("test_a_small_png_claiming_2001_wide_is_refused_from_its_header", () => {
    expect(refusal(claiming(2001, 1))).toBe(TOO_MANY_PIXELS);
  });

  for (const kind of ["png300", "jpeg300"]) {
    it(`test_a_truncated_file_is_refused (${kind})`, () => {
      const whole = picture(kind);
      expect(refusal(whole.subarray(0, Math.floor(whole.length / 2)))).toBe(NOT_AN_IMAGE);
    });
  }

  it("test_an_empty_file_is_refused", () => {
    expect(refusal(Buffer.alloc(0))).toBe(NOT_AN_IMAGE);
  });
});

import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { invalid } from "../common.js";

export const MAX_BYTES = 1024 * 1024;
export const MAX_SIDE = 2000;
export const NOT_AN_IMAGE = "Choose a PNG or JPEG image";
export const TOO_BIG = "Choose an image of 1 MB or less";
export const TOO_MANY_PIXELS = "Choose an image no more than 2,000 pixels wide or tall";

export type CheckedLogo = { media_type: string; width: number; height: number };

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const refused = (message: string) => invalid({ logo: message });

let crcTable: Uint32Array | undefined;
function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Reads a PNG's size from its header, then walks every chunk, checking each CRC and the compressed data. */
function checkPng(data: Buffer): CheckedLogo {
  if (data.length < 33 || data.toString("ascii", 12, 16) !== "IHDR") throw new Error("bad png");
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  if (!(width >= 1 && width <= MAX_SIDE && height >= 1 && height <= MAX_SIDE)) throw refused(TOO_MANY_PIXELS);
  let offset = 8;
  const idat: Buffer[] = [];
  let ended = false;
  while (offset + 12 <= data.length && !ended) {
    const size = data.readUInt32BE(offset);
    const type = data.toString("ascii", offset + 4, offset + 8);
    const end = offset + 8 + size;
    if (end + 4 > data.length) throw new Error("truncated");
    if (crc32(data.subarray(offset + 4, end)) !== data.readUInt32BE(end)) throw new Error("bad crc");
    if (type === "IDAT") idat.push(data.subarray(offset + 8, end));
    if (type === "IEND") ended = true;
    offset = end + 4;
  }
  if (!ended || idat.length === 0) throw new Error("incomplete");
  inflateSync(Buffer.concat(idat));
  return { media_type: "image/png", width, height };
}

const isRestart = (marker: number): boolean => marker >= 0xd0 && marker <= 0xd7;
const isFrameHeader = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

/** The entropy-coded data after a scan header runs to the next marker that isn't a restart or a stuffed byte. */
function skipScan(data: Buffer, from: number): number {
  let offset = from;
  while (offset + 1 < data.length) {
    const marker = data[offset + 1]!;
    if (data[offset] === 0xff && marker !== 0x00 && !isRestart(marker)) break;
    offset++;
  }
  return offset;
}

type JpegWalk = { size?: [number, number]; scanned: boolean };

/** One marker segment: its frame size if it has one, and where the next marker starts. */
function walkSegment(data: Buffer, offset: number, walk: JpegWalk): number {
  const marker = data[offset + 1]!;
  if (marker === 0xff) return offset + 1;
  if (isRestart(marker)) return offset + 2;
  const length = data.readUInt16BE(offset + 2);
  if (length < 2 || offset + 2 + length > data.length) throw new Error("truncated");
  if (isFrameHeader(marker)) walk.size = [data.readUInt16BE(offset + 7), data.readUInt16BE(offset + 5)];
  if (marker !== 0xda) return offset + 2 + length;
  walk.scanned = true;
  return skipScan(data, offset + 2 + length);
}

/** Reads a JPEG's size from its frame header and walks its markers to the end of the image. */
function checkJpeg(data: Buffer): CheckedLogo {
  const walk: JpegWalk = { scanned: false };
  let offset = 2;
  while (offset + 4 <= data.length && data[offset + 1] !== 0xd9) {
    if (data[offset] !== 0xff) throw new Error("bad marker");
    offset = walkSegment(data, offset, walk);
  }
  const complete = walk.scanned && data.at(-2) === 0xff && data.at(-1) === 0xd9;
  if (!walk.size || !complete) throw new Error("incomplete");
  const [width, height] = walk.size;
  if (!(width >= 1 && width <= MAX_SIDE && height >= 1 && height <= MAX_SIDE)) throw refused(TOO_MANY_PIXELS);
  return { media_type: "image/jpeg", width, height };
}

/** The logo's type and size, or a 422 with the message beside Logo. Never trusts a name or a type the browser gave. */
export function check(data: Buffer): CheckedLogo {
  if (data.length > MAX_BYTES) throw refused(TOO_BIG);
  try {
    if (data.subarray(0, 8).equals(PNG)) return checkPng(data);
    if (data[0] === 0xff && data[1] === 0xd8) return checkJpeg(data);
  } catch (error) {
    if (error instanceof Error && "status" in error) throw error;
  }
  throw refused(NOT_AN_IMAGE);
}

export const same = (a: Uint8Array | null, b: Uint8Array | null): boolean =>
  a !== null && b !== null && createHash("sha1").update(a).digest("hex") === createHash("sha1").update(b).digest("hex");

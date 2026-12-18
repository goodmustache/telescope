import { RELEASE_DATE } from "./schema.ts";
import type { ReleasePin } from "./types.ts";

/** An inclusive range of code points. */
export type CodePointRange = readonly [number, number];

/**
 * Unicode 16.0.0's General_Category Cf code points, from UnicodeData.txt 16.0.0, as ranges. The table is fixed
 * rather than `\p{Cf}` so that every JavaScript engine, whatever its Unicode version, accepts the same text.
 */
export const FORMAT_CHARACTERS: readonly CodePointRange[] = [
  [0x00ad, 0x00ad],
  [0x0600, 0x0605],
  [0x061c, 0x061c],
  [0x06dd, 0x06dd],
  [0x070f, 0x070f],
  [0x0890, 0x0891],
  [0x08e2, 0x08e2],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2064],
  [0x2066, 0x206f],
  [0xfeff, 0xfeff],
  [0xfff9, 0xfffb],
  [0x110bd, 0x110bd],
  [0x110cd, 0x110cd],
  [0x13430, 0x1343f],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0001, 0xe0001],
  [0xe0020, 0xe007f],
];

/** The format characters text may hold: ZWNJ and ZWJ (Persian and Indic names, emoji) and the tag characters (flags). */
export const ALLOWED_FORMAT: readonly CodePointRange[] = [
  [0x200c, 0x200d],
  [0xe0020, 0xe007f],
];

/** Unicode's White_Space property, which text must not start or end with. */
export const WHITE_SPACE: readonly CodePointRange[] = [
  [0x0009, 0x000d],
  [0x0020, 0x0020],
  [0x0085, 0x0085],
  [0x00a0, 0x00a0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
];

const inRanges = (point: number, ranges: readonly CodePointRange[]): boolean =>
  ranges.some(([lo, hi]) => point >= lo && point <= hi);

/** What makes `point` unfit for text, or undefined when it is fit. */
function badCodePoint(point: number, multiline: boolean): string | undefined {
  if (point === 0x0a) return multiline ? undefined : "a line break";
  if (point < 0x20 || (point >= 0x7f && point <= 0x9f))
    return "a control character";
  if (point < 0xad) return undefined;
  if (point >= 0xd800 && point <= 0xdfff) return "a lone surrogate";
  if (point === 0x2028 || point === 0x2029)
    return "a line or paragraph separator";
  if (inRanges(point, FORMAT_CHARACTERS) && !inRanges(point, ALLOWED_FORMAT)) {
    return "an invisible format character";
  }
  if ((point >= 0xfdd0 && point <= 0xfdef) || (point & 0xfffe) === 0xfffe)
    return "a noncharacter";
  return undefined;
}

/** `value` written for a problem message: as JSON, or by its kind for a list or an object. */
export function quote(value: unknown): string {
  if (Array.isArray(value)) return "a list";
  if (typeof value === "number" && !Number.isFinite(value))
    return String(value);
  if (
    value === null ||
    ["string", "number", "boolean"].includes(typeof value)
  ) {
    return JSON.stringify(value);
  }
  return typeof value === "object" ? "an object" : typeof value;
}

/** `U+XXXX` for a code point. */
const codePointName = (point: number): string =>
  `U+${point.toString(16).toUpperCase().padStart(4, "0")}`;

/**
 * Checks text: a name, a lore topic or a `details` value (CHAR-005). Returns the problem's message, or undefined
 * when `value` is fit. Length counts code points, so an astral character counts once.
 */
export function checkText(
  value: unknown,
  opts: { readonly max: number; readonly multiline: boolean },
): string | undefined {
  if (typeof value !== "string")
    return `must be a string (got ${quote(value)})`;
  if (value === "") return "must not be empty";
  let count = 0;
  let bad: string | undefined;
  for (const ch of value) {
    count++;
    if (bad !== undefined) continue;
    const point = ch.codePointAt(0) ?? 0;
    const what = badCodePoint(point, opts.multiline);
    if (what !== undefined)
      bad = `must not contain ${codePointName(point)} (${what})`;
  }
  if (count > opts.max)
    return `must be at most ${opts.max} code points (got ${count})`;
  if (bad !== undefined) return bad;
  const first = value.codePointAt(0) ?? 0;
  const last = value.codePointAt(value.length - 1) ?? 0;
  if (inRanges(first, WHITE_SPACE) || inRanges(last, WHITE_SPACE)) {
    return "must not start or end with whitespace";
  }
  return undefined;
}

/** A pin's text, `sourceId@releaseDate`, split at the last `@`; undefined when it is not a pin (CHAR-002). */
export function parsePin(s: unknown): ReleasePin | undefined {
  if (typeof s !== "string") return undefined;
  const at = s.lastIndexOf("@");
  if (at <= 0) return undefined;
  const releaseDate = s.slice(at + 1);
  return RELEASE_DATE.test(releaseDate)
    ? { sourceId: s.slice(0, at), releaseDate }
    : undefined;
}

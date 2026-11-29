/**
 * The pure layer behind the base converter panel: parse and format an
 * arbitrary-size integer in any positional base, two's complement views at a
 * fixed width, and the bit-level facts the bit grid shows. BigInt throughout.
 *
 * `index.ts` keeps the tool contract (`run()`); this module is what the
 * bespoke panel calls directly, so every row can be edited on its own.
 */

export interface BaseSpec {
  id: string;
  label: string;
  radix: number;
  /** One character per digit value, in order. */
  alphabet: string;
  /** Letters are folded to this alphabet's case before lookup. */
  caseInsensitive: boolean;
  /** Literal prefix accepted on input and optionally written on output. */
  prefix?: string;
  /** Digits per group when grouping is on. */
  group?: number;
}

const DIGITS36 = "0123456789abcdefghijklmnopqrstuvwxyz";
/** 0-9, A-Z, a-z: the common base 62 order. */
const DIGITS62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export const BASES: BaseSpec[] = [
  {
    id: "bin",
    label: "Binary",
    radix: 2,
    alphabet: "01",
    caseInsensitive: true,
    prefix: "0b",
    group: 4,
  },
  {
    id: "oct",
    label: "Octal",
    radix: 8,
    alphabet: "01234567",
    caseInsensitive: true,
    prefix: "0o",
    group: 3,
  },
  {
    id: "dec",
    label: "Decimal",
    radix: 10,
    alphabet: "0123456789",
    caseInsensitive: true,
    group: 3,
  },
  {
    id: "hex",
    label: "Hexadecimal",
    radix: 16,
    alphabet: "0123456789abcdef",
    caseInsensitive: true,
    prefix: "0x",
    group: 2,
  },
  { id: "b32", label: "Base 32", radix: 32, alphabet: BASE32, caseInsensitive: true },
  { id: "b36", label: "Base 36", radix: 36, alphabet: DIGITS36, caseInsensitive: true },
  { id: "b58", label: "Base 58", radix: 58, alphabet: BASE58, caseInsensitive: false },
  { id: "b64", label: "Base 64", radix: 64, alphabet: BASE64, caseInsensitive: false },
];

/** A custom radix from 2 to 62. Up to 36 it is case-insensitive, like `parseInt`. */
export function customBase(radix: number): BaseSpec {
  const r = Math.min(62, Math.max(2, Math.floor(Number.isFinite(radix) ? radix : 10)));
  return r <= 36
    ? {
        id: "custom",
        label: `Base ${r}`,
        radix: r,
        alphabet: DIGITS36.slice(0, r),
        caseInsensitive: true,
      }
    : {
        id: "custom",
        label: `Base ${r}`,
        radix: r,
        alphabet: DIGITS62.slice(0, r),
        caseInsensitive: false,
      };
}

export type ParseResult =
  { ok: true; value: bigint } | { ok: false; message: string; fix: string; position?: number };

/** A short description of the digits a base accepts, for error hints. */
export function digitHint(spec: BaseSpec): string {
  if (spec.radix <= 10) return `digits 0 to ${spec.radix - 1}`;
  if (spec.radix <= 36 && spec.caseInsensitive && spec.alphabet === DIGITS36.slice(0, spec.radix))
    return `digits 0 to 9 and letters a to ${spec.alphabet[spec.radix - 1]}`;
  return `the characters ${spec.alphabet}`;
}

/**
 * Parses text in one base. Accepts a leading sign, the base's own prefix, and
 * the separators people paste (spaces, underscores, and commas where a comma
 * is not itself a digit). Reports the first bad character with its 1-based
 * position in the original text.
 */
export function parseInBase(raw: string, spec: BaseSpec): ParseResult {
  const text = raw.trim();
  if (text === "") return { ok: false, message: "Enter a number.", fix: `Use ${digitHint(spec)}.` };

  const lead = raw.length - raw.trimStart().length;
  let i = 0;
  let negative = false;
  if (text[0] === "-" || text[0] === "+") {
    negative = text[0] === "-";
    i = 1;
  }
  if (spec.prefix && text.slice(i, i + 2).toLowerCase() === spec.prefix) i += 2;

  const lookup = new Map<string, number>();
  for (let d = 0; d < spec.alphabet.length; d++) lookup.set(spec.alphabet[d]!, d);
  const lower = spec.alphabet === spec.alphabet.toLowerCase();

  const big = BigInt(spec.radix);
  let value = 0n;
  let digits = 0;
  for (; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === " " || ch === "_" || ch.charCodeAt(0) === 0xa0 || (ch === "," && !lookup.has(",")))
      continue;
    const folded = spec.caseInsensitive ? (lower ? ch.toLowerCase() : ch.toUpperCase()) : ch;
    const digit = lookup.get(folded);
    if (digit === undefined) {
      return {
        ok: false,
        message: `"${ch}" at position ${lead + i + 1} is not a ${spec.label.toLowerCase()} digit.`,
        fix: `${spec.label} uses ${digitHint(spec)}.`,
        position: lead + i + 1,
      };
    }
    value = value * big + BigInt(digit);
    digits++;
  }
  if (digits === 0)
    return { ok: false, message: "Enter at least one digit.", fix: `Use ${digitHint(spec)}.` };
  return { ok: true, value: negative ? -value : value };
}

export interface FormatOptions {
  /** Insert a space (a comma for decimal) between digit groups. */
  group?: boolean;
  /** Write the base's 0x / 0b / 0o prefix. */
  prefix?: boolean;
  /** Uppercase digits, for case-insensitive bases written in lowercase. */
  uppercase?: boolean;
  /** Left pad with zero digits to this many digits (two's complement views). */
  minDigits?: number;
}

function toDigits(abs: bigint, spec: BaseSpec): string {
  if (abs === 0n) return spec.alphabet[0]!;
  const big = BigInt(spec.radix);
  let out = "";
  let rest = abs;
  while (rest > 0n) {
    out = spec.alphabet[Number(rest % big)]! + out;
    rest /= big;
  }
  return out;
}

function groupDigits(digits: string, size: number, separator: string): string {
  const parts: string[] = [];
  for (let end = digits.length; end > 0; end -= size)
    parts.unshift(digits.slice(Math.max(0, end - size), end));
  return parts.join(separator);
}

export function formatInBase(value: bigint, spec: BaseSpec, options: FormatOptions = {}): string {
  const negative = value < 0n;
  let digits = toDigits(negative ? -value : value, spec);
  if (options.minDigits && digits.length < options.minDigits)
    digits = spec.alphabet[0]!.repeat(options.minDigits - digits.length) + digits;
  if (options.uppercase && spec.caseInsensitive) digits = digits.toUpperCase();
  if (options.group && spec.group) {
    // Binary groups read best when every nibble is full.
    if (spec.radix === 2 && digits.length % spec.group !== 0)
      digits = "0".repeat(spec.group - (digits.length % spec.group)) + digits;
    digits = groupDigits(digits, spec.group, spec.radix === 10 ? "," : " ");
  }
  return `${negative ? "-" : ""}${options.prefix && spec.prefix ? spec.prefix : ""}${digits}`;
}

/**
 * When text fails in one base, names the smallest standard base that would
 * accept it, so the panel can offer "read as hex" instead of a bare error.
 */
export function suggestBase(raw: string, failed: BaseSpec): BaseSpec | null {
  for (const spec of BASES) {
    if (spec.radix <= failed.radix || spec.radix > 36) continue;
    if (parseInBase(raw, spec).ok) return spec;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* fixed width                                                         */
/* ------------------------------------------------------------------ */

export const WIDTHS = [8, 16, 32, 64] as const;

/** Bits needed for the magnitude (1 for zero). */
export function bitLength(value: bigint): number {
  const abs = value < 0n ? -value : value;
  return abs === 0n ? 1 : abs.toString(2).length;
}

/**
 * Bits a value needs to be stored: the plain bit length for a non-negative
 * number, and the two's complement size, sign bit included, for a negative one
 * (so -128 needs 8 and -129 needs 9).
 */
export function bitsNeeded(value: bigint): number {
  if (value >= 0n) return bitLength(value);
  const inverted = -value - 1n;
  return inverted === 0n ? 1 : inverted.toString(2).length + 1;
}

/** Whether a value is representable at a width, as unsigned or as two's complement. */
export function fitsWidth(value: bigint, bits: number): boolean {
  const b = BigInt(bits);
  return value >= -(1n << (b - 1n)) && value < 1n << b;
}

/** The unsigned bit pattern of a value at a width (two's complement for negatives). */
export function toPattern(value: bigint, bits: number): bigint {
  return BigInt.asUintN(bits, value);
}

/** Reads a bit pattern as a signed two's complement number. */
export function toSigned(pattern: bigint, bits: number): bigint {
  return BigInt.asIntN(bits, pattern);
}

/** The smallest standard width that holds a non-negative value, or null past 64 bits. */
export function naturalWidth(value: bigint): number | null {
  if (value < 0n) return null;
  for (const width of WIDTHS) if (value < 1n << BigInt(width)) return width;
  return null;
}

export function toggleBit(pattern: bigint, bit: number): bigint {
  return pattern ^ (1n << BigInt(bit));
}

export interface BitFacts {
  popcount: number;
  leadingZeros: number;
  trailingZeros: number;
  /** Big-endian bytes of the pattern. */
  bytes: number[];
  /** The pattern with its byte order reversed. */
  swapped: bigint;
  /** The bytes as text: printable ASCII as is, everything else as a dot. */
  ascii: string;
  /** The bytes decoded as UTF-8, or null when they are not valid UTF-8 text. */
  utf8: string | null;
}

function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** The bytes as UTF-8 text, or null when they are not valid, printable UTF-8. */
function decodeUtf8(bytes: number[]): string | null {
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes));
    return hasControl(decoded) ? null : decoded;
  } catch {
    return null;
  }
}

export function bitFacts(pattern: bigint, bits: number): BitFacts {
  const binary = pattern.toString(2).padStart(bits, "0");
  let popcount = 0;
  for (const ch of binary) if (ch === "1") popcount++;
  const firstOne = binary.indexOf("1");
  const lastOne = binary.lastIndexOf("1");

  const bytes: number[] = [];
  for (let shift = bits - 8; shift >= 0; shift -= 8)
    bytes.push(Number((pattern >> BigInt(shift)) & 0xffn));

  let swapped = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) swapped = (swapped << 8n) | BigInt(bytes[i]!);

  const ascii = bytes.map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ".")).join("");

  // Leading zero bytes are padding, not text.
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start++;
  const utf8 = decodeUtf8(bytes.slice(start));

  return {
    popcount,
    leadingZeros: firstOne === -1 ? bits : firstOne,
    trailingZeros: lastOne === -1 ? bits : bits - 1 - lastOne,
    bytes,
    swapped,
    ascii,
    utf8,
  };
}

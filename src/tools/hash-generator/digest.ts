/**
 * Pure helpers around digests: rendering raw digest bytes in the encoding the
 * visitor asked for, reading a pasted "expected" hash in whatever shape it was
 * published in, comparing it against what was computed, and writing a
 * `sha256sum` style checksum list.
 */
import { getAlgorithm, identifyByLength, type HashAlgorithm } from "./algorithms";

export type DigestEncoding = "hex" | "HEX" | "base64";

export const DIGEST_ENCODINGS: DigestEncoding[] = ["hex", "HEX", "base64"];

const HEX_CHARS = "0123456789abcdef";
const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += HEX_CHARS[byte >> 4]! + HEX_CHARS[byte & 15]!;
  return out;
}

/** Decodes an even length hex string. Returns null for anything else. */
export function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64_CHARS[a >> 2]!;
    out += B64_CHARS[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
    out += b === undefined ? "=" : B64_CHARS[((b & 15) << 2) | ((c ?? 0) >> 6)]!;
    out += c === undefined ? "=" : B64_CHARS[c & 63]!;
  }
  return out;
}

/**
 * Decodes standard or URL safe base64, padded or not. Returns null when the
 * text is not base64 at all.
 */
export function base64ToBytes(text: string): Uint8Array | null {
  const clean = text.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (clean.length === 0 || clean.length % 4 === 1 || !/^[A-Za-z0-9+/]*$/.test(clean)) return null;
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (const char of clean) {
    buffer = (buffer << 6) | B64_CHARS.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[index++] = (buffer >> bits) & 0xff;
    }
  }
  return out;
}

export function formatDigest(bytes: Uint8Array, encoding: DigestEncoding): string {
  if (encoding === "base64") return bytesToBase64(bytes);
  const hex = bytesToHex(bytes);
  return encoding === "HEX" ? hex.toUpperCase() : hex;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/* ---------------------------------------------------------------- */
/* reading an expected hash                                          */
/* ---------------------------------------------------------------- */

export interface ParsedExpected {
  bytes: Uint8Array;
  /** How the pasted value was written. */
  form: "hex" | "base64";
}

/** A digest shorter than this is not worth guessing at (CRC32 is 4 bytes). */
const MIN_DIGEST_BYTES = 4;

/** `sha256:`, `sha256-`, `SHA-256=`, as used by SRI, Docker and package locks. */
const ALGORITHM_PREFIX = /^[A-Za-z][A-Za-z0-9-]{1,14}[:=-]\s*/;

/**
 * Reads a published hash in the shapes people actually paste:
 *
 *   - plain hex in either case, with an optional 0x prefix
 *   - hex fingerprints split by colons or spaces (`AA:BB:CC`)
 *   - a `sha256sum` line (`<hex>  file.iso`) or a BSD line (`SHA256 (f) = <hex>`)
 *   - an algorithm prefix (`sha256:<hex>`) or an SRI value (`sha256-<base64>`)
 *   - bare base64
 *
 * Hex wins over base64 when a value could be read as both, because a hex
 * digest is by far the common case and every hex string is also valid base64.
 * Returns null when nothing digest shaped can be found.
 */
export function parseExpected(raw: string): ParsedExpected | null {
  const text = raw.trim();
  if (!text) return null;

  const joined = text.replace(/^0x/i, "").replace(/[\s:]/g, "");
  const whole = hexToBytes(joined);
  if (whole && whole.length >= MIN_DIGEST_BYTES) return { bytes: whole, form: "hex" };

  // A checksum line or a BSD line: take the longest hex run on the first line.
  const firstLine = text.split(/\r?\n/)[0]!;
  let best: Uint8Array | null = null;
  for (const token of firstLine.split(/[\s=():,;]+/)) {
    const bytes = hexToBytes(token.replace(/^0x/i, "").replace(/^\*/, ""));
    if (bytes && bytes.length >= MIN_DIGEST_BYTES && bytes.length > (best?.length ?? 0)) {
      best = bytes;
    }
  }
  if (best) return { bytes: best, form: "hex" };

  const unprefixed = text.replace(ALGORITHM_PREFIX, "");
  for (const candidate of [unprefixed, text]) {
    if (/\s/.test(candidate)) continue;
    const bytes = base64ToBytes(candidate);
    if (bytes && bytes.length >= MIN_DIGEST_BYTES) return { bytes, form: "base64" };
  }
  return null;
}

/* ---------------------------------------------------------------- */
/* comparing                                                         */
/* ---------------------------------------------------------------- */

/** One computed digest offered for comparison. */
export interface ComputedDigest {
  /** Algorithm id from the catalog. */
  algorithm: string;
  bytes: Uint8Array;
  /** File name, or undefined for the text box. */
  source?: string;
}

export type CompareResult =
  | { status: "empty" }
  | { status: "invalid" }
  | {
      status: "match";
      /** Every computed digest equal to the expected value. */
      matches: ComputedDigest[];
    }
  | {
      status: "mismatch";
      /** Algorithms whose digest size fits the pasted value, most common first. */
      likely: HashAlgorithm[];
      /** Those of `likely` that were computed (and so definitely differ). */
      compared: HashAlgorithm[];
      /** Those of `likely` that were not computed, so a match is still possible. */
      notComputed: HashAlgorithm[];
    };

/**
 * Compares a pasted hash against everything computed. The algorithm is never
 * asked for: a match names the algorithm (and file) it matched, and a miss
 * says which algorithms the value's length fits and whether any of those were
 * left unselected, since "no match" is misleading when the right algorithm
 * simply was not run.
 */
export function compareExpected(raw: string, computed: readonly ComputedDigest[]): CompareResult {
  if (!raw.trim()) return { status: "empty" };
  const expected = parseExpected(raw);
  if (!expected) return { status: "invalid" };

  const matches = computed.filter((digest) => bytesEqual(digest.bytes, expected.bytes));
  if (matches.length > 0) return { status: "match", matches };

  const likely = identifyByLength(expected.bytes.length);
  const ran = new Set(computed.map((digest) => digest.algorithm));
  return {
    status: "mismatch",
    likely,
    compared: likely.filter((algorithm) => ran.has(algorithm.id)),
    notComputed: likely.filter((algorithm) => !ran.has(algorithm.id)),
  };
}

/* ---------------------------------------------------------------- */
/* checksum lists                                                    */
/* ---------------------------------------------------------------- */

export interface ChecksumEntry {
  name: string;
  /** Raw digest bytes; the list is always lowercase hex, like the CLI tools. */
  bytes: Uint8Array;
}

/**
 * Writes the list `sha256sum` (and md5sum, b3sum, ...) prints and `-c` reads:
 * `<hex>  <name>` per line. GNU escaping applies: a name holding a backslash
 * or a line break is escaped and the whole line gains a leading backslash, so
 * the file stays one entry per line.
 */
export function formatChecksumList(entries: readonly ChecksumEntry[]): string {
  return entries
    .map(({ name, bytes }) => {
      const needsEscape = /[\\\n\r]/.test(name);
      const safe = needsEscape
        ? name.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/\r/g, "\\r")
        : name;
      return `${needsEscape ? "\\" : ""}${bytesToHex(bytes)}  ${safe}\n`;
    })
    .join("");
}

/** A sensible download name for a checksum list of one algorithm. */
export function checksumFileName(algorithmId: string): string {
  const algorithm = getAlgorithm(algorithmId);
  if (algorithm?.sumsName) return `${algorithm.sumsName}.txt`;
  return `checksums-${algorithmId}.txt`;
}

/** The command that verifies a downloaded list, when a common CLI exists. */
export function verifyCommand(algorithmId: string): string | null {
  const algorithm = getAlgorithm(algorithmId);
  if (!algorithm?.cli) return null;
  return `${algorithm.cli} -c ${checksumFileName(algorithmId)}`;
}

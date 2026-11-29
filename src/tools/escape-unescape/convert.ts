/**
 * The two way converter behind the Escape / Unescape panel.
 *
 * `run()` in index.ts stays the strict, single direction contract the curl
 * endpoint and the pipelines tool call. This module wraps it with what an
 * interactive page needs on top: forgiving decoders (pasted base64 arrives
 * wrapped, URL-safe, unpadded, or as a data URL), encoder variants (padding,
 * line wrap), raw byte paths for files, a sniffer for decoded bytes, and a
 * locator that names the exact character a failed decode tripped on.
 *
 * Everything here is pure: bytes and strings in, bytes and strings out.
 */
import { ToolError } from "../types";
import { run } from "./index";

/** Encoder variants. Only the base64 family reads them today. */
export interface Variants {
  /** "default" keeps the format's own rule: padded base64, unpadded base64url. */
  pad: "default" | "on" | "off";
  /** Wrap encoded output at this many characters; 0 leaves it on one line. */
  wrap: number;
}

export const DEFAULT_VARIANTS: Variants = { pad: "default", wrap: 0 };

/** Formats whose encoded form represents raw bytes, so a file can go through them. */
export const BYTE_FORMATS = ["base64", "base64url", "hex"] as const;
export type ByteFormat = (typeof BYTE_FORMATS)[number];

export function isByteFormat(format: string): format is ByteFormat {
  return (BYTE_FORMATS as readonly string[]).includes(format);
}

const BASE64_FAMILY = new Set(["base64", "base64url"]);
const URL_FAMILY = new Set(["url", "url-full", "url-form", "url-bytes"]);

/** True when the padding and wrap controls mean something for this format. */
export function hasBase64Variants(format: string): boolean {
  return BASE64_FAMILY.has(format);
}

export function isUrlFormat(format: string): boolean {
  return URL_FAMILY.has(format);
}

/* ------------------------------------------------------------------ */
/* base64 and hex over raw bytes                                       */
/* ------------------------------------------------------------------ */

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64FromBytes(bytes: Uint8Array): string {
  const parts: string[] = [];
  // Chunked so a 20 MB file does not build one string a character at a time.
  const CHUNK = 3 * 8192;
  for (let start = 0; start < bytes.length; start += CHUNK) {
    const end = Math.min(bytes.length, start + CHUNK);
    let out = "";
    for (let i = start; i < end; i += 3) {
      const b0 = bytes[i]!;
      const b1 = i + 1 < bytes.length ? bytes[i + 1]! : 0;
      const b2 = i + 2 < bytes.length ? bytes[i + 2]! : 0;
      const triplet = (b0 << 16) | (b1 << 8) | b2;
      out += B64[(triplet >> 18) & 63];
      out += B64[(triplet >> 12) & 63];
      out += i + 1 < bytes.length ? B64[(triplet >> 6) & 63] : "=";
      out += i + 2 < bytes.length ? B64[triplet & 63] : "=";
    }
    parts.push(out);
  }
  return parts.join("");
}

const B64_LOOKUP: Record<string, number> = {};
for (let i = 0; i < B64.length; i++) B64_LOOKUP[B64[i]!] = i;
B64_LOOKUP["-"] = 62;
B64_LOOKUP["_"] = 63;

const DATA_URL_PREFIX = /^\s*data:[^,]*;base64,/i;

/**
 * Reduces pasted base64 to the bare standard alphabet: drops a data URL
 * prefix, all whitespace, and trailing padding, and maps the URL-safe symbols
 * back. Characters outside both alphabets are left in place so the strict
 * decoder still rejects them.
 */
export function normalizeBase64(text: string): string {
  return text
    .replace(DATA_URL_PREFIX, "")
    .replace(/\s+/g, "")
    .replace(/=+$/, "")
    .replace(/-/g, "+")
    .replace(/_/g, "/");
}

/** Reduces pasted hex to bare digits: drops whitespace, 0x and \x prefixes, commas and colons. */
export function normalizeHex(text: string): string {
  return text.replace(/\\x|0x/gi, "").replace(/[\s,:;-]+/g, "");
}

function applyBase64Variants(standard: string, format: string, variants: Variants): string {
  let out = standard;
  const urlSafe = format === "base64url";
  if (urlSafe) out = out.replace(/\+/g, "-").replace(/\//g, "_");
  const pad = variants.pad === "default" ? !urlSafe : variants.pad === "on";
  if (!pad) out = out.replace(/=+$/, "");
  if (variants.wrap > 0) {
    const lines: string[] = [];
    for (let i = 0; i < out.length; i += variants.wrap) lines.push(out.slice(i, i + variants.wrap));
    out = lines.join("\n");
  }
  return out;
}

function hexFromBytes(bytes: Uint8Array): string {
  const parts: string[] = new Array<string>(bytes.length);
  for (let i = 0; i < bytes.length; i++) parts[i] = bytes[i]!.toString(16).padStart(2, "0");
  return parts.join(" ");
}

/** Encodes raw bytes (a dropped file) in one of the byte formats. */
export function encodeBytes(
  format: ByteFormat,
  bytes: Uint8Array,
  variants: Variants = DEFAULT_VARIANTS,
): string {
  if (format === "hex") return hexFromBytes(bytes);
  return applyBase64Variants(base64FromBytes(bytes), format, variants);
}

/**
 * Decodes one of the byte formats to raw bytes, forgiving the same things
 * `decodeText` forgives. Throws the ToolError `locateDecodeError` explains.
 */
export function decodeToBytes(format: ByteFormat, text: string): Uint8Array {
  if (format === "hex") {
    const clean = normalizeHex(text);
    if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2 !== 0) {
      throw new ToolError(
        "invalid-hex",
        clean.length % 2 !== 0 && /^[0-9a-fA-F]*$/.test(clean)
          ? "The hex has an odd number of digits, so the last byte is incomplete."
          : "The text contains characters that are not hex digits.",
        "Hex uses 0-9 and a-f, two digits per byte. Spaces, commas, colons and 0x prefixes are ignored.",
      );
    }
    const bytes = new Uint8Array(clean.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    return bytes;
  }
  const clean = normalizeBase64(text);
  if (!/^[A-Za-z0-9+/]*$/.test(clean) || clean.length % 4 === 1) {
    throw new ToolError(
      "invalid-base64",
      clean.length % 4 === 1 && /^[A-Za-z0-9+/]*$/.test(clean)
        ? "The base64 is one character short or long, so the last group is incomplete."
        : "The text contains characters that are not in the base64 alphabet.",
      "Base64 uses A-Z, a-z, 0-9, + and / (or - and _ for the URL-safe form), with optional = padding at the end.",
    );
  }
  const out = new Uint8Array(Math.floor((clean.length * 6) / 8));
  let buffer = 0;
  let bits = 0;
  let o = 0;
  for (let i = 0; i < clean.length; i++) {
    buffer = ((buffer << 6) | B64_LOOKUP[clean[i]!]!) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (buffer >> bits) & 0xff;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* text in both directions                                             */
/* ------------------------------------------------------------------ */

/** Plain text to its encoded form, with the panel's variants applied. */
export function encodeText(
  format: string,
  text: string,
  variants: Variants = DEFAULT_VARIANTS,
): string {
  if (text === "") return "";
  if (BASE64_FAMILY.has(format)) {
    const standard = run(text, { format: "base64", direction: "escape" });
    return applyBase64Variants(standard, format, variants);
  }
  return run(text, { format, direction: "escape" });
}

/**
 * Encoded text back to plain text. Forgiving where pasted input usually is
 * sloppy: base64 may be wrapped, unpadded, URL-safe, or a whole data URL, and
 * hex may carry spaces, commas, colons, or 0x prefixes.
 */
export function decodeText(format: string, text: string): string {
  if (text === "") return "";
  if (BASE64_FAMILY.has(format)) {
    const clean = normalizeBase64(text);
    if (clean === "") return "";
    return run(clean, { format: "base64", direction: "unescape" });
  }
  if (format === "hex") {
    const bytes = decodeToBytes("hex", text);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new ToolError(
        "invalid-hex-utf8",
        "The decoded bytes are not valid UTF-8.",
        "This hex is binary data rather than text. Download it as a file instead.",
      );
    }
  }
  if (format === "json") {
    return run(stripJsonQuotes(text).text, { format, direction: "unescape" });
  }
  return run(text, { format, direction: "unescape" });
}

/**
 * People paste a whole JSON string literal, surrounding quotes included. One
 * matching pair is dropped so the content decodes; `offset` is how far the
 * remaining text sits from the start of what was pasted.
 */
export function stripJsonQuotes(text: string): { text: string; offset: number } {
  const lead = text.length - text.trimStart().length;
  const trimmed = text.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const inner = trimmed.slice(1, -1);
    // `a\"` ends in an escaped quote, not a closing one: leave that alone.
    const trailing = /\\*$/.exec(inner)?.[0].length ?? 0;
    if (trailing % 2 === 0) return { text: inner, offset: lead + 1 };
  }
  return { text, offset: 0 };
}

/* ------------------------------------------------------------------ */
/* where a decode went wrong                                           */
/* ------------------------------------------------------------------ */

export interface DecodeErrorLocation {
  /** Zero based UTF-16 offset into the encoded text. */
  index: number;
  /** One based line and column of that offset. */
  line: number;
  column: number;
  /** How many UTF-16 units the offending span covers (for selecting it). */
  length: number;
  /** One sentence naming what is wrong at that position. */
  reason: string;
}

function locate(text: string, index: number, length: number, reason: string): DecodeErrorLocation {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < index; i++) {
    if (text[i] === "\n") {
      line++;
      lineStart = i + 1;
    }
  }
  return { index, line, column: index - lineStart + 1, length, reason };
}

function show(ch: string): string {
  if (ch === "\n") return "a line break";
  if (ch === "\t") return "a tab";
  if (ch === " ") return "a space";
  return `"${ch}"`;
}

function locateBase64(text: string): DecodeErrorLocation | null {
  const prefix = DATA_URL_PREFIX.exec(text);
  const start = prefix ? prefix[0].length : 0;
  let significant = 0;
  let paddingAt = -1;
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!;
    if (/\s/.test(ch)) continue;
    if (ch === "=") {
      if (paddingAt < 0) paddingAt = i;
      continue;
    }
    if (paddingAt >= 0) {
      return locate(text, paddingAt, 1, "Padding (=) appears before the end of the data.");
    }
    if (!(ch in B64_LOOKUP)) {
      return locate(text, i, ch.length, `${show(ch)} is not a base64 character.`);
    }
    significant++;
  }
  if (significant % 4 === 1) {
    return locate(
      text,
      Math.max(start, text.length - 1),
      1,
      "The data ends one character into a group, so a character is missing or extra.",
    );
  }
  return null;
}

function locateHex(text: string): DecodeErrorLocation | null {
  let digits = 0;
  let lastDigit = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (/[\s,:;-]/.test(ch)) continue;
    const pair = text.slice(i, i + 2).toLowerCase();
    if (pair === "0x" || pair === "\\x") {
      i++;
      continue;
    }
    if (!/[0-9a-fA-F]/.test(ch)) {
      return locate(text, i, ch.length, `${show(ch)} is not a hex digit.`);
    }
    digits++;
    lastDigit = i;
  }
  if (digits % 2 === 1) {
    return locate(text, lastDigit, 1, "Odd number of hex digits: this last byte is incomplete.");
  }
  return null;
}

function locateUrl(text: string, format: string): DecodeErrorLocation | null {
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "%") continue;
    if (!/^%[0-9a-fA-F]{2}/.test(text.slice(i, i + 3))) {
      return locate(
        text,
        i,
        Math.min(3, text.length - i),
        "% must be followed by two hex digits (write a literal percent sign as %25).",
      );
    }
  }
  if (format === "url-bytes") return null;
  // Every escape is well formed, so the failure is a byte run that is not UTF-8.
  const runs = /(?:%[0-9a-fA-F]{2})+/g;
  let match: RegExpExecArray | null;
  while ((match = runs.exec(text)) !== null) {
    try {
      decodeURIComponent(match[0]);
    } catch {
      return locate(
        text,
        match.index,
        match[0].length,
        "These percent-encoded bytes are not valid UTF-8.",
      );
    }
  }
  return null;
}

function locateJson(text: string): DecodeErrorLocation | null {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') return locate(text, i, 1, 'A bare " must be written as \\".');
    if (ch.charCodeAt(0) < 0x20) {
      return locate(
        text,
        i,
        1,
        `${show(ch)} is a raw control character; JSON needs it escaped (\\n, \\t, \\u0000).`,
      );
    }
    if (ch !== "\\") continue;
    const next = text[i + 1];
    if (next === undefined) return locate(text, i, 1, "A backslash at the end escapes nothing.");
    if (next === "u") {
      if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
        return locate(
          text,
          i,
          Math.min(6, text.length - i),
          "\\u must be followed by four hex digits.",
        );
      }
      i += 5;
      continue;
    }
    if (!'"\\/bfnrt'.includes(next)) {
      return locate(text, i, 2, `\\${next} is not a JSON escape.`);
    }
    i++;
  }
  return null;
}

/**
 * Finds the first place the encoded text breaks its format's rules, for the
 * formats where that is one identifiable character or sequence. Returns null
 * when the text is fine or the format has no cheap, honest locator; the
 * decoder's own ToolError message still covers those.
 */
export function locateDecodeError(format: string, text: string): DecodeErrorLocation | null {
  if (text === "") return null;
  if (BASE64_FAMILY.has(format)) return locateBase64(text);
  if (format === "hex") return locateHex(text);
  if (URL_FAMILY.has(format)) return locateUrl(text, format);
  if (format === "json") {
    const stripped = stripJsonQuotes(text);
    const inner = locateJson(stripped.text);
    if (!inner || stripped.offset === 0) return inner;
    return locate(text, inner.index + stripped.offset, inner.length, inner.reason);
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* what decoded bytes are                                              */
/* ------------------------------------------------------------------ */

export interface SniffedBytes {
  mime: string;
  /** File extension without the dot. */
  ext: string;
  /** Human name, e.g. "PNG image". */
  label: string;
  /** A browser can show it in an <img>. */
  isImage: boolean;
  /** The bytes are valid UTF-8 text with no binary control characters. */
  isText: boolean;
}

function startsWith(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((b, i) => bytes[offset + i] === b);
}

function ascii(text: string): number[] {
  return Array.from(text, (ch) => ch.charCodeAt(0));
}

const SIGNATURES: {
  sig: number[];
  offset?: number;
  mime: string;
  ext: string;
  label: string;
  image?: boolean;
}[] = [
  {
    sig: [0x89, 0x50, 0x4e, 0x47],
    mime: "image/png",
    ext: "png",
    label: "PNG image",
    image: true,
  },
  { sig: [0xff, 0xd8, 0xff], mime: "image/jpeg", ext: "jpg", label: "JPEG image", image: true },
  { sig: ascii("GIF8"), mime: "image/gif", ext: "gif", label: "GIF image", image: true },
  { sig: ascii("BM"), mime: "image/bmp", ext: "bmp", label: "BMP image", image: true },
  { sig: [0, 0, 1, 0], mime: "image/x-icon", ext: "ico", label: "ICO icon", image: true },
  { sig: ascii("%PDF"), mime: "application/pdf", ext: "pdf", label: "PDF document" },
  { sig: [0x50, 0x4b, 0x03, 0x04], mime: "application/zip", ext: "zip", label: "ZIP archive" },
  { sig: [0x1f, 0x8b], mime: "application/gzip", ext: "gz", label: "gzip archive" },
  { sig: ascii("wOF2"), mime: "font/woff2", ext: "woff2", label: "WOFF2 font" },
  { sig: ascii("wOFF"), mime: "font/woff", ext: "woff", label: "WOFF font" },
  {
    sig: [0, 0x61, 0x73, 0x6d],
    mime: "application/wasm",
    ext: "wasm",
    label: "WebAssembly module",
  },
  { sig: ascii("ID3"), mime: "audio/mpeg", ext: "mp3", label: "MP3 audio" },
  { sig: ascii("OggS"), mime: "audio/ogg", ext: "ogg", label: "Ogg media" },
  { sig: ascii("fLaC"), mime: "audio/flac", ext: "flac", label: "FLAC audio" },
  { sig: ascii("ftyp"), offset: 4, mime: "video/mp4", ext: "mp4", label: "MP4 media" },
  {
    sig: [0x1a, 0x45, 0xdf, 0xa3],
    mime: "video/webm",
    ext: "webm",
    label: "WebM or Matroska video",
  },
];

/** Identifies decoded bytes from their leading signature, falling back to text or binary. */
export function sniffBytes(bytes: Uint8Array): SniffedBytes {
  for (const s of SIGNATURES) {
    if (startsWith(bytes, s.sig, s.offset ?? 0)) {
      return { mime: s.mime, ext: s.ext, label: s.label, isImage: s.image === true, isText: false };
    }
  }
  if (startsWith(bytes, ascii("RIFF"))) {
    if (startsWith(bytes, ascii("WEBP"), 8)) {
      return { mime: "image/webp", ext: "webp", label: "WebP image", isImage: true, isText: false };
    }
    if (startsWith(bytes, ascii("WAVE"), 8)) {
      return { mime: "audio/wav", ext: "wav", label: "WAV audio", isImage: false, isText: false };
    }
  }
  let text: string | null;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = null;
  }
  if (text !== null) {
    let binary = false;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code < 0x20 && code !== 9 && code !== 10 && code !== 13) {
        binary = true;
        break;
      }
    }
    if (!binary) {
      const head = text.slice(0, 400).trimStart().toLowerCase();
      if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) {
        return {
          mime: "image/svg+xml",
          ext: "svg",
          label: "SVG image",
          isImage: true,
          isText: true,
        };
      }
      return { mime: "text/plain", ext: "txt", label: "Plain text", isImage: false, isText: true };
    }
  }
  return {
    mime: "application/octet-stream",
    ext: "bin",
    label: "Binary data",
    isImage: false,
    isText: false,
  };
}

import { ToolError, type ToolLogic } from "../types";
import { findJsonError, type JsonSyntaxError } from "./locate";
import { repairJson, type RepairChange } from "./repair";
import { sortKeysDeep } from "./tree";
import {
  describeFidelity,
  emitLossless,
  inspectLossless,
  parseLossless,
  type LosslessNode,
} from "./lossless";

export type JsonToolsMode =
  | "format"
  | "minify"
  | "validate"
  | "repair"
  | "json-escape"
  | "json-unescape"
  | "jwt-decode"
  | "base64-encode"
  | "base64-decode"
  | "url-encode"
  | "url-decode";

export interface JsonToolsOpts {
  /** Which transform to run. */
  mode: string;
  /** Indent for `format` mode: '2' | '4' | 'tab'. */
  indent?: string;
  /** Sort every object's keys (format, minify and repair modes). */
  sortKeys?: boolean | string;
  [key: string]: unknown;
}

export type JsonToolsResult = string | Record<string, string>;

/* ------------------------------------------------------------------ *
 * JSON parse errors
 * ------------------------------------------------------------------ */

export interface ParseFailure {
  /** The engine's reason, with its trailing position clause stripped. */
  reason: string;
  /** Character offset into the input, when the engine reported one. */
  position?: number;
  line?: number;
  column?: number;
}

/**
 * V8 phrases JSON parse errors as
 *   `Expected ',' or '}' after property value in JSON at position 12 (line 2 column 5)`
 * but the wording drifts between releases, so pull the offset out and rebuild
 * the sentence ourselves instead of forwarding the raw string.
 */
function describeParseError(err: unknown, source: string): ParseFailure {
  const raw = err instanceof Error ? err.message : String(err);
  const m = /position (\d+)/.exec(raw);
  if (!m) return { reason: raw };

  const position = Number(m[1]);
  const reason = raw
    .replace(/\s+in JSON at position \d+.*$/, "")
    .replace(/\s+at position \d+.*$/, "")
    .trim();

  const before = source.slice(0, position);
  const line = before.split("\n").length;
  const column = position - (before.lastIndexOf("\n") + 1) + 1;
  return { reason, position, line, column };
}

export type ParsedDocument =
  | {
      ok: true;
      value: unknown;
      /**
       * False when the text is valid JSON but the engine could not build a
       * value for it (nesting past its depth limit). Formatting still works,
       * because it never needs the value; the tree and the stats do not.
       */
      hasValue: boolean;
    }
  | { ok: false; error: JsonSyntaxError };

/**
 * Parses a document without throwing. The engine's own parser does the work
 * (it is far faster than anything written here); only when it rejects the text
 * does the strict scanner in locate.ts run, to say exactly where and why in
 * wording that does not change between browsers.
 */
export function parseDocument(source: string): ParsedDocument {
  // A byte order mark is not JSON, but files saved by Windows tools carry
  // one, and it is invisible: read past it rather than reject the file.
  const text = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  try {
    return { ok: true, value: JSON.parse(text), hasValue: true };
  } catch {
    const located = findJsonError(source);
    if (located) return { ok: false, error: located };
    // The scanner accepted what the engine refused: valid JSON, nested deeper
    // than the engine will parse.
    return { ok: true, value: undefined, hasValue: false };
  }
}

/** The indent unit a format option names. */
function indentUnitOf(indent: string | undefined): string {
  const value = indentOf(indent);
  return typeof value === "number" ? " ".repeat(value) : value;
}

export interface LosslessDocument {
  /** The document as raw lexemes, for `formatLossless`. */
  tree: LosslessNode;
  /** One sentence per way a parsed view (the tree, Copy value) differs from the source. */
  notes: string[];
  duplicateKeys: number;
  lossyNumbers: number;
}

/** Reads already validated JSON text for lossless formatting. */
export function readLossless(source: string): LosslessDocument {
  const tree = parseLossless(source);
  const report = inspectLossless(tree);
  return {
    tree,
    notes: describeFidelity(report),
    duplicateKeys: report.duplicateKeys,
    lossyNumbers: report.lossyNumbers,
  };
}

/**
 * Format or minify without touching a single value: number text, string
 * escapes, key order and duplicate keys all come out exactly as they went in.
 * Sorting keys reorders them (duplicates stay adjacent, in source order) and
 * changes nothing else.
 */
export function formatLossless(tree: LosslessNode, options: FormatOptions): string {
  return emitLossless(tree, {
    style: options.style,
    indentUnit: options.style === "format" ? indentUnitOf(options.indent) : undefined,
    sortKeys: options.sortKeys,
  });
}

/** The one line form of a syntax error, shared by the API and the validate mode. */
export function describeSyntaxError(error: JsonSyntaxError): string {
  return `${error.reason} at position ${error.offset} (line ${error.line}, column ${error.column}).`;
}

/** Parse, or throw a ToolError that says exactly where the document broke. */
function parseJson(source: string): unknown {
  const parsed = parseDocument(source);
  if (parsed.ok) return parsed.value;
  throw new ToolError("invalid-json", describeSyntaxError(parsed.error), parsed.error.hint);
}

function wantsSortedKeys(opts: JsonToolsOpts | undefined): boolean {
  return opts?.sortKeys === true || opts?.sortKeys === "true";
}

export interface FormatOptions {
  /** "format" indents, "minify" strips all whitespace. */
  style: "format" | "minify";
  /** '2' | '4' | 'tab'; ignored when minifying. */
  indent?: string;
  sortKeys?: boolean;
}

/** Serializes an already parsed value. The panel calls this so it parses once. */
export function formatValue(value: unknown, options: FormatOptions): string {
  const ordered = options.sortKeys ? sortKeysDeep(value) : value;
  if (options.style === "minify") return JSON.stringify(ordered);
  return JSON.stringify(ordered, null, indentOf(options.indent));
}

/** Text to a JSON string literal, quotes included. */
export function escapeJsonString(text: string): string {
  return JSON.stringify(text);
}

/**
 * Makes the inside of a string safe to wrap in quotes: raw line breaks and
 * tabs become their escapes, and a double quote that is not already escaped
 * gains a backslash. Existing escape sequences pass through untouched.
 */
function quoteBareContents(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "\\" && i + 1 < raw.length) {
      out += ch + raw[i + 1];
      i++;
    } else if (ch === '"') out += '\\"';
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else out += ch;
  }
  return out;
}

/**
 * A JSON string literal back to its text. The surrounding quotes are optional,
 * because the thing people paste is usually the inside of a string lifted out
 * of a log line.
 */
export function unescapeJsonString(raw: string): string {
  const trimmed = raw.trim();
  const quoted = trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"');
  const literal = quoted ? trimmed : `"${quoteBareContents(raw)}"`;
  const parsed = parseDocument(literal);
  if (!parsed.ok) {
    throw new ToolError(
      "invalid-json-string",
      `This is not a valid JSON string: ${parsed.error.reason.toLowerCase()}.`,
      parsed.error.hint,
    );
  }
  if (typeof parsed.value !== "string") {
    throw new ToolError(
      "invalid-json-string",
      "The input is JSON, but not a JSON string.",
      'Paste a quoted string such as "line one\\nline two", or just its contents.',
    );
  }
  return parsed.value;
}

export type { JsonSyntaxError, RepairChange };
export { repairJson };

function indentOf(indent: string | undefined): string | number {
  switch (indent ?? "2") {
    case "tab":
      return "\t";
    case "4":
      return 4;
    case "2":
      return 2;
    default:
      throw new ToolError("bad-indent", `Unknown indent "${indent}".`, "Use one of: 2, 4, tab.");
  }
}

/* ------------------------------------------------------------------ *
 * base64 (unicode-safe)
 * ------------------------------------------------------------------ */

function bytesToBinary(bytes: Uint8Array): string {
  // Chunked: spreading a large Uint8Array into fromCharCode blows the stack.
  let out = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return out;
}

export function base64Encode(text: string): string {
  return btoa(bytesToBinary(new TextEncoder().encode(text)));
}

/** Decode strict base64 to bytes. `label` names the thing being decoded. */
function base64ToBytes(raw: string, label: string): Uint8Array {
  const cleaned = raw.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned) || cleaned.length % 4 !== 0) {
    throw new ToolError(
      "invalid-base64",
      `The ${label} is not valid base64.`,
      "Base64 uses A-Z, a-z, 0-9, + and /, padded with = to a multiple of 4 characters. For base64url input (- and _), use the JWT decoder.",
    );
  }
  let binary: string;
  try {
    binary = atob(cleaned);
  } catch {
    throw new ToolError(
      "invalid-base64",
      `The ${label} is not valid base64.`,
      "Remove any stray characters and make sure the padding is correct.",
    );
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToText(bytes: Uint8Array, label: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ToolError(
      "invalid-utf8",
      `The ${label} decodes to bytes that are not valid UTF-8 text.`,
      "This looks like binary data (an image or archive) rather than text: decode it with a file tool instead.",
    );
  }
}

export function base64Decode(raw: string): string {
  return bytesToText(base64ToBytes(raw, "input"), "input");
}

/* ------------------------------------------------------------------ *
 * JWT
 * ------------------------------------------------------------------ */

function base64UrlToText(part: string, label: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) {
    throw new ToolError(
      "invalid-jwt",
      `The JWT ${label} is not valid base64url.`,
      "base64url uses A-Z, a-z, 0-9, - and _ with no padding. Check that the token was copied in full.",
    );
  }
  const padded =
    part.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (part.length % 4)) % 4);
  return bytesToText(base64ToBytes(padded, `JWT ${label}`), `JWT ${label}`);
}

function jwtSection(part: string, label: string): Record<string, unknown> {
  const text = base64UrlToText(part, label);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    const f = describeParseError(err, text);
    throw new ToolError(
      "invalid-jwt",
      `The JWT ${label} decoded, but it is not valid JSON: ${f.reason}.`,
      "JWT headers and payloads must be base64url-encoded JSON objects. The token may be truncated.",
    );
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ToolError(
      "invalid-jwt",
      `The JWT ${label} is valid JSON but not a JSON object.`,
      "A JWT header and payload must each be a JSON object.",
    );
  }
  return parsed as Record<string, unknown>;
}

function isoFromClaim(value: unknown): string | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const d = new Date(value * 1000);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toISOString();
}

/**
 * Decode (never verify) a JWT: header, payload, signature, plus humanized
 * time claims. Signature verification needs the secret and is out of scope:
 * treat the payload as untrusted.
 */
export function decodeJwt(token: string): Record<string, string> {
  const parts = token.trim().split(".");
  if (parts.length !== 3) {
    throw new ToolError(
      "invalid-jwt",
      `A JWT has 3 dot-separated parts (header.payload.signature); this token has ${parts.length}.`,
      'Paste the whole token, without the "Bearer " prefix and without line breaks.',
    );
  }
  const [rawHeader, rawPayload, rawSignature] = parts as [string, string, string];
  if (!rawHeader)
    throw new ToolError("invalid-jwt", "The JWT header is empty.", "Paste the whole token.");
  if (!rawPayload)
    throw new ToolError("invalid-jwt", "The JWT payload is empty.", "Paste the whole token.");

  const header = jwtSection(rawHeader, "header");
  const payload = jwtSection(rawPayload, "payload");

  const out: Record<string, string> = {
    Algorithm: typeof header.alg === "string" ? header.alg : "(not specified)",
    Type: typeof header.typ === "string" ? header.typ : "(not specified)",
    Header: JSON.stringify(header, null, 2),
    Payload: JSON.stringify(payload, null, 2),
  };

  const times: [string, string][] = [
    ["iat", "Issued at (iat)"],
    ["nbf", "Not before (nbf)"],
    ["exp", "Expires (exp)"],
  ];
  for (const [claim, label] of times) {
    if (!(claim in payload)) continue;
    const iso = isoFromClaim(payload[claim]);
    out[label] = iso ?? `(unreadable: ${JSON.stringify(payload[claim])})`;
  }

  out.Signature = rawSignature || "(none: unsecured token)";
  out["Signature verified"] = "no: this tool decodes only, it does not check the signature";
  return out;
}

/* ------------------------------------------------------------------ *
 * validate
 * ------------------------------------------------------------------ */

function rootTypeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

/** Invalid JSON here is a *result*, not an error: that is the point of the mode. */
export function validateJson(source: string): Record<string, string> {
  const result = parseDocument(source);
  if (!result.ok) {
    const e = result.error;
    const out: Record<string, string> = {
      Valid: "no",
      Error: e.reason,
      Position: String(e.offset),
      Line: String(e.line),
      Column: String(e.column),
    };
    const snippet = source.slice(Math.max(0, e.offset - 20), e.offset + 20).replace(/\n/g, "\\n");
    if (snippet) out.Near = snippet;
    out.Fix = e.hint;
    return out;
  }
  const doc = readLossless(source);
  const root = doc.tree;

  const out: Record<string, string> = {
    Valid: "yes",
    "Root type":
      typeof root === "string" ? rootTypeOf(result.hasValue ? result.value : null) : root.kind,
  };
  if (typeof root !== "string") {
    if (root.kind === "array") out.Items = String(root.items.length);
    else out["Top-level keys"] = String(root.keys.length);
  }
  out["Minified size"] = `${emitLossless(root, { style: "minify" }).length} characters`;
  // Valid, but worth knowing: things most parsers will quietly change.
  if (doc.duplicateKeys > 0) out["Duplicate keys"] = String(doc.duplicateKeys);
  if (doc.lossyNumbers > 0) out["Numbers beyond double precision"] = String(doc.lossyNumbers);
  if (doc.notes.length > 0) out.Warnings = doc.notes.join(" ");
  return out;
}

/* ------------------------------------------------------------------ *
 * run
 * ------------------------------------------------------------------ */

export function run(input: string, opts: JsonToolsOpts): JsonToolsResult {
  const mode = (opts?.mode || "format") as JsonToolsMode;
  const raw = input ?? "";

  if (!raw.trim()) {
    throw new ToolError(
      "empty-input",
      "Enter some input to process.",
      mode.startsWith("base64") || mode.startsWith("url")
        ? "Paste the text you want to encode or decode."
        : "Paste a JSON document or a JWT into the input box.",
    );
  }

  switch (mode) {
    case "format":
      // Validate the indent first so a bad option is reported even on bad JSON.
      indentOf(opts.indent);
      parseJson(raw);
      return formatLossless(parseLossless(raw), {
        style: "format",
        indent: opts.indent,
        sortKeys: wantsSortedKeys(opts),
      });
    case "minify":
      parseJson(raw);
      return formatLossless(parseLossless(raw), {
        style: "minify",
        sortKeys: wantsSortedKeys(opts),
      });
    case "repair":
      // The repaired lexeme tree, not a parsed value: whatever was already
      // valid keeps its exact number text, key order and duplicates.
      return formatLossless(repairJson(raw).tree, {
        style: "format",
        indent: opts.indent,
        sortKeys: wantsSortedKeys(opts),
      });
    case "json-escape":
      return escapeJsonString(raw);
    case "json-unescape":
      return unescapeJsonString(raw);
    case "validate":
      return validateJson(raw);
    case "jwt-decode":
      return decodeJwt(raw);
    case "base64-encode":
      return base64Encode(raw);
    case "base64-decode":
      return base64Decode(raw);
    case "url-encode":
      return encodeURIComponent(raw);
    case "url-decode":
      try {
        return decodeURIComponent(raw);
      } catch {
        throw new ToolError(
          "invalid-url-encoding",
          "The input contains a malformed percent-escape.",
          "Every % must be followed by two hex digits (e.g. %20). Escape a literal percent sign as %25.",
        );
      }
    default:
      throw new ToolError(
        "unknown-mode",
        `Unknown mode "${String(opts.mode)}".`,
        "Pick one of: format, minify, validate, repair, json-escape, json-unescape, jwt-decode, base64-encode, base64-decode, url-encode, url-decode.",
      );
  }
}

export default { run } satisfies ToolLogic<string, JsonToolsResult, JsonToolsOpts>;

import { ToolError } from "../types";

/**
 * Lossless formatting: a formatter must only change whitespace.
 *
 * `JSON.stringify(JSON.parse(text))` does not do that. It rounds any integer
 * past 2^53 (snowflake ids), turns 1e400 into null, rewrites 1.0 as 1, hoists
 * number-like keys to the front of their object, and silently drops every
 * duplicate key but the last. So Format and Minify never go through parsed
 * values: this module reads the text into a tree of raw lexemes (each number,
 * string and key kept exactly as written, in source order, duplicates and
 * all) and writes those lexemes back out with new whitespace.
 *
 * Everything walks with an explicit stack, so nesting depth is bounded by
 * memory and not by the call stack.
 *
 * Pure: no DOM, no globals. The input is expected to be valid JSON already
 * (the caller validates with the scanner in locate.ts first).
 */

export interface LosslessArray {
  kind: "array";
  items: LosslessNode[];
}

export interface LosslessObject {
  kind: "object";
  /** Key lexemes exactly as written, quotes and escapes included. */
  keys: string[];
  values: LosslessNode[];
}

/** A primitive is its raw source text; containers hold more nodes. */
export type LosslessNode = string | LosslessArray | LosslessObject;

function malformed(): ToolError {
  return new ToolError(
    "invalid-json",
    "The document is not valid JSON.",
    "Check for a missing or extra bracket.",
  );
}

/** Reads valid JSON text into a tree of raw lexemes. */
export function parseLossless(source: string): LosslessNode {
  const n = source.length;
  const stack: (LosslessArray | LosslessObject)[] = [];
  let root: LosslessNode | undefined;
  let i = source.charCodeAt(0) === 0xfeff ? 1 : 0;

  const attach = (node: LosslessNode): void => {
    const top = stack[stack.length - 1];
    if (!top) {
      if (root !== undefined) throw malformed();
      root = node;
    } else if (top.kind === "array") {
      top.items.push(node);
    } else {
      if (top.values.length >= top.keys.length) throw malformed();
      top.values.push(node);
    }
  };

  while (i < n) {
    const code = source.charCodeAt(i);
    // whitespace, comma, colon
    if (code === 32 || code === 10 || code === 13 || code === 9 || code === 44 || code === 58) {
      i++;
      continue;
    }
    if (code === 123 || code === 91) {
      const node: LosslessArray | LosslessObject =
        code === 123 ? { kind: "object", keys: [], values: [] } : { kind: "array", items: [] };
      attach(node);
      stack.push(node);
      i++;
      continue;
    }
    if (code === 125 || code === 93) {
      if (stack.length === 0) throw malformed();
      stack.pop();
      i++;
      continue;
    }
    if (code === 34) {
      let end = i + 1;
      while (end < n) {
        const c = source.charCodeAt(end);
        if (c === 92) {
          end += 2;
          continue;
        }
        if (c === 34) break;
        end++;
      }
      if (end >= n) throw malformed();
      const lexeme = source.slice(i, end + 1);
      const top = stack[stack.length - 1];
      if (top && top.kind === "object" && top.keys.length === top.values.length) {
        top.keys.push(lexeme);
      } else {
        attach(lexeme);
      }
      i = end + 1;
      continue;
    }
    // number, true, false, null
    let end = i + 1;
    while (end < n) {
      const c = source.charCodeAt(end);
      if (c === 44 || c === 125 || c === 93 || c === 32 || c === 10 || c === 13 || c === 9) break;
      end++;
    }
    attach(source.slice(i, end));
    i = end;
  }

  if (root === undefined || stack.length > 0) throw malformed();
  return root;
}

export interface LosslessFormatOptions {
  style: "format" | "minify";
  /** The indent unit for the format style: two spaces, four spaces or a tab. */
  indentUnit?: string;
  /** Reorder each object's keys (code unit order). Duplicate keys stay adjacent, in source order. */
  sortKeys?: boolean;
}

function decodeKey(lexeme: string): string {
  try {
    return JSON.parse(lexeme) as string;
  } catch {
    return lexeme;
  }
}

/** Child order for an object: source order, or sorted by decoded key (stable). */
function keyOrder(node: LosslessObject, sort: boolean): number[] | null {
  if (!sort || node.keys.length < 2) return null;
  const decoded = node.keys.map(decodeKey);
  const order = decoded.map((_, index) => index);
  order.sort((a, b) => (decoded[a] < decoded[b] ? -1 : decoded[a] > decoded[b] ? 1 : a - b));
  return order;
}

/**
 * Writes a lossless tree back out. The layout matches `JSON.stringify` exactly
 * (same line breaks, `"key": value`, `{}` and `[]` for empty containers); only
 * the lexemes differ, because they are the visitor's own.
 */
export function emitLossless(root: LosslessNode, options: LosslessFormatOptions): string {
  const pretty = options.style === "format";
  const unit = options.indentUnit ?? "  ";
  const sort = options.sortKeys === true;
  const parts: string[] = [];
  const pads: string[] = ["\n"];
  const pad = (depth: number): string => {
    while (pads.length <= depth) pads.push(pads[pads.length - 1] + unit);
    return pads[depth];
  };

  interface Frame {
    node: LosslessArray | LosslessObject;
    order: number[] | null;
    index: number;
    length: number;
  }
  const stack: Frame[] = [];

  const write = (node: LosslessNode): void => {
    if (typeof node === "string") {
      parts.push(node);
      return;
    }
    const length = node.kind === "array" ? node.items.length : node.keys.length;
    if (length === 0) {
      parts.push(node.kind === "array" ? "[]" : "{}");
      return;
    }
    parts.push(node.kind === "array" ? "[" : "{");
    stack.push({
      node,
      order: node.kind === "object" ? keyOrder(node, sort) : null,
      index: 0,
      length,
    });
  };

  write(root);
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.index >= frame.length) {
      stack.pop();
      if (pretty) parts.push(pad(stack.length));
      parts.push(frame.node.kind === "array" ? "]" : "}");
      continue;
    }
    if (frame.index > 0) parts.push(",");
    if (pretty) parts.push(pad(stack.length));
    const at = frame.order ? frame.order[frame.index] : frame.index;
    frame.index++;
    if (frame.node.kind === "array") {
      write(frame.node.items[at]);
    } else {
      parts.push(frame.node.keys[at], pretty ? ": " : ":");
      write(frame.node.values[at]);
    }
  }

  try {
    return parts.join("");
  } catch {
    throw new ToolError(
      "too-large",
      "The formatted document would be too large to build.",
      "This usually means extreme nesting, where the indentation alone runs to gigabytes. Use Minify instead.",
    );
  }
}

/* ------------------------------------------------------------------ *
 * what a parsed view would change
 * ------------------------------------------------------------------ */

export interface FidelityReport {
  /** Numbers a JavaScript number cannot hold exactly (too many digits, or out of range). */
  lossyNumbers: number;
  lossyExamples: string[];
  /** Keys that repeat inside one object, counted once per extra occurrence. */
  duplicateKeys: number;
  duplicateExamples: string[];
  /** Objects whose number-like keys a parsed view would move to the front. */
  reorderedObjects: number;
}

const INDEX_KEY = /^"(?:0|[1-9]\d{0,9})"$/;

/** Significant digits of a decimal numeral: no sign, dot, exponent, or outer zeros. */
function significantDigits(numeral: string): string {
  const mantissa = numeral.replace(/^-/, "").split(/[eE]/)[0];
  const digits = mantissa.replace(".", "").replace(/^0+/, "").replace(/0+$/, "");
  return digits;
}

/** True when `Number(lexeme)` is not the same value the text wrote. */
export function isLossyNumber(lexeme: string): boolean {
  const value = Number(lexeme);
  if (!Number.isFinite(value)) return true;
  const written = significantDigits(lexeme);
  if (written.length <= 15) return false;
  return written !== significantDigits(String(value));
}

/** Walks a lossless tree and reports everything a parsed view would alter. */
export function inspectLossless(root: LosslessNode): FidelityReport {
  const report: FidelityReport = {
    lossyNumbers: 0,
    lossyExamples: [],
    duplicateKeys: 0,
    duplicateExamples: [],
    reorderedObjects: 0,
  };
  const stack: LosslessNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (typeof node === "string") {
      const first = node.charCodeAt(0);
      if ((first === 45 || (first >= 48 && first <= 57)) && isLossyNumber(node)) {
        report.lossyNumbers++;
        if (report.lossyExamples.length < 3) {
          report.lossyExamples.push(node.length > 40 ? node.slice(0, 40) + "..." : node);
        }
      }
      continue;
    }
    if (node.kind === "array") {
      for (let i = node.items.length - 1; i >= 0; i--) stack.push(node.items[i]);
      continue;
    }
    if (node.keys.length > 1) {
      const seen = new Set<string>();
      let sawPlain = false;
      let lastIndex = -1;
      let moved = false;
      for (const lexeme of node.keys) {
        const key = lexeme.includes("\\") ? JSON.stringify(decodeKey(lexeme)) : lexeme;
        if (seen.has(key)) {
          report.duplicateKeys++;
          if (report.duplicateExamples.length < 3 && !report.duplicateExamples.includes(key)) {
            report.duplicateExamples.push(key.length > 40 ? key.slice(0, 40) + '..."' : key);
          }
        }
        seen.add(key);
        if (INDEX_KEY.test(key)) {
          const index = Number(key.slice(1, -1));
          if (sawPlain || index < lastIndex) moved = true;
          lastIndex = Math.max(lastIndex, index);
        } else {
          sawPlain = true;
        }
      }
      if (moved) report.reorderedObjects++;
    }
    for (let i = node.values.length - 1; i >= 0; i--) stack.push(node.values[i]);
  }
  return report;
}

const count = (n: number, one: string, many: string): string =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * Plain sentences for whatever a parsed view (the tree, Copy value, the
 * validator's own parse) shows differently from the source. Empty when the
 * document survives parsing unchanged.
 */
export function describeFidelity(report: FidelityReport): string[] {
  const out: string[] = [];
  if (report.lossyNumbers > 0) {
    out.push(
      `${count(report.lossyNumbers, "number is", "numbers are")} too large or too precise for a JavaScript number (for example ${report.lossyExamples.join(", ")}). Format and Minify keep the digits exactly as written; the Tree view and Copy value show the rounded value.`,
    );
  }
  if (report.duplicateKeys > 0) {
    out.push(
      `${count(report.duplicateKeys, "duplicate key", "duplicate keys")} (for example ${report.duplicateExamples.join(", ")}). Format and Minify keep every occurrence; the Tree view, like most parsers, keeps only the last value of each.`,
    );
  }
  if (report.reorderedObjects > 0) {
    out.push(
      `${count(report.reorderedObjects, "object has", "objects have")} number-like keys, which the Tree view lists first. Format and Minify keep the source order.`,
    );
  }
  return out;
}

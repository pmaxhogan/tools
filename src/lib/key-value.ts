/**
 * Shared key/value row helpers behind `KeyValueGrid.vue`.
 *
 * This module is pure: no DOM, no globals, no framework. The grid component
 * needs to decide, per row, whether a value is short enough to sit in one
 * column of a multi column layout or long enough that it has to span the whole
 * row. That decision is a plain string predicate, so it lives here where it can
 * be unit tested instead of inside a template expression.
 */

/** One labeled value. `long` overrides the automatic length test either way. */
export interface KeyValueRow {
  /** The label shown above the value. */
  key: string;
  /** The value itself. Always a string: the grid renders text, not markup. */
  value: string;
  /**
   * Force the full width treatment on (`true`) or off (`false`). Left
   * undefined, `isLongValue` decides.
   */
  long?: boolean;
}

/**
 * Values longer than this wrap badly inside a third of a content column, so
 * they span the full row instead. Sixty characters is roughly the point where
 * a monospace value stops fitting on one line in the narrowest column the grid
 * produces, which is also the width a popped out panel gives it.
 */
export const LONG_VALUE_CHARS = 60;

/** True when a value needs the full row rather than a single column. */
export function isLongValue(value: string): boolean {
  return value.length > LONG_VALUE_CHARS || value.includes("\n");
}

/**
 * Turns a plain record into rows, preserving insertion order. Insertion order
 * is the contract: tool logic builds these records in the order it wants them
 * read, so sorting here would quietly reorder every generic tool output.
 */
export function recordToRows(record: Record<string, string>): KeyValueRow[] {
  return Object.entries(record).map(([key, value]) => ({ key, value }));
}

/**
 * The "copy everything" payload for a set of rows: one `key: value` line each.
 * Kept next to the rows so the copy all button and the per row buttons can
 * never drift apart.
 */
export function rowsToText(rows: readonly KeyValueRow[]): string {
  return rows.map((row) => `${row.key}: ${row.value}`).join("\n");
}

/**
 * The "copy as JSON" payload: the rows as one pretty printed object, in row
 * order. Keys are unique in practice because rows come from a record; if a
 * caller hands in a duplicate, the later value wins, as it would in the record.
 */
export function rowsToJson(rows: readonly KeyValueRow[]): string {
  const record: Record<string, string> = {};
  for (const row of rows) record[row.key] = row.value;
  return JSON.stringify(record, null, 2);
}

/** Past this many rows a result is worth filtering rather than scanning. */
export const FILTER_THRESHOLD = 12;

/**
 * Rows whose label or value contains every whitespace separated word of the
 * query, case insensitively. An empty query returns the rows untouched.
 */
export function filterRows<T extends KeyValueRow>(rows: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...rows];
  return rows.filter((row) => {
    const haystack = `${row.key}\n${row.value}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/** How the grid draws a value. "text" is the plain mono span. */
export type ValueKind = "text" | "url" | "color" | "table" | "grid";

/** A value that is a small delimited table, split into cells. */
export interface TableValue {
  /** Column headings, when the text marked its first row as one. */
  header: string[] | null;
  rows: string[][];
}

const MAX_TABLE_ROWS = 200;
const MAX_TABLE_COLUMNS = 12;
/** A Markdown style rule row: "---|:--:|---". */
const RULE_ROW = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function splitCells(line: string, delimiter: "tab" | "pipe"): string[] {
  if (delimiter === "tab") return line.split("\t").map((cell) => cell.trim());
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return inner.split("|").map((cell) => cell.trim());
}

/**
 * Reads a value as a small table, or returns null when it is not plainly one.
 *
 * Conservative on purpose, because a wrong guess rearranges someone's text:
 * the value needs at least two lines, every line has to split on the same
 * delimiter (tabs, or pipes) into the same number of cells, and that number is
 * between 2 and 12. A first row followed by a Markdown rule row ("---|---")
 * becomes the heading row. Anything else stays text.
 */
export function parseTableValue(value: string): TableValue | null {
  const lines = value.split("\n").filter((line) => line.trim() !== "");
  if (lines.length < 2 || lines.length > MAX_TABLE_ROWS + 2) return null;
  const delimiter = lines.every((line) => line.includes("\t"))
    ? "tab"
    : // A bare "a|b" is as likely a regex or a shell pipe as a table, so a pipe
      // only counts when it is spaced out or frames the line, Markdown style.
      lines.every((line) => line.includes(" | ") || line.trimStart().startsWith("|"))
      ? "pipe"
      : null;
  if (!delimiter) return null;

  let header: string[] | null = null;
  let body = lines;
  if (delimiter === "pipe" && lines.length >= 3 && RULE_ROW.test(lines[1]!)) {
    header = splitCells(lines[0]!, delimiter);
    body = lines.slice(2);
  }
  if (body.some((line) => RULE_ROW.test(line))) return null;
  const rows = body.map((line) => splitCells(line, delimiter));
  const width = (header ?? rows[0]!).length;
  if (width < 2 || width > MAX_TABLE_COLUMNS) return null;
  if (rows.length < (header ? 1 : 2)) return null;
  if (rows.some((row) => row.length !== width)) return null;
  if (rows.some((row) => row.every((cell) => cell === ""))) return null;
  return { header, rows };
}

const URL_VALUE = /^https?:\/\/[^\s<>"']+$/i;
const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTION_COLOR = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([^()<>;{}]{3,80}\)$/i;
/** A line that looks like part of an aligned table: padded columns, tabs, or rules. */
const TABLE_LINE = /\S {2,}\S|\t|\|/;

/**
 * Classifies a value for display only. Deliberately conservative: a value is a
 * link or a color only when the whole string is one, so prose that merely
 * mentions a URL stays plain text. Only http and https qualify as a link, which
 * keeps script and data URLs from ever becoming clickable.
 */
export function valueKind(value: string): ValueKind {
  const trimmed = value.trim();
  if (trimmed === "") return "text";
  if (!trimmed.includes("\n")) {
    if (trimmed.length <= 2048 && URL_VALUE.test(trimmed)) return "url";
    if (HEX_COLOR.test(trimmed) || FUNCTION_COLOR.test(trimmed)) return "color";
    return "text";
  }
  if (parseTableValue(trimmed)) return "grid";
  const lines = trimmed.split("\n");
  let tabular = 0;
  for (const line of lines) if (TABLE_LINE.test(line)) tabular += 1;
  // Most lines carry column padding: wrapping would smear the alignment.
  return tabular >= 2 && tabular * 2 >= lines.length ? "table" : "text";
}

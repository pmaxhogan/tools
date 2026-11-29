import Papa from "papaparse";
import { ToolError } from "../types";

/**
 * The pure layer behind the CSV viewer's table panel (rule 27).
 *
 * `index.ts` keeps the text-in, text-out `run()` that the curl endpoint and
 * the pipeline builder call. Everything here serves the grid: dialect
 * detection, a chunk-fed table builder, type inference, sorting, filtering,
 * column statistics, and the exporters. The panel only renders and wires
 * events; it never decides what a value means.
 */

/* ---------------------------------------------------------------- */
/* types                                                             */
/* ---------------------------------------------------------------- */

export type DelimiterId = "comma" | "tab" | "semicolon" | "pipe";
export type ColumnType = "number" | "date" | "text" | "empty";
export type SortDirection = "asc" | "desc";

export const DELIMITERS: Record<DelimiterId, string> = {
  comma: ",",
  tab: "\t",
  semicolon: ";",
  pipe: "|",
};

export const DELIMITER_LABELS: Record<DelimiterId, string> = {
  comma: "Comma",
  tab: "Tab",
  semicolon: "Semicolon",
  pipe: "Pipe",
};

export interface Dialect {
  delimiter: DelimiterId;
  quote: '"' | "'";
  header: boolean;
}

/** What the visitor forced; anything left undefined is detected. */
export interface DialectOverrides {
  delimiter?: DelimiterId;
  quote?: '"' | "'";
  header?: boolean;
}

export interface RaggedRow {
  /** 1-based row number in the file, counting the header row as row 1. */
  row: number;
  fields: number;
}

export interface ParseWarning {
  /** 1-based row number in the file, when the parser reported one. */
  row?: number;
  message: string;
}

export interface ParsedTable {
  columns: string[];
  /** Body rows exactly as parsed. A short row is NOT padded: read with `?? ""`. */
  rows: string[][];
  dialect: Dialect;
  /** Field count the first row established. */
  expectedFields: number;
  /** Rows whose field count differs from the first row. Capped at RAGGED_CAP. */
  ragged: RaggedRow[];
  /** The real number of ragged rows, which may exceed `ragged.length`. */
  raggedTotal: number;
  /** Parser complaints such as an unterminated quote. Capped at WARNING_CAP. */
  warnings: ParseWarning[];
}

export const RAGGED_CAP = 50;
export const WARNING_CAP = 50;

/* ---------------------------------------------------------------- */
/* value classification                                              */
/* ---------------------------------------------------------------- */

const PLAIN_NUMBER = /^[+-]?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?$/;
const GROUPED_NUMBER = /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/;
const US_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

/** The numeric value of a cell, or NaN. Accepts 1,234.5 style grouping. */
export function parseNumber(value: string): number {
  const s = value.trim();
  if (s === "") return NaN;
  if (PLAIN_NUMBER.test(s)) return Number(s);
  if (GROUPED_NUMBER.test(s)) return Number(s.replace(/,/g, ""));
  return NaN;
}

/** Milliseconds since the epoch for an ISO or m/d/yyyy date, or NaN. */
export function parseDate(value: string): number {
  const s = value.trim();
  if (ISO_DATE.test(s)) return Date.parse(s.includes(" ") ? s.replace(" ", "T") : s);
  const us = US_DATE.exec(s);
  if (us) {
    const month = Number(us[1]);
    const day = Number(us[2]);
    const year = Number(us[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return NaN;
    return Date.UTC(year, month - 1, day);
  }
  return NaN;
}

/** How many filled cells type inference reads per column. */
export const INFER_SAMPLE = 2000;

/**
 * Infers a column's type from its first INFER_SAMPLE filled cells. A column is
 * a number or a date only when every sampled cell is; one stray word makes it
 * text, which is the honest answer for sorting.
 */
export function inferColumnType(rows: readonly string[][], column: number): ColumnType {
  let seen = 0;
  let numbers = 0;
  let dates = 0;
  for (let i = 0; i < rows.length && seen < INFER_SAMPLE; i++) {
    const cell = rows[i]?.[column] ?? "";
    if (cell.trim() === "") continue;
    seen++;
    if (!Number.isNaN(parseNumber(cell))) numbers++;
    else if (!Number.isNaN(parseDate(cell))) dates++;
    else return "text";
  }
  if (seen === 0) return "empty";
  if (numbers === seen) return "number";
  if (dates === seen) return "date";
  return "text";
}

export function inferColumnTypes(table: Pick<ParsedTable, "columns" | "rows">): ColumnType[] {
  return table.columns.map((_, i) => inferColumnType(table.rows, i));
}

/* ---------------------------------------------------------------- */
/* dialect detection                                                 */
/* ---------------------------------------------------------------- */

/** Splits a sample into lines, ignoring line breaks inside quoted fields. */
function sampleLines(sample: string, quote: string, max: number): string[] {
  const lines: string[] = [];
  let start = 0;
  let inQuotes = false;
  for (let i = 0; i < sample.length && lines.length < max; i++) {
    const ch = sample[i];
    if (ch === quote) inQuotes = !inQuotes;
    else if (!inQuotes && (ch === "\n" || ch === "\r")) {
      if (i > start) lines.push(sample.slice(start, i));
      if (ch === "\r" && sample[i + 1] === "\n") i++;
      start = i + 1;
    }
  }
  if (lines.length < max && start < sample.length) lines.push(sample.slice(start));
  return lines.filter((line) => line.trim() !== "");
}

function countOutsideQuotes(line: string, delimiter: string, quote: string): number {
  let count = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === quote) inQuotes = !inQuotes;
    else if (!inQuotes && ch === delimiter) count++;
  }
  return count;
}

/**
 * Picks the delimiter whose per-line count is the most consistent across the
 * sample. A delimiter that appears the same number of times on every line
 * beats one that appears more often but unevenly, which is what separates a
 * real semicolon file from a comma file with semicolons in its text.
 */
export function detectDelimiter(sample: string, quote = '"'): DelimiterId {
  const lines = sampleLines(sample, quote, 50);
  if (lines.length === 0) return "comma";

  let best: DelimiterId = "comma";
  let bestScore = 0;
  for (const id of Object.keys(DELIMITERS) as DelimiterId[]) {
    const counts = lines.map((line) => countOutsideQuotes(line, DELIMITERS[id], quote));
    const first = counts[0] ?? 0;
    if (first === 0) continue;
    const consistent = counts.filter((n) => n === first).length / counts.length;
    // Consistency dominates; the field count only breaks ties.
    const score = consistent * 1000 + Math.min(first, 100);
    if (score > bestScore) {
      best = id;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Double quotes unless the sample plainly uses single quotes as the wrapper:
 * some field opens with one right after a delimiter or line start, and no
 * field opens with a double quote.
 */
export function detectQuote(sample: string): '"' | "'" {
  const opensWith = (q: string) => {
    const pattern = new RegExp(`(^|[,;\\t|\\n])${q}[^${q}\\n]*${q}(?=$|[,;\\t|\\r\\n])`, "m");
    return pattern.test(sample);
  };
  if (opensWith('"')) return '"';
  return opensWith("'") ? "'" : '"';
}

/**
 * Guesses whether the first row holds column names. It does when every cell
 * in it is filled text (not a number, not a date) and distinct. A single-row
 * file is treated as data only when it has number-like cells.
 */
export function detectHeader(firstRows: readonly string[][]): boolean {
  const first = firstRows[0];
  if (!first || first.length === 0) return false;
  const seen = new Set<string>();
  for (const cell of first) {
    const s = cell.trim();
    if (s === "") return false;
    if (!Number.isNaN(parseNumber(s)) || !Number.isNaN(parseDate(s))) return false;
    const key = s.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Detects the dialect from the start of the text, honoring any overrides. */
export function detectDialect(sample: string, overrides: DialectOverrides = {}): Dialect {
  const text = stripBom(sample);
  const quote = overrides.quote ?? detectQuote(text);
  const delimiter = overrides.delimiter ?? detectDelimiter(text, quote);
  let header = overrides.header;
  if (header === undefined) {
    const preview = Papa.parse<string[]>(text, {
      delimiter: DELIMITERS[delimiter],
      quoteChar: quote,
      preview: 5,
      skipEmptyLines: "greedy",
    });
    header = detectHeader(preview.data);
  }
  return { delimiter, quote, header };
}

export type EncodingId = "utf-8" | "windows-1252" | "utf-16le" | "utf-16be";

export const ENCODING_LABELS: Record<EncodingId, string> = {
  "utf-8": "UTF-8",
  "windows-1252": "Windows-1252",
  "utf-16le": "UTF-16 LE",
  "utf-16be": "UTF-16 BE",
};

/** Byte order mark sniffing, for the encoding the file reader should use. */
export function detectEncoding(head: Uint8Array): { encoding: EncodingId; bom: boolean } {
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) {
    return { encoding: "utf-8", bom: true };
  }
  if (head[0] === 0xff && head[1] === 0xfe) return { encoding: "utf-16le", bom: true };
  if (head[0] === 0xfe && head[1] === 0xff) return { encoding: "utf-16be", bom: true };
  return { encoding: "utf-8", bom: false };
}

/**
 * True when the bytes are well-formed UTF-8. A slice cut from the middle of a
 * file may start or end partway through a multi-byte character, so with
 * `partial` set up to three leading continuation bytes are skipped and a
 * truncated final character is tolerated.
 */
export function isValidUtf8(bytes: Uint8Array, partial = false): boolean {
  let start = 0;
  if (partial) {
    while (start < 3 && start < bytes.length && ((bytes[start] as number) & 0xc0) === 0x80) {
      start++;
    }
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(start), { stream: partial });
    return true;
  } catch {
    return false;
  }
}

/**
 * Picks the encoding for a file from samples of its bytes. A byte order mark
 * wins. Otherwise the text is UTF-8 when every sample is valid UTF-8, and
 * Windows-1252 when one is not: that is what a spreadsheet app on Windows
 * writes for a plain CSV export, and decoding it as UTF-8 would silently turn
 * every accented letter into a replacement character.
 *
 * `samples[0]` must be the start of the file; later samples may be cut from
 * anywhere in it.
 */
export function detectTextEncoding(samples: readonly Uint8Array[]): {
  encoding: EncodingId;
  bom: boolean;
} {
  const head = samples[0] ?? new Uint8Array(0);
  const sniffed = detectEncoding(head);
  if (sniffed.bom) return sniffed;
  for (let i = 0; i < samples.length; i++) {
    // The head starts on a character boundary; only its end may be cut.
    if (!isValidUtf8(samples[i] as Uint8Array, true)) {
      return { encoding: "windows-1252", bom: false };
    }
  }
  return { encoding: "utf-8", bom: false };
}

/** True when a byte sample holds NUL bytes, which plain 8-bit text never does. */
export function looksBinary(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 8192);
  for (let i = 0; i < limit; i++) if (bytes[i] === 0) return true;
  return false;
}

function notTextError(): ToolError {
  return new ToolError(
    "not-text",
    "This does not look like a text file.",
    "CSV and TSV are plain text. If this is a spreadsheet (.xlsx) or an archive, open it with the matching viewer, or export it as CSV first.",
  );
}

/** Decodes a whole small file, detecting its encoding unless one is forced. */
export function decodeBytes(
  bytes: Uint8Array,
  forced?: EncodingId,
): { text: string; encoding: EncodingId; bom: boolean } {
  const sniffed = detectTextEncoding([bytes]);
  const encoding = forced ?? sniffed.encoding;
  if (!encoding.startsWith("utf-16") && looksBinary(bytes)) throw notTextError();
  const text = stripBom(new TextDecoder(encoding).decode(bytes));
  return { text, encoding, bom: sniffed.bom && sniffed.encoding === encoding };
}

/* ---------------------------------------------------------------- */
/* parsing                                                           */
/* ---------------------------------------------------------------- */

interface PapaChunkError {
  type?: string;
  message: string;
  row?: number;
}

/**
 * Accumulates parsed rows chunk by chunk, so a large file can be fed through
 * Papa's streaming reader without ever holding a second copy. The same builder
 * backs the synchronous `parseCsv`, which is what the tests exercise.
 */
export class TableBuilder {
  private readonly dialect: Dialect;
  private headerRow: string[] | null = null;
  private readonly rows: string[][] = [];
  private expected = -1;
  private width = 0;
  private readonly ragged: RaggedRow[] = [];
  private raggedTotal = 0;
  private readonly warnings: ParseWarning[] = [];
  /** Rows consumed so far, header included: the offset for chunk-relative errors. */
  private consumed = 0;

  constructor(dialect: Dialect) {
    this.dialect = dialect;
  }

  get rowCount(): number {
    return this.rows.length;
  }

  push(data: readonly string[][], errors: readonly PapaChunkError[] = []): void {
    const base = this.consumed;
    for (const error of errors) {
      // An undetectable delimiter is not a defect once we pass one explicitly.
      if (error.type === "Delimiter") continue;
      if (this.warnings.length >= WARNING_CAP) break;
      this.warnings.push({
        row: typeof error.row === "number" ? base + error.row + 1 : undefined,
        message: error.message,
      });
    }

    for (const raw of data) {
      this.consumed++;
      let row = raw as string[];
      if (this.consumed === 1 && row.length > 0 && row[0] !== undefined) {
        const clean = stripBom(row[0]);
        if (clean !== row[0]) row = [clean, ...row.slice(1)];
      }
      if (this.expected === -1) this.expected = row.length;
      if (row.length > this.width) this.width = row.length;
      if (row.length !== this.expected) {
        this.raggedTotal++;
        if (this.ragged.length < RAGGED_CAP) {
          this.ragged.push({ row: this.consumed, fields: row.length });
        }
      }
      if (this.dialect.header && this.headerRow === null) this.headerRow = row;
      else this.rows.push(row);
    }
  }

  finish(): ParsedTable {
    const width = Math.max(this.width, 1);
    const columns = buildColumnNames(this.headerRow, width);
    return {
      columns,
      rows: this.rows,
      dialect: this.dialect,
      expectedFields: Math.max(this.expected, 0),
      ragged: this.ragged,
      raggedTotal: this.raggedTotal,
      warnings: this.warnings,
    };
  }
}

/** Names every column: the header cell, or a positional fallback when blank. */
export function buildColumnNames(header: readonly string[] | null, width: number): string[] {
  const columns: string[] = [];
  for (let i = 0; i < width; i++) {
    const name = header ? (header[i] ?? "").trim() : "";
    columns.push(name || (header ? `column${i + 1}` : `col${i + 1}`));
  }
  return columns;
}

/** The Papa config both the streaming reader and `parseCsv` use. */
export function papaConfig(dialect: Dialect): {
  delimiter: string;
  quoteChar: string;
  skipEmptyLines: "greedy";
  dynamicTyping: false;
} {
  return {
    delimiter: DELIMITERS[dialect.delimiter],
    quoteChar: dialect.quote,
    skipEmptyLines: "greedy",
    dynamicTyping: false,
  };
}

/** Parses a whole string at once. Fine for pasted text and for tests. */
export function parseCsv(text: string, overrides: DialectOverrides = {}): ParsedTable {
  const source = stripBom(text ?? "");
  if (source.slice(0, 8192).includes(String.fromCharCode(0))) throw notTextError();
  if (source.trim() === "") {
    throw new ToolError(
      "empty-input",
      "Nothing to view yet.",
      "Paste CSV or TSV text, or drop a .csv file onto the input.",
    );
  }
  const dialect = detectDialect(source.slice(0, SAMPLE_CHARS), overrides);
  const builder = new TableBuilder(dialect);
  const result = Papa.parse<string[]>(source, papaConfig(dialect));
  builder.push(result.data, result.errors);
  return builder.finish();
}

/** How much of a file dialect detection reads. */
export const SAMPLE_CHARS = 64 * 1024;

export interface ParseProgress {
  /** 0 to 100. */
  percent: number;
  rows: number;
}

export interface BlobParseOptions {
  overrides?: DialectOverrides;
  onProgress?: (progress: ParseProgress) => void;
  /** Forces the text encoding instead of detecting it. */
  encoding?: EncodingId;
  /** Checked between chunks; return true to abandon the parse. */
  isCanceled?: () => boolean;
}

export interface BlobParseResult {
  table: ParsedTable;
  encoding: EncodingId;
  bom: boolean;
}

/**
 * Parses a file or a large pasted text without blocking the page: Papa reads
 * the blob in 1 MB slices and yields to the event loop between them, and each
 * slice goes straight into the TableBuilder. Resolves with `null` when the
 * caller cancels (a newer file replaced this one).
 */
export async function parseBlob(
  blob: Blob,
  options: BlobParseOptions = {},
): Promise<BlobParseResult | null> {
  if (blob.size === 0) {
    throw new ToolError(
      "empty-input",
      "That file is empty.",
      "Pick a .csv or .tsv file that has at least one row.",
    );
  }
  const sampleBytes = new Uint8Array(await blob.slice(0, SAMPLE_CHARS).arrayBuffer());
  // The head decides the dialect; a middle and a tail slice are checked too,
  // so a file whose first accented letter sits far down is still caught.
  const samples = [sampleBytes];
  if (blob.size > SAMPLE_CHARS * 2) {
    const mid = Math.floor(blob.size / 2);
    samples.push(new Uint8Array(await blob.slice(mid, mid + SAMPLE_CHARS).arrayBuffer()));
    samples.push(new Uint8Array(await blob.slice(blob.size - SAMPLE_CHARS).arrayBuffer()));
  }
  const sniffed = detectTextEncoding(samples);
  const encoding = options.encoding ?? sniffed.encoding;
  const bom = sniffed.bom && sniffed.encoding === encoding;
  if (!encoding.startsWith("utf-16") && looksBinary(sampleBytes)) throw notTextError();
  const sample = new TextDecoder(encoding).decode(sampleBytes);
  if (sample.trim() === "") {
    throw new ToolError(
      "empty-input",
      "Nothing to view yet.",
      "Paste CSV or TSV text, or drop a .csv file onto the input.",
    );
  }
  const dialect = detectDialect(sample, options.overrides);
  const builder = new TableBuilder(dialect);
  const total = blob.size;

  return new Promise<BlobParseResult | null>((resolve, reject) => {
    let canceled = false;
    Papa.parse<string[]>(blob as File, {
      ...papaConfig(dialect),
      encoding,
      chunkSize: 1024 * 1024,
      chunk(results, parser) {
        if (options.isCanceled?.()) {
          canceled = true;
          parser.abort();
          return;
        }
        builder.push(results.data, results.errors);
        options.onProgress?.({
          percent: Math.min(100, (results.meta.cursor / total) * 100),
          rows: builder.rowCount,
        });
      },
      complete() {
        resolve(canceled ? null : { table: builder.finish(), encoding, bom });
      },
      error(error) {
        reject(
          new ToolError(
            "read-failed",
            `Could not read the file: ${error.message}.`,
            "Check that the file still exists and is plain text, then drop it again.",
          ),
        );
      },
    });
  });
}

/* ---------------------------------------------------------------- */
/* sorting                                                           */
/* ---------------------------------------------------------------- */

export function compareText(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  if (x < y) return -1;
  if (x > y) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Every row index in file order. */
export function identityOrder(length: number): Uint32Array {
  const order = new Uint32Array(length);
  for (let i = 0; i < length; i++) order[i] = i;
  return order;
}

/**
 * Returns `order` re-sorted by one column. Type-aware and stable:
 *
 *   - empty cells always sink to the bottom, in either direction
 *   - in a number or date column, cells that do not parse sort after the ones
 *     that do, among themselves as text
 *   - ties keep their incoming order, so sorting twice composes
 */
export function sortOrder(
  rows: readonly string[][],
  order: Uint32Array,
  column: number,
  direction: SortDirection,
  type: ColumnType,
): Uint32Array {
  const dir = direction === "desc" ? -1 : 1;
  const numeric = type === "number" || type === "date";
  const parse = type === "date" ? parseDate : parseNumber;

  // Rank 0 = parsed value, 1 = text fallback, 2 = empty. Keys are computed
  // once per row so the comparator never re-parses.
  const n = order.length;
  const rank = new Uint8Array(n);
  const keys = numeric ? new Float64Array(n) : null;
  const positions = new Uint32Array(n);
  for (let p = 0; p < n; p++) {
    positions[p] = p;
    const cell = rows[order[p] as number]?.[column] ?? "";
    if (cell.trim() === "") {
      rank[p] = 2;
    } else if (keys) {
      const value = parse(cell);
      if (Number.isNaN(value)) rank[p] = 1;
      else keys[p] = value;
    } else {
      rank[p] = 1;
    }
  }

  const cellAt = (p: number) => rows[order[p] as number]?.[column] ?? "";
  const sorted = Array.from(positions).sort((a, b) => {
    const ra = rank[a] as number;
    const rb = rank[b] as number;
    if (ra !== rb) return ra - rb;
    if (ra === 2) return a - b;
    let c: number;
    if (ra === 0 && keys) c = (keys[a] as number) - (keys[b] as number);
    else c = compareText(cellAt(a), cellAt(b));
    return c !== 0 ? dir * c : a - b;
  });

  const out = new Uint32Array(n);
  for (let i = 0; i < n; i++) out[i] = order[sorted[i] as number] as number;
  return out;
}

/* ---------------------------------------------------------------- */
/* filtering                                                         */
/* ---------------------------------------------------------------- */

const OPERATORS = [">=", "<=", "!=", "=", ">", "<", "~"] as const;
export type FilterOperator = (typeof OPERATORS)[number];

export interface ColumnFilter {
  op: FilterOperator;
  value: string;
}

/**
 * Reads what was typed into a column's filter box. Plain text means
 * "contains"; a leading operator switches to an exact or ordered match:
 * `=paid`, `!=paid`, `>100`, `<=2024-06-30`, `~smith`. Returns null for a
 * blank box or an ordered operator still waiting for its value.
 */
export function parseColumnFilter(raw: string): ColumnFilter | null {
  const text = raw.trim();
  if (text === "") return null;
  for (const op of OPERATORS) {
    if (!text.startsWith(op)) continue;
    const value = text.slice(op.length).trim();
    if (value === "" && op !== "=" && op !== "!=") return null;
    return { op, value };
  }
  return { op: "~", value: text };
}

/**
 * Splits the legacy one-box condition (`status=active`, `price>100`,
 * `name~smith`) into a column name and that column's filter text, so links
 * made before the grid existed still filter. Returns null when it does not
 * read as a condition.
 */
export function splitLegacyFilter(raw: string): { column: string; filter: string } | null {
  const text = raw.trim();
  for (let i = 1; i < text.length; i++) {
    for (const op of OPERATORS) {
      if (!text.startsWith(op, i)) continue;
      const column = text.slice(0, i).trim();
      if (!column) return null;
      return { column, filter: `${op}${text.slice(i + op.length).trim()}` };
    }
  }
  return null;
}

function compareCell(cell: string, value: string): number {
  const a = parseNumber(cell);
  const b = parseNumber(value);
  if (!Number.isNaN(a) && !Number.isNaN(b)) return a - b;
  const da = parseDate(cell);
  const db = parseDate(value);
  if (!Number.isNaN(da) && !Number.isNaN(db)) return da - db;
  return compareText(cell.trim(), value);
}

export function matchesFilter(cell: string, filter: ColumnFilter): boolean {
  const needle = filter.value.toLowerCase();
  switch (filter.op) {
    case "~":
      return cell.toLowerCase().includes(needle);
    case "=":
      return cell.trim().toLowerCase() === needle;
    case "!=":
      return cell.trim().toLowerCase() !== needle;
    default: {
      if (cell.trim() === "") return false;
      const c = compareCell(cell, filter.value);
      if (filter.op === ">") return c > 0;
      if (filter.op === "<") return c < 0;
      if (filter.op === ">=") return c >= 0;
      return c <= 0;
    }
  }
}

export interface FilterSpec {
  /** Case-insensitive text that must appear in at least one searched column. */
  search?: string;
  /** Raw filter-box text keyed by column index. */
  columns?: Record<number, string>;
  /** Columns the global search looks at. Defaults to every column. */
  searchColumns?: readonly number[];
}

/** The row indices, in file order, that pass the search and every column filter. */
export function filterRows(
  rows: readonly string[][],
  columnCount: number,
  spec: FilterSpec,
): Uint32Array {
  const needle = (spec.search ?? "").trim().toLowerCase();
  const filters: [number, ColumnFilter][] = [];
  for (const [key, raw] of Object.entries(spec.columns ?? {})) {
    const parsed = parseColumnFilter(raw);
    const index = Number(key);
    if (parsed && index >= 0 && index < columnCount) filters.push([index, parsed]);
  }
  if (!needle && filters.length === 0) return identityOrder(rows.length);

  const searchColumns = spec.searchColumns ?? Array.from({ length: columnCount }, (_, i) => i);
  const kept = new Uint32Array(rows.length);
  let count = 0;
  outer: for (let r = 0; r < rows.length; r++) {
    const row = rows[r] as string[];
    for (const [index, filter] of filters) {
      if (!matchesFilter(row[index] ?? "", filter)) continue outer;
    }
    if (needle) {
      let hit = false;
      for (const c of searchColumns) {
        const cell = row[c];
        if (cell && cell.toLowerCase().includes(needle)) {
          hit = true;
          break;
        }
      }
      if (!hit) continue;
    }
    kept[count++] = r;
  }
  return kept.slice(0, count);
}

/** Counts cells containing the search text across the given rows and columns. */
export function countMatches(
  rows: readonly string[][],
  order: Uint32Array,
  columns: readonly number[],
  search: string,
): number {
  const needle = search.trim().toLowerCase();
  if (!needle) return 0;
  let total = 0;
  for (let p = 0; p < order.length; p++) {
    const row = rows[order[p] as number] as string[];
    for (const c of columns) {
      const cell = row[c];
      if (cell && cell.toLowerCase().includes(needle)) total++;
    }
  }
  return total;
}

export interface TextSegment {
  text: string;
  match: boolean;
}

/** Splits a cell into matched and unmatched runs for highlighting. */
export function highlightSegments(text: string, search: string): TextSegment[] {
  const needle = search.trim().toLowerCase();
  if (!needle || !text) return [{ text, match: false }];
  const hay = text.toLowerCase();
  // Lowercasing can change a string's length in a few scripts; when it does,
  // offsets no longer line up, so skip highlighting rather than cut wrongly.
  if (hay.length !== text.length) return [{ text, match: false }];
  const segments: TextSegment[] = [];
  let from = 0;
  for (;;) {
    const at = hay.indexOf(needle, from);
    if (at === -1) break;
    if (at > from) segments.push({ text: text.slice(from, at), match: false });
    segments.push({ text: text.slice(at, at + needle.length), match: true });
    from = at + needle.length;
  }
  if (from < text.length) segments.push({ text: text.slice(from), match: false });
  return segments.length > 0 ? segments : [{ text, match: false }];
}

/* ---------------------------------------------------------------- */
/* statistics                                                        */
/* ---------------------------------------------------------------- */

export interface ColumnStats {
  name: string;
  type: ColumnType;
  count: number;
  filled: number;
  empty: number;
  unique: number;
  /** Smallest and largest value as written in the file (numbers and dates). */
  min?: string;
  max?: string;
  mean?: number;
  sum?: number;
  /** Most common value, for text columns. */
  top?: string;
  topCount?: number;
}

/** Statistics for one column over the given rows (pass the filtered order). */
export function columnStats(
  rows: readonly string[][],
  order: Uint32Array,
  column: number,
  name: string,
  type: ColumnType,
): ColumnStats {
  const counts = new Map<string, number>();
  let filled = 0;
  let sum = 0;
  let parsed = 0;
  let minKey = Infinity;
  let maxKey = -Infinity;
  let min: string | undefined;
  let max: string | undefined;
  const parse = type === "date" ? parseDate : type === "number" ? parseNumber : null;

  for (let p = 0; p < order.length; p++) {
    const cell = (rows[order[p] as number]?.[column] ?? "").trim();
    if (cell === "") continue;
    filled++;
    counts.set(cell, (counts.get(cell) ?? 0) + 1);
    if (!parse) continue;
    const value = parse(cell);
    if (Number.isNaN(value)) continue;
    parsed++;
    sum += value;
    if (value < minKey) {
      minKey = value;
      min = cell;
    }
    if (value > maxKey) {
      maxKey = value;
      max = cell;
    }
  }

  const stats: ColumnStats = {
    name,
    type,
    count: order.length,
    filled,
    empty: order.length - filled,
    unique: counts.size,
  };
  if (parse && parsed > 0) {
    stats.min = min;
    stats.max = max;
    if (type === "number") {
      stats.sum = sum;
      stats.mean = sum / parsed;
    }
  }
  if (type === "text") {
    let top: string | undefined;
    let best = 0;
    for (const [value, n] of counts) {
      if (n > best) {
        top = value;
        best = n;
      }
    }
    stats.top = top;
    stats.topCount = best;
  }
  return stats;
}

/** A compact number for a stat tile: at most six significant digits. */
export function formatStatNumber(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return value.toLocaleString("en-US");
  return Number(value.toPrecision(6)).toLocaleString("en-US", { maximumFractionDigits: 6 });
}

/* ---------------------------------------------------------------- */
/* exporting                                                         */
/* ---------------------------------------------------------------- */

export type ExportFormat = "csv" | "tsv" | "json" | "markdown";

export const EXPORT_FORMATS: Record<ExportFormat, { label: string; ext: string; mime: string }> = {
  csv: { label: "CSV", ext: "csv", mime: "text/csv" },
  tsv: { label: "TSV", ext: "tsv", mime: "text/tab-separated-values" },
  json: { label: "JSON", ext: "json", mime: "application/json" },
  markdown: { label: "Markdown", ext: "md", mime: "text/markdown" },
};

/** What the grid currently shows: which rows, in what order, which columns. */
export interface ExportView {
  columns: readonly string[];
  rows: readonly string[][];
  /** Row indices in display order. */
  order: Uint32Array;
  /** Column indices in display order. */
  visible: readonly number[];
  /** Whether to write the column names as a first row. */
  header: boolean;
  /**
   * Inferred type per column index. When given, the JSON export writes a
   * number column as JSON numbers (empty cells as null), but only when every
   * cell reads back as exactly the same text, so a column holding 02134 or
   * 1.50 stays strings.
   */
  types?: readonly ColumnType[];
}

function viewRows(view: ExportView): string[][] {
  const out: string[][] = new Array(view.order.length);
  for (let p = 0; p < view.order.length; p++) {
    const row = view.rows[view.order[p] as number] as string[];
    out[p] = view.visible.map((c) => row[c] ?? "");
  }
  return out;
}

function viewColumns(view: ExportView): string[] {
  return view.visible.map((c) => view.columns[c] ?? `col${c + 1}`);
}

function toDelimited(view: ExportView, delimiter: string): string {
  const data = viewRows(view);
  return view.header
    ? Papa.unparse({ fields: viewColumns(view), data }, { newline: "\n", delimiter })
    : Papa.unparse(data, { newline: "\n", delimiter });
}

export function toCsv(view: ExportView): string {
  return toDelimited(view, ",");
}

export function toTsv(view: ExportView): string {
  return toDelimited(view, "\t");
}

/**
 * An array of objects keyed by column name. Duplicate names would collide, so
 * the second and later ones get a numeric suffix (`name_2`). Values stay
 * strings: a ZIP code or an ID must not lose its leading zeros.
 */
export function toJson(view: ExportView): string {
  const names: string[] = [];
  const used = new Map<string, number>();
  for (const name of viewColumns(view)) {
    const seen = used.get(name) ?? 0;
    used.set(name, seen + 1);
    names.push(seen === 0 ? name : `${name}_${seen + 1}`);
  }
  const data = viewRows(view);
  // A column is written as numbers only when every filled cell in it survives
  // the trip, so one column never mixes numbers and strings.
  const numeric = view.visible.map((c, i) => {
    if (view.types?.[c] !== "number") return false;
    for (const row of data) {
      const cell = row[i] ?? "";
      if (cell.trim() !== "" && typeof jsonValue(cell) !== "number") return false;
    }
    return true;
  });
  const objects = data.map((row) => {
    const obj: Record<string, string | number | null> = {};
    names.forEach((name, i) => {
      const cell = row[i] ?? "";
      if (!numeric[i]) obj[name] = cell;
      else obj[name] = cell.trim() === "" ? null : jsonValue(cell);
    });
    return obj;
  });
  return JSON.stringify(objects, null, 2);
}

/**
 * A cell of a number column as a JSON value: a number when its canonical form
 * is exactly what was written, otherwise the original string. A ZIP code with
 * a leading zero, a price written 1.50, and 1,234 all stay strings, because
 * turning them into numbers would change what the file says.
 */
export function jsonValue(cell: string): string | number {
  const s = cell.trim();
  if (s === "" || !PLAIN_NUMBER.test(s)) return cell;
  const n = Number(s);
  return Number.isFinite(n) && String(n) === s ? n : cell;
}

function markdownCell(raw: string): string {
  return raw.replace(/\r?\n/g, "<br>").replace(/\|/g, "\\|");
}

export function toMarkdown(view: ExportView): string {
  const header = viewColumns(view).map(markdownCell);
  const body = viewRows(view).map((row) => row.map(markdownCell));
  const widths = header.map((h, i) =>
    Math.max(3, h.length, ...body.slice(0, 500).map((row) => (row[i] ?? "").length)),
  );
  const line = (cells: string[]) =>
    `| ${cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join(" | ")} |`;
  const out = [line(header), `| ${widths.map((w) => "-".repeat(w)).join(" | ")} |`];
  for (const row of body) out.push(line(row));
  return out.join("\n");
}

export function exportView(view: ExportView, format: ExportFormat): string {
  switch (format) {
    case "tsv":
      return toTsv(view);
    case "json":
      return toJson(view);
    case "markdown":
      return toMarkdown(view);
    default:
      return toCsv(view);
  }
}

/* ---------------------------------------------------------------- */
/* layout helpers                                                    */
/* ---------------------------------------------------------------- */

export const MIN_COLUMN_WIDTH = 56;
export const MAX_AUTO_COLUMN_WIDTH = 360;

/**
 * Pixels a heading needs besides its name: the type badge, the sort icon, the
 * gaps and padding around them, and the resize handle.
 */
export const HEADING_CHROME_PX = 92;
/** A heading name longer than this many characters may be truncated. */
export const HEADING_FULL_CHARS = 28;

/**
 * A starting pixel width per column, so a column of IDs is narrow and a column
 * of sentences is not a sliver. The width is the larger of what the data
 * needs and what the heading needs: the heading is the only thing that tells
 * two columns apart, so a short column never squeezes its own name out.
 */
export function autoColumnWidths(
  table: Pick<ParsedTable, "columns" | "rows">,
  charPx = 7.4,
  padPx = 34,
  headingCharPx = 7,
): number[] {
  const sample = Math.min(table.rows.length, 200);
  return table.columns.map((name, c) => {
    let chars = 0;
    for (let r = 0; r < sample; r++) {
      const len = table.rows[r]?.[c]?.length ?? 0;
      if (len > chars) chars = len;
    }
    const data = chars * charPx + padPx;
    const heading = Math.min(name.length, HEADING_FULL_CHARS) * headingCharPx + HEADING_CHROME_PX;
    return Math.round(Math.min(MAX_AUTO_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, data, heading)));
  });
}

/**
 * Shares leftover horizontal room among the visible columns in proportion to
 * their widths, so a narrow table fills its panel instead of hugging the left
 * edge. Returns a copy of the input when the columns already fill the space.
 * No column grows past `maxGrow` times its own width.
 */
export function distributeSpareWidth(
  widths: readonly number[],
  visible: readonly number[],
  available: number,
  maxGrow = 2.5,
): number[] {
  let used = 0;
  for (const c of visible) used += widths[c] ?? MIN_COLUMN_WIDTH;
  const spare = Math.floor(available - used);
  const out = [...widths];
  if (spare <= 0 || used <= 0) return out;
  for (const c of visible) {
    const w = widths[c] ?? MIN_COLUMN_WIDTH;
    out[c] = Math.floor(Math.min(w * maxGrow, w + (spare * w) / used));
  }
  return out;
}

/**
 * Left edge of each visible column, plus one final entry for the total width:
 * `offsets[i]` is where `visible[i]` starts and `offsets[visible.length]` is
 * where the last one ends.
 */
export function columnOffsets(widths: readonly number[], visible: readonly number[]): number[] {
  const offsets = new Array<number>(visible.length + 1);
  let x = 0;
  for (let i = 0; i < visible.length; i++) {
    offsets[i] = x;
    x += widths[visible[i] as number] ?? MIN_COLUMN_WIDTH;
  }
  offsets[visible.length] = x;
  return offsets;
}

/**
 * The window of visible-column positions a horizontal virtual scroller should
 * render: every column that overlaps the viewport, plus `overscan` either
 * side. `offsets` comes from columnOffsets.
 */
export function visibleColumnWindow(
  offsets: readonly number[],
  scrollLeft: number,
  viewportWidth: number,
  overscan = 3,
): { start: number; end: number } {
  const count = offsets.length - 1;
  if (count <= 0) return { start: 0, end: 0 };
  // First column whose right edge is past the left of the viewport.
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((offsets[mid + 1] as number) <= scrollLeft) lo = mid + 1;
    else hi = mid;
  }
  const first = Math.min(lo, count - 1);
  const right = scrollLeft + viewportWidth;
  let last = first;
  while (last < count && (offsets[last] as number) < right) last++;
  return {
    start: Math.max(0, first - overscan),
    end: Math.min(count, Math.max(last, first + 1) + overscan),
  };
}

/** The window of rows a virtual scroller should render. */
export function visibleWindow(
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  total: number,
  overscan = 8,
): { start: number; end: number } {
  if (total === 0 || rowHeight <= 0) return { start: 0, end: 0 };
  const first = Math.floor(scrollTop / rowHeight);
  const count = Math.ceil(viewportHeight / rowHeight);
  const start = Math.max(0, Math.min(total, first - overscan));
  const end = Math.max(start, Math.min(total, first + count + overscan));
  return { start, end };
}

import { ToolError, type ToolLogic } from "../types";
import { diffArrays, diffChars, diffWordsWithSpace, type Change } from "diff";
import { parse as parseYaml } from "yaml";

/**
 * The line that splits document A from document B when both arrive as ONE
 * string. The page itself has two boxes and never needs it; it survives for
 * the curl endpoint, the pipelines tool, and links shared before the page had
 * two boxes.
 */
export const SEPARATOR = "=====";

export type DiffMode = "lines" | "words" | "chars" | "json" | "yaml";

export interface DiffOpts {
  /** 'lines' | 'words' | 'chars' | 'json' | 'yaml'. */
  mode: string;
  /** Lines mode only: leading, trailing and repeated whitespace is not a change. */
  ignoreWhitespace: boolean;
  /** Case-insensitive comparison (lines, words, chars). */
  ignoreCase: boolean;
  /** Lines mode only: blank lines are skipped by the comparison. */
  ignoreBlankLines?: boolean;
  /** Lines mode only: unchanged lines to keep around each change, 0-10. */
  context: number;
  /** Lines mode only: 'text' (marked lines plus a summary) or 'unified' (a patch). */
  format?: string;
  [key: string]: unknown;
}

/* ------------------------------------------------------------------ *
 * Splitting a single string into two documents
 * ------------------------------------------------------------------ */

/**
 * Split on the first line whose content (ignoring a trailing \r) is exactly
 * `=====`. Everything before is document A, everything after is document B.
 */
export function splitDocuments(input: string): [string, string] {
  const lines = input.split("\n");
  const idx = lines.findIndex((line) => line.replace(/\r$/, "") === SEPARATOR);
  if (idx === -1) {
    throw new ToolError(
      "missing-separator",
      "Could not find the ===== separator line between the two texts.",
      "Paste the first text, then a line with just =====, then the second text.",
    );
  }
  return [lines.slice(0, idx).join("\n"), lines.slice(idx + 1).join("\n")];
}

/** True when a single string carries the legacy separator line. */
export function hasSeparator(input: string): boolean {
  return input.split("\n").some((line) => line.replace(/\r$/, "") === SEPARATOR);
}

/**
 * Accepts either shape `run()` is called with: `[a, b]` from the two-box page
 * (no separator involved, so either text may itself contain a ===== line), or
 * one string holding both texts around the separator.
 */
function resolveDocuments(input: string | readonly string[] | undefined | null): [string, string] {
  if (Array.isArray(input)) {
    if (input.length !== 2) {
      throw new ToolError(
        "bad-input",
        `Expected exactly two texts, got ${input.length}.`,
        "Pass the original text and the changed text.",
      );
    }
    return [String(input[0] ?? ""), String(input[1] ?? "")];
  }
  return splitDocuments(typeof input === "string" ? input : "");
}

/* ------------------------------------------------------------------ *
 * Line diff: the structured result the page renders
 * ------------------------------------------------------------------ */

/** A run of text inside one line; `changed` runs get the stronger highlight. */
export interface Segment {
  text: string;
  changed: boolean;
}

export type RowKind = "same" | "add" | "remove" | "change";

/**
 * One row of a side-by-side diff. `change` pairs a removed line with the added
 * line that replaced it; `remove` has no right side and `add` no left side. A
 * `same` row normally has both sides; with blank lines ignored, a blank line
 * present on only one side is still `same`, with the other side null.
 */
export interface DiffRow {
  kind: RowKind;
  /** 1-based line number in the original, or null when the row has no left side. */
  leftNo: number | null;
  rightNo: number | null;
  left: string | null;
  right: string | null;
  /** Intraline highlights, present on `change` rows that are similar enough. */
  leftSegs?: Segment[];
  rightSegs?: Segment[];
}

export interface DiffStats {
  /** Lines present only in the changed text (a `change` row counts as one). */
  additions: number;
  /** Lines present only in the original (a `change` row counts as one). */
  deletions: number;
  /** Rows where a removed line was paired with its replacement. */
  changed: number;
  unchanged: number;
  /** Contiguous groups of changed rows: what next and previous step through. */
  blocks: number;
  leftLines: number;
  rightLines: number;
  identical: boolean;
}

export type Intraline = "none" | "words" | "chars";

export interface LineDiffOptions {
  ignoreWhitespace?: boolean;
  ignoreCase?: boolean;
  ignoreBlankLines?: boolean;
  /** Highlight inside changed lines. Defaults to "words". */
  intraline?: Intraline;
  /** Milliseconds the core comparison may take before it falls back. */
  timeoutMs?: number;
}

export interface DiffResult {
  rows: DiffRow[];
  stats: DiffStats;
  /** Row index of the first row of each change block, ascending. */
  blockStarts: number[];
  /** The comparison ran out of time and fell back to "everything changed". */
  approximate: boolean;
  /** Some changed lines got no intraline highlight (too many, or too long). */
  intralineCapped: boolean;
  /** One text uses CRLF line endings and the other does not. */
  lineEndingsDiffer: boolean;
  /** Exactly one of the texts ends with a newline. */
  finalNewlineDiffers: boolean;
}

type OpKind = "same" | "add" | "remove";

/** One step of the edit script, as indexes into the two line arrays (-1 for none). */
interface Op {
  kind: OpKind;
  a: number;
  b: number;
}

const DEFAULT_TIMEOUT_MS = 4000;
/** Changed line pairs that get an intraline diff before the rest are skipped. */
const MAX_INTRALINE_PAIRS = 4000;
/** Lines longer than this are not diffed intraline (minified bundles, base64). */
const MAX_INTRALINE_LENGTH = 4000;
/** Below this shared fraction a pair is "a different line", not "an edited line". */
const MIN_SIMILARITY = 0.3;

/** Splits into lines, treating a final newline as a terminator, not a blank line. */
function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function stripCr(line: string): string {
  return line.endsWith("\r") ? line.slice(0, -1) : line;
}

function comparisonKey(line: string, opts: LineDiffOptions): string {
  let key = stripCr(line);
  if (opts.ignoreWhitespace) key = key.trim().replace(/\s+/g, " ");
  if (opts.ignoreCase) key = key.toLowerCase();
  return key;
}

/**
 * The edit script between two key arrays. Common leading and trailing lines
 * are peeled off first, which is most of a typical file and costs nothing; the
 * remaining middle goes through Myers with a time budget. When the budget runs
 * out the middle is reported as removed then added, and `approximate` is set.
 */
function computeOps(
  aKeys: readonly string[],
  bKeys: readonly string[],
  timeoutMs: number,
): { ops: Op[]; approximate: boolean } {
  const ops: Op[] = [];
  let start = 0;
  const maxStart = Math.min(aKeys.length, bKeys.length);
  while (start < maxStart && aKeys[start] === bKeys[start]) start++;
  let endA = aKeys.length;
  let endB = bKeys.length;
  while (endA > start && endB > start && aKeys[endA - 1] === bKeys[endB - 1]) {
    endA--;
    endB--;
  }

  for (let i = 0; i < start; i++) ops.push({ kind: "same", a: i, b: i });

  let approximate = false;
  const midA = aKeys.slice(start, endA);
  const midB = bKeys.slice(start, endB);
  if (midA.length > 0 || midB.length > 0) {
    const changes =
      midA.length === 0 || midB.length === 0
        ? undefined
        : diffArrays(midA, midB, { timeout: timeoutMs });
    if (!changes) {
      approximate = midA.length > 0 && midB.length > 0;
      for (let i = 0; i < midA.length; i++) ops.push({ kind: "remove", a: start + i, b: -1 });
      for (let i = 0; i < midB.length; i++) ops.push({ kind: "add", a: -1, b: start + i });
    } else {
      let ai = start;
      let bi = start;
      for (const change of changes) {
        const count = change.value.length;
        for (let i = 0; i < count; i++) {
          if (change.added) ops.push({ kind: "add", a: -1, b: bi++ });
          else if (change.removed) ops.push({ kind: "remove", a: ai++, b: -1 });
          else ops.push({ kind: "same", a: ai++, b: bi++ });
        }
      }
    }
  }

  for (let i = 0; endA + i < aKeys.length; i++) {
    ops.push({ kind: "same", a: endA + i, b: endB + i });
  }
  return { ops, approximate };
}

/**
 * The edit script with blank lines left out of the comparison. The blank lines
 * are then put back as `same` steps so every line still appears, in order, on
 * its own side: paired where both sides have one, one-sided otherwise.
 */
function computeOpsIgnoringBlanks(
  aKeys: readonly string[],
  bKeys: readonly string[],
  timeoutMs: number,
): { ops: Op[]; approximate: boolean } {
  const aIdx: number[] = [];
  const bIdx: number[] = [];
  aKeys.forEach((key, i) => {
    if (key.trim() !== "") aIdx.push(i);
  });
  bKeys.forEach((key, i) => {
    if (key.trim() !== "") bIdx.push(i);
  });
  const inner = computeOps(
    aIdx.map((i) => aKeys[i]),
    bIdx.map((i) => bKeys[i]),
    timeoutMs,
  );

  const ops: Op[] = [];
  let nextA = 0;
  let nextB = 0;
  const flush = (untilA: number, untilB: number) => {
    while (nextA < untilA && nextB < untilB) ops.push({ kind: "same", a: nextA++, b: nextB++ });
    while (nextA < untilA) ops.push({ kind: "same", a: nextA++, b: -1 });
    while (nextB < untilB) ops.push({ kind: "same", a: -1, b: nextB++ });
  };
  for (const op of inner.ops) {
    const a = op.a === -1 ? -1 : aIdx[op.a];
    const b = op.b === -1 ? -1 : bIdx[op.b];
    flush(a === -1 ? nextA : a, b === -1 ? nextB : b);
    ops.push({ kind: op.kind, a, b });
    if (a !== -1) nextA = a + 1;
    if (b !== -1) nextB = b + 1;
  }
  flush(aKeys.length, bKeys.length);
  return { ops, approximate: inner.approximate };
}

/**
 * Appends a segment, merging it into the previous one when both have the same
 * `changed` flag. A side that only gained text on the other side would
 * otherwise get two unchanged segments in a row ("certs/api" then ".crt;"),
 * which a renderer draws as two adjacent text nodes, and server rendered HTML
 * cannot keep two adjacent text nodes apart. Empty text is dropped.
 */
function pushSegment(segs: Segment[], text: string, changed: boolean): void {
  if (text === "") return;
  const last = segs[segs.length - 1];
  if (last && last.changed === changed) last.text += text;
  else segs.push({ text, changed });
}

/** Intraline segments for one changed pair, or null when the lines share too little. */
function intralineSegments(
  left: string,
  right: string,
  mode: "words" | "chars",
  ignoreCase: boolean,
): { leftSegs: Segment[]; rightSegs: Segment[] } | null {
  const changes: Change[] | undefined =
    mode === "words"
      ? diffWordsWithSpace(left, right, { ignoreCase, timeout: 250 })
      : diffChars(left, right, { ignoreCase, timeout: 250 });
  if (!changes) return null;

  const leftSegs: Segment[] = [];
  const rightSegs: Segment[] = [];
  let shared = 0;
  let leftAt = 0;
  let rightAt = 0;
  for (const change of changes) {
    const length = change.value.length;
    if (change.added) {
      pushSegment(rightSegs, change.value, true);
      rightAt += length;
    } else if (change.removed) {
      pushSegment(leftSegs, change.value, true);
      leftAt += length;
    } else {
      // A shared run takes each side's own spelling, which only differs from
      // the other side's when case is being ignored.
      pushSegment(leftSegs, left.slice(leftAt, leftAt + length), false);
      pushSegment(rightSegs, right.slice(rightAt, rightAt + length), false);
      leftAt += length;
      rightAt += length;
      shared += change.value.trim().length;
    }
  }
  const longest = Math.max(left.trim().length, right.trim().length);
  if (longest > 0 && shared / longest < MIN_SIMILARITY) return null;
  return { leftSegs, rightSegs };
}

/**
 * Compares two texts line by line and returns everything a rendered diff
 * needs: paired rows with line numbers and intraline highlights, counts, and
 * where each change block starts. Pure; the page only draws the result.
 *
 * A final newline is a terminator, so "A" and "A\n" are the same text here, and
 * CRLF and LF endings compare equal; both facts are reported as flags rather
 * than as a wall of changed lines. `unifiedDiff` is the byte-exact view.
 */
export function diffDocuments(a: string, b: string, opts: LineDiffOptions = {}): DiffResult {
  const aRaw = splitLines(a);
  const bRaw = splitLines(b);
  const aLines = aRaw.map(stripCr);
  const bLines = bRaw.map(stripCr);
  const aKeys = aRaw.map((line) => comparisonKey(line, opts));
  const bKeys = bRaw.map((line) => comparisonKey(line, opts));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const { ops, approximate } = opts.ignoreBlankLines
    ? computeOpsIgnoringBlanks(aKeys, bKeys, timeoutMs)
    : computeOps(aKeys, bKeys, timeoutMs);

  const intraline = opts.intraline ?? "words";
  const rows: DiffRow[] = [];
  const blockStarts: number[] = [];
  let additions = 0;
  let deletions = 0;
  let changed = 0;
  let unchanged = 0;
  let intralinePairs = 0;
  let intralineCapped = false;

  let i = 0;
  while (i < ops.length) {
    const op = ops[i];
    if (op.kind === "same") {
      rows.push({
        kind: "same",
        leftNo: op.a === -1 ? null : op.a + 1,
        rightNo: op.b === -1 ? null : op.b + 1,
        left: op.a === -1 ? null : aLines[op.a],
        right: op.b === -1 ? null : bLines[op.b],
      });
      unchanged++;
      i++;
      continue;
    }

    // One change block: every consecutive remove and add, paired positionally.
    const removes: number[] = [];
    const adds: number[] = [];
    while (i < ops.length && ops[i].kind !== "same") {
      if (ops[i].kind === "remove") removes.push(ops[i].a);
      else adds.push(ops[i].b);
      i++;
    }
    blockStarts.push(rows.length);
    additions += adds.length;
    deletions += removes.length;
    const pairs = Math.min(removes.length, adds.length);
    for (let k = 0; k < pairs; k++) {
      const left = aLines[removes[k]];
      const right = bLines[adds[k]];
      const row: DiffRow = {
        kind: "change",
        leftNo: removes[k] + 1,
        rightNo: adds[k] + 1,
        left,
        right,
      };
      if (intraline !== "none") {
        if (
          intralinePairs >= MAX_INTRALINE_PAIRS ||
          left.length > MAX_INTRALINE_LENGTH ||
          right.length > MAX_INTRALINE_LENGTH
        ) {
          intralineCapped = true;
        } else {
          intralinePairs++;
          const segs = intralineSegments(left, right, intraline, opts.ignoreCase === true);
          if (segs) {
            row.leftSegs = segs.leftSegs;
            row.rightSegs = segs.rightSegs;
          }
        }
      }
      rows.push(row);
      changed++;
    }
    for (let k = pairs; k < removes.length; k++) {
      rows.push({
        kind: "remove",
        leftNo: removes[k] + 1,
        rightNo: null,
        left: aLines[removes[k]],
        right: null,
      });
    }
    for (let k = pairs; k < adds.length; k++) {
      rows.push({
        kind: "add",
        leftNo: null,
        rightNo: adds[k] + 1,
        left: null,
        right: bLines[adds[k]],
      });
    }
  }

  const aCrlf = aRaw.some((line) => line.endsWith("\r"));
  const bCrlf = bRaw.some((line) => line.endsWith("\r"));
  return {
    rows,
    stats: {
      additions,
      deletions,
      changed,
      unchanged,
      blocks: blockStarts.length,
      leftLines: aLines.length,
      rightLines: bLines.length,
      identical: additions === 0 && deletions === 0,
    },
    blockStarts,
    approximate,
    intralineCapped,
    lineEndingsDiffer: aLines.length > 0 && bLines.length > 0 && aCrlf !== bCrlf,
    finalNewlineDiffers: a !== "" && b !== "" && a.endsWith("\n") !== b.endsWith("\n"),
  };
}

/* ------------------------------------------------------------------ *
 * Folding unchanged regions
 * ------------------------------------------------------------------ */

export type DisplayItem =
  | { type: "row"; index: number; row: DiffRow }
  | { type: "fold"; start: number; end: number; count: number };

/** A run shorter than this is shown rather than hidden behind an expander. */
const MIN_FOLD = 4;

/**
 * Turns rows into what the page lists: rows, and `fold` markers standing in
 * for long unchanged runs. `context` unchanged rows stay visible on each side
 * of a change. A fold whose `start` is in `expanded` is shown in full. Nothing
 * folds when there are no changes at all.
 */
export function foldRows(
  rows: readonly DiffRow[],
  context: number,
  expanded: ReadonlySet<number> = new Set(),
): DisplayItem[] {
  const keep = Math.max(0, Math.floor(context));
  const items: DisplayItem[] = [];
  const hasChange = rows.some((row) => row.kind !== "same");
  let i = 0;
  while (i < rows.length) {
    if (rows[i].kind !== "same" || !hasChange) {
      items.push({ type: "row", index: i, row: rows[i] });
      i++;
      continue;
    }
    let j = i;
    while (j < rows.length && rows[j].kind === "same") j++;
    // Context is kept only on the sides that actually touch a change.
    const foldStart = i === 0 ? i : i + keep;
    const foldEnd = j === rows.length ? j : j - keep;
    const count = foldEnd - foldStart;
    if (count >= MIN_FOLD && !expanded.has(foldStart)) {
      for (let k = i; k < foldStart; k++) items.push({ type: "row", index: k, row: rows[k] });
      items.push({ type: "fold", start: foldStart, end: foldEnd, count });
      for (let k = foldEnd; k < j; k++) items.push({ type: "row", index: k, row: rows[k] });
    } else {
      for (let k = i; k < j; k++) items.push({ type: "row", index: k, row: rows[k] });
    }
    i = j;
  }
  return items;
}

/** One line of the single-column (unified) view. */
export type UnifiedItem =
  | {
      type: "line";
      /** Index of the row this line came from, for change navigation. */
      index: number;
      kind: "same" | "add" | "remove";
      leftNo: number | null;
      rightNo: number | null;
      text: string;
      segs?: Segment[];
    }
  | { type: "fold"; start: number; end: number; count: number };

/**
 * Re-lists folded rows for the single-column view: within each change block
 * every removed line comes first, then every added line, the way a patch
 * reads. A `change` row therefore becomes two lines.
 */
export function unifiedItems(items: readonly DisplayItem[]): UnifiedItem[] {
  const out: UnifiedItem[] = [];
  let adds: UnifiedItem[] = [];
  const flush = () => {
    out.push(...adds);
    adds = [];
  };
  for (const item of items) {
    if (item.type === "fold") {
      flush();
      out.push(item);
      continue;
    }
    const { row, index } = item;
    if (row.kind === "same") {
      flush();
      out.push({
        type: "line",
        index,
        kind: "same",
        leftNo: row.leftNo,
        rightNo: row.rightNo,
        text: row.left ?? row.right ?? "",
      });
      continue;
    }
    if (row.left !== null) {
      out.push({
        type: "line",
        index,
        kind: "remove",
        leftNo: row.leftNo,
        rightNo: null,
        text: row.left,
        segs: row.leftSegs,
      });
    }
    if (row.right !== null) {
      adds.push({
        type: "line",
        index,
        kind: "add",
        leftNo: null,
        rightNo: row.rightNo,
        text: row.right,
        segs: row.rightSegs,
      });
    }
  }
  flush();
  return out;
}

/* ------------------------------------------------------------------ *
 * Unified diff (a patch `patch` and `git apply` accept)
 * ------------------------------------------------------------------ */

export interface UnifiedOptions {
  /** Unchanged lines around each hunk. Defaults to 3. */
  context?: number;
  /** Names for the `---` and `+++` header lines. */
  fromName?: string;
  toName?: string;
  timeoutMs?: number;
}

const NO_NEWLINE = "\\ No newline at end of file";

/**
 * Builds a standard unified diff. Always byte-exact: no ignore option applies,
 * line endings are kept, and a missing final newline is recorded, so applying
 * the patch to `a` yields exactly `b`. Returns "" when the texts are identical.
 */
export function unifiedDiff(a: string, b: string, opts: UnifiedOptions = {}): string {
  if (a === b) return "";
  const aLines = splitLines(a);
  const bLines = splitLines(b);
  const aOpen = a !== "" && !a.endsWith("\n");
  const bOpen = b !== "" && !b.endsWith("\n");
  // A last line with no newline is a different line from the same text with
  // one, so it gets a key no real line can have.
  const keyOf = (lines: string[], open: boolean) =>
    lines.map((line, i) => (open && i === lines.length - 1 ? `${line}\n<no newline>` : line));
  const { ops } = computeOps(
    keyOf(aLines, aOpen),
    keyOf(bLines, bOpen),
    opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );

  const context = Math.min(1000, Math.max(0, Math.floor(opts.context ?? 3)));
  const changeIdx: number[] = [];
  ops.forEach((op, i) => {
    if (op.kind !== "same") changeIdx.push(i);
  });
  if (changeIdx.length === 0) return "";

  // Lines consumed on each side before op i, for the hunk headers.
  const aBefore = new Array<number>(ops.length + 1);
  const bBefore = new Array<number>(ops.length + 1);
  aBefore[0] = 0;
  bBefore[0] = 0;
  ops.forEach((op, i) => {
    aBefore[i + 1] = aBefore[i] + (op.kind === "add" ? 0 : 1);
    bBefore[i + 1] = bBefore[i] + (op.kind === "remove" ? 0 : 1);
  });

  const out: string[] = [`--- ${opts.fromName ?? "original"}`, `+++ ${opts.toName ?? "changed"}`];
  let c = 0;
  while (c < changeIdx.length) {
    const first = changeIdx[c];
    let last = first;
    while (c + 1 < changeIdx.length && changeIdx[c + 1] - last <= 2 * context + 1) {
      c++;
      last = changeIdx[c];
    }
    c++;
    const from = Math.max(0, first - context);
    const to = Math.min(ops.length, last + context + 1);
    const aCount = aBefore[to] - aBefore[from];
    const bCount = bBefore[to] - bBefore[from];
    const aStart = aCount === 0 ? aBefore[from] : aBefore[from] + 1;
    const bStart = bCount === 0 ? bBefore[from] : bBefore[from] + 1;
    out.push(`@@ -${aStart},${aCount} +${bStart},${bCount} @@`);
    for (let i = from; i < to; i++) {
      const op = ops[i];
      if (op.kind === "add") {
        out.push(`+${bLines[op.b]}`);
        if (bOpen && op.b === bLines.length - 1) out.push(NO_NEWLINE);
      } else {
        out.push(`${op.kind === "remove" ? "-" : " "}${aLines[op.a]}`);
        if (aOpen && op.a === aLines.length - 1) out.push(NO_NEWLINE);
      }
    }
  }
  return `${out.join("\n")}\n`;
}

/* ------------------------------------------------------------------ *
 * Lines mode as plain text (the curl endpoint and pipelines output)
 * ------------------------------------------------------------------ */

function summary(additions: number, removals: number): string {
  const a = `${additions} addition${additions === 1 ? "" : "s"}`;
  const r = `${removals} removal${removals === 1 ? "" : "s"}`;
  return `${a}, ${r}.`;
}

function formatLinesDiff(a: string, b: string, opts: DiffOpts): string {
  const result = diffDocuments(a, b, {
    ignoreWhitespace: opts.ignoreWhitespace === true,
    ignoreCase: opts.ignoreCase === true,
    ignoreBlankLines: opts.ignoreBlankLines === true,
    intraline: "none",
  });
  if (result.stats.identical) return "No differences.";

  // Rows pair a removal with its replacement; plain text wants each block as
  // every removal, then every addition.
  const entries: { kind: OpKind; text: string }[] = [];
  let pendingAdds: string[] = [];
  const flushAdds = () => {
    for (const text of pendingAdds) entries.push({ kind: "add", text });
    pendingAdds = [];
  };
  for (const row of result.rows) {
    if (row.kind === "same") {
      flushAdds();
      entries.push({ kind: "same", text: row.left ?? row.right ?? "" });
    } else {
      if (row.left !== null) entries.push({ kind: "remove", text: row.left });
      if (row.right !== null) pendingAdds.push(row.right);
    }
  }
  flushAdds();

  const context = Math.min(10, Math.max(0, Math.floor(opts.context ?? 3)));
  const maxRun = 2 * context + 1;
  const out: string[] = [];

  let i = 0;
  while (i < entries.length) {
    const entry = entries[i];
    if (entry.kind !== "same") {
      out.push((entry.kind === "add" ? "+ " : "- ") + entry.text);
      i++;
      continue;
    }

    let j = i;
    while (j < entries.length && entries[j].kind === "same") j++;
    const runLength = j - i;

    if (runLength <= maxRun) {
      for (let k = i; k < j; k++) out.push("  " + entries[k].text);
    } else {
      for (let k = i; k < i + context; k++) out.push("  " + entries[k].text);
      const collapsed = runLength - 2 * context;
      out.push(`... ${collapsed} unchanged lines ...`);
      for (let k = j - context; k < j; k++) out.push("  " + entries[k].text);
    }
    i = j;
  }

  out.push("");
  out.push(summary(result.stats.additions, result.stats.deletions));
  return out.join("\n");
}

/* ------------------------------------------------------------------ *
 * Words / chars mode
 * ------------------------------------------------------------------ */

export interface InlinePart {
  kind: "same" | "add" | "remove";
  text: string;
}

export interface InlineResult {
  parts: InlinePart[];
  /** Word or character tokens added and removed. */
  additions: number;
  deletions: number;
  identical: boolean;
}

/**
 * A whole-document inline diff: one flowing text with inserted and deleted
 * words (or characters) marked. Suits prose, where line breaks are incidental.
 */
export function diffInline(
  a: string,
  b: string,
  mode: "words" | "chars",
  opts: { ignoreCase?: boolean; timeoutMs?: number } = {},
): InlineResult {
  const options = {
    ignoreCase: opts.ignoreCase === true,
    timeout: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };
  const changes = mode === "words" ? diffWordsWithSpace(a, b, options) : diffChars(a, b, options);
  if (!changes) {
    throw new ToolError(
      "too-large",
      `These texts are too large or too different for a ${mode === "words" ? "word" : "character"} level comparison.`,
      "Switch to Lines, which handles large inputs and still highlights changes inside each line.",
    );
  }

  let additions = 0;
  let deletions = 0;
  const parts: InlinePart[] = [];
  for (const change of changes) {
    if (change.added) {
      additions += change.count ?? 1;
      parts.push({ kind: "add", text: change.value });
    } else if (change.removed) {
      deletions += change.count ?? 1;
      parts.push({ kind: "remove", text: change.value });
    } else {
      parts.push({ kind: "same", text: change.value });
    }
  }
  return { parts, additions, deletions, identical: additions === 0 && deletions === 0 };
}

function formatInlineDiff(a: string, b: string, opts: DiffOpts, mode: "words" | "chars"): string {
  const result = diffInline(a, b, mode, { ignoreCase: opts.ignoreCase === true });
  if (result.identical) return "No differences.";
  const text = result.parts
    .map((part) =>
      part.kind === "add"
        ? `[+${part.text}+]`
        : part.kind === "remove"
          ? `[-${part.text}-]`
          : part.text,
    )
    .join("");
  return `${text}\n\n${summary(result.additions, result.deletions)}`;
}

/* ------------------------------------------------------------------ *
 * JSON / YAML semantic mode
 * ------------------------------------------------------------------ */

function parseSide(text: string, mode: "json" | "yaml", side: "A" | "B"): unknown {
  if (mode === "json") {
    try {
      return JSON.parse(text);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new ToolError(
        "invalid-json",
        `Side ${side} is not valid JSON: ${reason}`,
        "Check for a trailing comma, a missing comma or brace, unquoted keys, or single quotes where JSON requires double quotes.",
      );
    }
  }
  try {
    return parseYaml(text);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new ToolError(
      "invalid-yaml",
      `Side ${side} is not valid YAML: ${reason}`,
      "Check indentation, and make sure lists and mappings are indented consistently.",
    );
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  return typeof a === "number" && typeof b === "number" && Number.isNaN(a) && Number.isNaN(b);
}

export interface SemanticEntry {
  kind: "added" | "removed" | "changed";
  path: string;
  before?: unknown;
  after?: unknown;
}

function walkDiff(a: unknown, b: unknown, path: string, out: SemanticEntry[]): void {
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const childPath = `${path}[${i}]`;
      if (i >= a.length) out.push({ kind: "added", path: childPath, after: b[i] });
      else if (i >= b.length) out.push({ kind: "removed", path: childPath, before: a[i] });
      else walkDiff(a[i], b[i], childPath, out);
    }
    return;
  }

  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
      const childPath = path ? `${path}.${key}` : key;
      const hasA = Object.prototype.hasOwnProperty.call(a, key);
      const hasB = Object.prototype.hasOwnProperty.call(b, key);
      if (!hasA) out.push({ kind: "added", path: childPath, after: b[key] });
      else if (!hasB) out.push({ kind: "removed", path: childPath, before: a[key] });
      else walkDiff(a[key], b[key], childPath, out);
    }
    return;
  }

  if (!valuesEqual(a, b))
    out.push({ kind: "changed", path: path || "(root)", before: a, after: b });
}

/** A value as the semantic views print it: compact JSON, or "undefined". */
export function formatValue(value: unknown): string {
  return value === undefined ? "undefined" : JSON.stringify(value);
}

/**
 * Parses both sides as JSON or YAML and lists what differs by path. Key order
 * and formatting are not differences. Throws a ToolError naming the side that
 * does not parse.
 */
export function diffSemantic(a: string, b: string, mode: "json" | "yaml"): SemanticEntry[] {
  const parsedA = parseSide(a, mode, "A");
  const parsedB = parseSide(b, mode, "B");
  const entries: SemanticEntry[] = [];
  walkDiff(parsedA, parsedB, "", entries);
  return entries;
}

function formatSemanticEntry(entry: SemanticEntry): string {
  const label = entry.kind.padEnd(9);
  if (entry.kind === "added") return `${label}${entry.path}: ${formatValue(entry.after)}`;
  if (entry.kind === "removed") return `${label}${entry.path}`;
  return `${label}${entry.path}: ${formatValue(entry.before)} -> ${formatValue(entry.after)}`;
}

function formatSemanticDiff(a: string, b: string, mode: "json" | "yaml"): string {
  const entries = diffSemantic(a, b, mode);
  if (entries.length === 0) return "No semantic differences.";
  return entries.map(formatSemanticEntry).join("\n");
}

/* ------------------------------------------------------------------ *
 * run
 * ------------------------------------------------------------------ */

/**
 * `input` is either `[original, changed]` or one string holding both texts
 * around a `=====` line (the curl endpoint and the pipelines tool).
 */
export function run(input: string | readonly string[], opts: DiffOpts): string {
  const [a, b] = resolveDocuments(input);
  const mode = (opts.mode || "lines") as DiffMode;

  switch (mode) {
    case "lines":
      if (opts.format === "unified") {
        return unifiedDiff(a, b, { context: opts.context }) || "No differences.";
      }
      return formatLinesDiff(a, b, opts);
    case "words":
      return formatInlineDiff(a, b, opts, "words");
    case "chars":
      return formatInlineDiff(a, b, opts, "chars");
    case "json":
      return formatSemanticDiff(a, b, "json");
    case "yaml":
      return formatSemanticDiff(a, b, "yaml");
    default:
      throw new ToolError(
        "unknown-mode",
        `Unknown mode "${String(opts.mode)}".`,
        "Pick one of: lines, words, chars, json, yaml.",
      );
  }
}

export default { run } satisfies ToolLogic<string | readonly string[], string, DiffOpts>;

/* ------------------------------------------------------------------ *
 * Telling text from binary
 * ------------------------------------------------------------------ */

/** Characters inspected by `looksBinary`; enough to judge, cheap on huge files. */
const BINARY_SAMPLE = 8192;

/** U+FFFD, the character a failed UTF-8 decode leaves behind. */
const REPLACEMENT_CHAR = String.fromCharCode(0xfffd);

/**
 * True when decoded file text is almost certainly a binary file read as UTF-8:
 * it holds a NUL character, or more than one in ten of its first characters
 * are the U+FFFD replacement character a failed decode leaves behind.
 */
export function looksBinary(text: string): boolean {
  const sample = text.slice(0, BINARY_SAMPLE);
  if (sample.includes("\u0000")) return true;
  if (sample.length === 0) return false;
  let replaced = 0;
  for (const ch of sample) if (ch === REPLACEMENT_CHAR) replaced++;
  return replaced / sample.length > 0.1;
}

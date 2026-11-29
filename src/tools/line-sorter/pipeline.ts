/**
 * The Line Tools pipeline: every operation the panel offers, applied in one
 * fixed, visible order so the result never depends on which toggle was
 * flipped last.
 *
 *   1. split      (lines, or a custom delimiter)
 *   2. trim
 *   3. remove empty
 *   4. filter     (keep or drop lines matching text or a regex)
 *   5. dedupe     (keep first, keep last, only duplicated, only unique)
 *   6. sort       (A to Z, natural, by length, shuffle), then reverse
 *   7. prefix and suffix
 *   8. number lines
 *   9. join       (line breaks, or a custom delimiter)
 *
 * `run()` in index.ts stays the single operation contract for the curl
 * endpoint and old shared links; this is the richer surface the panel calls.
 * Pure: no DOM, and shuffle takes a seed.
 */
import { ToolError } from "../types";
import { compareLines, shuffleLines } from "./index";

export type SortMode = "none" | "az" | "natural" | "length" | "shuffle";
export type DedupeMode = "off" | "first" | "last" | "duplicates" | "unique";
export type FilterMode = "keep" | "drop";

export interface PipelineOpts {
  /** Delimiter the input is split on. Empty means line breaks. Escapes \n, \t, \\ are read. */
  split: string;
  trim: boolean;
  removeEmpty: boolean;
  /** Filter pattern; empty disables the filter step. */
  filter: string;
  filterMode: FilterMode;
  filterRegex: boolean;
  dedupe: DedupeMode;
  sort: SortMode;
  reverse: boolean;
  /** One flag for every comparison: filter, dedupe, and sort. */
  caseInsensitive: boolean;
  /** Shuffle seed; empty means a fresh random order each run. */
  seed: string;
  prefix: string;
  suffix: string;
  number: boolean;
  /** Delimiter the result is joined with. Empty means line breaks. Escapes are read. */
  join: string;
}

export const DEFAULT_PIPELINE: PipelineOpts = {
  split: "",
  trim: false,
  removeEmpty: false,
  filter: "",
  filterMode: "keep",
  filterRegex: false,
  dedupe: "off",
  sort: "none",
  reverse: false,
  caseInsensitive: false,
  seed: "",
  prefix: "",
  suffix: "",
  number: false,
  join: "",
};

export interface PipelineStats {
  /** Items after the split, before anything is removed. */
  input: number;
  output: number;
  emptyRemoved: number;
  filteredOut: number;
  duplicatesRemoved: number;
}

export interface PipelineResult {
  lines: string[];
  text: string;
  stats: PipelineStats;
}

/** Reads the handful of escapes a delimiter box needs: \n, \t, \r, and \\. */
export function readDelimiter(raw: string): string {
  return raw.replace(/\\([ntr\\])/g, (_m, ch: string) => {
    if (ch === "n") return "\n";
    if (ch === "t") return "\t";
    if (ch === "r") return "\r";
    return "\\";
  });
}

/** True when the filter step would run a visitor supplied regular expression. */
export function usesRegexFilter(opts: Pick<PipelineOpts, "filter" | "filterRegex">): boolean {
  return opts.filterRegex && opts.filter !== "";
}

/**
 * Compiles the filter pattern without running it, so a caller can reject a
 * malformed pattern up front. Compiling never backtracks; only matching can
 * hang, which is why the panel runs a regex filter in a worker it can stop.
 * Returns the ToolError for a bad pattern, or null when it compiles.
 */
export function checkFilterRegex(
  opts: Pick<PipelineOpts, "filter" | "filterRegex" | "caseInsensitive">,
): ToolError | null {
  if (!usesRegexFilter(opts)) return null;
  try {
    new RegExp(opts.filter, opts.caseInsensitive ? "iu" : "u");
    return null;
  } catch (e) {
    return new ToolError(
      "bad-regex",
      `The filter is not a valid regular expression: ${e instanceof Error ? e.message : String(e)}`,
      "Fix the pattern, or turn Regex off to match the text literally.",
    );
  }
}

function buildFilter(opts: PipelineOpts): ((line: string) => boolean) | null {
  if (opts.filter === "") return null;
  if (opts.filterRegex) {
    const problem = checkFilterRegex(opts);
    if (problem) throw problem;
    const re = new RegExp(opts.filter, opts.caseInsensitive ? "iu" : "u");
    return (line) => re.test(line);
  }
  if (opts.caseInsensitive) {
    const needle = opts.filter.toLowerCase();
    return (line) => line.toLowerCase().includes(needle);
  }
  return (line) => line.includes(opts.filter);
}

function dedupeLines(lines: string[], mode: DedupeMode, caseInsensitive: boolean): string[] {
  if (mode === "off") return lines;
  const keyOf = (line: string) => (caseInsensitive ? line.toLowerCase() : line);
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(keyOf(line), (counts.get(keyOf(line)) ?? 0) + 1);

  if (mode === "unique") return lines.filter((line) => counts.get(keyOf(line)) === 1);

  if (mode === "last") {
    const seen = new Set<string>();
    const out: string[] = [];
    for (let i = lines.length - 1; i >= 0; i--) {
      const key = keyOf(lines[i]!);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(lines[i]!);
    }
    return out.reverse();
  }

  // "first" keeps one of everything; "duplicates" keeps one of each repeated line.
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    const key = keyOf(line);
    if (seen.has(key)) continue;
    seen.add(key);
    if (mode === "duplicates" && counts.get(key) === 1) continue;
    out.push(line);
  }
  return out;
}

function sortLines(lines: string[], opts: PipelineOpts): string[] {
  switch (opts.sort) {
    case "az":
      return [...lines].sort((a, b) => compareLines(a, b, false, opts.caseInsensitive));
    case "natural":
      return [...lines].sort((a, b) => compareLines(a, b, true, opts.caseInsensitive));
    case "length":
      // Array.prototype.sort is stable, so equal lengths keep their order.
      return [...lines].sort((a, b) => a.length - b.length);
    case "shuffle":
      return shuffleLines(lines, opts.seed);
    default:
      return lines;
  }
}

/** Runs the whole pipeline. Empty input yields an empty result, never an error. */
export function processLines(input: string, options: Partial<PipelineOpts> = {}): PipelineResult {
  const opts: PipelineOpts = { ...DEFAULT_PIPELINE, ...options };
  const raw = input ?? "";
  const stats: PipelineStats = {
    input: 0,
    output: 0,
    emptyRemoved: 0,
    filteredOut: 0,
    duplicatesRemoved: 0,
  };
  if (raw === "") return { lines: [], text: "", stats };

  const splitOn = readDelimiter(opts.split);
  let lines = splitOn === "" ? raw.split(/\r?\n/) : raw.split(splitOn);
  stats.input = lines.length;

  if (opts.trim) lines = lines.map((line) => line.trim());

  if (opts.removeEmpty) {
    const before = lines.length;
    lines = lines.filter((line) => line.length > 0);
    stats.emptyRemoved = before - lines.length;
  }

  const matches = buildFilter(opts);
  if (matches) {
    const before = lines.length;
    const keep = opts.filterMode === "keep";
    lines = lines.filter((line) => matches(line) === keep);
    stats.filteredOut = before - lines.length;
  }

  const beforeDedupe = lines.length;
  lines = dedupeLines(lines, opts.dedupe, opts.caseInsensitive);
  stats.duplicatesRemoved = beforeDedupe - lines.length;

  lines = sortLines(lines, opts);
  if (opts.reverse) lines = [...lines].reverse();

  if (opts.prefix !== "" || opts.suffix !== "") {
    lines = lines.map((line) => opts.prefix + line + opts.suffix);
  }

  if (opts.number) {
    const width = String(lines.length).length;
    lines = lines.map((line, i) => `${String(i + 1).padStart(width, " ")}. ${line}`);
  }

  stats.output = lines.length;
  const joinWith = readDelimiter(opts.join);
  return { lines, text: lines.join(joinWith === "" ? "\n" : joinWith), stats };
}

/**
 * Maps the legacy single `operation` option (old shared links, the curl API)
 * onto pipeline options, so a link made before the panel existed opens to the
 * same result.
 */
export function fromLegacyOperation(operation: string): Partial<PipelineOpts> {
  switch (operation) {
    case "sort-az":
      return { sort: "az" };
    case "sort-za":
      return { sort: "az", reverse: true };
    case "sort-natural":
      return { sort: "natural" };
    case "sort-length":
      return { sort: "length" };
    case "dedupe":
      return { dedupe: "first" };
    case "reverse":
      return { reverse: true };
    case "shuffle":
      return { sort: "shuffle" };
    default:
      return {};
  }
}

/**
 * The draws behind the Random Picker panel that `run()` does not cover: list
 * parsing with dedupe and weights, picks with replacement, weighted picks,
 * teams by size, and number ranges. Pure: every function takes its random
 * source as `next`, a `() => number` in [0, 1) from `getRng` in index.ts.
 */
import { ToolError } from "../types";
import { parseLines, shuffle } from "./index";

export interface WeightedItem {
  item: string;
  weight: number;
}

/** One item per line, trimmed, blanks dropped; optionally first-seen dedupe. */
export function parseItems(text: string, dedupe = false): string[] {
  const items = parseLines(text);
  if (!dedupe) return items;
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = item.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** How many lines `parseItems(text, true)` would drop as repeats. */
export function countDuplicates(text: string): number {
  return parseItems(text).length - parseItems(text, true).length;
}

const WEIGHT_RE = /^(.*\S)\s*[,\t]\s*(\d+(?:\.\d+)?)$/;

/**
 * "item, weight" per line. The weight is whatever follows the LAST comma or
 * tab, so an item may itself contain commas. A line with no numeric tail
 * weighs 1. Repeated items add their weights together.
 */
export function parseWeighted(text: string): WeightedItem[] {
  const totals = new Map<string, WeightedItem>();
  for (const line of parseLines(text)) {
    const m = WEIGHT_RE.exec(line);
    const item = m ? m[1]! : line;
    const weight = m ? Number(m[2]) : 1;
    if (!(weight > 0)) continue;
    const key = item.toLowerCase();
    const existing = totals.get(key);
    if (existing) existing.weight += weight;
    else totals.set(key, { item, weight });
  }
  return [...totals.values()];
}

function requireItems(length: number): void {
  if (length === 0)
    throw new ToolError(
      "empty-input",
      "The list is empty.",
      "Type or paste at least one item, one per line.",
    );
}

function requireCount(count: number, max: number): number {
  const n = Math.floor(count);
  if (!Number.isFinite(n) || n < 1 || n > max)
    throw new ToolError(
      "bad-count",
      `Count must be between 1 and ${max.toLocaleString("en-US")}.`,
      "Set a whole number in that range.",
    );
  return n;
}

/** Hard cap on how many results one draw may produce. */
export const MAX_DRAW = 10_000;

/** `count` independent picks; the same item can come up more than once. */
export function pickWithReplacement(items: string[], count: number, next: () => number): string[] {
  requireItems(items.length);
  const n = requireCount(count, MAX_DRAW);
  return Array.from({ length: n }, () => items[Math.floor(next() * items.length)]!);
}

/** `count` distinct picks, in draw order. */
export function pickDistinct(items: string[], count: number, next: () => number): string[] {
  requireItems(items.length);
  const n = requireCount(count, MAX_DRAW);
  if (n > items.length)
    throw new ToolError(
      "not-enough-items",
      `Cannot pick ${n} different items from a list of ${items.length}.`,
      "Lower the count, add items, or allow repeats.",
    );
  return shuffle(items, next).slice(0, n);
}

function weightedIndex(pool: WeightedItem[], next: () => number): number {
  const total = pool.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = next() * total;
  for (let i = 0; i < pool.length; i++) {
    roll -= pool[i]!.weight;
    if (roll < 0) return i;
  }
  return pool.length - 1;
}

/**
 * Picks in proportion to weight. Without replacement each winner leaves the
 * pool, so the remaining odds rise the way they do when raffle tickets are
 * drawn from a hat.
 */
export function pickWeighted(
  entries: WeightedItem[],
  count: number,
  replacement: boolean,
  next: () => number,
): string[] {
  requireItems(entries.length);
  const n = requireCount(count, MAX_DRAW);
  if (!replacement && n > entries.length)
    throw new ToolError(
      "not-enough-items",
      `Cannot pick ${n} different items from a list of ${entries.length}.`,
      "Lower the count, add items, or allow repeats.",
    );
  const pool = entries.map((entry) => ({ ...entry }));
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const index = weightedIndex(pool, next);
    out.push(pool[index]!.item);
    if (!replacement) pool.splice(index, 1);
  }
  return out;
}

/** Each item's chance of winning a single weighted pick, as a 0 to 1 share. */
export function weightShares(entries: WeightedItem[]): { item: string; share: number }[] {
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  return entries.map((entry) => ({ item: entry.item, share: total ? entry.weight / total : 0 }));
}

/**
 * Shuffles, then deals round robin into `groupCount` groups, so sizes differ
 * by at most one.
 */
export function splitIntoGroups(
  names: string[],
  groupCount: number,
  next: () => number,
): string[][] {
  requireItems(names.length);
  const n = requireCount(groupCount, MAX_DRAW);
  if (n > names.length)
    throw new ToolError(
      "not-enough-items",
      `Cannot split ${names.length} names into ${n} groups.`,
      "Lower the group count or add names.",
    );
  const groups: string[][] = Array.from({ length: n }, () => []);
  shuffle(names, next).forEach((name, i) => groups[i % n]!.push(name));
  return groups;
}

/**
 * Groups of about `size`. The group count is the list length divided by the
 * size, rounded up, and the names are then dealt evenly, so 10 names at size
 * 4 become 4, 3, 3 instead of 4, 4, 2.
 */
export function splitBySize(names: string[], size: number, next: () => number): string[][] {
  requireItems(names.length);
  const n = requireCount(size, MAX_DRAW);
  return splitIntoGroups(names, Math.ceil(names.length / n), next);
}

/** Whole numbers in [min, max]; `unique` draws without repeats. */
export function pickNumbers(
  min: number,
  max: number,
  count: number,
  unique: boolean,
  next: () => number,
): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max))
    throw new ToolError(
      "bad-range",
      "The range needs two numbers.",
      "Type a whole number in both the From and To boxes.",
    );
  const lo = Math.ceil(Math.min(min, max));
  const hi = Math.floor(Math.max(min, max));
  if (lo > hi)
    throw new ToolError(
      "bad-range",
      "There is no whole number in that range.",
      "Widen the range so it holds at least one whole number.",
    );
  const span = hi - lo + 1;
  if (!Number.isSafeInteger(span))
    throw new ToolError("bad-range", "That range is too wide.", "Use a smaller range.");
  const n = requireCount(count, MAX_DRAW);
  if (!unique) return Array.from({ length: n }, () => lo + Math.floor(next() * span));
  if (n > span)
    throw new ToolError(
      "not-enough-items",
      `There are only ${span.toLocaleString("en-US")} whole numbers in that range.`,
      "Lower the count, widen the range, or allow repeats.",
    );
  // Sparse Fisher-Yates: only the swapped slots are stored, so one unique
  // number from a range of a billion does not allocate a billion entries.
  const swapped = new Map<number, number>();
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(next() * (span - i));
    const atJ = swapped.get(j) ?? j;
    const atI = swapped.get(i) ?? i;
    swapped.set(j, atI);
    out.push(lo + atJ);
  }
  return out;
}

/** The seed for the nth draw of a seeded session: the seed itself, then seed#2, seed#3... */
export function drawSeed(seed: string, drawNumber: number): string {
  const base = seed.trim();
  if (!base) return "";
  return drawNumber <= 1 ? base : `${base}#${drawNumber}`;
}

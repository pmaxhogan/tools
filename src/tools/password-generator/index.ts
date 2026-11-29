import { ToolError, type ToolLogic } from "../types";
import { words } from "./wordlist";

export interface PasswordOpts {
  /** 'password' | 'passphrase' | 'pin' */
  mode: string;
  length: number;
  lowercase: boolean;
  uppercase: boolean;
  digits: boolean;
  symbols: boolean;
  excludeAmbiguous: boolean;
  words: number;
  separator: string;
  capitalize: boolean;
  /** Empty = crypto.getRandomValues. Non-empty = deterministic xorshift128. */
  seed: string;
  /** Guarantee at least one character from every enabled set. */
  requireEach?: boolean;
  /** Extra characters to leave out of the pool, typed literally. */
  excludeChars?: string;
  /** Passphrase: append one random digit to one random word. */
  appendNumber?: boolean;
  /** PIN mode: how many digits. */
  pinLength?: number;
  /** How many values to generate at once (1 to 500). */
  count?: number;
  [key: string]: unknown;
}

export type PasswordResult = Record<string, string>;

export const LOWER = "abcdefghijklmnopqrstuvwxyz";
export const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const DIGITS = "0123456789";
export const SYMBOLS = "!@#$%^&*()-_=+[]{}:;,.?/~";
/** Characters that are easy to confuse in most fonts: zero/O, one/l/I, pipe. */
export const AMBIGUOUS_CHARS = "0O1lI|";

/**
 * FNV-1a 32-bit hash, used to turn an arbitrary seed string into xorshift128
 * state words. Four different starting offsets give four decorrelated words.
 */
function fnv1a(str: string, offset: number): number {
  let h = offset >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** xorshift128 PRNG (Marsaglia), seeded deterministically from a string. */
function makeXorshift128(seed: string): () => number {
  let x = fnv1a(seed, 0x811c9dc5);
  let y = fnv1a(`${seed}:1`, 0x9e3779b9);
  let z = fnv1a(`${seed}:2`, 0x85ebca6b);
  let w = fnv1a(`${seed}:3`, 0xc2b2ae35);
  // All-zero state is a fixed point (would emit zeros forever): nudge it off.
  if ((x | y | z | w) === 0) w = 1;
  return function next(): number {
    const t = (x ^ (x << 11)) >>> 0;
    x = y;
    y = z;
    z = w;
    w = w ^ (w >>> 19) ^ (t ^ (t >>> 8));
    w >>>= 0;
    return w;
  };
}

/** crypto.getRandomValues, wrapped to match the xorshift128 next() shape. */
function makeCryptoRng(): () => number {
  return function next(): number {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] as number;
  };
}

function makeRng(seed: string): () => number {
  return seed ? makeXorshift128(seed) : makeCryptoRng();
}

/** Uniform random index in [0, n) via rejection sampling, which avoids modulo bias. */
function randomIndex(n: number, next: () => number): number {
  const limit = Math.floor(0x100000000 / n) * n;
  let r = next();
  while (r >= limit) r = next();
  return r % n;
}

/** The enabled character sets after exclusions, with empty ones dropped. */
export function buildClasses(opts: PasswordOpts): string[] {
  const banned = new Set<string>(opts.excludeChars ?? "");
  if (opts.excludeAmbiguous) for (const c of AMBIGUOUS_CHARS) banned.add(c);
  const sets: string[] = [];
  if (opts.lowercase) sets.push(LOWER);
  if (opts.uppercase) sets.push(UPPER);
  if (opts.digits) sets.push(DIGITS);
  if (opts.symbols) sets.push(SYMBOLS);
  return sets.map((set) => [...set].filter((c) => !banned.has(c)).join("")).filter(Boolean);
}

/**
 * Bits of entropy for `length` characters drawn uniformly from the classes.
 *
 * Without the "one of each" rule this is the textbook log2(pool) * length.
 * With it, the strings that miss a class are not reachable, so the count of
 * valid strings is found by inclusion and exclusion over the classes and the
 * bits drop by a fraction. Computed as a ratio so nothing overflows.
 */
export function passwordEntropyBits(
  classSizes: number[],
  length: number,
  requireEach: boolean,
): number {
  const pool = classSizes.reduce((a, b) => a + b, 0);
  if (pool <= 0 || length <= 0) return 0;
  const base = Math.log2(pool) * length;
  if (!requireEach || classSizes.length < 2) return base;
  let ratio = 0;
  for (let mask = 0; mask < 1 << classSizes.length; mask++) {
    let removed = 0;
    let bitsSet = 0;
    for (let i = 0; i < classSizes.length; i++) {
      if (mask & (1 << i)) {
        removed += classSizes[i] as number;
        bitsSet++;
      }
    }
    const term = Math.pow((pool - removed) / pool, length);
    ratio += bitsSet % 2 === 0 ? term : -term;
  }
  return ratio > 0 ? base + Math.log2(ratio) : 0;
}

/** Guesses per second assumed by every crack-time figure this tool prints. */
export const GUESSES_PER_SECOND = 1e10;

/** One generated secret with the numbers that describe it. */
export interface Generated {
  value: string;
  /** Entropy in bits of the process that produced it. */
  bits: number;
  /** Characters (or words, or digits) each position was drawn from. */
  poolSize: number;
  /** Humanized time to exhaust the space at GUESSES_PER_SECOND. */
  crackTime: string;
}

function finish(value: string, bits: number, poolSize: number): Generated {
  return {
    value,
    bits,
    poolSize,
    crackTime: humanizeCrackTime(Math.pow(2, bits) / GUESSES_PER_SECOND),
  };
}

function generatePassword(opts: PasswordOpts, next: () => number): Generated {
  const classes = buildClasses(opts);
  const pool = classes.join("");
  if (!pool) {
    if (opts.lowercase || opts.uppercase || opts.digits || opts.symbols)
      throw new ToolError(
        "no-charset",
        "Every character in the enabled sets is excluded, so there is nothing to pick from.",
        "Exclude fewer characters, or turn on another character set.",
      );
    throw new ToolError(
      "no-charset",
      "At least one character set must be enabled to generate a password.",
      "Turn on lowercase, uppercase, digits, or symbols.",
    );
  }

  const length = Math.floor(opts.length);
  if (!Number.isFinite(length) || length < 8 || length > 128)
    throw new ToolError(
      "bad-length",
      "Password length must be between 8 and 128.",
      "Set Password length inside that range: 16 or more is a good default.",
    );

  const requireEach = opts.requireEach === true && classes.length > 1;
  const sets = classes.map((c) => new Set(c));
  let value = "";
  // Rejection sampling keeps the result uniform over the strings that satisfy
  // the rule, which is what passwordEntropyBits counts. With 8 or more
  // characters and at most 4 classes the first draw nearly always passes.
  for (let attempt = 0; attempt < 10_000; attempt++) {
    value = Array.from({ length }, () => pool[randomIndex(pool.length, next)] as string).join("");
    if (!requireEach) break;
    if (sets.every((set) => [...value].some((c) => set.has(c)))) break;
  }
  return finish(
    value,
    passwordEntropyBits(
      classes.map((c) => c.length),
      length,
      requireEach,
    ),
    pool.length,
  );
}

function generatePassphrase(opts: PasswordOpts, next: () => number): Generated {
  const count = Math.floor(opts.words);
  if (!Number.isFinite(count) || count < 3 || count > 12)
    throw new ToolError(
      "bad-word-count",
      "Word count must be between 3 and 12.",
      "Set Word count inside that range: six words is the usual diceware recommendation.",
    );

  const picked = Array.from(
    { length: count },
    () => words[randomIndex(words.length, next)] as string,
  );
  const finalWords = opts.capitalize
    ? picked.map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    : picked;
  let bits = Math.log2(words.length) * count;
  if (opts.appendNumber) {
    const at = randomIndex(count, next);
    finalWords[at] = `${finalWords[at]}${randomIndex(10, next)}`;
    bits += Math.log2(10 * count);
  }
  const separator = opts.separator ?? "-";
  return finish(finalWords.join(separator), bits, words.length);
}

function generatePin(opts: PasswordOpts, next: () => number): Generated {
  const length = Math.floor(opts.pinLength ?? 6);
  if (!Number.isFinite(length) || length < 3 || length > 32)
    throw new ToolError(
      "bad-pin-length",
      "PIN length must be between 3 and 32 digits.",
      "Set PIN length inside that range: 6 digits is a common choice.",
    );
  const value = Array.from({ length }, () => DIGITS[randomIndex(10, next)] as string).join("");
  return finish(value, Math.log2(10) * length, 10);
}

/** The mode a set of options selects; anything unknown means "password". */
export function modeOf(opts: PasswordOpts): "password" | "passphrase" | "pin" {
  return opts.mode === "passphrase" ? "passphrase" : opts.mode === "pin" ? "pin" : "password";
}

/**
 * Generates `opts.count` values (default 1) with one random stream, so a seed
 * reproduces the whole batch and the first value of a batch equals the single
 * value the same seed gives.
 */
export function generateMany(opts: PasswordOpts): Generated[] {
  const count = Math.floor(opts.count ?? 1);
  if (!Number.isFinite(count) || count < 1 || count > 500)
    throw new ToolError(
      "bad-count",
      "Count must be between 1 and 500.",
      "Set How many to a whole number in that range.",
    );
  const next = makeRng(opts.seed || "");
  const mode = modeOf(opts);
  const one =
    mode === "passphrase" ? generatePassphrase : mode === "pin" ? generatePin : generatePassword;
  return Array.from({ length: count }, () => one(opts, next));
}

/** Which family a character belongs to, for tinting the displayed value. */
export type CharClass = "lower" | "upper" | "digit" | "symbol";

export function classifyChar(ch: string): CharClass {
  if (ch >= "0" && ch <= "9") return "digit";
  if (ch.toLowerCase() !== ch.toUpperCase()) return ch === ch.toLowerCase() ? "lower" : "upper";
  return "symbol";
}

/** Splits a value into runs of one character class each. */
export function segmentByClass(value: string): { text: string; kind: CharClass }[] {
  const out: { text: string; kind: CharClass }[] = [];
  for (const ch of value) {
    const kind = classifyChar(ch);
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += ch;
    else out.push({ text: ch, kind });
  }
  return out;
}

/** A plain-language grade for an entropy figure. */
export function strengthLabel(bits: number): { label: string; level: 0 | 1 | 2 | 3 | 4 } {
  if (bits < 28) return { label: "Very weak", level: 0 };
  if (bits < 40) return { label: "Weak", level: 1 };
  if (bits < 60) return { label: "Fair", level: 2 };
  if (bits < 80) return { label: "Strong", level: 3 };
  return { label: "Very strong", level: 4 };
}

/** Formats a large positive number: fixed for small, grouped for medium, exponential beyond. */
function formatCount(n: number): string {
  if (n < 1000) return n.toFixed(1);
  if (n < 1e21) return Math.round(n).toLocaleString("en-US");
  return n.toExponential(2);
}

const SECOND = 1;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const YEAR = 365.25 * DAY;
const CENTURY = 100 * YEAR;

/** Humanizes a crack-time duration in seconds, from "instant" up to centuries. */
export function humanizeCrackTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "longer than the heat death of the universe";
  if (seconds < 1) return "instantly";

  const ladder: [string, number][] = [
    ["seconds", SECOND],
    ["minutes", MINUTE],
    ["hours", HOUR],
    ["days", DAY],
    ["years", YEAR],
    ["centuries", CENTURY],
  ];
  let unit = ladder[0] as [string, number];
  for (const entry of ladder) {
    if (seconds >= entry[1]) unit = entry;
  }
  return `${formatCount(seconds / unit[1])} ${unit[0]}`;
}

/** "Crack time @ 10^10/s" with the exponent as superscript digits, built from code points. */
const CRACK_KEY = `Crack time @ 10${String.fromCodePoint(0xb9, 0x2070)}/s`;

const VALUE_KEY = { password: "Password", passphrase: "Passphrase", pin: "PIN" } as const;

export function run(_input: undefined, opts: PasswordOpts): PasswordResult {
  const mode = modeOf(opts);
  const all = generateMany(opts);
  const first = all[0] as Generated;
  const key = VALUE_KEY[mode];
  const out: PasswordResult =
    all.length === 1
      ? { [key]: first.value }
      : Object.fromEntries(all.map((g, i) => [`${key} ${i + 1}`, g.value]));
  out.Entropy = `${first.bits.toFixed(1)} bits`;
  out[CRACK_KEY] = first.crackTime;
  return out;
}

export default { run } satisfies ToolLogic<undefined, PasswordResult, PasswordOpts>;

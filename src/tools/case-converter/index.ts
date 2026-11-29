import { ToolError, type ToolLogic } from "../types";

export interface CaseOpts {
  [key: string]: unknown;
}

export interface CaseResult {
  [label: string]: string;
}

const LABELS = [
  "camelCase",
  "PascalCase",
  "snake_case",
  "SCREAMING_SNAKE_CASE",
  "kebab-case",
  "Title Case",
  "Sentence case",
  "lowercase",
  "UPPERCASE",
  "URL slug",
] as const;

type Label = (typeof LABELS)[number];

const SMALL_WORDS = new Set(["a", "an", "the", "of", "in", "on", "for", "to", "and"]);

/** Split a single alphanumeric chunk at camelCase boundaries, including acronym runs. */
function splitCamel(chunk: string): string[] {
  return chunk
    .replace(/([a-z0-9])([A-Z])/g, "$1\0$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1\0$2")
    .split("\0")
    .filter(Boolean);
}

/**
 * Tokenize a line into words: split on whitespace, underscores, hyphens, and
 * any other run of non-alphanumeric characters, then split camelCase runs
 * (including acronyms, so "parseHTMLDocument" -> parse, HTML, Document).
 */
/** An apostrophe inside a word ("don't") is part of the word, not a separator. */
const INNER_APOSTROPHE = new RegExp("(\\p{L})['\\u2019](?=\\p{L})", "gu");

function tokenize(line: string): string[] {
  return line
    .replace(INNER_APOSTROPHE, "$1")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .flatMap(splitCamel)
    .filter(Boolean);
}

function cap(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}

/** Strip combining diacritical marks after Unicode NFD decomposition (e.g. é -> e). */
const COMBINING_MARKS = new RegExp("[\\u0300-\\u036f]", "g");

function foldDiacritics(s: string): string {
  return s.normalize("NFD").replace(COMBINING_MARKS, "");
}

/**
 * Letters that have no NFD decomposition, so stripping combining marks leaves
 * them untouched and the ASCII filter would then delete them outright
 * ("strasse" must not become "strae"). Lowercase keys; applied after lowering.
 */
const SLUG_FOLDS: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "d",
  ð: "d",
  ł: "l",
  þ: "th",
  ı: "i",
  ħ: "h",
};
const SLUG_FOLD_PATTERN = new RegExp(
  "[\\u00df\\u00e6\\u0153\\u00f8\\u0111\\u00f0\\u0142\\u00fe\\u0131\\u0127]",
  "g",
);

function slugify(tokens: string[]): string {
  const ascii = tokens
    .map((t) =>
      foldDiacritics(t)
        .toLowerCase()
        .replace(SLUG_FOLD_PATTERN, (ch) => SLUG_FOLDS[ch] ?? ch)
        .replace(/[^a-z0-9]/g, ""),
    )
    .filter(Boolean)
    .join("-");
  if (ascii !== "" || tokens.length === 0) return ascii;
  // Nothing survives as ASCII (Japanese, Cyrillic, Greek): keep the words
  // themselves. A Unicode slug is valid in a URL (browsers percent-encode it),
  // and it beats handing back an empty string.
  return tokens.map((t) => t.toLowerCase()).join("-");
}

function emptyForms(): Record<Label, string> {
  return {
    camelCase: "",
    PascalCase: "",
    snake_case: "",
    SCREAMING_SNAKE_CASE: "",
    "kebab-case": "",
    "Title Case": "",
    "Sentence case": "",
    lowercase: "",
    UPPERCASE: "",
    "URL slug": "",
  };
}

function convertLine(line: string): Record<Label, string> {
  const tokens = tokenize(line);
  if (tokens.length === 0) return emptyForms();

  const lower = tokens.map((t) => t.toLowerCase());

  const camelCase = lower[0] + tokens.slice(1).map(cap).join("");
  const PascalCase = tokens.map(cap).join("");
  const snake_case = lower.join("_");
  const SCREAMING_SNAKE_CASE = tokens.map((t) => t.toUpperCase()).join("_");
  const kebabCase = lower.join("-");

  const titleWords = tokens.map((t, i) => {
    const isEdge = i === 0 || i === tokens.length - 1;
    const lw = t.toLowerCase();
    if (!isEdge && SMALL_WORDS.has(lw)) return lw;
    return cap(t);
  });
  const TitleCase = titleWords.join(" ");

  const sentenceJoined = lower.join(" ");
  const SentenceCase = sentenceJoined.charAt(0).toUpperCase() + sentenceJoined.slice(1);

  const lowercase = lower.join(" ");
  const UPPERCASE = tokens.map((t) => t.toUpperCase()).join(" ");
  const urlSlug = slugify(tokens);

  return {
    camelCase,
    PascalCase,
    snake_case,
    SCREAMING_SNAKE_CASE,
    "kebab-case": kebabCase,
    "Title Case": TitleCase,
    "Sentence case": SentenceCase,
    lowercase,
    UPPERCASE,
    "URL slug": urlSlug,
  };
}

/* ------------------------------------------------------------------ */
/* the panel's richer view: every case, with options                   */
/* ------------------------------------------------------------------ */

export interface CaseOptions {
  /**
   * How an acronym is written inside camelCase and PascalCase. "word" treats
   * it as any other word (parseHttpResponse, the common style guide choice);
   * "upper" keeps it capitalized (parseHTTPResponse).
   */
  acronyms: "word" | "upper";
  /** Split a word where letters meet digits, so "response2xx" is two words. */
  splitDigits: boolean;
  /** Convert each line on its own; off treats the whole input as one phrase. */
  perLine: boolean;
}

export const DEFAULT_CASE_OPTIONS: CaseOptions = {
  acronyms: "word",
  splitDigits: false,
  perLine: true,
};

export interface CaseRow {
  id: string;
  /** The row's name, written in its own case where that is possible. */
  label: string;
  /** "identifier" rows rebuild the text from its words; "text" rows keep punctuation. */
  group: "identifier" | "text";
  value: string;
}

function splitDigitRuns(token: string): string[] {
  return token
    .replace(/(\p{L})(\p{N})/gu, "$1\0$2")
    .replace(/(\p{N})(\p{L})/gu, "$1\0$2")
    .split("\0")
    .filter(Boolean);
}

/** The words the converter sees in one line, exactly as the identifier cases will use them. */
export function wordsOf(line: string, splitDigits = false): string[] {
  const tokens = tokenize(line);
  return splitDigits ? tokens.flatMap(splitDigitRuns) : tokens;
}

function isAcronym(token: string): boolean {
  return token.length > 1 && /\p{Lu}/u.test(token) && token === token.toUpperCase();
}

const TITLE_SMALL_WORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "but",
  "by",
  "for",
  "in",
  "nor",
  "of",
  "on",
  "or",
  "per",
  "the",
  "to",
  "via",
  "vs",
]);

const WORD_IN_TEXT = /[\p{L}\p{N}]+(?:['\u2019][\p{L}]+)*/gu;

/** Title Case over running text: punctuation kept, small words lowered except at the edges. */
function titleText(line: string): string {
  const matches = Array.from(line.matchAll(WORD_IN_TEXT));
  const last = matches.length - 1;
  let index = -1;
  return line.replace(WORD_IN_TEXT, (word, offset: number) => {
    index++;
    const lower = word.toLowerCase();
    // The first word of a subtitle is capitalized like the first word of the title.
    const afterColon = /:\s*$/.test(line.slice(0, offset));
    if (index !== 0 && index !== last && !afterColon && TITLE_SMALL_WORDS.has(lower)) return lower;
    // An all caps word in mixed case text is an acronym; leave it alone.
    if (isAcronym(word) && line !== line.toUpperCase()) return word;
    // Interior capitals are deliberate (parseHTTPResponse, iPhone, McDonald):
    // raise the first letter and keep the rest as written.
    if (/\p{Lu}/u.test(word.slice(1)) && /\p{Ll}/u.test(word)) {
      return word.charAt(0).toUpperCase() + word.slice(1);
    }
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  });
}

function capitalizeWords(line: string): string {
  return line.replace(WORD_IN_TEXT, (word) => word.charAt(0).toUpperCase() + word.slice(1));
}

/**
 * Sentence case over running text: lower each word, then raise the first
 * letter of each sentence. A word with deliberate interior capitals
 * (parseHTTPResponse, iPhone) or an acronym inside mixed case text (NASA) is
 * kept as written rather than flattened into "parsehttpresponse".
 */
function sentenceText(line: string): string {
  const shouting = line === line.toUpperCase();
  const lowered = line.replace(WORD_IN_TEXT, (word) => {
    if (!shouting && /\p{Lu}/u.test(word.slice(1))) return word;
    return word.toLowerCase();
  });
  return lowered.replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_m, lead: string, ch: string) => {
    return lead + ch.toUpperCase();
  });
}

function alternating(line: string): string {
  let upper = false;
  let out = "";
  for (const ch of line) {
    if (/\p{L}/u.test(ch)) {
      out += upper ? ch.toUpperCase() : ch.toLowerCase();
      upper = !upper;
    } else {
      out += ch;
    }
  }
  return out;
}

function inverse(line: string): string {
  let out = "";
  for (const ch of line) {
    const lower = ch.toLowerCase();
    out += ch === lower ? ch.toUpperCase() : lower;
  }
  return out;
}

const ROWS: { id: string; label: string; group: CaseRow["group"] }[] = [
  { id: "camel", label: "camelCase", group: "identifier" },
  { id: "pascal", label: "PascalCase", group: "identifier" },
  { id: "snake", label: "snake_case", group: "identifier" },
  { id: "constant", label: "SCREAMING_SNAKE_CASE", group: "identifier" },
  { id: "kebab", label: "kebab-case", group: "identifier" },
  { id: "train", label: "Train-Case", group: "identifier" },
  { id: "cobol", label: "COBOL-CASE", group: "identifier" },
  { id: "dot", label: "dot.case", group: "identifier" },
  { id: "path", label: "path/case", group: "identifier" },
  { id: "flat", label: "flatcase", group: "identifier" },
  { id: "slug", label: "URL slug", group: "identifier" },
  { id: "title", label: "Title Case", group: "text" },
  { id: "sentence", label: "Sentence case", group: "text" },
  { id: "capitalized", label: "Capitalized Words", group: "text" },
  { id: "lower", label: "lowercase", group: "text" },
  { id: "upper", label: "UPPERCASE", group: "text" },
  { id: "alternating", label: "aLtErNaTiNg", group: "text" },
  { id: "inverse", label: "iNVERSE", group: "text" },
];

function convertUnit(text: string, opts: CaseOptions): Record<string, string> {
  const tokens = wordsOf(text, opts.splitDigits);
  const lower = tokens.map((t) => t.toLowerCase());
  const upper = tokens.map((t) => t.toUpperCase());
  const hump = (t: string) => (opts.acronyms === "upper" && isAcronym(t) ? t : cap(t));
  const first = tokens[0] ?? "";
  // A leading acronym still starts lowercase in camelCase (httpRequest), in either style.
  const camel = tokens.length === 0 ? "" : first.toLowerCase() + tokens.slice(1).map(hump).join("");
  return {
    camel,
    pascal: tokens.map(hump).join(""),
    snake: lower.join("_"),
    constant: upper.join("_"),
    kebab: lower.join("-"),
    train: tokens.map(hump).join("-"),
    cobol: upper.join("-"),
    dot: lower.join("."),
    path: lower.join("/"),
    flat: lower.join(""),
    slug: slugify(tokens),
    title: titleText(text),
    sentence: sentenceText(text),
    capitalized: capitalizeWords(text),
    lower: text.toLowerCase(),
    upper: text.toUpperCase(),
    alternating: alternating(text),
    inverse: inverse(text),
  };
}

/**
 * Every case at once, for the panel. The identifier rows rebuild the text from
 * its detected words; the text rows keep spacing and punctuation as typed.
 * With `perLine` each line is converted on its own and rejoined; without it
 * line breaks are just more word separators for the identifier rows.
 */
export function convertAll(input: string, options: Partial<CaseOptions> = {}): CaseRow[] {
  const opts: CaseOptions = { ...DEFAULT_CASE_OPTIONS, ...options };
  const raw = input ?? "";
  const units = opts.perLine ? raw.split(/\r?\n/) : [raw];
  const converted = units.map((unit) => convertUnit(unit, opts));
  return ROWS.map((row) => ({
    ...row,
    value: converted.map((c) => c[row.id] ?? "").join("\n"),
  }));
}

export function run(input: string, _opts: CaseOpts): CaseResult {
  const raw = input ?? "";
  if (!raw.trim())
    throw new ToolError(
      "empty-input",
      "Enter some text to convert.",
      'Type or paste text like "hello world" or "parseHTMLDocument".',
    );

  const lines = raw.split(/\r?\n/);
  const perLine = lines.map(convertLine);

  const result: CaseResult = {};
  for (const label of LABELS) {
    result[label] = perLine.map((f) => f[label]).join("\n");
  }
  return result;
}

export default { run } satisfies ToolLogic<string, CaseResult, CaseOpts>;

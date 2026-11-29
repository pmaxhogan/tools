/**
 * A strict JSON scanner whose only job is to say exactly where and why a
 * document is not JSON.
 *
 * `JSON.parse` already knows, but its message wording and whether it reports a
 * position at all differ between engines and releases (V8, JavaScriptCore and
 * SpiderMonkey each phrase it their own way). This scanner follows RFC 8259
 * token by token, so the reason, line, column and fix hint are identical in
 * every browser, in the Worker, and in the tests. It is only run after
 * `JSON.parse` has already failed, so it costs nothing on the happy path.
 *
 * Pure: no DOM, no globals.
 */

/** What went wrong, as a stable code the UI and the repair step can branch on. */
export type JsonErrorKind =
  | "empty"
  | "trailing-comma"
  | "missing-comma"
  | "missing-colon"
  | "single-quote"
  | "smart-quote"
  | "unquoted-key"
  | "comment"
  | "foreign-literal"
  | "bad-number"
  | "bad-escape"
  | "control-character"
  | "unterminated-string"
  | "unclosed"
  | "mismatched-close"
  | "extra-content"
  | "unexpected";

export interface JsonSyntaxError {
  kind: JsonErrorKind;
  /** One sentence, no trailing period, e.g. "Trailing comma before the closing }". */
  reason: string;
  /** How to fix it. */
  hint: string;
  /** Zero based character offset into the source. */
  offset: number;
  /** One based line and column of `offset`. */
  line: number;
  column: number;
  /** The offending line, windowed around the column when it is very long. */
  lineText: string;
  /** Zero based index into `lineText` where the caret belongs. */
  caret: number;
  /** True when the Repair action is expected to be able to fix this. */
  repairable: boolean;
}

/** Kinds the tolerant parser in repair.ts knows how to rewrite. */
const REPAIRABLE: ReadonlySet<JsonErrorKind> = new Set<JsonErrorKind>([
  "trailing-comma",
  "missing-comma",
  "single-quote",
  "smart-quote",
  "unquoted-key",
  "comment",
  "foreign-literal",
  "bad-number",
  "bad-escape",
  "control-character",
  "unclosed",
  "extra-content",
]);

/** Longest slice of a line shown in the error excerpt. */
const EXCERPT_WIDTH = 120;

export interface LineColumn {
  line: number;
  column: number;
  /** Offset of the first character of the line. */
  lineStart: number;
  /** Offset just past the last character of the line (before its newline). */
  lineEnd: number;
}

/** One based line and column for a character offset. */
export function lineColumnAt(source: string, offset: number): LineColumn {
  const clamped = Math.max(0, Math.min(offset, source.length));
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < clamped; i++) {
    if (source.charCodeAt(i) === 10) {
      line++;
      lineStart = i + 1;
    }
  }
  let lineEnd = source.indexOf("\n", clamped);
  if (lineEnd === -1) lineEnd = source.length;
  if (lineEnd > lineStart && source.charCodeAt(lineEnd - 1) === 13) lineEnd--;
  return { line, column: clamped - lineStart + 1, lineStart, lineEnd };
}

/**
 * The line an offset sits on, cut down to a window around the offset when the
 * line is long (a minified document is one line of megabytes).
 */
export function excerptAt(source: string, offset: number): { lineText: string; caret: number } {
  const { lineStart, lineEnd } = lineColumnAt(source, offset);
  const col = Math.max(0, Math.min(offset, lineEnd) - lineStart);
  const length = lineEnd - lineStart;
  if (length <= EXCERPT_WIDTH) {
    return { lineText: source.slice(lineStart, lineEnd).replace(/\t/g, " "), caret: col };
  }
  const half = Math.floor(EXCERPT_WIDTH / 2);
  let from = Math.max(0, col - half);
  const to = Math.min(length, from + EXCERPT_WIDTH);
  from = Math.max(0, to - EXCERPT_WIDTH);
  const head = from > 0 ? "..." : "";
  const tail = to < length ? "..." : "";
  const body = source.slice(lineStart + from, lineStart + to).replace(/\t/g, " ");
  return { lineText: head + body + tail, caret: head.length + (col - from) };
}

function fail(
  source: string,
  kind: JsonErrorKind,
  offset: number,
  reason: string,
  hint: string,
): JsonSyntaxError {
  const { line, column } = lineColumnAt(source, offset);
  const { lineText, caret } = excerptAt(source, offset);
  return {
    kind,
    reason,
    hint,
    offset,
    line,
    column,
    lineText,
    caret,
    repairable: REPAIRABLE.has(kind),
  };
}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const IDENT_START = /[A-Za-z_$]/;
const IDENT_PART = /[A-Za-z0-9_$]/;
const SMART_QUOTES = "\u201c\u201d\u2018\u2019";

const FOREIGN: Record<string, string> = {
  True: "true",
  False: "false",
  None: "null",
  undefined: "null",
  NaN: "null",
  Infinity: "null",
  TRUE: "true",
  FALSE: "false",
  NULL: "null",
  Null: "null",
  nil: "null",
};

function isWhitespace(code: number): boolean {
  return code === 32 || code === 10 || code === 13 || code === 9;
}

function readWord(source: string, start: number): string {
  let end = start;
  while (end < source.length && IDENT_PART.test(source[end])) end++;
  return source.slice(start, end);
}

/** Printable form of one character for an error message. */
function show(ch: string): string {
  if (ch === "\n") return "a line break";
  if (ch === "\t") return "a tab";
  if (ch === "\r") return "a carriage return";
  return ch;
}

type State = "value" | "valueOrEnd" | "keyOrEnd" | "key" | "colon" | "afterValue";

interface Open {
  bracket: "{" | "[";
  offset: number;
}

/**
 * Returns the first syntax error in `source`, or null when it is valid JSON.
 */
export function findJsonError(source: string): JsonSyntaxError | null {
  const n = source.length;
  const stack: Open[] = [];
  let state: State = "value";
  let lastComma = -1;
  let i = 0;
  // A byte order mark is tolerated by nothing, but it is invisible, so say so.
  if (source.charCodeAt(0) === 0xfeff) {
    return fail(
      source,
      "unexpected",
      0,
      "The document starts with an invisible byte order mark",
      "Remove the BOM character at the very start, or use Repair to strip it.",
    );
  }

  /** Errors shared by every position that expects a value or a key. */
  const foreignToken = (at: number, role: "value" | "key"): JsonSyntaxError => {
    const ch = source[at];
    if (ch === "'") {
      return fail(
        source,
        "single-quote",
        at,
        `Single quotes are not valid JSON ${role === "key" ? "around a key" : "strings"}`,
        'Use double quotes: "like this".',
      );
    }
    if (ch === "`") {
      return fail(
        source,
        "single-quote",
        at,
        "Backtick strings are not valid JSON",
        'Use double quotes: "like this".',
      );
    }
    if (SMART_QUOTES.includes(ch)) {
      return fail(
        source,
        "smart-quote",
        at,
        "Curly (typographic) quotes are not valid JSON",
        'Replace them with straight double quotes ("). Word processors and chat apps swap them in automatically.',
      );
    }
    if (ch === "/" || ch === "#") {
      return fail(
        source,
        "comment",
        at,
        "Comments are not allowed in JSON",
        "Remove the comment, or use Repair to strip every comment.",
      );
    }
    if (IDENT_START.test(ch)) {
      const word = readWord(source, at);
      if (role === "key") {
        return fail(
          source,
          "unquoted-key",
          at,
          `The key ${word} is not quoted`,
          `JSON keys must be double quoted strings: "${word}".`,
        );
      }
      const lower = word.toLowerCase();
      if (word in FOREIGN || lower === "true" || lower === "false" || lower === "null") {
        const want = FOREIGN[word] ?? lower;
        return fail(
          source,
          "foreign-literal",
          at,
          `${word} is not a JSON literal`,
          `JSON spells it ${want}, in lower case. NaN, Infinity and undefined have no JSON form at all.`,
        );
      }
      return fail(
        source,
        "foreign-literal",
        at,
        `Unexpected word ${word.length > 24 ? word.slice(0, 24) + "..." : word}`,
        "A text value must be wrapped in double quotes. The only bare words JSON allows are true, false and null.",
      );
    }
    if (ch === "+" || ch === ".") {
      return fail(
        source,
        "bad-number",
        at,
        ch === "+" ? "A number cannot start with a plus sign" : "A number cannot start with a dot",
        ch === "+" ? "Drop the plus sign." : "Write the leading zero: 0.5 rather than .5.",
      );
    }
    return fail(
      source,
      "unexpected",
      at,
      `Unexpected ${show(ch)} where a ${role} should start`,
      role === "key"
        ? "An object holds comma separated pairs of a double quoted key, a colon and a value."
        : "A value is a string, a number, an object, an array, true, false or null.",
    );
  };

  /** Scans a string that opens at `start`. Returns the offset past it or an error. */
  const scanString = (start: number): number | JsonSyntaxError => {
    let p = start + 1;
    while (p < n) {
      const code = source.charCodeAt(p);
      if (code === 34) return p + 1;
      if (code === 92) {
        const next = source[p + 1];
        if (next === undefined) break;
        if (next === "u") {
          if (!/^[0-9a-fA-F]{4}$/.test(source.slice(p + 2, p + 6))) {
            return fail(
              source,
              "bad-escape",
              p,
              "Invalid unicode escape in a string",
              "A unicode escape is \\u followed by exactly four hex digits, such as \\u00e9.",
            );
          }
          p += 6;
          continue;
        }
        if (!'"\\/bfnrt'.includes(next)) {
          return fail(
            source,
            "bad-escape",
            p,
            `Invalid escape sequence \\${show(next)} in a string`,
            'JSON only allows \\" \\\\ \\/ \\b \\f \\n \\r \\t and \\uXXXX. Write a literal backslash as \\\\.',
          );
        }
        p += 2;
        continue;
      }
      if (code < 32) {
        if (code === 10 || code === 13) {
          return fail(
            source,
            "control-character",
            p,
            "Line break inside a string",
            "A string must end on the line it starts on. Close it with a double quote, or write the line break as \\n.",
          );
        }
        return fail(
          source,
          "control-character",
          p,
          code === 9
            ? "Raw tab character inside a string"
            : "Raw control character inside a string",
          code === 9 ? "Write a tab as \\t." : "Escape it as \\u00XX.",
        );
      }
      p++;
    }
    return fail(
      source,
      "unterminated-string",
      start,
      "This string is never closed",
      "Add the closing double quote.",
    );
  };

  const scanNumber = (start: number): number | JsonSyntaxError => {
    NUMBER.lastIndex = start;
    const m = NUMBER.exec(source);
    if (!m || m[0] === "-" || m[0] === "") {
      return fail(
        source,
        "bad-number",
        start,
        "A minus sign must be followed by a digit",
        "Write a full number such as -1 or -0.5.",
      );
    }
    const end = start + m[0].length;
    const next = source[end];
    if (next !== undefined) {
      const digits = m[0].replace("-", "");
      if (digits === "0" && /[0-9]/.test(next)) {
        return fail(
          source,
          "bad-number",
          start,
          "Numbers cannot have leading zeros",
          "Remove the extra zeros, or quote the value if it is an identifier such as a zip code.",
        );
      }
      if (digits === "0" && (next === "x" || next === "X")) {
        return fail(
          source,
          "bad-number",
          start,
          "Hexadecimal numbers are not valid JSON",
          "Write the number in decimal, or quote it as a string.",
        );
      }
      if (next === ".") {
        return fail(
          source,
          "bad-number",
          end,
          "A decimal point must be followed by a digit",
          "Write 1.0 rather than 1. or drop the dot.",
        );
      }
      if (next === "e" || next === "E") {
        return fail(
          source,
          "bad-number",
          end,
          "An exponent must be followed by digits",
          "Write the exponent in full, such as 1e10.",
        );
      }
      if (next === "_" || IDENT_START.test(next)) {
        return fail(
          source,
          "bad-number",
          end,
          `Unexpected ${next} inside a number`,
          "Numbers are digits only, with an optional fraction and exponent. Quote the value if it is text.",
        );
      }
    }
    return end;
  };

  while (true) {
    while (i < n && isWhitespace(source.charCodeAt(i))) i++;

    if (i >= n) {
      if (state === "afterValue" && stack.length === 0) return null;
      if (stack.length === 0) {
        return fail(
          source,
          "empty",
          n,
          n === 0 || source.trim() === "" ? "The input is empty" : "Unexpected end of input",
          "Paste a JSON document: an object, an array, a string, a number, true, false or null.",
        );
      }
      const open = stack[stack.length - 1];
      const at = lineColumnAt(source, open.offset);
      const close = open.bracket === "{" ? "}" : "]";
      return fail(
        source,
        "unclosed",
        n,
        `Unexpected end of input: the ${open.bracket} opened at line ${at.line}, column ${at.column} is never closed`,
        `Add the missing ${close}. The document may have been cut off when it was copied.`,
      );
    }

    const ch = source[i];

    if (state === "afterValue") {
      if (stack.length === 0) {
        if (ch === "/" || ch === "#") return foreignToken(i, "value");
        return fail(
          source,
          "extra-content",
          i,
          "Unexpected content after the end of the JSON document",
          ch === "{" || ch === "["
            ? "This looks like several documents in a row (JSON Lines). JSON allows one value: wrap them in an array with commas between, or use Repair to do that."
            : "A JSON document is a single value. Remove everything after it.",
        );
      }
      const top = stack[stack.length - 1];
      const close = top.bracket === "{" ? "}" : "]";
      if (ch === ",") {
        lastComma = i;
        state = top.bracket === "{" ? "key" : "value";
        i++;
        continue;
      }
      if (ch === close) {
        stack.pop();
        i++;
        continue;
      }
      if (ch === "}" || ch === "]") {
        const at = lineColumnAt(source, top.offset);
        return fail(
          source,
          "mismatched-close",
          i,
          `Found ${ch} but the ${top.bracket} opened at line ${at.line}, column ${at.column} needs ${close}`,
          `Close it with ${close}, or check for a bracket missing earlier.`,
        );
      }
      if (ch === "/" || ch === "#") return foreignToken(i, "value");
      if (ch === ":" && top.bracket === "[") {
        return fail(
          source,
          "unexpected",
          i,
          "Unexpected colon inside an array",
          "Key and value pairs belong in an object: use { } instead of [ ].",
        );
      }
      return fail(
        source,
        "missing-comma",
        i,
        `Expected a comma or ${close} after the previous ${top.bracket === "{" ? "value" : "item"}`,
        "Separate items with a comma. A missing comma at the end of the previous line is the usual cause.",
      );
    }

    if (state === "colon") {
      if (ch === ":") {
        state = "value";
        i++;
        continue;
      }
      return fail(
        source,
        "missing-colon",
        i,
        "Expected a colon after the key",
        'Each key is followed by a colon and then its value: "key": value.',
      );
    }

    if (state === "keyOrEnd" || state === "key") {
      if (ch === "}") {
        if (state === "key") {
          return fail(
            source,
            "trailing-comma",
            lastComma,
            "Trailing comma before the closing }",
            "Remove the trailing comma after the last pair. JSON does not allow a comma before } or ].",
          );
        }
        stack.pop();
        state = "afterValue";
        i++;
        continue;
      }
      if (ch === '"') {
        const end = scanString(i);
        if (typeof end !== "number") return end;
        i = end;
        state = "colon";
        continue;
      }
      if (ch === "," && state === "key") {
        return fail(source, "trailing-comma", i, "Two commas in a row", "Remove the extra comma.");
      }
      if (/[0-9-]/.test(ch)) {
        return fail(
          source,
          "unquoted-key",
          i,
          "A number cannot be used as a key without quotes",
          'Wrap the key in double quotes: "1".',
        );
      }
      return foreignToken(i, "key");
    }

    // state is "value" or "valueOrEnd"
    if (ch === "]" && stack.length > 0 && stack[stack.length - 1].bracket === "[") {
      if (state === "value") {
        return fail(
          source,
          "trailing-comma",
          lastComma,
          "Trailing comma before the closing ]",
          "Remove the trailing comma after the last item. JSON does not allow a comma before } or ].",
        );
      }
      stack.pop();
      state = "afterValue";
      i++;
      continue;
    }
    if (ch === "{") {
      stack.push({ bracket: "{", offset: i });
      state = "keyOrEnd";
      i++;
      continue;
    }
    if (ch === "[") {
      stack.push({ bracket: "[", offset: i });
      state = "valueOrEnd";
      i++;
      continue;
    }
    if (ch === '"') {
      const end = scanString(i);
      if (typeof end !== "number") return end;
      i = end;
      state = "afterValue";
      continue;
    }
    if (ch === "-" || (ch >= "0" && ch <= "9")) {
      const end = scanNumber(i);
      if (typeof end !== "number") return end;
      i = end;
      state = "afterValue";
      continue;
    }
    if (ch === "t" || ch === "f" || ch === "n") {
      const word = readWord(source, i);
      if (word === "true" || word === "false" || word === "null") {
        i += word.length;
        state = "afterValue";
        continue;
      }
    }
    if (ch === ",") {
      return fail(
        source,
        "trailing-comma",
        i,
        stack.length > 0 && lastComma >= 0 && state === "value"
          ? "Two commas in a row"
          : "Unexpected comma where a value should start",
        "Remove the extra comma, or put the missing value before it.",
      );
    }
    if (ch === "}" && stack.length > 0 && state === "value") {
      return fail(
        source,
        "unexpected",
        i,
        "The key before this } has no value",
        'Add a value after the colon, such as null: "key": null.',
      );
    }
    return foreignToken(i, "value");
  }
}

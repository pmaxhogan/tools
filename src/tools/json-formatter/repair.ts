import { ToolError } from "../types";
import { lineColumnAt } from "./locate";

/**
 * Repair for "almost JSON": the things people actually paste. A JavaScript
 * object literal, a Python dict printed to a console, a config file with
 * comments, a snippet copied out of a chat with curly quotes or a Markdown
 * code fence around it, or a response that was cut off mid document.
 *
 * It is a tolerant recursive descent parser, not a pile of regular
 * expressions: it reads the text into a value and the caller re-serializes
 * that value, so the result is valid JSON by construction. Every liberty it
 * takes is counted, and the counts are reported, because a repair that does
 * not say what it changed is a guess the visitor cannot check.
 *
 * Pure: no DOM, no globals.
 */

export interface RepairChange {
  /** Stable id, useful in tests. */
  id: string;
  /** Sentence fragment for the UI, already pluralized, e.g. "Removed 2 trailing commas". */
  label: string;
  count: number;
}

export interface RepairResult {
  /** The repaired value. */
  value: unknown;
  /** Everything the repair changed, in the order it first happened. Empty when the input was already valid. */
  changes: RepairChange[];
}

type ChangeId =
  | "bom"
  | "fence"
  | "comment"
  | "single-quote"
  | "smart-quote"
  | "unquoted-key"
  | "bare-value"
  | "literal"
  | "number"
  | "trailing-comma"
  | "extra-comma"
  | "missing-comma"
  | "line-break"
  | "escape"
  | "closed"
  | "stray-close"
  | "multiple"
  | "wrapper"
  | "trailing-text";

const LABELS: Record<ChangeId, [one: string, many: string]> = {
  bom: ["Removed the byte order mark", "Removed the byte order mark"],
  fence: ["Removed the Markdown code fence", "Removed the Markdown code fence"],
  comment: ["Removed 1 comment", "Removed # comments"],
  "single-quote": [
    "Changed 1 single quoted string to double quotes",
    "Changed # single quoted strings to double quotes",
  ],
  "smart-quote": ["Replaced curly quotes on 1 string", "Replaced curly quotes on # strings"],
  "unquoted-key": ["Quoted 1 bare key", "Quoted # bare keys"],
  "bare-value": ["Quoted 1 bare text value", "Quoted # bare text values"],
  literal: [
    "Converted 1 literal (True, None, undefined, NaN) to its JSON form",
    "Converted # literals (True, None, undefined, NaN) to their JSON form",
  ],
  number: ["Rewrote 1 number into JSON form", "Rewrote # numbers into JSON form"],
  "trailing-comma": ["Removed 1 trailing comma", "Removed # trailing commas"],
  "extra-comma": ["Removed 1 doubled comma", "Removed # doubled commas"],
  "missing-comma": ["Added 1 missing comma", "Added # missing commas"],
  "line-break": [
    "Escaped raw line breaks or tabs inside 1 string",
    "Escaped raw line breaks or tabs inside # strings",
  ],
  escape: ["Fixed 1 invalid escape sequence", "Fixed # invalid escape sequences"],
  closed: ["Closed 1 unclosed bracket or string", "Closed # unclosed brackets or strings"],
  "stray-close": ["Dropped 1 stray closing bracket", "Dropped # stray closing brackets"],
  multiple: ["Wrapped the documents in one array", "Wrapped # separate documents in one array"],
  wrapper: ["Unwrapped 1 function style wrapper", "Unwrapped # function style wrappers"],
  "trailing-text": [
    "Dropped trailing text after the document",
    "Dropped trailing text after the document",
  ],
};

const MAX_DEPTH = 2000;

const LITERALS: Record<string, { value: unknown; changed: boolean }> = {
  true: { value: true, changed: false },
  false: { value: false, changed: false },
  null: { value: null, changed: false },
  True: { value: true, changed: true },
  False: { value: false, changed: true },
  None: { value: null, changed: true },
  TRUE: { value: true, changed: true },
  FALSE: { value: false, changed: true },
  NULL: { value: null, changed: true },
  Null: { value: null, changed: true },
  nil: { value: null, changed: true },
  undefined: { value: null, changed: true },
  NaN: { value: null, changed: true },
  Infinity: { value: null, changed: true },
};

const OPEN_QUOTES = "\"'`\u201c\u201d\u2018\u2019";
const TOKEN_END = /[\s,}\]:{[]/;
const NUMBERISH = /^[+-]?(?:0[xX][0-9a-fA-F_]+|[\d_]*\.?[\d_]+(?:[eE][+-]?\d+)?|\d[\d_]*\.)$/;
const STRICT_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

function closersFor(quote: string): string {
  if (quote === "\u201c" || quote === "\u201d") return "\u201c\u201d";
  if (quote === "\u2018" || quote === "\u2019") return "\u2018\u2019";
  return quote;
}

/** Strips one surrounding Markdown code fence, if the whole input is fenced. */
function stripFence(source: string): string | null {
  const m = /^\s*```[A-Za-z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n?[ \t]*```\s*$/.exec(source);
  return m ? m[1] : null;
}

/**
 * Parses almost-JSON into a value, recording every fix.
 *
 * Throws `ToolError("unrepairable")` when the text is too far from JSON to
 * guess at safely (an empty input, or a character no rule covers).
 */
export function repairJson(input: string): RepairResult {
  const counts = new Map<ChangeId, number>();
  const note = (id: ChangeId, by = 1) => counts.set(id, (counts.get(id) ?? 0) + by);

  let source = input;
  if (source.charCodeAt(0) === 0xfeff) {
    source = source.slice(1);
    note("bom");
  }
  const unfenced = stripFence(source);
  if (unfenced !== null) {
    source = unfenced;
    note("fence");
  }

  const n = source.length;
  let i = 0;

  const unrepairable = (at: number, what: string): ToolError => {
    const { line, column } = lineColumnAt(source, at);
    return new ToolError(
      "unrepairable",
      `Could not repair this: ${what} at line ${line}, column ${column}.`,
      "Repair handles comments, quotes, bare keys, trailing or missing commas, Python and JavaScript literals, and unclosed brackets. Fix this spot by hand and try again.",
    );
  };

  /** Skips whitespace and comments. */
  const skip = (): void => {
    while (i < n) {
      const ch = source[i];
      if (ch === " " || ch === "\n" || ch === "\r" || ch === "\t" || ch === "\u00a0") {
        i++;
      } else if (ch === "/" && source[i + 1] === "/") {
        const end = source.indexOf("\n", i);
        i = end === -1 ? n : end;
        note("comment");
      } else if (ch === "/" && source[i + 1] === "*") {
        const end = source.indexOf("*/", i + 2);
        i = end === -1 ? n : end + 2;
        note("comment");
      } else if (ch === "#") {
        const end = source.indexOf("\n", i);
        i = end === -1 ? n : end;
        note("comment");
      } else {
        break;
      }
    }
  };

  const parseString = (): string => {
    const quote = source[i];
    const closers = closersFor(quote);
    if (quote === "'" || quote === "`") note("single-quote");
    else if (quote !== '"') note("smart-quote");
    i++;
    let out = "";
    let rawBreak = false;
    while (i < n) {
      const ch = source[i];
      if (closers.includes(ch)) {
        i++;
        if (rawBreak) note("line-break");
        return out;
      }
      if (ch === "\\") {
        const next = source[i + 1];
        if (next === undefined) {
          i++;
          break;
        }
        i += 2;
        switch (next) {
          case "n":
            out += "\n";
            break;
          case "t":
            out += "\t";
            break;
          case "r":
            out += "\r";
            break;
          case "b":
            out += "\b";
            break;
          case "f":
            out += "\f";
            break;
          case '"':
          case "\\":
          case "/":
            out += next;
            break;
          case "u": {
            const hex = source.slice(i, i + 4);
            if (/^[0-9a-fA-F]{4}$/.test(hex)) {
              out += String.fromCharCode(parseInt(hex, 16));
              i += 4;
            } else {
              out += "u";
              note("escape");
            }
            break;
          }
          case "x": {
            const hex = source.slice(i, i + 2);
            if (/^[0-9a-fA-F]{2}$/.test(hex)) {
              out += String.fromCharCode(parseInt(hex, 16));
              i += 2;
            } else {
              out += "x";
            }
            note("escape");
            break;
          }
          case "\n":
            // A JavaScript line continuation: the break is not part of the string.
            note("escape");
            break;
          case "\r":
            if (source[i] === "\n") i++;
            note("escape");
            break;
          default:
            // \' and friends: keep the character, drop the backslash.
            out += next;
            note("escape");
        }
        continue;
      }
      if (ch === "\n" || ch === "\r" || ch === "\t") rawBreak = true;
      out += ch;
      i++;
    }
    // Ran off the end: the string was never closed.
    if (rawBreak) note("line-break");
    note("closed");
    return out;
  };

  /** Reads a run of characters that is not a delimiter, for bare words and numbers. */
  const readBare = (): string => {
    const start = i;
    while (i < n) {
      const ch = source[i];
      if (ch === "," || ch === "}" || ch === "]" || ch === "\n" || ch === "\r") break;
      if (ch === ":" || ch === "{" || ch === "[") break;
      if (ch === "/" && (source[i + 1] === "/" || source[i + 1] === "*")) break;
      if (OPEN_QUOTES.includes(ch)) break;
      if (ch === "#" && i > start && /\s/.test(source[i - 1])) break;
      i++;
    }
    return source.slice(start, i).trim();
  };

  const parseNumberOrWord = (start: number, depth: number): unknown => {
    // A number or a literal ends at the first space; only free text may run on.
    let tokenEnd = start;
    while (tokenEnd < n && !TOKEN_END.test(source[tokenEnd])) tokenEnd++;
    const token = source.slice(start, tokenEnd);
    let word: string;
    if (token in LITERALS || NUMBERISH.test(token) || /^[+-]Infinity$/.test(token)) {
      word = token;
      i = tokenEnd;
    } else {
      word = readBare();
    }
    if (word === "") throw unrepairable(start, `unexpected ${JSON.stringify(source[start] ?? "")}`);

    if (word in LITERALS) {
      const literal = LITERALS[word];
      if (literal.changed) note("literal");
      return literal.value;
    }
    if (word === "-Infinity" || word === "+Infinity") {
      note("literal");
      return null;
    }
    if (STRICT_NUMBER.test(word)) return Number(word);

    const compact = word.replace(/_/g, "");
    if (/^[+-]?0[xX][0-9a-fA-F]+$/.test(compact)) {
      note("number");
      const negative = compact.startsWith("-");
      const value = parseInt(compact.replace(/^[+-]/, ""), 16);
      return negative ? -value : value;
    }
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(compact)) {
      const value = Number(compact);
      if (Number.isFinite(value)) {
        note("number");
        return value;
      }
    }

    // A function style wrapper such as ObjectId("...") or new Date("..."):
    // keep what is inside the parentheses.
    // readBare stops at quotes and brackets, so the "(" is the end of the word.
    if (/^(?:new\s+)?[A-Za-z_$][\w$.]*\s*\($/.test(word)) {
      return parseWrapperArgs(depth);
    }
    if (/^(?:new\s+)?[A-Za-z_$][\w$.]*\s*\(.*\)$/.test(word)) {
      // The whole call fit in one bare run, e.g. NumberLong(42).
      note("wrapper");
      const inner = word.slice(word.indexOf("(") + 1, -1).trim();
      if (STRICT_NUMBER.test(inner)) return Number(inner);
      return inner === "" ? null : inner;
    }

    note("bare-value");
    return word;
  };

  /** After `Name(` was consumed as a bare run: reads the first argument and the closing paren. */
  const parseWrapperArgs = (depth: number): unknown => {
    note("wrapper");
    if (source[i] === "(") i++;
    skip();
    let value: unknown = null;
    if (i < n && source[i] !== ")") value = parseValue(depth + 1);
    // Drop any further arguments.
    let guard = 0;
    while (i < n && source[i] !== ")" && guard++ < 64) {
      skip();
      if (source[i] === ",") {
        i++;
        skip();
        if (i < n && source[i] !== ")") parseValue(depth + 1);
      } else if (source[i] !== ")") {
        break;
      }
    }
    skip();
    if (source[i] === ")") i++;
    return value;
  };

  const parseObject = (depth: number): Record<string, unknown> => {
    i++; // {
    const out: Record<string, unknown> = {};
    let expectComma = false;
    let sawComma = false;
    while (true) {
      skip();
      if (i >= n) {
        note("closed");
        return out;
      }
      const ch = source[i];
      if (ch === "}") {
        i++;
        if (sawComma) note("trailing-comma");
        return out;
      }
      if (ch === "]") {
        // Wrong closer for an object: treat it as the object's own close.
        i++;
        note("closed");
        return out;
      }
      if (ch === ",") {
        if (!expectComma) note("extra-comma");
        expectComma = false;
        sawComma = true;
        i++;
        continue;
      }
      if (expectComma) note("missing-comma");
      sawComma = false;

      let key: string;
      if (OPEN_QUOTES.includes(ch)) {
        key = parseString();
      } else {
        const start = i;
        while (i < n && !/[\s:,}\]]/.test(source[i])) i++;
        key = source.slice(start, i);
        if (key === "") throw unrepairable(start, `unexpected ${JSON.stringify(ch)}`);
        note("unquoted-key");
      }
      skip();
      if (source[i] === ":" || source[i] === "=") {
        if (source[i] === "=" && source[i + 1] === ">") i++;
        i++;
        skip();
        if (i >= n || source[i] === "}" || source[i] === ",") {
          // A key with nothing after its colon.
          out[key] = null;
          note("closed");
        } else {
          out[key] = parseValue(depth + 1);
        }
      } else {
        // A key with no colon at all: keep it, with a null value.
        out[key] = null;
        note("closed");
      }
      expectComma = true;
    }
  };

  const parseArray = (depth: number): unknown[] => {
    i++; // [
    const out: unknown[] = [];
    let expectComma = false;
    let sawComma = false;
    while (true) {
      skip();
      if (i >= n) {
        note("closed");
        return out;
      }
      const ch = source[i];
      if (ch === "]") {
        i++;
        if (sawComma) note("trailing-comma");
        return out;
      }
      if (ch === "}") {
        i++;
        note("closed");
        return out;
      }
      if (ch === ",") {
        if (!expectComma) note("extra-comma");
        expectComma = false;
        sawComma = true;
        i++;
        continue;
      }
      if (expectComma) note("missing-comma");
      sawComma = false;
      out.push(parseValue(depth + 1));
      expectComma = true;
    }
  };

  function parseValue(depth: number): unknown {
    if (depth > MAX_DEPTH) throw unrepairable(i, "nesting is deeper than 2,000 levels");
    skip();
    if (i >= n) {
      note("closed");
      return null;
    }
    const ch = source[i];
    if (ch === "{") return parseObject(depth);
    if (ch === "[") return parseArray(depth);
    if (OPEN_QUOTES.includes(ch)) return parseString();
    if (ch === "(") {
      // A parenthesized expression, e.g. JSONP without a name.
      i++;
      note("wrapper");
      const value = parseValue(depth + 1);
      skip();
      if (source[i] === ")") i++;
      return value;
    }
    return parseNumberOrWord(i, depth);
  }

  skip();
  if (i >= n) {
    throw new ToolError(
      "empty-input",
      "There is nothing to repair.",
      "Paste a JSON document, or something close to one.",
    );
  }

  let root: unknown;
  const docs: unknown[] = [];
  try {
    docs.push(parseValue(0));
    // Anything left over: more documents (JSON Lines), stray closers, or junk.
    while (true) {
      skip();
      if (i >= n) break;
      const ch = source[i];
      if (ch === "}" || ch === "]" || ch === ")") {
        i++;
        note("stray-close");
        continue;
      }
      if (ch === ";" || ch === ",") {
        i++;
        continue;
      }
      if (ch === "{" || ch === "[" || OPEN_QUOTES.includes(ch) || /[-0-9]/.test(ch)) {
        docs.push(parseValue(0));
        continue;
      }
      note("trailing-text");
      break;
    }
  } catch (err) {
    if (err instanceof RangeError) {
      throw new ToolError(
        "unrepairable",
        "Could not repair this: the document is nested too deeply.",
        "Repair gives up past a few thousand nesting levels.",
      );
    }
    throw err;
  }

  if (docs.length > 1) {
    note("multiple", docs.length);
    root = docs;
  } else {
    root = docs[0];
  }

  const changes: RepairChange[] = [];
  for (const [id, count] of counts) {
    const [one, many] = LABELS[id];
    changes.push({
      id,
      count,
      label: count === 1 ? one : many.replace("#", count.toLocaleString("en-US")),
    });
  }
  return { value: root, changes };
}

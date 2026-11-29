import { ToolError } from "../types";
import { lineColumnAt } from "./locate";
import {
  emitLossless,
  type LosslessArray,
  type LosslessNode,
  type LosslessObject,
} from "./lossless";

/**
 * Repair for "almost JSON": the things people actually paste. A JavaScript
 * object literal, a Python dict printed to a console, a config file with
 * comments, a snippet copied out of a chat with curly quotes or a Markdown
 * code fence around it, or a response that was cut off mid document.
 *
 * It is a tolerant recursive descent parser, not a pile of regular
 * expressions. It reads the text into the same tree of raw lexemes the
 * lossless formatter uses (lossless.ts), so the result is valid JSON by
 * construction, and everything that was already valid survives untouched:
 * number text such as 12345678901234567890 or 1.0, string escapes, key
 * order and duplicate keys. Only the parts it repairs are rewritten. Every
 * liberty it takes is counted, and the counts are reported, because a repair
 * that does not say what it changed is a guess the visitor cannot check.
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
  /**
   * The repaired document as raw lexemes, for `emitLossless`. Valid parts of
   * the input keep their exact text, order and duplicates.
   */
  tree: LosslessNode;
  /** The repaired value, parsed (so duplicate keys collapse and big numbers round). */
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

/** Bare words the repair accepts, mapped to the JSON literal they become. */
const LITERALS: Record<string, { lexeme: string; changed: boolean }> = {
  true: { lexeme: "true", changed: false },
  false: { lexeme: "false", changed: false },
  null: { lexeme: "null", changed: false },
  True: { lexeme: "true", changed: true },
  False: { lexeme: "false", changed: true },
  None: { lexeme: "null", changed: true },
  TRUE: { lexeme: "true", changed: true },
  FALSE: { lexeme: "false", changed: true },
  NULL: { lexeme: "null", changed: true },
  Null: { lexeme: "null", changed: true },
  nil: { lexeme: "null", changed: true },
  undefined: { lexeme: "null", changed: true },
  NaN: { lexeme: "null", changed: true },
  Infinity: { lexeme: "null", changed: true },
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
 * Rewrites a number JSON does not allow (+1, .5, 5., 007, 1_000, 0x1F) as a
 * JSON numeral, textually, so no digit is lost on the way: 0x prefixed values
 * go through BigInt rather than a double. Returns null when the text is not a
 * number after all.
 */
export function toJsonNumeral(word: string): string | null {
  const compact = word.replace(/_/g, "");
  const negative = compact.startsWith("-");
  const body = compact.replace(/^[+-]/, "");
  if (/^0[xX][0-9a-fA-F]+$/.test(body)) {
    const digits = BigInt(body).toString();
    return negative && digits !== "0" ? "-" + digits : digits;
  }
  const m = /^(\d*)(?:\.(\d*))?(?:([eE])([+-]?\d+))?$/.exec(body);
  if (!m || (m[1] === "" && (m[2] ?? "") === "")) return null;
  const whole = m[1].replace(/^0+(?=\d)/, "") || "0";
  const fraction = m[2] ? "." + m[2] : "";
  const exponent = m[3] ? m[3] + m[4] : "";
  const numeral = (negative ? "-" : "") + whole + fraction + exponent;
  return STRICT_NUMBER.test(numeral) ? numeral : null;
}

/** Parses a repaired lexeme tree into a value. Depth is capped well below the engine limit. */
function valueOf(tree: LosslessNode): unknown {
  return JSON.parse(emitLossless(tree, { style: "minify" }));
}

/**
 * Parses almost-JSON into a lexeme tree, recording every fix.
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

  /**
   * Reads a string and returns its JSON lexeme. A double quoted string that
   * needed no fix is returned exactly as written, escapes and all; anything
   * else is decoded and re-encoded.
   */
  const parseString = (): string => {
    const start = i;
    const quote = source[i];
    const closers = closersFor(quote);
    let clean = quote === '"';
    if (quote === "'" || quote === "`") note("single-quote");
    else if (quote !== '"') note("smart-quote");
    i++;
    let out = "";
    let rawBreak = false;
    const fixedEscape = () => {
      clean = false;
      note("escape");
    };
    while (i < n) {
      const ch = source[i];
      if (closers.includes(ch)) {
        i++;
        if (rawBreak) note("line-break");
        return clean && !rawBreak ? source.slice(start, i) : JSON.stringify(out);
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
              fixedEscape();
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
            fixedEscape();
            break;
          }
          case "\n":
            // A JavaScript line continuation: the break is not part of the string.
            fixedEscape();
            break;
          case "\r":
            if (source[i] === "\n") i++;
            fixedEscape();
            break;
          default:
            // \' and friends: keep the character, drop the backslash.
            out += next;
            fixedEscape();
        }
        continue;
      }
      if (ch === "\n" || ch === "\r" || ch === "\t" || ch.charCodeAt(0) < 32) rawBreak = true;
      out += ch;
      i++;
    }
    // Ran off the end: the string was never closed.
    if (rawBreak) note("line-break");
    note("closed");
    return JSON.stringify(out);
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

  const parseNumberOrWord = (start: number, depth: number): LosslessNode => {
    // A number or a literal ends at the first space; only free text may run on.
    let tokenEnd = start;
    while (tokenEnd < n && !TOKEN_END.test(source[tokenEnd])) tokenEnd++;
    const token = source.slice(start, tokenEnd);
    let word: string;
    if (Object.hasOwn(LITERALS, token) || NUMBERISH.test(token) || /^[+-]Infinity$/.test(token)) {
      word = token;
      i = tokenEnd;
    } else {
      word = readBare();
    }
    if (word === "") throw unrepairable(start, `unexpected ${JSON.stringify(source[start] ?? "")}`);

    if (Object.hasOwn(LITERALS, word)) {
      const literal = LITERALS[word];
      if (literal.changed) note("literal");
      return literal.lexeme;
    }
    if (word === "-Infinity" || word === "+Infinity") {
      note("literal");
      return "null";
    }
    // Already a JSON number: kept exactly as written, whatever its size.
    if (STRICT_NUMBER.test(word)) return word;
    if (NUMBERISH.test(word)) {
      const numeral = toJsonNumeral(word);
      if (numeral !== null) {
        note("number");
        return numeral;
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
      if (STRICT_NUMBER.test(inner)) return inner;
      return inner === "" ? "null" : JSON.stringify(inner);
    }

    note("bare-value");
    return JSON.stringify(word);
  };

  /** After `Name(` was consumed as a bare run: reads the first argument and the closing paren. */
  const parseWrapperArgs = (depth: number): LosslessNode => {
    note("wrapper");
    if (source[i] === "(") i++;
    skip();
    let value: LosslessNode = "null";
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

  const parseObject = (depth: number): LosslessObject => {
    i++; // {
    const out: LosslessObject = { kind: "object", keys: [], values: [] };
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
        const bare = source.slice(start, i);
        if (bare === "") throw unrepairable(start, `unexpected ${JSON.stringify(ch)}`);
        key = JSON.stringify(bare);
        note("unquoted-key");
      }
      out.keys.push(key);
      skip();
      if (source[i] === ":" || source[i] === "=") {
        if (source[i] === "=" && source[i + 1] === ">") i++;
        i++;
        skip();
        if (i >= n || source[i] === "}" || source[i] === ",") {
          // A key with nothing after its colon.
          out.values.push("null");
          note("closed");
        } else {
          out.values.push(parseValue(depth + 1));
        }
      } else {
        // A key with no colon at all: keep it, with a null value.
        out.values.push("null");
        note("closed");
      }
      expectComma = true;
    }
  };

  const parseArray = (depth: number): LosslessArray => {
    i++; // [
    const out: LosslessArray = { kind: "array", items: [] };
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
      out.items.push(parseValue(depth + 1));
      expectComma = true;
    }
  };

  function parseValue(depth: number): LosslessNode {
    if (depth > MAX_DEPTH) throw unrepairable(i, "nesting is deeper than 2,000 levels");
    skip();
    if (i >= n) {
      note("closed");
      return "null";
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

  const docs: LosslessNode[] = [];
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

  let tree: LosslessNode;
  if (docs.length > 1) {
    note("multiple", docs.length);
    tree = { kind: "array", items: docs };
  } else {
    tree = docs[0];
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
  return { tree, value: valueOf(tree), changes };
}

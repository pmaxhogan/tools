import { format, type SqlLanguage } from "sql-formatter";
import { ToolError, type ToolLogic } from "../types";

export interface SqlFormatOpts {
  /** sql-formatter "language" key: sql, postgresql, mysql, sqlite, tsql, bigquery, snowflake, mariadb, plsql. */
  dialect: string;
  keywordCase: "upper" | "lower" | "preserve";
  tabWidth: number;
  linesBetweenQueries: number;
  /** "format" pretty-prints (the default); "minify" collapses the query onto one line. */
  mode?: "format" | "minify";
  /** Longest parenthesized expression kept on one line before it is broken up. */
  expressionWidth?: number;
  [key: string]: unknown;
}

/** Take just the first line of sql-formatter's (often very long) parse error. */
function summarize(message: string): string {
  const firstLine = message.split("\n")[0].trim();
  return firstLine || message.trim();
}

export interface SqlErrorPosition {
  /** 1-based line. */
  line: number;
  /** 1-based column. */
  column: number;
}

/**
 * Pulls "at line 3 column 14" out of a sql-formatter parse error. The library
 * reports positions in exactly that wording; anything else has no location.
 */
export function errorPosition(message: string): SqlErrorPosition | null {
  const found = /at line (\d+) column (\d+)/.exec(message);
  if (!found) return null;
  return { line: Number(found[1]), column: Number(found[2]) };
}

const WORD = /[A-Za-z0-9_$@#]/;

/**
 * Collapses a query onto as few characters as is safe: comments go, runs of
 * whitespace become one space, and the space is dropped entirely where both
 * neighbors are punctuation. String literals, quoted identifiers, and
 * dollar-quoted bodies are copied through untouched, so nothing inside quotes
 * is ever altered. Statements stay separated by their own semicolons.
 */
export function minifySql(sql: string): string {
  const out: string[] = [];
  let pendingSpace = false;
  let last = "";
  let i = 0;
  const n = sql.length;

  const push = (chunk: string): void => {
    if (pendingSpace && needsSpace(last, chunk[0] ?? "")) out.push(" ");
    pendingSpace = false;
    out.push(chunk);
    last = chunk[chunk.length - 1] ?? last;
  };

  while (i < n) {
    const ch = sql[i]!;
    const next = sql[i + 1] ?? "";

    if (ch === "-" && next === "-") {
      const end = sql.indexOf("\n", i);
      i = end === -1 ? n : end;
      pendingSpace = true;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? n : end + 2;
      pendingSpace = true;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f") {
      pendingSpace = true;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === "\\" && ch !== '"' && j + 1 < n) {
          j += 2;
          continue;
        }
        if (sql[j] === ch) {
          // A doubled quote is an escaped quote, not the end of the literal.
          if (sql[j + 1] === ch) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      push(sql.slice(i, Math.min(n, j + 1)));
      i = j + 1;
      continue;
    }
    if (ch === "$") {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i, i + 64));
      if (tag) {
        const end = sql.indexOf(tag[0], i + tag[0].length);
        if (end !== -1) {
          push(sql.slice(i, end + tag[0].length));
          i = end + tag[0].length;
          continue;
        }
      }
    }
    if (ch === "[") {
      // T-SQL bracketed identifier, kept whole when it closes on the same line.
      const end = sql.indexOf("]", i);
      const body = end === -1 ? "" : sql.slice(i, end + 1);
      // "FROM [my table]" (a space, then the bracket) is an identifier and keeps
      // its space; "arr[1]" (no space) is an index and falls through below.
      const afterWord = pendingSpace && isWordLike(last);
      const wellFormed = body !== "" && !body.includes("\n") && /^\[[^[\]]+\]$/.test(body);
      if (wellFormed && (afterWord || !WORD.test(last))) {
        if (afterWord) out.push(" ");
        pendingSpace = false;
        push(body);
        i = end + 1;
        continue;
      }
    }
    push(ch);
    i += 1;
  }

  return out.join("").trim();
}

/** Word characters, plus quotes: a literal behaves like a word for spacing. */
function isWordLike(ch: string): boolean {
  return WORD.test(ch) || ch === "'" || ch === '"' || ch === "`";
}

function isOperatorChar(ch: string): boolean {
  return ch !== "" && "+-*/<>=!|&%^~:.?".includes(ch);
}

/**
 * Whether the whitespace between two characters has to survive as one space.
 * Two words need it. Two operator characters keep it too, because "- -1" and
 * "--1" (a comment), or "< =" and "<=", are different things. A word beside an
 * operator does not, with one exception: a dot, a colon, or a question mark
 * can glue onto a neighboring word and change what it names (": name" is not
 * the bind parameter ":name"), so those keep their space. Next to a bracket,
 * a comma, or a semicolon a space is always noise.
 */
function needsSpace(last: string, next: string): boolean {
  if (last === "" || next === "") return false;
  const lastWord = isWordLike(last);
  const nextWord = isWordLike(next);
  if (lastWord && nextWord) return true;
  const lastOp = isOperatorChar(last);
  const nextOp = isOperatorChar(next);
  if (lastOp && nextOp) return true;
  if ((lastWord && nextOp) || (lastOp && nextWord)) {
    const op = lastOp ? last : next;
    return op === "." || op === ":" || op === "?";
  }
  return false;
}

export function run(input: string, opts: SqlFormatOpts): string {
  const raw = input ?? "";
  if (!raw.trim()) {
    throw new ToolError("empty-input", "Enter a SQL query to format.");
  }

  if (opts.mode === "minify") return minifySql(raw);

  const tabWidth = Number.isFinite(opts.tabWidth) ? opts.tabWidth : 2;
  const linesBetweenQueries = Number.isFinite(opts.linesBetweenQueries)
    ? opts.linesBetweenQueries
    : 1;
  const width = Number(opts.expressionWidth);
  const expressionWidth = Number.isFinite(width) && width > 0 ? Math.floor(width) : 50;

  try {
    return format(raw, {
      language: (opts.dialect || "sql") as SqlLanguage,
      keywordCase: opts.keywordCase || "upper",
      tabWidth,
      linesBetweenQueries,
      expressionWidth,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new ToolError(
      "invalid-sql",
      `Could not format the SQL: ${summarize(message)}`,
      "Check for unclosed quotes or a dialect mismatch, then pick the matching dialect.",
    );
  }
}

export default { run } satisfies ToolLogic<string, string, SqlFormatOpts>;

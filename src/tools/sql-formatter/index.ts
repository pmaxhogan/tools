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
 *
 * MySQL and MariaDB also start a line comment with "#". Those are stripped for
 * those two dialects only: elsewhere "#" is part of a name (a T-SQL temp table)
 * or an operator (PostgreSQL), and treating it as a comment would eat code.
 */
export function minifySql(sql: string, dialect = "sql"): string {
  const hashComments = dialect === "mysql" || dialect === "mariadb";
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

    if ((ch === "-" && next === "-") || (hashComments && ch === "#")) {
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

/**
 * Word operators that some sql-formatter dialects (MySQL, MariaDB) classify as
 * operators rather than keywords, so `keywordCase` skips them and a query comes
 * out as "WHERE b is null AND c like 'x'". None of them can be a bare
 * identifier, so recasing them outside quotes and comments is safe.
 */
const OPERATOR_WORDS = new Set(["is", "null", "like", "not", "rlike", "regexp"]);

/** Applies the keyword case to OPERATOR_WORDS, skipping strings, quoted names, and comments. */
export function recaseOperatorWords(sql: string, keywordCase: "upper" | "lower"): string {
  let out = "";
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i]!;
    if (ch === "'" || ch === '"' || ch === "`") {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === "\\" && j + 1 < n) {
          j += 2;
          continue;
        }
        if (sql[j] === ch) {
          if (sql[j + 1] === ch) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      out += sql.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if ((ch === "-" && sql[i + 1] === "-") || ch === "#") {
      const end = sql.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      out += sql.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      out += sql.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === "$") {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i, i + 64));
      const end = tag ? sql.indexOf(tag[0], i + tag[0].length) : -1;
      if (tag && end !== -1) {
        out += sql.slice(i, end + tag[0].length);
        i = end + tag[0].length;
        continue;
      }
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && WORD.test(sql[j]!)) j += 1;
      const word = sql.slice(i, j);
      // A name after a dot (t.like) or before a paren is not the operator.
      const qualified = out.endsWith(".") || sql[j] === ".";
      out +=
        !qualified && OPERATOR_WORDS.has(word.toLowerCase())
          ? keywordCase === "upper"
            ? word.toUpperCase()
            : word.toLowerCase()
          : word;
      i = j;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function run(input: string, opts: SqlFormatOpts): string {
  const raw = input ?? "";
  if (!raw.trim()) {
    throw new ToolError("empty-input", "Enter a SQL query to format.");
  }

  if (opts.mode === "minify") return minifySql(raw, opts.dialect || "sql");

  const tabWidth = Number.isFinite(opts.tabWidth) ? opts.tabWidth : 2;
  const linesBetweenQueries = Number.isFinite(opts.linesBetweenQueries)
    ? opts.linesBetweenQueries
    : 1;
  const width = Number(opts.expressionWidth);
  const expressionWidth = Number.isFinite(width) && width > 0 ? Math.floor(width) : 50;

  const keywordCase = opts.keywordCase || "upper";
  try {
    const formatted = format(raw, {
      language: (opts.dialect || "sql") as SqlLanguage,
      keywordCase,
      tabWidth,
      linesBetweenQueries,
      expressionWidth,
    });
    return keywordCase === "preserve" ? formatted : recaseOperatorWords(formatted, keywordCase);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new ToolError(
      "invalid-sql",
      `Could not format the SQL: ${summarize(message)}`,
      "Check for unclosed quotes or a dialect mismatch, then pick the matching dialect.",
    );
  }
}

/* ------------------------------------------------------------------ *
 * Large inputs: format statement by statement
 * ------------------------------------------------------------------ */

/**
 * Splits a script into its top level statements, each keeping its own
 * trailing semicolon. Semicolons inside strings, quoted identifiers, comments,
 * and dollar-quoted bodies do not split. A procedure body with semicolons
 * between BEGIN and END does split; `formatChunked` copes with that by falling
 * back to formatting the whole script when a piece will not parse alone.
 */
export function splitStatements(sql: string, dialect = "sql"): string[] {
  const hashComments = dialect === "mysql" || dialect === "mariadb";
  const out: string[] = [];
  let start = 0;
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i]!;
    const next = sql[i + 1] ?? "";
    if ((ch === "-" && next === "-") || (hashComments && ch === "#")) {
      const end = sql.indexOf("\n", i);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? n : end + 2;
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
          if (sql[j + 1] === ch) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      i = j + 1;
      continue;
    }
    if (ch === "$") {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i, i + 64));
      const end = tag ? sql.indexOf(tag[0], i + tag[0].length) : -1;
      if (tag && end !== -1) {
        i = end + tag[0].length;
        continue;
      }
    }
    if (ch === ";") {
      out.push(sql.slice(start, i + 1));
      start = i + 1;
    }
    i += 1;
  }
  const rest = sql.slice(start);
  if (rest.trim()) out.push(rest);
  return out.filter((statement) => statement.trim() !== "");
}

/** Roughly how much SQL one piece of a chunked run formats at a time. */
export const CHUNK_CHARS = 40_000;

/** Groups statements into pieces of about `budget` characters, never splitting one. */
export function chunkStatements(statements: string[], budget = CHUNK_CHARS): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const statement of statements) {
    if (current && current.length + statement.length > budget) {
      chunks.push(current);
      current = "";
    }
    current += statement;
  }
  if (current) chunks.push(current);
  return chunks;
}

export interface ChunkProgress {
  done: number;
  total: number;
}

/**
 * The same result as `run`, produced a piece at a time so a caller (the
 * panel's worker) can report progress on a multi megabyte script. Pieces are
 * whole statements, formatted separately and joined with the blank lines
 * `linesBetweenQueries` asks for, which is what formatting the whole script
 * produces. If any piece fails to parse on its own (a BEGIN ... END body split
 * at an inner semicolon, say), the whole script is formatted in one go
 * instead, so the result and any error, with its true line number, are
 * exactly what `run` would give.
 */
export function formatChunked(
  input: string,
  opts: SqlFormatOpts,
  onProgress?: (progress: ChunkProgress) => void,
): string {
  if (opts.mode === "minify") {
    const result = run(input, opts);
    onProgress?.({ done: 1, total: 1 });
    return result;
  }
  const chunks = chunkStatements(splitStatements(input ?? "", opts.dialect || "sql"));
  if (chunks.length <= 1) {
    const result = run(input, opts);
    onProgress?.({ done: 1, total: 1 });
    return result;
  }
  const blank = Number.isFinite(opts.linesBetweenQueries) ? opts.linesBetweenQueries : 1;
  const joiner = "\n" + "\n".repeat(Math.max(0, blank));
  const parts: string[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    try {
      parts.push(run(chunks[index]!, opts));
    } catch {
      const result = run(input, opts);
      onProgress?.({ done: chunks.length, total: chunks.length });
      return result;
    }
    onProgress?.({ done: index + 1, total: chunks.length });
  }
  return parts.join(joiner);
}

export default { run } satisfies ToolLogic<string, string, SqlFormatOpts>;

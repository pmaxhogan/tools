/**
 * Display helpers for the code view: a tiny JSON tokenizer for coloring, and a
 * row layout that turns any output into fixed height rows.
 *
 * Both work a row at a time on purpose. The panel only ever tokenizes the few
 * dozen rows on screen, so a 5 MB document costs the same to paint as a 5 KB
 * one. Pure: no DOM, no globals.
 */

export type TokenType = "key" | "string" | "number" | "literal" | "punct" | "plain";

export interface Token {
  type: TokenType;
  text: string;
}

const NUMBER = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/**
 * Splits one line of JSON text into colored runs. Pass `startsInString` for a
 * wrapped continuation row that begins inside a string (see `layoutRows`). Never throws and never
 * drops a character: joining the token texts gives the line back, whatever
 * the line holds (half a string, plain prose, an error message).
 */
export function tokenizeLine(line: string, startsInString = false): Token[] {
  const out: Token[] = [];
  const n = line.length;
  let i = 0;
  if (startsInString) {
    // A wrapped continuation row that begins part way through a string.
    while (i < n) {
      const c = line.charCodeAt(i);
      if (c === 92) {
        i += 2;
        continue;
      }
      i++;
      if (c === 34) break;
    }
    if (i > n) i = n;
    if (i > 0) out.push({ type: "string", text: line.slice(0, i) });
  }
  let plainStart = -1;

  const flushPlain = (end: number) => {
    if (plainStart !== -1) {
      out.push({ type: "plain", text: line.slice(plainStart, end) });
      plainStart = -1;
    }
  };

  while (i < n) {
    const ch = line[i];

    if (ch === '"') {
      flushPlain(i);
      let end = i + 1;
      while (end < n) {
        const c = line.charCodeAt(end);
        if (c === 92) {
          end += 2;
          continue;
        }
        if (c === 34) {
          end++;
          break;
        }
        end++;
      }
      if (end > n) end = n;
      // A string is a key when the next thing after it is a colon.
      let after = end;
      while (after < n && (line[after] === " " || line[after] === "\t")) after++;
      out.push({ type: line[after] === ":" ? "key" : "string", text: line.slice(i, end) });
      i = end;
      continue;
    }

    if (ch === "{" || ch === "}" || ch === "[" || ch === "]" || ch === ":" || ch === ",") {
      flushPlain(i);
      out.push({ type: "punct", text: ch });
      i++;
      continue;
    }

    if (ch === "-" || (ch >= "0" && ch <= "9")) {
      NUMBER.lastIndex = i;
      const m = NUMBER.exec(line);
      if (m && m[0] !== "") {
        flushPlain(i);
        out.push({ type: "number", text: m[0] });
        i += m[0].length;
        continue;
      }
    }

    if (ch === "t" || ch === "f" || ch === "n") {
      const word = line.startsWith("true", i)
        ? "true"
        : line.startsWith("false", i)
          ? "false"
          : line.startsWith("null", i)
            ? "null"
            : "";
      if (word && !/[A-Za-z0-9_]/.test(line[i + word.length] ?? "")) {
        flushPlain(i);
        out.push({ type: "literal", text: word });
        i += word.length;
        continue;
      }
    }

    if (plainStart === -1) plainStart = i;
    i++;
  }
  flushPlain(n);
  return out;
}

export interface RowLayout {
  /** Start offset of each display row in the text. */
  starts: number[];
  /** End offset (exclusive) of each display row. */
  ends: number[];
  /** One based source line number, or 0 for a wrapped continuation row. */
  lineNumbers: number[];
  /** True when a continuation row begins inside a string that was force broken. */
  startsInString: boolean[];
  /** How many source lines the text has. */
  lineCount: number;
}

/**
 * Cuts text into display rows: one per source line, with any line longer than
 * `maxColumns` wrapped onto continuation rows.
 *
 * Wrapping happens here, not in CSS, so every row has the same height and the
 * view can be virtualized. A minified document is a single line of megabytes;
 * this turns it into thousands of cheap rows instead of one text node the
 * browser has to lay out whole. No row is longer than `maxColumns`. Breaks
 * prefer the gap after a comma, colon or space outside a string once a row is
 * 60 percent full, so a token is rarely split; a string longer than a row is
 * cut where it must be and the next row is flagged `startsInString`.
 */
export function layoutRows(text: string, maxColumns = 120): RowLayout {
  const starts: number[] = [];
  const ends: number[] = [];
  const lineNumbers: number[] = [];
  const startsInString: boolean[] = [];
  const width = Math.max(20, Math.floor(maxColumns));
  const soft = Math.floor(width * 0.6);
  const n = text.length;
  let lineNo = 0;
  let lineStart = 0;

  while (lineStart <= n) {
    let lineEnd = text.indexOf("\n", lineStart);
    if (lineEnd === -1) lineEnd = n;
    lineNo++;
    let contentEnd = lineEnd;
    if (contentEnd > lineStart && text.charCodeAt(contentEnd - 1) === 13) contentEnd--;

    if (contentEnd - lineStart <= width) {
      starts.push(lineStart);
      ends.push(contentEnd);
      lineNumbers.push(lineNo);
      startsInString.push(false);
    } else {
      let rowStart = lineStart;
      let inString = false;
      let rowInString = false;
      let first = true;
      let p = lineStart;
      while (p < contentEnd) {
        const code = text.charCodeAt(p);
        if (inString) {
          if (code === 92) p++;
          else if (code === 34) inString = false;
        } else if (code === 34) {
          inString = true;
        }
        p++;
        const length = p - rowStart;
        const atBreak = !inString && (code === 44 || code === 58 || code === 32);
        if ((length >= soft && atBreak) || length >= width) {
          starts.push(rowStart);
          ends.push(p);
          lineNumbers.push(first ? lineNo : 0);
          startsInString.push(rowInString);
          first = false;
          rowStart = p;
          rowInString = inString;
        }
      }
      if (rowStart < contentEnd || first) {
        starts.push(rowStart);
        ends.push(contentEnd);
        lineNumbers.push(first ? lineNo : 0);
        startsInString.push(rowInString);
      }
    }

    if (lineEnd >= n) break;
    lineStart = lineEnd + 1;
  }

  return { starts, ends, lineNumbers, startsInString, lineCount: lineNo };
}

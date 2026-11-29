/**
 * Pure helpers behind `OutputView.vue`'s string output: the size readout, the
 * rendering cap for very large results, and the download filename.
 *
 * This module is pure: no DOM, no globals, no framework. Everything the output
 * well decides about a piece of text is a plain string function, so it lives
 * here where it can be unit tested instead of inside a template.
 */

export interface TextStats {
  /** Line count. A trailing line break does not start another line. */
  lines: number;
  /** Size in bytes once encoded as UTF-8, which is what a download writes. */
  bytes: number;
}

/**
 * Line and UTF-8 byte counts in one pass over the string, without allocating
 * an encoded copy (a 5 MB result would otherwise allocate 5 MB per keystroke).
 */
export function textStats(text: string): TextStats {
  if (text === "") return { lines: 0, bytes: 0 };
  let lines = 1;
  let bytes = 0;
  const length = text.length;
  for (let i = 0; i < length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 10) {
      if (i < length - 1) lines += 1;
      bytes += 1;
    } else if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < length) {
      // A surrogate pair is one code point and four UTF-8 bytes.
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return { lines, bytes };
}

/** "1 line" or "1,234 lines". */
export function formatLineCount(lines: number): string {
  return `${lines.toLocaleString("en-US")} ${lines === 1 ? "line" : "lines"}`;
}

/** The most lines the output well renders before it truncates the view. */
export const MAX_RENDER_LINES = 2000;
/** The most characters the output well renders before it truncates the view. */
export const MAX_RENDER_CHARS = 200_000;

export interface DisplayText {
  /** The text to put in the DOM. */
  text: string;
  /** True when `text` is only the head of the full output. */
  truncated: boolean;
  /** How many lines of the full output `text` holds. */
  shownLines: number;
}

/**
 * Caps what the output well renders. A browser lays out a multi megabyte `pre`
 * slowly, and wrapping makes it far worse, so the view shows the head of a very
 * large result while copy and download still carry all of it. The cut lands on
 * a line break whenever one is in reach, so the last visible line is whole.
 */
export function clampForDisplay(
  text: string,
  maxLines = MAX_RENDER_LINES,
  maxChars = MAX_RENDER_CHARS,
): DisplayText {
  let end = -1;
  let lines = 0;
  let index = 0;
  // Find where line number `maxLines` ends, stopping early at the char cap.
  while (lines < maxLines) {
    const next = text.indexOf("\n", index);
    if (next === -1 || next >= maxChars) break;
    lines += 1;
    index = next + 1;
    end = next;
  }

  // Hitting the line cap only matters when something follows that last line.
  const withinLines = lines < maxLines || index >= text.length;
  if (withinLines && text.length <= maxChars) {
    return { text, truncated: false, shownLines: textStats(text).lines };
  }

  let cut: number;
  if (!withinLines) {
    // Exactly `maxLines` whole lines fit under the char cap.
    cut = end;
  } else {
    // The char cap came first: back up to the last whole line when there is one.
    cut = end > 0 ? end : maxChars;
  }
  const head = text.slice(0, cut);
  return { text: head, truncated: true, shownLines: textStats(head).lines };
}

/** File extension and MIME type for a download. */
export interface DownloadKind {
  extension: string;
  mime: string;
}

const KINDS: Record<string, DownloadKind> = {
  "application/json": { extension: "json", mime: "application/json" },
  "text/csv": { extension: "csv", mime: "text/csv" },
  "text/html": { extension: "html", mime: "text/html" },
  "image/svg+xml": { extension: "svg", mime: "image/svg+xml" },
  "text/markdown": { extension: "md", mime: "text/markdown" },
  "text/plain": { extension: "txt", mime: "text/plain" },
};

/** Sniffing parses the text, so it is skipped past this size. */
const SNIFF_LIMIT = 2_000_000;

/**
 * Picks the extension for a downloaded string output.
 *
 * A declared type other than plain text is trusted. Plain text is what most
 * formatters declare even when they emit JSON, SVG or HTML, so that case gets a
 * cheap sniff: a document that parses as a JSON object or array is saved as
 * .json, and one that opens with an svg or html tag is saved as such.
 */
export function downloadKindFor(type: string | undefined, text: string): DownloadKind {
  if (type && type !== "text/plain" && KINDS[type]) return KINDS[type];

  const head = text.slice(0, 256).trimStart().toLowerCase();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) {
    return KINDS["image/svg+xml"];
  }
  if (head.startsWith("<!doctype html") || head.startsWith("<html")) return KINDS["text/html"];
  if ((head.startsWith("{") || head.startsWith("[")) && text.length <= SNIFF_LIMIT) {
    try {
      JSON.parse(text);
      return KINDS["application/json"];
    } catch {
      // Not JSON after all: fall through to plain text.
    }
  }
  return KINDS["text/plain"];
}

/**
 * The filename a download gets: `<stem>.<ext>`. An explicit `filename` that
 * already carries an extension is used as is; one without gains the extension.
 */
export function downloadFilename(
  kind: DownloadKind,
  options: { filename?: string; slug?: string } = {},
): string {
  const { filename, slug } = options;
  if (filename) {
    return /\.[a-z0-9]{1,8}$/i.test(filename) ? filename : `${filename}.${kind.extension}`;
  }
  return `${slug ? `${slug}-output` : "output"}.${kind.extension}`;
}

/**
 * Whether a text is laid out in columns with spaces (a table, a header dump,
 * ASCII art), so wrapping it would destroy the alignment it relies on.
 *
 * Deliberately conservative: at least three non-empty lines, and most of them
 * carry a run of two or more spaces after their first visible character, or
 * the text is drawn with box or block characters. Indented code and prose do
 * not qualify, because their runs of spaces sit at the start of the line.
 */
export function looksAligned(text: string): boolean {
  if (text.length > 200_000) return false;
  const lines = text.split(String.fromCharCode(10)).filter((line) => line.trim() !== "");
  if (lines.length < 3) return false;
  let aligned = 0;
  let drawn = 0;
  for (const line of lines) {
    if (/\S {2,}\S/.test(line)) aligned += 1;
    if (/[\u2500-\u259F]/.test(line)) drawn += 1;
  }
  return aligned / lines.length >= 0.6 || drawn / lines.length >= 0.6;
}

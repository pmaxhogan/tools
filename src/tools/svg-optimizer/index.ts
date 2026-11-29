import { optimize, type Config } from "svgo/browser";
import { formatByteCount, formatBytes as formatByteSize } from "@/lib/format";
import { ToolError, type ToolLogic } from "../types";

export interface SvgoOpts {
  /** Run SVGO passes repeatedly (up to 10) until no further shrinkage. */
  multipass: boolean;
  /** Decimal places kept for numbers (path data, coordinates, etc). */
  precision: number;
  /** Keep the viewBox attribute so the SVG still scales responsively. */
  keepViewBox: boolean;
  /** Pretty-print the output with two-space indentation. */
  pretty: boolean;
  /** Strip unused ids and minify the ones that remain in use. */
  removeIds: boolean;
  [key: string]: unknown;
}

export type SvgoResult = Record<string, string>;

/** Loosened shape: some SVGO versions return `{ error }` instead of throwing. */
interface OptimizeResult {
  data?: string;
  error?: string;
}

/**
 * SVGO reports a parse failure as "<input>:1:18: Unquoted attribute value".
 * The "<input>" file name is its own internal label and the position is
 * easier to act on spelled out, so the message is rebuilt in plain words.
 */
export function describeParseError(raw: string): string {
  const first = raw.split("\n")[0].trim();
  const located = /^(?:SvgoParserError:\s*)?<[^>]*>:(\d+):(\d+):\s*(.+)$/.exec(first);
  if (!located) {
    return first.replace(/^(?:SvgoParserError|Error):\s*/, "") || "The SVG could not be parsed.";
  }
  const [, line, column, reason] = located;
  return `The SVG could not be parsed at line ${line}, column ${column}: ${reason.replace(/\.$/, "")}.`;
}

function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

function formatBytes(n: number): string {
  const size = formatByteSize(n, { maxUnit: "MB", precision: 1, largePrecision: 1, clamp: false });
  // Below one kilobyte the two forms are the same number ("626 bytes (626 B)").
  return n < 1024 ? formatByteCount(n) : `${formatByteCount(n)} (${size})`;
}

function formatSaved(before: number, after: number): string {
  if (after <= before) {
    const saved = before - after;
    const percent = before > 0 ? (saved / before) * 100 : 0;
    return `${saved.toLocaleString()} bytes (${percent.toFixed(1)}%)`;
  }
  const grew = after - before;
  return `Grew by ${grew.toLocaleString()} bytes (pretty printing adds whitespace)`;
}

function buildConfig(opts: SvgoOpts): Config {
  return {
    multipass: opts.multipass,
    floatPrecision: opts.precision,
    plugins: [
      {
        name: "preset-default",
        params: {
          overrides: opts.removeIds ? {} : { cleanupIds: false },
        },
      },
      // removeViewBox is not part of preset-default in this SVGO version, so
      // it has to be added explicitly when the "keep viewBox" toggle is off.
      ...(opts.keepViewBox ? [] : (["removeViewBox"] as const)),
    ],
    js2svg: opts.pretty ? { pretty: true, indent: 2 } : undefined,
  };
}

export function run(input: string, opts: SvgoOpts): SvgoResult {
  const trimmed = (input ?? "").trim();
  if (!trimmed) {
    throw new ToolError("empty-input", "Paste or drop an SVG file to optimize.");
  }

  if (!/<svg[\s>]/i.test(trimmed)) {
    throw new ToolError(
      "not-svg",
      "This does not look like SVG markup.",
      "Paste an SVG file's contents, starting with an <svg> tag (an XML prolog or comments before it are fine).",
    );
  }

  let result: OptimizeResult;
  try {
    result = optimize(trimmed, buildConfig(opts));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new ToolError(
      "invalid-svg",
      describeParseError(message),
      "Check for unclosed tags or a missing xmlns attribute.",
    );
  }

  if (result.error != null) {
    throw new ToolError(
      "invalid-svg",
      describeParseError(String(result.error)),
      "Check for unclosed tags or a missing xmlns attribute.",
    );
  }

  const optimized = result.data ?? "";
  // The input as given, trailing newline included, like the panel counts it.
  const beforeBytes = byteLength(input ?? "");
  const afterBytes = byteLength(optimized);

  return {
    "Optimized SVG": optimized,
    Before: formatBytes(beforeBytes),
    After: formatBytes(afterBytes),
    Saved: formatSaved(beforeBytes, afterBytes),
  };
}

export default { run } satisfies ToolLogic<string, SvgoResult, SvgoOpts>;

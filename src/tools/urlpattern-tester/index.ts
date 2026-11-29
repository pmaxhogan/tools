/**
 * Importing the polyfill for its side effect installs URLPattern on the global
 * ONLY when the runtime has none of its own, so the bare global below is the
 * browser's native implementation where it exists (Chrome, Deno) and the
 * polyfill everywhere else, including the Node test run.
 */
import "urlpattern-polyfill";
import { ToolError, type ToolLogic } from "../types";

/** The shape URLPattern.exec returns on a match. */
type PatternResult = NonNullable<ReturnType<URLPattern["exec"]>>;

export interface UrlpatternTesterOpts {
  /** The URLPattern string, e.g. "/users/:id" or "https://:sub.example.com/*". */
  pattern?: string;
  /** Optional base URL, used for relative patterns and relative test URLs. */
  baseURL?: string;
  [key: string]: unknown;
}

export type UrlpatternTesterResult = Record<string, string>;

/** The URL components a URLPattern matches on, in URL order. */
const COMPONENTS = [
  "protocol",
  "username",
  "password",
  "hostname",
  "port",
  "pathname",
  "search",
  "hash",
] as const;

/**
 * Drop the noise groups. Every wildcard component that matched nothing still
 * reports an index group of "" (for example `username.groups.0`), which tells
 * the user nothing. Named groups always stay, even when they matched empty.
 */
function isInteresting(name: string, value: string): boolean {
  return !/^\d+$/.test(name) || value !== "";
}

/** Collect the interesting groups of one exec result as "component.groups.name" rows. */
function groupRows(result: PatternResult): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  for (const component of COMPONENTS) {
    const part = result[component];
    if (!part) continue;
    for (const [name, raw] of Object.entries(part.groups ?? {})) {
      const value = raw ?? "";
      if (isInteresting(name, value)) rows.push([`${component}.groups.${name}`, value]);
    }
  }
  return rows;
}

/** One-line echo of the parsed pattern, with wildcard-only components omitted. */
function describePattern(pattern: URLPattern): string {
  const parts = COMPONENTS.map((component) => [component, pattern[component]] as const).filter(
    ([, value]) => value && value !== "*",
  );
  if (parts.length === 0) return "* (every component matches anything)";
  return parts.map(([name, value]) => `${name}=${value}`).join(", ");
}

/**
 * Say which components of a URL the pattern rejected. Each component of a
 * URLPattern matches on its own, so testing them one at a time against a
 * pattern that constrains only that component names the culprits exactly.
 * Returns "" when the URL cannot be parsed or nothing can be singled out.
 */
function explainMismatch(pattern: URLPattern, url: string, baseURL: string): string {
  let parsed: URL;
  try {
    parsed = baseURL ? new URL(url, baseURL) : new URL(url);
  } catch {
    return "This is not a full URL, so there is nothing for the pattern to match. Add a scheme and host, or fill in the Base URL option.";
  }
  const actual: Record<(typeof COMPONENTS)[number], string> = {
    protocol: parsed.protocol.replace(/:$/, ""),
    username: parsed.username,
    password: parsed.password,
    hostname: parsed.hostname,
    port: parsed.port,
    pathname: parsed.pathname,
    search: parsed.search.replace(/^\?/, ""),
    hash: parsed.hash.replace(/^#/, ""),
  };
  const failed: string[] = [];
  for (const component of COMPONENTS) {
    const expected = pattern[component];
    if (!expected || expected === "*") continue;
    try {
      const single = new URLPattern({ [component]: expected });
      if (!single.test({ [component]: actual[component] })) {
        failed.push(`${component}: expected ${expected}, got ${actual[component] || "(empty)"}`);
      }
    } catch {
      // A component that cannot be probed alone is simply not named.
    }
  }
  return failed.join("\n");
}

/**
 * A stand-in base for the probe below. Nothing ever fetches it, and RFC 2606
 * reserves .invalid so it can never resolve to a real host.
 */
const PROBE_BASE = "https://example.invalid/";

/** Would this pattern construct if it had a base URL to resolve against? */
function resolvesWithBase(source: string): boolean {
  try {
    new URLPattern(source, PROBE_BASE);
    return true;
  } catch {
    return false;
  }
}

/** Is this a base the URLPattern constructor can resolve against? */
function isAbsoluteURL(value: string): boolean {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

/** Build the pattern, turning a construction TypeError into an actionable ToolError. */
function createPattern(source: string, baseURL: string): URLPattern {
  try {
    return baseURL ? new URLPattern(source, baseURL) : new URLPattern(source);
  } catch {
    /**
     * The cause is established by retrying rather than by reading the error
     * text, because neither implementation's message can be trusted. Node's
     * native URLPattern reports every construction failure as the same opaque
     * "Failed to construct URLPattern" with no cause, and the polyfill rejects
     * a relative source before it ever parses the pattern, so it blames a
     * missing base even for genuinely broken syntax. Probing keeps the hint
     * identical on both.
     */
    if (!baseURL && resolvesWithBase(source)) {
      throw new ToolError(
        "bad-pattern",
        "This pattern is relative, so it needs a base URL to resolve against.",
        "A relative pattern needs a base, so fill in the Base URL option, for example https://example.com.",
      );
    }
    if (baseURL && !isAbsoluteURL(baseURL)) {
      throw new ToolError(
        "bad-base-url",
        `The Base URL "${baseURL}" is not a valid URL.`,
        "Give the Base URL option a full absolute URL, for example https://example.com.",
      );
    }
    // The engine's own text ("Failed to construct 'URLPattern': ...") is an
    // implementation detail and differs per browser, so it is not shown.
    throw new ToolError(
      "bad-pattern",
      `"${source}" is not a valid URLPattern.`,
      "Check the URLPattern syntax. Named groups are :name, wildcards are *.",
    );
  }
}

export function run(input: string, opts: UrlpatternTesterOpts): UrlpatternTesterResult {
  const patternSource = (opts?.pattern ?? "").trim();
  if (!patternSource) {
    throw new ToolError(
      "empty-pattern",
      "Enter a URLPattern to test against.",
      'Try "/users/:id" or "https://:sub.example.com/*".',
    );
  }

  const baseURL = (opts?.baseURL ?? "").trim();

  const urls = (input ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (urls.length === 0) {
    throw new ToolError(
      "empty-input",
      "Enter at least one URL to test.",
      "Paste a URL like https://example.com/users/42.",
    );
  }

  const pattern = createPattern(patternSource, baseURL);

  function testOne(url: string): { matched: boolean; result: PatternResult | null } {
    const matched = baseURL ? pattern.test(url, baseURL) : pattern.test(url);
    if (!matched) return { matched, result: null };
    const result = baseURL ? pattern.exec(url, baseURL) : pattern.exec(url);
    return { matched, result };
  }

  // The verdict leads. The URL and base are the visitor's own input, still on
  // screen in their fields, so they are not echoed back as rows.
  const out: UrlpatternTesterResult = {};

  if (urls.length === 1) {
    const url = urls[0];
    const { matched, result } = testOne(url);
    out["Match"] = matched ? "yes" : "no";

    if (result) {
      const rows = groupRows(result);
      if (rows.length === 0) {
        out["Groups"] = "(none)";
      } else {
        for (const [key, value] of rows) out[key] = value;
      }
    } else {
      const why = explainMismatch(pattern, url, baseURL);
      if (why) out["Why not"] = why;
    }
    out["Pattern"] = describePattern(pattern);
    return out;
  }

  out["Pattern"] = describePattern(pattern);

  let matches = 0;
  const rows: Array<[string, string]> = [];
  const seen = new Map<string, number>();

  for (const url of urls) {
    const { matched, result } = testOne(url);
    if (matched) matches += 1;

    const inline = result
      ? groupRows(result)
          .map(([key, value]) => `${key.replace(".groups.", ".")}=${value}`)
          .join(", ")
      : "";

    const n = (seen.get(url) ?? 0) + 1;
    seen.set(url, n);
    const label = n === 1 ? url : `${url} [${n}]`;
    rows.push([label, matched ? (inline ? `match: ${inline}` : "match") : "no match"]);
  }

  out["Summary"] = `${matches} of ${urls.length} URLs matched.`;
  for (const [key, value] of rows) out[key] = value;

  return out;
}

export default { run } satisfies ToolLogic<string, UrlpatternTesterResult, UrlpatternTesterOpts>;

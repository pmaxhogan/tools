import { UAParser } from "ua-parser-js";
import { isBot } from "ua-parser-js/bot-detection";
import { ToolError, type ToolLogic } from "../types";

export interface UserAgentParserResult {
  [label: string]: string;
}

/** Common bot/crawler substrings as a fallback when ua-parser-js's own
 * bot-detection submodule doesn't recognize a short/atypical client string
 * (e.g. bare "wget/1.21" or an unlisted "*Spider/1.0" crawler). Deliberately
 * not word-bounded — real bot UAs frequently glue the hint onto another word
 * (Googlebot, AhrefsBot, SomeUnknownSpider). */
const BOT_HINTS = /(bot|crawler|spider|curl|wget)/i;

/** Command line tools and HTTP libraries, by the product token they send. */
const HTTP_CLIENTS: Array<{ token: RegExp; label: string; kind: string }> = [
  { token: /^curl$/i, label: "curl", kind: "Command line HTTP client" },
  { token: /^wget$/i, label: "Wget", kind: "Command line HTTP client" },
  { token: /^httpie$/i, label: "HTTPie", kind: "Command line HTTP client" },
  { token: /^python-requests$/i, label: "Python Requests", kind: "HTTP library" },
  { token: /^python-urllib$/i, label: "Python urllib", kind: "HTTP library" },
  { token: /^python-httpx$/i, label: "Python HTTPX", kind: "HTTP library" },
  { token: /^aiohttp$/i, label: "aiohttp", kind: "HTTP library" },
  { token: /^go-http-client$/i, label: "Go net/http", kind: "HTTP library" },
  { token: /^okhttp$/i, label: "OkHttp", kind: "HTTP library" },
  { token: /^axios$/i, label: "axios", kind: "HTTP library" },
  { token: /^node-fetch$/i, label: "node-fetch", kind: "HTTP library" },
  { token: /^undici$/i, label: "undici (Node.js fetch)", kind: "HTTP library" },
  { token: /^node$/i, label: "Node.js", kind: "HTTP library" },
  { token: /^deno$/i, label: "Deno", kind: "HTTP library" },
  { token: /^bun$/i, label: "Bun", kind: "HTTP library" },
  { token: /^java$/i, label: "Java HttpURLConnection", kind: "HTTP library" },
  { token: /^apache-httpclient$/i, label: "Apache HttpClient", kind: "HTTP library" },
  { token: /^libwww-perl$/i, label: "libwww-perl", kind: "HTTP library" },
  { token: /^guzzlehttp$/i, label: "Guzzle (PHP)", kind: "HTTP library" },
  { token: /^ruby$/i, label: "Ruby Net::HTTP", kind: "HTTP library" },
  { token: /^dart$/i, label: "Dart HttpClient", kind: "HTTP library" },
  { token: /^postmanruntime$/i, label: "Postman", kind: "API testing tool" },
  { token: /^insomnia$/i, label: "Insomnia", kind: "API testing tool" },
  { token: /^k6$/i, label: "k6", kind: "Load testing tool" },
];

/** A "name/version" product token anywhere in the string. */
const PRODUCT_TOKEN = /[A-Za-z0-9._-]+\/[0-9A-Za-z]/;

/** The HTTP client named by the first product token of `ua`, if it is one. */
export function httpClient(
  ua: string,
): { label: string; kind: string; version?: string } | undefined {
  const m = /^([A-Za-z0-9._-]+)(?:\/([^\s;()]+))?/.exec(ua.trim());
  if (!m) return undefined;
  const known = HTTP_CLIENTS.find((client) => client.token.test(m[1]!));
  return known ? { label: known.label, kind: known.kind, version: m[2] } : undefined;
}

function nameAndVersion(name?: string, version?: string): string {
  if (!name) return "Unknown";
  return version ? `${name} ${version}` : name;
}

function deviceLabel(device: { vendor?: string; model?: string; type?: string }): string {
  const { vendor, model, type } = device;
  if (!vendor && !model && !type) return "Desktop (no device markers)";
  const parts = [vendor, model].filter(Boolean).join(" ");
  return type ? `${parts || "Unknown"} (${type})` : parts || "Unknown";
}

export function run(input: string, _opts: Record<string, unknown>): UserAgentParserResult {
  const ua = (input ?? "").trim();
  if (!ua)
    throw new ToolError(
      "empty-input",
      "Enter a User-Agent string to decode.",
      'Paste a User-Agent string: find yours by searching "what is my user agent".',
    );

  const result = new UAParser(ua).getResult();

  // A command line tool or HTTP library announces itself as "name/version" and
  // nothing else. Calling that an unknown browser on a desktop is wrong twice.
  const client = httpClient(ua);
  if (client && !result.browser.name) {
    const out: UserAgentParserResult = {
      Client: client.version ? `${client.label} ${client.version}` : client.label,
      Kind: `${client.kind}, not a browser`,
    };
    if (result.os.name) out.OS = nameAndVersion(result.os.name, result.os.version);
    if (result.cpu.architecture) out["CPU architecture"] = result.cpu.architecture;
    return out;
  }

  if (
    !result.browser.name &&
    !result.engine.name &&
    !result.os.name &&
    !result.device.type &&
    !isBot(ua) &&
    !BOT_HINTS.test(ua) &&
    // An unlisted app still sends a product token ("MyApp/1.0"); only text with
    // no such token at all is certainly not a User-Agent.
    !PRODUCT_TOKEN.test(ua)
  ) {
    throw new ToolError(
      "not-a-user-agent",
      "Nothing in this text looks like a User-Agent string.",
      'A browser User-Agent starts with "Mozilla/5.0 (...)", and a tool sends something like "curl/8.7.1". Copy the whole header value.',
    );
  }

  const out: UserAgentParserResult = {
    Browser: nameAndVersion(result.browser.name, result.browser.version),
    Engine: nameAndVersion(result.engine.name, result.engine.version),
    OS: nameAndVersion(result.os.name, result.os.version),
    Device: deviceLabel(result.device),
  };

  if (result.cpu.architecture) {
    out["CPU architecture"] = result.cpu.architecture;
  }

  if (isBot(ua) || BOT_HINTS.test(ua)) {
    out["Bot?"] = "Yes, this looks like a known crawler/bot, not a browser.";
  }

  return out;
}

export default { run } satisfies ToolLogic<string, UserAgentParserResult, Record<string, unknown>>;

/**
 * The pure layer behind the URL editor panel: split a URL into parts that can
 * be edited one at a time, join them back, work on the query string as a
 * table, strip tracking parameters, flag problems, and print the result as
 * curl, JavaScript, or JSON.
 *
 * Everything here keeps the text the visitor pasted wherever it can. A part
 * that was not edited is written back byte for byte, so splitting a URL and
 * joining it again returns the same string, including unusual escapes.
 */

/** Known default ports by scheme (no trailing colon). */
export const DEFAULT_PORTS: Record<string, string> = {
  http: "80",
  https: "443",
  ws: "80",
  wss: "443",
  ftp: "21",
  ftps: "990",
  ssh: "22",
  sftp: "22",
  telnet: "23",
  smtp: "25",
  smtps: "465",
  pop3: "110",
  pop3s: "995",
  imap: "143",
  imaps: "993",
  ldap: "389",
  ldaps: "636",
  rtsp: "554",
};

/** One row of the query table. `key` and `value` are the decoded text. */
export interface UrlParam {
  key: string;
  value: string;
  /** The key exactly as it appeared, kept so an untouched row is not re-encoded. */
  rawKey?: string;
  /** The value exactly as it appeared. */
  rawValue?: string;
  /** False for a bare `?flag` with no equals sign. */
  hasEquals: boolean;
}

/** A URL split into editable parts. Every string is the raw (encoded) text. */
export interface UrlParts {
  scheme: string;
  /** True when the URL has a `//authority` section (http, https, ftp, ...). */
  hasAuthority: boolean;
  username: string;
  password: string;
  host: string;
  port: string;
  path: string;
  /** Without the leading `?`. */
  query: string;
  /** True when a `?` is present, even with nothing after it. */
  hasQuery: boolean;
  /** Without the leading `#`. */
  fragment: string;
  hasFragment: boolean;
}

export interface SplitResult {
  parts: UrlParts;
  /** Set when the input had no scheme and https was assumed. */
  assumedScheme: boolean;
}

/** RFC 3986 appendix B, the generic split that never fails. */
const GENERIC =
  /^(?:([A-Za-z][A-Za-z0-9+.-]*):)?(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#([\s\S]*))?$/;

/** `host:port` looks like a scheme to the generic split, so catch it first. */
const HOST_PORT = /^[^/?#:@\s]+:\d{1,5}(?:[/?#]|$)/;

/**
 * Splits any string into URL parts. Returns null only for an empty string or
 * one that has neither a scheme nor anything that could be a host.
 */
export function splitUrl(input: string): SplitResult | null {
  let raw = input.trim();
  if (!raw) return null;

  let assumedScheme = false;
  const hasScheme = /^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw) && !HOST_PORT.test(raw);
  if (raw.startsWith("//")) {
    raw = `https:${raw}`;
    assumedScheme = true;
  } else if (!hasScheme) {
    raw = `https://${raw}`;
    assumedScheme = true;
  }

  const m = GENERIC.exec(raw);
  if (!m) return null;

  const authority = m[2];
  const parts: UrlParts = {
    // Kept as typed: a scheme is case insensitive, and rewriting it would break
    // the promise that an untouched part comes back byte for byte.
    scheme: m[1] ?? "",
    hasAuthority: authority !== undefined,
    username: "",
    password: "",
    host: "",
    port: "",
    path: m[3] ?? "",
    query: m[4] ?? "",
    hasQuery: m[4] !== undefined,
    fragment: m[5] ?? "",
    hasFragment: m[5] !== undefined,
  };

  if (authority !== undefined) {
    let hostPort = authority;
    const at = authority.lastIndexOf("@");
    if (at !== -1) {
      const userinfo = authority.slice(0, at);
      hostPort = authority.slice(at + 1);
      const colon = userinfo.indexOf(":");
      if (colon === -1) parts.username = userinfo;
      else {
        parts.username = userinfo.slice(0, colon);
        parts.password = userinfo.slice(colon + 1);
      }
    }
    const portMatch = /:(\d*)$/.exec(hostPort);
    // An IPv6 literal ends in "]", so a colon inside the brackets is not a port.
    const head = portMatch ? hostPort.slice(0, portMatch.index) : "";
    if (portMatch && (!head.includes("[") || head.endsWith("]"))) {
      parts.port = portMatch[1];
      parts.host = head;
    } else {
      parts.host = hostPort;
    }
    if (assumedScheme && !parts.host) return null;
  }

  return { parts, assumedScheme };
}

/** Joins parts back into a URL string. The inverse of `splitUrl`. */
export function joinUrl(parts: UrlParts): string {
  let out = parts.scheme ? `${parts.scheme}:` : "";
  if (parts.hasAuthority) {
    out += "//";
    if (parts.username || parts.password) {
      out += parts.username;
      if (parts.password) out += `:${parts.password}`;
      out += "@";
    }
    out += parts.host;
    if (parts.port) out += `:${parts.port}`;
    // A path after an authority has to start with a slash.
    if (parts.path && !parts.path.startsWith("/")) out += "/";
  }
  out += parts.path;
  if (parts.hasQuery || parts.query) out += `?${parts.query}`;
  if (parts.hasFragment || parts.fragment) out += `#${parts.fragment}`;
  return out;
}

/** The default port for a scheme, or "" when the scheme has none we know. */
export function defaultPort(scheme: string): string {
  return DEFAULT_PORTS[scheme.toLowerCase()] ?? "";
}

/* ---------------------------------------------------------------- */
/* percent encoding                                                  */
/* ---------------------------------------------------------------- */

/** Percent-decode, falling back to the raw string on malformed escapes. */
export function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Decodes one query key or value: `+` is a space there, unlike in a path. */
export function decodeQueryComponent(s: string): string {
  return safeDecode(s.replace(/\+/g, " "));
}

/** Encodes one query key or value. Spaces become %20, which every server reads. */
export function encodeQueryComponent(s: string): string {
  return encodeURIComponent(s);
}

/* ---------------------------------------------------------------- */
/* query table                                                       */
/* ---------------------------------------------------------------- */

/** Splits a raw query string (no leading `?`) into table rows, in order. */
export function parseQuery(query: string): UrlParam[] {
  if (!query) return [];
  const rows: UrlParam[] = [];
  for (const piece of query.split("&")) {
    if (piece === "") continue;
    const eq = piece.indexOf("=");
    const rawKey = eq === -1 ? piece : piece.slice(0, eq);
    const rawValue = eq === -1 ? "" : piece.slice(eq + 1);
    rows.push({
      key: decodeQueryComponent(rawKey),
      value: decodeQueryComponent(rawValue),
      rawKey,
      rawValue,
      hasEquals: eq !== -1,
    });
  }
  return rows;
}

/** The encoded form of one side of a row, reusing the original text if unedited. */
function encodedSide(decoded: string, raw: string | undefined): string {
  if (raw !== undefined && decodeQueryComponent(raw) === decoded) return raw;
  return encodeQueryComponent(decoded);
}

/** The encoded `key=value` text of one row, as it will appear in the URL. */
export function encodeParam(param: UrlParam): string {
  const key = encodedSide(param.key, param.rawKey);
  if (!param.hasEquals && param.value === "") return key;
  return `${key}=${encodedSide(param.value, param.rawValue)}`;
}

/** Builds a raw query string (no leading `?`) from table rows. */
export function buildQuery(params: UrlParam[], keepEmpty = false): string {
  return params
    .filter((p) => keepEmpty || p.key !== "" || p.value !== "")
    .map(encodeParam)
    .join("&");
}

/** A new blank row for the table. */
export function newParam(key = "", value = ""): UrlParam {
  return { key, value, hasEquals: true };
}

/** Sorts rows by key, keeping rows that share a key in their original order. */
export function sortParams(params: UrlParam[]): UrlParam[] {
  return params
    .map((param, index) => ({ param, index }))
    .sort((a, b) =>
      a.param.key < b.param.key ? -1 : a.param.key > b.param.key ? 1 : a.index - b.index,
    )
    .map((entry) => entry.param);
}

/** Moves the row at `from` to `to`, returning a new array. Out of range is a no-op. */
export function moveParam(params: UrlParam[], from: number, to: number): UrlParam[] {
  if (from < 0 || from >= params.length || to < 0 || to >= params.length) return params.slice();
  const next = params.slice();
  const [row] = next.splice(from, 1);
  next.splice(to, 0, row);
  return next;
}

/**
 * Query keys that exist only to track a click. Anything starting with `utm_`
 * is matched as well. Listed out so the page can show exactly what it removes.
 */
export const TRACKING_PARAMS: readonly string[] = [
  "fbclid",
  "gclid",
  "gclsrc",
  "dclid",
  "gbraid",
  "wbraid",
  "msclkid",
  "twclid",
  "ttclid",
  "yclid",
  "li_fat_id",
  "igshid",
  "igsh",
  "mc_cid",
  "mc_eid",
  "_hsenc",
  "_hsmi",
  "__hssc",
  "__hstc",
  "__hsfp",
  "hsctatracking",
  "mkt_tok",
  "vero_id",
  "vero_conv",
  "oly_anon_id",
  "oly_enc_id",
  "_openstat",
  "s_cid",
  "srsltid",
  "ref_src",
  "ref_url",
  "_ga",
  "_gl",
  "rb_clickid",
  "wickedid",
  "sccid",
  "epik",
];

const TRACKING_SET = new Set(TRACKING_PARAMS);

/** True for a key that is a known click tracker. */
export function isTrackingParam(key: string): boolean {
  const k = key.toLowerCase();
  return k.startsWith("utm_") || TRACKING_SET.has(k);
}

/** Splits rows into the ones to keep and the tracking ones that were removed. */
export function stripTracking(params: UrlParam[]): { kept: UrlParam[]; removed: UrlParam[] } {
  const kept: UrlParam[] = [];
  const removed: UrlParam[] = [];
  for (const param of params) (isTrackingParam(param.key) ? removed : kept).push(param);
  return { kept, removed };
}

/* ---------------------------------------------------------------- */
/* path                                                              */
/* ---------------------------------------------------------------- */

/** The decoded segments of a path. A leading slash does not produce an empty one. */
export function pathSegments(path: string): string[] {
  const body = path.startsWith("/") ? path.slice(1) : path;
  if (body === "") return [];
  return body.split("/").map(safeDecode);
}

/** Replaces one segment (decoded text in, encoded path out). Others stay byte for byte. */
export function setPathSegment(path: string, index: number, decoded: string): string {
  const lead = path.startsWith("/") ? "/" : "";
  const raw = (lead ? path.slice(1) : path).split("/");
  if (index < 0 || index >= raw.length) return path;
  raw[index] = encodeURIComponent(decoded);
  return lead + raw.join("/");
}

/* ---------------------------------------------------------------- */
/* nested values                                                     */
/* ---------------------------------------------------------------- */

export interface NestedValue {
  kind: "url" | "json" | "base64";
  /** The readable form: the URL itself, pretty JSON, or the decoded text. */
  text: string;
}

const BASE64 = /^[A-Za-z0-9+/_-]{12,}={0,2}$/;

function decodeBase64Text(value: string): string | null {
  const normal = value.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (normal.length % 4 === 1) return null;
  try {
    const binary = atob(normal + "=".repeat((4 - (normal.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // Random bytes that happen to be valid UTF-8 still carry control codes.
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code < 32 && code !== 9 && code !== 10 && code !== 13) return null;
    }
    // A plain word such as "newsletter" is valid base64 too; require the
    // decoded text to look like text rather than accept every such word.
    if (!/[\s{}":=/.@-]/.test(text) && !/^[\x20-\x7e]{6,}$/.test(text)) return null;
    return text;
  } catch {
    return null;
  }
}

/** Detects a query value that is itself a URL, a JSON document, or base64 text. */
export function detectNested(value: string): NestedValue | null {
  const v = value.trim();
  if (/^https?:\/\/[^\s]+$/i.test(v)) return { kind: "url", text: v };
  if ((v.startsWith("{") && v.endsWith("}")) || (v.startsWith("[") && v.endsWith("]"))) {
    try {
      return { kind: "json", text: JSON.stringify(JSON.parse(v), null, 2) };
    } catch {
      // not JSON, fall through
    }
  }
  if (BASE64.test(v) && /[A-Z]/.test(v) && /[a-z]/.test(v)) {
    const text = decodeBase64Text(v);
    if (text !== null) return { kind: "base64", text };
  }
  return null;
}

/* ---------------------------------------------------------------- */
/* punycode                                                          */
/* ---------------------------------------------------------------- */

/** Decodes one punycode label body (the text after `xn--`). RFC 3492. */
function punycodeDecode(input: string): string | null {
  const base = 36;
  const tMin = 1;
  const tMax = 26;
  const output: number[] = [];
  const basic = input.lastIndexOf("-");
  for (let j = 0; j < Math.max(basic, 0); j++) {
    const code = input.charCodeAt(j);
    if (code >= 0x80) return null;
    output.push(code);
  }
  let n = 128;
  let i = 0;
  let bias = 72;
  for (let index = basic > 0 ? basic + 1 : 0; index < input.length;) {
    const oldi = i;
    for (let w = 1, k = base; ; k += base) {
      if (index >= input.length) return null;
      const c = input.charCodeAt(index++);
      const digit =
        c >= 48 && c < 58
          ? c - 22
          : c >= 65 && c < 91
            ? c - 65
            : c >= 97 && c < 123
              ? c - 97
              : base;
      if (digit >= base) return null;
      i += digit * w;
      const t = k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias;
      if (digit < t) break;
      w *= base - t;
    }
    const out = output.length + 1;
    // bias adaptation
    let delta = oldi === 0 ? Math.floor((i - oldi) / 700) : (i - oldi) >> 1;
    delta += Math.floor(delta / out);
    let k = 0;
    while (delta > ((base - tMin) * tMax) >> 1) {
      delta = Math.floor(delta / (base - tMin));
      k += base;
    }
    bias = k + Math.floor(((base - tMin + 1) * delta) / (delta + 38));
    n += Math.floor(i / out);
    i %= out;
    if (n > 0x10ffff) return null;
    output.splice(i++, 0, n);
  }
  return String.fromCodePoint(...output);
}

/** The Unicode form of a host whose labels use punycode (`xn--`), else the host unchanged. */
export function hostToUnicode(host: string): string {
  return host
    .split(".")
    .map((label) => {
      if (!/^xn--/i.test(label)) return label;
      return punycodeDecode(label.slice(4).toLowerCase()) ?? label;
    })
    .join(".");
}

/** The ASCII (punycode) form of a host, via the platform URL parser. "" if it fails. */
export function hostToAscii(host: string): string {
  try {
    return new URL(`http://${host}/`).hostname;
  } catch {
    return "";
  }
}

/* ---------------------------------------------------------------- */
/* problems                                                          */
/* ---------------------------------------------------------------- */

export interface UrlProblem {
  level: "warning" | "info";
  message: string;
}

/**
 * Whether a host could be real: an IPv6 literal in brackets, or labels made of
 * letters, digits, hyphens and underscores (and non-ASCII letters, for an
 * internationalized name). Spaces, percent escapes and other punctuation mean
 * the text was never a URL.
 */
export function isPlausibleHost(host: string): boolean {
  if (/^\[[0-9A-Fa-f:.%]+\]$/.test(host)) return true;
  return /^[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.?$/u.test(host);
}

/** Reports things about a URL that are wrong, risky, or merely worth knowing. */
export function findProblems(parts: UrlParts): UrlProblem[] {
  const out: UrlProblem[] = [];
  const full = joinUrl(parts);

  // Any text can be forced through a URL split ("not a url" becomes a host),
  // so a host no browser would accept is called out before everything else.
  if (parts.host && !isPlausibleHost(parts.host)) {
    out.push({
      level: "warning",
      message: `"${parts.host}" is not a valid host name, so this is probably not a URL. A host is letters, digits, hyphens and dots, such as example.com.`,
    });
  }

  if (parts.username || parts.password) {
    out.push({
      level: "warning",
      message: `Contains embedded credentials before the host, a common phishing trick to disguise the real destination. The actual host is "${parts.host}", not the text before the "@".`,
    });
  }
  if (/%(?![0-9A-Fa-f]{2})/.test(full)) {
    out.push({
      level: "warning",
      message:
        'Has a "%" that is not followed by two hex digits. A literal percent sign has to be written as %25.',
    });
  }
  if (/\s/.test(full)) {
    out.push({
      level: "warning",
      message:
        "Contains a raw space or line break. Write a space as %20 so the URL survives being pasted.",
    });
  }
  if (parts.query.includes("+") && /%20/i.test(parts.query)) {
    out.push({
      level: "info",
      message:
        'The query writes spaces both as "+" and as "%20". Both decode to a space, but the mix suggests two different encoders touched it.',
    });
  }
  if (/%25[0-9A-Fa-f]{2}/.test(full)) {
    out.push({
      level: "info",
      message:
        "Looks double encoded: %25 followed by two hex digits is a percent escape that was escaped again.",
    });
  }
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7f]/.test(parts.path + parts.query + parts.fragment)) {
    out.push({
      level: "info",
      message:
        "Has unencoded non-ASCII characters after the host. Browsers percent-encode these as UTF-8 before sending.",
    });
  }
  if (parts.host) {
    const unicode = hostToUnicode(parts.host);
    if (unicode !== parts.host) {
      out.push({
        level: "info",
        message: `Internationalized host: the punycode "${parts.host}" displays as "${unicode}". Check it is the name you expect, since lookalike letters are a known phishing trick.`,
      });
    } else if (/[^\x20-\x7e]/.test(parts.host)) {
      const ascii = hostToAscii(parts.host);
      if (ascii && ascii !== parts.host) {
        out.push({
          level: "info",
          message: `Internationalized host: "${parts.host}" is sent on the wire as the punycode "${ascii}".`,
        });
      }
    }
    if (parts.port) {
      const n = Number(parts.port);
      if (n > 65535)
        out.push({
          level: "warning",
          message: `Port ${parts.port} is above 65535, the highest valid port.`,
        });
      else if (parts.port === defaultPort(parts.scheme)) {
        out.push({
          level: "info",
          message: `Port ${parts.port} is already the default for ${parts.scheme}, so it can be left out.`,
        });
      }
    }
  } else if (parts.hasAuthority) {
    out.push({ level: "warning", message: "The host is empty." });
  }
  if (parts.host.startsWith("[") !== parts.host.endsWith("]")) {
    out.push({
      level: "warning",
      message:
        "The host has an unbalanced square bracket. An IPv6 address in a URL is written inside a matching pair, like [2001:db8::1].",
    });
  }
  return out;
}

/* ---------------------------------------------------------------- */
/* snippets                                                          */
/* ---------------------------------------------------------------- */

/** A curl command for the URL, single quoted for a POSIX shell. */
export function toCurl(url: string): string {
  return `curl '${url.replace(/'/g, "'\\''")}'`;
}

/** A JavaScript snippet that builds the same URL with `URL` and `searchParams`. */
export function toJavaScript(parts: UrlParts, params: UrlParam[]): string {
  const base = joinUrl({ ...parts, query: "", hasQuery: false, fragment: "", hasFragment: false });
  const lines = [`const url = new URL(${JSON.stringify(base)});`];
  for (const param of params) {
    if (param.key === "" && param.value === "") continue;
    lines.push(
      `url.searchParams.append(${JSON.stringify(param.key)}, ${JSON.stringify(param.value)});`,
    );
  }
  if (parts.fragment) lines.push(`url.hash = ${JSON.stringify(safeDecode(parts.fragment))};`);
  lines.push("console.log(url.href);");
  return lines.join("\n");
}

/** The URL as a JSON object, with the query as an ordered list of pairs. */
export function toJson(parts: UrlParts, params: UrlParam[]): string {
  return JSON.stringify(
    {
      href: joinUrl(parts),
      scheme: parts.scheme,
      username: safeDecode(parts.username),
      password: safeDecode(parts.password),
      host: parts.host,
      port: parts.port || defaultPort(parts.scheme),
      path: parts.path,
      segments: pathSegments(parts.path),
      query: params
        .filter((p) => p.key !== "" || p.value !== "")
        .map((p) => ({ key: p.key, value: p.value })),
      fragment: safeDecode(parts.fragment),
    },
    null,
    2,
  );
}

/* ---------------------------------------------------------------- */
/* batch                                                             */
/* ---------------------------------------------------------------- */

export interface BatchRow {
  input: string;
  ok: boolean;
  scheme: string;
  host: string;
  port: string;
  path: string;
  params: number;
  tracking: number;
  fragment: string;
  /** The URL with tracking parameters removed. */
  clean: string;
}

function failed(input: string): BatchRow {
  return {
    input,
    ok: false,
    scheme: "",
    host: "",
    port: "",
    path: "",
    params: 0,
    tracking: 0,
    fragment: "",
    clean: "",
  };
}

/** Parses several URLs, one per line. Blank lines are skipped. */
export function parseBatch(text: string): BatchRow[] {
  const rows: BatchRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const input = line.trim();
    if (!input) continue;
    const split = splitUrl(input);
    if (!split) {
      rows.push(failed(input));
      continue;
    }
    const { parts } = split;
    // "not a url" splits fine as a host once https is assumed, so the host has
    // to look like one before the line counts as a URL.
    if (parts.hasAuthority && !isPlausibleHost(parts.host)) {
      rows.push(failed(input));
      continue;
    }
    const params = parseQuery(parts.query);
    const { kept, removed } = stripTracking(params);
    const query = buildQuery(kept);
    rows.push({
      input,
      ok: true,
      scheme: parts.scheme,
      host: parts.host,
      port: parts.port,
      path: parts.path,
      params: params.length,
      tracking: removed.length,
      fragment: safeDecode(parts.fragment),
      clean: joinUrl({ ...parts, query, hasQuery: query !== "" }),
    });
  }
  return rows;
}

function csvCell(value: string | number): string {
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The batch table as CSV, header row first. */
export function batchToCsv(rows: BatchRow[]): string {
  const head = [
    "url",
    "scheme",
    "host",
    "port",
    "path",
    "params",
    "tracking_params",
    "fragment",
    "clean_url",
  ];
  const lines = [head.join(",")];
  for (const r of rows) {
    lines.push(
      [r.input, r.scheme, r.host, r.port, r.path, r.params, r.tracking, r.fragment, r.clean]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\n");
}

/* ---------------------------------------------------------------- */
/* field input                                                       */
/* ---------------------------------------------------------------- */

/**
 * Encodes text typed into the username or password field. Shown decoded and
 * written encoded, so an "@", ":" or "/" in a password cannot be mistaken for
 * the end of the userinfo.
 */
export function encodeUserinfo(text: string): string {
  return encodeURIComponent(text);
}

/** Encodes the two characters that would end the path: "?" and "#". */
export function sanitizePath(text: string): string {
  return text.replace(/[?]/g, "%3F").replace(/#/g, "%23");
}

/** Drops everything a scheme cannot hold. */
export function sanitizeScheme(text: string): string {
  return text.replace(/[^A-Za-z0-9+.-]/g, "");
}

export interface HostInput {
  host: string;
  /** Set when the text carried a port, as in a pasted "example.com:8080". */
  port?: string;
  /** True when the text ended in a colon: the visitor is about to type a port. */
  wantsPort: boolean;
}

/**
 * Reads text typed or pasted into the host field. Characters that would end
 * the host ("/", "?", "#", "@", spaces) are dropped, and a colon outside an
 * IPv6 bracket is read as the start of a port instead of being left in the host.
 */
export function readHostInput(text: string): HostInput {
  const clean = text.replace(/[/?#@ \t]/g, "");
  if (clean.startsWith("[") && !clean.includes("]")) return { host: clean, wantsPort: false };
  const close = clean.startsWith("[") ? clean.indexOf("]") : -1;
  const head = clean.slice(0, close + 1);
  const rest = clean.slice(close + 1);
  const colon = rest.indexOf(":");
  if (colon === -1) return { host: head + rest, wantsPort: false };
  const digits = rest.slice(colon + 1).replace(/[^0-9]/g, "");
  const host = head + rest.slice(0, colon);
  return digits ? { host, port: digits, wantsPort: false } : { host, wantsPort: true };
}

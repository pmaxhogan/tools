import { md5, sha1 } from "@noble/hashes/legacy.js";
import { ToolError, type ToolLogic } from "../types";

export interface UuidOpts {
  /** 'v1' | 'v3' | 'v4' | 'v5' | 'v6' | 'v7' | 'nil' | 'max' */
  version: string;
  count: number;
  uppercase: boolean;
  /** false removes the hyphens. Defaults to true. */
  hyphens?: boolean;
  /** Wrap each value in curly braces, the Microsoft GUID registry style. */
  braces?: boolean;
  /** Prefix each value with urn:uuid: (RFC 9562 section 4). */
  urn?: boolean;
  /** v3/v5: 'dns' | 'url' | 'oid' | 'x500' | 'custom'. */
  namespace?: string;
  /** v3/v5 with namespace 'custom': the namespace UUID itself. */
  customNamespace?: string;
  /** v3/v5: the name to hash inside the namespace. */
  name?: string;
  [key: string]: unknown;
}

/**
 * UUID generation and inspection per RFC 9562. Random bits come from
 * crypto.getRandomValues, available in browsers, Workers and Node, so no DOM
 * is involved. The name-based versions hash with MD5 (v3) and SHA-1 (v5),
 * which the RFC fixes; neither is used here for security.
 */
function bytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

function hex(b: Uint8Array): string {
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function format(b: Uint8Array): string {
  const h = hex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function stamp(b: Uint8Array, version: number): Uint8Array {
  b[6] = (b[6]! & 0x0f) | (version << 4);
  b[8] = (b[8]! & 0x3f) | 0x80;
  return b;
}

export const NIL = "00000000-0000-0000-0000-000000000000";
export const MAX = "ffffffff-ffff-ffff-ffff-ffffffffffff";

/** The four namespaces RFC 9562 predefines for name-based UUIDs. */
export const NAMESPACES: Record<string, string> = {
  dns: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
  url: "6ba7b811-9dad-11d1-80b4-00c04fd430c8",
  oid: "6ba7b812-9dad-11d1-80b4-00c04fd430c8",
  x500: "6ba7b814-9dad-11d1-80b4-00c04fd430c8",
};

export function v4(): string {
  return format(stamp(bytes(16), 4));
}

export function v7(now = Date.now()): string {
  const b = bytes(16);
  // 48-bit big-endian unix millis.
  for (let i = 5; i >= 0; i--) {
    b[i] = now & 0xff;
    now = Math.floor(now / 256);
  }
  return format(stamp(b, 7));
}

/**
 * A batch of v7 UUIDs that sorts in the order it was made.
 *
 * Every v7 in one call shares a millisecond, and plain v7 fills the rest with
 * fresh random bits, so such a batch came out shuffled. This is the fixed
 * length counter of RFC 9562 section 6.2 (method 1): the 12 bits after the
 * version (rand_a) hold a counter that starts at a random value with its top
 * bit clear and goes up by one per UUID. If it would overflow, the timestamp
 * moves on one millisecond and the counter restarts, which keeps the order.
 */
export function v7Batch(count: number, now = Date.now()): string[] {
  const out: string[] = [];
  const seedBytes = bytes(2);
  let ms = Math.floor(now);
  let counter = ((seedBytes[0]! << 8) | seedBytes[1]!) & 0x07ff;
  for (let i = 0; i < count; i++) {
    if (counter > 0x0fff) {
      ms += 1;
      counter = 0;
    }
    const b = bytes(16);
    let t = ms;
    for (let k = 5; k >= 0; k--) {
      b[k] = t & 0xff;
      t = Math.floor(t / 256);
    }
    b[6] = counter >> 8;
    b[7] = counter & 0xff;
    out.push(format(stamp(b, 7)));
    counter += 1;
  }
  return out;
}

/** 100 ns ticks between the Gregorian reform (1582-10-15) and the Unix epoch. */
const GREGORIAN_OFFSET = 0x01b21dd213814000n;

/** The 60-bit Gregorian timestamp v1 and v6 carry, for a Unix millisecond time. */
function gregorianTicks(nowMs: number, subTicks: number): bigint {
  return BigInt(Math.floor(nowMs)) * 10000n + BigInt(subTicks) + GREGORIAN_OFFSET;
}

/**
 * Clock sequence and node for the time-based versions. The node is random
 * with the multicast bit set, which RFC 9562 prescribes for a node that is not
 * a real MAC address, so no hardware address is ever read or leaked.
 */
function clockAndNode(): Uint8Array {
  const tail = bytes(8);
  tail[2] = tail[2]! | 0x01;
  return tail;
}

/** v1: Gregorian time, low field first. `subTicks` (0 to 9999) orders IDs made in one millisecond. */
export function v1(now = Date.now(), subTicks = 0): string {
  const t = gregorianTicks(now, subTicks);
  const b = new Uint8Array(16);
  const low = Number(t & 0xffffffffn);
  const mid = Number((t >> 32n) & 0xffffn);
  const high = Number((t >> 48n) & 0x0fffn);
  b[0] = (low >>> 24) & 0xff;
  b[1] = (low >>> 16) & 0xff;
  b[2] = (low >>> 8) & 0xff;
  b[3] = low & 0xff;
  b[4] = mid >>> 8;
  b[5] = mid & 0xff;
  b[6] = high >>> 8;
  b[7] = high & 0xff;
  b.set(clockAndNode(), 8);
  return format(stamp(b, 1));
}

/** v6: the same Gregorian time as v1, reordered high bits first so it sorts. */
export function v6(now = Date.now(), subTicks = 0): string {
  const t = gregorianTicks(now, subTicks);
  const b = new Uint8Array(16);
  const high = t >> 12n; // top 48 bits
  for (let i = 5; i >= 0; i--) b[i] = Number((high >> BigInt((5 - i) * 8)) & 0xffn);
  const low = Number(t & 0x0fffn);
  b[6] = low >>> 8;
  b[7] = low & 0xff;
  b.set(clockAndNode(), 8);
  return format(stamp(b, 6));
}

const HEX32 = /^[0-9a-f]{32}$/;

/**
 * Reduces any common spelling of a UUID (braces, urn:uuid: prefix, upper
 * case, no hyphens) to its 32 lowercase hex digits, or null when it is not one.
 */
export function normalize(text: string): string | null {
  let s = text.trim().toLowerCase();
  if (s.startsWith("urn:uuid:")) s = s.slice(9);
  if (s.startsWith("{") && s.endsWith("}")) s = s.slice(1, -1);
  const hyphenated = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
  if (hyphenated) s = s.replaceAll("-", "");
  return HEX32.test(s) ? s : null;
}

function toBytes(hex32: string): Uint8Array {
  const b = new Uint8Array(16);
  for (let i = 0; i < 16; i++) b[i] = Number.parseInt(hex32.slice(i * 2, i * 2 + 2), 16);
  return b;
}

function nameBased(version: 3 | 5, namespace: string, name: string): string {
  const ns = normalize(namespace);
  if (!ns)
    throw new ToolError(
      "bad-namespace",
      "The namespace is not a valid UUID.",
      "Pick DNS, URL, OID or X.500, or paste a full UUID such as 6ba7b810-9dad-11d1-80b4-00c04fd430c8.",
    );
  const nameBytes = new TextEncoder().encode(name);
  const data = new Uint8Array(16 + nameBytes.length);
  data.set(toBytes(ns), 0);
  data.set(nameBytes, 16);
  const digest = version === 3 ? md5(data) : sha1(data);
  return format(stamp(digest.slice(0, 16), version));
}

/** v3: MD5 of namespace + name. The same inputs always give the same UUID. */
export function v3(namespace: string, name: string): string {
  return nameBased(3, namespace, name);
}

/** v5: SHA-1 of namespace + name. Preferred over v3 for new systems. */
export function v5(namespace: string, name: string): string {
  return nameBased(5, namespace, name);
}

export interface FormatOpts {
  uppercase?: boolean;
  hyphens?: boolean;
  braces?: boolean;
  urn?: boolean;
}

/** Applies the presentation toggles to a canonical lowercase UUID. */
export function formatUuid(uuid: string, opts: FormatOpts): string {
  let s = opts.hyphens === false ? uuid.replaceAll("-", "") : uuid;
  if (opts.uppercase) s = s.toUpperCase();
  if (opts.braces) s = `{${s}}`;
  if (opts.urn) s = `urn:uuid:${s}`;
  return s;
}

const VERSION_NOTES: Record<number, string> = {
  1: "Gregorian time and node",
  2: "DCE security",
  3: "Name-based, MD5",
  4: "Random",
  5: "Name-based, SHA-1",
  6: "Reordered Gregorian time",
  7: "Unix time, sortable",
  8: "Custom",
};

/**
 * Decodes what a UUID says about itself: version, variant, and, for the
 * time-based versions, the moment it was made.
 */
export function inspect(text: string): Record<string, string> {
  const h = normalize(text);
  if (!h)
    throw new ToolError(
      "bad-uuid",
      "That is not a UUID.",
      "Paste 32 hex digits, with or without hyphens, braces or a urn:uuid: prefix.",
    );
  const canonical = format(toBytes(h));
  const out: Record<string, string> = { Canonical: canonical };
  if (canonical === NIL) return { ...out, Kind: "Nil UUID (all zero bits)" };
  if (canonical === MAX) return { ...out, Kind: "Max UUID (all one bits)" };

  const b = toBytes(h);
  const v = b[8]! >> 4;
  const variant =
    v < 8
      ? "NCS (reserved, pre-RFC)"
      : v < 12
        ? "RFC 9562 (10xx)"
        : v < 14
          ? "Microsoft GUID (110x)"
          : "Reserved for future use";
  out.Variant = variant;
  if (v < 8 || v >= 12) return out;

  const version = b[6]! >> 4;
  out.Version = VERSION_NOTES[version] ? `${version} (${VERSION_NOTES[version]})` : `${version}`;

  let ms: number | null = null;
  if (version === 7) {
    ms = Number.parseInt(h.slice(0, 12), 16);
  } else if (version === 1 || version === 6) {
    const ticks =
      version === 1
        ? (BigInt(`0x${h.slice(13, 16)}`) << 48n) |
          (BigInt(`0x${h.slice(8, 12)}`) << 32n) |
          BigInt(`0x${h.slice(0, 8)}`)
        : (BigInt(`0x${h.slice(0, 12)}`) << 12n) | BigInt(`0x${h.slice(13, 16)}`);
    ms = Number((ticks - GREGORIAN_OFFSET) / 10000n);
    out["Clock sequence"] = String(((b[8]! & 0x3f) << 8) | b[9]!);
    const node = h.slice(20);
    out.Node = `${node.match(/../g)!.join(":")}${b[10]! & 1 ? " (random, multicast bit set)" : " (may be a MAC address)"}`;
  }
  if (ms !== null) {
    const date = new Date(ms);
    out.Timestamp = Number.isNaN(date.getTime()) ? "out of range" : date.toISOString();
    out["Unix milliseconds"] = String(ms);
  }
  return out;
}

const NAME_BASED = new Set(["v3", "v5"]);

/** Generates the canonical (lowercase, hyphenated) UUIDs the options ask for. */
export function generate(opts: UuidOpts, now = Date.now()): string[] {
  const version = String(opts.version ?? "v4");

  if (NAME_BASED.has(version)) {
    const key = String(opts.namespace ?? "dns");
    const namespace = key === "custom" ? String(opts.customNamespace ?? "") : NAMESPACES[key];
    if (namespace === undefined)
      throw new ToolError(
        "bad-namespace",
        `Unknown namespace "${key}".`,
        "Use dns, url, oid, x500 or custom.",
      );
    const name = String(opts.name ?? "");
    // An empty name is a valid input: it hashes the namespace alone.
    // Deterministic: the same namespace and name always give one UUID.
    return [version === "v3" ? v3(namespace, name) : v5(namespace, name)];
  }

  const count = Math.floor(opts.count);
  if (!Number.isFinite(count) || count < 1 || count > 1000)
    throw new ToolError(
      "bad-count",
      "Count must be between 1 and 1000.",
      "Set Count to a whole number in that range, then generate again.",
    );

  if (version === "nil") return Array.from({ length: count }, () => NIL);
  if (version === "max") return Array.from({ length: count }, () => MAX);
  if (version === "v1") return Array.from({ length: count }, (_, i) => v1(now, i % 10000));
  if (version === "v6") return Array.from({ length: count }, (_, i) => v6(now, i % 10000));
  if (version === "v7") return v7Batch(count, now);
  return Array.from({ length: count }, () => v4());
}

export function run(_input: undefined, opts: UuidOpts): string {
  return generate(opts)
    .map((u) => formatUuid(u, opts))
    .join("\n");
}

export default { run } satisfies ToolLogic<undefined, string, UuidOpts>;

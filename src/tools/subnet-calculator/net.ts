/**
 * The pure layer behind the subnet calculator panel: structured network math
 * for IPv4 and IPv6 on bigints. `index.ts` keeps the text in, record out
 * `run()` that the API and pipelines call; this module adds what the panel
 * needs on top of the same parsers (splitting, VLSM, aggregation, membership,
 * neighbors, and the bit view).
 */
import { ToolError } from "../types";
import {
  formatV4,
  formatV6Compressed,
  maskFromPrefix,
  netmaskToPrefixV4,
  parseIPv4,
  parseIpAny,
  parsePrefixToken,
} from "./index";

export type IpVersion = 4 | 6;

export interface Network {
  version: IpVersion;
  /** The address as typed, which may be a host inside the network. */
  address: bigint;
  /** The address with the host bits cleared. */
  network: bigint;
  prefix: number;
}

export function bitsOf(version: IpVersion): number {
  return version === 4 ? 32 : 128;
}

function allOnes(version: IpVersion): bigint {
  return (1n << BigInt(bitsOf(version))) - 1n;
}

export function blockSize(version: IpVersion, prefix: number): bigint {
  return 1n << BigInt(bitsOf(version) - prefix);
}

export function makeNetwork(version: IpVersion, address: bigint, prefix: number): Network {
  const mask = maskFromPrefix(prefix, bitsOf(version));
  return { version, address, network: address & mask, prefix };
}

export function formatAddress(version: IpVersion, value: bigint): string {
  return version === 4 ? formatV4(value) : formatV6Compressed(value);
}

export function formatCidr(net: Network): string {
  return `${formatAddress(net.version, net.network)}/${net.prefix}`;
}

/** Parses one IPv4 or IPv6 address. Throws a ToolError when it is neither. */
export function parseAddress(text: string): { version: IpVersion; value: bigint } {
  return parseIpAny(stripZone(text.trim()));
}

/** Drops an IPv6 zone id (fe80::1%eth0), which names an interface, not an address. */
function stripZone(text: string): string {
  return text.replace(/%[^/\s,]*/g, "");
}

/** The error for a dotted mask that is not a run of ones, with a hint when it is a wildcard. */
function badMask(mask: string): ToolError {
  let inverse: string | null = null;
  try {
    const flipped = formatV4(parseIPv4(mask) ^ 0xffffffffn);
    if (netmaskToPrefixV4(flipped) !== null) inverse = flipped;
  } catch {
    // not even four octets; the generic message below covers it
  }
  return inverse
    ? new ToolError(
        "bad-prefix",
        `"${mask}" is a wildcard mask, not a subnet mask.`,
        `A wildcard mask is the subnet mask inverted. Use ${inverse} instead.`,
      )
    : new ToolError(
        "bad-prefix",
        `"${mask}" is not a valid contiguous IPv4 subnet mask.`,
        "Use a mask like 255.255.255.0.",
      );
}

/**
 * Parses the forms the panel accepts for a network: a CIDR, an address with a
 * dotted netmask (IPv4), or a bare address (taken as a single host).
 */
export function parseNetwork(text: string): Network {
  // "10.0.0.1 / 24" is a CIDR someone typed with air around the slash.
  const raw = stripZone(text.trim()).replace(/\s*\/\s*/g, "/");
  if (!raw)
    throw new ToolError(
      "empty-input",
      "Enter an IP address or a CIDR.",
      "Try 192.168.1.0/24, 192.168.1.37 255.255.255.0, or 2001:db8::/48.",
    );
  const tokens = raw.split(/[,\s]+/).filter(Boolean);
  if (tokens.length === 2 && !tokens[0].includes("/")) {
    const ip = parseIPv4(tokens[0]);
    const maskToken = tokens[1].replace(/^\//, "");
    const prefix = maskToken.includes(".")
      ? netmaskToPrefixV4(maskToken)
      : parsePrefixToken(maskToken, 32);
    if (prefix === null) throw badMask(maskToken);
    return makeNetwork(4, ip, prefix);
  }
  if (tokens.length !== 1)
    throw new ToolError(
      "bad-ip",
      `Could not read "${raw}" as one network.`,
      "Use a form like 192.168.1.0/24 or 192.168.1.37 255.255.255.0.",
    );
  const token = tokens[0];
  const slash = token.indexOf("/");
  if (slash === -1) {
    const { version, value } = parseIpAny(token);
    return makeNetwork(version, value, bitsOf(version));
  }
  const { version, value } = parseIpAny(token.slice(0, slash));
  const maskPart = token.slice(slash + 1);
  if (version === 4 && maskPart.includes(".")) {
    const prefix = netmaskToPrefixV4(maskPart);
    if (prefix === null) throw badMask(maskPart);
    return makeNetwork(4, value, prefix);
  }
  return makeNetwork(version, value, parsePrefixToken(maskPart, bitsOf(version)));
}

/* ---------------------------------------------------------------- */
/* sizing                                                            */
/* ---------------------------------------------------------------- */

/** Usable host addresses in a block (IPv4 keeps network and broadcast back, except /31 and /32). */
export function usableHosts(version: IpVersion, prefix: number): bigint {
  const total = blockSize(version, prefix);
  if (version === 6) return total;
  if (prefix >= 31) return total;
  return total - 2n;
}

/**
 * The longest prefix (smallest block) that still holds `hosts` usable
 * addresses. Returns -1 when even the whole address space is too small.
 */
export function prefixForHosts(version: IpVersion, hosts: bigint): number {
  const bits = bitsOf(version);
  const need = hosts < 1n ? 1n : hosts;
  for (let prefix = bits; prefix >= 0; prefix--) {
    // A /31 and /32 are special cases nobody means when asking for a subnet
    // "for 2 hosts", so sizing by host count never lands on them for IPv4.
    if (version === 4 && prefix > 30) continue;
    if (usableHosts(version, prefix) >= need) return prefix;
  }
  return -1;
}

/** Writes a count with thousands separators, or as a power of two once it is huge. */
export function formatCount(value: bigint): string {
  if (value < 1_000_000_000_000_000n) return value.toLocaleString("en-US");
  const bits = value.toString(2).length - 1;
  return value === 1n << BigInt(bits) ? `2^${bits}` : `about 2^${bits}`;
}

/* ---------------------------------------------------------------- */
/* rows                                                              */
/* ---------------------------------------------------------------- */

export interface SubnetRow {
  cidr: string;
  prefix: number;
  network: string;
  /** First usable host. */
  first: string;
  /** Last usable host. */
  last: string;
  /** Broadcast for IPv4 blocks that have one, otherwise "". */
  broadcast: string;
  usable: string;
  /** The network address as a bigint, for callers that keep computing. */
  start: bigint;
}

export function subnetRow(version: IpVersion, network: bigint, prefix: number): SubnetRow {
  const size = blockSize(version, prefix);
  const end = network + size - 1n;
  const reserves = version === 4 && prefix < 31;
  return {
    cidr: `${formatAddress(version, network)}/${prefix}`,
    prefix,
    network: formatAddress(version, network),
    first: formatAddress(version, reserves ? network + 1n : network),
    last: formatAddress(version, reserves ? end - 1n : end),
    broadcast: reserves ? formatAddress(version, end) : "",
    usable: formatCount(usableHosts(version, prefix)),
    start: network,
  };
}

/* ---------------------------------------------------------------- */
/* equal split                                                       */
/* ---------------------------------------------------------------- */

export interface SplitResult {
  newPrefix: number;
  /** How many subnets the split really produces (a power of two). */
  total: bigint;
  rows: SubnetRow[];
  truncated: boolean;
}

/** Splits a network into every subnet of `newPrefix`, listing at most `limit`. */
export function splitToPrefix(net: Network, newPrefix: number, limit = 1024): SplitResult {
  const bits = bitsOf(net.version);
  if (newPrefix < net.prefix || newPrefix > bits)
    throw new ToolError(
      "bad-split",
      `A /${net.prefix} network cannot be split into /${newPrefix} subnets.`,
      `Pick a prefix between /${net.prefix} and /${bits}.`,
    );
  const total = 1n << BigInt(newPrefix - net.prefix);
  const size = blockSize(net.version, newPrefix);
  const shown = total > BigInt(limit) ? limit : Number(total);
  const rows: SubnetRow[] = [];
  for (let i = 0; i < shown; i++) {
    rows.push(subnetRow(net.version, net.network + BigInt(i) * size, newPrefix));
  }
  return { newPrefix, total, rows, truncated: total > BigInt(limit) };
}

/** Splits a network into at least `count` equal subnets (rounded up to a power of two). */
export function splitEqual(net: Network, count: number, limit = 1024): SplitResult {
  if (!Number.isFinite(count) || count < 1)
    throw new ToolError(
      "bad-split",
      "The number of subnets must be 1 or more.",
      "Enter a whole number such as 4.",
    );
  let extra = 0;
  while (2 ** extra < count) extra++;
  const newPrefix = net.prefix + extra;
  if (newPrefix > bitsOf(net.version))
    throw new ToolError(
      "bad-split",
      `Splitting a /${net.prefix} network into ${count} subnets needs a /${newPrefix} prefix, which is past /${bitsOf(net.version)}.`,
      "Request fewer subnets, or start from a larger network (a lower prefix number).",
    );
  return splitToPrefix(net, newPrefix, limit);
}

/* ---------------------------------------------------------------- */
/* VLSM                                                              */
/* ---------------------------------------------------------------- */

export interface VlsmRequest {
  name: string;
  hosts: number;
}

export interface VlsmRow extends SubnetRow {
  name: string;
  hosts: number;
}

export interface VlsmResult {
  rows: VlsmRow[];
  /** What is left of the parent network, as the fewest CIDR blocks. */
  free: string[];
}

/**
 * Reads the host list the panel takes: one subnet per line, as a bare count
 * ("50") or a name and a count ("Sales 50", "Sales: 50", "Sales, 50").
 */
export function parseHostList(text: string): VlsmRequest[] {
  const out: VlsmRequest[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const m = /^(?:(.*?)[\s,:=]+)?(\d[\d,_]*)$/.exec(trimmed);
    if (!m)
      throw new ToolError(
        "bad-hosts",
        `Could not read "${trimmed}" as a subnet size.`,
        'Write one subnet per line as a host count, optionally after a name: "Sales 50".',
      );
    const hosts = Number(m[2].replace(/[,_]/g, ""));
    out.push({ name: (m[1] ?? "").trim() || `Subnet ${out.length + 1}`, hosts });
  }
  return out;
}

/**
 * Variable length subnetting: gives each request the smallest block that fits
 * its host count, largest first, packed from the start of the network.
 */
export function vlsm(net: Network, requests: VlsmRequest[]): VlsmResult {
  const bits = bitsOf(net.version);
  const sized = requests.map((request, order) => {
    const prefix = prefixForHosts(net.version, BigInt(Math.max(0, Math.floor(request.hosts))));
    if (prefix < net.prefix)
      throw new ToolError(
        "vlsm-too-big",
        `"${request.name}" needs ${request.hosts.toLocaleString("en-US")} hosts, which does not fit in ${formatCidr(net)}.`,
        "Lower that host count or start from a larger network (a lower prefix number).",
      );
    return { request, order, prefix };
  });
  // Largest block first, which is what keeps every block aligned with no gaps.
  sized.sort((a, b) => a.prefix - b.prefix || a.order - b.order);

  const end = net.network + blockSize(net.version, net.prefix);
  let cursor = net.network;
  const rows: VlsmRow[] = [];
  for (const { request, prefix } of sized) {
    const size = blockSize(net.version, prefix);
    if (cursor + size > end)
      throw new ToolError(
        "vlsm-full",
        `${formatCidr(net)} runs out of space at "${request.name}".`,
        "Lower the host counts, drop a subnet, or start from a larger network.",
      );
    rows.push({
      ...subnetRow(net.version, cursor, prefix),
      name: request.name,
      hosts: request.hosts,
    });
    cursor += size;
  }
  const free = cursor < end ? rangeToCidrs(net.version, cursor, end - 1n) : [];
  void bits;
  return { rows, free };
}

/* ---------------------------------------------------------------- */
/* ranges and aggregation                                            */
/* ---------------------------------------------------------------- */

/** The fewest CIDR blocks that cover exactly the inclusive range start..end. */
export function rangeToCidrs(version: IpVersion, start: bigint, end: bigint): string[] {
  const bits = bitsOf(version);
  const out: string[] = [];
  let cursor = start;
  while (cursor <= end) {
    // The largest block that starts here is limited by alignment and by what is left.
    let hostBits = 0;
    while (
      hostBits < bits &&
      (cursor & ((1n << BigInt(hostBits + 1)) - 1n)) === 0n &&
      cursor + (1n << BigInt(hostBits + 1)) - 1n <= end
    ) {
      hostBits++;
    }
    out.push(`${formatAddress(version, cursor)}/${bits - hostBits}`);
    cursor += 1n << BigInt(hostBits);
  }
  return out;
}

export interface AggregateResult {
  cidrs: string[];
  /** How many input networks were read. */
  inputs: number;
}

/**
 * Merges a list of networks into the fewest CIDR blocks covering the same
 * addresses: overlapping and touching ranges are joined, then each merged
 * range is cut back into aligned blocks. IPv4 and IPv6 are merged separately.
 */
export function aggregate(text: string): AggregateResult {
  const ranges: Record<IpVersion, [bigint, bigint][]> = { 4: [], 6: [] };
  let inputs = 0;
  for (const token of text.split(/[\s,;]+/)) {
    if (!token) continue;
    const net = parseNetwork(token);
    ranges[net.version].push([net.network, net.network + blockSize(net.version, net.prefix) - 1n]);
    inputs++;
  }
  const cidrs: string[] = [];
  for (const version of [4, 6] as const) {
    const sorted = ranges[version].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    let current: [bigint, bigint] | null = null;
    for (const range of sorted) {
      if (current && range[0] <= current[1] + 1n) {
        if (range[1] > current[1]) current[1] = range[1];
      } else {
        if (current) cidrs.push(...rangeToCidrs(version, current[0], current[1]));
        current = [range[0], range[1]];
      }
    }
    if (current) cidrs.push(...rangeToCidrs(version, current[0], current[1]));
  }
  return { cidrs, inputs };
}

/* ---------------------------------------------------------------- */
/* membership and neighbors                                          */
/* ---------------------------------------------------------------- */

export interface Membership {
  inside: boolean;
  /** One sentence saying where the address sits. */
  detail: string;
}

/** Whether an address belongs to a network, with its position inside the block. */
export function checkMembership(net: Network, text: string): Membership {
  // Someone checking "10.20.5.77/24" means the address; the prefix is noise here.
  const { version, value } = parseAddress(text.trim().replace(/\s*\/\s*\d+$/, ""));
  if (version !== net.version)
    return {
      inside: false,
      detail: `${text.trim()} is IPv${version} and ${formatCidr(net)} is IPv${net.version}, so it cannot belong.`,
    };
  const size = blockSize(version, net.prefix);
  const end = net.network + size - 1n;
  const shown = formatAddress(version, value);
  if (value < net.network || value > end)
    return {
      inside: false,
      detail: `${shown} is outside ${formatCidr(net)}, which runs from ${formatAddress(version, net.network)} to ${formatAddress(version, end)}.`,
    };
  let role = `address ${formatCount(value - net.network + 1n)} of ${formatCount(size)}`;
  if (version === 4 && net.prefix < 31) {
    if (value === net.network) role = "the network address, not assignable to a host";
    else if (value === end) role = "the broadcast address, not assignable to a host";
  }
  return { inside: true, detail: `${shown} is inside ${formatCidr(net)}: ${role}.` };
}

/** The same sized blocks immediately before and after a network, where they exist. */
export function adjacent(net: Network): { previous: SubnetRow | null; next: SubnetRow | null } {
  const size = blockSize(net.version, net.prefix);
  const previous =
    net.network >= size ? subnetRow(net.version, net.network - size, net.prefix) : null;
  const next =
    net.network + size <= allOnes(net.version)
      ? subnetRow(net.version, net.network + size, net.prefix)
      : null;
  return { previous, next };
}

/** The network one bit shorter that contains this one, or null at /0. */
export function parentNetwork(net: Network): Network | null {
  if (net.prefix === 0) return null;
  return makeNetwork(net.version, net.network, net.prefix - 1);
}

/* ---------------------------------------------------------------- */
/* bit view                                                          */
/* ---------------------------------------------------------------- */

export interface BitGroup {
  /** The octet in decimal (IPv4) or the hextet in hex (IPv6). */
  label: string;
  /** Every bit of the group, each tagged with whether it is a network bit. */
  bits: { bit: "0" | "1"; network: boolean }[];
}

/** The address as labeled groups of bits (4 octets or 8 hextets) for the boundary view. */
export function addressBits(version: IpVersion, value: bigint, prefix: number): BitGroup[] {
  const total = bitsOf(version);
  const width = version === 4 ? 8 : 16;
  const text = value.toString(2).padStart(total, "0");
  const groups: BitGroup[] = [];
  for (let start = 0; start < total; start += width) {
    const chunk = text.slice(start, start + width);
    const n = parseInt(chunk, 2);
    groups.push({
      label: version === 4 ? String(n) : n.toString(16),
      bits: Array.from(chunk, (bit, i) => ({ bit: bit as "0" | "1", network: start + i < prefix })),
    });
  }
  return groups;
}

/* ---------------------------------------------------------------- */
/* export                                                            */
/* ---------------------------------------------------------------- */

function csvCell(value: string | number): string {
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** A subnet table as CSV. VLSM rows gain the name and requested host columns. */
export function rowsToCsv(rows: (SubnetRow | VlsmRow)[]): string {
  const named = rows.some((row) => "name" in row);
  const head = [
    ...(named ? ["name", "hosts_needed"] : []),
    "cidr",
    "network",
    "first_host",
    "last_host",
    "broadcast",
    "usable_hosts",
  ];
  const lines = [head.join(",")];
  for (const row of rows) {
    lines.push(
      [
        ...(named ? ["name" in row ? row.name : "", "hosts" in row ? row.hosts : ""] : []),
        row.cidr,
        row.network,
        row.first,
        row.last,
        row.broadcast,
        row.usable.replace(/,/g, ""),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\n");
}

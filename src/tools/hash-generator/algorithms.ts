/**
 * The catalog of hash algorithms the panel can compute. Pure data: the panel
 * renders the picker from it, `digest.ts` uses the digest sizes to guess an
 * algorithm from a pasted hash, and `engine.ts` maps each id to a streaming
 * hasher.
 */

export type AlgorithmFamily = "Common" | "SHA-2" | "SHA-3" | "BLAKE" | "Legacy" | "Fast checksum";

export interface HashAlgorithm {
  /** Stable id: fragment state, engine lookup, result keys. */
  id: string;
  /** Display name, e.g. "SHA-256". */
  label: string;
  /** Digest size in bytes. */
  bytes: number;
  family: AlgorithmFamily;
  /** Selected on a fresh page. */
  defaultOn: boolean;
  /** True when the algorithm must not be relied on for security. */
  insecure: boolean;
  /** Command line tool that prints the same checksum list, when one is common. */
  cli?: string;
  /** Conventional name of a checksum list file for this algorithm. */
  sumsName?: string;
}

/** Catalog order is also popularity order: a length guess lists earlier ids first. */
export const ALGORITHMS: HashAlgorithm[] = [
  {
    id: "md5",
    label: "MD5",
    bytes: 16,
    family: "Common",
    defaultOn: true,
    insecure: true,
    cli: "md5sum",
    sumsName: "MD5SUMS",
  },
  {
    id: "sha1",
    label: "SHA-1",
    bytes: 20,
    family: "Common",
    defaultOn: true,
    insecure: true,
    cli: "sha1sum",
    sumsName: "SHA1SUMS",
  },
  {
    id: "sha256",
    label: "SHA-256",
    bytes: 32,
    family: "Common",
    defaultOn: true,
    insecure: false,
    cli: "sha256sum",
    sumsName: "SHA256SUMS",
  },
  {
    id: "sha512",
    label: "SHA-512",
    bytes: 64,
    family: "Common",
    defaultOn: true,
    insecure: false,
    cli: "sha512sum",
    sumsName: "SHA512SUMS",
  },
  {
    id: "sha224",
    label: "SHA-224",
    bytes: 28,
    family: "SHA-2",
    defaultOn: false,
    insecure: false,
    cli: "sha224sum",
    sumsName: "SHA224SUMS",
  },
  {
    id: "sha384",
    label: "SHA-384",
    bytes: 48,
    family: "SHA-2",
    defaultOn: false,
    insecure: false,
    cli: "sha384sum",
    sumsName: "SHA384SUMS",
  },
  {
    id: "sha3-256",
    label: "SHA3-256",
    bytes: 32,
    family: "SHA-3",
    defaultOn: false,
    insecure: false,
  },
  {
    id: "sha3-384",
    label: "SHA3-384",
    bytes: 48,
    family: "SHA-3",
    defaultOn: false,
    insecure: false,
  },
  {
    id: "sha3-512",
    label: "SHA3-512",
    bytes: 64,
    family: "SHA-3",
    defaultOn: false,
    insecure: false,
  },
  {
    id: "blake3",
    label: "BLAKE3",
    bytes: 32,
    family: "BLAKE",
    defaultOn: false,
    insecure: false,
    cli: "b3sum",
    sumsName: "B3SUMS",
  },
  {
    id: "blake2b",
    label: "BLAKE2b-512",
    bytes: 64,
    family: "BLAKE",
    defaultOn: false,
    insecure: false,
    cli: "b2sum",
    sumsName: "B2SUMS",
  },
  {
    id: "blake2s",
    label: "BLAKE2s-256",
    bytes: 32,
    family: "BLAKE",
    defaultOn: false,
    insecure: false,
  },
  {
    id: "ripemd160",
    label: "RIPEMD-160",
    bytes: 20,
    family: "Legacy",
    defaultOn: false,
    insecure: false,
  },
  {
    id: "crc32",
    label: "CRC32",
    bytes: 4,
    family: "Fast checksum",
    defaultOn: false,
    insecure: true,
  },
  {
    id: "xxh64",
    label: "xxHash64",
    bytes: 8,
    family: "Fast checksum",
    defaultOn: false,
    insecure: true,
    cli: "xxh64sum",
  },
  {
    id: "xxh3",
    label: "XXH3 (64 bit)",
    bytes: 8,
    family: "Fast checksum",
    defaultOn: false,
    insecure: true,
  },
  {
    id: "xxh128",
    label: "XXH128",
    bytes: 16,
    family: "Fast checksum",
    defaultOn: false,
    insecure: true,
    cli: "xxh128sum",
  },
];

const BY_ID = new Map(ALGORITHMS.map((algorithm) => [algorithm.id, algorithm]));

export const DEFAULT_ALGORITHM_IDS: string[] = ALGORITHMS.filter((a) => a.defaultOn).map(
  (a) => a.id,
);

export function getAlgorithm(id: string): HashAlgorithm | undefined {
  return BY_ID.get(id);
}

/** The display name for an id, or the id itself when it is unknown. */
export function algorithmLabel(id: string): string {
  return BY_ID.get(id)?.label ?? id;
}

/** Every algorithm whose digest is exactly `byteLength` bytes, most common first. */
export function identifyByLength(byteLength: number): HashAlgorithm[] {
  return ALGORITHMS.filter((algorithm) => algorithm.bytes === byteLength);
}

/**
 * Keeps only known ids, drops duplicates, and returns them in catalog order so
 * the result table never reshuffles when a box is ticked. An empty or fully
 * unknown list falls back to the defaults: a hash tool with nothing selected
 * has nothing to show.
 */
export function normalizeSelection(ids: readonly string[]): string[] {
  const wanted = new Set(ids);
  const kept = ALGORITHMS.filter((algorithm) => wanted.has(algorithm.id)).map((a) => a.id);
  return kept.length > 0 ? kept : [...DEFAULT_ALGORITHM_IDS];
}

/** Compact fragment form of a selection; empty when it is just the defaults. */
export function encodeSelection(ids: readonly string[]): string {
  const normalized = normalizeSelection(ids);
  const isDefault =
    normalized.length === DEFAULT_ALGORITHM_IDS.length &&
    normalized.every((id, index) => id === DEFAULT_ALGORITHM_IDS[index]);
  return isDefault ? "" : normalized.join(",");
}

export function decodeSelection(raw: string | undefined): string[] {
  if (!raw) return [...DEFAULT_ALGORITHM_IDS];
  return normalizeSelection(raw.split(",").map((part) => part.trim().toLowerCase()));
}

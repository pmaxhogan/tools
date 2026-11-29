/**
 * The streaming side of the hash tool: incremental hashers from `hash-wasm`
 * and a driver that feeds them a byte source one chunk at a time, so a file of
 * many gigabytes is hashed without ever being held in memory.
 *
 * Still pure in the rule 27 sense: no DOM and no File API here. The panel
 * hands in a `ChunkSource` (a thin wrapper over `File.slice`), and the tests
 * hand in one over a plain byte array.
 */
import {
  createBLAKE2b,
  createBLAKE2s,
  createBLAKE3,
  createCRC32,
  createMD5,
  createRIPEMD160,
  createSHA1,
  createSHA224,
  createSHA256,
  createSHA3,
  createSHA384,
  createSHA512,
  createXXHash128,
  createXXHash3,
  createXXHash64,
} from "hash-wasm";
import { ToolError } from "../types";

/** The slice of hash-wasm's IHasher the driver needs; easy to fake in a test. */
export interface StreamHasher {
  init(): unknown;
  update(data: Uint8Array): unknown;
  digest(kind: "binary"): Uint8Array;
}

/** Random access bytes of a known total size. */
export interface ChunkSource {
  size: number;
  /** Bytes [offset, offset + length), shorter only at the end of the source. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

const FACTORIES: Record<string, () => Promise<StreamHasher>> = {
  md5: () => createMD5(),
  sha1: () => createSHA1(),
  sha224: () => createSHA224(),
  sha256: () => createSHA256(),
  sha384: () => createSHA384(),
  sha512: () => createSHA512(),
  "sha3-256": () => createSHA3(256),
  "sha3-384": () => createSHA3(384),
  "sha3-512": () => createSHA3(512),
  blake3: () => createBLAKE3(),
  blake2b: () => createBLAKE2b(512),
  blake2s: () => createBLAKE2s(256),
  ripemd160: () => createRIPEMD160(),
  crc32: () => createCRC32(),
  xxh64: () => createXXHash64(),
  xxh3: () => createXXHash3(),
  xxh128: () => createXXHash128(),
};

/** Ids the engine can hash. Kept in step with the catalog by a test. */
export const ENGINE_ALGORITHM_IDS: string[] = Object.keys(FACTORIES);

/** A fresh, independent hasher. Never share one between two running jobs. */
export async function createHasher(id: string): Promise<StreamHasher> {
  const factory = FACTORIES[id];
  if (!factory) {
    throw new ToolError(
      "unknown-algorithm",
      `There is no hash algorithm called "${id}".`,
      "Pick one of the algorithms listed in the picker.",
    );
  }
  return factory();
}

export async function createHashers(ids: readonly string[]): Promise<Record<string, StreamHasher>> {
  const entries = await Promise.all(ids.map(async (id) => [id, await createHasher(id)] as const));
  return Object.fromEntries(entries);
}

/** Thrown by `hashSource` when its signal aborts. Not a failure to report. */
export class HashCanceled extends Error {
  constructor() {
    super("Hashing was canceled.");
    this.name = "HashCanceled";
  }
}

/** 4 MiB: large enough to be fast, small enough for steady progress and quick cancel. */
export const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024;

export interface HashSourceOptions {
  chunkSize?: number;
  /** Called after every chunk with the bytes hashed so far and the total. */
  onProgress?: (done: number, total: number) => void;
  /** Aborting stops the run at the next chunk boundary. */
  signal?: { aborted: boolean };
}

/** Result of one hasher, copied off the wasm heap so it survives the next run. */
function finish(hasher: StreamHasher): Uint8Array {
  return Uint8Array.from(hasher.digest("binary"));
}

/**
 * Feeds one source through every hasher in a single pass and returns the raw
 * digest bytes keyed like `hashers`. One read per chunk no matter how many
 * algorithms are selected.
 */
export async function hashSource(
  source: ChunkSource,
  hashers: Record<string, StreamHasher>,
  options: HashSourceOptions = {},
): Promise<Record<string, Uint8Array>> {
  const chunkSize = Math.max(1, options.chunkSize ?? DEFAULT_CHUNK_SIZE);
  const list = Object.values(hashers);
  for (const hasher of list) hasher.init();

  let offset = 0;
  while (offset < source.size) {
    if (options.signal?.aborted) throw new HashCanceled();
    const chunk = await source.read(offset, Math.min(chunkSize, source.size - offset));
    if (chunk.length === 0) {
      throw new ToolError(
        "short-read",
        "The file ended before all of it could be read.",
        "It may have been moved or changed while hashing. Pick it again.",
      );
    }
    for (const hasher of list) hasher.update(chunk);
    offset += chunk.length;
    options.onProgress?.(offset, source.size);
  }
  if (options.signal?.aborted) throw new HashCanceled();

  return Object.fromEntries(Object.entries(hashers).map(([id, hasher]) => [id, finish(hasher)]));
}

/** Hashes bytes already in memory (the text box) in one synchronous pass. */
export function hashBytes(
  data: Uint8Array,
  hashers: Record<string, StreamHasher>,
): Record<string, Uint8Array> {
  return Object.fromEntries(
    Object.entries(hashers).map(([id, hasher]) => {
      hasher.init();
      hasher.update(data);
      return [id, finish(hasher)];
    }),
  );
}

/** A `ChunkSource` over bytes in memory, for tests and small inputs. */
export function bytesSource(data: Uint8Array): ChunkSource {
  return {
    size: data.length,
    read: async (offset, length) => data.subarray(offset, offset + length),
  };
}

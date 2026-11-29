import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ALGORITHMS,
  DEFAULT_ALGORITHM_IDS,
  algorithmLabel,
  decodeSelection,
  encodeSelection,
  identifyByLength,
  normalizeSelection,
} from "./algorithms";
import {
  base64ToBytes,
  bytesEqual,
  bytesToBase64,
  bytesToHex,
  checksumFileName,
  compareExpected,
  formatChecksumList,
  formatDigest,
  hexToBytes,
  parseExpected,
  verifyCommand,
  type ComputedDigest,
} from "./digest";
import {
  ENGINE_ALGORITHM_IDS,
  HashCanceled,
  bytesSource,
  createHasher,
  createHashers,
  hashBytes,
  hashSource,
} from "./engine";

const encoder = new TextEncoder();
const ABC = encoder.encode("abc");

const SHA256_ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const MD5_ABC = "900150983cd24fb0d6963f7d28e17f72";

function hex(text: string): Uint8Array {
  const bytes = hexToBytes(text);
  if (!bytes) throw new Error(`bad hex in test: ${text}`);
  return bytes;
}

describe("algorithm catalog", () => {
  it("has unique ids and an engine for every entry", () => {
    const ids = ALGORITHMS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual([...ENGINE_ALGORITHM_IDS].sort());
  });

  it("turns on the four everyday algorithms by default", () => {
    expect(DEFAULT_ALGORITHM_IDS).toEqual(["md5", "sha1", "sha256", "sha512"]);
  });

  it("guesses algorithms from a digest length, most common first", () => {
    expect(identifyByLength(32).map((a) => a.id)).toEqual([
      "sha256",
      "sha3-256",
      "blake3",
      "blake2s",
    ]);
    expect(identifyByLength(16).map((a) => a.id)).toEqual(["md5", "xxh128"]);
    expect(identifyByLength(20).map((a) => a.id)).toEqual(["sha1", "ripemd160"]);
    expect(identifyByLength(7)).toEqual([]);
  });

  it("normalizes a selection into catalog order without unknowns or duplicates", () => {
    expect(normalizeSelection(["sha512", "nope", "md5", "md5"])).toEqual(["md5", "sha512"]);
    expect(normalizeSelection([])).toEqual(DEFAULT_ALGORITHM_IDS);
    expect(normalizeSelection(["bogus"])).toEqual(DEFAULT_ALGORITHM_IDS);
  });

  it("round trips a selection through the fragment form", () => {
    expect(encodeSelection(DEFAULT_ALGORITHM_IDS)).toBe("");
    expect(decodeSelection("")).toEqual(DEFAULT_ALGORITHM_IDS);
    expect(decodeSelection(undefined)).toEqual(DEFAULT_ALGORITHM_IDS);
    const custom = ["sha256", "blake3", "crc32"];
    expect(decodeSelection(encodeSelection(custom))).toEqual(custom);
    expect(decodeSelection(" SHA256 , junk")).toEqual(["sha256"]);
  });

  it("labels ids", () => {
    expect(algorithmLabel("sha256")).toBe("SHA-256");
    expect(algorithmLabel("mystery")).toBe("mystery");
  });
});

describe("digest formatting", () => {
  it("round trips hex", () => {
    expect(bytesToHex(new Uint8Array([0, 1, 0xab, 0xff]))).toBe("0001abff");
    expect(hexToBytes("0001ABff")).toEqual(new Uint8Array([0, 1, 0xab, 0xff]));
    expect(hexToBytes("abc")).toBeNull();
    expect(hexToBytes("zz")).toBeNull();
  });

  it("round trips base64 at every padding length", () => {
    for (const text of ["", "f", "fo", "foo", "foob", "fooba", "foobar"]) {
      const bytes = encoder.encode(text);
      const b64 = bytesToBase64(bytes);
      expect(b64).toBe(Buffer.from(bytes).toString("base64"));
      if (text) expect(base64ToBytes(b64)).toEqual(bytes);
    }
  });

  it("reads URL safe and unpadded base64, and rejects junk", () => {
    expect(base64ToBytes("-_-_")).toEqual(new Uint8Array([0xfb, 0xff, 0xbf]));
    expect(base64ToBytes("Zm9vYg")).toEqual(encoder.encode("foob"));
    expect(base64ToBytes("not base64!")).toBeNull();
    expect(base64ToBytes("")).toBeNull();
    expect(base64ToBytes("abcde")).toBeNull();
  });

  it("formats a digest in each encoding", () => {
    const bytes = hex(MD5_ABC);
    expect(formatDigest(bytes, "hex")).toBe(MD5_ABC);
    expect(formatDigest(bytes, "HEX")).toBe(MD5_ABC.toUpperCase());
    expect(formatDigest(bytes, "base64")).toBe("kAFQmDzST7DWlj99KOF/cg==");
  });

  it("compares bytes", () => {
    expect(bytesEqual(hex("0102"), hex("0102"))).toBe(true);
    expect(bytesEqual(hex("0102"), hex("0103"))).toBe(false);
    expect(bytesEqual(hex("0102"), hex("010203"))).toBe(false);
  });
});

describe("parseExpected", () => {
  const sha = hex(SHA256_ABC);

  it("returns null for nothing or for junk", () => {
    expect(parseExpected("")).toBeNull();
    expect(parseExpected("   ")).toBeNull();
    expect(parseExpected("hello world")).toBeNull();
    expect(parseExpected("abc")).toBeNull();
  });

  it("reads plain hex in any case, with 0x, colons or spaces", () => {
    expect(parseExpected(SHA256_ABC)).toEqual({ bytes: sha, form: "hex" });
    expect(parseExpected(`  ${SHA256_ABC.toUpperCase()}\n`)?.bytes).toEqual(sha);
    expect(parseExpected(`0x${SHA256_ABC}`)?.bytes).toEqual(sha);
    expect(parseExpected("90:01:50:98:3C:D2:4F:B0:D6:96:3F:7D:28:E1:7F:72")?.bytes).toEqual(
      hex(MD5_ABC),
    );
    expect(parseExpected("9001 5098 3cd2 4fb0 d696 3f7d 28e1 7f72")?.bytes).toEqual(hex(MD5_ABC));
  });

  it("reads a sha256sum line and a BSD style line", () => {
    expect(parseExpected(`${SHA256_ABC}  ubuntu-24.04.iso`)?.bytes).toEqual(sha);
    expect(parseExpected(`${SHA256_ABC} *ubuntu-24.04.iso`)?.bytes).toEqual(sha);
    expect(parseExpected(`SHA256 (ubuntu-24.04.iso) = ${SHA256_ABC}`)?.bytes).toEqual(sha);
  });

  it("reads algorithm prefixed and SRI values", () => {
    expect(parseExpected(`sha256:${SHA256_ABC}`)?.bytes).toEqual(sha);
    const sri = `sha256-${bytesToBase64(sha)}`;
    expect(parseExpected(sri)).toEqual({ bytes: sha, form: "base64" });
    expect(parseExpected(bytesToBase64(sha))).toEqual({ bytes: sha, form: "base64" });
  });
});

describe("compareExpected", () => {
  const computed: ComputedDigest[] = [
    { algorithm: "md5", bytes: hex(MD5_ABC), source: "a.txt" },
    { algorithm: "sha256", bytes: hex(SHA256_ABC), source: "a.txt" },
    { algorithm: "sha256", bytes: hex(SHA256_ABC.replace(/^ba/, "00")), source: "b.txt" },
  ];

  it("reports empty and invalid input separately", () => {
    expect(compareExpected("  ", computed)).toEqual({ status: "empty" });
    expect(compareExpected("not a hash", computed)).toEqual({ status: "invalid" });
  });

  it("names the algorithm and source that matched", () => {
    const result = compareExpected(SHA256_ABC.toUpperCase(), computed);
    expect(result.status).toBe("match");
    if (result.status !== "match") return;
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]).toMatchObject({ algorithm: "sha256", source: "a.txt" });
  });

  it("on a miss, separates compared algorithms from ones that were not run", () => {
    const other = "f".repeat(64);
    const result = compareExpected(other, computed);
    expect(result.status).toBe("mismatch");
    if (result.status !== "mismatch") return;
    expect(result.likely.map((a) => a.id)).toEqual(["sha256", "sha3-256", "blake3", "blake2s"]);
    expect(result.compared.map((a) => a.id)).toEqual(["sha256"]);
    expect(result.notComputed.map((a) => a.id)).toEqual(["sha3-256", "blake3", "blake2s"]);
  });

  it("handles a length no algorithm produces", () => {
    const result = compareExpected("aabbccddeeff", computed);
    expect(result).toEqual({ status: "mismatch", likely: [], compared: [], notComputed: [] });
  });
});

describe("checksum lists", () => {
  it("writes sha256sum style lines", () => {
    const text = formatChecksumList([
      { name: "a.txt", bytes: hex(MD5_ABC) },
      { name: "dir/b c.bin", bytes: hex("00ff") },
    ]);
    expect(text).toBe(`${MD5_ABC}  a.txt\n00ff  dir/b c.bin\n`);
  });

  it("escapes names the way GNU coreutils does", () => {
    const text = formatChecksumList([{ name: "odd\\name\nx", bytes: hex("00ff") }]);
    expect(text).toBe("\\00ff  odd\\\\name\\nx\n");
  });

  it("returns an empty string for no entries", () => {
    expect(formatChecksumList([])).toBe("");
  });

  it("names the list file and the verify command", () => {
    expect(checksumFileName("sha256")).toBe("SHA256SUMS.txt");
    expect(checksumFileName("crc32")).toBe("checksums-crc32.txt");
    expect(verifyCommand("sha256")).toBe("sha256sum -c SHA256SUMS.txt");
    expect(verifyCommand("crc32")).toBeNull();
  });
});

describe("engine", () => {
  it("matches published vectors for abc", async () => {
    const ids = ["md5", "sha1", "sha256", "crc32", "blake3", "ripemd160", "xxh64"];
    const out = hashBytes(ABC, await createHashers(ids));
    expect(bytesToHex(out.md5!)).toBe(MD5_ABC);
    expect(bytesToHex(out.sha1!)).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
    expect(bytesToHex(out.sha256!)).toBe(SHA256_ABC);
    expect(bytesToHex(out.crc32!)).toBe("352441c2");
    expect(bytesToHex(out.blake3!)).toBe(
      "6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85",
    );
    expect(bytesToHex(out.ripemd160!)).toBe("8eb208f7e05d987a9b044a8e98c6b087f15a0bfc");
    expect(bytesToHex(out.xxh64!)).toBe("44bc2cf5ad770999");
  });

  it("agrees with node:crypto on everything node also implements", async () => {
    const pairs: [string, string][] = [
      ["md5", "md5"],
      ["sha1", "sha1"],
      ["sha224", "sha224"],
      ["sha256", "sha256"],
      ["sha384", "sha384"],
      ["sha512", "sha512"],
      ["sha3-256", "sha3-256"],
      ["sha3-384", "sha3-384"],
      ["sha3-512", "sha3-512"],
      ["blake2b", "blake2b512"],
      ["blake2s", "blake2s256"],
    ];
    const data = encoder.encode("The quick brown fox jumps over the lazy dog".repeat(50));
    const out = hashBytes(data, await createHashers(pairs.map(([id]) => id)));
    for (const [id, nodeName] of pairs) {
      expect(bytesToHex(out[id]!), id).toBe(createHash(nodeName).update(data).digest("hex"));
    }
  });

  it("produces a digest of the cataloged size for every algorithm", async () => {
    const out = hashBytes(ABC, await createHashers(ALGORITHMS.map((a) => a.id)));
    for (const algorithm of ALGORITHMS) {
      expect(out[algorithm.id]!.length, algorithm.id).toBe(algorithm.bytes);
    }
  });

  it("streams in chunks to the same digests as one pass, reporting progress", async () => {
    const data = new Uint8Array(10_000);
    for (let i = 0; i < data.length; i++) data[i] = (i * 31 + 7) & 0xff;
    const ids = ALGORITHMS.map((a) => a.id);
    const whole = hashBytes(data, await createHashers(ids));

    const progress: number[] = [];
    const streamed = await hashSource(bytesSource(data), await createHashers(ids), {
      chunkSize: 777,
      onProgress: (done, total) => {
        expect(total).toBe(data.length);
        progress.push(done);
      },
    });
    for (const id of ids) expect(bytesToHex(streamed[id]!), id).toBe(bytesToHex(whole[id]!));
    expect(progress.at(-1)).toBe(data.length);
    expect(progress).toHaveLength(Math.ceil(data.length / 777));
  });

  it("hashes an empty source to the empty digest", async () => {
    const out = await hashSource(bytesSource(new Uint8Array(0)), await createHashers(["md5"]));
    expect(bytesToHex(out.md5!)).toBe("d41d8cd98f00b204e9800998ecf8427e");
  });

  it("stops at a chunk boundary when canceled", async () => {
    const signal = { aborted: false };
    let reads = 0;
    const data = new Uint8Array(1000);
    const source = {
      size: data.length,
      read: async (offset: number, length: number) => {
        reads++;
        if (reads === 2) signal.aborted = true;
        return data.subarray(offset, offset + length);
      },
    };
    await expect(
      hashSource(source, await createHashers(["sha256"]), { chunkSize: 100, signal }),
    ).rejects.toBeInstanceOf(HashCanceled);
    expect(reads).toBe(2);
  });

  it("reports a source that ends early instead of looping forever", async () => {
    const source = { size: 100, read: async () => new Uint8Array(0) };
    await expect(hashSource(source, await createHashers(["md5"]))).rejects.toMatchObject({
      code: "short-read",
    });
  });

  it("rejects an unknown algorithm with a fix", async () => {
    await expect(createHasher("sha9000")).rejects.toMatchObject({ code: "unknown-algorithm" });
  });

  it("a hasher can be reused for a second input", async () => {
    const hashers = await createHashers(["sha256"]);
    hashBytes(encoder.encode("something else"), hashers);
    expect(bytesToHex(hashBytes(ABC, hashers).sha256!)).toBe(SHA256_ABC);
  });
});

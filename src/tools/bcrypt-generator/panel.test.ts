import { describe, expect, it } from "vitest";
import {
  attackEstimate,
  BCRYPT_CONFIRM_ABOVE,
  bcryptCost,
  describeHash,
  estimateBcryptMs,
  detectAlgorithm,
  humanDuration,
  run,
  type BcryptOpts,
} from "./index";

const SALT = "000102030405060708090a0b0c0d0e0f";

/** Every option at its default, so a test only names what it changes. */
const BASE: BcryptOpts = {
  mode: "hash",
  algorithm: "bcrypt",
  cost: 10,
  iterations: 3,
  memoryKiB: 65536,
  parallelism: 1,
  hashLength: 32,
  scryptN: 15,
  salt: SALT,
};

describe("detectAlgorithm", () => {
  it("names the family from the prefix", () => {
    expect(detectAlgorithm("$2b$10$abc")).toBe("bcrypt");
    expect(detectAlgorithm("  $2y$12$abc")).toBe("bcrypt");
    expect(detectAlgorithm("$argon2id$v=19$m=1")).toBe("argon2");
    expect(detectAlgorithm("$scrypt$ln=15")).toBe("scrypt");
    expect(detectAlgorithm("5f4dcc3b5aa765d61d8327deb882cf99")).toBeNull();
  });
});

describe("describeHash", () => {
  it("splits a bcrypt hash into version, cost, salt and digest", async () => {
    const out = await run("example", {
      ...BASE,
      algorithm: "bcrypt",
      cost: 4,
      salt: SALT,
    });
    const parts = describeHash(out.Hash!);
    expect(parts.map((p) => p.label)).toEqual(["Version", "Cost", "Salt", "Digest"]);
    expect(parts[0]!.value).toBe("$2b$");
    expect(parts[1]!.value).toBe("04");
    expect(parts[1]!.note).toContain("16");
    expect(parts[2]!.value).toHaveLength(22);
    expect(parts[3]!.value).toHaveLength(31);
    // The parts, joined, are the hash itself.
    expect(`${parts[0]!.value}${parts[1]!.value}$${parts[2]!.value}${parts[3]!.value}`).toBe(
      out.Hash,
    );
  });

  it("splits an argon2 hash and reports byte lengths", async () => {
    const out = await run("example", {
      ...BASE,
      algorithm: "argon2id",
      iterations: 1,
      memoryKiB: 8192,
      parallelism: 1,
      hashLength: 32,
      salt: SALT,
    });
    const parts = describeHash(out.Hash!);
    expect(parts.map((p) => p.label)).toEqual([
      "Variant",
      "Version",
      "Memory",
      "Iterations",
      "Parallelism",
      "Salt",
      "Digest",
    ]);
    expect(parts[2]!.note).toBe("8 MiB per hash");
    expect(parts[5]!.note).toBe("16 bytes in base64");
    expect(parts[6]!.note).toBe("32 bytes in base64");
  });

  it("splits this tool's scrypt layout", async () => {
    const out = await run("example", {
      ...BASE,
      algorithm: "scrypt",
      scryptN: 10,
      salt: SALT,
    });
    const parts = describeHash(out.Hash!);
    expect(parts[1]!.value).toBe("ln=10");
    expect(parts[1]!.note).toBe("N = 1,024");
    expect(parts.at(-1)!.note).toBe("32 bytes in base64");
  });

  it("returns nothing for a string that is not a complete hash", () => {
    expect(describeHash("")).toEqual([]);
    expect(describeHash("$2b$10$tooshort")).toEqual([]);
    expect(describeHash("not a hash")).toEqual([]);
  });
});

describe("attackEstimate and humanDuration", () => {
  it("turns a measured duration into a guess rate and a list time", () => {
    const fast = attackEstimate(100);
    expect(fast.perSecond).toBe("10.0");
    // One million guesses at 100 ms each is 100,000 s, a little over a day.
    expect(fast.forList).toBe("1.2 days");
    expect(attackEstimate(1).perSecond).toBe("1,000");
    expect(attackEstimate(2000).perSecond).toBe("0.50");
  });

  it("never divides by zero", () => {
    expect(attackEstimate(0).perSecond).toBe("100,000");
  });

  it("picks the largest sensible unit", () => {
    expect(humanDuration(0.2)).toBe("under a second");
    expect(humanDuration(90)).toBe("1.5 minutes");
    expect(humanDuration(3600)).toBe("1.0 hour");
    expect(humanDuration(31_557_600 * 12)).toBe("12 years");
    expect(humanDuration(Number.NaN)).toBe("under a second");
  });
});

describe("the high cost guard for Verify", () => {
  it("reads the cost from a bcrypt prefix, even with a damaged tail", () => {
    expect(bcryptCost("$2b$10$abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQ")).toBe(10);
    expect(bcryptCost("  $2a$31$truncated")).toBe(31);
    expect(bcryptCost("$argon2id$v=19$m=65536,t=3,p=1$c2FsdA$ZGlnZXN0")).toBeNull();
    expect(bcryptCost("not a hash")).toBeNull();
  });

  it("doubles the estimate per cost step and asks above cost 16", () => {
    expect(estimateBcryptMs(10)).toBe(60);
    expect(estimateBcryptMs(11)).toBe(120);
    expect(estimateBcryptMs(31) / 1000 / 3600).toBeGreaterThan(30);
    expect(BCRYPT_CONFIRM_ABOVE).toBe(16);
  });
});

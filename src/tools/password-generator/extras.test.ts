import { describe, expect, it } from "vitest";
import {
  DIGITS,
  LOWER,
  SYMBOLS,
  UPPER,
  buildClasses,
  classifyChar,
  generateMany,
  passwordEntropyBits,
  run,
  segmentByClass,
  strengthLabel,
  type PasswordOpts,
} from "./index";
import { ToolError } from "../types";

function opts(overrides: Partial<PasswordOpts> = {}): PasswordOpts {
  return {
    mode: "password",
    length: 20,
    lowercase: true,
    uppercase: true,
    digits: true,
    symbols: true,
    excludeAmbiguous: false,
    words: 6,
    separator: "-",
    capitalize: false,
    seed: "",
    ...overrides,
  };
}

describe("password-generator extras", () => {
  it("guarantees one of each enabled class when asked", () => {
    for (let i = 0; i < 40; i++) {
      const [g] = generateMany(opts({ length: 8, requireEach: true, seed: `each-${i}` }));
      const value = g!.value;
      expect([...value].some((c) => LOWER.includes(c))).toBe(true);
      expect([...value].some((c) => UPPER.includes(c))).toBe(true);
      expect([...value].some((c) => DIGITS.includes(c))).toBe(true);
      expect([...value].some((c) => SYMBOLS.includes(c))).toBe(true);
    }
  });

  it("reports slightly less entropy under the one-of-each rule", () => {
    const sizes = [26, 26, 10, 25];
    const free = passwordEntropyBits(sizes, 8, false);
    const strict = passwordEntropyBits(sizes, 8, true);
    expect(free).toBeCloseTo(Math.log2(87) * 8, 9);
    expect(strict).toBeLessThan(free);
    expect(strict).toBeGreaterThan(free - 2);
  });

  it("matches a brute-force count for a tiny one-of-each space", () => {
    // Classes of size 2 and 1, length 2: 9 strings, 4 contain both classes.
    expect(passwordEntropyBits([2, 1], 2, true)).toBeCloseTo(Math.log2(4), 9);
  });

  it("leaves out custom excluded characters and drops emptied classes", () => {
    const o = opts({ excludeChars: `${DIGITS}aeiou`, length: 128, seed: "ex" });
    expect(buildClasses(o)).toHaveLength(3);
    const [g] = generateMany(o);
    expect(/[0-9aeiou]/.test(g!.value)).toBe(false);
    expect(g!.poolSize).toBe(21 + 26 + 25);
  });

  it("throws when exclusions empty the whole pool", () => {
    expect(() =>
      generateMany(opts({ uppercase: false, digits: false, symbols: false, excludeChars: LOWER })),
    ).toThrowError(ToolError);
  });

  it("generates PINs of the requested length", () => {
    const out = run(undefined, opts({ mode: "pin", pinLength: 6, seed: "pin" }));
    expect(out.PIN).toMatch(/^[0-9]{6}$/);
    expect(out.Entropy).toBe(`${(Math.log2(10) * 6).toFixed(1)} bits`);
    expect(() => run(undefined, opts({ mode: "pin", pinLength: 2 }))).toThrowError(/3 and 32/);
  });

  it("appends one digit to one passphrase word and counts its entropy", () => {
    const [g] = generateMany(opts({ mode: "passphrase", appendNumber: true, seed: "num" }));
    const parts = g!.value.split("-");
    expect(parts).toHaveLength(6);
    expect(parts.filter((p) => /[0-9]$/.test(p))).toHaveLength(1);
    expect(g!.bits).toBeCloseTo(Math.log2(7776) * 6 + Math.log2(60), 9);
  });

  it("generates a reproducible batch whose first value is the single value", () => {
    const batch = generateMany(opts({ count: 5, seed: "batch" }));
    const single = generateMany(opts({ seed: "batch" }));
    expect(batch).toHaveLength(5);
    expect(batch[0]!.value).toBe(single[0]!.value);
    expect(new Set(batch.map((g) => g.value)).size).toBe(5);
    expect(generateMany(opts({ count: 5, seed: "batch" }))).toEqual(batch);
  });

  it("numbers the rows of a batch in run() and rejects a bad count", () => {
    const out = run(undefined, opts({ count: 3, seed: "rows" }));
    expect(Object.keys(out).slice(0, 3)).toEqual(["Password 1", "Password 2", "Password 3"]);
    expect(() => run(undefined, opts({ count: 0 }))).toThrowError(/1 and 500/);
    expect(() => run(undefined, opts({ count: 501 }))).toThrowError(ToolError);
  });

  it("classifies and segments characters", () => {
    expect(classifyChar("a")).toBe("lower");
    expect(classifyChar("Z")).toBe("upper");
    expect(classifyChar("7")).toBe("digit");
    expect(classifyChar("-")).toBe("symbol");
    expect(segmentByClass("ab12-C")).toEqual([
      { text: "ab", kind: "lower" },
      { text: "12", kind: "digit" },
      { text: "-", kind: "symbol" },
      { text: "C", kind: "upper" },
    ]);
  });

  it("grades entropy on a five step scale", () => {
    expect(strengthLabel(10).level).toBe(0);
    expect(strengthLabel(35).label).toBe("Weak");
    expect(strengthLabel(50).label).toBe("Fair");
    expect(strengthLabel(70).label).toBe("Strong");
    expect(strengthLabel(128).level).toBe(4);
  });
});

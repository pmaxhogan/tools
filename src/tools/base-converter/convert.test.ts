import { describe, expect, it } from "vitest";
import {
  BASES,
  bitFacts,
  bitLength,
  bitsNeeded,
  customBase,
  fitsWidth,
  formatInBase,
  naturalWidth,
  parseInBase,
  suggestBase,
  toPattern,
  toSigned,
  toggleBit,
} from "./convert";

const base = (id: string) => BASES.find((b) => b.id === id)!;

function parse(text: string, id: string): bigint {
  const result = parseInBase(text, base(id));
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

describe("parseInBase", () => {
  it("parses each standard base", () => {
    expect(parse("1010", "bin")).toBe(10n);
    expect(parse("17", "oct")).toBe(15n);
    expect(parse("255", "dec")).toBe(255n);
    expect(parse("FF", "hex")).toBe(255n);
    expect(parse("zz", "b36")).toBe(1295n);
  });

  it("accepts prefixes, signs and separators", () => {
    expect(parse("0xDEAD_BEEF", "hex")).toBe(0xdeadbeefn);
    expect(parse("-0b1010 1010", "bin")).toBe(-170n);
    expect(parse("1,000,000", "dec")).toBe(1000000n);
    expect(parse("  +42 ", "dec")).toBe(42n);
  });

  it("handles values far past 64 bits", () => {
    const text = "340282366920938463463374607431768211455";
    expect(parse(text, "dec")).toBe((1n << 128n) - 1n);
    expect(formatInBase(parse(text, "dec"), base("hex"))).toBe("f".repeat(32));
  });

  it("reports the bad character and its position", () => {
    const result = parseInBase(" 12a", base("dec"));
    expect(result).toMatchObject({ ok: false, position: 4 });
    if (!result.ok) expect(result.message).toContain('"a"');
  });

  it("rejects empty text and a bare prefix", () => {
    expect(parseInBase("  ", base("dec")).ok).toBe(false);
    expect(parseInBase("0x", base("hex")).ok).toBe(false);
  });

  it("is case-sensitive for base 58 and base 64", () => {
    expect(parse("2", "b58")).toBe(1n);
    expect(parse("a", "b58")).not.toBe(parse("A", "b58"));
    expect(parseInBase("0", base("b58")).ok).toBe(false);
    expect(parse("BA", "b64")).toBe(64n);
    expect(parse("/", "b64")).toBe(63n);
  });

  it("reads base 32 with the RFC 4648 alphabet in either case", () => {
    expect(parse("ba", "b32")).toBe(32n);
    expect(parse("7", "b32")).toBe(31n);
  });
});

describe("formatInBase", () => {
  it("round trips every base", () => {
    const value = 123456789012345678901234567890n;
    for (const spec of [...BASES, customBase(7), customBase(62)]) {
      const text = formatInBase(value, spec);
      const back = parseInBase(text, spec);
      expect(back).toEqual({ ok: true, value });
    }
  });

  it("groups and prefixes", () => {
    expect(formatInBase(42n, base("bin"), { group: true })).toBe("0010 1010");
    expect(formatInBase(1234567n, base("dec"), { group: true })).toBe("1,234,567");
    expect(formatInBase(0xdeadbeefn, base("hex"), { group: true, prefix: true })).toBe(
      "0xde ad be ef",
    );
    expect(formatInBase(255n, base("hex"), { uppercase: true })).toBe("FF");
    expect(formatInBase(-255n, base("hex"), { prefix: true })).toBe("-0xff");
    expect(formatInBase(5n, base("bin"), { minDigits: 8 })).toBe("00000101");
    expect(formatInBase(0n, base("b58"))).toBe("1");
  });
});

describe("customBase", () => {
  it("clamps the radix and switches alphabet past 36", () => {
    expect(customBase(1).radix).toBe(2);
    expect(customBase(99).radix).toBe(62);
    expect(customBase(36).caseInsensitive).toBe(true);
    expect(customBase(37).caseInsensitive).toBe(false);
    expect(formatInBase(61n, customBase(62))).toBe("z");
    expect(formatInBase(35n, customBase(62))).toBe("Z");
  });
});

describe("suggestBase", () => {
  it("offers hex for letters typed into decimal", () => {
    expect(suggestBase("ff", base("dec"))?.id).toBe("hex");
    expect(suggestBase("19", base("bin"))?.id).toBe("dec");
    expect(suggestBase("hello!", base("dec"))).toBeNull();
  });
});

describe("fixed width", () => {
  it("wraps negatives to two's complement and back", () => {
    expect(toPattern(-42n, 8)).toBe(0xd6n);
    expect(toSigned(0xd6n, 8)).toBe(-42n);
    expect(toPattern(-1n, 32)).toBe(0xffffffffn);
    expect(toSigned(0x7fn, 8)).toBe(127n);
  });

  it("knows what fits", () => {
    expect(fitsWidth(255n, 8)).toBe(true);
    expect(fitsWidth(256n, 8)).toBe(false);
    expect(fitsWidth(-128n, 8)).toBe(true);
    expect(fitsWidth(-129n, 8)).toBe(false);
    expect(naturalWidth(255n)).toBe(8);
    expect(naturalWidth(256n)).toBe(16);
    expect(naturalWidth(1n << 64n)).toBeNull();
    expect(naturalWidth(-1n)).toBeNull();
    expect(bitLength(0n)).toBe(1);
    expect(bitLength(-255n)).toBe(8);
  });

  it("counts the sign bit for negatives", () => {
    expect(bitsNeeded(255n)).toBe(8);
    expect(bitsNeeded(256n)).toBe(9);
    expect(bitsNeeded(-1n)).toBe(1);
    expect(bitsNeeded(-128n)).toBe(8);
    expect(bitsNeeded(-129n)).toBe(9);
    expect(fitsWidth(-129n, bitsNeeded(-129n))).toBe(true);
  });

  it("toggles one bit", () => {
    expect(toggleBit(0n, 3)).toBe(8n);
    expect(toggleBit(8n, 3)).toBe(0n);
  });
});

describe("bitFacts", () => {
  it("reports counts, bytes and the swapped order", () => {
    const facts = bitFacts(0x00f0n, 16);
    expect(facts.popcount).toBe(4);
    expect(facts.leadingZeros).toBe(8);
    expect(facts.trailingZeros).toBe(4);
    expect(facts.bytes).toEqual([0x00, 0xf0]);
    expect(facts.swapped).toBe(0xf000n);
  });

  it("handles zero", () => {
    expect(bitFacts(0n, 8)).toMatchObject({ popcount: 0, leadingZeros: 8, trailingZeros: 8 });
  });

  it("reads the bytes as text when they are text", () => {
    const facts = bitFacts(0x48656c6cn, 32);
    expect(facts.ascii).toBe("Hell");
    expect(facts.utf8).toBe("Hell");
    expect(bitFacts(0x00000041n, 32).utf8).toBe("A");
    expect(bitFacts(0xdeadbeefn, 32).utf8).toBeNull();
    expect(bitFacts(0xdeadbeefn, 32).ascii).toBe("....");
    expect(bitFacts(0x07n, 8).utf8).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import {
  analyze,
  assumedWordRank,
  bigramScore,
  looksLikeWord,
  run,
  scoreFor,
  ASSUMED_WORDLIST,
} from "./index";

function score(password: string): number {
  return scoreFor(analyze(password).guesses).value;
}

/*
 * Regressions from a live audit: "correct horse" scored 4 of 4 at 46.9 bits
 * while "horse" alone was 8 bits, "correct horse battery staple" was reported
 * at 120 bits, and "iloveyou iloveyou" was rated strong. All three came from
 * the same hole: a word missing from the small bundled list was priced as
 * random letters, and a repeated word was priced twice.
 */
describe("passphrases and unlisted words", () => {
  it("no longer rates a two word phrase as very strong", () => {
    const one = analyze("horse");
    const two = analyze("correct horse");
    expect(score("correct horse")).toBeLessThanOrEqual(2);
    expect(two.bits).toBeGreaterThan(one.bits);
    expect(two.bits).toBeLessThan(35);
    expect(two.sequence.map((m) => m.kind)).toContain("word");
  });

  it("puts four ordinary words in a believable range", () => {
    const four = analyze("correct horse battery staple");
    // Four words from a large list: roughly 50 to 70 bits, never 120.
    expect(four.bits).toBeGreaterThan(48);
    expect(four.bits).toBeLessThan(72);
    expect(four.bits).toBeGreaterThan(analyze("correct horse").bits + 15);
  });

  it("charges a repeated word almost nothing the second time", () => {
    const once = analyze("iloveyou");
    const twice = analyze("iloveyou iloveyou");
    expect(score("iloveyou iloveyou")).toBeLessThanOrEqual(1);
    expect(twice.repeatedTokens).toEqual(["iloveyou"]);
    // The copy and its separator add a handful of bits, not another word.
    expect(twice.bits - once.bits).toBeLessThan(12);
    expect(run("iloveyou iloveyou", {}).Findings).toContain("appears more than once");
    expect(run("iloveyou iloveyou", {}).Suggestions).toContain("Do not repeat");
  });

  it("treats a reused separator as free", () => {
    const dashed = analyze("purple-monkey-dishwasher");
    const mixed = analyze("purple-monkey_dishwasher");
    expect(mixed.bits).toBeGreaterThan(dashed.bits);
  });

  it("finds words written without spaces", () => {
    const run16 = analyze("thequickbrownfox");
    // Sixteen random lowercase letters would be 75 bits.
    expect(run16.bits).toBeLessThan(55);
  });

  it("still gives random strings their full strength", () => {
    expect(score("kR7vqLx2mNp4tYw9")).toBe(4);
    expect(score("j8#Kq2!vLp9$")).toBe(4);
    expect(analyze("mwqzxkvjpbtr").bits).toBeGreaterThan(50);
    expect(analyze("mwqzxkvjpbtr").sequence.map((m) => m.kind)).not.toContain("word");
  });

  it("never raises an estimate above the plain search result", () => {
    // The second pass only lowers costs, so a single dictionary word is unchanged.
    expect(analyze("password").bits).toBeLessThan(4);
    expect(analyze("hunter2").bits).toBeLessThan(20);
  });
});

describe("looksLikeWord and friends", () => {
  it("accepts ordinary words and rejects noise", () => {
    for (const word of ["correct", "battery", "staple", "window", "keyboard", "elephant", "Orange"])
      expect(looksLikeWord(word), word).toBe(true);
    for (const noise of ["xkqzvbnw", "mwqz", "qjxzvk", "bcdfg", "aaaab", "abc", "pass1word"])
      expect(looksLikeWord(noise), noise).toBe(false);
  });

  it("rarely mistakes random letters for a word", () => {
    let seed = 20261128;
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    let hits = 0;
    const total = 5000;
    for (let n = 0; n < total; n++) {
      let text = "";
      for (let k = 0; k < 8; k++) text += String.fromCharCode(97 + Math.floor(next() * 26));
      if (looksLikeWord(text)) hits++;
    }
    expect(hits / total).toBeLessThan(0.06);
  });

  it("scores letter pairs between 0 and 1", () => {
    expect(bigramScore("there")).toBe(1);
    expect(bigramScore("zqxj")).toBe(0);
    expect(bigramScore("a")).toBe(0);
  });

  it("estimates a rank that grows with length and is capped", () => {
    expect(assumedWordRank(4)).toBe(4000);
    expect(assumedWordRank(7)).toBe(32_000);
    expect(assumedWordRank(20)).toBe(ASSUMED_WORDLIST);
    expect(assumedWordRank(5)).toBeGreaterThan(assumedWordRank(4));
  });
});

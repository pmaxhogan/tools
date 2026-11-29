import { describe, expect, it } from "vitest";
import {
  classBreakdown,
  countStats,
  formatDuration,
  limitStatus,
  smsInfo,
  splitAtLimit,
  utf8Length,
  wordFrequency,
} from "./stats";

const FAMILY = [0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467]
  .map((cp) => String.fromCodePoint(cp))
  .join("");
const E_ACUTE = String.fromCodePoint(0xe9);
const EURO = String.fromCodePoint(0x20ac);
const SMILE = String.fromCodePoint(0x1f600);

describe("countStats", () => {
  it("returns zeros for empty text", () => {
    const stats = countStats("");
    expect(stats.characters).toBe(0);
    expect(stats.lines).toBe(0);
    expect(stats.readingSeconds).toBe(0);
  });

  it("counts a plain sentence", () => {
    const stats = countStats("Hello there. How are you?\n\nFine.");
    expect(stats.words).toBe(6);
    expect(stats.sentences).toBe(3);
    expect(stats.paragraphs).toBe(2);
    expect(stats.lines).toBe(3);
    expect(stats.characters).toBe(32);
    expect(stats.charactersNoSpaces).toBe(26);
  });

  it("counts a ZWJ emoji as one character but several code points", () => {
    const stats = countStats(FAMILY);
    expect(stats.characters).toBe(1);
    expect(stats.codePoints).toBe(5);
    expect(stats.utf16Units).toBe(8);
    expect(stats.utf16Bytes).toBe(16);
    expect(stats.utf8Bytes).toBe(18);
  });

  it("derives reading and speaking time from the word count", () => {
    const text = Array.from({ length: 300 }, () => "word").join(" ");
    const stats = countStats(text);
    expect(Math.round(stats.speakingSeconds)).toBe(120);
    expect(Math.round(stats.readingSeconds)).toBe(76);
  });
});

describe("utf8Length", () => {
  it("matches TextEncoder", () => {
    const text = `a${E_ACUTE}${EURO}${SMILE}`;
    expect(utf8Length(text)).toBe(new TextEncoder().encode(text).length);
  });
});

describe("formatDuration", () => {
  it("formats each range", () => {
    expect(formatDuration(0)).toBe("0 sec");
    expect(formatDuration(0.2)).toBe("1 sec");
    expect(formatDuration(45)).toBe("45 sec");
    expect(formatDuration(120)).toBe("2 min");
    expect(formatDuration(200)).toBe("3 min 20 sec");
    expect(formatDuration(3840)).toBe("1 hr 4 min");
  });
});

describe("smsInfo", () => {
  it("fits 160 GSM characters in one segment", () => {
    const info = smsInfo("a".repeat(160));
    expect(info).toMatchObject({ encoding: "GSM-7", segments: 1, perSegment: 160, remaining: 0 });
  });

  it("splits at 153 once past 160", () => {
    const info = smsInfo("a".repeat(161));
    expect(info).toMatchObject({ encoding: "GSM-7", segments: 2, perSegment: 153, units: 161 });
    expect(info.remaining).toBe(145);
  });

  it("charges two septets for extension characters", () => {
    expect(smsInfo(`[${EURO}]`).units).toBe(6);
    expect(smsInfo(`[${EURO}]`).encoding).toBe("GSM-7");
  });

  it("keeps accented GSM letters in GSM-7", () => {
    expect(smsInfo(`caf${E_ACUTE}`).encoding).toBe("GSM-7");
  });

  it("falls back to UCS-2 on an emoji and names it", () => {
    const info = smsInfo(`hi ${SMILE}`);
    expect(info.encoding).toBe("UCS-2");
    expect(info.units).toBe(5);
    expect(info.perSegment).toBe(70);
    expect(info.forcing).toEqual([SMILE]);
  });

  it("names a forcing emoji as one grapheme, not its code points", () => {
    expect(smsInfo(`hi ${FAMILY} ${FAMILY}`).forcing).toEqual([FAMILY]);
    const combined = `e${String.fromCodePoint(0x301)}`;
    expect(smsInfo(combined).forcing).toEqual([combined]);
  });

  it("uses 67 unit segments for long UCS-2 text", () => {
    const info = smsInfo(`${SMILE}${"a".repeat(70)}`);
    expect(info).toMatchObject({ encoding: "UCS-2", segments: 2, perSegment: 67 });
  });

  it("treats the backtick as outside GSM-7", () => {
    expect(smsInfo("`").encoding).toBe("UCS-2");
  });

  it("reports zero segments for empty text", () => {
    expect(smsInfo("")).toMatchObject({ segments: 0, remaining: 160 });
  });
});

describe("limitStatus", () => {
  it("moves through ok, warning and over", () => {
    expect(limitStatus(10, 100).tone).toBe("ok");
    expect(limitStatus(90, 100).tone).toBe("warning");
    expect(limitStatus(100, 100).tone).toBe("warning");
    const over = limitStatus(120, 100);
    expect(over.tone).toBe("over");
    expect(over.remaining).toBe(-20);
    expect(over.percent).toBe(100);
  });

  it("is inert for a missing limit", () => {
    expect(limitStatus(5, 0)).toMatchObject({ limit: 0, tone: "ok", percent: 0 });
    expect(limitStatus(5, Number.NaN).limit).toBe(0);
  });
});

describe("splitAtLimit", () => {
  it("splits on grapheme boundaries", () => {
    expect(splitAtLimit(`ab${FAMILY}cd`, 3)).toEqual({ within: `ab${FAMILY}`, overflow: "cd" });
  });

  it("returns everything when under the limit", () => {
    expect(splitAtLimit("abc", 3)).toEqual({ within: "abc", overflow: "" });
    expect(splitAtLimit("abc", 0)).toEqual({ within: "abc", overflow: "" });
  });
});

describe("classBreakdown", () => {
  it("classifies each cluster once", () => {
    const b = classBreakdown(`Ab1 ,+${SMILE}`);
    expect(b).toMatchObject({
      letters: 2,
      uppercase: 1,
      lowercase: 1,
      digits: 1,
      whitespace: 1,
      punctuation: 1,
      symbols: 1,
      emoji: 1,
      other: 0,
    });
  });
});

describe("wordFrequency", () => {
  const text = "The cat and the hat. The CAT sat, and sat, and sat.";

  it("counts case-insensitively, most frequent first", () => {
    const { rows, total, unique } = wordFrequency(text);
    expect(rows[0]).toMatchObject({ word: "and", count: 3 });
    expect(rows.map((r) => r.word).slice(0, 3)).toEqual(["and", "sat", "the"]);
    expect(total).toBe(12);
    expect(unique).toBe(5);
  });

  it("drops stop words on request", () => {
    const { rows } = wordFrequency(text, { excludeStopWords: true });
    expect(rows.map((r) => r.word)).toEqual(["sat", "cat", "hat"]);
    expect(rows[0]!.percent).toBeCloseTo(50);
  });

  it("honors limit and minimum length and skips bare numbers", () => {
    expect(wordFrequency("a bb ccc 123 4,500", { minLength: 2 }).rows.map((r) => r.word)).toEqual([
      "bb",
      "ccc",
    ]);
    expect(wordFrequency(text, { limit: 1 }).rows).toHaveLength(1);
  });
});

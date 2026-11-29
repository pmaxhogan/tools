import { describe, expect, it } from "vitest";
import {
  DISCORD_EPOCH_MS,
  STYLES,
  decode,
  previewStyle,
  relativeText,
  tagFor,
  toLocalInput,
} from "./preview";

const T = Date.UTC(2026, 7, 6, 21, 0, 5); // 2026-08-06T21:00:05Z

describe("tagFor", () => {
  it("writes whole unix seconds", () => {
    expect(tagFor(T, "R")).toBe("<t:1786050005:R>");
    expect(tagFor(T + 999, "f")).toBe("<t:1786050005:f>");
    expect(tagFor(T, "")).toBe("<t:1786050005>");
  });

  it("lists nine styles with unique letters", () => {
    expect(STYLES).toHaveLength(9);
    expect(new Set(STYLES.map((s) => s.code)).size).toBe(9);
  });
});

describe("relativeText", () => {
  const cases: [number, string][] = [
    [10_000, "in a few seconds"],
    [-10_000, "a few seconds ago"],
    [60_000, "in a minute"],
    [5 * 60_000, "in 5 minutes"],
    [50 * 60_000, "in an hour"],
    [2 * 3_600_000, "in 2 hours"],
    [-3 * 3_600_000, "3 hours ago"],
    [24 * 3_600_000, "in a day"],
    [3 * 86_400_000, "in 3 days"],
    [30 * 86_400_000, "in a month"],
    [90 * 86_400_000, "in 3 months"],
    [400 * 86_400_000, "in a year"],
    [-800 * 86_400_000, "2 years ago"],
  ];
  it.each(cases)("%d ms reads as %s", (delta, expected) => {
    expect(relativeText(T + delta, T)).toBe(expected);
  });
});

describe("previewStyle", () => {
  const p = (code: string) => previewStyle(code, T, T, "en-US", "UTC");

  it("formats every absolute style", () => {
    expect(p("t")).toBe("9:00 PM");
    expect(p("T")).toBe("9:00:05 PM");
    expect(p("d")).toBe("08/06/2026");
    expect(p("D")).toBe("August 6, 2026");
    expect(p("f")).toContain("August 6, 2026");
    expect(p("f")).toContain("9:00 PM");
    expect(p("F")).toContain("Thursday, August 6, 2026");
    expect(p("s")).toContain("08/06/2026");
    expect(p("S")).toContain("9:00:05 PM");
  });

  it("follows the locale and the zone", () => {
    expect(previewStyle("d", T, T, "en-GB", "UTC")).toBe("06/08/2026");
    expect(previewStyle("t", T, T, "en-US", "America/Chicago")).toBe("4:00 PM");
  });

  it("falls back to the default style for an unknown letter", () => {
    expect(p("x")).toBe(p("f"));
  });

  it("counts relative to the injected now", () => {
    expect(previewStyle("R", T + 7_200_000, T)).toBe("in 2 hours");
  });
});

describe("decode", () => {
  it("reads a tag inside a message", () => {
    const d = decode("Raid starts <t:1786050005:R>, be there");
    expect(d?.ms).toBe(1786050005000);
    expect(d?.kind).toBe("tag");
    expect(d?.style).toBe("R");
  });

  it("reads a tag with no style", () => {
    const d = decode("<t:1786050005>");
    expect(d?.kind).toBe("tag");
    expect(d?.style).toBeUndefined();
  });

  it("explains an unknown style letter", () => {
    expect(decode("<t:1786050005:z>")?.detail).toContain("unknown style letter z");
  });

  it("reads a snowflake", () => {
    // Discord's documented example id.
    const d = decode("175928847299117063");
    expect(d?.kind).toBe("snowflake");
    expect(new Date(d!.ms).toISOString()).toBe("2016-04-30T11:18:25.796Z");
    expect(d!.ms).toBeGreaterThan(DISCORD_EPOCH_MS);
  });

  it("reads seconds, milliseconds and dates", () => {
    expect(decode("1786050005")?.kind).toBe("seconds");
    expect(decode("1786050005000")?.kind).toBe("milliseconds");
    expect(decode("1786050005000")?.ms).toBe(1786050005000);
    expect(decode("2026-08-06T21:00:05Z")?.ms).toBe(T);
  });

  it("returns null for nothing useful", () => {
    expect(decode("")).toBeNull();
    expect(decode("   ")).toBeNull();
    expect(decode("not a time")).toBeNull();
  });
});

describe("toLocalInput", () => {
  it("writes the wall clock at an offset", () => {
    expect(toLocalInput(T, 0)).toBe("2026-08-06T21:00:05");
    expect(toLocalInput(T, -300)).toBe("2026-08-06T16:00:05");
    expect(toLocalInput(T, 330)).toBe("2026-08-07T02:30:05");
  });
});

describe("regressions from browser QA", () => {
  it("never writes 1 days", () => {
    const H = 3_600_000;
    expect(relativeText(T + 35 * H, T)).toBe("in a day");
    expect(relativeText(T + 35.6 * H, T)).toBe("in 2 days");
    expect(relativeText(T + 36 * H, T)).toBe("in 2 days");
    expect(relativeText(T - 35.9 * H, T)).toBe("2 days ago");
    for (let h = 20; h < 60; h += 0.25) {
      expect(relativeText(T + h * H, T)).not.toContain(" 1 ");
    }
  });

  it("keeps the leading zero on a 24 hour clock", () => {
    const early = Date.UTC(2025, 7, 6, 23, 0, 0); // 04:30 in Kolkata
    expect(previewStyle("t", early, early, "en-GB", "Asia/Kolkata")).toBe("04:30");
    expect(previewStyle("T", early, early, "en-GB", "Asia/Kolkata")).toBe("04:30:00");
    expect(previewStyle("f", early, early, "en-GB", "Asia/Kolkata")).toContain("04:30");
    expect(previewStyle("t", early, early, "en-US", "Asia/Kolkata")).toBe("4:30 AM");
  });
});

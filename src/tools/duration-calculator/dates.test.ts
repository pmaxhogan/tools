import { describe, expect, it } from "vitest";
import {
  ZERO_PARTS,
  between,
  buildZoneSpec,
  describeIn,
  describeParts,
  formatNumber,
  formatWall,
  instantOf,
  isZone,
  isZeroParts,
  isoDuration,
  isoIn,
  offsetIn,
  parseHolidays,
  parseParts,
  parseWall,
  shift,
  wholeCalendarParts,
  wallIn,
  type Parts,
} from "./dates";

const CHI = "America/Chicago";

function at(zone: string, text: string): number {
  const wall = parseWall(text);
  if (!wall) throw new Error(`bad wall ${text}`);
  return instantOf(zone, wall);
}

function parts(p: Partial<Parts>): Parts {
  return { ...ZERO_PARTS, ...p };
}

describe("zones and wall clocks", () => {
  it("validates zone names", () => {
    expect(isZone("Europe/Berlin")).toBe(true);
    expect(isZone("UTC")).toBe(true);
    expect(isZone("Mars/Olympus")).toBe(false);
  });

  it("converts both ways", () => {
    const ms = at(CHI, "2026-08-18T09:30");
    expect(ms).toBe(Date.UTC(2026, 7, 18, 14, 30));
    expect(formatWall(wallIn(CHI, ms))).toBe("2026-08-18T09:30");
    expect(offsetIn(CHI, ms)).toBe(-300);
    expect(offsetIn(CHI, at(CHI, "2026-01-15T09:30"))).toBe(-360);
  });

  it("parses datetime-local values and rejects impossible ones", () => {
    expect(parseWall("2026-08-18")).toMatchObject({ hour: 0, minute: 0 });
    expect(parseWall("2026-08-18T09:30:15")?.second).toBe(15);
    expect(parseWall("2026-02-30T09:30")).toBeNull();
    expect(parseWall("2026-08-18T25:00")).toBeNull();
    expect(parseWall("soon")).toBeNull();
  });

  it("writes ISO strings and descriptions in the zone", () => {
    const ms = at(CHI, "2026-08-18T09:30");
    expect(isoIn(CHI, ms)).toBe("2026-08-18T09:30:00-05:00");
    expect(isoIn("UTC", ms)).toBe("2026-08-18T14:30:00Z");
    expect(describeIn(CHI, ms)).toBe("Tuesday, August 18, 2026 at 09:30");
  });
});

describe("parseParts", () => {
  it("reads unit shorthand", () => {
    expect(parseParts("1h 30m")).toEqual(parts({ hours: 1, minutes: 30 }));
    expect(parseParts("2 weeks, 3 days")).toEqual(parts({ weeks: 2, days: 3 }));
    expect(parseParts("1y 6mo and 2d")).toEqual(parts({ years: 1, months: 6, days: 2 }));
    expect(parseParts("1.5h")).toEqual(parts({ hours: 1.5 }));
  });

  it("reads ISO 8601 durations", () => {
    expect(parseParts("P1DT2H")).toEqual(parts({ days: 1, hours: 2 }));
    expect(parseParts("p1y2m3dt4h5m6s")).toEqual(
      parts({ years: 1, months: 2, days: 3, hours: 4, minutes: 5, seconds: 6 }),
    );
    expect(parseParts("P2W")).toEqual(parts({ weeks: 2 }));
    expect(parseParts("PT90M")).toEqual(parts({ minutes: 90 }));
  });

  it("reads a clock", () => {
    expect(parseParts("1:30")).toEqual(parts({ hours: 1, minutes: 30 }));
    expect(parseParts("0:05:09")).toEqual(parts({ minutes: 5, seconds: 9 }));
  });

  it("rejects what it cannot read", () => {
    expect(parseParts("")).toBeNull();
    expect(parseParts("P")).toBeNull();
    expect(parseParts("3 fortnights")).toBeNull();
    expect(parseParts("soon")).toBeNull();
    expect(parseParts("1h garbage")).toBeNull();
  });
});

describe("formatting parts", () => {
  it("writes ISO durations", () => {
    expect(isoDuration(parts({ years: 1, months: 2, days: 3, hours: 4, minutes: 5 }))).toBe(
      "P1Y2M3DT4H5M",
    );
    expect(isoDuration(parts({ weeks: 2, days: 1 }))).toBe("P15D");
    expect(isoDuration(ZERO_PARTS)).toBe("PT0S");
  });

  it("writes plain English", () => {
    expect(describeParts(parts({ years: 1, days: 2, minutes: 1 }))).toBe(
      "1 year, 2 days, 1 minute",
    );
    expect(describeParts(ZERO_PARTS)).toBe("0 seconds");
    expect(isZeroParts(ZERO_PARTS)).toBe(true);
    expect(isZeroParts(parts({ seconds: 1 }))).toBe(false);
  });

  it("groups numbers", () => {
    expect(formatNumber(1234567.891)).toBe("1,234,567.89");
    expect(formatNumber(12)).toBe("12");
    expect(formatNumber(0.5, 3)).toBe("0.5");
  });
});

describe("shift", () => {
  it("adds and subtracts simple parts", () => {
    const start = at(CHI, "2026-08-18T09:30");
    expect(formatWall(wallIn(CHI, shift(start, CHI, parts({ hours: 1, minutes: 45 }), 1)))).toBe(
      "2026-08-18T11:15",
    );
    expect(formatWall(wallIn(CHI, shift(start, CHI, parts({ weeks: 1, days: 2 }), -1)))).toBe(
      "2026-08-09T09:30",
    );
  });

  it("clamps to the end of a shorter month", () => {
    const start = at(CHI, "2026-01-31T12:00");
    expect(formatWall(wallIn(CHI, shift(start, CHI, parts({ months: 1 }), 1)))).toBe(
      "2026-02-28T12:00",
    );
    const leap = at(CHI, "2024-02-29T12:00");
    expect(formatWall(wallIn(CHI, shift(leap, CHI, parts({ years: 1 }), 1)))).toBe(
      "2025-02-28T12:00",
    );
  });

  it("keeps the local clock when a day crosses a daylight saving change", () => {
    // US clocks go back on 2026-11-01.
    const start = at(CHI, "2026-10-31T09:00");
    const dayLater = shift(start, CHI, parts({ days: 1 }), 1);
    expect(formatWall(wallIn(CHI, dayLater))).toBe("2026-11-01T09:00");
    expect(dayLater - start).toBe(25 * 3_600_000);
    // Twenty four exact hours lands an hour earlier on the clock.
    const exact = shift(start, CHI, parts({ hours: 24 }), 1);
    expect(formatWall(wallIn(CHI, exact))).toBe("2026-11-01T08:00");
  });
});

describe("between", () => {
  it("breaks a span into calendar parts and totals", () => {
    const a = at(CHI, "2025-01-15T08:00");
    const b = at(CHI, "2026-03-20T10:30:15");
    const span = between(a, b, CHI);
    expect(span.negative).toBe(false);
    expect(span.parts).toEqual(
      parts({ years: 1, months: 2, days: 5, hours: 2, minutes: 30, seconds: 15 }),
    );
    expect(span.iso).toBe("P1Y2M5DT2H30M15S");
    expect(span.totalMs).toBe(b - a);
    expect(span.calendarDays).toBe(429);
  });

  it("borrows across a month end", () => {
    const span = between(at(CHI, "2026-01-31T00:00"), at(CHI, "2026-03-01T00:00"), CHI);
    expect(span.parts).toMatchObject({ years: 0, months: 1, days: 1 });
  });

  it("reports a reversed range as negative magnitudes", () => {
    const a = at(CHI, "2026-08-18T09:00");
    const b = at(CHI, "2026-08-17T09:00");
    const span = between(a, b, CHI);
    expect(span.negative).toBe(true);
    expect(span.parts.days).toBe(1);
    expect(span.totalMs).toBe(86_400_000);
  });

  it("counts business days and skips weekday holidays", () => {
    // Mon 2026-08-17 to Mon 2026-08-31: ten weekdays.
    const a = at(CHI, "2026-08-17T09:00");
    const b = at(CHI, "2026-08-31T09:00");
    expect(between(a, b, CHI).businessDays).toBe(10);
    const span = between(a, b, CHI, ["2026-08-19", "2026-08-22", "2026-09-07"]);
    expect(span.businessDays).toBe(9);
    expect(span.holidaysSkipped).toBe(1);
  });

  it("gives zero business days inside one day and over a weekend", () => {
    expect(
      between(at(CHI, "2026-08-18T09:00"), at(CHI, "2026-08-18T17:00"), CHI).businessDays,
    ).toBe(0);
    expect(
      between(at(CHI, "2026-08-22T09:00"), at(CHI, "2026-08-24T09:00"), CHI).businessDays,
    ).toBe(0);
  });

  it("treats one local day as one day across a daylight saving change", () => {
    const span = between(at(CHI, "2026-10-31T09:00"), at(CHI, "2026-11-01T09:00"), CHI);
    expect(span.parts).toMatchObject({ days: 1, hours: 0 });
    expect(span.totalMs).toBe(25 * 3_600_000);
  });
});

describe("parseHolidays", () => {
  it("pulls valid ISO dates out of loose text", () => {
    expect(parseHolidays("2026-12-25, 2026-01-01\nbad 2026-02-30 2026-12-25")).toEqual([
      "2026-01-01",
      "2026-12-25",
    ]);
  });
});

describe("buildZoneSpec", () => {
  it("pins the local zone and UTC", () => {
    const spec = buildZoneSpec(
      ["America/Chicago", "Europe/London"],
      "America/Chicago",
      "z",
      "Zone",
    );
    expect(spec.default).toBe("America/Chicago");
    expect(spec.groups?.[0].options?.map((o) => o.value)).toEqual(["America/Chicago", "UTC"]);
    expect(spec.groups?.find((g) => g.label === "Europe")?.options?.[0].label).toBe(
      "London (Europe/London)",
    );
  });
});

describe("regressions from browser QA", () => {
  it("keeps the zeros of whole numbers and prints zero", () => {
    expect(formatNumber(604800, 0)).toBe("604,800");
    expect(formatNumber(10, 0)).toBe("10");
    expect(formatNumber(0, 0)).toBe("0");
    expect(formatNumber(0)).toBe("0");
    expect(formatNumber(2505600, 0)).toBe("2,505,600");
    expect(formatNumber(100.5, 2)).toBe("100.5");
    expect(formatNumber(100, 2)).toBe("100");
  });

  it("returns NaN instead of throwing when a shift leaves the date range", () => {
    const start = at(CHI, "2026-03-07T02:30");
    expect(shift(start, CHI, parts({ days: 1e9 }), 1)).toBeNaN();
    expect(shift(start, CHI, parts({ years: 275000 }), 1)).toBeNaN();
    expect(shift(start, CHI, parts({ years: 1e300 }), -1)).toBeNaN();
    expect(shift(start, CHI, parts({ seconds: 1e300 }), 1)).toBeNaN();
  });

  it("cuts fractional years and months to whole ones where it can be seen", () => {
    expect(wholeCalendarParts(parts({ years: 1.9, months: 0.5, days: 1.5 }))).toEqual(
      parts({ years: 1, months: 0, days: 1.5 }),
    );
  });

  it("moves a reading inside a spring forward gap forward", () => {
    // 02:30 does not exist in Chicago on 2026-03-08.
    expect(isoIn(CHI, at(CHI, "2026-03-08T02:30"))).toBe("2026-03-08T03:30:00-05:00");
    const start = at(CHI, "2026-03-07T02:30");
    const next = shift(start, CHI, parts({ days: 1 }), 1);
    expect(isoIn(CHI, next)).toBe("2026-03-08T03:30:00-05:00");
    expect(next - start).toBe(24 * 3_600_000);
  });

  it("takes the first of a reading that happens twice", () => {
    expect(isoIn(CHI, at(CHI, "2026-11-01T01:30"))).toBe("2026-11-01T01:30:00-05:00");
  });

  it("reports the clock change inside a span", () => {
    const fall = between(at(CHI, "2026-11-01T01:30"), at(CHI, "2026-11-01T02:30"), CHI);
    expect(fall.parts.hours).toBe(1);
    expect(fall.totalMs).toBe(2 * 3_600_000);
    expect(fall.clockShiftMinutes).toBe(-60);
    const plain = between(at(CHI, "2026-08-17T09:00"), at(CHI, "2026-08-18T09:00"), CHI);
    expect(plain.clockShiftMinutes).toBe(0);
  });

  it("reads a bare number as minutes, like the sum mode", () => {
    expect(parseParts("90")).toEqual(parts({ minutes: 90 }));
    expect(parseParts("-5m")).toBeNull();
  });

  it("describes in either clock style", () => {
    const ms = at(CHI, "2026-12-28T21:00");
    expect(describeIn(CHI, ms, true)).toBe("Monday, December 28, 2026 at 9:00 PM");
    expect(describeIn(CHI, at(CHI, "2026-12-28T00:05"), true)).toBe(
      "Monday, December 28, 2026 at 12:05 AM",
    );
  });

  it("pins the leap day rule: Feb 29 to the next Feb 28 is one year", () => {
    const span = between(at(CHI, "2024-02-29T12:00"), at(CHI, "2025-02-28T12:00"), CHI);
    expect(span.iso).toBe("P1Y");
  });

  it("lists renamed cities under the name people search for", () => {
    const spec = buildZoneSpec(["Asia/Calcutta", "Europe/Kiev"], "UTC", "z", "Zone");
    const asia = spec.groups?.find((g) => g.label === "Asia")?.options?.[0];
    expect(asia?.label).toBe("Kolkata (Asia/Calcutta)");
    expect(asia?.synonyms).toContain("calcutta");
    expect(asia?.value).toBe("Asia/Calcutta");
  });
});

import { describe, expect, it } from "vitest";
import { ToolError } from "../types";
import {
  adjustInstant,
  batchToCsv,
  buildZoneGroups,
  dayOfYear,
  detectUnit,
  extractTimestamps,
  formatInstant,
  fromPickerValues,
  isoInZone,
  isoWeek,
  isValidZone,
  offsetMinutes,
  parseInstant,
  relativeTime,
  rfc2822InZone,
  toPickerValues,
  wallParts,
  wallToInstant,
} from "./convert";

const NOW = Date.parse("2026-08-06T21:00:00Z");
const T = 1754521200000; // 2025-08-06T23:00:00Z

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof ToolError) return e.code;
    throw e;
  }
  return "no-error";
}

describe("detectUnit", () => {
  it("goes by digit count", () => {
    expect(detectUnit("0")).toBe("s");
    expect(detectUnit("1754521200")).toBe("s");
    expect(detectUnit("999999999999")).toBe("s");
    expect(detectUnit("1754521200000")).toBe("ms");
    expect(detectUnit("1754521200000000")).toBe("us");
    expect(detectUnit("1754521200000000000")).toBe("ns");
    expect(detectUnit("-1754521200000")).toBe("ms");
    expect(detectUnit("1754521200.5")).toBe("s");
  });
});

describe("parseInstant", () => {
  it("reads all four units to the same instant", () => {
    for (const raw of ["1754521200", "1754521200000", "1754521200000000", "1754521200000000000"]) {
      const parsed = parseInstant(raw, { now: NOW });
      expect(parsed.ms, raw).toBe(T);
      expect(parsed.kind).toBe("unix");
      expect(parsed.unitDetected).toBe(true);
    }
  });

  it("honors a forced unit", () => {
    const parsed = parseInstant("1754521200", { unit: "ms", now: NOW });
    expect(parsed.ms).toBe(1754521200);
    expect(parsed.unit).toBe("ms");
    expect(parsed.unitDetected).toBe(false);
  });

  it("keeps fractional seconds and negative values", () => {
    expect(parseInstant("1754521200.123", { now: NOW }).ms).toBe(T + 123);
    expect(parseInstant("-86400", { now: NOW }).ms).toBe(-86400000);
    expect(parseInstant("0", { now: NOW }).ms).toBe(0);
  });

  it("truncates sub-millisecond digits without losing precision", () => {
    expect(parseInstant("1754521200123456789", { now: NOW }).ms).toBe(T + 123);
  });

  it("strips thousands separators", () => {
    expect(parseInstant("1,754,521,200", { now: NOW }).ms).toBe(T);
    expect(parseInstant("1_754_521_200", { now: NOW }).ms).toBe(T);
  });

  it("reads ISO 8601, with a space or a T", () => {
    expect(parseInstant("2025-08-06T23:00:00Z", { now: NOW })).toEqual({ ms: T, kind: "iso" });
    expect(parseInstant("2025-08-06 23:00:00Z", { now: NOW }).ms).toBe(T);
    expect(parseInstant("2025-08-06T18:00:00-05:00", { now: NOW }).ms).toBe(T);
    expect(parseInstant("2025-08-06 18:00:00 -05:00", { now: NOW }).ms).toBe(T);
  });

  it("reads RFC 2822", () => {
    expect(parseInstant("Wed, 06 Aug 2025 23:00:00 +0000", { now: NOW })).toEqual({
      ms: T,
      kind: "rfc2822",
    });
  });

  it("reads relative phrases against the injected now", () => {
    expect(parseInstant("now", { now: NOW })).toEqual({ ms: NOW, kind: "relative" });
    expect(parseInstant("in 3 hours", { now: NOW }).ms).toBe(NOW + 3 * 3600000);
    expect(parseInstant("2 days ago", { now: NOW }).ms).toBe(NOW - 2 * 86400000);
    expect(parseInstant("+90m", { now: NOW }).ms).toBe(NOW + 90 * 60000);
    expect(parseInstant("-1 week", { now: NOW }).ms).toBe(NOW - 604800000);
    expect(parseInstant("tomorrow", { now: NOW }).ms).toBe(NOW + 86400000);
    expect(parseInstant("Yesterday", { now: NOW }).ms).toBe(NOW - 86400000);
  });

  it("throws typed errors", () => {
    expect(code(() => parseInstant("", { now: NOW }))).toBe("empty-input");
    expect(code(() => parseInstant("   ", { now: NOW }))).toBe("empty-input");
    expect(code(() => parseInstant("not a date", { now: NOW }))).toBe("unparseable-date");
    expect(code(() => parseInstant("5 days", { now: NOW }))).toBe("unparseable-date");
    expect(code(() => parseInstant("99999999999999999999", { unit: "s", now: NOW }))).toBe(
      "out-of-range",
    );
    expect(code(() => parseInstant("9999999999999999", { unit: "ms", now: NOW }))).toBe(
      "out-of-range",
    );
  });
});

describe("zone formatting", () => {
  it("renders ISO with the zone offset", () => {
    expect(isoInZone(T, "UTC")).toBe("2025-08-06T23:00:00Z");
    expect(isoInZone(T, "America/Chicago")).toBe("2025-08-06T18:00:00-05:00");
    expect(isoInZone(T, "Asia/Kolkata")).toBe("2025-08-07T04:30:00+05:30");
    expect(isoInZone(T + 7, "UTC")).toBe("2025-08-06T23:00:00.007Z");
  });

  it("round trips through the engine's parser", () => {
    for (const tz of ["UTC", "America/Chicago", "Asia/Kolkata", "Australia/Sydney"]) {
      expect(Date.parse(isoInZone(T, tz)), tz).toBe(T);
      expect(Date.parse(rfc2822InZone(T, tz)), tz).toBe(T);
    }
  });

  it("renders RFC 2822", () => {
    expect(rfc2822InZone(T, "UTC")).toBe("Wed, 06 Aug 2025 23:00:00 +0000");
    expect(rfc2822InZone(T, "America/Chicago")).toBe("Wed, 06 Aug 2025 18:00:00 -0500");
  });

  it("tracks daylight saving in the offset", () => {
    expect(offsetMinutes(Date.parse("2026-01-15T12:00:00Z"), "America/New_York")).toBe(-300);
    expect(offsetMinutes(Date.parse("2026-07-15T12:00:00Z"), "America/New_York")).toBe(-240);
  });

  it("handles dates before 1970 and before year 1000", () => {
    expect(isoInZone(-86400000, "UTC")).toBe("1969-12-31T00:00:00Z");
    expect(isoInZone(Date.parse("0500-01-01T00:00:00Z"), "UTC")).toBe("0500-01-01T00:00:00Z");
  });

  it("knows a bad zone", () => {
    expect(isValidZone("America/Chicago")).toBe(true);
    expect(isValidZone("Mars/Olympus")).toBe(false);
  });
});

describe("calendar facts", () => {
  it("computes the day of the year", () => {
    expect(dayOfYear(wallParts(Date.parse("2026-01-01T00:00:00Z"), "UTC"))).toBe(1);
    expect(dayOfYear(wallParts(Date.parse("2026-12-31T12:00:00Z"), "UTC"))).toBe(365);
    expect(dayOfYear(wallParts(Date.parse("2024-12-31T12:00:00Z"), "UTC"))).toBe(366);
  });

  it("computes ISO weeks across year boundaries", () => {
    expect(isoWeek(wallParts(Date.parse("2026-01-01T00:00:00Z"), "UTC"))).toEqual({
      year: 2026,
      week: 1,
    });
    expect(isoWeek(wallParts(Date.parse("2021-01-03T00:00:00Z"), "UTC"))).toEqual({
      year: 2020,
      week: 53,
    });
    expect(isoWeek(wallParts(Date.parse("2024-12-30T00:00:00Z"), "UTC"))).toEqual({
      year: 2025,
      week: 1,
    });
  });

  it("computes relative time against the injected now", () => {
    expect(relativeTime(NOW - 3 * 3600000, NOW)).toBe("3 hours ago");
    expect(relativeTime(NOW + 2 * 86400000, NOW)).toBe("in 2 days");
    expect(relativeTime(NOW, NOW)).toBe("now");
    expect(relativeTime(NOW - 400 * 86400000, NOW)).toBe("last year");
  });
});

describe("formatInstant", () => {
  it("lists every representation", () => {
    const rows = formatInstant(T, { tz: "America/Chicago", now: NOW });
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    expect(byKey).toMatchObject({
      s: "1754521200",
      ms: "1754521200000",
      "iso-utc": "2025-08-06T23:00:00Z",
      "iso-zone": "2025-08-06T18:00:00-05:00",
      rfc2822: "Wed, 06 Aug 2025 18:00:00 -0500",
      relative: "12 months ago",
      weekday: "Wednesday",
      week: "Week 32 of 2025 (2025-W32)",
      doy: "218",
    });
    expect(byKey.human).toContain("August 6, 2025");
  });

  it("drops the duplicate ISO row in UTC and uses the zone label", () => {
    const rows = formatInstant(T, { tz: "UTC", now: NOW });
    expect(rows.find((r) => r.key === "iso-zone")).toBeUndefined();
    const local = formatInstant(T, { tz: "Asia/Tokyo", zoneLabel: "Local time", now: NOW });
    expect(local.find((r) => r.key === "human")?.label).toBe("Local time");
    expect(local.find((r) => r.key === "iso-zone")?.label).toBe("ISO 8601 (Local time)");
    // Past midnight in Tokyo, so the weekday differs from UTC.
    expect(local.find((r) => r.key === "weekday")?.value).toBe("Thursday");
  });
});

describe("picker bridge", () => {
  it("round trips an instant through picker values", () => {
    for (const tz of ["UTC", "America/Chicago", "Asia/Kolkata"]) {
      const { date, time } = toPickerValues(T, tz);
      expect(fromPickerValues(date, time, tz), tz).toBe(T);
    }
    expect(toPickerValues(T, "America/Chicago")).toEqual({
      date: "2025-08-06",
      time: "18:00:00",
    });
  });

  it("accepts a time without seconds and rejects junk", () => {
    expect(fromPickerValues("2025-08-06", "23:00", "UTC")).toBe(T);
    expect(fromPickerValues("2025-08-06", "", "UTC")).toBe(Date.parse("2025-08-06T00:00:00Z"));
    expect(fromPickerValues("", "23:00", "UTC")).toBeNull();
    expect(fromPickerValues("2025-08-06", "bad", "UTC")).toBeNull();
  });

  it("resolves a skipped hour forward and an ambiguous hour to the first pass", () => {
    // 02:30 does not exist on 2026-03-08 in New York.
    const gap = wallToInstant(
      { year: 2026, month: 3, day: 8, hour: 2, minute: 30, second: 0 },
      "America/New_York",
    );
    expect(new Date(gap).toISOString()).toBe("2026-03-08T07:30:00.000Z");
    // 01:30 happens twice on 2026-11-01.
    const fold = wallToInstant(
      { year: 2026, month: 11, day: 1, hour: 1, minute: 30, second: 0 },
      "America/New_York",
    );
    expect(new Date(fold).toISOString()).toBe("2026-11-01T05:30:00.000Z");
  });
});

describe("adjustInstant", () => {
  it("steps by minute and hour", () => {
    expect(adjustInstant(T, "plus-minute", "UTC")).toBe(T + 60000);
    expect(adjustInstant(T, "minus-minute", "UTC")).toBe(T - 60000);
    expect(adjustInstant(T, "plus-hour", "UTC")).toBe(T + 3600000);
    expect(adjustInstant(T, "minus-hour", "UTC")).toBe(T - 3600000);
  });

  it("steps a day while keeping the wall clock across DST", () => {
    const before = Date.parse("2026-03-07T12:00:00-05:00");
    const after = adjustInstant(before, "plus-day", "America/New_York");
    expect(isoInZone(after, "America/New_York")).toBe("2026-03-08T12:00:00-04:00");
    expect(adjustInstant(after, "minus-day", "America/New_York")).toBe(before);
  });

  it("rolls over month and year ends", () => {
    const eve = Date.parse("2026-12-31T10:00:00Z");
    expect(isoInZone(adjustInstant(eve, "plus-day", "UTC"), "UTC")).toBe("2027-01-01T10:00:00Z");
    const first = Date.parse("2026-03-01T10:00:00Z");
    expect(isoInZone(adjustInstant(first, "minus-day", "UTC"), "UTC")).toBe("2026-02-28T10:00:00Z");
  });

  it("snaps to the start and end of the zone's day", () => {
    expect(isoInZone(adjustInstant(T, "start-of-day", "America/Chicago"), "America/Chicago")).toBe(
      "2025-08-06T00:00:00-05:00",
    );
    expect(isoInZone(adjustInstant(T, "end-of-day", "America/Chicago"), "America/Chicago")).toBe(
      "2025-08-06T23:59:59-05:00",
    );
  });
});

describe("extractTimestamps", () => {
  it("reads one timestamp per line", () => {
    const { rows, truncated } = extractTimestamps(
      "1754521200\n\n1754521200000\n2025-08-06T23:00:00Z\n",
      { now: NOW },
    );
    expect(truncated).toBe(false);
    expect(rows.map((r) => [r.line, r.ms, r.kind])).toEqual([
      [1, T, "unix"],
      [3, T, "unix"],
      [4, T, "iso"],
    ]);
  });

  it("finds timestamps embedded in log lines", () => {
    const log = [
      "[1754521200] worker started pid=4821",
      'level=info ts=2025-08-06T23:00:00Z msg="ready" port=8080',
      '{"time":1754521200000,"status":200,"bytes":51234}',
      "no timestamp here, just 42 items and id 123456",
    ].join("\n");
    const { rows } = extractTimestamps(log, { now: NOW });
    expect(rows.map((r) => [r.line, r.source, r.ms])).toEqual([
      [1, "1754521200", T],
      [2, "2025-08-06T23:00:00Z", T],
      [3, "1754521200000", T],
    ]);
  });

  it("does not read stray prose or short numbers as dates", () => {
    expect(extractTimestamps("item 5\nhello world\n12345", { now: NOW }).rows).toEqual([
      { line: 3, source: "12345", ms: 12345000, kind: "unix", unit: "s", unitDetected: true },
    ]);
  });

  it("applies a forced unit", () => {
    const { rows } = extractTimestamps("1754521200", { unit: "ms", now: NOW });
    expect(rows[0].ms).toBe(1754521200);
  });

  it("handles CRLF and empty input", () => {
    expect(extractTimestamps("1754521200\r\n1754521201\r\n", { now: NOW }).rows).toHaveLength(2);
    expect(extractTimestamps("", { now: NOW })).toEqual({ rows: [], truncated: false });
  });
});

describe("batchToCsv", () => {
  it("writes a header and one line per row", () => {
    const { rows } = extractTimestamps("1754521200\n[1754521200] a, b", { now: NOW });
    expect(batchToCsv(rows, "UTC")).toBe(
      "line,source,unix_seconds,unix_milliseconds,iso_utc\n" +
        "1,1754521200,1754521200,1754521200000,2025-08-06T23:00:00Z\n" +
        "2,1754521200,1754521200,1754521200000,2025-08-06T23:00:00Z\n",
    );
  });

  it("adds the zone column and quotes cells that need it", () => {
    const csv = batchToCsv(
      [{ line: 1, source: 'a "quoted", cell', ms: T, kind: "date" }],
      "America/Chicago",
    );
    const [header, row] = csv.trim().split("\n");
    expect(header).toBe("line,source,unix_seconds,unix_milliseconds,iso_utc,iso_America/Chicago");
    expect(row).toBe(
      '1,"a ""quoted"", cell",1754521200,1754521200000,2025-08-06T23:00:00Z,2025-08-06T18:00:00-05:00',
    );
  });
});

describe("buildZoneGroups", () => {
  it("pins UTC and local, then groups by region", () => {
    const groups = buildZoneGroups(
      ["Africa/Cairo", "America/Chicago", "America/Argentina/Buenos_Aires", "Europe/Berlin", "UTC"],
      "America/Chicago",
    );
    expect(groups.map((g) => g.label)).toEqual([
      "Universal and local",
      "Africa",
      "Americas",
      "Europe",
    ]);
    expect(groups[0].options.map((o) => o.value)).toEqual(["UTC", "local"]);
    expect(groups[0].options[1].label).toBe("Local time (America/Chicago)");
    const americas = groups[2].options;
    expect(americas.find((o) => o.value === "America/Chicago")?.synonyms).toContain("central");
    expect(americas.find((o) => o.value === "America/Argentina/Buenos_Aires")?.synonyms[0]).toBe(
      "argentina buenos aires",
    );
  });
});

describe("round 2 regressions", () => {
  it("reads a date with no offset as wall time in the requested zone", () => {
    const utc = parseInstant("2025-08-06 23:00", { now: NOW });
    expect(utc).toEqual({ ms: T, kind: "iso", zoneAssumed: true });
    const chicago = parseInstant("2025-08-06 23:00", { now: NOW, tz: "America/Chicago" });
    expect(new Date(chicago.ms).toISOString()).toBe("2025-08-07T04:00:00.000Z");
    expect(parseInstant("2025-08-06", { now: NOW, tz: "Asia/Kolkata" }).ms).toBe(
      Date.parse("2025-08-05T18:30:00Z"),
    );
    // An explicit offset always wins over the requested zone.
    const explicit = parseInstant("2025-08-06T23:00:00Z", { now: NOW, tz: "America/Chicago" });
    expect(explicit).toEqual({ ms: T, kind: "iso" });
  });

  it("applies the same zone rule to free-form dates, whatever the device zone", () => {
    const utc = parseInstant("August 6 2025 23:00", { now: NOW });
    expect(utc.ms).toBe(T);
    expect(utc.zoneAssumed).toBe(true);
    expect(parseInstant("August 6 2025", { now: NOW, tz: "America/Chicago" }).ms).toBe(
      Date.parse("2025-08-06T05:00:00Z"),
    );
    const named = parseInstant("August 6 2025 23:00 GMT", { now: NOW, tz: "America/Chicago" });
    expect(named.ms).toBe(T);
    expect(named.zoneAssumed).toBeUndefined();
  });

  it("rejects impossible dates instead of rolling them over", () => {
    expect(code(() => parseInstant("2025-02-30", { now: NOW }))).toBe("invalid-date");
    expect(code(() => parseInstant("2025-13-01T00:00:00Z", { now: NOW }))).toBe("invalid-date");
    expect(code(() => parseInstant("2025-04-31 10:00", { now: NOW }))).toBe("invalid-date");
    expect(code(() => parseInstant("2025-08-06T24:00:00Z", { now: NOW }))).toBe("invalid-date");
    expect(code(() => parseInstant("2025-08-06T23:61:00Z", { now: NOW }))).toBe("invalid-date");
    expect(parseInstant("2024-02-29", { now: NOW }).ms).toBe(Date.parse("2024-02-29T00:00:00Z"));
    expect(code(() => parseInstant("2025-02-29", { now: NOW }))).toBe("invalid-date");
  });

  it("keeps fractions and offsets exact", () => {
    expect(parseInstant("2025-08-06T23:00:00.250Z", { now: NOW }).ms).toBe(T + 250);
    expect(parseInstant("2025-08-07T04:30:00+05:30", { now: NOW }).ms).toBe(T);
    expect(parseInstant("2025-08-06T18:00:00-0500", { now: NOW }).ms).toBe(T);
  });

  it("reads the GNU date @ form", () => {
    expect(parseInstant("@1754521200", { now: NOW }).ms).toBe(T);
  });

  it("carries the zone into batch extraction", () => {
    const { rows } = extractTimestamps("2025-08-06 23:00:00 foo", {
      now: NOW,
      tz: "America/Chicago",
    });
    expect(new Date(rows[0].ms).toISOString()).toBe("2025-08-07T04:00:00.000Z");
    expect(extractTimestamps("2025-08-06 23:00:00 foo", { now: NOW }).rows[0].ms).toBe(T);
  });

  it("treats a hyphen glued to a digit run as a separator in log text", () => {
    expect(extractTimestamps("job id-1754521200 done", { now: NOW }).rows).toEqual([]);
    expect(extractTimestamps("ts=1754521200 done", { now: NOW }).rows).toHaveLength(1);
  });

  it("gives the pickers nothing outside the years they can hold", () => {
    expect(toPickerValues(253402300800000, "UTC")).toEqual({ date: "", time: "" });
    expect(toPickerValues(T, "UTC").date).toBe("2025-08-06");
  });

  it("makes renamed zones findable under either name", () => {
    const groups = [
      ...buildZoneGroups(["Asia/Calcutta", "Europe/Kiev"], "UTC"),
      ...buildZoneGroups(["Asia/Kolkata"], "UTC"),
    ];
    const find = (value: string) =>
      groups.flatMap((g) => g.options).find((o) => o.value === value)?.synonyms ?? [];
    expect(find("Asia/Calcutta")).toContain("kolkata");
    expect(find("Asia/Calcutta")).toContain("india");
    expect(find("Europe/Kiev")).toContain("kyiv");
    expect(find("Asia/Kolkata")).toContain("calcutta");
  });
});

describe("round 3: zone labels", () => {
  it("labels a retired zone id with its current name and keeps the id as the value", () => {
    const groups = buildZoneGroups(["Asia/Calcutta", "Asia/Tokyo", "Europe/Kiev"], "Asia/Calcutta");
    const options = groups.flatMap((g) => g.options);
    const calcutta = options.find((o) => o.value === "Asia/Calcutta");
    expect(calcutta?.label).toBe("Asia/Kolkata");
    expect(options.find((o) => o.value === "Europe/Kiev")?.label).toBe("Europe/Kyiv");
    expect(groups[0].options[1].label).toBe("Local time (Asia/Kolkata)");
    // Sorted by the label people read.
    const asia = groups.find((g) => g.label === "Asia")?.options.map((o) => o.label);
    expect(asia).toEqual(["Asia/Kolkata", "Asia/Tokyo"]);
  });

  it("drops a retired spelling when the current one is also listed", () => {
    const groups = buildZoneGroups(["Asia/Calcutta", "Asia/Kolkata"], "UTC");
    const values = groups.flatMap((g) => g.options).map((o) => o.value);
    expect(values).toEqual(["UTC", "local", "Asia/Kolkata"]);
  });
});

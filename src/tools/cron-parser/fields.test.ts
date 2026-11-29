import { describe, expect, it } from "vitest";
import {
  DIALECTS,
  PRESETS,
  convertDialect,
  dayBuckets,
  describeFields,
  expandStartStep,
  detectDialect,
  explainField,
  fromStandard,
  joinFields,
  normalizeExpression,
  relativeFrom,
  splitExpression,
  toCroner,
  toStandard,
  upcomingRuns,
  validateField,
  validateFields,
  zoneSynonyms,
  modernZoneName,
  dedupeZones,
  type Dialect,
} from "./fields";

const FROM = new Date("2026-11-28T00:00:00Z"); // a Saturday

function def(dialect: Dialect, key: string) {
  const found = DIALECTS[dialect].fields.find((f) => f.key === key);
  if (!found) throw new Error(`no ${key}`);
  return found;
}

describe("splitExpression and joinFields", () => {
  it("splits a standard expression into its five fields", () => {
    expect(splitExpression("  */15   9-17 * * 1-5 ", "standard")).toEqual({
      fields: ["*/15", "9-17", "*", "*", "1-5"],
    });
  });

  it("round trips through joinFields", () => {
    const { fields } = splitExpression("0 */15 9-17 * * 1-5", "seconds");
    expect(joinFields(fields)).toBe("0 */15 9-17 * * 1-5");
  });

  it("leaves the optional Quartz year blank and drops it on join", () => {
    const { fields, error } = splitExpression("0 0 12 ? * MON-FRI", "quartz");
    expect(error).toBeUndefined();
    expect(fields).toEqual(["0", "0", "12", "?", "*", "MON-FRI", ""]);
    expect(joinFields(fields)).toBe("0 0 12 ? * MON-FRI");
  });

  it("reports a field count that does not fit the dialect", () => {
    const { error } = splitExpression("* * * *", "standard");
    expect(error).toContain("5 fields");
    expect(error).toContain("this one has 4");
    expect(splitExpression("* * * * *", "quartz").error).toContain("6 or 7");
  });

  it("expands @shortcuts into the dialect", () => {
    expect(splitExpression("@daily", "standard")).toEqual({
      fields: ["0", "0", "*", "*", "*"],
      macro: "@daily",
    });
    expect(joinFields(splitExpression("@weekly", "quartz").fields)).toBe("0 0 0 ? * 1");
    expect(splitExpression("@nope", "standard").error).toContain("Unknown shortcut");
  });

  it("unwraps an EventBridge cron() wrapper", () => {
    expect(normalizeExpression("cron(0 12 * * ? *)")).toBe("0 12 * * ? *");
    expect(splitExpression("cron(0 12 * * ? *)", "aws").fields).toEqual([
      "0",
      "12",
      "*",
      "*",
      "?",
      "*",
    ]);
  });

  it("fills blank fields with a star when joining", () => {
    expect(joinFields(["0", "", "*", "*", "*"])).toBe("0 * * * *");
  });

  it("returns blank fields for empty input", () => {
    expect(splitExpression("", "standard")).toEqual({ fields: ["", "", "", "", ""] });
  });
});

describe("fromStandard", () => {
  it("adds a seconds column", () => {
    expect(fromStandard("*/5 * * * *", "seconds")).toBe("0 */5 * * * *");
  });

  it("shifts weekdays and places the question mark for Quartz", () => {
    expect(fromStandard("0 9 * * 1-5", "quartz")).toBe("0 0 9 ? * 2-6");
    expect(fromStandard("0 0 1 * *", "quartz")).toBe("0 0 0 1 * ?");
    expect(fromStandard("0 10 * * 0,6", "quartz")).toBe("0 0 10 ? * 1,7");
    expect(fromStandard("0 0 * * 7", "quartz")).toBe("0 0 0 ? * 1");
  });

  it("appends a year for EventBridge", () => {
    expect(fromStandard("0 9 * * 1-5", "aws")).toBe("0 9 ? * 2-6 *");
  });

  it("produces a valid expression in every dialect for every preset", () => {
    for (const dialect of ["standard", "seconds", "quartz", "aws"] as Dialect[]) {
      for (const preset of PRESETS) {
        const { fields, error } = splitExpression(fromStandard(preset.expr, dialect), dialect);
        expect(error, `${dialect} ${preset.label}`).toBeUndefined();
        const check = validateFields(fields, dialect);
        expect(check.error, `${dialect} ${preset.label}`).toBeNull();
        expect(check.fieldErrors.filter(Boolean), `${dialect} ${preset.label}`).toEqual([]);
        expect(upcomingRuns(fields, dialect, { tz: "UTC", from: FROM, count: 1 })).toHaveLength(1);
      }
    }
  });

  it("keeps presets equivalent across dialects", () => {
    for (const preset of PRESETS) {
      const expected = upcomingRuns(splitExpression(preset.expr, "standard").fields, "standard", {
        tz: "UTC",
        from: FROM,
        count: 5,
      }).map((d) => d.toISOString());
      for (const dialect of ["seconds", "quartz", "aws"] as Dialect[]) {
        const fields = splitExpression(fromStandard(preset.expr, dialect), dialect).fields;
        expect(
          upcomingRuns(fields, dialect, { tz: "UTC", from: FROM, count: 5 }).map((d) =>
            d.toISOString(),
          ),
          `${dialect} ${preset.label}`,
        ).toEqual(expected);
      }
    }
  });
});

describe("detectDialect", () => {
  it("judges by shape", () => {
    expect(detectDialect("* * * * *")).toBe("standard");
    expect(detectDialect("@daily")).toBe("standard");
    expect(detectDialect("0 * * * * *")).toBe("seconds");
    expect(detectDialect("0 0 12 ? * MON-FRI")).toBe("quartz");
    expect(detectDialect("0 0 12 ? * MON-FRI 2027")).toBe("quartz");
    expect(detectDialect("0 12 ? * MON-FRI 2027")).toBe("aws");
    expect(detectDialect("cron(0 12 * * ? *)")).toBe("aws");
    expect(detectDialect("* * *")).toBeNull();
    expect(detectDialect("")).toBeNull();
  });
});

describe("validateField", () => {
  it("accepts the ordinary forms", () => {
    const minute = def("standard", "minute");
    for (const ok of ["*", "5", "*/15", "0-30", "0-30/5", "5/10", "1,2,3", "0,15-20,*/30"]) {
      expect(validateField(minute, ok, "standard"), ok).toBeNull();
    }
    expect(validateField(def("standard", "month"), "JAN-MAR", "standard")).toBeNull();
    expect(validateField(def("standard", "dow"), "mon,wed,fri", "standard")).toBeNull();
    expect(validateField(def("standard", "dow"), "7", "standard")).toBeNull();
  });

  it("rejects out of range values and names the range", () => {
    expect(validateField(def("standard", "minute"), "60", "standard")).toContain("0 to 59");
    expect(validateField(def("standard", "hour"), "24", "standard")).toContain("out of range");
    expect(validateField(def("quartz", "dow"), "0", "quartz")).toContain("1 to 7");
    expect(validateField(def("standard", "month"), "FOO", "standard")).toContain("not a valid");
  });

  it("rejects malformed steps, ranges and lists", () => {
    const minute = def("standard", "minute");
    expect(validateField(minute, "*/0", "standard")).toContain("step");
    expect(validateField(minute, "*/x", "standard")).toContain("step");
    expect(validateField(minute, "1/2/3", "standard")).toContain("more than one slash");
    expect(validateField(minute, "30-10", "standard")).toContain("backwards");
    expect(validateField(minute, "1,,2", "standard")).toContain("empty item");
    expect(validateField(minute, "1-", "standard")).toContain("not a valid range");
    expect(validateField(minute, "", "standard")).toContain("required");
    expect(validateField(minute, "*/90", "standard")).toContain("larger than");
  });

  it("only allows a question mark in the day fields of Quartz and EventBridge", () => {
    expect(validateField(def("quartz", "dom"), "?", "quartz")).toBeNull();
    expect(validateField(def("aws", "dow"), "?", "aws")).toBeNull();
    expect(validateField(def("standard", "dom"), "?", "standard")).toContain("Use * instead");
    expect(validateField(def("quartz", "hour"), "?", "quartz")).toContain("two day fields");
    expect(validateField(def("quartz", "dom"), "?,5", "quartz")).toContain("whole field");
  });

  it("understands L, W and # in the day fields", () => {
    expect(validateField(def("quartz", "dom"), "L", "quartz")).toBeNull();
    expect(validateField(def("quartz", "dom"), "15W", "quartz")).toBeNull();
    expect(validateField(def("quartz", "dom"), "LW", "quartz")).toBeNull();
    expect(validateField(def("quartz", "dom"), "40W", "quartz")).toContain("out of range");
    expect(validateField(def("quartz", "dow"), "6L", "quartz")).toBeNull();
    expect(validateField(def("quartz", "dow"), "FRI#3", "quartz")).toBeNull();
    expect(validateField(def("quartz", "dow"), "6#6", "quartz")).toContain("1 to 5");
  });

  it("lets the optional year stay empty", () => {
    expect(validateField(def("quartz", "year"), "", "quartz")).toBeNull();
    expect(validateField(def("aws", "year"), "", "aws")).toContain("required");
    expect(validateField(def("aws", "year"), "2027-2030", "aws")).toBeNull();
  });
});

describe("validateFields", () => {
  it("requires exactly one question mark in Quartz", () => {
    expect(validateFields(["0", "0", "12", "*", "*", "*", ""], "quartz").error).toContain(
      "question mark",
    );
    expect(validateFields(["0", "0", "12", "?", "*", "?", ""], "quartz").error).toContain(
      "cannot both",
    );
    expect(validateFields(["0", "0", "12", "?", "*", "*", ""], "quartz").error).toBeNull();
  });

  it("has no cross field rule in standard cron", () => {
    expect(validateFields(["0", "0", "13", "*", "5"], "standard")).toEqual({
      fieldErrors: [null, null, null, null, null],
      error: null,
    });
  });

  it("pins the error on the field that caused it", () => {
    const check = validateFields(["61", "0", "*", "*", "*"], "standard");
    expect(check.fieldErrors[0]).toContain("out of range");
    expect(check.fieldErrors.slice(1)).toEqual([null, null, null, null]);
  });
});

describe("explainField", () => {
  it("reads the common forms", () => {
    expect(explainField(def("standard", "minute"), "*")).toBe("every minute");
    expect(explainField(def("standard", "minute"), "*/15")).toBe("every 15 minutes");
    expect(explainField(def("standard", "minute"), "0")).toBe("at minute 0");
    expect(explainField(def("standard", "hour"), "9-17")).toBe("09:00 through 17:00");
    expect(explainField(def("standard", "hour"), "9")).toBe("during the 09:00 hour");
    expect(explainField(def("standard", "dow"), "1-5")).toBe("Monday through Friday");
    expect(explainField(def("standard", "dow"), "0,6")).toBe("on Sunday and on Saturday");
    expect(explainField(def("standard", "dow"), "7")).toBe("on Sunday");
    expect(explainField(def("standard", "month"), "JAN")).toBe("in January");
    expect(explainField(def("standard", "dom"), "1")).toBe("on day 1");
    expect(explainField(def("standard", "minute"), "5/10")).toBe("every 10 minutes starting at 5");
    expect(explainField(def("standard", "minute"), "0-30/5")).toBe(
      "every 5 minutes from 0 through 30",
    );
  });

  it("uses one-based weekdays for Quartz", () => {
    expect(explainField(def("quartz", "dow"), "2-6")).toBe("Monday through Friday");
    expect(explainField(def("quartz", "dow"), "6L")).toBe("on the last Friday of the month");
    expect(explainField(def("quartz", "dow"), "6#3")).toBe("on the third Friday of the month");
    expect(explainField(def("quartz", "dom"), "?")).toBe("no specific value");
    expect(explainField(def("quartz", "dom"), "L")).toBe("on the last day of the month");
    expect(explainField(def("quartz", "dom"), "15W")).toBe("on the weekday nearest day 15");
    expect(explainField(def("quartz", "year"), "")).toBe("any year");
  });

  it("never throws on junk", () => {
    expect(explainField(def("standard", "minute"), "a-b/c")).toBeTypeOf("string");
    expect(explainField(def("standard", "minute"), "")).toBe("");
  });
});

describe("evaluation", () => {
  it("maps each dialect onto croner", () => {
    expect(toCroner(["0", "9", "*", "*", "1-5"], "standard")).toEqual({
      pattern: "0 9 * * 1-5",
      mode: "5-part",
      alternativeWeekdays: false,
    });
    expect(toCroner(["0", "0", "9", "?", "*", "2-6", ""], "quartz")).toEqual({
      pattern: "0 0 9 * * 2-6",
      mode: "6-part",
      alternativeWeekdays: true,
    });
    expect(toCroner(["0", "9", "?", "*", "2-6", "*"], "aws")).toEqual({
      pattern: "0 0 9 * * 2-6 *",
      mode: "7-part",
      alternativeWeekdays: true,
    });
  });

  it("fires Quartz MON-FRI on weekdays only", () => {
    const runs = upcomingRuns(["0", "0", "12", "?", "*", "2-6", ""], "quartz", {
      tz: "UTC",
      from: FROM,
      count: 3,
    });
    expect(runs.map((d) => d.toISOString())).toEqual([
      "2026-11-30T12:00:00.000Z",
      "2026-12-01T12:00:00.000Z",
      "2026-12-02T12:00:00.000Z",
    ]);
  });

  it("honors a Quartz year", () => {
    const runs = upcomingRuns(["0", "0", "0", "1", "1", "?", "2030"], "quartz", {
      tz: "UTC",
      from: FROM,
      count: 2,
    });
    expect(runs.map((d) => d.toISOString())).toEqual(["2030-01-01T00:00:00.000Z"]);
  });

  it("describes each dialect in English", () => {
    expect(describeFields(["0", "9", "*", "*", "1-5"], "standard")).toBe(
      "At 09:00 AM, Monday through Friday",
    );
    expect(describeFields(["0", "0", "12", "?", "*", "2-6", ""], "quartz")).toBe(
      "At 12:00 PM, Monday through Friday",
    );
    expect(describeFields(["0", "12", "?", "*", "2-6", "*"], "aws")).toBe(
      "At 12:00 PM, Monday through Friday",
    );
  });

  it("throws a clean message for an expression croner rejects", () => {
    expect(() =>
      upcomingRuns(["99", "*", "*", "*", "*"], "standard", { tz: "UTC", from: FROM, count: 1 }),
    ).toThrow();
  });
});

describe("dayBuckets", () => {
  it("marks the days a weekday schedule fires", () => {
    const buckets = dayBuckets(["0", "9", "*", "*", "1-5"], "standard", {
      tz: "UTC",
      from: FROM,
      days: 7,
    });
    expect(buckets.map((b) => b.date)).toEqual([
      "2026-11-28",
      "2026-11-29",
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
    ]);
    expect(buckets.map((b) => b.count)).toEqual([0, 0, 1, 1, 1, 1, 1]);
    expect(buckets[0].weekday).toBe("Sat");
    expect(buckets[2].first?.toISOString()).toBe("2026-11-30T09:00:00.000Z");
  });

  it("caps a busy day", () => {
    const [first] = dayBuckets(["*", "*", "*", "*", "*"], "standard", {
      tz: "UTC",
      from: FROM,
      days: 1,
      cap: 10,
    });
    expect(first.count).toBe(10);
    expect(first.capped).toBe(true);
  });

  it("buckets by the calendar of the chosen zone", () => {
    // 03:00 UTC is still the previous evening in Chicago.
    const buckets = dayBuckets(["0", "3", "*", "*", "*"], "standard", {
      tz: "UTC",
      from: FROM,
      days: 2,
    });
    expect(buckets.map((b) => b.count)).toEqual([1, 1]);
    const chicago = dayBuckets(["0", "21", "*", "*", "*"], "standard", {
      tz: "America/Chicago",
      from: new Date("2026-11-28T12:00:00Z"),
      days: 2,
    });
    expect(chicago[0].date).toBe("2026-11-28");
    expect(chicago[0].first?.toISOString()).toBe("2026-11-29T03:00:00.000Z");
  });

  it("only counts what is still ahead on the first day", () => {
    const [today] = dayBuckets(["0", "9", "*", "*", "*"], "standard", {
      tz: "UTC",
      from: new Date("2026-11-28T10:00:00Z"),
      days: 1,
    });
    expect(today.count).toBe(0);
  });
});

describe("relativeFrom", () => {
  it("picks the largest whole unit", () => {
    const now = new Date("2026-11-28T00:00:00Z");
    expect(relativeFrom(new Date("2026-11-28T03:00:00Z"), now)).toBe("in 3 hours");
    expect(relativeFrom(new Date("2026-11-30T00:00:00Z"), now)).toBe("in 2 days");
    expect(relativeFrom(new Date("2026-11-28T00:00:45Z"), now)).toBe("in 45 seconds");
  });
});

describe("convertDialect", () => {
  it("carries an expression between dialects", () => {
    const quartz = splitExpression("0 0 9 ? * 2-6", "quartz").fields;
    expect(toStandard(quartz, "quartz")).toBe("0 9 * * 1-5");
    expect(convertDialect(quartz, "quartz", "aws")).toBe("0 9 ? * 2-6 *");
    expect(convertDialect(quartz, "quartz", "seconds")).toBe("0 0 9 * * 1-5");
    expect(convertDialect(["0", "9", "*", "*", "1-5"], "standard", "standard")).toBe("0 9 * * 1-5");
  });

  it("keeps the week number of a # form while renumbering the day", () => {
    expect(toStandard(["0", "0", "12", "?", "*", "6#3", ""], "quartz")).toBe("0 12 * * 5#3");
    expect(fromStandard("0 12 * * 5#3", "quartz")).toBe("0 0 12 ? * 6#3");
  });

  it("returns null when the target cannot say it", () => {
    expect(toStandard(["30", "0", "9", "*", "*", "*"], "seconds")).toBeNull();
    expect(toStandard(["0", "0", "9", "?", "*", "2", "2030"], "quartz")).toBeNull();
    expect(toStandard(["0", "9", "15", "*", "2", "*"], "aws")).toBeNull();
    expect(convertDialect(["", "", "", "", ""], "standard", "quartz")).toBeNull();
  });
});

describe("round 2 regressions", () => {
  const runs = (expr: string, dialect: Dialect, count = 3) =>
    upcomingRuns(splitExpression(expr, dialect).fields, dialect, {
      tz: "UTC",
      from: FROM,
      count,
    }).map((d) => d.toISOString());

  it("expands start/step into the range it means", () => {
    expect(expandStartStep(def("quartz", "minute"), "0/15")).toBe("0-59/15");
    expect(expandStartStep(def("standard", "minute"), "5/20,*/7,1-10/2")).toBe(
      "5-59/20,*/7,1-10/2",
    );
    expect(expandStartStep(def("quartz", "dom"), "1/5")).toBe("1-31/5");
    expect(expandStartStep(def("standard", "dow"), "1/2")).toBe("1-6/2");
    expect(expandStartStep(def("quartz", "dow"), "MON/2")).toBe("2-7/2");
    expect(expandStartStep(def("standard", "month"), "JAN/3")).toBe("1-12/3");
    expect(expandStartStep(def("standard", "minute"), "*")).toBe("*");
  });

  it("evaluates start/step in every dialect", () => {
    expect(runs("0 0/15 * ? * *", "quartz")).toEqual([
      "2026-11-28T00:15:00.000Z",
      "2026-11-28T00:30:00.000Z",
      "2026-11-28T00:45:00.000Z",
    ]);
    expect(runs("5/20 * * * *", "standard")).toEqual([
      "2026-11-28T00:05:00.000Z",
      "2026-11-28T00:25:00.000Z",
      "2026-11-28T00:45:00.000Z",
    ]);
    expect(runs("0 0 12 1/5 * ?", "quartz", 2)).toEqual([
      "2026-12-01T12:00:00.000Z",
      "2026-12-06T12:00:00.000Z",
    ]);
    expect(runs("cron(0/15 * ? * MON-FRI *)", "aws", 1)).toEqual(["2026-11-30T00:00:00.000Z"]);
  });

  it("evaluates and describes each dialect's own example", () => {
    for (const dialect of ["standard", "seconds", "quartz", "aws"] as Dialect[]) {
      const { fields, error } = splitExpression(DIALECTS[dialect].example, dialect);
      expect(error, dialect).toBeUndefined();
      expect(validateFields(fields, dialect).error, dialect).toBeNull();
      expect(
        upcomingRuns(fields, dialect, { tz: "UTC", from: FROM, count: 1 }),
        dialect,
      ).toHaveLength(1);
      expect(describeFields(fields, dialect), dialect).toContain("15 minutes");
      expect(dayBuckets(fields, dialect, { tz: "UTC", from: FROM, days: 3 })).toHaveLength(3);
    }
  });

  it("explains EventBridge rate expressions and @reboot instead of counting fields", () => {
    expect(splitExpression("rate(5 minutes)", "aws").error).toContain("rate");
    expect(splitExpression("@reboot", "standard").error).toContain("no schedule");
  });

  it("makes renamed zones findable under either name", () => {
    expect(zoneSynonyms("Asia/Calcutta")).toEqual(["calcutta", "kolkata"]);
    expect(zoneSynonyms("Europe/Kyiv")).toEqual(["kyiv", "kiev"]);
    expect(zoneSynonyms("America/Argentina/Buenos_Aires")).toContain("argentina buenos aires");
  });
});

describe("round 3: zone labels", () => {
  it("names a retired zone by its current spelling", () => {
    expect(modernZoneName("Asia/Calcutta")).toBe("Asia/Kolkata");
    expect(modernZoneName("Europe/Kiev")).toBe("Europe/Kyiv");
    expect(modernZoneName("Europe/Berlin")).toBe("Europe/Berlin");
  });

  it("keeps only one spelling of a renamed zone", () => {
    expect(dedupeZones(["Asia/Calcutta", "Asia/Kolkata", "Europe/Kiev"])).toEqual([
      "Asia/Kolkata",
      "Europe/Kiev",
    ]);
  });
});

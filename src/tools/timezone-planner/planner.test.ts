import { describe, expect, it } from "vitest";
import {
  bandOf,
  bestOverlaps,
  buildZoneSpec,
  cityOf,
  dstWarning,
  hourCells,
  isoInZone,
  meetingBand,
  planFromFragment,
  planToFragment,
  startOfDay,
  summaryBlock,
  summaryLine,
  zoneFromId,
  zoneId,
} from "./planner";
import type { Zone } from "./index";

function z(id: string): Zone {
  const zone = zoneFromId(id);
  if (!zone) throw new Error(`bad zone ${id}`);
  return zone;
}

const CHICAGO = z("America/Chicago");
const LONDON = z("Europe/London");
const TOKYO = z("Asia/Tokyo");
// 2026-08-18 00:00 in Chicago is 05:00 UTC (CDT).
const AUG18 = Date.UTC(2026, 7, 18, 5, 0);

describe("zones", () => {
  it("resolves IANA names, cities and offsets", () => {
    expect(zoneId(z("Europe/Berlin"))).toBe("Europe/Berlin");
    expect(zoneId(z("nyc"))).toBe("America/New_York");
    expect(zoneId(z("UTC+5:30"))).toBe("UTC+05:30");
    expect(zoneFromId("Not/AZone")).toBeNull();
  });

  it("round trips an offset id", () => {
    const zone = z(zoneId(z("UTC+5:30")));
    expect(zone.fixed).toBe(330);
  });

  it("reads a city out of a zone name", () => {
    expect(cityOf("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
    expect(cityOf("UTC")).toBe("UTC");
  });
});

describe("bands and cells", () => {
  it("classifies hours against the working day", () => {
    expect(bandOf(9, 0, 9, 17)).toBe("work");
    expect(bandOf(16, 59, 9, 17)).toBe("work");
    expect(bandOf(17, 0, 9, 17)).toBe("edge");
    expect(bandOf(7, 0, 9, 17)).toBe("edge");
    expect(bandOf(6, 59, 9, 17)).toBe("night");
    expect(bandOf(19, 0, 9, 17)).toBe("night");
  });

  it("builds aligned strips", () => {
    const start = startOfDay(CHICAGO, { year: 2026, month: 8, day: 18 });
    expect(start).toBe(AUG18);
    const a = hourCells(CHICAGO, start, 24, 9, 17);
    const b = hourCells(LONDON, start, 24, 9, 17);
    expect(a).toHaveLength(24);
    expect(a[0].hour).toBe(0);
    expect(a[9].band).toBe("work");
    expect(b[0].hour).toBe(6);
    expect(b[0].ms).toBe(a[0].ms);
    // London rolls into the next day 18 hours into the Chicago day.
    expect(b[18].newDay).toBe(true);
    expect(b[18].dayLabel).toBe("Wed 19");
    expect(a.filter((c) => c.newDay)).toHaveLength(0);
  });

  it("keeps half hour zones on the half hour", () => {
    const cells = hourCells(z("Asia/Kolkata"), AUG18, 3, 9, 17);
    expect(cells[0].minute).toBe(30);
  });
});

describe("meetingBand and bestOverlaps", () => {
  it("takes the worst band a meeting touches", () => {
    const nine = AUG18 + 9 * 3_600_000;
    expect(meetingBand(CHICAGO, nine, 60, 9, 17)).toBe("work");
    expect(meetingBand(CHICAGO, nine - 30 * 60_000, 60, 9, 17)).toBe("edge");
    expect(meetingBand(CHICAGO, AUG18 + 16.5 * 3_600_000, 60, 9, 17)).toBe("edge");
    expect(meetingBand(TOKYO, nine, 60, 9, 17)).toBe("night");
  });

  it("ranks the shared working window first", () => {
    const slots = bestOverlaps([CHICAGO, LONDON], AUG18, 24, 60, 9, 17);
    expect(slots.length).toBeGreaterThan(0);
    expect(slots[0].working).toBe(2);
    // 09:00 Chicago is 15:00 London: the first hour both are at work.
    expect(slots[0].ms).toBe(AUG18 + 9 * 3_600_000);
  });

  it("still suggests something when nobody overlaps", () => {
    const slots = bestOverlaps([CHICAGO, TOKYO], AUG18, 24, 60, 9, 17);
    expect(slots.length).toBeGreaterThan(0);
    expect(slots[0].working).toBeLessThan(2);
  });

  it("returns nothing for an empty plan", () => {
    expect(bestOverlaps([], AUG18, 24, 60, 9, 17)).toEqual([]);
  });
});

describe("summaries", () => {
  const three = AUG18 + 15 * 3_600_000;

  it("writes the one line summary", () => {
    expect(summaryLine([CHICAGO, LONDON], three, true)).toBe(
      "Tue 3:00 PM America/Chicago / Tue 9:00 PM Europe/London",
    );
    expect(summaryLine([CHICAGO], three, false)).toBe("Tue 15:00 America/Chicago");
  });

  it("writes the block with offsets", () => {
    const block = summaryBlock([{ ...CHICAGO, label: "Chicago" }], three, 90, true);
    expect(block).toBe("Chicago: Tue, Aug 18, 3:00 PM to 4:30 PM (UTC-05:00)");
  });

  it("formats ISO strings with the zone offset", () => {
    expect(isoInZone(CHICAGO, three)).toBe("2026-08-18T15:00:00-05:00");
    expect(isoInZone(z("UTC"), three)).toBe("2026-08-18T20:00:00Z");
  });
});

describe("dstWarning", () => {
  it("is quiet in the middle of summer", () => {
    expect(dstWarning(CHICAGO, AUG18)).toBeNull();
  });

  it("warns ahead of the autumn change", () => {
    // US clocks go back on 2026-11-01.
    const warning = dstWarning(CHICAGO, Date.UTC(2026, 9, 28, 15, 0));
    expect(warning).toContain("go back 1 hour");
    expect(warning).toContain("Nov 1");
  });

  it("warns just after the spring change", () => {
    // US clocks went forward on 2026-03-08.
    const warning = dstWarning(CHICAGO, Date.UTC(2026, 2, 10, 15, 0));
    expect(warning).toContain("went forward 1 hour");
    expect(warning).toContain("Mar 8");
  });

  it("never warns for a fixed offset", () => {
    expect(dstWarning(z("UTC+2"), Date.UTC(2026, 9, 28))).toBeNull();
  });
});

describe("fragment", () => {
  it("round trips a plan", () => {
    const plan = {
      zones: ["America/Chicago", "Europe/London"],
      date: "2026-08-18",
      startMin: 540,
      durationMin: 45,
      dayStart: 8,
      dayEnd: 18,
      hour12: false,
    };
    expect(planFromFragment(undefined, planToFragment(plan))).toEqual(plan);
  });

  it("reads a legacy link's typed places and date", () => {
    const plan = planFromFragment("on 2026-08-18\nEurope/Berlin, st louis", {
      dayStart: "10",
      dayEnd: "16",
    });
    expect(plan.zones).toEqual(["Europe/Berlin", "America/Chicago"]);
    expect(plan.date).toBe("2026-08-18");
    expect(plan.dayStart).toBe(10);
    expect(plan.dayEnd).toBe(16);
  });

  it("drops junk and repairs inverted hours", () => {
    const plan = planFromFragment(undefined, {
      z: "Nope/Nope,Asia/Tokyo",
      d: "2026-02-31",
      dayStart: "20",
      dayEnd: "5",
      t: "99999",
    });
    expect(plan.zones).toEqual(["Asia/Tokyo"]);
    expect(plan.date).toBeUndefined();
    expect(plan.dayStart).toBe(9);
    expect(plan.dayEnd).toBe(17);
    expect(plan.startMin).toBe(48 * 60 - 15);
  });
});

describe("buildZoneSpec", () => {
  it("pins the local zone and carries city synonyms", () => {
    const spec = buildZoneSpec(["America/Chicago", "Europe/London"], "America/Chicago");
    const groups = spec.groups ?? [];
    expect(groups[0].label).toBe("Pinned");
    expect(groups[0].options?.[0].value).toBe("America/Chicago");
    expect(groups[0].options?.[1].value).toBe("UTC");
    const americas = groups.find((g) => g.label === "Americas");
    const chicago = americas?.options?.find((o) => o.value === "America/Chicago");
    expect(chicago?.synonyms).toContain("st louis");
    expect(chicago?.label).toBe("Chicago (America/Chicago)");
  });
});

import { describe, expect, it } from "vitest";
import { bytesToWritten, hoursToAge, summarizeSmart } from "./tiles";
import { meta } from "./meta";
import { ToolError } from "../types";

const head = `smartctl 7.2 2020-12-30 r5155 [x86_64-linux] (local build)

=== START OF INFORMATION SECTION ===
Device Model:     TESTDISK 4000
Serial Number:    ABC123
User Capacity:    4,000,787,030,016 bytes [4.00 TB]

=== START OF READ SMART DATA SECTION ===
SMART overall-health self-assessment test result: PASSED

ID# ATTRIBUTE_NAME          FLAG     VALUE WORST THRESH TYPE      UPDATED  WHEN_FAILED RAW_VALUE
`;

const row = (id: number, name: string, raw: string, value = "100", when = "-"): string =>
  `${String(id).padStart(3)} ${name.padEnd(23)} 0x0032   ${value}   100   010    Old_age   Always       ${when}       ${raw}\n`;

const HEALTHY =
  head +
  row(5, "Reallocated_Sector_Ct", "0") +
  row(9, "Power_On_Hours", "16425") +
  row(194, "Temperature_Celsius", "34") +
  row(197, "Current_Pending_Sector", "0") +
  row(198, "Offline_Uncorrectable", "0") +
  row(199, "UDMA_CRC_Error_Count", "0") +
  row(241, "Total_LBAs_Written", "3906250000");

const SICK =
  head +
  row(5, "Reallocated_Sector_Ct", "812") +
  row(9, "Power_On_Hours", "40000") +
  row(194, "Temperature_Celsius", "61") +
  row(197, "Current_Pending_Sector", "4") +
  row(199, "UDMA_CRC_Error_Count", "12") +
  row(231, "SSD_Life_Left", "0", "008");

const NVME = `smartctl 7.2 2020-12-30 r5155 [x86_64-linux] (local build)

=== START OF INFORMATION SECTION ===
Model Number:                       TESTNVME 1TB
Serial Number:                      XYZ789

=== START OF SMART DATA SECTION ===
SMART overall-health self-assessment test result: PASSED

SMART/Health Information (NVMe Log 0x02)
Critical Warning:                   0x00
Temperature:                        41 Celsius
Available Spare:                    100%
Available Spare Threshold:          10%
Percentage Used:                    93%
Data Units Written:                 20,000,000 [10.2 TB]
Power On Hours:                     8,760
Unsafe Shutdowns:                   12
Media and Data Integrity Errors:    0
`;

const tile = (s: ReturnType<typeof summarizeSmart>, id: string) => s.tiles.find((t) => t.id === id);

describe("smartctl tiles", () => {
  it("gives a healthy ATA drive calm tiles and a HEALTHY verdict", () => {
    const s = summarizeSmart(HEALTHY);
    expect(s.verdict).toBe("HEALTHY");
    expect(s.findings).toEqual([]);
    expect(tile(s, "ata-5")).toMatchObject({ value: "0", tone: "ok" });
    expect(tile(s, "ata-197")?.tone).toBe("ok");
    expect(tile(s, "ata-199")?.tone).toBe("ok");
    expect(tile(s, "temperature")).toMatchObject({ value: "34 C", tone: "ok" });
    expect(tile(s, "hours")?.value).toBe("16,425 h");
    expect(tile(s, "hours")?.note).toContain("1 year, 319 days");
    expect(tile(s, "written")?.value).toBe("2 TB");
    expect(s.drive.find((d) => d.label === "Model")?.value).toBe("TESTDISK 4000");
    expect(s.rows.every((r) => r.tone === "ok")).toBe(true);
    expect(s.nextSteps.join(" ")).toMatch(/smartctl -a \/dev\/sda/);
  });

  it("escalates tiles and rows on a failing drive", () => {
    const s = summarizeSmart(SICK);
    expect(s.verdict).toBe("FAILING");
    expect(s.headline).toMatch(/Back up now/);
    expect(tile(s, "ata-5")).toMatchObject({ value: "812", tone: "critical" });
    expect(tile(s, "ata-197")?.tone).toBe("critical");
    expect(tile(s, "ata-199")).toMatchObject({ tone: "warn" });
    expect(tile(s, "ata-199")?.note).toMatch(/cable/);
    expect(tile(s, "temperature")?.tone).toBe("warn");
    expect(tile(s, "wear")).toMatchObject({ value: "8%", tone: "critical" });
    // 812 remapped sectors is a FAILING finding, so the row says so too.
    expect(s.rows.find((r) => r.id === "5")?.tone).toBe("critical");
    expect(s.rows.find((r) => r.id === "231")?.tone).toBe("critical");
    expect(s.nextSteps[0]).toMatch(/Back up/);
  });

  it("reads an NVMe report", () => {
    const s = summarizeSmart(NVME);
    expect(s.report.kind).toBe("nvme");
    expect(s.verdict).toBe("WATCH");
    expect(tile(s, "critical-warning")).toMatchObject({ value: "None", tone: "ok" });
    expect(tile(s, "media-errors")?.tone).toBe("ok");
    expect(tile(s, "wear")).toMatchObject({ value: "93%", tone: "warn" });
    expect(tile(s, "spare")?.note).toContain("10%");
    expect(tile(s, "written")?.value).toBe("10.24 TB");
    expect(tile(s, "hours")?.note).toContain("1 year, 0 days");
    expect(tile(s, "unsafe")?.tone).toBe("info");
    expect(s.rows.length).toBeGreaterThan(5);
    expect(s.nextSteps.join(" ")).toMatch(/nvme0/);
  });

  it("rejects empty and unrelated input like run()", () => {
    expect(() => summarizeSmart("")).toThrow(ToolError);
    expect(() => summarizeSmart("hello world")).toThrow(/does not look like smartctl/);
  });

  it("summarizes the shipped example", () => {
    const s = summarizeSmart(meta.examples?.[0]?.input ?? "");
    expect(s.tiles.length).toBeGreaterThan(3);
    expect(s.verdict).toBe("WATCH");
  });

  it("formats ages and written totals", () => {
    expect(hoursToAge(30)).toBe("1 day");
    expect(hoursToAge(8760 * 2 + 48)).toBe("2 years, 2 days");
    expect(bytesToWritten(5e11)).toBe("500 GB");
    expect(bytesToWritten(1.5e12)).toBe("1.5 TB");
  });
});

describe("one rule for verdict, findings and tiles", () => {
  const ssd = (id: number, name: string, value: string): string =>
    head +
    row(5, "Reallocated_Sector_Ct", "0") +
    row(9, "Power_On_Hours", "16425") +
    row(id, name, "0", value);

  it.each([
    [202, "Percent_Lifetime_Remain"],
    [177, "Wear_Leveling_Count"],
    [231, "SSD_Life_Left"],
    [233, "Media_Wearout_Indicator"],
  ])("flags an SSD with 4%% life left on attribute %i (%s)", (id, name) => {
    const s = summarizeSmart(ssd(id, name, "004"));
    expect(s.tiles.find((t) => t.id === "wear")?.tone).toBe("critical");
    expect(s.verdict).toBe("FAILING");
    expect(s.findings.length).toBeGreaterThan(0);
    expect(s.findings.some((f) => f.reason.includes("4%"))).toBe(true);
  });

  it("matches a worn but not exhausted SSD to WATCH", () => {
    const s = summarizeSmart(ssd(202, "Percent_Lifetime_Remain", "025"));
    expect(s.tiles.find((t) => t.id === "wear")?.tone).toBe("warn");
    expect(s.verdict).toBe("WATCH");
  });

  it("keeps a healthy SSD healthy", () => {
    const s = summarizeSmart(ssd(202, "Percent_Lifetime_Remain", "095"));
    expect(s.tiles.find((t) => t.id === "wear")?.tone).toBe("ok");
    expect(s.verdict).toBe("HEALTHY");
  });

  it("gives pending sectors the same tone as the FAILING verdict", () => {
    const s = summarizeSmart(
      head + row(5, "Reallocated_Sector_Ct", "0") + row(197, "Current_Pending_Sector", "8"),
    );
    expect(s.verdict).toBe("FAILING");
    expect(s.tiles.find((t) => t.id === "ata-197")?.tone).toBe("critical");
    expect(s.rows.find((r) => r.id === "197")?.tone).toBe("critical");
  });

  it("marks the worn attribute row as loudly as its tile", () => {
    const s = summarizeSmart(ssd(202, "Percent_Lifetime_Remain", "004"));
    expect(s.rows.find((r) => r.id === "202")?.tone).toBe("critical");
  });

  it("fails an NVMe drive past its rated endurance on tile and verdict alike", () => {
    const s = summarizeSmart(
      NVME.replace(
        "Percentage Used:                    93%",
        "Percentage Used:                    104%",
      ),
    );
    expect(s.tiles.find((t) => t.id === "wear")?.tone).toBe("critical");
    expect(s.verdict).toBe("FAILING");
  });

  it("keeps a few reallocated sectors at WATCH on both", () => {
    const s = summarizeSmart(head + row(5, "Reallocated_Sector_Ct", "3"));
    expect(s.verdict).toBe("WATCH");
    expect(s.tiles.find((t) => t.id === "ata-5")?.tone).toBe("warn");
  });
});

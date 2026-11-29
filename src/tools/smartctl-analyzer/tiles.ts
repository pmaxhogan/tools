/**
 * The page's view of a smartctl report: the handful of readings that matter as
 * stat tiles with a tone and a plain note each, plus the full attribute table
 * with the worrying rows marked. Parsing and the verdict come from index.ts;
 * this module only arranges them.
 */
import { ATA_ATTRIBUTES, NVME_DATA_UNIT_BYTES, NVME_FIELDS } from "./data";
import {
  analyze,
  ataWear,
  counterSeverity,
  headline,
  looksLikeSmartctl,
  nvmeWearSeverity,
  parseSmart,
  type AtaAttrRow,
  type Finding,
  type Severity,
  type SmartReport,
  type Verdict,
} from "./index";
import { ToolError } from "../types";

export type Tone = "ok" | "warn" | "critical" | "info";

export interface StatTile {
  id: string;
  label: string;
  /** The reading as shown, with its unit. */
  value: string;
  tone: Tone;
  /** One or two plain sentences on what the number means. */
  note: string;
}

export interface AttributeRow {
  /** ATA attribute id, or the NVMe field label. */
  id: string;
  name: string;
  value: string;
  worst: string;
  threshold: string;
  raw: string;
  tone: Tone;
  meaning: string;
}

export interface SmartSummary {
  report: SmartReport;
  verdict: Verdict;
  headline: string;
  findings: Finding[];
  drive: { label: string; value: string }[];
  tiles: StatTile[];
  rows: AttributeRow[];
  nextSteps: string[];
}

function group(n: number): string {
  return Math.trunc(n).toLocaleString("en-US");
}

function firstNumber(text: string | undefined): number | null {
  const t = (text ?? "").trim();
  if (/^0x[0-9a-f]+$/i.test(t)) return parseInt(t.slice(2), 16);
  const m = /-?\d[\d,]*/.exec(t);
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** "3 years, 41 days" from a count of hours. */
export function hoursToAge(hours: number): string {
  const years = Math.floor(hours / 8760);
  const days = Math.floor((hours - years * 8760) / 24);
  const dayText = `${days} ${days === 1 ? "day" : "days"}`;
  return years > 0 ? `${years} ${years === 1 ? "year" : "years"}, ${dayText}` : dayText;
}

/** Decimal terabytes or gigabytes, the unit drive makers rate endurance in. */
export function bytesToWritten(bytes: number): string {
  const tb = bytes / 1e12;
  if (tb >= 1) return `${Number(tb.toFixed(2))} TB`;
  return `${Number((bytes / 1e9).toFixed(2))} GB`;
}

function ataRow(report: SmartReport, id: number): AtaAttrRow | undefined {
  return report.attrs.find((a) => a.id === id);
}

/** Tile tone from the verdict engine's severity, so the two always agree. */
function toneOf(severity: Severity | null): Tone {
  return severity === "fail" ? "critical" : severity === "watch" ? "warn" : "ok";
}

function counterTile(
  report: SmartReport,
  id: number,
  label: string,
  badAt: number,
  zeroNote: string,
  someNote: string,
  manyNote: string,
): StatTile | null {
  const row = ataRow(report, id);
  if (!row || row.rawInt === null) return null;
  const n = row.rawInt;
  return {
    id: `ata-${id}`,
    label,
    value: group(n),
    tone: toneOf(counterSeverity(id, n)),
    note: n === 0 ? zeroNote : n > badAt ? manyNote : someNote,
  };
}

function temperatureTile(report: SmartReport): StatTile | null {
  const temp =
    report.kind === "nvme"
      ? firstNumber(report.nvme.temperature)
      : (ataRow(report, 194)?.rawInt ?? ataRow(report, 190)?.rawInt ?? null);
  if (temp === null || temp === undefined) return null;
  const limit = report.kind === "nvme" ? 70 : 55;
  const hot = temp > limit;
  return {
    id: "temperature",
    label: "Temperature",
    value: `${temp} C`,
    tone: hot ? "warn" : "ok",
    note: hot
      ? `Above the ${limit} C mark where sustained heat starts costing drive life. Improve airflow around the drive.`
      : `Comfortably under the ${limit} C mark for this kind of drive.`,
  };
}

function ataTiles(report: SmartReport): StatTile[] {
  const tiles: (StatTile | null)[] = [
    counterTile(
      report,
      5,
      "Reallocated sectors",
      50,
      "No sector has needed remapping to a spare.",
      "Some sectors have been remapped to spares. A small stable count can sit for years; a growing one is the surface failing.",
      "A large number of sectors have been remapped. Counts like this normally keep climbing.",
    ),
    counterTile(
      report,
      197,
      "Pending sectors",
      10,
      "No sector is waiting on a retest.",
      "These sectors failed a read and are waiting to be rewritten or remapped. Data in them may already be unreadable.",
      "Many sectors are unreadable and waiting for remapping. Copy off what you can now.",
    ),
    counterTile(
      report,
      198,
      "Uncorrectable sectors",
      10,
      "The offline scan found nothing it could not read.",
      "The drive found sectors it could not read back even with error correction.",
      "Many sectors could not be read back. Treat the drive as failing.",
    ),
    counterTile(
      report,
      199,
      "CRC errors",
      100,
      "No transfer errors between the drive and the controller.",
      "Transfer errors on the cable or port. This usually points at the SATA cable or connector, not the drive itself.",
      "A high count of transfer errors. Replace the SATA cable and try another port before blaming the drive.",
    ),
  ];

  // SSD wear: the normalized value counts down from 100 on most vendors.
  const wear = ataWear(report);
  if (wear)
    tiles.push({
      id: "wear",
      label: "Life remaining",
      value: `${wear.left}%`,
      tone: toneOf(wear.severity),
      note: `From attribute ${wear.row.id} (${wear.row.name}), the vendor's own wear estimate. It tracks rated write endurance, not a countdown to failure.`,
    });

  tiles.push(temperatureTile(report));

  const hours = ataRow(report, 9)?.rawInt;
  if (hours !== null && hours !== undefined) {
    tiles.push({
      id: "hours",
      label: "Power-on time",
      value: `${group(hours)} h`,
      tone: "info",
      note: `About ${hoursToAge(hours)} of running time. Age alone is not a fault.`,
    });
  }

  const written = ataRow(report, 241)?.rawInt;
  if (written !== null && written !== undefined && written > 0) {
    tiles.push({
      id: "written",
      label: "Data written",
      value: bytesToWritten(written * 512),
      tone: "info",
      note: "Assuming the common 512 byte unit for attribute 241. Some vendors count in other units, so compare against the drive's rated TBW with care.",
    });
  }

  return tiles.filter((tile): tile is StatTile => tile !== null);
}

function nvmeTiles(report: SmartReport): StatTile[] {
  const tiles: StatTile[] = [];
  const num = (key: string): number | null => firstNumber(report.nvme[key]);

  const warning = num("critical_warning");
  if (warning !== null) {
    tiles.push({
      id: "critical-warning",
      label: "Critical warning",
      value: warning === 0 ? "None" : (report.nvme.critical_warning ?? String(warning)),
      tone: warning === 0 ? "ok" : "critical",
      note:
        warning === 0
          ? "The controller has raised no warning flag."
          : "The controller itself says something is wrong. See the findings below for which flag.",
    });
  }

  const media = num("media_and_data_integrity_errors");
  if (media !== null) {
    tiles.push({
      id: "media-errors",
      label: "Media errors",
      value: group(media),
      tone: media === 0 ? "ok" : "critical",
      note:
        media === 0
          ? "No unrecovered data integrity error has been recorded."
          : "The drive returned data it could not verify. That is data loss that already happened.",
    });
  }

  const used = num("percentage_used");
  if (used !== null) {
    tiles.push({
      id: "wear",
      label: "Endurance used",
      value: `${used}%`,
      tone: toneOf(nvmeWearSeverity(used)),
      note: "The share of rated write endurance consumed. It can pass 100% and the drive may keep working, but it is past what the maker promised.",
    });
  }

  const spare = num("available_spare");
  const threshold = num("available_spare_threshold");
  if (spare !== null) {
    const low = threshold !== null && spare <= threshold;
    tiles.push({
      id: "spare",
      label: "Spare capacity",
      value: `${spare}%`,
      tone: low ? "critical" : "ok",
      note:
        threshold !== null
          ? `Reserve flash left for replacing worn blocks. The drive's own alarm threshold is ${threshold}%.`
          : "Reserve flash left for replacing worn blocks.",
    });
  }

  const temp = temperatureTile(report);
  if (temp) tiles.push(temp);

  const hours = num("power_on_hours");
  if (hours !== null) {
    tiles.push({
      id: "hours",
      label: "Power-on time",
      value: `${group(hours)} h`,
      tone: "info",
      note: `About ${hoursToAge(hours)} of running time. Age alone is not a fault.`,
    });
  }

  const units = num("data_units_written");
  if (units !== null && units > 0) {
    tiles.push({
      id: "written",
      label: "Data written",
      value: bytesToWritten(units * NVME_DATA_UNIT_BYTES),
      tone: "info",
      note: "Total host writes. Compare it against the TBW figure on the drive's spec sheet.",
    });
  }

  const unsafe = num("unsafe_shutdowns");
  if (unsafe !== null) {
    tiles.push({
      id: "unsafe",
      label: "Unsafe shutdowns",
      value: group(unsafe),
      tone: unsafe > 100 ? "warn" : "info",
      note: "Times power was cut without a clean shutdown. A high count points at power or sleep problems, not flash wear.",
    });
  }

  return tiles;
}

const RANK: Record<Tone, number> = { info: 0, ok: 0, warn: 1, critical: 2 };

function worse(a: Tone, b: Tone): Tone {
  return RANK[b] > RANK[a] ? b : a;
}

function ataRows(report: SmartReport): AttributeRow[] {
  const wear = ataWear(report);
  return report.attrs.map((row) => {
    const info = ATA_ATTRIBUTES[row.id];
    const failing = /FAILING_NOW|^NOW$/i.test(row.whenFailed);
    const failedBefore = /In_the_past|^Past$/i.test(row.whenFailed);
    const atThreshold =
      row.value !== null && row.thresh !== null && row.thresh > 0 && row.value <= row.thresh;
    const criticalCount = Boolean(info?.isCritical) && (row.rawInt ?? 0) > 0;
    let tone: Tone =
      failing || atThreshold ? "critical" : failedBefore || criticalCount ? "warn" : "ok";
    // The same rules the verdict and the tiles use, so a row never reads
    // calmer than the finding it caused.
    if ([5, 197, 198, 199].includes(row.id) && row.rawInt !== null)
      tone = worse(tone, toneOf(counterSeverity(row.id, row.rawInt)));
    if (wear && wear.row === row) tone = worse(tone, toneOf(wear.severity));
    return {
      id: String(row.id),
      name: row.name,
      value: row.value === null ? "-" : String(row.value),
      worst: row.worst === null ? "-" : String(row.worst),
      threshold: row.thresh === null ? "-" : String(row.thresh),
      raw: row.raw,
      tone,
      meaning: info?.meaning ?? "",
    };
  });
}

function nvmeRows(report: SmartReport): AttributeRow[] {
  return Object.entries(report.nvme).map(([key, value]) => {
    const info = NVME_FIELDS[key];
    const n = firstNumber(value);
    const bad =
      (key === "critical_warning" || key === "media_and_data_integrity_errors") &&
      n !== null &&
      n !== 0;
    return {
      id: info?.label ?? key,
      name: info?.label ?? key.replace(/_/g, " "),
      value,
      worst: "",
      threshold: "",
      raw: value,
      tone: bad ? "critical" : "ok",
      meaning: info?.meaning ?? "",
    };
  });
}

function nextSteps(verdict: Verdict, report: SmartReport): string[] {
  const device = report.kind === "nvme" ? "/dev/nvme0" : "/dev/sda";
  if (verdict === "FAILING") {
    return [
      "Back up everything on this drive now, before any more testing. Reading is safer than writing on a failing drive.",
      "Stop using it for anything you cannot afford to lose, and order a replacement.",
      "If it is under warranty, this report is the evidence the maker's RMA form asks for.",
    ];
  }
  if (verdict === "WATCH") {
    return [
      "Make sure a current backup exists.",
      `Run a long self-test (smartctl -t long ${device}) and read the result when it finishes.`,
      "Save this output and compare it with a fresh one in a week or two. A count that keeps rising matters far more than the number itself.",
    ];
  }
  return [
    "Keep your normal backups. A clean report is not a promise.",
    `Re-run smartctl -a ${device} every month or so and compare, since one snapshot cannot show a trend.`,
  ];
}

/**
 * Everything the panel shows, from pasted smartctl text. Throws the same
 * ToolErrors as run() for empty input or text that is not smartctl output.
 */
export function summarizeSmart(input: string): SmartSummary {
  const text = input ?? "";
  if (!text.trim())
    throw new ToolError(
      "empty-input",
      "Paste some smartctl output to decode.",
      "Run `smartctl -a /dev/sda` (or `smartctl -a /dev/nvme0`) as root and paste the whole output here.",
    );
  if (!looksLikeSmartctl(text))
    throw new ToolError(
      "not-smartctl",
      "This does not look like smartctl output. None of the section headers smartctl prints are present.",
      "Run `smartctl -a /dev/sda` (or `smartctl -a /dev/nvme0`) as root and paste the whole output, headers included.",
    );

  const report = parseSmart(text);
  const { verdict, findings } = analyze(report);

  const drive: { label: string; value: string }[] = [];
  const add = (label: string, value?: string): void => {
    if (value) drive.push({ label, value });
  };
  add("Interface", report.kind === "nvme" ? "NVMe" : "ATA / SATA");
  add("Model", report.model);
  add("Family", report.family);
  add("Serial", report.serial);
  add("Firmware", report.firmware);
  add("Capacity", report.capacity);
  add("Rotation", report.rotation);
  add("Self-assessment", report.health);

  return {
    report,
    verdict,
    headline: headline(verdict, findings, report),
    findings,
    drive,
    tiles: report.kind === "nvme" ? nvmeTiles(report) : ataTiles(report),
    rows: report.kind === "nvme" ? nvmeRows(report) : ataRows(report),
    nextSteps: nextSteps(verdict, report),
  };
}

/**
 * Pure helpers behind the meeting planner panel: the hour strip, the working
 * hour bands, daylight saving warnings, ranked overlap suggestions, the
 * copyable summary, and the fragment form of a plan. Everything takes its
 * instants as arguments, so nothing here reads the clock.
 */
import type { SelectGroup, SelectOption, SelectOptionSpec } from "../types";
import { allPlaces } from "./cities";
import {
  epochFromLocal,
  fieldsIn,
  offsetLabel,
  offsetOf,
  parseInput,
  resolveZone,
  type PlanDate,
  type Zone,
} from "./index";

const HOUR = 3_600_000;
const DAY = 86_400_000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** How a local hour sits against the working day. */
export type Band = "work" | "edge" | "night";

export interface HourCell {
  /** The instant this cell starts at. */
  ms: number;
  /** Local wall clock hour and minute at that instant. */
  hour: number;
  minute: number;
  band: Band;
  /** True on the first cell of a new local calendar day. */
  newDay: boolean;
  /** "Tue 18" for a cell that starts a day, otherwise empty. */
  dayLabel: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** A planner zone from a stored id: an IANA name or a "UTC+05:30" offset. */
export function zoneFromId(id: string): Zone | null {
  try {
    const zone = resolveZone(id);
    return zone;
  } catch {
    return null;
  }
}

/** The id a zone is stored under in the fragment. */
export function zoneId(zone: Zone): string {
  return zone.iana ?? zone.label;
}

/** "America/Argentina/Buenos_Aires" reads as "Buenos Aires". */
export function cityOf(id: string): string {
  if (!id.includes("/")) return id;
  return id.slice(id.lastIndexOf("/") + 1).replace(/_/g, " ");
}

/** Working (inside the day), edge (two hours either side), or night. */
export function bandOf(hour: number, minute: number, dayStart: number, dayEnd: number): Band {
  const t = hour + minute / 60;
  if (t >= dayStart && t < dayEnd) return "work";
  const edgeStart = Math.max(0, dayStart - 2);
  const edgeEnd = Math.min(24, dayEnd + 2);
  if (t >= edgeStart && t < edgeEnd) return "edge";
  return "night";
}

/**
 * One cell per hour of the strip. Every row is built from the same
 * `startMs`, so column N is the same instant in every zone.
 */
export function hourCells(
  zone: Zone,
  startMs: number,
  hours: number,
  dayStart: number,
  dayEnd: number,
): HourCell[] {
  const cells: HourCell[] = [];
  let lastDay = -1;
  for (let i = 0; i < hours; i++) {
    const ms = startMs + i * HOUR;
    const f = fieldsIn(zone, ms);
    const newDay = i > 0 && f.day !== lastDay;
    lastDay = f.day;
    const weekday = WEEKDAYS[new Date(Date.UTC(f.year, f.month - 1, f.day)).getUTCDay()];
    cells.push({
      ms,
      hour: f.hour,
      minute: f.minute,
      band: bandOf(f.hour, f.minute, dayStart, dayEnd),
      newDay,
      dayLabel: newDay || i === 0 ? `${weekday} ${f.day}` : "",
    });
  }
  return cells;
}

/** 12 hour clock reading, "3:00 PM". */
export function clock12(hour: number, minute: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}:${pad2(minute)} ${hour < 12 ? "AM" : "PM"}`;
}

/** 24 hour clock reading, "15:00". */
export function clock24(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`;
}

export function formatClock(hour: number, minute: number, hour12: boolean): string {
  return hour12 ? clock12(hour, minute) : clock24(hour, minute);
}

/** "Tue, Aug 18" for the local date of an instant. */
export function localDateLabel(zone: Zone, ms: number): string {
  const f = fieldsIn(zone, ms);
  const weekday = WEEKDAYS[new Date(Date.UTC(f.year, f.month - 1, f.day)).getUTCDay()];
  return `${weekday}, ${MONTHS[f.month - 1]} ${f.day}`;
}

/** ISO 8601 with the zone's own offset, "2026-08-18T15:00:00-05:00". */
export function isoInZone(zone: Zone, ms: number): string {
  const f = fieldsIn(zone, ms);
  const offset = offsetOf(zone, ms);
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  const tail = offset === 0 ? "Z" : `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
  return `${f.year}-${pad2(f.month)}-${pad2(f.day)}T${pad2(f.hour)}:${pad2(f.minute)}:00${tail}`;
}

/**
 * A sentence when the zone's UTC offset changes within `windowDays` either
 * side of the instant, which is when a recurring meeting silently moves.
 */
export function dstWarning(zone: Zone, ms: number, windowDays = 7): string | null {
  if (zone.fixed !== undefined) return null;
  const here = offsetOf(zone, ms);
  for (const direction of [-1, 1]) {
    const far = offsetOf(zone, ms + direction * windowDays * DAY);
    if (far === here) continue;
    // Walk hour by hour to the exact transition.
    let at = ms;
    for (let i = 0; i <= windowDays * 24; i++) {
      const probe = ms + direction * i * HOUR;
      if (offsetOf(zone, probe) !== here) {
        at = direction > 0 ? probe : probe + HOUR;
        break;
      }
    }
    const delta = Math.abs(far - here);
    const amount = delta === 60 ? "1 hour" : `${delta} minutes`;
    const when = localDateLabel(zone, at);
    const before = direction > 0 ? here : far;
    const after = direction > 0 ? far : here;
    const verb = after > before ? "forward" : "back";
    return direction > 0
      ? `Clocks in ${zone.label} go ${verb} ${amount} on ${when}, so this meeting lands at a different local time after that.`
      : `Clocks in ${zone.label} went ${verb} ${amount} on ${when}, so this time differs from the week before.`;
  }
  return null;
}

export interface OverlapSlot {
  ms: number;
  /** How many zones are fully inside working hours for the whole meeting. */
  working: number;
  /** How many are inside working or edge hours for the whole meeting. */
  reachable: number;
  total: number;
}

/** The worst band a meeting touches in one zone, sampled every 30 minutes. */
export function meetingBand(
  zone: Zone,
  ms: number,
  durationMin: number,
  dayStart: number,
  dayEnd: number,
): Band {
  let worst: Band = "work";
  const last = Math.max(0, durationMin - 1);
  for (let offset = 0; offset <= last; offset += 30) {
    const f = fieldsIn(zone, ms + offset * 60_000);
    const band = bandOf(f.hour, f.minute, dayStart, dayEnd);
    if (band === "night") return "night";
    if (band === "edge") worst = "edge";
  }
  // The final minute matters too: a meeting may not run past the day's end.
  const f = fieldsIn(zone, ms + last * 60_000);
  const band = bandOf(f.hour, f.minute, dayStart, dayEnd);
  if (band === "night") return "night";
  if (band === "edge") worst = "edge";
  return worst;
}

/**
 * Candidate start times across the strip, best first: most zones in working
 * hours, then most zones merely reachable, then earliest.
 */
export function bestOverlaps(
  zones: Zone[],
  startMs: number,
  hours: number,
  durationMin: number,
  dayStart: number,
  dayEnd: number,
  limit = 3,
): OverlapSlot[] {
  if (zones.length === 0) return [];
  const slots: OverlapSlot[] = [];
  const steps = hours * 2;
  for (let i = 0; i < steps; i++) {
    const ms = startMs + i * 30 * 60_000;
    if (ms + durationMin * 60_000 > startMs + hours * HOUR) break;
    let working = 0;
    let reachable = 0;
    for (const zone of zones) {
      const band = meetingBand(zone, ms, durationMin, dayStart, dayEnd);
      if (band === "work") working++;
      if (band !== "night") reachable++;
    }
    slots.push({ ms, working, reachable, total: zones.length });
  }
  slots.sort((a, b) => b.working - a.working || b.reachable - a.reachable || a.ms - b.ms);
  // Neighboring half hours score the same; keep suggestions at least two
  // hours apart so the list offers real alternatives.
  const picked: OverlapSlot[] = [];
  for (const slot of slots) {
    if (picked.length >= limit) break;
    if (slot.working === 0 && slot.reachable < zones.length && picked.length > 0) break;
    if (picked.some((p) => Math.abs(p.ms - slot.ms) < 2 * HOUR)) continue;
    picked.push(slot);
  }
  return picked;
}

/** "Tue 3:00 PM Chicago / Tue 9:00 PM London" for pasting into a message. */
export function summaryLine(zones: Zone[], ms: number, hour12: boolean): string {
  return zones
    .map((zone) => {
      const f = fieldsIn(zone, ms);
      const weekday = WEEKDAYS[new Date(Date.UTC(f.year, f.month - 1, f.day)).getUTCDay()];
      return `${weekday} ${formatClock(f.hour, f.minute, hour12)} ${zone.label}`;
    })
    .join(" / ");
}

/** A longer, multi line version with the date, end time and offsets. */
export function summaryBlock(
  zones: Zone[],
  ms: number,
  durationMin: number,
  hour12: boolean,
): string {
  const end = ms + durationMin * 60_000;
  return zones
    .map((zone) => {
      const a = fieldsIn(zone, ms);
      const b = fieldsIn(zone, end);
      return `${zone.label}: ${localDateLabel(zone, ms)}, ${formatClock(a.hour, a.minute, hour12)} to ${formatClock(b.hour, b.minute, hour12)} (${offsetLabel(offsetOf(zone, ms))})`;
    })
    .join("\n");
}

/** Midnight in `zone` on a calendar date, as an instant. */
export function startOfDay(zone: Zone, date: PlanDate): number {
  return epochFromLocal(zone, date, 0);
}

export function parsePlanDate(raw: string): PlanDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const date = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  const probe = new Date(Date.UTC(date.year, date.month - 1, date.day));
  if (probe.getUTCMonth() + 1 !== date.month || probe.getUTCDate() !== date.day) return null;
  return date;
}

export function formatPlanDate(date: PlanDate): string {
  return `${date.year}-${pad2(date.month)}-${pad2(date.day)}`;
}

/** Today's calendar date in a zone. */
export function todayIn(zone: Zone, now: number): PlanDate {
  const f = fieldsIn(zone, now);
  return { year: f.year, month: f.month, day: f.day };
}

/* ------------------------------------------------------------------ */
/* Fragment form                                                        */
/* ------------------------------------------------------------------ */

export interface Plan {
  /** Zone ids in row order. */
  zones: string[];
  /** Calendar date in the first zone, "2026-08-18", or "" for today. */
  date: string;
  /** Meeting start, minutes after midnight in the first zone on `date`. */
  startMin: number;
  durationMin: number;
  dayStart: number;
  dayEnd: number;
  hour12: boolean;
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (raw === undefined || raw === "" || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** The plan as flat string values for the URL fragment. */
export function planToFragment(plan: Plan): Record<string, string> {
  const out: Record<string, string> = { z: plan.zones.join(",") };
  if (plan.date) out.d = plan.date;
  out.t = String(plan.startMin);
  out.dur = String(plan.durationMin);
  out.dayStart = String(plan.dayStart);
  out.dayEnd = String(plan.dayEnd);
  if (!plan.hour12) out.h24 = "1";
  return out;
}

/**
 * Reads a plan back. Understands the panel's own keys and the older shape of
 * a shared link: places typed into the single input box (optionally led by an
 * "on 2026-08-18" line) plus the dayStart and dayEnd options.
 */
export function planFromFragment(
  input: string | undefined,
  opts: Record<string, string>,
): Partial<Plan> {
  const plan: Partial<Plan> = {};
  const ids: string[] = [];
  const push = (token: string) => {
    const zone = zoneFromId(token);
    if (!zone) return;
    const id = zoneId(zone);
    if (!ids.includes(id)) ids.push(id);
  };

  if (opts.z) {
    for (const token of opts.z.split(",")) if (token.trim()) push(token.trim());
  } else if (input && input.trim()) {
    try {
      const parsed = parseInput(input);
      for (const token of parsed.tokens) push(token);
      if (parsed.date) plan.date = formatPlanDate(parsed.date);
    } catch {
      // A legacy link with an unreadable date still yields its places.
    }
  }
  if (ids.length) plan.zones = ids.slice(0, 12);

  if (opts.d && parsePlanDate(opts.d)) plan.date = opts.d;
  if (opts.t !== undefined) plan.startMin = clampInt(opts.t, 0, 48 * 60 - 15, 9 * 60);
  if (opts.dur !== undefined) plan.durationMin = clampInt(opts.dur, 15, 480, 60);
  if (opts.dayStart !== undefined) plan.dayStart = clampInt(opts.dayStart, 0, 23, 9);
  if (opts.dayEnd !== undefined) plan.dayEnd = clampInt(opts.dayEnd, 1, 24, 17);
  if (plan.dayStart !== undefined && plan.dayEnd !== undefined && plan.dayStart >= plan.dayEnd) {
    plan.dayStart = 9;
    plan.dayEnd = 17;
  }
  if (opts.h24 === "1") plan.hour12 = false;
  return plan;
}

/* ------------------------------------------------------------------ */
/* The zone picker                                                      */
/* ------------------------------------------------------------------ */

const REGION_LABELS: Record<string, string> = {
  Africa: "Africa",
  America: "Americas",
  Antarctica: "Antarctica",
  Arctic: "Arctic",
  Asia: "Asia",
  Atlantic: "Atlantic",
  Australia: "Australia",
  Europe: "Europe",
  Indian: "Indian Ocean",
  Pacific: "Pacific",
};

/**
 * The searchable select over every IANA zone the engine knows, grouped by
 * region, with the built in city table folded in as search synonyms so
 * "nyc" or "stl" finds its zone. The local zone and UTC are pinned first.
 */
export function buildZoneSpec(zones: string[], localZone: string): SelectOptionSpec {
  const synonyms = new Map<string, Set<string>>();
  for (const place of allPlaces()) {
    let set = synonyms.get(place.zone);
    if (!set) synonyms.set(place.zone, (set = new Set()));
    set.add(place.name.toLowerCase());
  }

  const option = (id: string, label?: string): SelectOption => ({
    value: id,
    label: label ?? `${cityOf(id)} (${id})`,
    synonyms: [...(synonyms.get(id) ?? [])],
  });

  const byRegion = new Map<string, SelectOption[]>();
  const all = new Set(zones);
  // Zones the city table uses but an older engine list may spell differently.
  for (const zone of synonyms.keys()) all.add(zone);
  for (const id of [...all].sort()) {
    if (!id.includes("/")) continue;
    const region = id.slice(0, id.indexOf("/"));
    const label = REGION_LABELS[region];
    if (!label) continue;
    let list = byRegion.get(label);
    if (!list) byRegion.set(label, (list = []));
    list.push(option(id));
  }

  const pinned: SelectOption[] = [];
  if (localZone && localZone !== "UTC") {
    pinned.push({
      value: localZone,
      label: `${cityOf(localZone)} (your time zone)`,
      synonyms: ["local", "here", "my time", ...(synonyms.get(localZone) ?? [])],
    });
  }
  pinned.push({
    value: "UTC",
    label: "UTC",
    synonyms: ["gmt", "zulu", "coordinated universal time", "greenwich"],
  });

  const groups: SelectGroup[] = [
    { label: "Pinned", synonyms: ["local", "utc"], options: pinned },
    ...[...byRegion.entries()].map(([label, options]) => ({
      label,
      synonyms: [label.toLowerCase()],
      options,
    })),
  ];

  return { kind: "select", id: "add-zone", label: "Add a place", default: "", groups };
}

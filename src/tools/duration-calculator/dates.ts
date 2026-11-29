/**
 * Pure date maths behind the duration calculator's two date modes: the span
 * between two moments, and a moment shifted by a duration. Time zones come
 * from Intl, which is pure; nothing here reads the clock.
 */
import type { SelectGroup, SelectOption, SelectOptionSpec } from "../types";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

export interface Wall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/* ------------------------------------------------------------------ */
/* Zones                                                                */
/* ------------------------------------------------------------------ */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
  let fmt = formatters.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(zone, fmt);
  }
  return fmt;
}

/** True when the engine knows this IANA zone name. */
export function isZone(zone: string): boolean {
  try {
    formatter(zone);
    return true;
  } catch {
    return false;
  }
}

/** The wall clock reading in `zone` at an instant. */
export function wallIn(zone: string, ms: number): Wall {
  const parts = formatter(zone).formatToParts(new Date(ms));
  const read = (type: string): number => {
    const part = parts.find((p) => p.type === type);
    return part ? Number(part.value) : 0;
  };
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour") % 24,
    minute: read("minute"),
    second: read("second"),
  };
}

/** A wall clock reading as if it were UTC: handy for calendar arithmetic. */
function naive(w: Wall): number {
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
}

function fromNaive(ms: number): Wall {
  const d = new Date(ms);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
  };
}

/** Minutes east of UTC in `zone` at an instant. */
export function offsetIn(zone: string, ms: number): number {
  const whole = Math.floor(ms / 1000) * 1000;
  return Math.round((naive(wallIn(zone, whole)) - whole) / MINUTE);
}

/** The instant a wall clock reading happens in `zone`. */
export function instantOf(zone: string, wall: Wall): number {
  const n = naive(wall);
  if (!inRange(n)) return NaN;
  // The offsets a day either side bracket any clock change near this reading.
  const before = offsetIn(zone, n - DAY);
  const after = offsetIn(zone, n + DAY);
  const early = n - Math.max(before, after) * MINUTE;
  const late = n - Math.min(before, after) * MINUTE;
  // A reading that happens twice (clocks going back) takes the first one.
  if (naive(wallIn(zone, early)) === n) return early;
  if (naive(wallIn(zone, late)) === n) return late;
  // A reading that never happens (clocks going forward) moves forward by the
  // size of the jump, which is what applying the old offset does.
  return n - before * MINUTE;
}

/** The widest instant a Date can hold, with a day of slack for offset probes. */
const MAX_MS = 8.64e15 - 2 * DAY;

function inRange(ms: number): boolean {
  return Number.isFinite(ms) && Math.abs(ms) <= MAX_MS;
}

/** Reads the value of a `datetime-local` input ("2026-08-18T09:30[:15]"). */
export function parseWall(text: string): Wall | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(text.trim());
  if (!m) return null;
  const wall: Wall = {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    hour: m[4] ? Number(m[4]) : 0,
    minute: m[5] ? Number(m[5]) : 0,
    second: m[6] ? Number(m[6]) : 0,
  };
  const back = fromNaive(naive(wall));
  if (back.month !== wall.month || back.day !== wall.day || back.hour !== wall.hour) return null;
  if (wall.minute > 59 || wall.second > 59) return null;
  return wall;
}

/** The `datetime-local` value for a wall clock reading, to the minute. */
export function formatWall(w: Wall, withSeconds = false): string {
  const base = `${String(w.year).padStart(4, "0")}-${pad2(w.month)}-${pad2(w.day)}T${pad2(w.hour)}:${pad2(w.minute)}`;
  return withSeconds ? `${base}:${pad2(w.second)}` : base;
}

/** ISO 8601 with the zone's own offset. */
export function isoIn(zone: string, ms: number): string {
  const w = wallIn(zone, ms);
  const offset = offsetIn(zone, ms);
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  const tail = offset === 0 ? "Z" : `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
  return `${formatWall(w, true)}${tail}`;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "Tuesday, August 18, 2026 at 09:30" in the zone. */
export function describeIn(zone: string, ms: number, hour12 = false): string {
  const w = wallIn(zone, ms);
  const weekday = WEEKDAYS[new Date(Date.UTC(w.year, w.month - 1, w.day)).getUTCDay()];
  const seconds = w.second ? `:${pad2(w.second)}` : "";
  const clock = hour12
    ? `${w.hour % 12 === 0 ? 12 : w.hour % 12}:${pad2(w.minute)}${seconds} ${w.hour < 12 ? "AM" : "PM"}`
    : `${pad2(w.hour)}:${pad2(w.minute)}${seconds}`;
  return `${weekday}, ${MONTHS[w.month - 1]} ${w.day}, ${w.year} at ${clock}`;
}

/* ------------------------------------------------------------------ */
/* Duration parts                                                       */
/* ------------------------------------------------------------------ */

export interface Parts {
  years: number;
  months: number;
  weeks: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

export const ZERO_PARTS: Parts = {
  years: 0,
  months: 0,
  weeks: 0,
  days: 0,
  hours: 0,
  minutes: 0,
  seconds: 0,
};

const UNIT_KEYS: Record<string, keyof Parts> = {
  y: "years",
  yr: "years",
  yrs: "years",
  year: "years",
  years: "years",
  mo: "months",
  mos: "months",
  mon: "months",
  month: "months",
  months: "months",
  w: "weeks",
  wk: "weeks",
  wks: "weeks",
  week: "weeks",
  weeks: "weeks",
  d: "days",
  day: "days",
  days: "days",
  h: "hours",
  hr: "hours",
  hrs: "hours",
  hour: "hours",
  hours: "hours",
  m: "minutes",
  min: "minutes",
  mins: "minutes",
  minute: "minutes",
  minutes: "minutes",
  s: "seconds",
  sec: "seconds",
  secs: "seconds",
  second: "seconds",
  seconds: "seconds",
};

const ISO_RE =
  /^P(?:(\d+(?:\.\d+)?)Y)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)W)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i;

/**
 * Reads a typed duration: ISO 8601 ("P1DT2H", "P2W"), a clock ("1:30" or
 * "1:30:15"), or unit shorthand ("1h 30m", "2 weeks 3 days", "1y 6mo").
 * Returns null when the text is not fully understood, and for nothing at all.
 */
export function parseParts(raw: string): Parts | null {
  const text = raw.trim();
  if (!text) return null;

  const iso = ISO_RE.exec(text.replace(/\s+/g, ""));
  if (iso && text.length > 1 && iso.slice(1).some((g) => g !== undefined)) {
    return {
      years: Number(iso[1] ?? 0),
      months: Number(iso[2] ?? 0),
      weeks: Number(iso[3] ?? 0),
      days: Number(iso[4] ?? 0),
      hours: Number(iso[5] ?? 0),
      minutes: Number(iso[6] ?? 0),
      seconds: Number(iso[7] ?? 0),
    };
  }

  const clock = /^(\d+):([0-5]?\d)(?::([0-5]?\d))?$/.exec(text);
  if (clock) {
    return {
      ...ZERO_PARTS,
      hours: Number(clock[1]),
      minutes: Number(clock[2]),
      seconds: clock[3] ? Number(clock[3]) : 0,
    };
  }

  if (/^\d+(?:\.\d+)?$/.test(text)) return { ...ZERO_PARTS, minutes: Number(text) };

  const parts: Parts = { ...ZERO_PARTS };
  const re = /(\d+(?:\.\d+)?)\s*([a-zA-Z]+)/y;
  let index = 0;
  let matched = false;
  while (index < text.length) {
    const ch = text[index];
    if (/[\s,]/.test(ch) || text.startsWith("and ", index)) {
      index += text.startsWith("and ", index) ? 4 : 1;
      continue;
    }
    re.lastIndex = index;
    const m = re.exec(text);
    if (!m) return null;
    const key = UNIT_KEYS[m[2].toLowerCase()];
    if (!key) return null;
    parts[key] += Number(m[1]);
    matched = true;
    index = re.lastIndex;
  }
  return matched ? parts : null;
}

/** True when every part is zero. */
export function isZeroParts(p: Parts): boolean {
  return !(p.years || p.months || p.weeks || p.days || p.hours || p.minutes || p.seconds);
}

/** "P1Y2M3DT4H5M6S"; weeks fold into days, and nothing at all is "PT0S". */
export function isoDuration(p: Parts): string {
  const days = p.days + p.weeks * 7;
  let out = "P";
  if (p.years) out += `${p.years}Y`;
  if (p.months) out += `${p.months}M`;
  if (days) out += `${days}D`;
  let time = "";
  if (p.hours) time += `${p.hours}H`;
  if (p.minutes) time += `${p.minutes}M`;
  if (p.seconds) time += `${p.seconds}S`;
  if (time) out += `T${time}`;
  return out === "P" ? "PT0S" : out;
}

const PART_NAMES: [keyof Parts, string][] = [
  ["years", "year"],
  ["months", "month"],
  ["weeks", "week"],
  ["days", "day"],
  ["hours", "hour"],
  ["minutes", "minute"],
  ["seconds", "second"],
];

/** "1 year, 2 months, 3 days"; nothing at all is "0 seconds". */
export function describeParts(p: Parts): string {
  const out: string[] = [];
  for (const [key, name] of PART_NAMES) {
    const n = p[key];
    if (n) out.push(`${n} ${name}${n === 1 ? "" : "s"}`);
  }
  return out.length ? out.join(", ") : "0 seconds";
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Adds whole months to a naive wall time, clamping to the month's last day. */
function addMonthsNaive(w: Wall, months: number): Wall {
  const index = w.year * 12 + (w.month - 1) + months;
  const year = Math.floor(index / 12);
  const month = (((index % 12) + 12) % 12) + 1;
  return { ...w, year, month, day: Math.min(w.day, daysInMonth(year, month)) };
}

/**
 * Shifts an instant by a duration the way a calendar does: years and months
 * move the date (January 31 plus a month is the last day of February), weeks
 * and days keep the local clock time across a daylight saving change, and
 * hours, minutes and seconds are exact elapsed time. `sign` is 1 to add and
 * -1 to subtract. Fractional years and months are not calendar quantities, so
 * they are rounded down to whole ones (see `wholeCalendarParts`). Returns NaN
 * when the result falls outside the range a date can represent.
 */
export function shift(startMs: number, zone: string, parts: Parts, sign: 1 | -1): number {
  if (!inRange(startMs)) return NaN;
  const wall = wallIn(zone, startMs);
  const months = Math.trunc(parts.years) * 12 + Math.trunc(parts.months);
  // 275,760 years is the edge of the Date range; anything past it is out.
  if (!Number.isFinite(months) || Math.abs(months) > 12 * 300_000) return NaN;
  let moved = addMonthsNaive(wall, sign * months);
  const dayCount = parts.weeks * 7 + parts.days;
  const wholeDays = Math.trunc(dayCount);
  const movedNaive = naive(moved) + sign * wholeDays * DAY;
  if (!inRange(movedNaive)) return NaN;
  moved = fromNaive(movedNaive);
  const calendarMs = instantOf(zone, moved);
  if (!inRange(calendarMs)) return NaN;
  const exact =
    (dayCount - wholeDays) * DAY +
    parts.hours * HOUR +
    parts.minutes * MINUTE +
    parts.seconds * 1000;
  const result = calendarMs + sign * Math.round(exact);
  return inRange(result) ? result : NaN;
}

/**
 * Years and months only move a calendar in whole steps, so a typed 0.5 months
 * is cut down to 0 here, where the visitor can see it, instead of being
 * echoed back and then ignored by `shift`.
 */
export function wholeCalendarParts(p: Parts): Parts {
  return { ...p, years: Math.trunc(p.years), months: Math.trunc(p.months) };
}

/* ------------------------------------------------------------------ */
/* Between two moments                                                  */
/* ------------------------------------------------------------------ */

export interface Span {
  /** True when the end is before the start; every figure is then a magnitude. */
  negative: boolean;
  /** Calendar breakdown, read on the start zone's clock. */
  parts: Parts;
  /** Exact elapsed time. */
  totalMs: number;
  /** Mondays to Fridays from the start date up to, not including, the end date. */
  businessDays: number;
  /** Listed holidays that fell on a weekday inside the span. */
  holidaysSkipped: number;
  /** Calendar days from the start date to the end date. */
  calendarDays: number;
  iso: string;
  /**
   * How far the zone's clocks moved between the two instants, in minutes
   * (60 when they went forward an hour inside the span). When this is not
   * zero the calendar breakdown and the exact totals differ by that much.
   */
  clockShiftMinutes: number;
}

/** Day number (days since the unix epoch) of a wall date. */
function dayNumber(w: Wall): number {
  return Math.floor(Date.UTC(w.year, w.month - 1, w.day) / DAY);
}

/** Weekdays in [from, to), by day number. */
function weekdaysBetween(from: number, to: number): number {
  const total = to - from;
  if (total <= 0) return 0;
  const weeks = Math.floor(total / 7);
  let count = weeks * 5;
  for (let d = from + weeks * 7; d < to; d++) {
    // Day 0 (1970-01-01) was a Thursday.
    const weekday = (((d + 4) % 7) + 7) % 7;
    if (weekday !== 0 && weekday !== 6) count++;
  }
  return count;
}

/** Reads a holiday list: ISO dates separated by anything. Bad entries are dropped. */
export function parseHolidays(raw: string): string[] {
  const out = new Set<string>();
  for (const m of raw.matchAll(/\d{4}-\d{2}-\d{2}/g)) {
    if (parseWall(m[0])) out.add(m[0]);
  }
  return [...out].sort();
}

/**
 * The span between two instants. The calendar breakdown (years, months, days
 * and the clock remainder) and the business day count are read on the wall
 * clock of `zone`, so "9:00 Monday to 9:00 Tuesday" is one day even across a
 * daylight saving change; `totalMs` is the exact elapsed time.
 */
export function between(aMs: number, bMs: number, zone: string, holidays: string[] = []): Span {
  const negative = bMs < aMs;
  const startMs = negative ? bMs : aMs;
  const endMs = negative ? aMs : bMs;
  const a = wallIn(zone, startMs);
  const b = wallIn(zone, endMs);
  const nb = naive(b);

  let months = (b.year - a.year) * 12 + (b.month - a.month);
  if (naive(addMonthsNaive(a, months)) > nb) months--;
  if (months < 0) months = 0;
  let rest = nb - naive(addMonthsNaive(a, months));
  if (rest < 0) rest = 0;
  const days = Math.floor(rest / DAY);
  rest -= days * DAY;
  const hours = Math.floor(rest / HOUR);
  rest -= hours * HOUR;
  const minutes = Math.floor(rest / MINUTE);
  rest -= minutes * MINUTE;
  const seconds = Math.floor(rest / 1000);

  const parts: Parts = {
    years: Math.floor(months / 12),
    months: months % 12,
    weeks: 0,
    days,
    hours,
    minutes,
    seconds,
  };

  const from = dayNumber(a);
  const to = dayNumber(b);
  let holidaysSkipped = 0;
  for (const holiday of holidays) {
    const w = parseWall(holiday);
    if (!w) continue;
    const d = dayNumber(w);
    const weekday = (((d + 4) % 7) + 7) % 7;
    if (d >= from && d < to && weekday !== 0 && weekday !== 6) holidaysSkipped++;
  }

  return {
    negative,
    parts,
    totalMs: endMs - startMs,
    businessDays: weekdaysBetween(from, to) - holidaysSkipped,
    holidaysSkipped,
    calendarDays: to - from,
    iso: isoDuration(parts),
    clockShiftMinutes: offsetIn(zone, endMs) - offsetIn(zone, startMs),
  };
}

/** A number with thousands separators and up to `digits` decimals, trimmed. */
export function formatNumber(n: number, digits = 2): string {
  const raw = n.toFixed(digits);
  // Only zeros after a decimal point are padding; 604800 keeps all of its own.
  const fixed = raw.includes(".") ? raw.replace(/\.?0+$/, "") : raw;
  const [whole, fraction] = fixed.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction ? `${grouped}.${fraction}` : grouped;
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

/** Old city spellings some engines still report, and the name people search for. */
const RENAMED_CITIES: Record<string, string> = {
  Calcutta: "Kolkata",
  Saigon: "Ho Chi Minh",
  Kiev: "Kyiv",
  Katmandu: "Kathmandu",
  Rangoon: "Yangon",
  Dacca: "Dhaka",
  Thimbu: "Thimphu",
  Godthab: "Nuuk",
  Faeroe: "Faroe",
};

/** A grouped select over the engine's IANA zones, local zone and UTC first. */
export function buildZoneSpec(
  zones: string[],
  localZone: string,
  id: string,
  label: string,
): SelectOptionSpec {
  const rawCity = (zone: string): string =>
    zone.includes("/") ? zone.slice(zone.lastIndexOf("/") + 1).replace(/_/g, " ") : zone;
  // Chromium still lists some zones under their old city names.
  const city = (zone: string): string => RENAMED_CITIES[rawCity(zone)] ?? rawCity(zone);
  const aliases = (zone: string): string[] =>
    RENAMED_CITIES[rawCity(zone)] ? [rawCity(zone).toLowerCase()] : [];
  const byRegion = new Map<string, SelectOption[]>();
  for (const zone of [...new Set(zones)].sort()) {
    if (!zone.includes("/") || zone === localZone) continue;
    const region = REGION_LABELS[zone.slice(0, zone.indexOf("/"))];
    if (!region) continue;
    let list = byRegion.get(region);
    if (!list) byRegion.set(region, (list = []));
    list.push({ value: zone, label: `${city(zone)} (${zone})`, synonyms: aliases(zone) });
  }
  const pinned: SelectOption[] = [];
  if (localZone && localZone !== "UTC") {
    pinned.push({
      value: localZone,
      label: `${city(localZone)} (your time zone)`,
      synonyms: ["local", "here", "my time", localZone],
    });
  }
  pinned.push({ value: "UTC", label: "UTC", synonyms: ["gmt", "zulu", "greenwich"] });
  const groups: SelectGroup[] = [
    { label: "Pinned", synonyms: ["local", "utc"], options: pinned },
    ...[...byRegion.entries()].map(([region, options]) => ({
      label: region,
      synonyms: [region.toLowerCase()],
      options,
    })),
  ];
  return { kind: "select", id, label, default: localZone || "UTC", groups };
}

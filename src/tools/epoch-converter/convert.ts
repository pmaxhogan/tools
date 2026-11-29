/**
 * The model behind the epoch converter panel: unit detection, tolerant
 * parsing, zone-aware formatting, quick adjustments, the date picker bridge,
 * and batch extraction of timestamps from pasted text.
 *
 * Pure: "now" is always an argument, never read from the clock here.
 */
import { ToolError } from "../types";

export type EpochUnit = "s" | "ms" | "us" | "ns";

export const UNIT_LABELS: Record<EpochUnit, string> = {
  s: "seconds",
  ms: "milliseconds",
  us: "microseconds",
  ns: "nanoseconds",
};

/** How many of the unit make one millisecond (or, for seconds, the inverse). */
const PER_MS: Record<Exclude<EpochUnit, "s">, bigint> = { ms: 1n, us: 1000n, ns: 1000000n };

/** The largest millisecond value a Date can hold. */
const MAX_MS = 8.64e15;

/**
 * Guess the unit of an integer timestamp from its magnitude. The seconds and
 * milliseconds boundary (1e12) matches the tool's `run()`, so the page and the
 * API never disagree: below it a value reads as seconds, which covers every
 * date up to the year 33658.
 */
export function detectUnit(digits: string): EpochUnit {
  const abs = digits.replace(/^[-+]/, "").replace(/\..*$/, "").replace(/^0+/, "");
  const len = abs.length;
  if (len <= 12) return "s";
  if (len <= 15) return "ms";
  if (len <= 18) return "us";
  return "ns";
}

export type InputKind = "unix" | "iso" | "rfc2822" | "relative" | "date";

export interface ParsedInstant {
  /** Milliseconds since the epoch. Sub-millisecond digits are truncated. */
  ms: number;
  kind: InputKind;
  /** For numeric input, the unit it was read as. */
  unit?: EpochUnit;
  /** True when `unit` was guessed rather than forced. */
  unitDetected?: boolean;
  /** True when the text named no zone or offset, so `tz` was assumed. */
  zoneAssumed?: boolean;
}

function outOfRange(raw: string): ToolError {
  return new ToolError(
    "out-of-range",
    `"${raw}" is outside the representable date range.`,
    "Dates run from the year 271821 BC to 275760 AD. Check the unit: a nanosecond value read as seconds lands far outside it.",
  );
}

function numericToMs(raw: string, unit: EpochUnit): number {
  const negative = raw.startsWith("-");
  const body = raw.replace(/^[-+]/, "");
  const [whole, frac = ""] = body.split(".");
  let ms: number;
  if (unit === "s") {
    // Seconds may carry a fraction: keep three digits of it as milliseconds.
    const wholeNum = Number(whole || "0");
    if (!Number.isFinite(wholeNum) || wholeNum > MAX_MS / 1000) throw outOfRange(raw);
    ms = wholeNum * 1000 + Number((frac + "000").slice(0, 3));
  } else {
    // BigInt keeps a 19 digit nanosecond value exact until it is divided down.
    const scaled = BigInt(whole || "0") / PER_MS[unit];
    if (scaled > BigInt(MAX_MS)) throw outOfRange(raw);
    ms = Number(scaled);
  }
  if (negative) ms = -ms;
  if (!Number.isFinite(ms) || Math.abs(ms) > MAX_MS) throw outOfRange(raw);
  return ms;
}

const RELATIVE_UNITS: Record<string, number> = {
  s: 1000,
  sec: 1000,
  secs: 1000,
  second: 1000,
  seconds: 1000,
  m: 60000,
  min: 60000,
  mins: 60000,
  minute: 60000,
  minutes: 60000,
  h: 3600000,
  hr: 3600000,
  hrs: 3600000,
  hour: 3600000,
  hours: 3600000,
  d: 86400000,
  day: 86400000,
  days: 86400000,
  w: 604800000,
  wk: 604800000,
  week: 604800000,
  weeks: 604800000,
};

/** "now", "tomorrow", "in 3 hours", "2 days ago", "+90m". Null when not one. */
function parseRelative(s: string, now: number): number | null {
  const lower = s.toLowerCase();
  if (lower === "now") return now;
  if (lower === "tomorrow") return now + 86400000;
  if (lower === "yesterday") return now - 86400000;
  const match = /^(?:(in)\s+)?([+-])?\s*(\d+(?:\.\d+)?)\s*([a-z]+)(?:\s+(ago|from now))?$/.exec(
    lower,
  );
  if (!match) return null;
  const [, leadIn, sign, amount, unitWord, tail] = match;
  const unit = RELATIVE_UNITS[unitWord];
  // A bare "5 days" is not a point in time; it needs a direction.
  if (!unit || (!leadIn && !sign && !tail)) return null;
  const delta = Number(amount) * unit;
  const backwards = tail === "ago" || sign === "-";
  return Math.round(backwards ? now - delta : now + delta);
}

const ISO_PARTS =
  /^([+-]?\d{4,6})-(\d{2})(?:-(\d{2}))?(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;
const RFC2822_SHAPE = /^(?:[A-Za-z]{3},\s*)?\d{1,2}\s+[A-Za-z]{3}\s+\d{4}\s+\d{2}:\d{2}/;
/** A trailing zone name or numeric offset, as free-form dates spell it. */
const TRAILING_ZONE =
  /(?:\b(?:Z|UTC?|GMT|[ECMPH][SD]T|AK[SD]T|BST|CES?T|IST|JST|AE[SD]T)|[+-]\d{2}:?\d{2})\s*(?:\([^)]*\))?$/i;

function daysInMonth(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function notARealDate(raw: string, why: string): ToolError {
  return new ToolError(
    "invalid-date",
    `"${raw}" is not a real date: ${why}.`,
    "Check the day, month and time. Dates are written year-month-day, such as 2026-08-06T21:00:00Z.",
  );
}

/** Read an ISO 8601 shaped string field by field, so nothing rolls over. */
function parseIso(s: string, match: RegExpExecArray, tz: string): ParsedInstant {
  const [, y, mo, d, h, mi, sec, frac, zone] = match;
  const parts: WallParts = {
    year: Number(y),
    month: Number(mo),
    day: Number(d ?? "1"),
    hour: Number(h ?? "0"),
    minute: Number(mi ?? "0"),
    second: Number(sec ?? "0"),
  };
  if (parts.month < 1 || parts.month > 12) throw notARealDate(s, `there is no month ${mo}`);
  const lastDay = daysInMonth(parts.year, parts.month);
  if (parts.day < 1 || parts.day > lastDay) throw notARealDate(s, `that month has ${lastDay} days`);
  if (parts.hour > 23) throw notARealDate(s, "the hour must be 00 to 23");
  if (parts.minute > 59) throw notARealDate(s, "the minute must be 00 to 59");
  if (parts.second > 59) throw notARealDate(s, "the second must be 00 to 59");
  const fraction = frac ? Number((frac + "000").slice(0, 3)) : 0;

  let ms: number;
  if (zone) {
    let offset = 0;
    if (!/^z$/i.test(zone)) {
      const sign = zone.startsWith("-") ? -1 : 1;
      const digits = zone.slice(1).replace(":", "");
      const hours = Number(digits.slice(0, 2));
      const minutes = Number(digits.slice(2, 4));
      if (hours > 23 || minutes > 59) throw notARealDate(s, "the UTC offset is out of range");
      offset = sign * (hours * 60 + minutes);
    }
    ms = utcFromWall(parts) - offset * 60000 + fraction;
  } else {
    ms = wallToInstant(parts, tz) + fraction;
  }
  if (!Number.isFinite(ms) || Math.abs(ms) > MAX_MS) throw outOfRange(s);
  return zone ? { ms, kind: "iso" } : { ms, kind: "iso", zoneAssumed: true };
}

/**
 * Read whatever was typed as one instant. Accepts an integer or decimal unix
 * timestamp in any of four units, ISO 8601, RFC 2822, a short relative phrase,
 * or anything else the engine's own date parser understands.
 *
 * A date that names no zone or offset is read as wall-clock time in `tz`
 * (UTC when not given), never in whatever zone the device happens to be in,
 * and the result says so through `zoneAssumed`.
 */
export function parseInstant(
  raw: string,
  opts: { unit?: EpochUnit | "auto"; now: number; tz?: string },
): ParsedInstant {
  const s = (raw ?? "").trim();
  const tz = opts.tz || "UTC";
  if (!s)
    throw new ToolError(
      "empty-input",
      "Enter a timestamp or a date to convert.",
      "Try unix seconds (1754521200), milliseconds, an ISO date like 2026-08-06T21:00:00Z, or a phrase like in 3 hours.",
    );

  // Thousands separators and underscores are common in pasted numbers, and
  // GNU date writes a unix time as @1754521200.
  const numeric = s.replace(/^@(?=[-+]?\d)/, "").replace(/(?<=\d)[_,](?=\d{3}(?!\d))/g, "");
  if (/^[-+]?\d+(\.\d+)?$/.test(numeric)) {
    const forced = opts.unit && opts.unit !== "auto" ? opts.unit : undefined;
    const unit = forced ?? detectUnit(numeric);
    return { ms: numericToMs(numeric, unit), kind: "unix", unit, unitDetected: !forced };
  }

  const relative = parseRelative(s, opts.now);
  if (relative !== null) {
    if (Math.abs(relative) > MAX_MS) throw outOfRange(s);
    return { ms: relative, kind: "relative" };
  }

  const iso = ISO_PARTS.exec(s);
  if (iso) return parseIso(s, iso, tz);

  const parsed = new Date(s);
  const engineMs = parsed.getTime();
  if (Number.isNaN(engineMs))
    throw new ToolError(
      "unparseable-date",
      `Could not read "${s}" as a timestamp or a date.`,
      "Use a unix timestamp, an ISO 8601 date like 2026-08-06T21:00:00Z, an RFC 2822 date, or a phrase like 2 days ago.",
    );
  const kind: InputKind = RFC2822_SHAPE.test(s) ? "rfc2822" : "date";
  if (TRAILING_ZONE.test(s)) return { ms: engineMs, kind };
  // The engine read the text as device-local wall time. Take that wall time
  // back out and place it in the requested zone instead.
  const ms =
    wallToInstant(
      {
        year: parsed.getFullYear(),
        month: parsed.getMonth() + 1,
        day: parsed.getDate(),
        hour: parsed.getHours(),
        minute: parsed.getMinutes(),
        second: parsed.getSeconds(),
      },
      tz,
    ) + parsed.getMilliseconds();
  return { ms, kind, zoneAssumed: true };
}

/* ------------------------------------------------------------------ */
/* zones                                                               */
/* ------------------------------------------------------------------ */

/** True when Intl knows the zone. "local" is the caller's job to resolve. */
export function isValidZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** The wall-clock reading of an instant in a zone. */
export function wallParts(ms: number, tz: string): WallParts {
  const out: Record<string, number> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    era: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms))) {
    if (part.type === "era") {
      if (part.value.startsWith("B")) out.bc = 1;
    } else if (part.type !== "literal") out[part.type] = Number(part.value);
  }
  // Astronomical year numbering: 1 BC is year 0.
  if (out.bc) out.year = 1 - out.year;
  delete out.bc;
  return out as unknown as WallParts;
}

function utcFromWall(p: WallParts): number {
  // setUTCFullYear sidesteps Date.UTC's two digit year remapping.
  const d = new Date(Date.UTC(2000, p.month - 1, p.day, p.hour, p.minute, p.second));
  d.setUTCFullYear(p.year);
  return d.getTime();
}

/** The zone's offset from UTC at an instant, in minutes, east positive. */
export function offsetMinutes(ms: number, tz: string): number {
  const wholeSecond = Math.floor(ms / 1000) * 1000;
  return Math.round((utcFromWall(wallParts(wholeSecond, tz)) - wholeSecond) / 60000);
}

function formatOffset(minutes: number, colon = true): string {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${sign}${hh}${colon ? ":" : ""}${mm}`;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

function yearText(year: number): string {
  if (year >= 0 && year <= 9999) return pad(year, 4);
  return `${year < 0 ? "-" : "+"}${pad(Math.abs(year), 6)}`;
}

/** ISO 8601 in a zone, with that zone's offset: 2026-08-06T16:00:00-05:00. */
export function isoInZone(ms: number, tz: string): string {
  const p = wallParts(ms, tz);
  const offset = offsetMinutes(ms, tz);
  const millis = ((ms % 1000) + 1000) % 1000;
  const fraction = millis ? `.${pad(millis, 3)}` : "";
  return `${yearText(p.year)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}${fraction}${offset === 0 ? "Z" : formatOffset(offset)}`;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_ABBR = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** 0 (Sunday) through 6 for a calendar date. */
function weekdayOf(p: WallParts): number {
  return new Date(utcFromWall({ ...p, hour: 0, minute: 0, second: 0 })).getUTCDay();
}

/** RFC 2822 in a zone: Thu, 06 Aug 2026 16:00:00 -0500. */
export function rfc2822InZone(ms: number, tz: string): string {
  const p = wallParts(ms, tz);
  const day = DAY_NAMES[weekdayOf(p)].slice(0, 3);
  return `${day}, ${pad(p.day)} ${MONTH_ABBR[p.month - 1]} ${yearText(p.year)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)} ${formatOffset(offsetMinutes(ms, tz), false)}`;
}

/** 1 through 366. */
export function dayOfYear(p: WallParts): number {
  const start = utcFromWall({ year: p.year, month: 1, day: 1, hour: 0, minute: 0, second: 0 });
  const today = utcFromWall({ ...p, hour: 0, minute: 0, second: 0 });
  return Math.round((today - start) / 86400000) + 1;
}

/** ISO 8601 week: weeks start Monday, week 1 holds the year's first Thursday. */
export function isoWeek(p: WallParts): { year: number; week: number } {
  const date = new Date(utcFromWall({ ...p, hour: 0, minute: 0, second: 0 }));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const year = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(2000, 0, 1));
  yearStart.setUTCFullYear(year);
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year, week };
}

/** "3 hours ago", "in 2 days": an instant relative to `now`. */
export function relativeTime(ms: number, now: number): string {
  const deltaSec = Math.round((ms - now) / 1000);
  const abs = Math.abs(deltaSec);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31536000],
    ["month", 2592000],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
    ["second", 1],
  ];
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, secs] of units) {
    if (abs >= secs || unit === "second") return rtf.format(Math.trunc(deltaSec / secs), unit);
  }
  return "now";
}

/* ------------------------------------------------------------------ */
/* the result table                                                    */
/* ------------------------------------------------------------------ */

export interface ResultRow {
  key: string;
  label: string;
  value: string;
}

/**
 * Every representation the panel shows for one instant. `tz` must be a real
 * IANA name (resolve "local" before calling); `zoneLabel` is what to call it.
 */
export function formatInstant(
  ms: number,
  opts: { tz: string; zoneLabel?: string; now: number },
): ResultRow[] {
  const { tz, now } = opts;
  const zoneLabel = opts.zoneLabel ?? tz;
  const p = wallParts(ms, tz);
  const week = isoWeek(p);
  const human = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    dateStyle: "full",
    timeStyle: "long",
  }).format(new Date(ms));
  const rows: ResultRow[] = [
    { key: "s", label: "Unix seconds", value: String(Math.floor(ms / 1000)) },
    { key: "ms", label: "Unix milliseconds", value: String(ms) },
    { key: "iso-utc", label: "ISO 8601 (UTC)", value: isoInZone(ms, "UTC") },
  ];
  if (tz !== "UTC")
    rows.push({ key: "iso-zone", label: `ISO 8601 (${zoneLabel})`, value: isoInZone(ms, tz) });
  rows.push(
    { key: "human", label: zoneLabel, value: human },
    { key: "rfc2822", label: "RFC 2822", value: rfc2822InZone(ms, tz) },
    { key: "relative", label: "Relative", value: relativeTime(ms, now) },
    { key: "weekday", label: "Day of week", value: DAY_NAMES[weekdayOf(p)] },
    {
      key: "week",
      label: "ISO week",
      value: `Week ${week.week} of ${week.year} (${week.year}-W${pad(week.week)})`,
    },
    { key: "doy", label: "Day of year", value: String(dayOfYear(p)) },
  );
  return rows;
}

/* ------------------------------------------------------------------ */
/* picker bridge and quick adjustments                                 */
/* ------------------------------------------------------------------ */

/**
 * The instant at which a zone's wall clock reads the given date and time. A
 * time that does not exist (the hour skipped in spring) resolves to the
 * instant just after the gap; an ambiguous one resolves to the earlier pass.
 */
export function wallToInstant(p: WallParts, tz: string): number {
  const asUtc = utcFromWall(p);
  const first = asUtc - offsetMinutes(asUtc, tz) * 60000;
  const second = asUtc - offsetMinutes(first, tz) * 60000;
  // When both guesses agree with the wall clock, the earlier one is the first pass.
  const matches = (ms: number) => utcFromWall(wallParts(ms, tz)) === asUtc;
  if (matches(first) && matches(second)) return Math.min(first, second);
  if (matches(first)) return first;
  if (matches(second)) return second;
  // Neither reading exists: the time fell in a skipped hour. Land after the gap.
  return Math.max(first, second);
}

/** Values for native date and time inputs showing an instant in a zone. */
export function toPickerValues(ms: number, tz: string): { date: string; time: string } {
  const p = wallParts(ms, tz);
  // Native date inputs only hold years 0001 to 9999.
  if (p.year < 1 || p.year > 9999) return { date: "", time: "" };
  return {
    date: `${yearText(p.year)}-${pad(p.month)}-${pad(p.day)}`,
    time: `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`,
  };
}

/** The inverse of `toPickerValues`. Null when either value is incomplete. */
export function fromPickerValues(date: string, time: string, tz: string): number | null {
  const d = /^(\d{4,6})-(\d{2})-(\d{2})$/.exec(date);
  if (!d) return null;
  const t = /^(\d{2}):(\d{2})(?::(\d{2}))?/.exec(time || "00:00");
  if (!t) return null;
  return wallToInstant(
    {
      year: Number(d[1]),
      month: Number(d[2]),
      day: Number(d[3]),
      hour: Number(t[1]),
      minute: Number(t[2]),
      second: Number(t[3] ?? "0"),
    },
    tz,
  );
}

export type Adjustment =
  | "minus-day"
  | "minus-hour"
  | "minus-minute"
  | "plus-minute"
  | "plus-hour"
  | "plus-day"
  | "start-of-day"
  | "end-of-day";

/**
 * Nudge an instant. Day steps keep the wall-clock time in the zone, so adding
 * a day across a daylight-saving change still lands on the same time of day.
 */
export function adjustInstant(ms: number, how: Adjustment, tz: string): number {
  const p = wallParts(ms, tz);
  switch (how) {
    case "minus-minute":
      return ms - 60000;
    case "plus-minute":
      return ms + 60000;
    case "minus-hour":
      return ms - 3600000;
    case "plus-hour":
      return ms + 3600000;
    case "minus-day":
      return wallToInstant(normalizeWall({ ...p, day: p.day - 1 }), tz) + (ms % 1000);
    case "plus-day":
      return wallToInstant(normalizeWall({ ...p, day: p.day + 1 }), tz) + (ms % 1000);
    case "start-of-day":
      return wallToInstant({ ...p, hour: 0, minute: 0, second: 0 }, tz);
    case "end-of-day":
      return wallToInstant({ ...p, hour: 23, minute: 59, second: 59 }, tz);
  }
}

/** Roll a day overflow (day 0, day 32) into the right month and year. */
function normalizeWall(p: WallParts): WallParts {
  const d = new Date(utcFromWall({ ...p, day: 1 }));
  d.setUTCDate(p.day);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: p.hour,
    minute: p.minute,
    second: p.second,
  };
}

/* ------------------------------------------------------------------ */
/* batch                                                               */
/* ------------------------------------------------------------------ */

export interface BatchRow {
  /** 1-based line the value was found on. */
  line: number;
  /** The text that was read as a timestamp. */
  source: string;
  ms: number;
  kind: InputKind;
  unit?: EpochUnit;
}

/** Rows past this are dropped, with `truncated` set on the result. */
export const BATCH_LIMIT = 5000;

const EMBEDDED =
  /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s?(?:Z|[+-]\d{2}:?\d{2}))?|(?<![\w.-])\d{10}(?:\.\d{1,9})?(?![\w.])|(?<![\w.-])(?:\d{13}|\d{16}|\d{19})(?![\w.])/g;

/**
 * Pull every timestamp out of pasted text. A line that is wholly a timestamp
 * or a date is read as one; otherwise the line is searched for embedded ISO
 * dates and 10, 13, 16 or 19 digit unix values, which is what log lines carry.
 */
export function extractTimestamps(
  text: string,
  opts: { unit?: EpochUnit | "auto"; now: number; tz?: string },
): { rows: BatchRow[]; truncated: boolean } {
  const rows: BatchRow[] = [];
  let truncated = false;
  const lines = (text ?? "").split(/\r?\n/);
  outer: for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const candidates: string[] = [];
    try {
      const whole = parseInstant(trimmed, opts);
      // The engine's parser accepts stray prose ("item 5"); only trust a whole
      // line that is a number, a relative phrase, or a recognized date shape.
      if (whole.kind !== "date" || /\d{4}/.test(trimmed)) {
        rows.push({ line: i + 1, source: trimmed, ...whole });
        if (rows.length >= BATCH_LIMIT) {
          truncated = i < lines.length - 1;
          break;
        }
        continue;
      }
    } catch {
      // Not a timestamp on its own; look inside the line.
    }
    for (const match of trimmed.matchAll(EMBEDDED)) candidates.push(match[0]);
    for (const source of candidates) {
      try {
        const parsed = parseInstant(source, opts);
        rows.push({ line: i + 1, source, ...parsed });
      } catch {
        continue;
      }
      if (rows.length >= BATCH_LIMIT) {
        truncated = true;
        break outer;
      }
    }
  }
  return { rows, truncated };
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** The batch table as CSV, with the zone's ISO column named after the zone. */
export function batchToCsv(rows: BatchRow[], tz: string, zoneLabel = tz): string {
  const header = ["line", "source", "unix_seconds", "unix_milliseconds", "iso_utc"];
  if (tz !== "UTC") header.push(`iso_${zoneLabel}`);
  const out = [header.map(csvCell).join(",")];
  for (const row of rows) {
    const cells = [
      String(row.line),
      row.source,
      String(Math.floor(row.ms / 1000)),
      String(row.ms),
      isoInZone(row.ms, "UTC"),
    ];
    if (tz !== "UTC") cells.push(isoInZone(row.ms, tz));
    out.push(cells.map(csvCell).join(","));
  }
  return out.join("\n") + "\n";
}

/* ------------------------------------------------------------------ */
/* the zone picker                                                     */
/* ------------------------------------------------------------------ */

export interface ZoneOption {
  value: string;
  label: string;
  synonyms: string[];
}

export interface ZoneGroup {
  label: string;
  synonyms: string[];
  options: ZoneOption[];
}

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
 * Zones whose IANA name changed. Browsers list one spelling and people search
 * for the other, so each name carries its counterpart as a search alias.
 */
const RENAMED_ZONES: [string, string][] = [
  ["Asia/Calcutta", "Asia/Kolkata"],
  ["Europe/Kiev", "Europe/Kyiv"],
  ["Asia/Saigon", "Asia/Ho_Chi_Minh"],
  ["Asia/Katmandu", "Asia/Kathmandu"],
  ["Asia/Rangoon", "Asia/Yangon"],
  ["Atlantic/Faeroe", "Atlantic/Faroe"],
  ["America/Godthab", "America/Nuuk"],
  ["Pacific/Truk", "Pacific/Chuuk"],
  ["Pacific/Ponape", "Pacific/Pohnpei"],
  ["Pacific/Enderbury", "Pacific/Kanton"],
  ["America/Buenos_Aires", "America/Argentina/Buenos_Aires"],
  ["America/Indianapolis", "America/Indiana/Indianapolis"],
  ["America/Louisville", "America/Kentucky/Louisville"],
];

/**
 * The current IANA spelling of a zone. Browsers still list some zones under
 * a retired name (Chromium lists Asia/Calcutta, not Asia/Kolkata), and that
 * retired name is the id Intl needs, so it stays the option value while the
 * label shows the name people know today.
 */
export function modernZoneName(zone: string): string {
  for (const [older, newer] of RENAMED_ZONES) if (zone === older) return newer;
  return zone;
}

/** Drop a retired spelling when the list also carries the current one. */
export function dedupeZones(zones: string[]): string[] {
  const present = new Set(zones);
  return zones.filter(
    (zone) => modernZoneName(zone) === zone || !present.has(modernZoneName(zone)),
  );
}

function cityWords(zone: string): string {
  return zone
    .slice(zone.indexOf("/") + 1)
    .replace(/[_/]/g, " ")
    .toLowerCase();
}

/** The other names a zone has gone by, as search words. */
function renamedSynonyms(zone: string): string[] {
  const words: string[] = [];
  for (const [older, newer] of RENAMED_ZONES) {
    if (zone === older) words.push(cityWords(newer), ...(ZONE_ALIASES[newer] ?? []));
    if (zone === newer) words.push(cityWords(older));
  }
  return words;
}

/** Abbreviations people search for, mapped to the zone that observes them. */
const ZONE_ALIASES: Record<string, string[]> = {
  "America/New_York": ["eastern", "est", "edt", "et"],
  "America/Chicago": ["central", "cst", "cdt", "ct"],
  "America/Denver": ["mountain", "mst", "mdt", "mt"],
  "America/Los_Angeles": ["pacific", "pst", "pdt", "pt", "california"],
  "America/Anchorage": ["alaska", "akst", "akdt"],
  "Pacific/Honolulu": ["hawaii", "hst"],
  "Europe/London": ["gmt", "bst", "uk", "britain"],
  "Europe/Berlin": ["cet", "cest", "germany"],
  "Europe/Paris": ["cet", "cest", "france"],
  "Asia/Kolkata": ["ist", "india", "calcutta"],
  "Asia/Tokyo": ["jst", "japan"],
  "Asia/Shanghai": ["china", "beijing", "cst china"],
  "Australia/Sydney": ["aest", "aedt"],
};

/**
 * Group IANA zone names by region for the searchable select, with UTC and the
 * visitor's own zone pinned first. `zones` comes from
 * Intl.supportedValuesOf("timeZone") in the panel.
 */
export function buildZoneGroups(zones: string[], localZone: string): ZoneGroup[] {
  const pinned: ZoneGroup = {
    label: "Universal and local",
    synonyms: ["utc", "gmt", "my time zone", "browser time zone"],
    options: [
      { value: "UTC", label: "UTC", synonyms: ["gmt", "coordinated universal time", "zulu", "z"] },
      {
        value: "local",
        label: localZone ? `Local time (${modernZoneName(localZone)})` : "Local time",
        synonyms: ["my time zone", "browser time zone", "device time zone", "system"],
      },
    ],
  };
  const byRegion = new Map<string, ZoneOption[]>();
  for (const zone of dedupeZones(zones)) {
    if (zone === "UTC") continue;
    const slash = zone.indexOf("/");
    const region = slash > 0 ? zone.slice(0, slash) : "Other";
    const city = zone
      .slice(slash + 1)
      .replace(/_/g, " ")
      .replace(/\//g, " ");
    const list = byRegion.get(region) ?? [];
    list.push({
      value: zone,
      label: modernZoneName(zone),
      synonyms: [city.toLowerCase(), ...(ZONE_ALIASES[zone] ?? []), ...renamedSynonyms(zone)],
    });
    byRegion.set(region, list);
  }
  const groups: ZoneGroup[] = [pinned];
  for (const region of [...byRegion.keys()].sort()) {
    groups.push({
      label: REGION_LABELS[region] ?? region,
      synonyms: [region.toLowerCase()],
      // Sorted by what is shown, so a relabeled zone sits where it is read.
      options: (byRegion.get(region) ?? []).sort((a, b) => a.label.localeCompare(b.label)),
    });
  }
  return groups;
}

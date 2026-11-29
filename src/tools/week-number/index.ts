import { ToolError, type ToolLogic } from "../types";

export interface WeekNumberOpts {
  [key: string]: unknown;
}

export interface WeekNumberResult {
  [label: string]: string;
}

const DAY_MS = 86_400_000;

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * Matches an ISO 8601 calendar date, optionally followed by a time and/or
 * offset. Only the date part is used — the tool operates on whole calendar
 * days in UTC, so time-of-day and offset are accepted (for compatibility
 * with datetime strings) but ignored, keeping results deterministic
 * regardless of the runtime's local time zone.
 */
const ISO_DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * Parse input into a UTC midnight Date for the target calendar day. `now` is
 * injected so "today" is testable; it is read with the local getters.
 */
export function parseDate(raw: string, now: Date = new Date()): Date {
  const s = (raw ?? "").trim();

  // "Today" is the visitor's own calendar day, read from the local clock. It
  // used to be the UTC day, which is already tomorrow for anyone west of
  // Greenwich in the evening.
  const relative = /^(today|now|tomorrow|yesterday)?$/i.exec(s);
  if (relative) {
    const word = (relative[1] ?? "today").toLowerCase();
    const shift = word === "tomorrow" ? 1 : word === "yesterday" ? -1 : 0;
    return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + shift));
  }

  // An ISO week such as 2024-W01 or 2024-W01-3: the reverse lookup. Without a
  // day it resolves to that week's Monday.
  const wk = /^(\d{4})-?W(\d{1,2})(?:-?([1-7]))?$/i.exec(s);
  if (wk) {
    const weekYear = Number(wk[1]);
    const week = Number(wk[2]);
    const jan4 = new Date(Date.UTC(weekYear, 0, 4));
    const week1Monday = isoWeekMonday(jan4);
    const d = new Date(
      week1Monday.getTime() + ((week - 1) * 7 + (Number(wk[3] ?? 1) - 1)) * DAY_MS,
    );
    if (week < 1 || isoWeek(d).year !== weekYear) {
      throw new ToolError(
        "invalid-date",
        `${weekYear} has no ISO week ${week}.`,
        "ISO years have 52 or 53 weeks, so use a week from 01 to 52, or 53 in a long year.",
      );
    }
    return d;
  }

  // The US month/day/year form, which is what many people type first.
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  const m = us ? [s, us[3], us[1], us[2]] : ISO_DATE_RE.exec(s);
  if (!m) {
    throw new ToolError(
      "unparseable-date",
      `Could not read "${s}" as a date.`,
      'Use a date like 2026-08-06 or 8/6/2026, an ISO week like 2026-W32, or the word "today". Leave it empty for today.',
    );
  }

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));

  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    throw new ToolError(
      "invalid-date",
      `"${s}" is not a real calendar date.`,
      "Check the month (01-12) and day (01-31) values, e.g. 2026-08-06.",
    );
  }

  return d;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInYear(year: number): number {
  return isLeapYear(year) ? 366 : 365;
}

function dayOfYear(d: Date): number {
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.round((d.getTime() - start) / DAY_MS) + 1;
}

/** ISO day number: Monday = 1 ... Sunday = 7. */
function isoDayNumber(d: Date): number {
  return ((d.getUTCDay() + 6) % 7) + 1;
}

/** Monday of the ISO week containing `d` (UTC midnight). */
function isoWeekMonday(d: Date): Date {
  const dayNum = isoDayNumber(d);
  return new Date(d.getTime() - (dayNum - 1) * DAY_MS);
}

/**
 * ISO 8601 week number and week-year. Week 1 is the week containing the
 * first Thursday of the year; the ISO week-year is the calendar year that
 * Thursday falls in, which can differ from the input's own calendar year
 * near Jan 1 / Dec 31.
 */
function isoWeek(d: Date): { week: number; year: number } {
  // Nearest Thursday: ISO weeks start Monday (day 0 in ISO terms).
  const dayNum = isoDayNumber(d); // Mon=1..Sun=7
  const thursday = new Date(d.getTime() + (4 - dayNum) * DAY_MS);

  const firstThursday = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  const firstThursdayDayNum = isoDayNumber(firstThursday);
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstThursdayDayNum + 4);

  const week = 1 + Math.round((thursday.getTime() - firstThursday.getTime()) / (7 * DAY_MS));
  return { week, year: thursday.getUTCFullYear() };
}

function isoDateStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function format(d: Date): WeekNumberResult {
  const { week, year } = isoWeek(d);
  const doy = dayOfYear(d);
  const remaining = daysInYear(d.getUTCFullYear()) - doy;
  const quarter = Math.floor(d.getUTCMonth() / 3) + 1;
  const monday = isoWeekMonday(d);
  const sunday = new Date(monday.getTime() + 6 * DAY_MS);

  return {
    // The date that was actually evaluated, so "today" and a typed week are
    // never a guess about which day the numbers below describe.
    Date: `${isoDateStr(d)} (${DAY_NAMES[d.getUTCDay()]})`,
    "ISO week": `W${String(week).padStart(2, "0")}`,
    "ISO week-year": String(year),
    "ISO week date": `${year}-W${String(week).padStart(2, "0")}-${isoDayNumber(d)}`,
    "Day of year": String(doy),
    "Day of week": `${DAY_NAMES[d.getUTCDay()]} (${isoDayNumber(d)})`,
    Quarter: `Q${quarter}`,
    "Days remaining in year": String(remaining),
    "Week range": `${isoDateStr(monday)} - ${isoDateStr(sunday)}`,
  };
}

export function run(input: string, _opts: WeekNumberOpts): WeekNumberResult {
  return format(parseDate(input));
}

export default { run } satisfies ToolLogic<string, WeekNumberResult, WeekNumberOpts>;

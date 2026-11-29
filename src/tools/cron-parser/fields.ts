/**
 * The field-level model behind the cron panel: dialects, splitting and joining
 * an expression, per-field validation and plain-English explanation, presets,
 * and dialect-aware evaluation on top of croner and cronstrue.
 *
 * Pure: every function that needs "now" takes it as an argument.
 */
import { Cron } from "croner";
import cronstrue from "cronstrue";

export type Dialect = "standard" | "seconds" | "quartz" | "aws";

export type FieldKey = "second" | "minute" | "hour" | "dom" | "month" | "dow" | "year";

export interface FieldDef {
  key: FieldKey;
  label: string;
  /** Singular unit used in explanations ("minute"). */
  unit: string;
  min: number;
  max: number;
  /** Three-letter names; index 0 maps to `nameBase`. */
  names?: string[];
  /** Numeric value of names[0]. */
  nameBase?: number;
  /** Full display names, same indexing as `names`. */
  fullNames?: string[];
  /** The field may be left out (the Quartz year). */
  optional?: boolean;
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const MONTHS_FULL = [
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
const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const DAYS_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const SECOND: FieldDef = { key: "second", label: "Second", unit: "second", min: 0, max: 59 };
const MINUTE: FieldDef = { key: "minute", label: "Minute", unit: "minute", min: 0, max: 59 };
const HOUR: FieldDef = { key: "hour", label: "Hour", unit: "hour", min: 0, max: 23 };
const DOM: FieldDef = { key: "dom", label: "Day of month", unit: "day", min: 1, max: 31 };
const MONTH: FieldDef = {
  key: "month",
  label: "Month",
  unit: "month",
  min: 1,
  max: 12,
  names: MONTHS,
  nameBase: 1,
  fullNames: MONTHS_FULL,
};
/** Classic cron: 0 through 7, where both 0 and 7 are Sunday. */
const DOW_ZERO: FieldDef = {
  key: "dow",
  label: "Day of week",
  unit: "day of the week",
  min: 0,
  max: 7,
  names: DAYS,
  nameBase: 0,
  fullNames: DAYS_FULL,
};
/** Quartz and EventBridge: 1 through 7, where 1 is Sunday. */
const DOW_ONE: FieldDef = { ...DOW_ZERO, min: 1, max: 7, nameBase: 1 };
const YEAR: FieldDef = { key: "year", label: "Year", unit: "year", min: 1970, max: 2199 };

export interface DialectInfo {
  id: Dialect;
  label: string;
  fields: FieldDef[];
  /** One honest sentence about what is different in this dialect. */
  hint: string;
  example: string;
}

export const DIALECTS: Record<Dialect, DialectInfo> = {
  standard: {
    id: "standard",
    label: "Standard",
    fields: [MINUTE, HOUR, DOM, MONTH, DOW_ZERO],
    hint: "Five fields, as in crontab and Kubernetes. When both day of month and day of week are restricted, the job runs when either one matches.",
    example: "*/15 9-17 * * 1-5",
  },
  seconds: {
    id: "seconds",
    label: "With seconds",
    fields: [SECOND, MINUTE, HOUR, DOM, MONTH, DOW_ZERO],
    hint: "Six fields with a leading seconds column, as in node-cron and Spring. Days of the week still count from 0 (Sunday).",
    example: "0 */15 9-17 * * 1-5",
  },
  quartz: {
    id: "quartz",
    label: "Quartz",
    fields: [SECOND, MINUTE, HOUR, DOM, MONTH, DOW_ONE, { ...YEAR, optional: true }],
    hint: "Six or seven fields. Days of the week count from 1 (Sunday) to 7 (Saturday), and exactly one of day of month and day of week must be a question mark.",
    example: "0 0/15 9-17 ? * MON-FRI",
  },
  aws: {
    id: "aws",
    label: "AWS EventBridge",
    fields: [MINUTE, HOUR, DOM, MONTH, DOW_ONE, YEAR],
    hint: "Six fields ending in a year, with no seconds. Days of the week count from 1 (Sunday), one of the two day fields must be a question mark, and schedules always run in UTC unless the scheduler is given a zone.",
    example: "0/15 9-17 ? * MON-FRI *",
  },
};

export const DIALECT_ORDER: Dialect[] = ["standard", "seconds", "quartz", "aws"];

/** The @shortcuts crontab understands, as standard five-field expressions. */
export const MACROS: Record<string, string> = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
};

export interface Preset {
  label: string;
  /** Always a standard five-field expression; convert with `fromStandard`. */
  expr: string;
}

export const PRESETS: Preset[] = [
  { label: "Every minute", expr: "* * * * *" },
  { label: "Every 5 minutes", expr: "*/5 * * * *" },
  { label: "Every 15 minutes", expr: "*/15 * * * *" },
  { label: "Hourly", expr: "0 * * * *" },
  { label: "Every 6 hours", expr: "0 */6 * * *" },
  { label: "Daily at midnight", expr: "0 0 * * *" },
  { label: "Weekdays at 9:00", expr: "0 9 * * 1-5" },
  { label: "Business hours, every 15 min", expr: "*/15 9-17 * * 1-5" },
  { label: "Weekends at 10:00", expr: "0 10 * * 0,6" },
  { label: "Sundays at midnight", expr: "0 0 * * 0" },
  { label: "First of the month", expr: "0 0 1 * *" },
  { label: "Quarterly", expr: "0 0 1 */3 *" },
  { label: "Yearly on January 1", expr: "0 0 1 1 *" },
];

/* ------------------------------------------------------------------ */
/* splitting and joining                                               */
/* ------------------------------------------------------------------ */

export interface SplitResult {
  /** One string per field of the dialect; a left-out optional field is "". */
  fields: string[];
  /** The @shortcut that was expanded, if the input was one. */
  macro?: string;
  /** Set when the input cannot be laid onto the dialect's fields. */
  error?: string;
}

/** Trim, collapse runs of whitespace, and unwrap an EventBridge `cron(...)`. */
export function normalizeExpression(raw: string): string {
  let s = (raw ?? "").trim().replace(/\s+/g, " ");
  const wrapped = /^cron\((.*)\)$/i.exec(s);
  if (wrapped) s = wrapped[1].trim();
  return s;
}

function fieldShape(dialect: Dialect): string {
  return DIALECTS[dialect].fields
    .map((f) => (f.optional ? `[${f.label.toLowerCase()}]` : f.label.toLowerCase()))
    .join(", ");
}

/**
 * Renumber the weekdays in a day-of-week field. Only the day numbers move: a
 * step after a slash and the week number after a # are counts, not days.
 */
function shiftDow(value: string, renumber: (day: number) => number): string {
  return value
    .split(",")
    .map((part) => {
      const [base, step] = part.split("/");
      const hash = base.indexOf("#");
      const days = hash >= 0 ? base.slice(0, hash) : base;
      const suffix = hash >= 0 ? base.slice(hash) : "";
      const shifted = days.replace(/\d+/g, (n) => String(renumber(Number(n)))) + suffix;
      return step === undefined ? shifted : `${shifted}/${step}`;
    })
    .join(",");
}

/** Shift classic 0-based weekday numbers (0 or 7 = Sunday) to 1-based ones. */
function shiftDowToOneBased(value: string): string {
  return shiftDow(value, (v) => (v === 0 || v === 7 ? 1 : v + 1));
}

/**
 * The standard five-field form of an expression in any dialect, or null when
 * it has no such form: a seconds column other than 0, a specific year, or
 * both day fields restricted in a dialect that ANDs them.
 */
export function toStandard(fields: string[], dialect: Dialect): string | null {
  const f = fields.map((v) => v.trim());
  if (dialect === "standard") return f.length === 5 && f.every(Boolean) ? f.join(" ") : null;
  if (dialect === "seconds") {
    if (f.length !== 6 || f[0] !== "0" || !f.every(Boolean)) return null;
    return f.slice(1).join(" ");
  }
  const body = dialect === "quartz" ? f.slice(1, 6) : f.slice(0, 5);
  const year = (dialect === "quartz" ? f[6] : f[5]) ?? "";
  if (dialect === "quartz" && f[0] !== "0") return null;
  if (body.length !== 5 || !body.every(Boolean)) return null;
  if (year !== "" && year !== "*") return null;
  const [minute, hour, dom, month, dow] = body;
  const domStd = dom === "?" ? "*" : dom;
  const dowStd = dow === "?" || dow === "*" ? "*" : shiftDow(dow, (v) => v - 1);
  // Standard cron would OR two restricted day fields, changing the meaning.
  if (domStd !== "*" && dowStd !== "*") return null;
  return `${minute} ${hour} ${domStd} ${month} ${dowStd}`;
}

/**
 * Carry an expression from one dialect to another, or null when it cannot be
 * said in the target (see `toStandard`).
 */
export function convertDialect(fields: string[], from: Dialect, to: Dialect): string | null {
  if (from === to) return joinFields(fields);
  const standard = toStandard(fields, from);
  return standard === null ? null : fromStandard(standard, to);
}

/**
 * Re-express a standard five-field expression in another dialect. Used for
 * presets and @shortcuts. An expression that restricts both day fields has no
 * faithful Quartz or EventBridge form (they cannot say "either"), so it comes
 * through with both set and fails that dialect's validation honestly.
 */
export function fromStandard(expr: string, dialect: Dialect): string {
  const parts = normalizeExpression(expr).split(" ");
  if (parts.length !== 5) return expr;
  const [minute, hour, dom, month, dow] = parts;
  if (dialect === "standard") return parts.join(" ");
  if (dialect === "seconds") return `0 ${parts.join(" ")}`;
  let qDom = dom;
  const qDow = dow === "*" ? "?" : shiftDowToOneBased(dow);
  if (dow !== "*" && dom === "*") qDom = "?";
  if (dialect === "quartz") return `0 ${minute} ${hour} ${qDom} ${month} ${qDow}`;
  return `${minute} ${hour} ${qDom} ${month} ${qDow} *`;
}

export function splitExpression(raw: string, dialect: Dialect): SplitResult {
  const info = DIALECTS[dialect];
  const blank = info.fields.map(() => "");
  let expr = normalizeExpression(raw);
  if (!expr) return { fields: blank };

  if (/^(rate|at)\(.*\)$/i.test(expr)) {
    return {
      fields: blank,
      error:
        "This is an EventBridge rate or one-time expression, not a cron expression. It has no fields to read: rate(5 minutes) simply runs every 5 minutes from when the rule is created.",
    };
  }

  let macro: string | undefined;
  if (expr.toLowerCase() === "@reboot") {
    return {
      fields: blank,
      error: "@reboot runs once when the cron service starts, so it has no schedule to preview.",
    };
  }
  if (expr.startsWith("@")) {
    const expansion = MACROS[expr.toLowerCase()];
    if (!expansion) {
      return {
        fields: blank,
        error: `Unknown shortcut "${expr}". Known shortcuts: ${Object.keys(MACROS).join(", ")}.`,
      };
    }
    macro = expr.toLowerCase();
    expr = fromStandard(expansion, dialect);
  }

  const parts = expr.split(" ");
  const required = info.fields.filter((f) => !f.optional).length;
  if (parts.length < required || parts.length > info.fields.length) {
    const want =
      required === info.fields.length ? `${required}` : `${required} or ${info.fields.length}`;
    return {
      fields: info.fields.map((_, i) => parts[i] ?? ""),
      macro,
      error: `${info.label} expressions have ${want} fields (${fieldShape(dialect)}), but this one has ${parts.length}.`,
    };
  }
  return { fields: info.fields.map((_, i) => parts[i] ?? ""), macro };
}

/** The inverse of `splitExpression`: trailing blank optional fields are dropped. */
export function joinFields(fields: string[]): string {
  const cleaned = fields.map((f) => f.trim().replace(/\s+/g, ""));
  while (cleaned.length > 0 && cleaned[cleaned.length - 1] === "") cleaned.pop();
  return cleaned.map((f) => (f === "" ? "*" : f)).join(" ");
}

/**
 * The dialect an expression most plausibly belongs to, judged by its shape
 * alone, or null when the shape fits none. Lets the panel follow a pasted
 * expression instead of rejecting it for having the wrong field count.
 */
export function detectDialect(raw: string): Dialect | null {
  const trimmed = (raw ?? "").trim();
  if (/^cron\(.*\)$/i.test(trimmed)) return "aws";
  const expr = normalizeExpression(trimmed);
  if (!expr) return null;
  if (expr.startsWith("@")) return "standard";
  const parts = expr.split(" ");
  if (parts.length === 5) return "standard";
  if (parts.length === 7) return "quartz";
  if (parts.length === 6) {
    const last = parts[5];
    const hasQuestion = parts.includes("?");
    // A trailing four digit year (or a year range) with no seconds column.
    if (/^\d{4}([-,/]\d+)*$/.test(last)) return "aws";
    return hasQuestion ? "quartz" : "seconds";
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* per-field validation                                                */
/* ------------------------------------------------------------------ */

function usesQuestionMark(dialect: Dialect): boolean {
  return dialect === "quartz" || dialect === "aws";
}

/** Resolve a number or a three-letter name against a field; null if neither. */
function resolveValue(def: FieldDef, token: string): number | null {
  if (/^\d+$/.test(token)) return Number(token);
  if (def.names) {
    const index = def.names.indexOf(token.toUpperCase());
    if (index >= 0) return index + (def.nameBase ?? 0);
  }
  return null;
}

function rangeText(def: FieldDef): string {
  const names = def.names ? ` or ${def.names[0]} to ${def.names[def.names.length - 1]}` : "";
  return `${def.min} to ${def.max}${names}`;
}

function checkValue(def: FieldDef, token: string): string | null {
  const value = resolveValue(def, token);
  if (value === null) return `"${token}" is not a valid ${def.unit}. Use ${rangeText(def)}.`;
  if (value < def.min || value > def.max)
    return `${token} is out of range for ${def.label.toLowerCase()}. Use ${rangeText(def)}.`;
  return null;
}

/**
 * Validate one field. Returns a sentence describing the first problem, or null
 * when the field is well formed. croner stays the final authority on the whole
 * expression; this exists so the error lands on the box that caused it.
 */
export function validateField(def: FieldDef, raw: string, dialect: Dialect): string | null {
  const value = raw.trim();
  if (value === "") return def.optional ? null : `${def.label} is required. Use * for any.`;
  if (/\s/.test(value)) return "A field cannot contain spaces.";

  for (const part of value.split(",")) {
    if (part === "") return "Remove the empty item between commas.";

    if (part === "?") {
      if (!usesQuestionMark(dialect) || (def.key !== "dom" && def.key !== "dow"))
        return usesQuestionMark(dialect)
          ? "A question mark is only allowed in the two day fields."
          : `A question mark is not part of ${DIALECTS[dialect].label.toLowerCase()} cron. Use * instead.`;
      if (value !== "?") return "A question mark must be the whole field.";
      continue;
    }

    if (def.key === "dom") {
      if (part === "L" || part === "LW") continue;
      const nearest = /^(\d+)W$/i.exec(part);
      if (nearest) {
        const err = checkValue(def, nearest[1]);
        if (err) return err;
        continue;
      }
    }
    if (def.key === "dow") {
      if (part === "L") continue;
      const last = /^([A-Za-z]{3}|\d)L$/.exec(part);
      if (last) {
        const err = checkValue(def, last[1]);
        if (err) return err;
        continue;
      }
      const nth = /^([A-Za-z]{3}|\d)#(\d+)$/.exec(part);
      if (nth) {
        const err = checkValue(def, nth[1]);
        if (err) return err;
        const n = Number(nth[2]);
        if (n < 1 || n > 5) return "The number after # is the week of the month, 1 to 5.";
        continue;
      }
    }

    const pieces = part.split("/");
    if (pieces.length > 2) return `"${part}" has more than one slash.`;
    const [base, step] = pieces;
    if (step !== undefined) {
      if (!/^\d+$/.test(step) || Number(step) < 1)
        return `The step after the slash must be a whole number of 1 or more, not "${step}".`;
      if (Number(step) > def.max - def.min + 1)
        return `A step of ${step} is larger than the whole ${def.unit} range.`;
    }
    if (base === "*") continue;
    if (base === "") return `"${part}" is missing the value before the slash.`;

    const ends = base.split("-");
    if (ends.length > 2 || ends.some((e) => e === ""))
      return `"${base}" is not a valid range. Write it as start-end.`;
    for (const end of ends) {
      const err = checkValue(def, end);
      if (err) return err;
    }
    if (ends.length === 2) {
      const from = resolveValue(def, ends[0]) as number;
      const to = resolveValue(def, ends[1]) as number;
      if (from > to)
        return `The range ${base} runs backwards. Put the smaller value first, or list two ranges.`;
    }
  }
  return null;
}

export interface ExpressionCheck {
  /** One entry per field of the dialect: an error sentence or null. */
  fieldErrors: (string | null)[];
  /** A problem that belongs to the expression as a whole. */
  error: string | null;
}

/** Validate every field plus the cross-field rules of the dialect. */
export function validateFields(fields: string[], dialect: Dialect): ExpressionCheck {
  const defs = DIALECTS[dialect].fields;
  const fieldErrors = defs.map((def, i) => validateField(def, fields[i] ?? "", dialect));
  let error: string | null = null;
  if (usesQuestionMark(dialect) && fieldErrors.every((e) => e === null)) {
    const dom = (fields[defs.findIndex((d) => d.key === "dom")] ?? "").trim();
    const dow = (fields[defs.findIndex((d) => d.key === "dow")] ?? "").trim();
    const marks = [dom, dow].filter((v) => v === "?").length;
    if (marks === 0)
      error = `${DIALECTS[dialect].label} cannot restrict day of month and day of week together. Set whichever one you are not using to a question mark.`;
    else if (marks === 2)
      error =
        "Day of month and day of week cannot both be a question mark. Give one of them a value or *.";
  }
  return { fieldErrors, error };
}

/* ------------------------------------------------------------------ */
/* per-field explanation                                               */
/* ------------------------------------------------------------------ */

const ORDINALS = ["", "first", "second", "third", "fourth", "fifth"];

function plural(unit: string, n: number): string {
  if (n === 1) return unit;
  if (unit === "day of the week") return "days of the week";
  return `${unit}s`;
}

function displayValue(def: FieldDef, token: string): string {
  const value = resolveValue(def, token);
  if (value === null) return token;
  if (def.fullNames) {
    const index = (value - (def.nameBase ?? 0)) % def.fullNames.length;
    return def.fullNames[index] ?? token;
  }
  if (def.key === "hour") return `${String(value).padStart(2, "0")}:00`;
  return String(value);
}

function singlePhrase(def: FieldDef, token: string): string {
  const shown = displayValue(def, token);
  switch (def.key) {
    case "second":
      return `at second ${shown}`;
    case "minute":
      return `at minute ${shown}`;
    case "hour":
      return `during the ${shown} hour`;
    case "dom":
      return `on day ${shown}`;
    case "month":
      return `in ${shown}`;
    case "dow":
      return `on ${shown}`;
    case "year":
      return `in ${shown}`;
  }
}

function explainPart(def: FieldDef, part: string): string {
  if (part === "?") return "no specific value";
  if (def.key === "dom") {
    if (part === "L") return "on the last day of the month";
    if (part === "LW") return "on the last weekday of the month";
    const nearest = /^(\d+)W$/i.exec(part);
    if (nearest) return `on the weekday nearest day ${nearest[1]}`;
  }
  if (def.key === "dow") {
    if (part === "L") return "on the last day of the week";
    const last = /^([A-Za-z]{3}|\d)L$/.exec(part);
    if (last) return `on the last ${displayValue(def, last[1])} of the month`;
    const nth = /^([A-Za-z]{3}|\d)#(\d+)$/.exec(part);
    if (nth)
      return `on the ${ORDINALS[Number(nth[2])] ?? `number ${nth[2]}`} ${displayValue(def, nth[1])} of the month`;
  }

  const [base, stepRaw] = part.split("/");
  const step = stepRaw === undefined ? null : Number(stepRaw);
  const every =
    step === null || step === 1 ? `every ${def.unit}` : `every ${step} ${plural(def.unit, step)}`;

  if (base === "*") return every;
  const ends = base.split("-");
  if (ends.length === 2) {
    const span = `${displayValue(def, ends[0])} through ${displayValue(def, ends[1])}`;
    return step === null ? `${span}` : `${every} from ${span}`;
  }
  if (step !== null) return `${every} starting at ${displayValue(def, base)}`;
  return singlePhrase(def, base);
}

/** A short plain-English reading of one field. Never throws. */
export function explainField(def: FieldDef, raw: string): string {
  const value = raw.trim();
  if (value === "") return def.optional ? "any year" : "";
  const parts = value.split(",").filter(Boolean);
  if (parts.length === 0) return "";
  const phrases = parts.map((part) => explainPart(def, part));
  if (phrases.length === 1) return phrases[0];
  return `${phrases.slice(0, -1).join(", ")} and ${phrases[phrases.length - 1]}`;
}

/* ------------------------------------------------------------------ */
/* evaluation                                                          */
/* ------------------------------------------------------------------ */

interface CronerPlan {
  pattern: string;
  mode: "5-part" | "6-part" | "7-part";
  alternativeWeekdays: boolean;
}

/**
 * Rewrite the `start/step` form (`0/15`, the usual Quartz and EventBridge
 * spelling) as the range `start-max/step` it means. croner refuses a numeric
 * step prefix, so without this the form every Quartz tutorial uses would not
 * evaluate. Anything that is not a plain `value/step` passes through.
 */
export function expandStartStep(def: FieldDef, value: string): string {
  return value
    .split(",")
    .map((part) => {
      const match = /^([A-Za-z]{3}|\d+)\/(\d+)$/.exec(part);
      if (!match) return part;
      const start = resolveValue(def, match[1]);
      if (start === null) return part;
      // Classic weekdays run 0 to 6; 7 is a second spelling of Sunday.
      const max = def.key === "dow" && def.min === 0 && start <= 6 ? 6 : def.max;
      return `${start}-${Math.max(start, max)}/${match[2]}`;
    })
    .join(",");
}

/** How to hand a dialect's fields to croner. */
export function toCroner(fields: string[], dialect: Dialect): CronerPlan {
  const defs = DIALECTS[dialect].fields;
  const joined = joinFields(
    fields.map((value, index) =>
      defs[index] ? expandStartStep(defs[index], value.trim()) : value,
    ),
  );
  if (dialect === "standard")
    return { pattern: joined, mode: "5-part", alternativeWeekdays: false };
  if (dialect === "seconds") return { pattern: joined, mode: "6-part", alternativeWeekdays: false };
  // croner reads a question mark as something else entirely; in both of these
  // dialects it only ever means "not this field", which is what * evaluates to.
  const plain = joined.replace(/\?/g, "*");
  if (dialect === "quartz") {
    const count = plain.split(" ").length;
    return { pattern: plain, mode: count === 7 ? "7-part" : "6-part", alternativeWeekdays: true };
  }
  return { pattern: `0 ${plain}`, mode: "7-part", alternativeWeekdays: true };
}

function reason(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/^Error:\s*/i, "")
    .replace(/^CronPattern:\s*/i, "")
    .trim();
}

function buildJob(fields: string[], dialect: Dialect, tz: string): Cron {
  const plan = toCroner(fields, dialect);
  return new Cron(plan.pattern, {
    timezone: tz,
    mode: plan.mode,
    alternativeWeekdays: plan.alternativeWeekdays,
  });
}

/** The whole expression in one sentence. Throws an Error with a clean message. */
export function describeFields(fields: string[], dialect: Dialect): string {
  const joined = joinFields(fields);
  const oneBased = dialect === "quartz" || dialect === "aws";
  const expr = dialect === "aws" ? `0 ${joined}` : joined;
  try {
    return cronstrue.toString(expr, {
      throwExceptionOnParseError: true,
      dayOfWeekStartIndexZero: !oneBased,
    });
  } catch (err) {
    throw new Error(reason(err), { cause: err });
  }
}

/** Upcoming fire times after `from`. Throws an Error with a clean message. */
export function upcomingRuns(
  fields: string[],
  dialect: Dialect,
  opts: { tz: string; from: Date; count: number },
): Date[] {
  try {
    return buildJob(fields, dialect, opts.tz).nextRuns(opts.count, opts.from);
  } catch (err) {
    throw new Error(reason(err), { cause: err });
  }
}

/* ------------------------------------------------------------------ */
/* zone helpers and the day strip                                      */
/* ------------------------------------------------------------------ */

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

/** Hidden search words for a zone: its city, plus the city of any other name it has had. */
export function zoneSynonyms(zone: string): string[] {
  const words = [cityWords(zone)];
  for (const [older, newer] of RENAMED_ZONES) {
    if (zone === older) words.push(cityWords(newer));
    if (zone === newer) words.push(cityWords(older));
  }
  return words;
}

/** True when Intl knows the zone. */
export function isValidZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallParts(ms: number, tz: string): WallParts {
  const out: Record<string, number> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms))) {
    if (part.type !== "literal") out[part.type] = Number(part.value);
  }
  return out as unknown as WallParts;
}

/** The zone's offset from UTC at an instant, in milliseconds (east positive). */
function offsetAt(ms: number, tz: string): number {
  const p = wallParts(ms, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** The instant a calendar day begins in a zone. */
function zonedMidnight(year: number, month: number, day: number, tz: string): number {
  const guess = Date.UTC(year, month - 1, day);
  const first = guess - offsetAt(guess, tz);
  return guess - offsetAt(first, tz);
}

export interface DayBucket {
  /** Calendar date in the chosen zone, YYYY-MM-DD. */
  date: string;
  /** Short weekday name, e.g. "Mon". */
  weekday: string;
  /** Day of the month. */
  day: number;
  /** Fires counted on that day, capped at `cap`. */
  count: number;
  /** True when the day has more fires than `cap`. */
  capped: boolean;
  /** The first fire of that day, if any. */
  first: Date | null;
}

const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * A day-by-day view of when the schedule fires, starting with the day `from`
 * falls on in the zone. Each day counts at most `cap` fires so an every-second
 * schedule cannot stall the page.
 */
export function dayBuckets(
  fields: string[],
  dialect: Dialect,
  opts: { tz: string; from: Date; days?: number; cap?: number },
): DayBucket[] {
  const days = opts.days ?? 14;
  const cap = opts.cap ?? 24;
  let job: Cron;
  try {
    job = buildJob(fields, dialect, opts.tz);
  } catch (err) {
    throw new Error(reason(err), { cause: err });
  }
  const start = wallParts(opts.from.getTime(), opts.tz);
  const buckets: DayBucket[] = [];
  for (let i = 0; i < days; i++) {
    // Date.UTC normalizes day overflow, giving the calendar date i days on.
    const cal = new Date(Date.UTC(start.year, start.month - 1, start.day + i));
    const y = cal.getUTCFullYear();
    const m = cal.getUTCMonth() + 1;
    const d = cal.getUTCDate();
    const dayStart = zonedMidnight(y, m, d, opts.tz);
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    const dayEnd = zonedMidnight(
      next.getUTCFullYear(),
      next.getUTCMonth() + 1,
      next.getUTCDate(),
      opts.tz,
    );
    // The first day only counts what is still ahead of `from`.
    const after = new Date(Math.max(dayStart - 1, i === 0 ? opts.from.getTime() : 0));
    const runs = job.nextRuns(cap + 1, after).filter((run) => run.getTime() < dayEnd);
    buckets.push({
      date: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      weekday: SHORT_DAYS[cal.getUTCDay()],
      day: d,
      count: Math.min(runs.length, cap),
      capped: runs.length > cap,
      first: runs[0] ?? null,
    });
  }
  return buckets;
}

/** "in 3 hours", "in 2 days": how far a future run is from `now`. */
export function relativeFrom(target: Date, now: Date): string {
  const deltaSec = Math.round((target.getTime() - now.getTime()) / 1000);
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

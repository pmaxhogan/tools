/**
 * Pure helpers behind the Discord timestamp panel: the full style list, a
 * preview of what each tag renders as, and the reverse direction (reading a
 * pasted tag, snowflake, or plain timestamp back into an instant).
 *
 * Nothing here reads the clock or the visitor's settings: the locale, the
 * time zone and "now" are all arguments.
 */

export interface DiscordStyle {
  /** The letter after the second colon, or "" for the bare `<t:123>` form. */
  code: string;
  name: string;
  /** What the style is for, shown under the name. */
  note: string;
}

/**
 * Every style Discord renders. `s` and `S` are the two short date and time
 * styles Discord added in 2025; older clients show them as the default style.
 */
export const STYLES: DiscordStyle[] = [
  { code: "t", name: "Short time", note: "Hours and minutes" },
  { code: "T", name: "Long time", note: "Hours, minutes and seconds" },
  { code: "d", name: "Short date", note: "Numeric date" },
  { code: "D", name: "Long date", note: "Date with the month spelled out" },
  { code: "f", name: "Short date and time", note: "The default when no style is given" },
  { code: "F", name: "Long date and time", note: "Adds the weekday" },
  { code: "s", name: "Compact date and time", note: "Numeric date with the time (newer clients)" },
  {
    code: "S",
    name: "Compact date and time with seconds",
    note: "Numeric date with seconds (newer clients)",
  },
  { code: "R", name: "Relative", note: "Counts down or up, and keeps updating" },
];

/** The tag text for an instant: `<t:1754521200:R>`. */
export function tagFor(ms: number, code: string): string {
  const seconds = Math.floor(ms / 1000);
  return code ? `<t:${seconds}:${code}>` : `<t:${seconds}>`;
}

/**
 * Relative wording with the same rounding thresholds Discord's client uses
 * (it formats relative times with moment.js): under 45 seconds is "a few
 * seconds", under 90 seconds "a minute", up to 44 minutes in minutes, and so
 * on through hours, days, months and years.
 */
export function relativeText(ms: number, now: number): string {
  const diff = ms - now;
  const abs = Math.abs(diff);
  const seconds = Math.round(abs / 1000);
  const minutes = Math.round(abs / 60_000);
  const hours = Math.round(abs / 3_600_000);
  const days = Math.round(abs / 86_400_000);
  const months = Math.round(days / 30.4375);
  const years = Math.round(days / 365.25);

  let body: string;
  if (seconds < 45) body = "a few seconds";
  else if (seconds < 90) body = "a minute";
  else if (minutes < 45) body = `${minutes} minutes`;
  else if (minutes < 90) body = "an hour";
  else if (hours < 22) body = `${hours} hours`;
  else if (hours < 36) body = "a day";
  // Hours round up to 36 half an hour before days round up to 2, so the
  // count is floored at 2 here: "1 days" is never right.
  else if (days < 26) body = `${Math.max(2, days)} days`;
  else if (days < 46) body = "a month";
  else if (days < 320) body = `${Math.max(2, months)} months`;
  else if (days < 548) body = "a year";
  else body = `${Math.max(2, years)} years`;

  return diff > 0 ? `in ${body}` : `${body} ago`;
}

const hourStyleCache = new Map<string, boolean>();

/** True for a locale whose clock runs 00 to 23. */
function usesTwoDigitHour(locale?: string): boolean {
  const key = locale ?? "";
  let known = hourStyleCache.get(key);
  if (known === undefined) {
    known = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hour12 === false;
    hourStyleCache.set(key, known);
  }
  return known;
}

/**
 * What Discord shows for one style. Absolute styles are formatted in the
 * given locale and time zone, which is what the reader's client does with
 * their own settings; the relative style is English, as the preview cannot
 * know every client language.
 */
export function previewStyle(
  code: string,
  ms: number,
  now: number,
  locale?: string,
  timeZone?: string,
): string {
  const date = new Date(ms);
  // Locales on a 24 hour clock write 04:30, not 4:30, and so does Discord.
  const hour = usesTwoDigitHour(locale) ? "2-digit" : "numeric";
  const fmt = (options: Intl.DateTimeFormatOptions): string =>
    new Intl.DateTimeFormat(locale, {
      ...options,
      ...(options.hour ? { hour } : {}),
      timeZone,
    }).format(date);
  switch (code) {
    case "t":
      return fmt({ hour: "numeric", minute: "2-digit" });
    case "T":
      return fmt({ hour: "numeric", minute: "2-digit", second: "2-digit" });
    case "d":
      return fmt({ year: "numeric", month: "2-digit", day: "2-digit" });
    case "D":
      return fmt({ year: "numeric", month: "long", day: "numeric" });
    case "F":
      return fmt({
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
    case "s":
      return fmt({
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "numeric",
        minute: "2-digit",
      });
    case "S":
      return fmt({
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
      });
    case "R":
      return relativeText(ms, now);
    default:
      return fmt({
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
  }
}

/** Discord's epoch: the first second of 2015, in unix milliseconds. */
export const DISCORD_EPOCH_MS = 1_420_070_400_000;

export interface Decoded {
  ms: number;
  /** What the pasted text was recognized as. */
  kind: "tag" | "snowflake" | "seconds" | "milliseconds" | "date";
  /** The style letter of a pasted tag, when it had one. */
  style?: string;
  /** A one line explanation of how it was read. */
  detail: string;
}

const TAG_RE = /<t:(-?\d{1,16})(?::([a-zA-Z]))?>/;

/**
 * Reads pasted text back into an instant. Accepts a `<t:...>` tag anywhere in
 * the text, a Discord snowflake id (17 to 20 digits), unix seconds or
 * milliseconds, or anything `Date` can parse. Returns null for text that is
 * none of those, and for an empty string.
 */
export function decode(raw: string): Decoded | null {
  const text = raw.trim();
  if (!text) return null;

  const tag = TAG_RE.exec(text);
  if (tag) {
    const ms = Number(tag[1]) * 1000;
    if (!valid(ms)) return null;
    const style = tag[2];
    const known = STYLES.find((s) => s.code === style);
    return {
      ms,
      kind: "tag",
      style,
      detail: style
        ? known
          ? `A timestamp tag in the ${known.name.toLowerCase()} style.`
          : `A timestamp tag with the unknown style letter ${style}, which Discord shows in the default style.`
        : "A timestamp tag with no style letter, which Discord shows as short date and time.",
    };
  }

  if (/^\d{17,20}$/.test(text)) {
    const ms = Number(BigInt(text) >> 22n) + DISCORD_EPOCH_MS;
    if (!valid(ms)) return null;
    return {
      ms,
      kind: "snowflake",
      detail: "A Discord snowflake id. The time it was created is stored in its top 42 bits.",
    };
  }

  if (/^-?\d+$/.test(text)) {
    const n = Number(text);
    const isMs = Math.abs(n) >= 1e12;
    const ms = isMs ? n : n * 1000;
    if (!valid(ms)) return null;
    return {
      ms,
      kind: isMs ? "milliseconds" : "seconds",
      detail: isMs ? "Read as unix milliseconds." : "Read as unix seconds.",
    };
  }

  const ms = new Date(text).getTime();
  if (!valid(ms)) return null;
  return { ms, kind: "date", detail: "Read as a date." };
}

function valid(ms: number): boolean {
  return Number.isFinite(ms) && Math.abs(ms) <= 8.64e15;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * The value a `datetime-local` input holds for an instant, given the zone
 * offset in minutes east of UTC at that instant (the browser supplies it).
 */
export function toLocalInput(ms: number, offsetMinutes: number): string {
  const d = new Date(ms + offsetMinutes * 60_000);
  const year = String(d.getUTCFullYear()).padStart(4, "0");
  return `${year}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

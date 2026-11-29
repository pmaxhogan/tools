/**
 * The pure counting layer behind the character counter panel.
 *
 * `index.ts` keeps the tool contract (`run()` returning a Record for the
 * generic surfaces). This module is the richer, synchronous half the bespoke
 * panel renders: one pass of counts, SMS segment math, limit meters, a
 * character class breakdown and a word frequency table. No DOM, no storage.
 */

export interface TextStats {
  /** Grapheme clusters: what a reader sees as one character. */
  characters: number;
  /** Grapheme clusters that are not whitespace. */
  charactersNoSpaces: number;
  codePoints: number;
  utf16Units: number;
  utf8Bytes: number;
  utf16Bytes: number;
  words: number;
  sentences: number;
  paragraphs: number;
  lines: number;
  /** Seconds to read silently at READING_WPM. */
  readingSeconds: number;
  /** Seconds to say aloud at SPEAKING_WPM. */
  speakingSeconds: number;
}

/** Average adult silent reading speed for English prose. */
export const READING_WPM = 238;
/** A comfortable presentation pace. */
export const SPEAKING_WPM = 150;

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
const wordSegmenter = new Intl.Segmenter("en", { granularity: "word" });
const sentenceSegmenter = new Intl.Segmenter("en", { granularity: "sentence" });

/** UTF-8 length without allocating the encoded bytes. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return bytes;
}

export function countStats(text: string): TextStats {
  if (text === "") {
    return {
      characters: 0,
      charactersNoSpaces: 0,
      codePoints: 0,
      utf16Units: 0,
      utf8Bytes: 0,
      utf16Bytes: 0,
      words: 0,
      sentences: 0,
      paragraphs: 0,
      lines: 0,
      readingSeconds: 0,
      speakingSeconds: 0,
    };
  }

  let characters = 0;
  let charactersNoSpaces = 0;
  for (const { segment } of graphemes.segment(text)) {
    characters++;
    if (!/^\s+$/.test(segment)) charactersNoSpaces++;
  }

  let words = 0;
  for (const { isWordLike } of wordSegmenter.segment(text)) if (isWordLike) words++;

  let sentences = 0;
  for (const { segment } of sentenceSegmenter.segment(text)) if (segment.trim() !== "") sentences++;

  const paragraphs = text
    .split(/\r?\n\s*\r?\n+/)
    .map((p) => p.trim())
    .filter((p) => p !== "").length;

  let codePoints = 0;
  for (const _ of text) codePoints++;

  return {
    characters,
    charactersNoSpaces,
    codePoints,
    utf16Units: text.length,
    utf8Bytes: utf8Length(text),
    utf16Bytes: text.length * 2,
    words,
    sentences,
    paragraphs,
    lines: text.split(/\r\n|\r|\n/).length,
    readingSeconds: (words / READING_WPM) * 60,
    speakingSeconds: (words / SPEAKING_WPM) * 60,
  };
}

/** "45 sec", "3 min 20 sec", "1 hr 4 min". Rounds up so 1 word is not "0 sec". */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0 sec";
  const total = Math.ceil(seconds);
  if (total < 60) return `${total} sec`;
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes < 60) return rest === 0 ? `${minutes} min` : `${minutes} min ${rest} sec`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes === 0 ? `${hours} hr` : `${hours} hr ${restMinutes} min`;
}

/* ------------------------------------------------------------------ */
/* SMS                                                                 */
/* ------------------------------------------------------------------ */

/**
 * The GSM 03.38 default alphabet beyond printable ASCII, as code points so
 * this file stays ASCII: pound, yen, accented vowels, the Greek capitals the
 * alphabet carries, and the Nordic and German letters.
 */
const GSM_BASIC_NON_ASCII = [
  0xa3, 0xa5, 0xe8, 0xe9, 0xf9, 0xec, 0xf2, 0xc7, 0xd8, 0xf8, 0xc5, 0xe5, 0x394, 0x3a6, 0x393,
  0x39b, 0x3a9, 0x3a0, 0x3a8, 0x3a3, 0x398, 0x39e, 0xc6, 0xe6, 0xdf, 0xc9, 0xa4, 0xa1, 0xc4, 0xd6,
  0xd1, 0xdc, 0xa7, 0xbf, 0xe4, 0xf6, 0xf1, 0xfc, 0xe0,
];

/** Extension table characters: each costs an escape plus the character, two septets. */
const GSM_EXTENDED = new Set<number>([
  0x0c, // form feed
  0x5e, // ^
  0x7b, // {
  0x7d, // }
  0x5c, // backslash
  0x5b, // [
  0x7e, // ~
  0x5d, // ]
  0x7c, // |
  0x20ac, // euro sign
]);

const GSM_BASIC = new Set<number>(GSM_BASIC_NON_ASCII);
GSM_BASIC.add(0x0a);
GSM_BASIC.add(0x0d);
for (let cp = 0x20; cp <= 0x7e; cp++) {
  // The backtick is in neither table; the extension characters are handled above.
  if (cp !== 0x60 && !GSM_EXTENDED.has(cp)) GSM_BASIC.add(cp);
}

function isGsm(segment: string): boolean {
  for (const ch of segment) {
    const cp = ch.codePointAt(0) ?? 0;
    if (!GSM_BASIC.has(cp) && !GSM_EXTENDED.has(cp)) return false;
  }
  return true;
}

export interface SmsInfo {
  encoding: "GSM-7" | "UCS-2";
  /** Septets for GSM-7, UTF-16 code units for UCS-2. */
  units: number;
  segments: number;
  /** Capacity of one segment at the current segment count. */
  perSegment: number;
  /** Units left before another segment is needed. */
  remaining: number;
  /** Distinct characters that forced UCS-2, in first-seen order (at most 12). */
  forcing: string[];
}

export function smsInfo(text: string): SmsInfo {
  let septets = 0;
  let outside = false;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (GSM_BASIC.has(cp)) septets += 1;
    else if (GSM_EXTENDED.has(cp)) septets += 2;
    else outside = true;
  }

  // Named a whole grapheme at a time, so a family emoji reads as the one
  // character the sender typed and not as its parts and invisible joiners.
  const forcing: string[] = [];
  if (outside) {
    const seen = new Set<string>();
    for (const { segment } of graphemes.segment(text)) {
      if (seen.has(segment) || isGsm(segment)) continue;
      seen.add(segment);
      forcing.push(segment);
      if (forcing.length === 12) break;
    }
  }

  if (!outside) {
    const single = septets <= 160;
    const perSegment = single ? 160 : 153;
    const segments = septets === 0 ? 0 : single ? 1 : Math.ceil(septets / 153);
    return {
      encoding: "GSM-7",
      units: septets,
      segments,
      perSegment,
      remaining: Math.max(1, segments) * perSegment - septets,
      forcing,
    };
  }

  const units = text.length;
  const single = units <= 70;
  const perSegment = single ? 70 : 67;
  const segments = single ? 1 : Math.ceil(units / 67);
  return {
    encoding: "UCS-2",
    units,
    segments,
    perSegment,
    remaining: segments * perSegment - units,
    forcing,
  };
}

/* ------------------------------------------------------------------ */
/* limits                                                              */
/* ------------------------------------------------------------------ */

export interface LimitPreset {
  id: string;
  label: string;
  limit: number;
  /** What the limit counts. */
  unit: "characters" | "words";
}

export const LIMIT_PRESETS: LimitPreset[] = [
  { id: "title", label: "Meta title", limit: 60, unit: "characters" },
  { id: "description", label: "Meta description", limit: 155, unit: "characters" },
  { id: "post", label: "Short post", limit: 280, unit: "characters" },
];

export type LimitTone = "ok" | "warning" | "over";

export interface LimitStatus {
  count: number;
  limit: number;
  /** Negative once the limit is exceeded. */
  remaining: number;
  /** 0 to 100, clamped, for a meter. */
  percent: number;
  tone: LimitTone;
}

/** Warning from 90 percent of the limit, over once it is passed. */
export function limitStatus(count: number, limit: number): LimitStatus {
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
  if (safeLimit === 0) return { count, limit: 0, remaining: 0, percent: 0, tone: "ok" };
  const ratio = count / safeLimit;
  return {
    count,
    limit: safeLimit,
    remaining: safeLimit - count,
    percent: Math.max(0, Math.min(100, ratio * 100)),
    tone: ratio > 1 ? "over" : ratio >= 0.9 ? "warning" : "ok",
  };
}

/**
 * Splits text at a grapheme limit, so the panel can show which part runs past
 * it. Never cuts through an emoji or a combining sequence.
 */
export function splitAtLimit(text: string, limit: number): { within: string; overflow: string } {
  if (!(limit > 0)) return { within: text, overflow: "" };
  let seen = 0;
  for (const { segment, index } of graphemes.segment(text)) {
    if (seen === limit) return { within: text.slice(0, index), overflow: text.slice(index) };
    seen++;
    void segment;
  }
  return { within: text, overflow: "" };
}

/* ------------------------------------------------------------------ */
/* character classes                                                   */
/* ------------------------------------------------------------------ */

export interface ClassBreakdown {
  letters: number;
  uppercase: number;
  lowercase: number;
  digits: number;
  whitespace: number;
  punctuation: number;
  symbols: number;
  emoji: number;
  other: number;
}

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

/** Counts grapheme clusters by class; a cluster is classed by its first code point. */
export function classBreakdown(text: string): ClassBreakdown {
  const out: ClassBreakdown = {
    letters: 0,
    uppercase: 0,
    lowercase: 0,
    digits: 0,
    whitespace: 0,
    punctuation: 0,
    symbols: 0,
    emoji: 0,
    other: 0,
  };
  for (const { segment } of graphemes.segment(text)) {
    if (EMOJI.test(segment)) out.emoji++;
    else if (/^\s/u.test(segment)) out.whitespace++;
    else if (/^\p{L}/u.test(segment)) {
      out.letters++;
      if (/^\p{Lu}/u.test(segment)) out.uppercase++;
      else if (/^\p{Ll}/u.test(segment)) out.lowercase++;
    } else if (/^\p{N}/u.test(segment)) out.digits++;
    else if (/^\p{P}/u.test(segment)) out.punctuation++;
    else if (/^\p{S}/u.test(segment)) out.symbols++;
    else out.other++;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* word frequency                                                      */
/* ------------------------------------------------------------------ */

/** Common English function words, dropped from the keyword table on request. */
export const STOP_WORDS = new Set(
  (
    "a about above after again against all am an and any are as at be because been before being " +
    "below between both but by can could did do does doing down during each few for from further " +
    "had has have having he her here hers herself him himself his how i if in into is it its " +
    "itself just me more most my myself no nor not now of off on once only or other our ours " +
    "ourselves out over own s same she should so some such t than that the their theirs them " +
    "themselves then there these they this those through to too under until up very was we were " +
    "what when where which while who whom why will with would you your yours yourself yourselves"
  ).split(" "),
);

export interface WordCount {
  word: string;
  count: number;
  /** Share of all counted words, 0 to 100. */
  percent: number;
}

export interface FrequencyOptions {
  /** Drop STOP_WORDS. */
  excludeStopWords?: boolean;
  /** Rows to return. Default 25. */
  limit?: number;
  /** Ignore words shorter than this many characters. Default 1. */
  minLength?: number;
}

/**
 * Case-insensitive word counts, most frequent first, ties broken
 * alphabetically so the table does not reshuffle between keystrokes.
 */
export function wordFrequency(
  text: string,
  options: FrequencyOptions = {},
): { rows: WordCount[]; total: number; unique: number } {
  const limit = options.limit ?? 25;
  const minLength = options.minLength ?? 1;
  const counts = new Map<string, number>();
  let total = 0;
  for (const { segment, isWordLike } of wordSegmenter.segment(text)) {
    if (!isWordLike) continue;
    const word = segment.toLowerCase();
    if (word.length < minLength) continue;
    if (options.excludeStopWords && STOP_WORDS.has(word)) continue;
    if (/^[\d.,]+$/.test(word)) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
    total++;
  }
  const rows = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, limit)
    .map(([word, count]) => ({ word, count, percent: total === 0 ? 0 : (count / total) * 100 }));
  return { rows, total, unique: counts.size };
}

import { ToolError, type ToolLogic } from "../types";

export interface MorseOpts {
  separator: string; // "space" | "slash-words"
  dotChar: string; // "dot-dash" | "dit-dah-letters"
  wpm: number;
  [key: string]: unknown;
}

export type MorseResult = Record<string, string>;

/** International Morse code: letters, digits, and common punctuation. */
export const TEXT_TO_MORSE: Record<string, string> = {
  A: ".-",
  B: "-...",
  C: "-.-.",
  D: "-..",
  E: ".",
  F: "..-.",
  G: "--.",
  H: "....",
  I: "..",
  J: ".---",
  K: "-.-",
  L: ".-..",
  M: "--",
  N: "-.",
  O: "---",
  P: ".--.",
  Q: "--.-",
  R: ".-.",
  S: "...",
  T: "-",
  U: "..-",
  V: "...-",
  W: ".--",
  X: "-..-",
  Y: "-.--",
  Z: "--..",
  "0": "-----",
  "1": ".----",
  "2": "..---",
  "3": "...--",
  "4": "....-",
  "5": ".....",
  "6": "-....",
  "7": "--...",
  "8": "---..",
  "9": "----.",
  ".": ".-.-.-",
  ",": "--..--",
  "?": "..--..",
  "'": ".----.",
  "!": "-.-.--",
  "/": "-..-.",
  "(": "-.--.",
  ")": "-.--.-",
  "&": ".-...",
  ":": "---...",
  ";": "-.-.-.",
  "=": "-...-",
  "+": ".-.-.",
  "-": "-....-",
  _: "..--.-",
  '"': ".-..-.",
  $: "...-..-",
  "@": ".--.-.",
};

/** Prosigns: procedural signals sent as one run with no inter-letter gap. */
export const PROSIGNS: Record<string, string> = {
  "<AR>": ".-.-.", // end of message
  "<AS>": ".-...", // wait
  "<BT>": "-...-", // new paragraph / break
  "<KA>": "-.-.-", // starting signal
  "<KN>": "-.--.", // invite named station only
  "<SK>": "...-.-", // end of contact
  "<SOS>": "...---...",
};

const MORSE_TO_TEXT: Record<string, string> = Object.fromEntries(
  Object.entries(TEXT_TO_MORSE).map(([k, v]) => [v, k]),
);
const MORSE_TO_PROSIGN: Record<string, string> = Object.fromEntries(
  Object.entries(PROSIGNS).map(([k, v]) => [v, k]),
);

/** Stands in for a character or a symbol run that has no translation. */
export const UNKNOWN_MARK = "#";

export interface Translation {
  /** The translated text, with UNKNOWN_MARK wherever something could not be translated. */
  output: string;
  /** What could not be translated, distinct, in first-seen order. */
  unknown: string[];
}

export function isMorseInput(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return false;
  // Morse uses only dots, dashes, and whitespace/slashes as separators.
  return /^[.\-/\s]+$/.test(trimmed);
}

/**
 * Folds a character to the letter Morse can send: accents are dropped (an
 * accented e is sent as E, which is what operators do without the extended
 * alphabet) and typographic quotes and dashes become their plain forms.
 */
function fold(ch: string): string {
  const base = ch.normalize("NFD").replace(/\p{M}/gu, "");
  const code = base.codePointAt(0) ?? 0;
  if (code === 0x2018 || code === 0x2019) return "'";
  if (code === 0x201c || code === 0x201d) return '"';
  if (code === 0x2013 || code === 0x2014) return "-";
  return base.toUpperCase();
}

/**
 * Text to Morse. Never throws: a character with no code is skipped in the
 * output as UNKNOWN_MARK and listed in `unknown`, so one stray symbol does not
 * cost the visitor the rest of the message.
 */
export function encodeText(input: string, wordSep: "space" | "slash-words" = "space"): Translation {
  const unknown: string[] = [];
  const note = (ch: string) => {
    if (!unknown.includes(ch)) unknown.push(ch);
  };
  const words = input.trim().split(/\s+/).filter(Boolean);
  const encodedWords = words.map((word) => {
    // Prosigns like <AR> encode as one run of symbols with no letter gap.
    const parts: string[] = [];
    let i = 0;
    while (i < word.length) {
      const rest = word.slice(i).toUpperCase();
      const prosignMatch = Object.keys(PROSIGNS).find((p) => rest.startsWith(p));
      if (prosignMatch) {
        parts.push(PROSIGNS[prosignMatch]!);
        i += prosignMatch.length;
        continue;
      }
      const ch = String.fromCodePoint(word.codePointAt(i)!);
      const code = TEXT_TO_MORSE[fold(ch)];
      if (code === undefined) {
        note(ch);
        parts.push(UNKNOWN_MARK);
      } else {
        parts.push(code);
      }
      i += ch.length;
    }
    return parts.join(" ");
  });
  return { output: encodedWords.join(wordSep === "slash-words" ? " / " : "   "), unknown };
}

/**
 * Splits Morse into words. A word ends at a slash, at a line break, or at two
 * or more spaces; a line break counts because nobody splits a letter group
 * across lines, so reading it as a single space would glue two words together.
 */
function morseWords(input: string): string[] {
  return input
    .trim()
    .replace(/[/\r\n]+/g, "   ")
    .split(/\s{2,}/)
    .map((w) => w.trim())
    .filter(Boolean);
}

/**
 * Rewrites Morse with one space between letters and the chosen separator
 * between words, leaving every letter group exactly as typed.
 */
export function reformatMorse(input: string, wordSep: "space" | "slash-words"): string {
  return morseWords(input)
    .map((word) => word.split(/\s+/).join(" "))
    .join(wordSep === "slash-words" ? " / " : "   ");
}

/**
 * Morse to text. Word boundaries are a "/" or two or more spaces; a single
 * space separates letters. Never throws: a run that is not a real code
 * becomes UNKNOWN_MARK and is listed in `unknown`.
 */
export function decodeMorse(input: string): Translation {
  const unknown: string[] = [];
  const wordTexts = morseWords(input).map((word) =>
    word
      .split(/\s+/)
      .map((code) => {
        if (!code) return "";
        // A run that is both a prosign and a punctuation mark reads as the prosign.
        const ch = MORSE_TO_PROSIGN[code] ?? MORSE_TO_TEXT[code];
        if (ch === undefined) {
          if (!unknown.includes(code)) unknown.push(code);
          return UNKNOWN_MARK;
        }
        return ch;
      })
      .join(""),
  );
  return { output: wordTexts.join(" ").trim(), unknown };
}

/** "dit dah dit" spelling of a dot and dash string. */
export function spellOut(morse: string): string {
  return morse.replace(/-/g, "dah ").replace(/\./g, "dit ").replace(/\s+/g, " ").trim();
}

/** PARIS timing standard: one dit = 1200 / wpm milliseconds. */
function timingTable(wpm: number): string {
  const ditMs = Math.round(1200 / wpm);
  const dahMs = ditMs * 3;
  const symbolGapMs = ditMs;
  const letterGapMs = ditMs * 3;
  const wordGapMs = ditMs * 7;
  return [
    `${wpm} WPM (PARIS standard)`,
    `dit: ${ditMs} ms`,
    `dah: ${dahMs} ms`,
    `gap between symbols: ${symbolGapMs} ms`,
    `gap between letters: ${letterGapMs} ms`,
    `gap between words: ${wordGapMs} ms`,
  ].join("\n");
}

export function run(input: string, opts: MorseOpts): MorseResult {
  const raw = input ?? "";
  if (!raw.trim())
    throw new ToolError(
      "empty-input",
      "Enter text to encode or Morse code to decode.",
      'Type text like "SOS" or Morse like "... --- ..."',
    );

  const wordSep = opts.separator === "slash-words" ? "slash-words" : "space";
  const wpm = Number.isFinite(opts.wpm) && opts.wpm > 0 ? opts.wpm : 20;
  const useLetters = opts.dotChar === "dit-dah-letters";

  if (isMorseInput(raw)) {
    const { output, unknown } = decodeMorse(raw);
    if (output.replaceAll(UNKNOWN_MARK, "").trim() === "")
      throw new ToolError(
        "invalid-morse",
        `"${unknown[0]}" is not a valid Morse code sequence.`,
        "Use only dots (.) and dashes (-), with a single space between letters and a slash or two spaces between words.",
      );
    const result: MorseResult = { Output: output, Direction: "Morse to text" };
    if (unknown.length)
      result["Not translated"] =
        `${unknown.join("  ")} (shown as ${UNKNOWN_MARK}: not a valid Morse sequence)`;
    result.Timing = timingTable(wpm);
    return result;
  }

  const { output, unknown } = encodeText(raw, wordSep);
  if (output.replaceAll(UNKNOWN_MARK, "").trim() === "")
    throw new ToolError(
      "unsupported-character",
      `"${unknown[0]}" has no Morse code representation.`,
      "Use letters A-Z, digits 0-9, common punctuation, or a prosign like <AR>.",
    );
  const result: MorseResult = {
    Output: useLetters ? spellOut(output) : output,
    Direction: "Text to Morse",
  };
  if (unknown.length)
    result["Not translated"] = `${unknown.join(" ")} (shown as ${UNKNOWN_MARK}: no Morse code)`;
  result.Timing = timingTable(wpm);
  return result;
}

export default { run } satisfies ToolLogic<string, MorseResult, MorseOpts>;

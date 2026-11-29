/**
 * Morse as a signal: the on and off timeline of a message at a given speed,
 * a WAV rendering of that timeline, and the reverse, turning keyed presses
 * back into dots and dashes. Pure: the panel schedules Web Audio from the
 * timeline and hands the WAV bytes to the download helper.
 */

export interface Timing {
  /** Seconds one dit lasts at the character speed. */
  dit: number;
  /** Seconds between letters. */
  letterGap: number;
  /** Seconds between words. */
  wordGap: number;
}

/**
 * PARIS timing with optional Farnsworth spacing: characters are sent at
 * `wpm`, and when `effectiveWpm` is lower the gaps between letters and words
 * are stretched so the overall rate drops to it (the ARRL formula). Without
 * it the gaps are the standard 3 and 7 dits.
 */
export function timing(wpm: number, effectiveWpm?: number): Timing {
  const c = Number.isFinite(wpm) && wpm > 0 ? wpm : 20;
  const dit = 1.2 / c;
  const s = effectiveWpm && Number.isFinite(effectiveWpm) && effectiveWpm > 0 ? effectiveWpm : c;
  if (s >= c) return { dit, letterGap: 3 * dit, wordGap: 7 * dit };
  const delay = (60 * c - 37.2 * s) / (s * c);
  return { dit, letterGap: (3 * delay) / 19, wordGap: (7 * delay) / 19 };
}

export interface Tone {
  /** Seconds from the start of the message. */
  start: number;
  duration: number;
  /** Index into the Morse string of the dot or dash this tone plays. */
  index: number;
}

export interface Timeline {
  tones: Tone[];
  /** Seconds, including the final tone but no trailing gap. */
  duration: number;
}

/**
 * Lays a dot and dash string out in time. A single space is a letter gap; a
 * slash or a run of two or more spaces is a word gap; anything else (such as
 * the mark for an untranslatable character) is silent and takes no time.
 */
export function buildTimeline(morse: string, t: Timing): Timeline {
  const tones: Tone[] = [];
  let clock = 0;
  let spaces = 0;
  let slash = false;

  for (let i = 0; i < morse.length; i++) {
    const ch = morse[i]!;
    if (ch === "." || ch === "-") {
      if (tones.length > 0)
        clock += slash || spaces >= 2 ? t.wordGap : spaces === 1 ? t.letterGap : t.dit;
      const duration = ch === "." ? t.dit : 3 * t.dit;
      tones.push({ start: clock, duration, index: i });
      clock += duration;
      spaces = 0;
      slash = false;
    } else if (ch === "/") {
      slash = true;
    } else if (ch.charCodeAt(0) === 0x0a || ch.charCodeAt(0) === 0x0d) {
      // A line break ends the word, the same way the decoder reads it.
      slash = true;
    } else if (ch.charCodeAt(0) <= 0x20) {
      spaces++;
    }
  }
  return { tones, duration: clock };
}

export interface WavOptions {
  frequency?: number;
  sampleRate?: number;
  /** 0 to 1. */
  volume?: number;
}

/**
 * Renders a timeline as 16 bit mono PCM in a WAV container. Each tone gets a
 * 5 ms raised-cosine ramp at both ends, because a square-edged tone clicks.
 */
export function renderWav(timeline: Timeline, options: WavOptions = {}): Uint8Array {
  const sampleRate = options.sampleRate ?? 22050;
  const frequency = options.frequency ?? 600;
  const volume = Math.min(1, Math.max(0, options.volume ?? 0.6));
  const tail = 0.1;
  const samples = Math.ceil((timeline.duration + tail) * sampleRate);
  const pcm = new Int16Array(samples);
  const ramp = Math.floor(0.005 * sampleRate);

  for (const tone of timeline.tones) {
    const first = Math.round(tone.start * sampleRate);
    const count = Math.round(tone.duration * sampleRate);
    const edge = Math.min(ramp, Math.floor(count / 2));
    for (let n = 0; n < count && first + n < samples; n++) {
      let envelope = 1;
      if (n < edge) envelope = 0.5 - 0.5 * Math.cos((Math.PI * n) / edge);
      else if (n >= count - edge) envelope = 0.5 - 0.5 * Math.cos((Math.PI * (count - n)) / edge);
      const sample = Math.sin((2 * Math.PI * frequency * n) / sampleRate) * envelope * volume;
      pcm[first + n] = Math.round(sample * 32767);
    }
  }

  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) view.setInt16(44 + i * 2, pcm[i]!, true);
  return bytes;
}

/** One key press: when it went down and when it came up, in milliseconds. */
export interface Press {
  down: number;
  up: number;
}

/**
 * Turns keyed presses into a dot and dash string. A press shorter than two
 * dits is a dot, anything longer a dash; a silence of two dits or more ends
 * the letter and five or more ends the word.
 */
export function decodeTaps(presses: Press[], ditMs: number): string {
  const dit = ditMs > 0 ? ditMs : 60;
  let out = "";
  for (let i = 0; i < presses.length; i++) {
    const press = presses[i]!;
    if (i > 0) {
      const gap = press.down - presses[i - 1]!.up;
      if (gap >= 5 * dit) out += " / ";
      else if (gap >= 2 * dit) out += " ";
    }
    out += press.up - press.down < 2 * dit ? "." : "-";
  }
  return out;
}

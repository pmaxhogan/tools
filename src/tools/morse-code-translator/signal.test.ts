import { describe, expect, it } from "vitest";
import { decodeMorse, encodeText, reformatMorse, spellOut } from "./index";
import { buildTimeline, decodeTaps, renderWav, timing } from "./signal";

describe("timing", () => {
  it("uses PARIS timing at 20 WPM", () => {
    const t = timing(20);
    expect(t.dit).toBeCloseTo(0.06);
    expect(t.letterGap).toBeCloseTo(0.18);
    expect(t.wordGap).toBeCloseTo(0.42);
  });

  it("stretches only the gaps under Farnsworth spacing", () => {
    const t = timing(20, 10);
    expect(t.dit).toBeCloseTo(0.06);
    expect(t.letterGap).toBeGreaterThan(0.18);
    expect(t.wordGap / t.letterGap).toBeCloseTo(7 / 3);
    // PARIS is 31 dits of signal plus 4 letter gaps and 1 word gap: 6 seconds at 10 WPM.
    expect(31 * t.dit + 4 * t.letterGap + t.wordGap).toBeCloseTo(6);
  });

  it("ignores an effective speed at or above the character speed", () => {
    expect(timing(20, 25)).toEqual(timing(20));
    expect(timing(0).dit).toBeCloseTo(0.06);
  });
});

describe("buildTimeline", () => {
  const t = { dit: 1, letterGap: 3, wordGap: 7 };

  it("spaces symbols, letters and words", () => {
    const line = buildTimeline(".- .   -", t);
    expect(line.tones).toEqual([
      { start: 0, duration: 1, index: 0 },
      { start: 2, duration: 3, index: 1 },
      { start: 8, duration: 1, index: 3 },
      { start: 16, duration: 3, index: 7 },
    ]);
    expect(line.duration).toBe(19);
  });

  it("treats a slash as a word gap and skips unknown marks", () => {
    expect(buildTimeline(". / .", t).tones[1]!.start).toBe(8);
    expect(buildTimeline(".#.", t).tones[1]!.start).toBe(2);
    expect(buildTimeline("", t)).toEqual({ tones: [], duration: 0 });
  });

  it("makes PARIS plus its word gap 50 dits long", () => {
    const line = buildTimeline(encodeText("PARIS PARIS").output, t);
    const second = line.tones.find((tone) => tone.start >= 50);
    expect(second!.start).toBe(50);
  });
});

describe("renderWav", () => {
  it("writes a valid 16 bit mono header and the right length", () => {
    const line = buildTimeline("...", timing(20));
    const wav = renderWav(line, { sampleRate: 8000, frequency: 600 });
    const view = new DataView(wav.buffer);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe("WAVE");
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint16(34, true)).toBe(16);
    const samples = Math.ceil((line.duration + 0.1) * 8000);
    expect(wav.length).toBe(44 + samples * 2);
    expect(view.getUint32(40, true)).toBe(samples * 2);
  });

  it("is silent in the gaps and loud in the tones", () => {
    const line = buildTimeline(". .", { dit: 0.1, letterGap: 0.3, wordGap: 0.7 });
    const wav = renderWav(line, { sampleRate: 8000 });
    const view = new DataView(wav.buffer);
    const at = (seconds: number) => view.getInt16(44 + Math.round(seconds * 8000) * 2, true);
    let peak = 0;
    for (let s = 0.02; s < 0.08; s += 0.001) peak = Math.max(peak, Math.abs(at(s)));
    expect(peak).toBeGreaterThan(10000);
    expect(at(0.25)).toBe(0);
  });
});

describe("decodeTaps", () => {
  it("classifies presses and gaps by dit length", () => {
    const presses = [
      { down: 0, up: 60 },
      { down: 120, up: 180 },
      { down: 240, up: 300 },
      { down: 500, up: 700 },
      { down: 760, up: 940 },
      { down: 1400, up: 1460 },
    ];
    expect(decodeTaps(presses, 60)).toBe("... -- / .");
    expect(decodeMorse(decodeTaps(presses, 60)).output).toBe("SM E");
    expect(decodeTaps([], 60)).toBe("");
  });
});

describe("line breaks and separators", () => {
  const twoLines = [".... ..   - .... . .-. .", "-. --- .--"].join(String.fromCharCode(10));

  it("reads a line break as a word gap when decoding", () => {
    expect(decodeMorse(twoLines).output).toBe("HI THERE NOW");
    expect(decodeMorse(["...", "---"].join(String.fromCharCode(13, 10))).output).toBe("S O");
  });

  it("plays a line break as a word gap", () => {
    const t = { dit: 1, letterGap: 3, wordGap: 7 };
    expect(buildTimeline([".", "."].join(String.fromCharCode(10)), t).tones[1]!.start).toBe(8);
  });

  it("rewrites Morse with the chosen word separator", () => {
    expect(reformatMorse(".... .. / -", "space")).toBe(".... ..   -");
    expect(reformatMorse("....  ..   -", "slash-words")).toBe(".... / .. / -");
    expect(reformatMorse(twoLines, "slash-words")).toBe(".... .. / - .... . .-. . / -. --- .--");
    expect(reformatMorse("  ", "space")).toBe("");
  });
});

describe("lenient translation", () => {
  it("lists each unknown character once", () => {
    expect(encodeText("a~b~c").unknown).toEqual(["~"]);
    expect(decodeMorse("......... .").unknown).toEqual(["........."]);
  });

  it("spells symbols out", () => {
    expect(spellOut(".-")).toBe("dit dah");
  });
});

import { describe, expect, it } from "vitest";
import { run } from "./index";
import { ToolError } from "../types";

const defaultOpts = { separator: "space", dotChar: "dot-dash", wpm: 20 };

describe("morse-code-translator", () => {
  it("encodes text to Morse (happy path)", () => {
    const result = run("SOS", defaultOpts);
    expect(result.Direction).toBe("Text to Morse");
    expect(result.Output).toBe("... --- ...");
  });

  it("decodes Morse to text (happy path)", () => {
    const result = run("... --- ...", defaultOpts);
    expect(result.Direction).toBe("Morse to text");
    expect(result.Output).toBe("SOS");
  });

  it("round trips a multi-word phrase through slash word separators", () => {
    const encoded = run("HI THERE", { ...defaultOpts, separator: "slash-words" });
    expect(encoded.Output).toBe(".... .. / - .... . .-. .");
    const decoded = run(encoded.Output!, defaultOpts);
    expect(decoded.Output).toBe("HI THERE");
  });

  it("encodes and decodes a prosign", () => {
    const encoded = run("<AR>", defaultOpts);
    expect(encoded.Output).toBe(".-.-.");
    const decoded = run(".-.-.", defaultOpts);
    expect(decoded.Output).toBe("<AR>");
  });

  it("renders dit/dah letter style when requested", () => {
    const result = run("E", { ...defaultOpts, dotChar: "dit-dah-letters" });
    expect(result.Output).toBe("dit");
  });

  it("computes PARIS-standard timing for the given WPM", () => {
    const result = run("E", { ...defaultOpts, wpm: 20 });
    expect(result.Timing).toContain("20 WPM");
    expect(result.Timing).toContain("dit: 60 ms");
    expect(result.Timing).toContain("dah: 180 ms");
  });

  it("keeps translating past a character with no code and names it", () => {
    const result = run("A~B", defaultOpts);
    expect(result.Output).toBe(".- # -...");
    expect(result["Not translated"]).toContain("~");
  });

  it("sends an accented letter as its base letter", () => {
    const eAcute = String.fromCodePoint(0xe9);
    expect(run(`caf${eAcute}`, defaultOpts).Output).toBe("-.-. .- ..-. .");
    expect(run(`caf${eAcute}`, defaultOpts)["Not translated"]).toBeUndefined();
  });

  it("throws when nothing in the text can be encoded", () => {
    expect(() => run("~~", defaultOpts)).toThrow(ToolError);
  });

  it("marks one bad Morse run and still decodes the rest", () => {
    const result = run("... .-.-.-.-.-.- ...", defaultOpts);
    expect(result.Output).toBe("S#S");
    expect(result["Not translated"]).toContain(".-.-.-.-.-.-");
  });

  it("throws when no Morse run is valid", () => {
    expect(() => run(".-.-.-.-.-.-.-.-", defaultOpts)).toThrow(ToolError);
  });

  it("does not echo the input back as a row", () => {
    expect(Object.keys(run("SOS", defaultOpts))).toEqual(["Output", "Direction", "Timing"]);
  });

  it("throws ToolError on empty input", () => {
    expect(() => run("", defaultOpts)).toThrow(ToolError);
    expect(() => run("   ", defaultOpts)).toThrow(ToolError);
  });

  it("defaults WPM when opts omit a valid value", () => {
    const result = run("E", { ...defaultOpts, wpm: 0 });
    expect(result.Timing).toContain("20 WPM");
  });
});

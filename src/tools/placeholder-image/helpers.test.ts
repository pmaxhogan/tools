import { describe, expect, it } from "vitest";
import { ToolError } from "../types";
import {
  SIZE_PRESETS,
  apiQuery,
  autoFontSize,
  defaultLabel,
  fitFontSize,
  lockedHeight,
  lockedWidth,
  normalizeHex,
  run,
} from "./index";

const BASE = { width: 600, height: 400, background: "#e2e8f0", foreground: "#64748b", label: "" };

describe("placeholder-image helpers", () => {
  it("autoFontSize is a tenth of the short side, never under 12", () => {
    expect(autoFontSize(600, 400)).toBe(40);
    expect(autoFontSize(50, 2000)).toBe(12);
  });

  it("fitFontSize shrinks a long label to stay inside the width", () => {
    expect(fitFontSize(600, 400, "600x400")).toBe(40);
    const long = "A very long placeholder label that would overflow";
    const size = fitFontSize(300, 300, long);
    expect(size).toBeLessThan(autoFontSize(300, 300));
    expect(size * 0.6 * long.length).toBeLessThanOrEqual(300 * 0.9);
    expect(fitFontSize(10, 10, long)).toBe(6);
  });

  it("normalizeHex expands 3 digit colors and rejects junk", () => {
    expect(normalizeHex("#FFF")).toBe("#ffffff");
    expect(normalizeHex(" #A1b2C3 ")).toBe("#a1b2c3");
    expect(normalizeHex("red")).toBeNull();
    expect(normalizeHex("#12345")).toBeNull();
  });

  it("defaultLabel joins the dimensions", () => {
    expect(defaultLabel(10, 20)).toMatch(/^10.20$/);
  });

  it("aspect lock keeps the ratio and clamps to the size limits", () => {
    expect(lockedHeight(1200, 16 / 9)).toBe(675);
    expect(lockedWidth(675, 16 / 9)).toBe(1200);
    expect(lockedHeight(4000, 0.001)).toBe(4000);
    expect(lockedWidth(1, 0.001)).toBe(1);
  });

  it("every preset is within the size limits", () => {
    for (const preset of SIZE_PRESETS) {
      expect(preset.width).toBeGreaterThanOrEqual(1);
      expect(preset.width).toBeLessThanOrEqual(4000);
      expect(preset.height).toBeLessThanOrEqual(4000);
    }
  });

  it("apiQuery leaves defaults out and encodes the rest", () => {
    expect(apiQuery(BASE)).toBe("/api/placeholder-image");
    expect(apiQuery({ ...BASE, width: 800, background: "#000", label: "a b", fontSize: 30 })).toBe(
      "/api/placeholder-image?width=800&background=%23000&label=a+b&fontSize=30",
    );
  });

  it("run honors an explicit text size and keeps the automatic one at 0", () => {
    expect(run(undefined, { ...BASE, fontSize: 77 })["SVG markup"]).toContain('font-size="77"');
    expect(run(undefined, { ...BASE, fontSize: 0 })["SVG markup"]).toContain('font-size="40"');
    expect(run(undefined, BASE)["SVG markup"]).toContain('font-size="40"');
  });

  it("run rejects a text size out of range", () => {
    expect(() => run(undefined, { ...BASE, fontSize: 5000 })).toThrowError(ToolError);
    expect(() => run(undefined, { ...BASE, fontSize: -1 })).toThrowError(ToolError);
  });
});

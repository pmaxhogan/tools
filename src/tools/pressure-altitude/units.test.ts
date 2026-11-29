import { describe, expect, it } from "vitest";
import { convertExact, convertUnit, run } from "./index";

describe("convertUnit", () => {
  it("converts pressure between hPa, inHg and mmHg", () => {
    expect(convertUnit("pressure", 1013.25, "hPa", "inHg")).toBe(29.921);
    expect(convertUnit("pressure", 29.92, "inHg", "hPa")).toBe(1013.21);
    expect(convertUnit("pressure", 1013.25, "hPa", "mmHg")).toBe(760);
    expect(convertUnit("pressure", 760, "mmHg", "inHg")).toBe(29.921);
  });

  it("converts length and temperature", () => {
    expect(convertUnit("length", 5430, "ft", "m")).toBe(1655.06);
    expect(convertUnit("length", 1000, "m", "ft")).toBe(3280.84);
    expect(convertUnit("temperature", 95, "F", "C")).toBe(35);
    expect(convertUnit("temperature", 15, "C", "F")).toBe(59);
    expect(convertUnit("temperature", -40, "C", "F")).toBe(-40);
  });

  it("leaves the value alone for the same unit or a non-number", () => {
    expect(convertUnit("pressure", 1000, "hPa", "hPa")).toBe(1000);
    expect(Number.isNaN(convertUnit("length", Number.NaN, "m", "ft"))).toBe(true);
  });

  it("keeps the physical answer the same across a unit switch", () => {
    const inHg = run("", {
      mode: "forward",
      pressureUnit: "inHg",
      altitudeUnit: "ft",
      temperatureUnit: "F",
      stationPressure: 24.9,
      elevation: 5430,
      temperature: 95,
    });
    const metric = run("", {
      mode: "forward",
      pressureUnit: "hPa",
      altitudeUnit: "m",
      temperatureUnit: "C",
      stationPressure: convertUnit("pressure", 24.9, "inHg", "hPa"),
      elevation: convertUnit("length", 5430, "ft", "m"),
      temperature: convertUnit("temperature", 95, "F", "C"),
    });
    const feet = (text: string): number =>
      Number(/\(([\d,.-]+) ft\)/.exec(text)![1].replace(/,/g, ""));
    expect(
      Math.abs(feet(inHg["Density altitude"]) - feet(metric["Density altitude"])),
    ).toBeLessThan(5);
    expect(
      Math.abs(feet(inHg["Pressure altitude"]) - feet(metric["Pressure altitude"])),
    ).toBeLessThan(5);
  });
});

describe("round 2 fixes", () => {
  it("round trips through a canonical value with no drift", () => {
    // The canonical value is never rounded, so each display comes from it and
    // returning to hPa shows the number first typed.
    const hpa = 850;
    expect(convertUnit("pressure", hpa, "hPa", "inHg")).toBe(25.1);
    expect(convertUnit("pressure", hpa, "hPa", "mmHg")).toBe(637.6);
    expect(convertUnit("pressure", hpa, "hPa", "hPa")).toBe(850);
    expect(
      convertExact("pressure", convertExact("pressure", 850, "hPa", "inHg"), "inHg", "hPa"),
    ).toBeCloseTo(850, 9);
  });

  it("rejects implausible station pressures with a clear message", () => {
    expect(() => run("", { stationPressure: 1e9 })).toThrow(/outside what this calculator covers/);
    expect(() => run("", { stationPressure: 10 })).toThrow(/outside what this calculator covers/);
    expect(() => run("", { stationPressure: 1013.25, pressureUnit: "mmHg" })).toThrow(/outside/);
    expect(run("", { stationPressure: 1084 })["Pressure altitude"]).toMatch(/-/);
    expect(
      run("", { stationPressure: 29.92, pressureUnit: "inHg" })["Pressure altitude"],
    ).toBeTruthy();
    expect(run("", { stationPressure: 60 })["Pressure altitude"]).toBeTruthy();
  });
});

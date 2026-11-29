import { describe, expect, it } from "vitest";
import { convertUnit, run } from "./index";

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

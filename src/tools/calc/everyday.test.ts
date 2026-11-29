import { describe, expect, it } from "vitest";
import { normalizeEveryday, run } from "./index";

describe("calc everyday phrasing", () => {
  it("reads mph and kph", () => {
    expect(run("10 mph to km/h", {}).Result).toBe("16.0934 km / h");
    expect(run("100 kph to mph", { precision: 4 }).Value).toBe("62.14");
  });

  it("reads percent of", () => {
    expect(run("20% of 150", {}).Result).toBe("30");
    expect(run("7.5 % of 200", {}).Result).toBe("15");
  });

  it("drops thousands separators", () => {
    expect(run("1,000 * 2", {}).Result).toBe("2000");
    expect(run("1,234,567.5 + 0.5", {}).Result).toBe("1.23457e+6");
  });

  it("leaves function argument commas alone", () => {
    expect(normalizeEveryday("max(1,000)")).toBe("max(1,000)");
    expect(run("max(1,200)", {}).Result).toBe("200");
  });

  it("adds feet and inches instead of multiplying them", () => {
    expect(run("5 feet 10 inches to cm", {}).Result).toBe("177.8 cm");
    expect(run("5 ft 10 in to cm", {}).Result).toBe("177.8 cm");
    expect(run("5' 10\" to cm", {}).Result).toBe("177.8 cm");
  });

  it("adds pounds and ounces", () => {
    expect(run("2 lb 8 oz to oz", {}).Result).toBe("40 oz");
  });

  it("does not touch ordinary unit math", () => {
    expect(normalizeEveryday("3 ft + 4 in to cm")).toBe("3 ft + 4 in to cm");
    expect(run("3 ft + 4 in to cm", {}).Result).toBe("101.6 cm");
  });
});

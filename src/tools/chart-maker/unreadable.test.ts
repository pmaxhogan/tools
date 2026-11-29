import { describe, expect, it } from "vitest";
import { describeUnreadable, parseChartData, unreadableCells } from "./index";

describe("chart-maker unreadable cells", () => {
  it("counts text cells in number columns", () => {
    const text = ["a,b", "x,notnum", "y,3", "z,5"].join("\n");
    expect(unreadableCells(text)).toEqual([{ column: "b", count: 1 }]);
    expect(describeUnreadable(unreadableCells(text))).toBe(
      "1 value in b is not a number and was left out of the chart.",
    );
    expect(parseChartData(text).series[0].values).toEqual([null, 3, 5]);
  });

  it("does not count blanks or readable formats", () => {
    const text = ["m,a,b", "Jan,1,", "Feb,$2,45%", "Mar,3,4"].join("\n");
    expect(unreadableCells(text)).toEqual([]);
    expect(describeUnreadable([])).toBeNull();
  });

  it("uses the plural across columns", () => {
    const text = ["m,a,b", "Jan,q,r", "Feb,2,s", "Mar,3,4"].join("\n");
    expect(describeUnreadable(unreadableCells(text))).toBe(
      "1 value in a, 2 values in b are not a number and were left out of the chart.",
    );
  });

  it("returns nothing for input that does not parse", () => {
    expect(unreadableCells("")).toEqual([]);
  });
});

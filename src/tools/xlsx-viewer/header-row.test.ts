import { describe, expect, it } from "vitest";
import { headerRowIndex, type MergeRange } from "./index";

const merge = (ref: string, startRow: number, startCol: number, endCol: number): MergeRange => ({
  ref,
  startRow,
  startCol,
  endRow: startRow,
  endCol,
});

describe("headerRowIndex", () => {
  const rows = [
    ["Quarterly orders", "", "", ""],
    ["Customer", "Shipped", "Units", "Total"],
    ["Harbor", "2026-01-02", "4", "80"],
  ];

  it("skips a title merged across the first row", () => {
    expect(headerRowIndex(rows, [merge("A1:D1", 0, 0, 3)])).toBe(1);
  });

  it("keeps row 0 without a merge", () => {
    expect(headerRowIndex(rows, [])).toBe(0);
    expect(headerRowIndex(rows.slice(1), [])).toBe(0);
  });

  it("keeps a first row that has real cells beside a merge", () => {
    const mixed = [["Region", "", "Units", "Total"], ...rows.slice(2)];
    expect(headerRowIndex(mixed, [merge("A1:B1", 0, 0, 1)])).toBe(0);
  });

  it("never runs off the end of a short sheet", () => {
    expect(headerRowIndex([["Title", ""]], [merge("A1:B1", 0, 0, 1)])).toBe(0);
    expect(headerRowIndex([], [])).toBe(0);
  });
});

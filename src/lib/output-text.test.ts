import { describe, expect, it } from "vitest";
import {
  clampForDisplay,
  looksAligned,
  downloadFilename,
  downloadKindFor,
  formatLineCount,
  textStats,
} from "./output-text";

describe("textStats", () => {
  it("reports zero for an empty string", () => {
    expect(textStats("")).toEqual({ lines: 0, bytes: 0 });
  });

  it("counts lines without counting a trailing line break as another line", () => {
    expect(textStats("one").lines).toBe(1);
    expect(textStats("one\ntwo").lines).toBe(2);
    expect(textStats("one\ntwo\n").lines).toBe(2);
    expect(textStats("\n\n").lines).toBe(2);
  });

  it("counts UTF-8 bytes, including multi byte characters and surrogate pairs", () => {
    // Built from code points so this file stays ASCII: e acute (2 bytes), the
    // euro sign (3 bytes), and an emoji outside the BMP (4 bytes).
    const samples = [
      "abc",
      `caf${String.fromCodePoint(0xe9)}`,
      `${String.fromCodePoint(0x20ac)}5`,
      `${String.fromCodePoint(0x1f600)} ok`,
      "a\nb\n",
    ];
    for (const sample of samples) {
      expect(textStats(sample).bytes).toBe(new TextEncoder().encode(sample).length);
    }
  });
});

describe("formatLineCount", () => {
  it("pluralizes and groups thousands", () => {
    expect(formatLineCount(1)).toBe("1 line");
    expect(formatLineCount(0)).toBe("0 lines");
    expect(formatLineCount(12345)).toBe("12,345 lines");
  });
});

describe("clampForDisplay", () => {
  it("returns short text untouched", () => {
    expect(clampForDisplay("a\nb\nc", 10, 100)).toEqual({
      text: "a\nb\nc",
      truncated: false,
      shownLines: 3,
    });
  });

  it("cuts at the line cap on a whole line", () => {
    expect(clampForDisplay("a\nb\nc\nd", 2, 100)).toEqual({
      text: "a\nb",
      truncated: true,
      shownLines: 2,
    });
  });

  it("does not truncate text of exactly the line cap, with or without a trailing break", () => {
    expect(clampForDisplay("a\nb", 2, 100).truncated).toBe(false);
    expect(clampForDisplay("a\nb\n", 2, 100).truncated).toBe(false);
  });

  it("cuts at the last whole line under the character cap", () => {
    const result = clampForDisplay("aaaa\nbbbb\ncccc", 100, 12);
    expect(result).toEqual({ text: "aaaa\nbbbb", truncated: true, shownLines: 2 });
  });

  it("cuts one enormous line at the character cap", () => {
    const result = clampForDisplay("x".repeat(50), 100, 20);
    expect(result.truncated).toBe(true);
    expect(result.text).toHaveLength(20);
    expect(result.shownLines).toBe(1);
  });
});

describe("downloadKindFor", () => {
  it("trusts a declared type other than plain text", () => {
    expect(downloadKindFor("text/csv", "{}").extension).toBe("csv");
    expect(downloadKindFor("application/json", "not json").extension).toBe("json");
    expect(downloadKindFor("image/svg+xml", "").extension).toBe("svg");
  });

  it("sniffs JSON, SVG and HTML out of plain text", () => {
    expect(downloadKindFor("text/plain", '  {"a": 1}').extension).toBe("json");
    expect(downloadKindFor("text/plain", "[1, 2]").extension).toBe("json");
    expect(downloadKindFor(undefined, '<svg xmlns="x"></svg>').extension).toBe("svg");
    expect(downloadKindFor(undefined, "<!DOCTYPE html><html></html>").extension).toBe("html");
  });

  it("falls back to .txt, including for text that only looks like JSON", () => {
    expect(downloadKindFor("text/plain", "SELECT 1;").extension).toBe("txt");
    expect(downloadKindFor("text/plain", "{ not json").extension).toBe("txt");
    expect(downloadKindFor("something/else", "hello").extension).toBe("txt");
  });
});

describe("downloadFilename", () => {
  const json = { extension: "json", mime: "application/json" };

  it("builds the name from the tool slug", () => {
    expect(downloadFilename(json, { slug: "url-parser" })).toBe("url-parser-output.json");
    expect(downloadFilename(json)).toBe("output.json");
  });

  it("uses an explicit filename, adding the extension only when it is missing", () => {
    expect(downloadFilename(json, { filename: "report", slug: "x" })).toBe("report.json");
    expect(downloadFilename(json, { filename: "report.csv", slug: "x" })).toBe("report.csv");
  });
});

describe("looksAligned", () => {
  const NL = String.fromCharCode(10);

  it("recognizes a table drawn with spaces", () => {
    const table = ["From:        Alice", "To:          Bob", "Date:        Tue, 5 Aug 2025"];
    expect(looksAligned(table.join(NL))).toBe(true);
  });

  it("recognizes block drawing characters", () => {
    const row = String.fromCodePoint(0x2588).repeat(8);
    expect(looksAligned([row, row, row].join(NL))).toBe(true);
  });

  it("leaves prose, short text and indented code alone", () => {
    expect(looksAligned("one line")).toBe(false);
    expect(looksAligned(["A sentence.", "Another one.", "And a third."].join(NL))).toBe(false);
    expect(looksAligned(["{", '  "a": 1,', '  "b": {', '    "c": 2', "  }", "}"].join(NL))).toBe(
      false,
    );
  });
});

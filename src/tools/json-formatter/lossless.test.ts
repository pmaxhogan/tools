import { describe, expect, it } from "vitest";
import { formatLossless, parseDocument, readLossless, run, validateJson } from "./index";
import { findJsonError } from "./locate";
import {
  describeFidelity,
  emitLossless,
  inspectLossless,
  isLossyNumber,
  parseLossless,
} from "./lossless";

const BOM = String.fromCharCode(0xfeff);

/**
 * Regression suite for live QA: Format and Minify used to go through
 * JSON.parse, which rounded big integers, turned 1e400 into null, rewrote 1.0
 * as 1, hoisted number-like keys and dropped duplicate keys.
 */
describe("json-formatter: lossless format and minify", () => {
  const NUMBERS =
    '{"big":12345678901234567890,"huge":1e400,"f":1.0,"dec":0.1000,"e":1E5,"neg0":-0}';

  it("keeps every number lexeme exactly as written", () => {
    expect(run(NUMBERS, { mode: "minify" })).toBe(NUMBERS);
    expect(run(NUMBERS, { mode: "format", indent: "2" })).toBe(
      [
        "{",
        '  "big": 12345678901234567890,',
        '  "huge": 1e400,',
        '  "f": 1.0,',
        '  "dec": 0.1000,',
        '  "e": 1E5,',
        '  "neg0": -0',
        "}",
      ].join("\n"),
    );
  });

  it("keeps key order and duplicate keys", () => {
    const source = '{"dup":1,"dup":2,"b":1,"10":1,"2":2}';
    expect(run(source, { mode: "minify" })).toBe(source);
    expect(run(` ${source.replace(/,/g, " ,\n")} `, { mode: "minify" })).toBe(source);
    expect(run(source, { mode: "format", indent: "tab" })).toBe(
      '{\n\t"dup": 1,\n\t"dup": 2,\n\t"b": 1,\n\t"10": 1,\n\t"2": 2\n}',
    );
  });

  it("keeps string escapes byte for byte", () => {
    const source = '{"a\\u00e9":"x\\/y\\u0041 \\"q\\" \\\\"}';
    expect(run(source, { mode: "minify" })).toBe(source);
    expect(run(source, { mode: "format", indent: "2" })).toBe(
      '{\n  "a\\u00e9": "x\\/y\\u0041 \\"q\\" \\\\"\n}',
    );
  });

  it("lays out exactly like JSON.stringify for ordinary documents", () => {
    const value = {
      a: [1, 2, { b: null, c: [], d: {} }],
      "e f": "g, h: [i] {j}",
      k: [[], [[]], {}],
      l: true,
    };
    const messy = JSON.stringify(value, null, 7).replace(/\n/g, "\r\n\t ");
    for (const indent of ["2", "4", "tab"]) {
      const expected = JSON.stringify(value, null, indent === "tab" ? "\t" : Number(indent));
      expect(run(messy, { mode: "format", indent })).toBe(expected);
    }
    expect(run(messy, { mode: "minify" })).toBe(JSON.stringify(value));
    for (const scalar of ['"s"', "42", "null", "true", "[]", "{}"]) {
      expect(run(` ${scalar}\n`, { mode: "format", indent: "2" })).toBe(scalar);
    }
  });

  it("sorts keys without touching values, keeping duplicates adjacent in source order", () => {
    const source = '{"b":1.0,"a":{"z":12345678901234567890,"y":2},"b":2.50,"10":0,"2":0}';
    expect(run(source, { mode: "minify", sortKeys: true })).toBe(
      '{"10":0,"2":0,"a":{"y":2,"z":12345678901234567890},"b":1.0,"b":2.50}',
    );
  });

  it("sorts by the decoded key, not its escaped spelling", () => {
    expect(run('{"\\u0062":1,"a":2}', { mode: "minify", sortKeys: true })).toBe(
      '{"a":2,"\\u0062":1}',
    );
  });

  it("still reports a located error for invalid input", () => {
    expect(() => run('{"a":1,}', { mode: "format", indent: "2" })).toThrowError(
      /Trailing comma before the closing } at position 6 \(line 1, column 7\)/,
    );
    expect(() => run('{"a":1}', { mode: "format", indent: "8" })).toThrowError(/Unknown indent/);
  });
});

describe("json-formatter: deep nesting", () => {
  const deep = (levels: number) => "[".repeat(levels) + "]".repeat(levels);

  it("minifies 5,000 and 200,000 levels without overflowing the stack", () => {
    expect(run(deep(5000), { mode: "minify" })).toBe(deep(5000));
    expect(run(` ${deep(200_000)} `, { mode: "minify" })).toBe(deep(200_000));
  });

  it("formats 5,000 levels", () => {
    const out = run(deep(5000), { mode: "format", indent: "tab" }) as string;
    expect(out.startsWith("[\n\t[\n\t\t[")).toBe(true);
    expect(out.replace(/\s+/g, "")).toBe(deep(5000));
  });

  it("validates and inspects deep documents without recursion", () => {
    expect(findJsonError(deep(200_000))).toBeNull();
    const parsed = parseDocument(deep(200_000));
    expect(parsed.ok).toBe(true);
    expect(validateJson(deep(5000)).Valid).toBe("yes");
    expect(inspectLossless(parseLossless(deep(200_000))).lossyNumbers).toBe(0);
  });
});

describe("json-formatter: byte order mark", () => {
  it("is read past rather than rejected", () => {
    expect(findJsonError(`${BOM}{"a":1}`)).toBeNull();
    expect(parseDocument(`${BOM}{"a":1}`)).toEqual({ ok: true, value: { a: 1 }, hasValue: true });
    expect(run(`${BOM}{"a":1}`, { mode: "minify" })).toBe('{"a":1}');
    expect(validateJson(`${BOM}[1]`).Valid).toBe("yes");
  });

  it("still counts in error offsets, so the selection lands on the right character", () => {
    const source = `${BOM}{"a":1,}`;
    const error = findJsonError(source)!;
    expect(error.kind).toBe("trailing-comma");
    expect(source[error.offset]).toBe(",");
  });
});

describe("json-formatter: fidelity report", () => {
  it("knows which numbers a double cannot hold", () => {
    for (const lossy of ["12345678901234567890", "1e400", "-1E999", "0.12345678901234567890123"]) {
      expect(isLossyNumber(lossy), lossy).toBe(true);
    }
    const exact = [
      "0",
      "-0",
      "1.0",
      "0.1000",
      "1E5",
      "9007199254740992",
      "0.30000000000000004",
      "123456789012345000000",
      "1.5e-7",
    ];
    for (const fine of exact) expect(isLossyNumber(fine), fine).toBe(false);
  });

  it("counts lossy numbers, duplicate keys and hoisted keys", () => {
    const doc = parseLossless(
      '{"id":12345678901234567890,"o":{"dup":1,"dup":2,"\\u0064up":3},"k":{"b":1,"10":1,"2":2},"ok":{"1":1,"2":2,"z":3},"s":"12345678901234567890"}',
    );
    const report = inspectLossless(doc);
    expect(report).toEqual({
      lossyNumbers: 1,
      lossyExamples: ["12345678901234567890"],
      duplicateKeys: 2,
      duplicateExamples: ['"dup"'],
      reorderedObjects: 1,
    });
    const notes = describeFidelity(report);
    expect(notes).toHaveLength(3);
    expect(notes[0]).toContain("12345678901234567890");
    expect(notes[1]).toContain('"dup"');
    expect(describeFidelity(inspectLossless(parseLossless('{"a":[1,2.5,"x"]}')))).toEqual([]);
  });

  it("flags duplicates and lossy numbers in validate mode", () => {
    const out = validateJson('{"dup":1,"dup":2,"n":12345678901234567890}');
    expect(out.Valid).toBe("yes");
    expect(out["Top-level keys"]).toBe("3");
    expect(out["Duplicate keys"]).toBe("1");
    expect(out["Numbers beyond double precision"]).toBe("1");
    expect(out.Warnings).toContain("duplicate key");
    expect(validateJson('{"a":1}').Warnings).toBeUndefined();
  });

  it("readLossless and formatLossless serve the panel", () => {
    const doc = readLossless('{"b":1e400,"a":[]}');
    expect(doc.lossyNumbers).toBe(1);
    expect(formatLossless(doc.tree, { style: "format", indent: "4", sortKeys: true })).toBe(
      '{\n    "a": [],\n    "b": 1e400\n}',
    );
    expect(emitLossless(doc.tree, { style: "minify" })).toBe('{"b":1e400,"a":[]}');
  });
});

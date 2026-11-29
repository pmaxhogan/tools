import { describe, expect, it } from "vitest";
import { run } from "./index";
import { emitLossless, inspectLossless } from "./lossless";
import { repairJson, toJsonNumeral } from "./repair";

/**
 * Regression suite for live QA round 2: Repair used to go through parsed
 * values, so it rounded big integers, turned 1e400 into null, rewrote 1.0 as
 * 1, hoisted number-like keys and dropped duplicate keys, while listing only
 * the syntax fixes it made.
 */
describe("json-formatter: lossless repair", () => {
  const QA_INPUT = `{big:12345678901234567890, 'f':1.0, 'h':1e400, "dup":1, "dup":2, "10":1, "2":2,}`;

  it("repairs the QA input without touching numbers, key order or duplicates", () => {
    expect(run(QA_INPUT, { mode: "repair", indent: "2" })).toBe(
      [
        "{",
        '  "big": 12345678901234567890,',
        '  "f": 1.0,',
        '  "h": 1e400,',
        '  "dup": 1,',
        '  "dup": 2,',
        '  "10": 1,',
        '  "2": 2',
        "}",
      ].join("\n"),
    );
    const result = repairJson(QA_INPUT);
    expect(result.changes.map((c) => [c.id, c.count])).toEqual([
      ["unquoted-key", 1],
      ["single-quote", 2],
      ["trailing-comma", 1],
    ]);
    expect(emitLossless(result.tree, { style: "minify" })).toBe(
      '{"big":12345678901234567890,"f":1.0,"h":1e400,"dup":1,"dup":2,"10":1,"2":2}',
    );
    // The parsed value is what the tree view shows; the report says how it differs.
    const report = inspectLossless(result.tree);
    expect(report.lossyNumbers).toBe(2);
    expect(report.duplicateKeys).toBe(1);
    expect(report.reorderedObjects).toBe(1);
  });

  it("keeps valid strings byte for byte and re-encodes only repaired ones", () => {
    const result = repairJson(`{"a\\u00e9": "x\\/y", 'b': 'it\\'s', c: "tab\there"}`);
    expect(emitLossless(result.tree, { style: "minify" })).toBe(
      '{"a\\u00e9":"x\\/y","b":"it\'s","c":"tab\\there"}',
    );
  });

  it("sorts keys in repair mode when asked, keeping duplicates adjacent", () => {
    expect(run(`{b:1.0, a:2, b:3}`, { mode: "repair", indent: "2", sortKeys: true })).toBe(
      '{\n  "a": 2,\n  "b": 1.0,\n  "b": 3\n}',
    );
  });

  it("rewrites non-JSON numbers textually, so no digit is lost", () => {
    expect(toJsonNumeral("+1")).toBe("1");
    expect(toJsonNumeral(".5")).toBe("0.5");
    expect(toJsonNumeral("5.")).toBe("5");
    expect(toJsonNumeral("007")).toBe("7");
    expect(toJsonNumeral("1_000")).toBe("1000");
    expect(toJsonNumeral("-.5e3")).toBe("-0.5e3");
    expect(toJsonNumeral("0x1F")).toBe("31");
    expect(toJsonNumeral("-0x1F")).toBe("-31");
    expect(toJsonNumeral("0xFFFFFFFFFFFFFFFFFF")).toBe("4722366482869645213695");
    expect(toJsonNumeral("+12345678901234567890.10")).toBe("12345678901234567890.10");
    expect(toJsonNumeral("abc")).toBeNull();
    expect(toJsonNumeral(".")).toBeNull();
    expect(
      emitLossless(repairJson("[+12345678901234567890, 0x1F, .5]").tree, { style: "minify" }),
    ).toBe("[12345678901234567890,31,0.5]");
  });

  it("does not treat Object.prototype names as literals", () => {
    expect(repairJson("{a: constructor, b: toString}").value).toEqual({
      a: "constructor",
      b: "toString",
    });
  });

  it("wraps several documents and keeps their text", () => {
    expect(
      emitLossless(repairJson('{"id":12345678901234567890}\n{"id":1.0}').tree, { style: "minify" }),
    ).toBe('[{"id":12345678901234567890},{"id":1.0}]');
  });
});

import { describe, expect, it } from "vitest";
import { ToolError } from "../types";
import {
  describeSyntaxError,
  escapeJsonString,
  formatValue,
  parseDocument,
  run,
  unescapeJsonString,
} from "./index";
import { excerptAt, findJsonError, lineColumnAt } from "./locate";
import { repairJson } from "./repair";
import { layoutRows, tokenizeLine } from "./tokenize";
import {
  ancestorIds,
  buildRows,
  collectExpandable,
  jsonStats,
  searchTree,
  sortKeysDeep,
  toJsonPath,
  toPointer,
  typeOfJson,
} from "./tree";

/* ------------------------------------------------------------------ *
 * locate
 * ------------------------------------------------------------------ */

describe("json-formatter: findJsonError", () => {
  const VALID = [
    "{}",
    "[]",
    '"x"',
    "0",
    "-0.5e+10",
    "true",
    " null ",
    '{"a":[1,2,{"b":null}],"c":"d\\n\\u00e9\\"" }',
    "[[[[[]]]]]",
  ];
  it.each(VALID)("accepts valid JSON: %s", (source) => {
    expect(findJsonError(source)).toBeNull();
    expect(() => JSON.parse(source)).not.toThrow();
  });

  it("agrees with JSON.parse on a spread of malformed inputs", () => {
    const bad = [
      "",
      "{",
      "[1,]",
      '{"a":1,}',
      "{'a':1}",
      "{a:1}",
      '{"a" 1}',
      '{"a":1 "b":2}',
      "[1 2]",
      "01",
      "1.",
      ".5",
      "+1",
      "0x10",
      "1e",
      "-",
      '"abc',
      '"a\\qb"',
      '"a\\u12"',
      '"a\nb"',
      '"a\tb"',
      "True",
      "NaN",
      "undefined",
      "[1,,2]",
      "{} {}",
      "[1}",
      '{"a":}',
      "// c\n{}",
      "nul",
      "truex",
      "\u201ca\u201d",
      "[,1]",
      '{,"a":1}',
      '["a":1]',
      "\ufeff{}",
    ];
    for (const source of bad) {
      expect(() => JSON.parse(source), source).toThrow();
      expect(findJsonError(source), source).not.toBeNull();
    }
  });

  it("points a trailing comma at the comma itself", () => {
    const source = '{\n  "a": 1,\n  "b": 2,\n}';
    const error = findJsonError(source)!;
    expect(error.kind).toBe("trailing-comma");
    expect(error.line).toBe(3);
    expect(error.column).toBe(9);
    expect(source[error.offset]).toBe(",");
    expect(error.lineText).toBe('  "b": 2,');
    expect(error.caret).toBe(8);
    expect(error.repairable).toBe(true);
  });

  it("reports a trailing comma in an array", () => {
    const error = findJsonError("[1, 2, ]")!;
    expect(error.kind).toBe("trailing-comma");
    expect(error.offset).toBe(5);
    expect(error.reason).toMatch(/closing \]/);
  });

  it("reports a missing comma at the token that should have followed one", () => {
    const source = '{\n  "a": 1\n  "b": 2\n}';
    const error = findJsonError(source)!;
    expect(error.kind).toBe("missing-comma");
    expect(error.line).toBe(3);
    expect(error.column).toBe(3);
  });

  it("names single quotes, unquoted keys, comments and foreign literals", () => {
    expect(findJsonError("{'a': 1}")!.kind).toBe("single-quote");
    const key = findJsonError("{name: 1}")!;
    expect(key.kind).toBe("unquoted-key");
    expect(key.reason).toContain("name");
    expect(key.hint).toContain('"name"');
    expect(findJsonError('{"a": 1} // done')!.kind).toBe("comment");
    expect(findJsonError("/* x */ {}")!.kind).toBe("comment");
    const literal = findJsonError('{"ok": True}')!;
    expect(literal.kind).toBe("foreign-literal");
    expect(literal.hint).toContain("true");
    expect(findJsonError("[\u201cx\u201d]")!.kind).toBe("smart-quote");
  });

  it("says which bracket was never closed", () => {
    const error = findJsonError('{\n  "list": [1, 2');
    expect(error!.kind).toBe("unclosed");
    expect(error!.reason).toMatch(/\[ opened at line 2, column 11/);
    expect(error!.offset).toBe(17);
  });

  it("reports a mismatched closer", () => {
    const error = findJsonError("[1, 2}")!;
    expect(error.kind).toBe("mismatched-close");
    expect(error.offset).toBe(5);
  });

  it("explains number problems", () => {
    expect(findJsonError("[01]")!.reason).toMatch(/leading zeros/);
    expect(findJsonError("[0x1F]")!.reason).toMatch(/Hexadecimal/);
    expect(findJsonError("[.5]")!.reason).toMatch(/start with a dot/);
    expect(findJsonError("[+5]")!.reason).toMatch(/plus sign/);
    expect(findJsonError("[1.]")!.reason).toMatch(/decimal point/);
    expect(findJsonError("[-]")!.reason).toMatch(/minus sign/);
    expect(findJsonError("[1_000]")!.kind).toBe("bad-number");
  });

  it("explains string problems", () => {
    expect(findJsonError('"abc')!.kind).toBe("unterminated-string");
    expect(findJsonError('"a\\x41"')!.kind).toBe("bad-escape");
    expect(findJsonError('"line\nbreak"')!.reason).toMatch(/Line break inside a string/);
    expect(findJsonError('"a\tb"')!.reason).toMatch(/tab/);
  });

  it("flags several documents in a row", () => {
    const error = findJsonError('{"a":1}\n{"a":2}')!;
    expect(error.kind).toBe("extra-content");
    expect(error.line).toBe(2);
    expect(error.hint).toMatch(/JSON Lines/);
  });

  it("flags empty input", () => {
    expect(findJsonError("   ")!.kind).toBe("empty");
  });

  it("windows the excerpt of a very long line around the error", () => {
    const source = "[" + "1,".repeat(500) + "x" + ",1".repeat(500) + "]";
    const error = findJsonError(source)!;
    expect(error.line).toBe(1);
    expect(error.column).toBe(1002);
    expect(error.lineText.length).toBeLessThanOrEqual(126);
    expect(error.lineText.startsWith("...")).toBe(true);
    expect(error.lineText[error.caret]).toBe("x");
  });
});

describe("json-formatter: lineColumnAt and excerptAt", () => {
  it("counts lines and columns from one", () => {
    expect(lineColumnAt("ab\ncd", 0)).toMatchObject({ line: 1, column: 1 });
    expect(lineColumnAt("ab\ncd", 4)).toMatchObject({ line: 2, column: 2 });
    expect(lineColumnAt("ab\ncd", 99)).toMatchObject({ line: 2, column: 3 });
  });

  it("ignores a carriage return at the end of the line", () => {
    expect(excerptAt("ab\r\ncd", 1)).toEqual({ lineText: "ab", caret: 1 });
  });
});

describe("json-formatter: parseDocument", () => {
  it("returns the value or a located error, and never throws", () => {
    expect(parseDocument('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    const bad = parseDocument('{"a":1,}');
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(describeSyntaxError(bad.error)).toBe(
        "Trailing comma before the closing } at position 6 (line 1, column 7).",
      );
    }
  });
});

/* ------------------------------------------------------------------ *
 * repair
 * ------------------------------------------------------------------ */

const ids = (input: string) => repairJson(input).changes.map((c) => c.id);

describe("json-formatter: repairJson", () => {
  it("leaves valid JSON alone and reports no changes", () => {
    const result = repairJson('{"a":[1,2.5,"x",null,true]}');
    expect(result.value).toEqual({ a: [1, 2.5, "x", null, true] });
    expect(result.changes).toEqual([]);
  });

  it("removes trailing commas and counts them", () => {
    const result = repairJson('{"a":[1,2,],"b":3,}');
    expect(result.value).toEqual({ a: [1, 2], b: 3 });
    expect(result.changes).toEqual([
      { id: "trailing-comma", count: 2, label: "Removed 2 trailing commas" },
    ]);
  });

  it("converts single quotes and quotes bare keys", () => {
    const result = repairJson("{name: 'Ann', 'age': 42, $id: 1}");
    expect(result.value).toEqual({ name: "Ann", age: 42, $id: 1 });
    expect(ids("{name: 'Ann'}")).toEqual(["unquoted-key", "single-quote"]);
  });

  it("keeps an apostrophe inside a single quoted string", () => {
    expect(repairJson('[\'it\\\'s\', "say \\"hi\\""]').value).toEqual(["it's", 'say "hi"']);
  });

  it("strips line, block and hash comments", () => {
    const result = repairJson('// top\n{\n  "a": 1, /* why */\n  "b": 2 # note\n}');
    expect(result.value).toEqual({ a: 1, b: 2 });
    expect(result.changes).toEqual([{ id: "comment", count: 3, label: "Removed 3 comments" }]);
  });

  it("does not treat // inside a string as a comment", () => {
    expect(repairJson('{"url":"https://example.com/#x"}').changes).toEqual([]);
  });

  it("converts Python and JavaScript literals", () => {
    const result = repairJson("{'a': True, 'b': False, 'c': None, 'd': undefined, 'e': NaN}");
    expect(result.value).toEqual({ a: true, b: false, c: null, d: null, e: null });
    expect(result.changes.find((c) => c.id === "literal")?.count).toBe(5);
  });

  it("adds missing commas", () => {
    const result = repairJson('{"a": 1\n "b": [1 2 3]}');
    expect(result.value).toEqual({ a: 1, b: [1, 2, 3] });
    expect(result.changes).toEqual([
      { id: "missing-comma", count: 3, label: "Added 3 missing commas" },
    ]);
  });

  it("drops doubled commas", () => {
    expect(repairJson("[1,,2]").value).toEqual([1, 2]);
    expect(ids("[1,,2]")).toEqual(["extra-comma"]);
  });

  it("closes brackets and strings that were cut off", () => {
    const result = repairJson('{"items": [{"name": "Wid');
    expect(result.value).toEqual({ items: [{ name: "Wid" }] });
    expect(result.changes.find((c) => c.id === "closed")?.count).toBe(4);
  });

  it("replaces curly quotes", () => {
    const result = repairJson("{\u201cname\u201d: \u201cAnn\u201d}");
    expect(result.value).toEqual({ name: "Ann" });
    expect(ids("{\u201cname\u201d: \u201cAnn\u201d}")).toEqual(["smart-quote"]);
  });

  it("rewrites numbers JSON does not allow", () => {
    expect(repairJson("[+1, .5, 5., 0x1F, 007, 1_000]").value).toEqual([1, 0.5, 5, 31, 7, 1000]);
    expect(repairJson("[1, -2.5e3]").changes).toEqual([]);
  });

  it("escapes raw line breaks inside strings", () => {
    const result = repairJson('{"a": "line one\nline two"}');
    expect(result.value).toEqual({ a: "line one\nline two" });
    expect(ids('{"a": "line one\nline two"}')).toEqual(["line-break"]);
  });

  it("strips a Markdown code fence and a byte order mark", () => {
    expect(repairJson('```json\n{"a": 1}\n```').value).toEqual({ a: 1 });
    expect(ids('```json\n{"a": 1}\n```')).toEqual(["fence"]);
    expect(ids('\ufeff{"a": 1}')).toEqual(["bom"]);
  });

  it("wraps several documents in an array", () => {
    const result = repairJson('{"a":1}\n{"a":2}\n{"a":3}');
    expect(result.value).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);
    expect(result.changes).toEqual([
      { id: "multiple", count: 3, label: "Wrapped 3 separate documents in one array" },
    ]);
  });

  it("unwraps function style wrappers", () => {
    expect(repairJson('{"_id": ObjectId("abc123"), "n": NumberLong(42)}').value).toEqual({
      _id: "abc123",
      n: 42,
    });
    expect(repairJson('callback({"a": 1});').value).toEqual({ a: 1 });
  });

  it("quotes bare text values", () => {
    expect(repairJson("{status: active, note: hello world}").value).toEqual({
      status: "active",
      note: "hello world",
    });
  });

  it("drops a stray closing bracket", () => {
    expect(repairJson('{"a": 1}}').value).toEqual({ a: 1 });
    expect(ids('{"a": 1}}')).toEqual(["stray-close"]);
  });

  it("throws on empty input", () => {
    expect(() => repairJson("  \n ")).toThrowError(ToolError);
  });

  it("always produces something JSON.stringify accepts", () => {
    const messy = "{a: [1, 2,, {b: 'x', c: None,},], // end\n d: .5";
    const text = JSON.stringify(repairJson(messy).value);
    expect(JSON.parse(text)).toEqual({ a: [1, 2, { b: "x", c: null }], d: 0.5 });
  });
});

/* ------------------------------------------------------------------ *
 * tokenize and layout
 * ------------------------------------------------------------------ */

describe("json-formatter: tokenizeLine", () => {
  it("separates keys, strings, numbers, literals and punctuation", () => {
    expect(tokenizeLine('  "a": [1, "x", true, null],')).toEqual([
      { type: "plain", text: "  " },
      { type: "key", text: '"a"' },
      { type: "punct", text: ":" },
      { type: "plain", text: " " },
      { type: "punct", text: "[" },
      { type: "number", text: "1" },
      { type: "punct", text: "," },
      { type: "plain", text: " " },
      { type: "string", text: '"x"' },
      { type: "punct", text: "," },
      { type: "plain", text: " " },
      { type: "literal", text: "true" },
      { type: "punct", text: "," },
      { type: "plain", text: " " },
      { type: "literal", text: "null" },
      { type: "punct", text: "]" },
      { type: "punct", text: "," },
    ]);
  });

  it("handles escaped quotes and negative exponents", () => {
    expect(tokenizeLine('"a\\"b": -1.5e-3')).toEqual([
      { type: "key", text: '"a\\"b"' },
      { type: "punct", text: ":" },
      { type: "plain", text: " " },
      { type: "number", text: "-1.5e-3" },
    ]);
  });

  it("never loses a character, whatever the line holds", () => {
    const lines = ['"unterminated', "plain words here", 'x"y"z: tr', "", '"\\', "- nulls"];
    for (const line of lines) {
      expect(
        tokenizeLine(line)
          .map((t) => t.text)
          .join(""),
      ).toBe(line);
    }
  });
});

describe("json-formatter: layoutRows", () => {
  it("makes one row per line", () => {
    const text = '{\n  "a": 1\n}';
    const layout = layoutRows(text);
    expect(layout.lineCount).toBe(3);
    expect(layout.lineNumbers).toEqual([1, 2, 3]);
    expect(layout.starts.map((s, i) => text.slice(s, layout.ends[i]))).toEqual([
      "{",
      '  "a": 1',
      "}",
    ]);
  });

  it("keeps a trailing empty line and strips carriage returns", () => {
    const layout = layoutRows("a\r\nb\n");
    expect(layout.lineCount).toBe(3);
    expect(layout.starts.map((s, i) => "a\r\nb\n".slice(s, layout.ends[i]))).toEqual([
      "a",
      "b",
      "",
    ]);
  });

  it("wraps a long line after a comma, outside strings, losing nothing", () => {
    const text = JSON.stringify(
      Array.from({ length: 200 }, (_, i) => ({ id: i, name: `item, number ${i}` })),
    );
    const layout = layoutRows(text, 80);
    expect(layout.lineCount).toBe(1);
    expect(layout.starts.length).toBeGreaterThan(10);
    expect(layout.lineNumbers[0]).toBe(1);
    expect(layout.lineNumbers.slice(1).every((n) => n === 0)).toBe(true);
    const rows = layout.starts.map((s, i) => text.slice(s, layout.ends[i]));
    expect(rows.join("")).toBe(text);
    for (const row of rows.slice(0, -1)) {
      expect(row.length).toBeLessThanOrEqual(80);
      // An even number of quotes means the break did not land inside a string.
      expect((row.match(/"/g) ?? []).length % 2).toBe(0);
    }
  });

  it("force-breaks a string longer than twice the width", () => {
    const text = JSON.stringify("x".repeat(1000));
    const layout = layoutRows(text, 50);
    const rows = layout.starts.map((s, i) => text.slice(s, layout.ends[i]));
    expect(rows.join("")).toBe(text);
    expect(Math.max(...rows.map((r) => r.length))).toBe(50);
    expect(layout.startsInString[0]).toBe(false);
    expect(layout.startsInString.slice(1).every(Boolean)).toBe(true);
    // Every continuation row colors as one string token.
    expect(tokenizeLine(rows[1], true)).toEqual([{ type: "string", text: rows[1] }]);
    const last = rows[rows.length - 1];
    expect(tokenizeLine(last + ",1", true).map((t) => t.type)).toEqual([
      "string",
      "punct",
      "number",
    ]);
  });

  it("handles empty text", () => {
    expect(layoutRows("")).toEqual({
      starts: [0],
      ends: [0],
      lineNumbers: [1],
      startsInString: [false],
      lineCount: 1,
    });
  });
});

/* ------------------------------------------------------------------ *
 * tree
 * ------------------------------------------------------------------ */

const DOC = {
  name: "Ann",
  tags: ["a", "b"],
  "odd key": { deep: [1, { x: null }] },
  empty: {},
  ok: true,
};

describe("json-formatter: paths", () => {
  it("builds JSON Pointers and JSONPaths", () => {
    expect(toPointer([])).toBe("");
    expect(toPointer(["a/b", 0, "c~d"])).toBe("/a~1b/0/c~0d");
    expect(toJsonPath([])).toBe("$");
    expect(toJsonPath(["items", 0, "odd key", "$ok"])).toBe('$.items[0]["odd key"].$ok');
  });

  it("lists ancestors root first", () => {
    expect(ancestorIds([])).toEqual([]);
    expect(ancestorIds(["a"])).toEqual([""]);
    expect(ancestorIds(["a", 0, "b"])).toEqual(["", "/a", "/a/0"]);
  });

  it("names JSON types", () => {
    expect([null, [], {}, "s", 1, false].map(typeOfJson)).toEqual([
      "null",
      "array",
      "object",
      "string",
      "number",
      "boolean",
    ]);
  });
});

describe("json-formatter: buildRows", () => {
  it("shows only the root when nothing is expanded", () => {
    const { rows } = buildRows(DOC, new Set());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "", type: "object", size: 5, expandable: true });
  });

  it("walks expanded containers in document order", () => {
    const { rows } = buildRows(DOC, new Set(["", "/tags", "/odd key"]));
    expect(rows.map((r) => r.id)).toEqual([
      "",
      "/name",
      "/tags",
      "/tags/0",
      "/tags/1",
      "/odd key",
      "/odd key/deep",
      "/empty",
      "/ok",
    ]);
    const name = rows[1];
    expect(name).toMatchObject({ key: "name", depth: 1, type: "string", preview: '"Ann"' });
    expect(rows[3]).toMatchObject({ key: 0, depth: 2, path: ["tags", 0] });
    expect(rows.find((r) => r.id === "/empty")).toMatchObject({ expandable: false, size: 0 });
    expect(rows.find((r) => r.id === "/odd key/deep")).toMatchObject({
      expandable: true,
      expanded: false,
      size: 2,
    });
  });

  it("clips a long string preview but keeps the value", () => {
    const long = "y".repeat(1000);
    const { rows } = buildRows([long], new Set([""]));
    expect(rows[1].preview.length).toBeLessThan(260);
    expect(rows[1].preview.endsWith('..."')).toBe(true);
    expect(rows[1].value).toBe(long);
  });

  it("honors the row limit", () => {
    const big = Array.from({ length: 1000 }, (_, i) => i);
    const { rows, truncated } = buildRows(big, new Set([""]), 100);
    expect(rows).toHaveLength(100);
    expect(truncated).toBe(true);
  });

  it("does not overflow the stack on very deep nesting", () => {
    let deep: unknown = 1;
    for (let i = 0; i < 5_000; i++) deep = [deep];
    const { ids: all } = collectExpandable(deep, Infinity);
    expect(all.size).toBe(5_000);
    expect(buildRows(deep, all).rows).toHaveLength(5_001);
    expect(jsonStats(deep).maxDepth).toBe(5_000);
  });
});

describe("json-formatter: collectExpandable", () => {
  it("collects non-empty containers down to a depth", () => {
    expect([...collectExpandable(DOC, 1).ids]).toEqual([""]);
    expect([...collectExpandable(DOC, 2).ids].sort()).toEqual(["", "/odd key", "/tags"]);
    expect(collectExpandable(DOC, Infinity).ids.size).toBe(5);
  });

  it("stops at the cap", () => {
    const wide = Array.from({ length: 50 }, () => [1]);
    const result = collectExpandable(wide, Infinity, 10);
    expect(result.capped).toBe(true);
    expect(result.ids.size).toBe(10);
  });
});

describe("json-formatter: searchTree", () => {
  it("matches keys and values, case insensitively, in document order", () => {
    const { matches } = searchTree({ Name: "ann", list: ["ANNA", 5], name2: 1 }, "ann");
    expect(matches.map((m) => [m.id, m.where])).toEqual([
      ["/Name", "value"],
      ["/list/0", "value"],
    ]);
    expect(searchTree({ Name: "x", n: { name: "name" } }, "NAME").matches).toEqual([
      { id: "/Name", path: ["Name"], where: "key" },
      { id: "/n/name", path: ["n", "name"], where: "both" },
    ]);
  });

  it("matches numbers, booleans and null by their text", () => {
    expect(searchTree([12345, true, null], "234").matches.map((m) => m.id)).toEqual(["/0"]);
    expect(searchTree([12345, true, null], "null").matches.map((m) => m.id)).toEqual(["/2"]);
  });

  it("returns nothing for a blank query and caps large results", () => {
    expect(searchTree(DOC, "  ").matches).toEqual([]);
    const many = searchTree(
      Array.from({ length: 100 }, () => "hit"),
      "hit",
      10,
    );
    expect(many.matches).toHaveLength(10);
    expect(many.capped).toBe(true);
  });
});

describe("json-formatter: jsonStats", () => {
  it("counts every kind of value", () => {
    expect(jsonStats(DOC)).toEqual({
      nodes: 12,
      objects: 4,
      arrays: 2,
      strings: 3,
      numbers: 1,
      booleans: 1,
      nulls: 1,
      keys: 7,
      maxDepth: 4,
    });
    expect(jsonStats(5)).toMatchObject({ nodes: 1, numbers: 1, maxDepth: 0 });
  });
});

describe("json-formatter: sortKeysDeep", () => {
  it("sorts object keys at every level and leaves arrays in order", () => {
    const sorted = sortKeysDeep({ b: 1, a: [{ z: 1, y: 2 }, 3], C: null });
    expect(JSON.stringify(sorted)).toBe('{"C":null,"a":[{"y":2,"z":1},3],"b":1}');
  });

  it("does not mutate the input and passes primitives through", () => {
    const input = { b: 1, a: 2 };
    sortKeysDeep(input);
    expect(Object.keys(input)).toEqual(["b", "a"]);
    expect(sortKeysDeep("x")).toBe("x");
  });

  it("keeps a __proto__ key as data", () => {
    const sorted = sortKeysDeep(JSON.parse('{"b":1,"__proto__":{"x":1}}'));
    expect(JSON.stringify(sorted)).toBe('{"__proto__":{"x":1},"b":1}');
  });
});

/* ------------------------------------------------------------------ *
 * index additions
 * ------------------------------------------------------------------ */

describe("json-formatter: new run modes", () => {
  it("sorts keys in format and minify when asked", () => {
    expect(run('{"b":1,"a":2}', { mode: "minify", sortKeys: true })).toBe('{"a":2,"b":1}');
    expect(run('{"b":1,"a":2}', { mode: "minify", sortKeys: "true" })).toBe('{"a":2,"b":1}');
    expect(run('{"b":1,"a":2}', { mode: "format", indent: "2", sortKeys: true })).toBe(
      '{\n  "a": 2,\n  "b": 1\n}',
    );
    expect(run('{"b":1,"a":2}', { mode: "minify" })).toBe('{"b":1,"a":2}');
  });

  it("repairs almost-JSON into formatted JSON", () => {
    expect(run("{a: 'x', b: [1,2,],}", { mode: "repair", indent: "2" })).toBe(
      '{\n  "a": "x",\n  "b": [\n    1,\n    2\n  ]\n}',
    );
  });

  it("escapes text to a JSON string and back", () => {
    const text = 'He said "hi"\n\tthen left \\ done';
    const escaped = run(text, { mode: "json-escape" });
    expect(escaped).toBe('"He said \\"hi\\"\\n\\tthen left \\\\ done"');
    expect(run(escaped as string, { mode: "json-unescape" })).toBe(text);
    expect(escapeJsonString("a")).toBe('"a"');
  });

  it("unescapes string contents pasted without their quotes", () => {
    expect(unescapeJsonString('line one\\nline \\u0032 \\"q\\"')).toBe('line one\nline 2 "q"');
    expect(unescapeJsonString('say "hi"')).toBe('say "hi"');
  });

  it("rejects JSON that is not a string, and bad escapes", () => {
    expect(() => unescapeJsonString("bad \\q escape")).toThrowError(ToolError);
  });

  it("formatValue serializes a parsed value", () => {
    expect(formatValue({ b: 1, a: 2 }, { style: "minify", sortKeys: true })).toBe('{"a":2,"b":1}');
    expect(formatValue([1], { style: "format", indent: "tab" })).toBe("[\n\t1\n]");
  });
});

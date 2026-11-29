import { describe, expect, it } from "vitest";
import {
  convertDocument,
  errorPosition,
  jsonErrorPosition,
  lossNotes,
  run,
  type ConvertOpts,
} from "./index";

const base: ConvertOpts = { from: "auto", to: "json", indent: 2, csvHeader: true };
const opts = (over: Partial<ConvertOpts> = {}): ConvertOpts => ({ ...base, ...over });

describe("convertDocument", () => {
  it("reports the detected source format and matches run()", () => {
    const yaml = "name: api\nport: 8080";
    const result = convertDocument(yaml, opts());
    expect(result.from).toBe("yaml");
    expect(result.to).toBe("json");
    expect(result.output).toBe(run(yaml, opts()));
    expect(result.notes).toEqual([]);
  });

  it("keeps an explicit source format as given", () => {
    expect(convertDocument('{"a":1}', opts({ from: "json", to: "yaml" })).from).toBe("json");
  });

  it("sorts keys at every depth when asked", () => {
    const out = run('{"b":1,"a":{"z":1,"y":[{"d":1,"c":2}]}}', opts({ sortKeys: true, indent: 0 }));
    expect(out).toBe('{"a":{"y":[{"c":2,"d":1}],"z":1},"b":1}');
  });

  it("leaves key order alone by default", () => {
    expect(run('{"b":1,"a":2}', opts({ indent: 0 }))).toBe('{"b":1,"a":2}');
  });
});

describe("lossNotes", () => {
  const notesFor = (text: string, over: Partial<ConvertOpts>) =>
    convertDocument(text, opts(over)).notes;

  it("flags comments in YAML and TOML sources", () => {
    expect(notesFor("# top\nname: api", { from: "yaml" })).toContain(
      "Comments in the source are not carried over.",
    );
    expect(notesFor('name = "api" # inline', { from: "toml" })).toContain(
      "Comments in the source are not carried over.",
    );
  });

  it("does not mistake a hash inside a value for a comment", () => {
    expect(notesFor('color: "#fff"', { from: "yaml" })).toEqual([]);
  });

  it("flags YAML anchors", () => {
    const yaml = "base: &base\n  a: 1\ncopy: *base";
    expect(notesFor(yaml, { from: "yaml" })).toContain(
      "YAML anchors and aliases are written out in full.",
    );
  });

  it("flags TOML dates leaving TOML, but not staying in it", () => {
    const toml = "when = 2024-05-01T10:00:00Z";
    expect(notesFor(toml, { from: "toml", to: "json" })).toContain(
      "TOML dates become ISO 8601 strings.",
    );
    expect(notesFor(toml, { from: "toml", to: "toml" })).toEqual([]);
  });

  it("flags leading zeros lost from CSV cells", () => {
    expect(notesFor("zip,n\n00501,1\n10001,2", { from: "csv" })).toContain(
      "Cells such as 007 are read as numbers, so their leading zeros are dropped.",
    );
    expect(notesFor("zip,n\n10501,1\n10001,2", { from: "csv" })).toEqual([]);
  });

  it("flags integers past 2^53 in JSON", () => {
    const big = notesFor('{"id": 12345678901234567890}', { from: "json", to: "yaml" });
    expect(big.join(" ")).toContain("Integers beyond 2^53 lose precision");
    // 16 digits, one past the largest safe integer: still flagged, and TOML says more.
    const edge = notesFor('{"big":9007199254740993}', { from: "json", to: "toml" });
    expect(edge.join(" ")).toContain("TOML writes them as floats");
    expect(notesFor('{"ok":9007199254740991}', { from: "json", to: "toml" })).toEqual([]);
    expect(notesFor('{"ms":1700000000000000}', { from: "json", to: "yaml" })).toEqual([]);
    expect(notesFor('{"id": "12345678901234567890"}', { from: "json", to: "yaml" })).toEqual([]);
  });

  it("counts nulls dropped on the way to TOML and notes a wrapped root", () => {
    expect(notesFor('{"a":null,"b":{"c":null},"d":1}', { to: "toml" })).toEqual([
      "TOML has no null, so 2 null values were dropped.",
    ]);
    expect(notesFor("[1,2]", { to: "toml" })).toEqual([
      "TOML needs a table at the root, so the value was wrapped under a key.",
    ]);
  });

  it("notes flattening when nested data goes to CSV", () => {
    expect(notesFor('[{"a":{"b":1}}]', { to: "csv" })).toHaveLength(1);
    expect(notesFor('[{"a":1}]', { to: "csv" })).toEqual([]);
  });

  it("is callable directly with a parsed value", () => {
    expect(lossNotes("a: 1", "yaml", "json", { a: 1 })).toEqual([]);
  });
});

describe("errorPosition", () => {
  it("returns null for text that parses", () => {
    expect(errorPosition('{"a":1}', "json")).toBeNull();
    expect(errorPosition("a: 1", "yaml")).toBeNull();
    expect(errorPosition("a = 1", "toml")).toBeNull();
    expect(errorPosition("a,b\n1,2", "csv")).toBeNull();
  });

  it("locates a JSON error by line and column", () => {
    const at = errorPosition('{\n  "a": 1,\n}', "json");
    expect(at?.line).toBe(3);
    expect(at?.column).toBe(1);
  });

  it("locates a YAML error", () => {
    const at = errorPosition("a: 1\nb: [1, 2\nc: 3", "yaml");
    expect(at).not.toBeNull();
    expect(at!.line).toBeGreaterThanOrEqual(2);
  });

  it("locates a TOML error", () => {
    const at = errorPosition("a = 1\nb = ", "toml");
    expect(at?.line).toBe(2);
  });

  it("locates a CSV error on the data row that broke", () => {
    const at = errorPosition('a,b\n1,2\n3,"4', "csv");
    expect(at).not.toBeNull();
    expect(at!.line).toBeGreaterThanOrEqual(2);
  });
});

describe("jsonErrorPosition", () => {
  it("reads an explicit line and column", () => {
    expect(jsonErrorPosition("x", "bad token at line 3 column 7 of the JSON data")).toEqual({
      line: 3,
      column: 7,
    });
  });

  it("converts a character offset", () => {
    expect(jsonErrorPosition("{\n  x", "Unexpected token x in JSON at position 4")).toEqual({
      line: 2,
      column: 3,
    });
  });

  it("points at the end for a truncated document", () => {
    expect(jsonErrorPosition('{"a":', "Unexpected end of JSON input")).toEqual({
      line: 1,
      column: 6,
    });
  });

  it("gives up on a message with no location", () => {
    expect(jsonErrorPosition("{", "something else")).toBeNull();
  });
});

describe("YAML output round trips through YAML 1.1 parsers", () => {
  it("quotes strings a 1.1 parser would read as another type", () => {
    const json =
      '{"a":"yes","b":"no","c":"on","h":"2024-01-02","j":"12:30:00","q":"1_000","s":"y","p":"plain"}';
    const out = run(json, opts({ from: "json", to: "yaml" }));
    expect(out).toContain('a: "yes"');
    expect(out).toContain('b: "no"');
    expect(out).toContain('c: "on"');
    expect(out).toContain('h: "2024-01-02"');
    expect(out).toContain('j: "12:30:00"');
    expect(out).toContain('q: "1_000"');
    expect(out).toContain('s: "y"');
    expect(out).toContain("p: plain");
  });

  it("still reads its own output back to the same data", () => {
    const json = '{"a":"yes","n":5,"t":true,"z":null,"d":"2024-01-02","list":["on",1]}';
    const yaml = run(json, opts({ from: "json", to: "yaml" }));
    const back = run(yaml, opts({ from: "yaml", to: "json", indent: 0 }));
    expect(JSON.parse(back)).toEqual(JSON.parse(json));
  });
});

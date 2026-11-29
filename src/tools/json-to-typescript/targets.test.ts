import { describe, expect, it } from "vitest";
import { jsonErrorPosition, run } from "./index";

const SAMPLE = JSON.stringify({
  id: 1,
  name: "Ada",
  score: 9.5,
  joined: "2024-05-01T10:00:00Z",
  nickname: null,
  tags: ["a", "b"],
  address: { city: "London" },
});

describe("TypeScript declaration options", () => {
  it("emits type aliases instead of interfaces", () => {
    const out = run(SAMPLE, { target: "typescript", declaration: "type" });
    expect(out).toContain("export type Root = {");
    expect(out).toContain("export type Address = {");
    expect(out).toContain("};");
    expect(out).not.toContain("interface");
  });

  it("marks every property readonly", () => {
    const out = run(SAMPLE, { target: "typescript", readonlyProps: true });
    expect(out).toContain("  readonly id: number;");
    expect(out).toContain("  readonly city: string;");
  });

  it("drops the export keyword", () => {
    const out = run(SAMPLE, { target: "typescript", exportTypes: false });
    expect(out).toContain("interface Root {");
    expect(out).not.toContain("export");
  });

  it("applies export and alias choices to a non-object root", () => {
    expect(run("[1, 2]", { target: "typescript", exportTypes: false })).toBe(
      "type Root = number[];\n",
    );
  });

  it("keeps the defaults byte identical to before", () => {
    const out = run('{"a": 1}', { target: "typescript" });
    expect(out).toBe("export interface Root {\n  a: number;\n}\n");
  });

  it("handles an empty object in both styles", () => {
    expect(run("{}", { target: "typescript" })).toBe("export interface Root {}\n");
    expect(run("{}", { target: "typescript", declaration: "type" })).toBe(
      "export type Root = {};\n",
    );
  });
});

describe("JSON Schema target", () => {
  it("emits a draft 2020-12 schema with required keys", () => {
    const schema = JSON.parse(run(SAMPLE, { target: "json-schema", rootName: "User" }));
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.title).toBe("User");
    expect(schema.type).toBe("object");
    expect(schema.properties.id).toEqual({ type: "integer" });
    expect(schema.properties.score).toEqual({ type: "number" });
    expect(schema.properties.joined).toEqual({ type: "string", format: "date-time" });
    expect(schema.properties.tags).toEqual({ type: "array", items: { type: "string" } });
    expect(schema.properties.address.properties.city).toEqual({ type: "string" });
    expect(schema.required).toContain("id");
    // A null in the sample makes the key optional by default.
    expect(schema.required).not.toContain("nickname");
  });

  it("requires a nullable key when nulls do not imply optional", () => {
    const schema = JSON.parse(run(SAMPLE, { target: "json-schema", optionalNulls: false }));
    expect(schema.required).toContain("nickname");
    expect(schema.properties.nickname).toEqual({ type: "null" });
  });

  it("merges array elements: missing keys optional, mixed scalars as a type list", () => {
    const schema = JSON.parse(run('[{"a": 1, "b": "x"}, {"a": "two"}]', { target: "json-schema" }));
    expect(schema.type).toBe("array");
    expect(schema.items.required).toEqual(["a"]);
    expect(schema.items.properties.a).toEqual({ type: ["string", "integer"] });
  });

  it("uses anyOf when a union includes a structured type", () => {
    const schema = JSON.parse(run('[{"v": 1}, {"v": {"k": true}}]', { target: "json-schema" }));
    expect(schema.items.properties.v.anyOf).toHaveLength(2);
  });

  it("describes an empty array's items as anything", () => {
    const schema = JSON.parse(run("[]", { target: "json-schema" }));
    expect(schema).toMatchObject({ type: "array", items: {} });
  });
});

describe("jsonErrorPosition", () => {
  it("returns null for valid JSON", () => {
    expect(jsonErrorPosition('{"a": 1}')).toBeNull();
  });

  it("finds the line of a trailing comma", () => {
    const at = jsonErrorPosition('{\n  "a": 1,\n}');
    expect(at).toEqual({ line: 3, column: 1 });
  });

  it("finds a bad token mid line", () => {
    const at = jsonErrorPosition('{"a": 1, b: 2}');
    expect(at?.line).toBe(1);
    expect(at?.column).toBe(10);
  });

  it("points at the end of a truncated document", () => {
    const at = jsonErrorPosition('{\n  "a": [1, 2');
    expect(at?.line).toBe(2);
  });
});

describe("Kotlin keyword property names", () => {
  it("backticks hard keywords so the class compiles", () => {
    const out = run('{"class":"a","val":1,"fun":true,"object":{"in":1},"when":[{"x":1}],"ok":1}', {
      target: "kotlin",
    });
    expect(out).toContain("val `class`: String");
    expect(out).toContain("val `val`: Int");
    expect(out).toContain("val `fun`: Boolean");
    expect(out).toContain("val `object`:");
    expect(out).toContain("val `in`: Int");
    expect(out).toContain("val `when`:");
    expect(out).toContain("val ok: Int");
    expect(out).not.toContain("@SerialName");
  });
});

describe("Zod integers outside the safe range", () => {
  it("drops .int() for a value the check would reject", () => {
    expect(run('{"big": 12345678901234567890}', { target: "zod" })).toContain("big: z.number(),");
    expect(run('{"n": 5}', { target: "zod" })).toContain("n: z.number().int(),");
  });
});

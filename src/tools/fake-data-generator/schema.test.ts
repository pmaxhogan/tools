import { describe, expect, it } from "vitest";
import { ToolError } from "../types";
import {
  FIELD_TYPES,
  PRESETS,
  createGenerator,
  decodeSchema,
  encodeSchema,
  exportInChunks,
  exportRows,
  fieldTypeGroups,
  generateRows,
  parseEnumList,
  toCsv,
  toIdentifier,
  toJson,
  toNdjson,
  toSql,
  toTypescript,
  validateSchema,
  type Row,
  type SchemaField,
} from "./schema";

const USERS = PRESETS.find((p) => p.id === "users")!.fields;

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof ToolError) return e.code;
    throw e;
  }
  return "no-error";
}

describe("field types", () => {
  it("every type produces a value for a bare field", () => {
    for (const type of Object.keys(FIELD_TYPES)) {
      const field: SchemaField = { name: "x", type, a: type === "enum" ? "a, b" : undefined };
      const [row] = generateRows([field], 1, { seed: "t" });
      expect(row).toHaveProperty("x");
      expect(row!.x).not.toBeUndefined();
    }
  });

  it("groups cover every type exactly once", () => {
    const values = fieldTypeGroups().flatMap((g) => (g.options ?? []).map((o) => o.value));
    expect(values.sort()).toEqual(Object.keys(FIELD_TYPES).sort());
  });
});

describe("generateRows", () => {
  it("is deterministic for a seed and varies across seeds", () => {
    const a = generateRows(USERS, 5, { seed: "alpha" });
    const b = generateRows(USERS, 5, { seed: "alpha" });
    const c = generateRows(USERS, 5, { seed: "beta" });
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  it("gives the same rows however the count is chunked", () => {
    const whole = generateRows(USERS, 10, { seed: "chunk" });
    const gen = createGenerator(USERS, { seed: "chunk" });
    expect([...gen.next(3), ...gen.next(7)]).toEqual(whole);
  });

  it("keeps column order and names from the schema", () => {
    const [row] = generateRows(USERS, 1, { seed: "s" });
    expect(Object.keys(row!)).toEqual(USERS.map((f) => f.name));
  });

  it("respects integer bounds, even when reversed", () => {
    const rows = generateRows([{ name: "n", type: "integer", a: "20", b: "10" }], 50, {
      seed: "s",
    });
    for (const row of rows) {
      expect(row.n).toBeGreaterThanOrEqual(10);
      expect(row.n).toBeLessThanOrEqual(20);
    }
  });

  it("sequence counts from start by step", () => {
    const rows = generateRows([{ name: "id", type: "sequence", a: "100", b: "5" }], 3);
    expect(rows.map((r) => r.id)).toEqual([100, 105, 110]);
  });

  it("enum only yields listed values and constant repeats", () => {
    const rows = generateRows(
      [
        { name: "s", type: "enum", a: "a, b ,c" },
        { name: "k", type: "constant", a: "USD" },
      ],
      30,
      { seed: "s" },
    );
    for (const row of rows) {
      expect(["a", "b", "c"]).toContain(row.s);
      expect(row.k).toBe("USD");
    }
  });

  it("nullPct 100 nulls every row and 0 nulls none", () => {
    const rows = generateRows(
      [
        { name: "a", type: "word", nullPct: 100 },
        { name: "b", type: "word", nullPct: 0 },
      ],
      20,
      { seed: "s" },
    );
    expect(rows.every((r) => r.a === null)).toBe(true);
    expect(rows.every((r) => typeof r.b === "string")).toBe(true);
  });

  it("accepts another locale and falls back for an unknown one", () => {
    expect(generateRows(USERS, 2, { seed: "s", locale: "de" })).toHaveLength(2);
    expect(generateRows(USERS, 2, { seed: "s", locale: "zz" })).toEqual(
      generateRows(USERS, 2, { seed: "s", locale: "en" }),
    );
  });

  it("rejects a bad count", () => {
    expect(code(() => generateRows(USERS, 0))).toBe("bad-count");
    expect(code(() => generateRows(USERS, 100_001))).toBe("bad-count");
  });
});

describe("validateSchema", () => {
  it("names each problem", () => {
    expect(code(() => validateSchema([]))).toBe("empty-schema");
    expect(code(() => validateSchema([{ name: " ", type: "word" }]))).toBe("blank-name");
    expect(
      code(() =>
        validateSchema([
          { name: "a", type: "word" },
          { name: "a", type: "uuid" },
        ]),
      ),
    ).toBe("duplicate-name");
    expect(code(() => validateSchema([{ name: "a", type: "nope" }]))).toBe("bad-type");
    expect(code(() => validateSchema([{ name: "a", type: "enum", a: " , " }]))).toBe("empty-enum");
    expect(
      code(() =>
        validateSchema(Array.from({ length: 41 }, (_, i) => ({ name: `f${i}`, type: "word" }))),
      ),
    ).toBe("too-many-fields");
  });

  it("accepts every preset", () => {
    for (const preset of PRESETS)
      expect(code(() => validateSchema(preset.fields))).toBe("no-error");
  });
});

describe("exporters", () => {
  const rows: Row[] = [
    { id: 1, name: 'Ann "A" O\'Neil', note: "a,b", ok: true, gone: null },
    { id: 2, name: "Bo", note: "line\nbreak", ok: false, gone: null },
  ];

  it("json and ndjson round trip", () => {
    expect(JSON.parse(toJson(rows))).toEqual(rows);
    expect(
      toNdjson(rows)
        .split("\n")
        .map((line) => JSON.parse(line)),
    ).toEqual(rows);
  });

  it("csv quotes commas, quotes and newlines, and leaves null empty", () => {
    const lines = toCsv(rows);
    expect(lines.split("\n")[0]).toBe("id,name,note,ok,gone");
    expect(lines).toContain('1,"Ann ""A"" O\'Neil","a,b",true,');
    expect(lines).toContain('"line\nbreak"');
  });

  it("sql escapes quotes and quotes identifiers per dialect", () => {
    const pg = toSql(rows, { table: "people", dialect: "postgres" });
    expect(pg).toContain('INSERT INTO "people" ("id", "name", "note", "ok", "gone") VALUES');
    expect(pg).toContain("'Ann \"A\" O''Neil'");
    expect(pg).toContain("TRUE, NULL)");
    const my = toSql(rows, { table: "people", dialect: "mysql" });
    expect(my).toContain("INSERT INTO `people` (`id`,");
    expect(my).toContain(", 1, NULL)");
    expect(toSql(rows, { dialect: "mssql" })).toContain("INSERT INTO [fake_data] ([id],");
  });

  it("sql batches large inserts", () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ n: i }));
    expect(toSql(many, { batch: 2 }).match(/INSERT INTO/g)).toHaveLength(3);
    expect(toSql([], {})).toBe("");
  });

  it("typescript infers an interface, including nullable and quoted keys", () => {
    const ts = toTypescript(
      [
        { id: 1, "first name": "A", note: null },
        { id: 2, "first name": "B", note: "x" },
      ],
      { name: "access log" },
    );
    expect(ts).toContain("export interface AccessLogRow {");
    expect(ts).toContain("  id: number;");
    expect(ts).toContain('  "first name": string;');
    expect(ts).toContain("  note: string | null;");
    expect(ts).toContain("export const accessLog: AccessLogRow[] = [");
  });

  it("toIdentifier handles blanks and leading digits", () => {
    expect(toIdentifier("")).toBe("rows");
    expect(toIdentifier("2fast")).toBe("_2fast");
    expect(toIdentifier("order_items")).toBe("orderItems");
  });

  it("exportRows dispatches on format", () => {
    expect(exportRows(rows, "json")).toBe(toJson(rows));
    expect(exportRows(rows, "csv")).toBe(toCsv(rows));
    expect(exportRows(rows, "ts", { table: "t" })).toContain("export const t:");
  });
});

describe("exportInChunks", () => {
  it("joins to exactly what exportRows returns, for every format", () => {
    const fields: SchemaField[] = [
      { name: "id", type: "sequence" },
      { name: "first name", type: "firstName", nullPct: 30 },
      { name: "ok", type: "boolean" },
    ];
    const rows = generateRows(fields, 11_000, { seed: "chunks" });
    for (const format of ["json", "ndjson", "csv", "sql", "ts"] as const) {
      const options = { table: "people", dialect: "mysql" as const, fields };
      const pieces = [...exportInChunks(rows, format, options)];
      expect(pieces.length).toBeGreaterThan(2);
      expect(pieces.join("") === exportRows(rows, format, options)).toBe(true);
    }
  });

  it("is a single piece for a small export", () => {
    const rows = generateRows(USERS, 10, { seed: "s" });
    expect([...exportInChunks(rows, "json")]).toEqual([toJson(rows)]);
  });
});

describe("schema encoding", () => {
  it("round trips every preset", () => {
    for (const preset of PRESETS)
      expect(decodeSchema(encodeSchema(preset.fields))).toEqual(preset.fields);
  });

  it("survives separators inside names and parameters", () => {
    const fields: SchemaField[] = [
      { name: "a:b;c", type: "enum", a: "x:1, y;2", nullPct: 15 },
      { name: "n", type: "integer", b: "9" },
    ];
    expect(decodeSchema(encodeSchema(fields))).toEqual(fields);
  });

  it("skips junk instead of throwing", () => {
    expect(decodeSchema("x:nope;;:word;ok:word;bad%zz:uuid")).toEqual([
      { name: "ok", type: "word" },
      { name: "bad%zz", type: "uuid" },
    ]);
  });

  it("parseEnumList trims and drops blanks", () => {
    expect(parseEnumList(" a, ,b ")).toEqual(["a", "b"]);
    expect(parseEnumList(undefined)).toEqual([]);
  });
});

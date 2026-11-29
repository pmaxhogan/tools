import { describe, expect, it } from "vitest";
import { ToolError } from "../types";
import {
  TableBuilder,
  autoColumnWidths,
  columnStats,
  countMatches,
  detectDelimiter,
  detectDialect,
  detectEncoding,
  detectHeader,
  detectQuote,
  exportView,
  filterRows,
  formatStatNumber,
  highlightSegments,
  identityOrder,
  inferColumnType,
  inferColumnTypes,
  matchesFilter,
  parseColumnFilter,
  parseCsv,
  parseDate,
  parseNumber,
  sortOrder,
  splitLegacyFilter,
  stripBom,
  toCsv,
  toJson,
  toMarkdown,
  toTsv,
  visibleWindow,
  type ExportView,
  type ParsedTable,
} from "./grid";

const BOM = String.fromCharCode(0xfeff);

const ORDERS = `id,date,customer,qty,price,status
1,2024-03-04,Riverbend,4,91.50,shipped
2,2024-03-05,Nine Mile,6,78.25,shipped
3,2024-03-07,Harborlight,2,104.00,pending
4,2024-03-11,Sunset,12,61.75,
5,2024-03-12,riverbend,2,64.00,shipped
`;

function view(table: ParsedTable, patch: Partial<ExportView> = {}): ExportView {
  return {
    columns: table.columns,
    rows: table.rows,
    order: identityOrder(table.rows.length),
    visible: table.columns.map((_, i) => i),
    header: true,
    ...patch,
  };
}

const col = (table: ParsedTable, order: Uint32Array, c: number) =>
  Array.from(order).map((r) => table.rows[r]?.[c] ?? "");

describe("csv-viewer grid: value parsing", () => {
  it("parses plain, signed, exponent and grouped numbers", () => {
    expect(parseNumber("42")).toBe(42);
    expect(parseNumber(" -3.5 ")).toBe(-3.5);
    expect(parseNumber("1e3")).toBe(1000);
    expect(parseNumber("1,234,567.5")).toBe(1234567.5);
    expect(parseNumber("12,34")).toBeNaN();
    expect(parseNumber("abc")).toBeNaN();
    expect(parseNumber("")).toBeNaN();
  });

  it("parses ISO and US dates and rejects the rest", () => {
    expect(parseDate("2024-03-04")).toBe(Date.UTC(2024, 2, 4));
    expect(parseDate("3/4/2024")).toBe(Date.UTC(2024, 2, 4));
    expect(parseDate("2024-03-04 10:30")).not.toBeNaN();
    expect(parseDate("13/40/2024")).toBeNaN();
    expect(parseDate("March 4")).toBeNaN();
  });
});

describe("csv-viewer grid: dialect detection", () => {
  it("detects each supported delimiter", () => {
    expect(detectDelimiter("a,b,c\n1,2,3\n")).toBe("comma");
    expect(detectDelimiter("a\tb\tc\n1\t2\t3\n")).toBe("tab");
    expect(detectDelimiter("a;b;c\n1;2;3\n")).toBe("semicolon");
    expect(detectDelimiter("a|b|c\n1|2|3\n")).toBe("pipe");
  });

  it("prefers the consistent delimiter over a frequent one", () => {
    const sample = "name;note\nalice;likes a, b, c, d\nbob;x\n";
    expect(detectDelimiter(sample)).toBe("semicolon");
  });

  it("ignores delimiters and newlines inside quotes", () => {
    const sample = 'a;b\n"x,y,z\nmore,commas";2\n"p,q";3\n';
    expect(detectDelimiter(sample)).toBe("semicolon");
  });

  it("falls back to comma for a single column", () => {
    expect(detectDelimiter("name\nalice\nbob\n")).toBe("comma");
  });

  it("detects single-quote wrapped fields only when no double quotes wrap", () => {
    expect(detectQuote("a,b\n'x, y',2\n")).toBe("'");
    expect(detectQuote('a,b\n"x, y",2\n')).toBe('"');
    expect(detectQuote("a,b\nit's,2\n")).toBe('"');
  });

  it("guesses the header row", () => {
    expect(
      detectHeader([
        ["name", "age"],
        ["alice", "30"],
      ]),
    ).toBe(true);
    expect(
      detectHeader([
        ["1", "alice"],
        ["2", "bob"],
      ]),
    ).toBe(false);
    expect(
      detectHeader([
        ["name", ""],
        ["alice", "30"],
      ]),
    ).toBe(false);
    expect(detectHeader([["name", "Name"]])).toBe(false);
    expect(detectHeader([["2024-01-01", "x"]])).toBe(false);
    expect(detectHeader([])).toBe(false);
  });

  it("honors overrides", () => {
    const d = detectDialect("a,b\n1,2\n", { delimiter: "pipe", header: false, quote: "'" });
    expect(d).toEqual({ delimiter: "pipe", header: false, quote: "'" });
  });

  it("sniffs byte order marks", () => {
    expect(detectEncoding(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toEqual({
      encoding: "utf-8",
      bom: true,
    });
    expect(detectEncoding(new Uint8Array([0xff, 0xfe, 0x61, 0]))).toEqual({
      encoding: "utf-16le",
      bom: true,
    });
    expect(detectEncoding(new Uint8Array([0xfe, 0xff, 0, 0x61])).encoding).toBe("utf-16be");
    expect(detectEncoding(new Uint8Array([0x61, 0x62]))).toEqual({ encoding: "utf-8", bom: false });
  });

  it("strips a leading BOM", () => {
    expect(stripBom(`${BOM}a,b`)).toBe("a,b");
    expect(stripBom("a,b")).toBe("a,b");
  });
});

describe("csv-viewer grid: parsing", () => {
  it("parses a table with a header", () => {
    const t = parseCsv(ORDERS);
    expect(t.columns).toEqual(["id", "date", "customer", "qty", "price", "status"]);
    expect(t.rows).toHaveLength(5);
    expect(t.dialect).toEqual({ delimiter: "comma", quote: '"', header: true });
    expect(t.raggedTotal).toBe(0);
    expect(t.warnings).toEqual([]);
  });

  it("names columns positionally without a header", () => {
    const t = parseCsv("1,alice\n2,bob\n");
    expect(t.dialect.header).toBe(false);
    expect(t.columns).toEqual(["col1", "col2"]);
    expect(t.rows).toHaveLength(2);
  });

  it("fills blank header cells when the header is forced on", () => {
    const t = parseCsv("name,,age\nalice,x,30\n", { header: true });
    expect(t.columns).toEqual(["name", "column2", "age"]);
  });

  it("keeps quoted newlines, delimiters and doubled quotes inside one cell", () => {
    const t = parseCsv('name,note\nalice,"line one\nline two, with comma"\nbob,"say ""hi"""\n');
    expect(t.rows).toEqual([
      ["alice", "line one\nline two, with comma"],
      ["bob", 'say "hi"'],
    ]);
  });

  it("reports ragged rows with file row numbers and widens the table", () => {
    const t = parseCsv("a,b,c\n1,2,3\n4,5\n6,7,8,9\n");
    expect(t.expectedFields).toBe(3);
    expect(t.raggedTotal).toBe(2);
    expect(t.ragged).toEqual([
      { row: 3, fields: 2 },
      { row: 4, fields: 4 },
    ]);
    expect(t.columns).toEqual(["a", "b", "c", "column4"]);
    // Short rows are not padded; readers default the missing cell.
    expect(t.rows[1]).toEqual(["4", "5"]);
  });

  it("strips a BOM from the first header cell", () => {
    const t = parseCsv(`${BOM}name,age\nalice,30\n`);
    expect(t.columns[0]).toBe("name");
  });

  it("skips blank lines", () => {
    const t = parseCsv("a,b\n\n1,2\n   \n3,4\n");
    expect(t.rows).toHaveLength(2);
  });

  it("surfaces an unterminated quote as a warning, not a crash", () => {
    const t = parseCsv('a,b\n1,"oops\n2,3\n');
    expect(t.warnings.length).toBeGreaterThan(0);
    expect(t.warnings[0]?.message).toMatch(/quote/i);
  });

  it("throws a ToolError on empty input", () => {
    expect(() => parseCsv("  \n")).toThrow(ToolError);
  });

  it("builds the same table when fed in chunks", () => {
    const whole = parseCsv(ORDERS);
    const builder = new TableBuilder(whole.dialect);
    builder.push([["id", "date", "customer", "qty", "price", "status"]]);
    builder.push(whole.rows.slice(0, 2));
    builder.push(whole.rows.slice(2), [{ type: "Quotes", message: "bad quote", row: 1 }]);
    const t = builder.finish();
    expect(t.columns).toEqual(whole.columns);
    expect(t.rows).toEqual(whole.rows);
    // Chunk-relative error row 1 after 3 consumed rows is file row 5.
    expect(t.warnings).toEqual([{ row: 5, message: "bad quote" }]);
  });
});

describe("csv-viewer grid: types and sorting", () => {
  const t = parseCsv(ORDERS);

  it("infers column types", () => {
    expect(inferColumnTypes(t)).toEqual(["number", "date", "text", "number", "number", "text"]);
    expect(inferColumnType([["", ""]], 0)).toBe("empty");
    expect(inferColumnType([["1"], ["x"]], 0)).toBe("text");
  });

  it("sorts numbers numerically in both directions", () => {
    const asc = sortOrder(t.rows, identityOrder(5), 3, "asc", "number");
    expect(col(t, asc, 3)).toEqual(["2", "2", "4", "6", "12"]);
    const desc = sortOrder(t.rows, identityOrder(5), 3, "desc", "number");
    expect(col(t, desc, 3)).toEqual(["12", "6", "4", "2", "2"]);
  });

  it("is stable: ties keep their incoming order in both directions", () => {
    const asc = sortOrder(t.rows, identityOrder(5), 3, "asc", "number");
    expect(col(t, asc, 0).slice(0, 2)).toEqual(["3", "5"]);
    const desc = sortOrder(t.rows, identityOrder(5), 3, "desc", "number");
    expect(col(t, desc, 0).slice(3)).toEqual(["3", "5"]);
  });

  it("sorts text case-insensitively and sinks empty cells either way", () => {
    const asc = sortOrder(t.rows, identityOrder(5), 5, "asc", "text");
    expect(col(t, asc, 5)).toEqual(["pending", "shipped", "shipped", "shipped", ""]);
    const desc = sortOrder(t.rows, identityOrder(5), 5, "desc", "text");
    expect(col(t, desc, 5)).toEqual(["shipped", "shipped", "shipped", "pending", ""]);
  });

  it("sorts dates chronologically", () => {
    const rows = [["3/4/2024"], ["12/1/2023"], ["1/15/2024"]];
    const order = sortOrder(rows, identityOrder(3), 0, "asc", "date");
    expect(Array.from(order)).toEqual([1, 2, 0]);
  });

  it("puts unparseable cells after parsed ones in a number column", () => {
    const rows = [["n/a"], ["10"], ["2"], [""], ["abc"]];
    const order = sortOrder(rows, identityOrder(5), 0, "asc", "number");
    expect(Array.from(order).map((r) => rows[r]?.[0])).toEqual(["2", "10", "abc", "n/a", ""]);
  });

  it("sorts only the rows it is given", () => {
    const subset = new Uint32Array([4, 0, 2]);
    const order = sortOrder(t.rows, subset, 4, "asc", "number");
    expect(Array.from(order)).toEqual([4, 0, 2]);
  });
});

describe("csv-viewer grid: filtering", () => {
  const t = parseCsv(ORDERS);
  const n = t.columns.length;

  it("parses filter-box text", () => {
    expect(parseColumnFilter("")).toBeNull();
    expect(parseColumnFilter("ship")).toEqual({ op: "~", value: "ship" });
    expect(parseColumnFilter(">= 10")).toEqual({ op: ">=", value: "10" });
    expect(parseColumnFilter("!=shipped")).toEqual({ op: "!=", value: "shipped" });
    expect(parseColumnFilter("=")).toEqual({ op: "=", value: "" });
    expect(parseColumnFilter(">")).toBeNull();
  });

  it("splits a legacy one-box condition", () => {
    expect(splitLegacyFilter("status=active")).toEqual({ column: "status", filter: "=active" });
    expect(splitLegacyFilter("price >= 100")).toEqual({ column: "price", filter: ">=100" });
    expect(splitLegacyFilter("name~smith")).toEqual({ column: "name", filter: "~smith" });
    expect(splitLegacyFilter("no operator here")).toBeNull();
    expect(splitLegacyFilter("=x")).toBeNull();
  });

  it("matches each operator", () => {
    expect(matchesFilter("Shipped", { op: "~", value: "ship" })).toBe(true);
    expect(matchesFilter(" Shipped ", { op: "=", value: "shipped" })).toBe(true);
    expect(matchesFilter("pending", { op: "!=", value: "shipped" })).toBe(true);
    expect(matchesFilter("9", { op: ">", value: "10" })).toBe(false);
    expect(matchesFilter("1,200", { op: ">", value: "999" })).toBe(true);
    expect(matchesFilter("2024-03-07", { op: "<=", value: "2024-03-07" })).toBe(true);
    expect(matchesFilter("", { op: "<", value: "5" })).toBe(false);
    expect(matchesFilter("", { op: "=", value: "" })).toBe(true);
  });

  it("returns every row when nothing is set", () => {
    expect(Array.from(filterRows(t.rows, n, {}))).toEqual([0, 1, 2, 3, 4]);
  });

  it("applies the global search case-insensitively", () => {
    expect(Array.from(filterRows(t.rows, n, { search: "RIVER" }))).toEqual([0, 4]);
  });

  it("limits the search to the given columns", () => {
    const hit = filterRows(t.rows, n, { search: "shipped", searchColumns: [0, 1] });
    expect(hit).toHaveLength(0);
  });

  it("combines column filters with the search", () => {
    const hit = filterRows(t.rows, n, { search: "river", columns: { 3: ">2" } });
    expect(Array.from(hit)).toEqual([0]);
  });

  it("finds blank cells with a bare equals sign", () => {
    expect(Array.from(filterRows(t.rows, n, { columns: { 5: "=" } }))).toEqual([3]);
  });

  it("ignores filters on columns that do not exist", () => {
    expect(filterRows(t.rows, n, { columns: { 99: "x" } })).toHaveLength(5);
  });

  it("counts matching cells and splits highlight segments", () => {
    const all = identityOrder(5);
    expect(countMatches(t.rows, all, [2, 5], "shipped")).toBe(3);
    expect(countMatches(t.rows, all, [2], "")).toBe(0);
    expect(highlightSegments("Riverbend river", "river")).toEqual([
      { text: "River", match: true },
      { text: "bend ", match: false },
      { text: "river", match: true },
    ]);
    expect(highlightSegments("abc", "")).toEqual([{ text: "abc", match: false }]);
    expect(highlightSegments("abc", "z")).toEqual([{ text: "abc", match: false }]);
  });
});

describe("csv-viewer grid: statistics", () => {
  const t = parseCsv(ORDERS);
  const all = identityOrder(5);

  it("summarizes a number column", () => {
    const s = columnStats(t.rows, all, 3, "qty", "number");
    expect(s).toMatchObject({
      count: 5,
      filled: 5,
      empty: 0,
      unique: 4,
      min: "2",
      max: "12",
      sum: 26,
      mean: 5.2,
    });
  });

  it("summarizes a text column with its most common value", () => {
    const s = columnStats(t.rows, all, 5, "status", "text");
    expect(s).toMatchObject({ filled: 4, empty: 1, unique: 2, top: "shipped", topCount: 3 });
    expect(s.mean).toBeUndefined();
  });

  it("reports date bounds as written and no mean", () => {
    const s = columnStats(t.rows, all, 1, "date", "date");
    expect(s.min).toBe("2024-03-04");
    expect(s.max).toBe("2024-03-12");
    expect(s.mean).toBeUndefined();
  });

  it("respects the filtered order", () => {
    const s = columnStats(t.rows, new Uint32Array([0, 1]), 3, "qty", "number");
    expect(s.sum).toBe(10);
    expect(s.count).toBe(2);
  });

  it("formats stat numbers compactly", () => {
    expect(formatStatNumber(1234567)).toBe("1,234,567");
    expect(formatStatNumber(5.2)).toBe("5.2");
    expect(formatStatNumber(1 / 3)).toBe("0.333333");
    expect(formatStatNumber(NaN)).toBe("");
  });
});

describe("csv-viewer grid: exporters", () => {
  const t = parseCsv('name,note,zip\nalice,"a, b",02134\nbob,"x|y\nz",90210\n');

  it("writes CSV with quoting where needed", () => {
    expect(toCsv(view(t))).toBe('name,note,zip\nalice,"a, b",02134\nbob,"x|y\nz",90210');
  });

  it("writes TSV", () => {
    expect(toTsv(view(t)).split("\n")[1]).toBe("alice\ta, b\t02134");
  });

  it("writes JSON objects with string values", () => {
    expect(JSON.parse(toJson(view(t)))).toEqual([
      { name: "alice", note: "a, b", zip: "02134" },
      { name: "bob", note: "x|y\nz", zip: "90210" },
    ]);
  });

  it("suffixes duplicate column names in JSON", () => {
    const dup = parseCsv("a,a,b\n1,2,3\n", { header: true });
    expect(JSON.parse(toJson(view(dup)))).toEqual([{ a: "1", a_2: "2", b: "3" }]);
  });

  it("writes a Markdown table with escaped pipes and flattened newlines", () => {
    expect(toMarkdown(view(t))).toBe(
      [
        "| name  | note      | zip   |",
        "| ----- | --------- | ----- |",
        "| alice | a, b      | 02134 |",
        "| bob   | x\\|y<br>z | 90210 |",
      ].join("\n"),
    );
  });

  it("exports only the visible columns, in the given row order", () => {
    const v = view(t, { visible: [2, 0], order: new Uint32Array([1, 0]) });
    expect(toCsv(v)).toBe("zip,name\n90210,bob\n02134,alice");
  });

  it("omits the header row when asked", () => {
    expect(toCsv(view(t, { header: false })).split("\n")[0]).toBe('alice,"a, b",02134');
  });

  it("pads ragged rows in exports", () => {
    const ragged = parseCsv("a,b,c\n1,2,3\n4\n");
    expect(toCsv(view(ragged))).toBe("a,b,c\n1,2,3\n4,,");
  });

  it("dispatches by format", () => {
    const v = view(t);
    expect(exportView(v, "csv")).toBe(toCsv(v));
    expect(exportView(v, "tsv")).toBe(toTsv(v));
    expect(exportView(v, "json")).toBe(toJson(v));
    expect(exportView(v, "markdown")).toBe(toMarkdown(v));
  });
});

describe("csv-viewer grid: layout helpers", () => {
  it("sizes columns from content within bounds", () => {
    const widths = autoColumnWidths({
      columns: ["id", "note"],
      rows: [["1", "x".repeat(500)]],
    });
    expect(widths[0]).toBeGreaterThanOrEqual(56);
    expect(widths[0]).toBeLessThan(120);
    expect(widths[1]).toBe(360);
  });

  it("computes a clamped render window", () => {
    expect(visibleWindow(0, 280, 28, 1000, 5)).toEqual({ start: 0, end: 15 });
    expect(visibleWindow(2800, 280, 28, 1000, 5)).toEqual({ start: 95, end: 115 });
    expect(visibleWindow(999999, 280, 28, 50, 5)).toEqual({ start: 50, end: 50 });
    expect(visibleWindow(0, 280, 28, 0)).toEqual({ start: 0, end: 0 });
  });
});

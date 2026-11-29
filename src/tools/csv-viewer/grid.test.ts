import { describe, expect, it } from "vitest";
import { ToolError } from "../types";
import * as grid from "./grid";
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

  // Regression: widths came from the data alone, so a column of one-letter
  // values squeezed its own heading down to the type badge and the sort icon.
  it("never sizes a column narrower than its heading needs", () => {
    const widths = grid.autoColumnWidths({
      columns: ["k", "unit_price", "x".repeat(80)],
      rows: [["a", "1", "b"]],
    });
    expect(widths[0]).toBeGreaterThanOrEqual(1 * 7 + grid.HEADING_CHROME_PX);
    expect(widths[1]).toBeGreaterThanOrEqual(10 * 7 + grid.HEADING_CHROME_PX);
    // A very long name is allowed to truncate rather than take over the grid.
    expect(widths[2]).toBeLessThanOrEqual(360);
  });

  it("shares spare width among visible columns only", () => {
    const out = grid.distributeSpareWidth([100, 100, 200], [0, 2], 600);
    expect(out).toEqual([200, 100, 400]);
    // Already wide enough: unchanged, and a copy rather than the same array.
    const wide = [300, 300];
    const same = grid.distributeSpareWidth(wide, [0, 1], 500);
    expect(same).toEqual(wide);
    expect(same).not.toBe(wide);
    // Growth is capped so two tiny columns do not balloon across a wide panel.
    expect(grid.distributeSpareWidth([60, 60], [0, 1], 2000)).toEqual([150, 150]);
  });

  it("computes column offsets over the visible columns", () => {
    expect(grid.columnOffsets([100, 50, 80], [0, 2])).toEqual([0, 100, 180]);
    expect(grid.columnOffsets([], [])).toEqual([0]);
  });

  // Regression: columns were not windowed, so a 300 column file rendered
  // every cell of every visible row and scrolled at a few frames per second.
  it("windows the columns that overlap the viewport", () => {
    const widths = Array.from({ length: 300 }, () => 100);
    const visible = widths.map((_, i) => i);
    const offsets = grid.columnOffsets(widths, visible);
    expect(grid.visibleColumnWindow(offsets, 0, 1000, 3)).toEqual({ start: 0, end: 13 });
    expect(grid.visibleColumnWindow(offsets, 15000, 1000, 3)).toEqual({ start: 147, end: 163 });
    // A boundary column whose right edge sits exactly at scrollLeft is out.
    expect(grid.visibleColumnWindow(offsets, 100, 100, 0)).toEqual({ start: 1, end: 2 });
    // Scrolled past the end still renders the last columns, never nothing.
    expect(grid.visibleColumnWindow(offsets, 99999, 1000, 3)).toEqual({ start: 296, end: 300 });
    expect(grid.visibleColumnWindow([0], 0, 1000)).toEqual({ start: 0, end: 0 });
    // A zero-width viewport (not measured yet) still yields one column.
    expect(grid.visibleColumnWindow(offsets, 0, 0, 0)).toEqual({ start: 0, end: 1 });
  });
});

describe("csv-viewer grid: text encoding", () => {
  const bytes = (...values: number[]) => new Uint8Array(values);
  const ascii = (text: string) => Array.from(text, (ch) => ch.charCodeAt(0));

  // Regression: a Windows-1252 export (what a spreadsheet app on Windows
  // writes) was decoded as UTF-8, turning every accented letter into U+FFFD.
  it("falls back to Windows-1252 when the bytes are not valid UTF-8", () => {
    const latin = bytes(...ascii("id,name\r\n1,caf"), 0xe9, ...ascii("\r\n2,ni"), 0xf1, 0x6f);
    expect(grid.detectTextEncoding([latin])).toEqual({ encoding: "windows-1252", bom: false });
    const decoded = grid.decodeBytes(latin);
    expect(decoded.encoding).toBe("windows-1252");
    expect(decoded.text).toBe(
      `id,name\r\n1,caf${String.fromCharCode(0xe9)}\r\n2,ni${String.fromCharCode(0xf1)}o`,
    );
    expect(decoded.text).not.toContain(String.fromCharCode(0xfffd));
  });

  it("keeps valid UTF-8 as UTF-8, with or without a BOM", () => {
    const utf8 = bytes(...ascii("name\ncaf"), 0xc3, 0xa9);
    expect(grid.decodeBytes(utf8)).toEqual({
      text: `name\ncaf${String.fromCharCode(0xe9)}`,
      encoding: "utf-8",
      bom: false,
    });
    const withBom = bytes(0xef, 0xbb, 0xbf, ...ascii("a,b"));
    expect(grid.decodeBytes(withBom)).toEqual({ text: "a,b", encoding: "utf-8", bom: true });
  });

  it("decodes UTF-16 with a BOM and honors a forced encoding", () => {
    const utf16 = bytes(0xff, 0xfe, 0x61, 0x00, 0x2c, 0x00, 0x62, 0x00);
    expect(grid.decodeBytes(utf16)).toEqual({ text: "a,b", encoding: "utf-16le", bom: true });
    const latin = bytes(0x63, 0x61, 0x66, 0xe9);
    expect(grid.decodeBytes(latin, "windows-1252").text).toBe(`caf${String.fromCharCode(0xe9)}`);
    // Forcing UTF-8 on the same bytes is allowed and shows the damage.
    expect(grid.decodeBytes(latin, "utf-8").text).toContain(String.fromCharCode(0xfffd));
  });

  it("tolerates a sample cut through a multi-byte character", () => {
    // The euro sign is E2 82 AC. A middle slice may start or end inside it.
    expect(grid.isValidUtf8(bytes(0x82, 0xac, 0x61, 0xe2, 0x82), true)).toBe(true);
    expect(grid.isValidUtf8(bytes(0x82, 0xac, 0x61), false)).toBe(false);
    expect(grid.isValidUtf8(bytes(0x61, 0xe9, 0x62), true)).toBe(false);
    const head = bytes(...ascii("a,b\n"));
    const middle = bytes(0xac, ...ascii("1,2\n"), 0xe2);
    expect(grid.detectTextEncoding([head, middle]).encoding).toBe("utf-8");
    const badMiddle = bytes(...ascii("1,caf"), 0xe9, ...ascii("\n"));
    expect(grid.detectTextEncoding([head, badMiddle]).encoding).toBe("windows-1252");
  });

  it("rejects binary input instead of drawing a junk table", () => {
    const zip = bytes(0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00);
    expect(grid.looksBinary(zip)).toBe(true);
    expect(() => grid.decodeBytes(zip)).toThrow(ToolError);
    expect(() => grid.parseCsv(`PK${String.fromCharCode(0)}${String.fromCharCode(0)}junk`)).toThrow(
      /does not look like a text file/,
    );
    expect(grid.looksBinary(bytes(...ascii("a,b\n1,2")))).toBe(false);
  });
});

describe("csv-viewer grid: typed JSON export", () => {
  it("writes number columns as JSON numbers only when nothing is lost", () => {
    const t = parseCsv(
      "id,qty,amount,zip,note\n1,4,10.5,02134,7\n2,,1.50,90210,x\n3,-2,3,10001,\n",
    );
    const types = inferColumnTypes(t);
    expect(types).toEqual(["number", "number", "number", "number", "text"]);
    expect(JSON.parse(toJson(view(t, { types })))).toEqual([
      // amount holds 1.50 and zip holds 02134, so both whole columns stay text.
      { id: 1, qty: 4, amount: "10.5", zip: "02134", note: "7" },
      { id: 2, qty: null, amount: "1.50", zip: "90210", note: "x" },
      { id: 3, qty: -2, amount: "3", zip: "10001", note: "" },
    ]);
  });

  it("keeps every value a string when no types are given", () => {
    const t = parseCsv("id,amount\n1,10.5\n");
    expect(JSON.parse(toJson(view(t)))).toEqual([{ id: "1", amount: "10.5" }]);
  });

  it("converts only canonical numbers", () => {
    expect(grid.jsonValue("42")).toBe(42);
    expect(grid.jsonValue("-3.5")).toBe(-3.5);
    expect(grid.jsonValue("007")).toBe("007");
    expect(grid.jsonValue("1,234")).toBe("1,234");
    expect(grid.jsonValue("1e3")).toBe("1e3");
    expect(grid.jsonValue("+5")).toBe("+5");
    expect(grid.jsonValue("")).toBe("");
  });
});

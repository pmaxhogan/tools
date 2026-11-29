import { describe, expect, it } from "vitest";
import {
  LONG_VALUE_CHARS,
  filterRows,
  isLongValue,
  parseTableValue,
  recordToRows,
  rowsToJson,
  rowsToText,
  valueKind,
} from "./key-value";

describe("isLongValue", () => {
  it("treats short single line values as short", () => {
    expect(isLongValue("")).toBe(false);
    expect(isLongValue("42")).toBe(false);
    expect(isLongValue("image/png")).toBe(false);
  });

  it("switches over at exactly the documented boundary", () => {
    expect(LONG_VALUE_CHARS).toBe(60);
    expect(isLongValue("x".repeat(59))).toBe(false);
    expect(isLongValue("x".repeat(60))).toBe(false);
    expect(isLongValue("x".repeat(61))).toBe(true);
  });

  it("treats any newline as long, however short the text is", () => {
    expect(isLongValue("a\nb")).toBe(true);
    expect(isLongValue("\n")).toBe(true);
    expect(isLongValue("trailing\n")).toBe(true);
  });

  it("counts characters, not words", () => {
    expect(isLongValue("word ".repeat(11).trim())).toBe(false);
    expect(isLongValue("word ".repeat(13).trim())).toBe(true);
  });
});

describe("recordToRows", () => {
  it("returns one row per entry, in insertion order", () => {
    expect(recordToRows({ Size: "1.2 MB", Type: "image/png", Width: "800" })).toEqual([
      { key: "Size", value: "1.2 MB" },
      { key: "Type", value: "image/png" },
      { key: "Width", value: "800" },
    ]);
  });

  it("keeps insertion order even when keys look numeric", () => {
    const record: Record<string, string> = {};
    record.zulu = "last written";
    record.alpha = "written second";
    expect(recordToRows(record).map((row) => row.key)).toEqual(["zulu", "alpha"]);
  });

  it("returns an empty array for an empty record", () => {
    expect(recordToRows({})).toEqual([]);
  });

  it("never sets long, so the length test stays in charge", () => {
    const rows = recordToRows({ Blob: "x".repeat(200) });
    expect(rows[0]!.long).toBeUndefined();
  });
});

describe("rowsToText", () => {
  it("writes one key: value line per row", () => {
    expect(
      rowsToText([
        { key: "Size", value: "1.2 MB" },
        { key: "Type", value: "image/png" },
      ]),
    ).toBe("Size: 1.2 MB\nType: image/png");
  });

  it("passes multi line values straight through", () => {
    expect(rowsToText([{ key: "Body", value: "one\ntwo" }])).toBe("Body: one\ntwo");
  });

  it("returns an empty string for no rows", () => {
    expect(rowsToText([])).toBe("");
  });

  it("matches the record it came from", () => {
    const record = { A: "1", B: "2" };
    expect(rowsToText(recordToRows(record))).toBe("A: 1\nB: 2");
  });
});

describe("rowsToJson", () => {
  it("serializes the rows as one pretty printed object in row order", () => {
    const rows = recordToRows({ B: "2", A: "1" });
    expect(rowsToJson(rows)).toBe(JSON.stringify({ B: "2", A: "1" }, null, 2));
  });

  it("serializes no rows as an empty object", () => {
    expect(rowsToJson([])).toBe("{}");
  });
});

describe("filterRows", () => {
  const rows = recordToRows({ Host: "example.com", Port: "8080", Path: "/a/b" });

  it("returns every row for an empty or blank query", () => {
    expect(filterRows(rows, "")).toEqual(rows);
    expect(filterRows(rows, "   ")).toEqual(rows);
  });

  it("matches labels and values, case insensitively", () => {
    expect(filterRows(rows, "PORT").map((row) => row.key)).toEqual(["Port"]);
    expect(filterRows(rows, "example").map((row) => row.key)).toEqual(["Host"]);
  });

  it("requires every word of the query", () => {
    expect(filterRows(rows, "p 8080").map((row) => row.key)).toEqual(["Port"]);
    expect(filterRows(rows, "host 8080")).toEqual([]);
  });
});

describe("valueKind", () => {
  it("treats a whole value that is an http or https address as a link", () => {
    expect(valueKind("https://example.com/a?b=1#c")).toBe("url");
    expect(valueKind(" http://localhost:8080 ")).toBe("url");
  });

  it("never links script, data, or embedded addresses", () => {
    expect(valueKind("javascript:alert(1)")).toBe("text");
    expect(valueKind("data:text/html,hi")).toBe("text");
    expect(valueKind("see https://example.com for more")).toBe("text");
  });

  it("recognizes CSS colors", () => {
    expect(valueKind("#5B4BD6")).toBe("color");
    expect(valueKind("#fff")).toBe("color");
    expect(valueKind("rgb(91, 75, 214)")).toBe("color");
    expect(valueKind("oklch(0.5 0.2 280)")).toBe("color");
    expect(valueKind("#12345")).toBe("text");
    expect(valueKind("deadbeef")).toBe("text");
  });

  it("flags multi line values with padded columns as tables", () => {
    expect(valueKind("Vin   Vout\n3.3   2.2\n5     3.3")).toBe("table");
    expect(valueKind("Vin   Vout  note\n3.3   2.2\n5     3.3   ok")).toBe("table");
  });

  it("calls a cleanly delimited value a grid", () => {
    expect(valueKind("a\tb\n1\t2")).toBe("grid");
    expect(valueKind("0 dBm | 1 mW\n10 dBm | 10 mW")).toBe("grid");
  });

  it("leaves multi line prose as text", () => {
    expect(valueKind("first line\nsecond line\nthird line")).toBe("text");
    expect(valueKind("")).toBe("text");
  });
});

describe("parseTableValue", () => {
  it("splits tab separated lines into cells", () => {
    expect(parseTableValue("a\tb\n1\t2")).toEqual({
      header: null,
      rows: [
        ["a", "b"],
        ["1", "2"],
      ],
    });
  });

  it("splits spaced pipes and trims the cells", () => {
    expect(parseTableValue("0 dBm | 1.000 mW | 223.6 mV\n10 dBm | 10.00 mW | 707.1 mV")).toEqual({
      header: null,
      rows: [
        ["0 dBm", "1.000 mW", "223.6 mV"],
        ["10 dBm", "10.00 mW", "707.1 mV"],
      ],
    });
  });

  it("takes the row above a Markdown rule as the heading", () => {
    expect(parseTableValue("| Rail | Vout |\n| --- | --- |\n| 5 V | 3.3 V |")).toEqual({
      header: ["Rail", "Vout"],
      rows: [["5 V", "3.3 V"]],
    });
  });

  it("refuses anything that is not plainly a table", () => {
    // One line, ragged rows, a regex alternation, prose with a single pipe.
    expect(parseTableValue("a | b | c")).toBeNull();
    expect(parseTableValue("a | b\n1 | 2 | 3")).toBeNull();
    expect(parseTableValue("foo|bar\nbaz|qux")).toBeNull();
    expect(parseTableValue("cat file | grep x\nsecond line")).toBeNull();
    expect(parseTableValue("just\ntext")).toBeNull();
  });

  it("refuses a table too wide to be one", () => {
    const wide = Array.from({ length: 13 }, (_, i) => String(i)).join(" | ");
    expect(parseTableValue(`${wide}\n${wide}`)).toBeNull();
  });
});

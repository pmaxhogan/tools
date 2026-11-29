import { describe, expect, it } from "vitest";
import { chunkStatements, formatChunked, run, splitStatements, type SqlFormatOpts } from "./index";

const baseOpts: SqlFormatOpts = {
  dialect: "sql",
  keywordCase: "upper",
  tabWidth: 2,
  linesBetweenQueries: 1,
};

describe("splitStatements", () => {
  it("splits on top level semicolons and keeps each one", () => {
    expect(splitStatements("select 1; select 2;\nselect 3")).toEqual([
      "select 1;",
      " select 2;",
      "\nselect 3",
    ]);
  });

  it("ignores semicolons inside strings, quoted names, and comments", () => {
    const sql = "select ';' as a, \"x;y\", `p;q` -- c;\nfrom t /* d; */; select 2;";
    expect(splitStatements(sql)).toHaveLength(2);
  });

  it("ignores semicolons inside a dollar-quoted body", () => {
    const sql =
      "create function f() returns int as $$ begin; return 1; end; $$ language sql; select 1;";
    expect(splitStatements(sql, "postgresql")).toHaveLength(2);
  });

  it("treats # as a comment only for MySQL and MariaDB", () => {
    expect(splitStatements("select 1 # a;b\n;select 2;", "mysql")).toHaveLength(2);
    expect(splitStatements("select 1 # a;b\n;select 2;", "sql")).toHaveLength(3);
  });

  it("drops a whitespace-only tail", () => {
    expect(splitStatements("select 1;\n\n  ")).toEqual(["select 1;"]);
  });
});

describe("chunkStatements", () => {
  it("groups statements under the budget without splitting one", () => {
    expect(chunkStatements(["aaaa;", "bbbb;", "cccc;"], 10)).toEqual(["aaaa;bbbb;", "cccc;"]);
    expect(chunkStatements(["a-very-long-statement;"], 5)).toEqual(["a-very-long-statement;"]);
  });
});

describe("formatChunked", () => {
  const script = Array.from(
    { length: 300 },
    (_, i) => `select a, b from t${i} where x = ${i} and y like 'q;%';\n`,
  ).join("");

  it("matches run() on a multi statement script and reports progress", () => {
    const seen: number[] = [];
    const out = formatChunked(script, baseOpts, (p) => seen.push(p.done));
    expect(out).toBe(run(script, baseOpts));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[seen.length - 1]).toBe(seen.length);
  });

  it("honors linesBetweenQueries across chunk boundaries", () => {
    const opts = { ...baseOpts, linesBetweenQueries: 3 };
    expect(formatChunked(script, opts)).toBe(run(script, opts));
  });

  it("falls back to the whole script when a piece does not parse alone", () => {
    const body = "select 1;\n".repeat(4000);
    const sql = `${body}create procedure p() begin select 1; select 2; end;`;
    // Whatever run() decides about the whole script, chunking must agree.
    let expected: string | Error;
    try {
      expected = run(sql, baseOpts);
    } catch (e) {
      expected = e as Error;
    }
    if (expected instanceof Error) {
      expect(() => formatChunked(sql, baseOpts)).toThrow(expected.message);
    } else {
      expect(formatChunked(sql, baseOpts)).toBe(expected);
    }
  });

  it("reports the true line of a parse error", () => {
    const sql = "select 1;\n".repeat(5000) + "select * from (";
    expect(() => formatChunked(sql, baseOpts)).toThrow(/line 5001/);
  });

  it("minifies in one piece", () => {
    expect(formatChunked("select  1 ;\n select 2;", { ...baseOpts, mode: "minify" })).toBe(
      "select 1;select 2;",
    );
  });
});

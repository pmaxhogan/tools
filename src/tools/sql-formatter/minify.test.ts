import { describe, expect, it } from "vitest";
import { errorPosition, minifySql, run, type SqlFormatOpts } from "./index";

const baseOpts: SqlFormatOpts = {
  dialect: "sql",
  keywordCase: "upper",
  tabWidth: 2,
  linesBetweenQueries: 1,
};

describe("minifySql", () => {
  it("collapses whitespace and newlines to single spaces", () => {
    expect(minifySql("SELECT  id,\n       name\nFROM   users\nWHERE  id = 1;")).toBe(
      "SELECT id,name FROM users WHERE id=1;",
    );
  });

  it("removes line and block comments", () => {
    const sql = "SELECT 1 -- one\n/* two\n lines */ FROM t";
    expect(minifySql(sql)).toBe("SELECT 1 FROM t");
  });

  it("never touches the inside of a string literal", () => {
    const sql = "SELECT 'a  --  not a comment',  'it''s  /* fine */'  FROM t";
    expect(minifySql(sql)).toBe("SELECT 'a  --  not a comment','it''s  /* fine */' FROM t");
  });

  it("keeps quoted identifiers whole", () => {
    expect(minifySql('SELECT "my  col" , `other  col` FROM [my  table]')).toBe(
      'SELECT "my  col",`other  col` FROM [my  table]',
    );
  });

  it("keeps dollar-quoted bodies whole", () => {
    const sql = "CREATE FUNCTION f() AS $$\n  BEGIN  -- keep\n  END\n$$ LANGUAGE plpgsql";
    expect(minifySql(sql)).toBe(
      "CREATE FUNCTION f()AS $$\n  BEGIN  -- keep\n  END\n$$ LANGUAGE plpgsql",
    );
  });

  it("keeps the space between two operator characters", () => {
    // "- -1" must not become "--1", which would start a comment.
    expect(minifySql("SELECT 1 - -1")).toBe("SELECT 1- -1");
    expect(minifySql("SELECT a < - b")).toBe("SELECT a< -b");
  });

  it("keeps the space before a bind parameter", () => {
    expect(minifySql("WHERE id = :id AND x = ?")).toBe("WHERE id= :id AND x= ?");
  });

  it("keeps a string adjacent to a keyword apart", () => {
    expect(minifySql("SELECT 'a' AS x")).toBe("SELECT 'a' AS x");
  });

  it("returns an empty string for only comments and whitespace", () => {
    expect(minifySql("  -- nothing\n  ")).toBe("");
  });

  it("survives an unterminated string without looping", () => {
    expect(minifySql("SELECT 'abc")).toBe("SELECT 'abc");
  });
});

describe("run in minify mode", () => {
  it("minifies instead of formatting, and skips the parser", () => {
    expect(run("select  *\nfrom  (", { ...baseOpts, mode: "minify" })).toBe("select*from(");
  });

  it("still formats by default", () => {
    expect(run("select 1", baseOpts)).toBe("SELECT\n  1");
  });
});

describe("expressionWidth", () => {
  it("breaks a parenthesized list sooner at a narrow width", () => {
    const sql = "SELECT * FROM t WHERE id IN (1001, 1002, 1003, 1004, 1005, 1006)";
    const wide = run(sql, { ...baseOpts, expressionWidth: 120 });
    const narrow = run(sql, { ...baseOpts, expressionWidth: 20 });
    expect(narrow.split("\n").length).toBeGreaterThan(wide.split("\n").length);
  });
});

describe("errorPosition", () => {
  it("reads the line and column from a parse error", () => {
    let message = "";
    try {
      run("SELECT *\nFROM (", baseOpts);
    } catch (e) {
      message = (e as Error).message;
    }
    const at = errorPosition(message);
    expect(at).not.toBeNull();
    expect(at!.line).toBe(2);
    expect(at!.column).toBeGreaterThan(1);
  });

  it("returns null when the message carries no location", () => {
    expect(errorPosition("Enter a SQL query to format.")).toBeNull();
  });
});

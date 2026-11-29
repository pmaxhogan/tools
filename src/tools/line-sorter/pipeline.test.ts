import { describe, expect, it } from "vitest";
import { ToolError } from "../types";
import { run } from "./index";
import {
  checkFilterRegex,
  fromLegacyOperation,
  processLines,
  readDelimiter,
  usesRegexFilter,
} from "./pipeline";

const text = (input: string, opts = {}) => processLines(input, opts).text;

describe("processLines", () => {
  it("returns an empty result for empty input", () => {
    expect(processLines("")).toEqual({
      lines: [],
      text: "",
      stats: { input: 0, output: 0, emptyRemoved: 0, filteredOut: 0, duplicatesRemoved: 0 },
    });
  });

  it("passes input through untouched with no operations on", () => {
    expect(text("b\na\n\nb")).toBe("b\na\n\nb");
  });

  it("sorts alphabetically, naturally, and by length", () => {
    expect(text("b\na\nc", { sort: "az" })).toBe("a\nb\nc");
    expect(text("item10\nitem2\nitem1", { sort: "natural" })).toBe("item1\nitem2\nitem10");
    expect(text("ccc\na\nbb", { sort: "length" })).toBe("a\nbb\nccc");
  });

  it("reverses after sorting, or on its own", () => {
    expect(text("b\na\nc", { sort: "az", reverse: true })).toBe("c\nb\na");
    expect(text("1\n2\n3", { reverse: true })).toBe("3\n2\n1");
  });

  it("shuffles deterministically with a seed", () => {
    const input = "a\nb\nc\nd\ne\nf";
    const once = text(input, { sort: "shuffle", seed: "x" });
    expect(text(input, { sort: "shuffle", seed: "x" })).toBe(once);
    expect(once.split("\n").sort().join("\n")).toBe(input);
    expect(once).toBe(run(input, legacy("shuffle", { seed: "x" })));
  });

  it("dedupes keeping the first or the last occurrence", () => {
    const input = "a\nb\nA\na\nc";
    expect(text(input, { dedupe: "first" })).toBe("a\nb\nA\nc");
    expect(text(input, { dedupe: "last" })).toBe("b\nA\na\nc");
    expect(text(input, { dedupe: "first", caseInsensitive: true })).toBe("a\nb\nc");
    expect(text(input, { dedupe: "last", caseInsensitive: true })).toBe("b\na\nc");
  });

  it("can show only duplicated or only unique lines", () => {
    const input = "a\nb\na\nc\nb\nd";
    expect(text(input, { dedupe: "duplicates" })).toBe("a\nb");
    expect(text(input, { dedupe: "unique" })).toBe("c\nd");
  });

  it("counts what each step removed", () => {
    const { stats } = processLines(" a \n\n a\nb\nskip me\nb", {
      trim: true,
      removeEmpty: true,
      filter: "skip",
      filterMode: "drop",
      dedupe: "first",
    });
    expect(stats).toEqual({
      input: 6,
      output: 2,
      emptyRemoved: 1,
      filteredOut: 1,
      duplicatesRemoved: 2,
    });
  });

  it("filters by literal text, keeping or dropping", () => {
    const input = "error: disk\ninfo: ok\nERROR: net";
    expect(text(input, { filter: "error" })).toBe("error: disk");
    expect(text(input, { filter: "error", caseInsensitive: true })).toBe("error: disk\nERROR: net");
    expect(text(input, { filter: "error", filterMode: "drop" })).toBe("info: ok\nERROR: net");
  });

  it("filters by regex and treats a literal filter literally", () => {
    const input = "a1\nb\nc22\na.b";
    expect(text(input, { filter: "\\d+$", filterRegex: true })).toBe("a1\nc22");
    expect(text(input, { filter: "a.b" })).toBe("a.b");
    expect(text(input, { filter: "^A", filterRegex: true, caseInsensitive: true })).toBe("a1\na.b");
  });

  it("throws a ToolError for a bad regex", () => {
    expect(() => processLines("a", { filter: "(", filterRegex: true })).toThrow(ToolError);
  });

  it("adds a prefix and suffix, then numbers lines with aligned width", () => {
    expect(text("a\nb", { prefix: "- ", suffix: "," })).toBe("- a,\n- b,");
    const numbered = processLines("x\n".repeat(9) + "x", { number: true }).lines;
    expect(numbered[0]).toBe(" 1. x");
    expect(numbered[9]).toBe("10. x");
  });

  it("splits and joins on custom delimiters", () => {
    expect(text("c, a, b", { split: ",", trim: true, sort: "az", join: ", " })).toBe("a, b, c");
    expect(text("a\nb\nc", { join: "," })).toBe("a,b,c");
    expect(text("a\\tb", { split: "\\\\t" })).toBe("a\nb");
    expect(text("a\tb", { split: "\\t" })).toBe("a\nb");
  });

  it("handles CRLF input", () => {
    expect(text("b\r\na", { sort: "az" })).toBe("a\nb");
  });

  it("applies steps in the documented order", () => {
    // Trim before dedupe, dedupe before sort, sort before prefix and numbering.
    const out = text("  b\nb  \na", {
      trim: true,
      dedupe: "first",
      sort: "az",
      prefix: "> ",
      number: true,
    });
    expect(out).toBe("1. > a\n2. > b");
  });
});

function legacy(operation: string, extra: Record<string, unknown> = {}) {
  return {
    operation,
    caseInsensitive: false,
    trim: false,
    removeEmpty: false,
    seed: "",
    ...extra,
  };
}

describe("fromLegacyOperation", () => {
  const input = "pear\nApple\nitem10\nitem2\nfig\napple\nfig";

  it("reproduces every legacy operation", () => {
    for (const op of ["sort-az", "sort-natural", "sort-length", "dedupe", "reverse"]) {
      expect(text(input, fromLegacyOperation(op)), op).toBe(run(input, legacy(op)));
    }
  });

  it("maps sort-za to a reversed A to Z sort", () => {
    expect(text("a\nc\nb", fromLegacyOperation("sort-za"))).toBe(run("a\nc\nb", legacy("sort-za")));
  });

  it("returns nothing for an unknown operation", () => {
    expect(fromLegacyOperation("nope")).toEqual({});
  });
});

describe("readDelimiter", () => {
  it("reads the supported escapes and leaves other text alone", () => {
    expect(readDelimiter("\\n")).toBe("\n");
    expect(readDelimiter("\\t|")).toBe("\t|");
    expect(readDelimiter("\\\\")).toBe("\\");
    expect(readDelimiter(", ")).toBe(", ");
  });
});

describe("checkFilterRegex", () => {
  it("accepts a valid pattern and ignores a literal filter", () => {
    expect(
      checkFilterRegex({ filter: "^a+$", filterRegex: true, caseInsensitive: false }),
    ).toBeNull();
    expect(
      checkFilterRegex({ filter: "(", filterRegex: false, caseInsensitive: false }),
    ).toBeNull();
    expect(checkFilterRegex({ filter: "", filterRegex: true, caseInsensitive: false })).toBeNull();
  });

  it("returns the error for a malformed pattern without running it", () => {
    const problem = checkFilterRegex({ filter: "([a", filterRegex: true, caseInsensitive: true });
    expect(problem).toBeInstanceOf(ToolError);
    expect(problem!.code).toBe("bad-regex");
  });

  it("compiles a catastrophic pattern instantly, since compiling never matches", () => {
    const started = Date.now();
    expect(
      checkFilterRegex({ filter: "(a+)+$", filterRegex: true, caseInsensitive: false }),
    ).toBeNull();
    expect(Date.now() - started).toBeLessThan(200);
  });

  it("says when a regex filter is in play", () => {
    expect(usesRegexFilter({ filter: "a", filterRegex: true })).toBe(true);
    expect(usesRegexFilter({ filter: "", filterRegex: true })).toBe(false);
    expect(usesRegexFilter({ filter: "a", filterRegex: false })).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { ToolError } from "../types";
import { getRng, pickItems, run } from "./index";
import {
  countDuplicates,
  drawSeed,
  parseItems,
  parseWeighted,
  pickDistinct,
  pickNumbers,
  pickWeighted,
  pickWithReplacement,
  splitBySize,
  splitIntoGroups,
  weightShares,
} from "./draw";

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof ToolError) return e.code;
    throw e;
  }
  return "no-error";
}

const NAMES = ["Ada", "Grace", "Alan", "Katherine", "Linus", "Barbara", "Dennis"];

describe("parseItems", () => {
  it("trims, drops blanks, and dedupes case-insensitively keeping the first", () => {
    const text = " a \n\nB\na\nb\r\nc";
    expect(parseItems(text)).toEqual(["a", "B", "a", "b", "c"]);
    expect(parseItems(text, true)).toEqual(["a", "B", "c"]);
    expect(countDuplicates(text)).toBe(2);
  });
});

describe("parseWeighted", () => {
  it("reads the weight after the last comma or tab and defaults to 1", () => {
    expect(parseWeighted("Ada, 3\nSmith, John, 2\nSolo\nTab\t4\nHalf,0.5")).toEqual([
      { item: "Ada", weight: 3 },
      { item: "Smith, John", weight: 2 },
      { item: "Solo", weight: 1 },
      { item: "Tab", weight: 4 },
      { item: "Half", weight: 0.5 },
    ]);
  });

  it("merges repeats and drops zero weights", () => {
    expect(parseWeighted("a, 2\nA, 3\nb, 0")).toEqual([{ item: "a", weight: 5 }]);
  });

  it("shares sum to one", () => {
    const shares = weightShares(parseWeighted("a, 1\nb, 3"));
    expect(shares).toEqual([
      { item: "a", share: 0.25 },
      { item: "b", share: 0.75 },
    ]);
  });
});

describe("picks", () => {
  it("pickDistinct matches run()'s pick for the same seed", () => {
    const viaRun = run(NAMES.join("\n"), { mode: "pick", count: 3, seed: "s" });
    expect(pickDistinct(NAMES, 3, getRng("s")).join(", ")).toBe(viaRun.Picked);
    expect(pickDistinct(NAMES, 3, getRng("s"))).toEqual(pickItems(NAMES, 3, getRng("s")));
  });

  it("pickDistinct never repeats and rejects too many", () => {
    const picked = pickDistinct(NAMES, 7, getRng("x"));
    expect(new Set(picked).size).toBe(7);
    expect(code(() => pickDistinct(NAMES, 8, getRng("x")))).toBe("not-enough-items");
    expect(code(() => pickDistinct([], 1, getRng("x")))).toBe("empty-input");
    expect(code(() => pickDistinct(NAMES, 0, getRng("x")))).toBe("bad-count");
  });

  it("pickWithReplacement can exceed the list and is deterministic", () => {
    const a = pickWithReplacement(["x", "y"], 20, getRng("r"));
    expect(a).toHaveLength(20);
    expect(a).toEqual(pickWithReplacement(["x", "y"], 20, getRng("r")));
    expect(new Set(a)).toEqual(new Set(["x", "y"]));
  });

  it("weighted picks favor heavy items", () => {
    const entries = parseWeighted("heavy, 99\nlight, 1");
    const picks = pickWeighted(entries, 500, true, getRng("w"));
    const heavy = picks.filter((p) => p === "heavy").length;
    expect(heavy).toBeGreaterThan(450);
  });

  it("weighted picks without replacement are distinct and bounded", () => {
    const entries = parseWeighted("a, 5\nb, 1\nc, 1");
    const picks = pickWeighted(entries, 3, false, getRng("w"));
    expect([...picks].sort()).toEqual(["a", "b", "c"]);
    expect(code(() => pickWeighted(entries, 4, false, getRng("w")))).toBe("not-enough-items");
    expect(code(() => pickWeighted([], 1, true, getRng("w")))).toBe("empty-input");
  });
});

describe("groups", () => {
  it("splitIntoGroups balances sizes and keeps everyone", () => {
    const groups = splitIntoGroups(NAMES, 3, getRng("t"));
    expect(groups.map((g) => g.length)).toEqual([3, 2, 2]);
    expect(groups.flat().sort()).toEqual([...NAMES].sort());
    expect(code(() => splitIntoGroups(NAMES, 8, getRng("t")))).toBe("not-enough-items");
  });

  it("splitBySize evens out the last group", () => {
    const ten = Array.from({ length: 10 }, (_, i) => `p${i}`);
    expect(splitBySize(ten, 4, getRng("t")).map((g) => g.length)).toEqual([4, 3, 3]);
    expect(splitBySize(ten, 50, getRng("t"))).toHaveLength(1);
    expect(code(() => splitBySize([], 2, getRng("t")))).toBe("empty-input");
  });
});

describe("pickNumbers", () => {
  it("stays in range, accepts reversed bounds", () => {
    for (const n of pickNumbers(10, 1, 200, false, getRng("n"))) {
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(10);
    }
  });

  it("unique covers a whole small range exactly once", () => {
    const all = pickNumbers(1, 10, 10, true, getRng("n"));
    expect([...all].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("unique from a huge range does not blow up", () => {
    const some = pickNumbers(1, 1_000_000_000, 5, true, getRng("n"));
    expect(new Set(some).size).toBe(5);
  });

  it("names its errors", () => {
    expect(code(() => pickNumbers(Number.NaN, 5, 1, false, getRng("n")))).toBe("bad-range");
    expect(code(() => pickNumbers(1.2, 1.8, 1, false, getRng("n")))).toBe("bad-range");
    expect(code(() => pickNumbers(1, 3, 4, true, getRng("n")))).toBe("not-enough-items");
    expect(code(() => pickNumbers(1, 3, 0, false, getRng("n")))).toBe("bad-count");
  });
});

describe("drawSeed", () => {
  it("is blank for a blank seed, the seed first, then numbered", () => {
    expect(drawSeed("  ", 3)).toBe("");
    expect(drawSeed("abc", 1)).toBe("abc");
    expect(drawSeed("abc", 2)).toBe("abc#2");
  });
});

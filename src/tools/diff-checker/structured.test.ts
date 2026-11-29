import { describe, expect, it } from "vitest";
import { applyPatch } from "diff";
import {
  diffDocuments,
  diffInline,
  diffSemantic,
  foldRows,
  formatValue,
  hasSeparator,
  looksBinary,
  run,
  SEPARATOR,
  splitDocuments,
  unifiedDiff,
  type DiffOpts,
} from "./index";
import { ToolError } from "../types";

/*
 * The structured API the two-box page renders, plus the two input shapes
 * run() accepts. The plain text output of run() is covered in index.test.ts.
 */

function opts(overrides: Partial<DiffOpts> = {}): DiffOpts {
  return {
    mode: "lines",
    ignoreWhitespace: false,
    ignoreCase: false,
    context: 3,
    ...overrides,
  };
}

function doc(a: string, b: string): string {
  return `${a}\n${SEPARATOR}\n${b}`;
}

describe("diff-checker: run input shapes", () => {
  it("accepts [a, b] and matches the separator form", () => {
    const a = "A\nB\nC";
    const b = "A\nX\nC\nD";
    expect(run([a, b], opts())).toBe(run(doc(a, b), opts()));
  });

  it("array input may itself contain a ===== line", () => {
    const a = `Title\n${SEPARATOR}\nbody`;
    const b = `Title\n${SEPARATOR}\nbody changed`;
    const out = run([a, b], opts());
    expect(out).toContain(`  ${SEPARATOR}`);
    expect(out).toContain("- body");
    expect(out).toContain("+ body changed");
    expect(out.trim().endsWith("1 addition, 1 removal.")).toBe(true);
  });

  it("rejects an array that is not exactly two texts", () => {
    try {
      run(["only one"], opts());
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ToolError);
      expect((e as ToolError).code).toBe("bad-input");
    }
  });

  it("splitDocuments and hasSeparator handle CRLF separators", () => {
    expect(hasSeparator("a\r\n=====\r\nb")).toBe(true);
    expect(hasSeparator("a\n======\nb")).toBe(false);
    expect(splitDocuments("a\n=====\nb\n=====\nc")).toEqual(["a", "b\n=====\nc"]);
  });

  it("format=unified returns a patch, or the no-differences line", () => {
    const out = run(["A\nB\n", "A\nC\n"], opts({ format: "unified" }));
    expect(out).toBe("--- original\n+++ changed\n@@ -1,2 +1,2 @@\n A\n-B\n+C\n");
    expect(run(["A\n", "A\n"], opts({ format: "unified" }))).toBe("No differences.");
  });

  it("ignoreBlankLines reaches the plain text output", () => {
    expect(run(["a\n\nb", "a\nb"], opts())).not.toBe("No differences.");
    expect(run(["a\n\nb", "a\nb"], opts({ ignoreBlankLines: true }))).toBe("No differences.");
  });
});

describe("diff-checker: diffDocuments", () => {
  it("pairs a replaced line as a change row with line numbers", () => {
    const result = diffDocuments("keep\nold value here\nend", "keep\nnew value here\nend");
    expect(result.rows.map((r) => r.kind)).toEqual(["same", "change", "same"]);
    const change = result.rows[1];
    expect(change.leftNo).toBe(2);
    expect(change.rightNo).toBe(2);
    expect(change.left).toBe("old value here");
    expect(change.right).toBe("new value here");
    expect(result.stats).toMatchObject({
      additions: 1,
      deletions: 1,
      changed: 1,
      unchanged: 2,
      blocks: 1,
      leftLines: 3,
      rightLines: 3,
      identical: false,
    });
    expect(result.blockStarts).toEqual([1]);
  });

  it("word intraline segments rebuild each side and flag only the edit", () => {
    const { rows } = diffDocuments("the quick brown fox", "the quick red fox");
    const row = rows[0];
    expect(row.leftSegs!.map((s) => s.text).join("")).toBe("the quick brown fox");
    expect(row.rightSegs!.map((s) => s.text).join("")).toBe("the quick red fox");
    expect(row.leftSegs!.filter((s) => s.changed).map((s) => s.text)).toEqual(["brown"]);
    expect(row.rightSegs!.filter((s) => s.changed).map((s) => s.text)).toEqual(["red"]);
  });

  it("never emits two adjacent segments of the same kind", () => {
    const pairs: [string, string, "words" | "chars"][] = [
      [
        "ssl_certificate /etc/ssl/certs/api.crt;",
        "ssl_certificate /etc/ssl/certs/api-2024.crt;",
        "words",
      ],
      ["worker_processes 4;", "worker_processes 8;", "words"],
      ["the quick brown fox", "the quick red fox jumps", "words"],
      ["color: #ff0000;", "color: #ff0080;", "chars"],
      ["abcdef", "abXcdYef", "chars"],
    ];
    for (const [a, b, intraline] of pairs) {
      const { rows } = diffDocuments(a, b, { intraline });
      for (const segs of [rows[0].leftSegs!, rows[0].rightSegs!]) {
        for (let i = 1; i < segs.length; i++) {
          expect(segs[i].changed, `${a} -> ${b}`).not.toBe(segs[i - 1].changed);
        }
        expect(segs.every((s) => s.text !== "")).toBe(true);
      }
      expect(rows[0].leftSegs!.map((s) => s.text).join("")).toBe(a);
      expect(rows[0].rightSegs!.map((s) => s.text).join("")).toBe(b);
    }
    // The example row QA saw: the original side is one unchanged run.
    const { rows } = diffDocuments(pairs[0][0], pairs[0][1]);
    expect(rows[0].leftSegs).toEqual([{ text: pairs[0][0], changed: false }]);
  });

  it("character intraline narrows to the edited characters", () => {
    const { rows } = diffDocuments("color: #ff0000;", "color: #ff0080;", { intraline: "chars" });
    expect(rows[0].leftSegs!.filter((s) => s.changed).map((s) => s.text)).toEqual(["0"]);
    expect(rows[0].rightSegs!.filter((s) => s.changed).map((s) => s.text)).toEqual(["8"]);
  });

  it("skips intraline segments when asked, and for unrelated lines", () => {
    const none = diffDocuments("alpha beta", "alpha gamma", { intraline: "none" });
    expect(none.rows[0].leftSegs).toBeUndefined();
    const unrelated = diffDocuments("import os", "zzz qqq www yyy");
    expect(unrelated.rows[0].kind).toBe("change");
    expect(unrelated.rows[0].leftSegs).toBeUndefined();
  });

  it("unpaired lines in a block become remove and add rows", () => {
    const more = diffDocuments("a\nb\nc\nz", "x\nz");
    expect(more.rows.map((r) => r.kind)).toEqual(["change", "remove", "remove", "same"]);
    expect(more.rows[1]).toMatchObject({ leftNo: 2, rightNo: null, right: null });
    const fewer = diffDocuments("x\nz", "a\nb\nz");
    expect(fewer.rows.map((r) => r.kind)).toEqual(["change", "add", "same"]);
    expect(fewer.rows[1]).toMatchObject({ leftNo: null, rightNo: 2, left: null });
  });

  it("ignoreWhitespace treats indentation and spacing changes as equal", () => {
    const a = "if (x) {\n  return  1;\n}";
    const b = "if (x) {\n\treturn 1;\n}";
    expect(diffDocuments(a, b).stats.identical).toBe(false);
    expect(diffDocuments(a, b, { ignoreWhitespace: true }).stats.identical).toBe(true);
  });

  it("ignoreCase treats case changes as equal and keeps each side's spelling", () => {
    expect(diffDocuments("Hello", "hello").stats.identical).toBe(false);
    const result = diffDocuments("Hello", "hello", { ignoreCase: true });
    expect(result.stats.identical).toBe(true);
    expect(result.rows[0]).toMatchObject({ left: "Hello", right: "hello" });
    const mixed = diffDocuments("Hello World", "hello there", { ignoreCase: true });
    expect(mixed.rows[0].leftSegs!.map((s) => s.text).join("")).toBe("Hello World");
    expect(mixed.rows[0].rightSegs!.map((s) => s.text).join("")).toBe("hello there");
  });

  it("ignoreBlankLines keeps every line visible but reports no change", () => {
    const a = "one\n\ntwo\nthree";
    const b = "one\ntwo\n\n\nthree";
    expect(diffDocuments(a, b).stats.identical).toBe(false);
    const result = diffDocuments(a, b, { ignoreBlankLines: true });
    expect(result.stats.identical).toBe(true);
    expect(result.rows.every((r) => r.kind === "same")).toBe(true);
    expect(result.rows.filter((r) => r.leftNo !== null).map((r) => r.leftNo)).toEqual([1, 2, 3, 4]);
    expect(result.rows.filter((r) => r.rightNo !== null).map((r) => r.rightNo)).toEqual([
      1, 2, 3, 4, 5,
    ]);
  });

  it("ignoreBlankLines still reports real changes around blank lines", () => {
    const result = diffDocuments("one\n\ntwo", "one\nTWO\n\n", { ignoreBlankLines: true });
    expect(result.stats).toMatchObject({ additions: 1, deletions: 1, changed: 1 });
  });

  it("flags line ending and final newline differences without calling them changes", () => {
    const result = diffDocuments("a\r\nb\r\n", "a\nb");
    expect(result.stats.identical).toBe(true);
    expect(result.lineEndingsDiffer).toBe(true);
    expect(result.finalNewlineDiffers).toBe(true);
    expect(result.rows[0].left).toBe("a");
    const plain = diffDocuments("a\nb\n", "a\nb\n");
    expect(plain.lineEndingsDiffer).toBe(false);
    expect(plain.finalNewlineDiffers).toBe(false);
  });

  it("handles empty sides", () => {
    expect(diffDocuments("", "").stats).toMatchObject({ identical: true, leftLines: 0 });
    const added = diffDocuments("", "a\nb");
    expect(added.rows.map((r) => r.kind)).toEqual(["add", "add"]);
    expect(added.approximate).toBe(false);
    const removed = diffDocuments("a\nb", "");
    expect(removed.rows.map((r) => r.kind)).toEqual(["remove", "remove"]);
  });

  it("stays exact on large, mostly equal inputs", () => {
    const base = Array.from({ length: 20000 }, (_, i) => `line ${i}`);
    const edited = base.slice();
    edited[5000] = "line 5000 edited";
    edited.splice(12000, 1);
    edited.push("tail");
    const result = diffDocuments(base.join("\n"), edited.join("\n"));
    expect(result.approximate).toBe(false);
    expect(result.stats).toMatchObject({ additions: 2, deletions: 2, changed: 1, blocks: 3 });
  });

  it("accounts for every line even when the time budget is tiny", () => {
    const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join("\n");
    const b = Array.from({ length: 3000 }, (_, i) => `b${i}`).join("\n");
    const result = diffDocuments(`same\n${a}\nsame`, `same\n${b}\nsame`, { timeoutMs: 1 });
    expect(result.stats.additions).toBe(3000);
    expect(result.stats.deletions).toBe(3000);
    expect(result.rows[0].kind).toBe("same");
    expect(result.rows[result.rows.length - 1].kind).toBe("same");
  });
});

describe("diff-checker: foldRows", () => {
  const big = (edit: (lines: string[]) => void) => {
    const lines = Array.from({ length: 40 }, (_, i) => `l${i}`);
    const next = lines.slice();
    edit(next);
    return diffDocuments(lines.join("\n"), next.join("\n")).rows;
  };

  it("folds long unchanged runs, keeping context beside each change", () => {
    const rows = big((l) => {
      l[20] = "changed";
    });
    const items = foldRows(rows, 3);
    expect(items.map((i) => i.type)).toEqual(["fold", ...Array<string>(7).fill("row"), "fold"]);
    expect(items[0]).toEqual({ type: "fold", start: 0, end: 17, count: 17 });
    expect(items[8]).toEqual({ type: "fold", start: 24, end: 40, count: 16 });
  });

  it("an expanded fold is listed in full", () => {
    const rows = big((l) => {
      l[20] = "changed";
    });
    const items = foldRows(rows, 3, new Set([0]));
    expect(items.filter((i) => i.type === "fold")).toHaveLength(1);
    expect(items.filter((i) => i.type === "row")).toHaveLength(24);
  });

  it("does not fold short gaps or identical documents", () => {
    const rows = big((l) => {
      l[10] = "x";
      l[19] = "y";
    });
    const between = foldRows(rows, 3).filter(
      (i) => i.type === "fold" && i.start > 10 && i.end < 19,
    );
    expect(between).toHaveLength(0);
    const same = diffDocuments("a\nb\nc\nd\ne\nf\ng\nh", "a\nb\nc\nd\ne\nf\ng\nh").rows;
    expect(foldRows(same, 0).every((i) => i.type === "row")).toBe(true);
  });
});

describe("diff-checker: unifiedDiff", () => {
  const thirty = Array.from({ length: 30 }, (_, i) => `l${i}`).join("\n") + "\n";
  const cases: [string, string, string][] = [
    ["simple edit", "A\nB\nC\n", "A\nX\nC\nD\n"],
    ["no trailing newline on either side", "A\nB\nC", "A\nX\nC"],
    ["newline added at end", "A\nB", "A\nB\n"],
    ["newline removed at end", "A\nB\n", "A\nB"],
    ["from empty", "", "one\ntwo\n"],
    ["to empty", "one\ntwo\n", ""],
    ["two distant hunks", thirty, thirty.replace("l2\n", "L2\n").replace("l25\n", "L25\n")],
    ["contains separator lines", "x\n=====\ny\n", "x\n=====\nz\n"],
  ];

  for (const [name, a, b] of cases) {
    it(`round trips through patch: ${name}`, () => {
      const patch = unifiedDiff(a, b);
      expect(patch.startsWith("--- original\n+++ changed\n@@ ")).toBe(true);
      expect(applyPatch(a, patch)).toBe(b);
    });
  }

  it("keeps CRLF endings in the patch body", () => {
    const patch = unifiedDiff("a\r\nb\r\n", "a\nb\n");
    expect(patch).toContain("-a\r\n");
    expect(patch).toContain("+a\n");
  });

  it("returns an empty string for identical texts", () => {
    expect(unifiedDiff("same\n", "same\n")).toBe("");
  });

  it("honors context and file names, and splits distant changes into hunks", () => {
    const b = thirty.replace("l2\n", "L2\n").replace("l25\n", "L25\n");
    const patch = unifiedDiff(thirty, b, { context: 1, fromName: "a.txt", toName: "b.txt" });
    expect(patch.startsWith("--- a.txt\n+++ b.txt\n")).toBe(true);
    expect(patch.match(/^@@ /gm)).toHaveLength(2);
    expect(patch).toContain("@@ -2,3 +2,3 @@\n l1\n-l2\n+L2\n l3\n");
    expect(applyPatch(thirty, patch)).toBe(b);
    const zero = unifiedDiff(thirty, b, { context: 0 });
    expect(zero).toContain("@@ -3,1 +3,1 @@\n-l2\n+L2\n");
  });

  it("marks a missing final newline", () => {
    expect(unifiedDiff("A\nB", "A\nB\n")).toBe(
      "--- original\n+++ changed\n@@ -1,2 +1,2 @@\n A\n-B\n\\ No newline at end of file\n+B\n",
    );
  });
});

describe("diff-checker: diffInline and diffSemantic", () => {
  it("diffInline returns ordered parts that rebuild both texts", () => {
    const a = "The quick brown fox";
    const b = "The quick red fox jumps";
    const result = diffInline(a, b, "words");
    expect(result.identical).toBe(false);
    const join = (skip: string) =>
      result.parts
        .filter((p) => p.kind !== skip)
        .map((p) => p.text)
        .join("");
    expect(join("add")).toBe(a);
    expect(join("remove")).toBe(b);
    expect(result.additions).toBeGreaterThan(0);
    expect(result.deletions).toBeGreaterThan(0);
  });

  it("diffInline honors ignoreCase and reports identical", () => {
    expect(diffInline("ABC", "abc", "chars").identical).toBe(false);
    expect(diffInline("ABC", "abc", "chars", { ignoreCase: true }).identical).toBe(true);
  });

  it("diffSemantic lists entries with before and after values", () => {
    const entries = diffSemantic('{"a":1,"b":[1,2],"c":true}', '{"a":2,"b":[1],"d":null}', "json");
    expect(entries).toEqual([
      { kind: "changed", path: "a", before: 1, after: 2 },
      { kind: "removed", path: "b[1]", before: 2 },
      { kind: "removed", path: "c", before: true },
      { kind: "added", path: "d", after: null },
    ]);
    expect(diffSemantic("a: 1\nb: 2", "b: 2\na: 1", "yaml")).toEqual([]);
    expect(formatValue(undefined)).toBe("undefined");
    expect(formatValue({ x: 1 })).toBe('{"x":1}');
  });
});

describe("diff-checker: looksBinary", () => {
  const R = String.fromCharCode(0xfffd);
  it("flags NUL bytes and heavy replacement characters, not ordinary text", () => {
    const nul = String.fromCharCode(0);
    expect(looksBinary(`${nul}${String.fromCharCode(1, 2)}${R}${R}${nul}\nA${nul}`)).toBe(true);
    expect(looksBinary(`plain text with one ${nul} byte`)).toBe(true);
    expect(looksBinary(`${R}${R}${R}ab`)).toBe(true);
    expect(looksBinary("")).toBe(false);
    expect(looksBinary("plain text\nwith lines\n")).toBe(false);
    const accents = String.fromCodePoint(0xe9, 0x20, 0x4e2d, 0x6587, 0x20, 0x1f600);
    expect(looksBinary(`caf${accents} one stray ${R} in a long enough line`)).toBe(false);
  });
});

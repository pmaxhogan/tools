import { describe, expect, it } from "vitest";
import { ToolError } from "../types";
import { countText, run } from "./index";

const BASE = {
  units: "paragraphs",
  count: 3,
  variant: "classic",
  startWithLorem: true,
  format: "plain",
};

describe("lorem-ipsum extras", () => {
  it("characters gives exactly the requested length, or one less on a space", () => {
    for (const count of [1, 20, 160, 1000]) {
      const out = run("seed", { ...BASE, units: "characters", count });
      expect(out.length).toBeLessThanOrEqual(count);
      expect(out.length).toBeGreaterThanOrEqual(count - 1);
    }
  });

  it("characters is deterministic and honors the opener switch", () => {
    const opts = { ...BASE, units: "characters", count: 80 };
    expect(run("s", opts)).toBe(run("s", opts));
    expect(run("s", opts).startsWith("Lorem ipsum")).toBe(true);
    expect(run("s", { ...opts, startWithLorem: false }).startsWith("Lorem ipsum")).toBe(false);
  });

  it("characters allows a large count and rejects one past the ceiling", () => {
    expect(run("s", { ...BASE, units: "characters", count: 50_000 }).length).toBeGreaterThan(
      49_990,
    );
    expect(() => run("s", { ...BASE, units: "characters", count: 100_001 })).toThrowError(
      ToolError,
    );
    expect(() => run("s", { ...BASE, count: 2001 })).toThrowError(ToolError);
  });

  it("html-list wraps each paragraph in a list item", () => {
    const out = run("s", { ...BASE, format: "html-list" });
    expect(out.startsWith("<ul>")).toBe(true);
    expect(out.endsWith("</ul>")).toBe(true);
    expect(out.match(/<li>/g)).toHaveLength(3);
  });

  it("html-headings adds a heading per paragraph without changing the body", () => {
    const plain = run("s", BASE).split(/\n\n/);
    const out = run("s", { ...BASE, format: "html-headings" });
    expect(out.match(/<h2>[A-Z][^<]*<\/h2>/g)).toHaveLength(3);
    const bodies = [...out.matchAll(/<p>([^<]*)<\/p>/g)].map((m) => m[1]);
    expect(bodies).toEqual(plain);
  });

  it("countText ignores tags and counts each unit", () => {
    expect(countText("")).toEqual({ paragraphs: 0, sentences: 0, words: 0, characters: 0 });
    expect(countText("<p>One two. Three!</p>\n<p>Four?</p>")).toEqual({
      paragraphs: 2,
      sentences: 3,
      words: 4,
      characters: 21,
    });
    const text = run("s", { ...BASE, units: "words", count: 12 });
    expect(countText(text).words).toBe(12);
  });
});

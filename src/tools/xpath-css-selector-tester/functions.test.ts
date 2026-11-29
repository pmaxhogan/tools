import { describe, expect, it } from "vitest";
import { explainSelector } from "./index";

describe("explainSelector with XPath functions", () => {
  it("explains count() as a count, not an element", () => {
    const parts = explainSelector("count(//li)", "xpath");
    expect(parts[0]).toEqual({
      source: "count()",
      description: "Counts the nodes matched by //li.",
    });
    expect(parts.map((p) => p.description).join(" ")).not.toContain("<count");
    expect(parts.some((p) => p.description.includes("<li>"))).toBe(true);
  });

  it("names an unknown function instead of inventing an element", () => {
    const parts = explainSelector("concat(//a, //b)", "xpath");
    expect(parts).toHaveLength(1);
    expect(parts[0]!.description).toContain("concat()");
  });

  it("still reads a path that merely ends in text()", () => {
    const parts = explainSelector("//p/text()", "xpath");
    expect(parts.some((p) => p.description.startsWith("The text inside it"))).toBe(true);
  });

  it("does not treat two calls joined by an operator as one call", () => {
    const parts = explainSelector("count(//a) + count(//b)", "xpath");
    expect(parts[0]!.source).not.toBe("count()");
  });
});

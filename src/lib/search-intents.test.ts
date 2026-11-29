import { describe, expect, it } from "vitest";
import { tools } from "@/tools/registry";
import { searchTools, type SearchTool } from "./search";
import { intentSlugs, SEARCH_INTENTS } from "./search-synonyms";

/**
 * Ranking checks against the LIVE registry, unlike search.test.ts, which uses
 * fixtures on purpose. These are the queries a live audit found landing on the
 * wrong tool, so they have to be asserted against the metadata that really
 * ships: a keyword added to some unrelated meta is exactly how they regress.
 */
const index: SearchTool[] = tools.map((t) => ({
  slug: t.slug,
  name: t.name,
  description: t.description,
  category: t.category,
  keywords: t.keywords,
  searchTerms: t.searchTerms,
}));

const top = (query: string, count = 1): string[] =>
  searchTools(index, query)
    .slice(0, count)
    .map((result) => result.tool.slug);

describe("curated intents", () => {
  it("only names tools that exist", () => {
    const slugs = new Set(tools.map((t) => t.slug));
    for (const [key, list] of Object.entries(SEARCH_INTENTS)) {
      for (const slug of list) expect(slugs.has(slug), `${key} -> ${slug}`).toBe(true);
    }
  });

  it("uses single spaced lowercase keys", () => {
    for (const key of Object.keys(SEARCH_INTENTS)) {
      expect(key).toBe(key.toLowerCase().trim().split(/\s+/).join(" "));
    }
  });

  it("applies when every word of a key is a query token, in any order", () => {
    expect(intentSlugs(["resize"])).toEqual(["image-toolbox"]);
    expect(intentSlugs(["convert", "jpg", "to", "png"])).toEqual(["image-toolbox"]);
    expect(intentSlugs(["compress"])).toEqual([]);
    expect(intentSlugs([])).toEqual([]);
  });

  it("never matches a key inside a longer word", () => {
    expect(intentSlugs(["zip"])).toEqual([]);
    expect(intentSlugs(["resized"])).toEqual([]);
  });
});

describe("ranking on the real registry", () => {
  it.each([
    ["resize", "image-toolbox"],
    ["resize image", "image-toolbox"],
    ["compress image", "image-toolbox"],
    ["convert png to jpg", "image-toolbox"],
    ["timestamp", "epoch-converter"],
    ["yaml", "data-format-converter"],
    ["url encode", "escape-unescape"],
    ["ip", "subnet-calculator"],
    ["subnet", "subnet-calculator"],
    ["ohm", "ohms-law-calculator"],
    ["word count", "character-counter"],
    ["json", "json-formatter"],
    ["regex", "regex-tester"],
    ["diff", "diff-checker"],
  ])("%s lands on %s", (query, slug) => {
    expect(top(query)).toEqual([slug]);
  });

  it("keeps the other half of an intent near the top", () => {
    expect(top("timestamp", 2)).toContain("discord-timestamp");
    expect(top("url encode", 2)).toContain("url-parser");
    expect(top("ip", 2)).toContain("dns-lookup");
  });

  it.each(["base64", "b64", "base 64", "Base64"])("%s lands on Escape / Unescape", (query) => {
    expect(top(query)).toEqual(["escape-unescape"]);
  });

  it("never offers Lorem Ipsum for ip", () => {
    for (const query of ["ip", "ip address", "IP"]) {
      const slugs = searchTools(index, query).map((result) => result.tool.slug);
      expect(slugs, query).not.toContain("lorem-ipsum-generator");
    }
  });

  it("still finds a tool from the first letters of its name", () => {
    expect(top("qr", 3)).toContain("qr-code-generator");
    expect(top("lo", 5)).toContain("lorem-ipsum-generator");
  });

  it("keeps Lorem Ipsum for a query on its way to its name", () => {
    expect(top("lorem ip", 3)).toContain("lorem-ipsum-generator");
  });

  it("leads with the IP tools for ip", () => {
    expect(top("ip", 2)).toEqual(["subnet-calculator", "dns-lookup"]);
  });

  it("does not let a short synonym prefix match an unrelated name", () => {
    // "subnet" expands to "ip", which used to prefix match "Ipsum".
    const slugs = searchTools(index, "subnet").map((result) => result.tool.slug);
    expect(slugs).not.toContain("lorem-ipsum-generator");
  });

  it("puts a real markdown tool first for markdown", () => {
    expect(["html-to-markdown", "markdown-table-editor"]).toContain(top("markdown")[0]);
  });
});

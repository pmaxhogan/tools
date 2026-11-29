import { describe, expect, it } from "vitest";
import { parseHar, summarize } from "./index";
import { sampleHar } from "./sample";

describe("sampleHar", () => {
  it("is a capture the viewer itself can read", () => {
    const model = parseHar(sampleHar());
    expect(model.entries).toHaveLength(8);
    expect(model.entries.map((e) => e.response.status)).toContain(404);
    expect(model.entries.map((e) => e.response.status)).toContain(301);
    expect(() => summarize(model.entries)).not.toThrow();
  });

  it("is deterministic and only names example.com", () => {
    expect(sampleHar()).toBe(sampleHar());
    const urls = [...sampleHar().matchAll(/"url": "([^"]+)"/g)].map((m) => m[1]);
    expect(urls.every((u) => u!.startsWith("https://www.example.com/"))).toBe(true);
  });
});

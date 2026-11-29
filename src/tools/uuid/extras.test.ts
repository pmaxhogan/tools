import { describe, expect, it } from "vitest";
import {
  MAX,
  NAMESPACES,
  NIL,
  formatUuid,
  generate,
  inspect,
  normalize,
  run,
  v1,
  v3,
  v5,
  v6,
  v7,
  v7Batch,
} from "./index";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const base = { version: "v4", count: 1, uppercase: false };

describe("uuid extras", () => {
  it("matches the RFC 9562 name-based test vectors", () => {
    expect(v3(NAMESPACES.dns!, "www.example.com")).toBe("5df41881-3aed-3515-88a7-2f4a814cf09e");
    expect(v5(NAMESPACES.dns!, "www.example.com")).toBe("2ed6657d-e927-568b-95e1-2665a8aea6a2");
  });

  it("generates name-based UUIDs through run(), once, whatever the count", () => {
    const out = run(undefined, {
      ...base,
      version: "v5",
      count: 9,
      namespace: "dns",
      name: "www.example.com",
    });
    expect(out).toBe("2ed6657d-e927-568b-95e1-2665a8aea6a2");
  });

  it("accepts a custom namespace and rejects a bad one or an empty name", () => {
    const custom = { ...base, version: "v5", namespace: "custom", name: "x" };
    expect(
      run(undefined, { ...custom, customNamespace: `{${NAMESPACES.url!.toUpperCase()}}` }),
    ).toBe(v5(NAMESPACES.url!, "x"));
    expect(() => run(undefined, { ...custom, customNamespace: "nope" })).toThrowError(
      /not a valid UUID/,
    );
    // An empty name is valid: it hashes the namespace alone.
    expect(run(undefined, { ...base, version: "v5", namespace: "dns", name: "" })).toBe(
      "4ebd0208-8328-5d69-8c44-ec50939c0967",
    );
    expect(() =>
      run(undefined, { ...base, version: "v3", namespace: "bogus", name: "a" }),
    ).toThrowError(/Unknown namespace/);
  });

  it("round trips the timestamp through v1, v6 and v7", () => {
    const now = 1754521200123;
    for (const [uuid, version] of [
      [v1(now), "1"],
      [v6(now), "6"],
      [v7(now), "7"],
    ] as const) {
      expect(uuid).toMatch(UUID_RE);
      expect(uuid[14]).toBe(version);
      const info = inspect(uuid);
      expect(info["Unix milliseconds"]).toBe(String(now));
      expect(info.Timestamp).toBe(new Date(now).toISOString());
      expect(info.Variant).toBe("RFC 9562 (10xx)");
    }
  });

  it("decodes the RFC 9562 v1 and v6 examples", () => {
    expect(inspect("C232AB00-9414-11EC-B3C8-9F6BDECED846").Timestamp).toBe(
      "2022-02-22T19:22:22.000Z",
    );
    expect(inspect("1EC9414C-232A-6B00-B3C8-9F6BDECED846").Timestamp).toBe(
      "2022-02-22T19:22:22.000Z",
    );
    expect(inspect("017F22E2-79B0-7CC3-98C4-DC0C0C07398F").Timestamp).toBe(
      "2022-02-22T19:22:22.000Z",
    );
  });

  it("sorts v6 by time and marks time-based nodes as random", () => {
    expect(v6(1000) < v6(2000)).toBe(true);
    expect(inspect(v1(5)).Node).toContain("random");
  });

  it("orders a v1 batch within one millisecond", () => {
    const out = generate({ ...base, version: "v1", count: 3 }, 1754521200123);
    const low = out.map((u) => Number.parseInt(u.slice(0, 8), 16));
    expect(low[1]! - low[0]!).toBe(1);
    expect(low[2]! - low[1]!).toBe(1);
  });

  it("keeps a v7 batch in order within one millisecond", () => {
    for (let round = 0; round < 20; round++) {
      const out = v7Batch(1000, 1754521200123);
      expect([...out].sort()).toEqual(out);
      expect(new Set(out).size).toBe(1000);
      for (const u of out) expect(u[14]).toBe("7");
    }
    expect(generate({ ...base, version: "v7", count: 50 })).toHaveLength(50);
  });

  it("moves the v7 timestamp on when the counter runs out, staying ordered", () => {
    const now = 1754521200123;
    const out = v7Batch(5000, now);
    expect([...out].sort()).toEqual(out);
    expect(inspect(out[0]!)["Unix milliseconds"]).toBe(String(now));
    expect(Number(inspect(out[4999]!)["Unix milliseconds"])).toBeGreaterThan(now);
  });

  it("generates nil and max", () => {
    expect(run(undefined, { ...base, version: "nil" })).toBe(NIL);
    expect(run(undefined, { ...base, version: "max", count: 2 })).toBe(`${MAX}\n${MAX}`);
    expect(inspect(NIL).Kind).toContain("Nil");
    expect(inspect(MAX).Kind).toContain("Max");
  });

  it("applies the format toggles", () => {
    const u = "2ed6657d-e927-568b-95e1-2665a8aea6a2";
    expect(formatUuid(u, { hyphens: false })).toBe("2ed6657de927568b95e12665a8aea6a2");
    expect(formatUuid(u, { uppercase: true, braces: true })).toBe(`{${u.toUpperCase()}}`);
    expect(formatUuid(u, { urn: true })).toBe(`urn:uuid:${u}`);
    expect(formatUuid(u, {})).toBe(u);
  });

  it("normalizes every common spelling and rejects junk", () => {
    const h = "2ed6657de927568b95e12665a8aea6a2";
    expect(normalize("urn:uuid:2ED6657D-E927-568B-95E1-2665A8AEA6A2")).toBe(h);
    expect(normalize(` {${h}} `)).toBe(h);
    expect(normalize("2ed6657d-e927-568b-95e1")).toBeNull();
    expect(normalize("2ed6-657de927568b95e12665a8aea6a2")).toBeNull();
    expect(() => inspect("hello")).toThrowError(/not a UUID/);
  });

  it("reports the version and variant of a v4 and a Microsoft variant", () => {
    const info = inspect(run(undefined, base));
    expect(info.Version).toBe("4 (Random)");
    expect(inspect("00000000-0000-4000-c000-000000000000").Variant).toContain("Microsoft");
    expect(inspect("00000000-0000-4000-c000-000000000000").Version).toBeUndefined();
  });
});

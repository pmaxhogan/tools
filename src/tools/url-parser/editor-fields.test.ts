import { describe, expect, it } from "vitest";
import {
  buildQuery,
  encodeUserinfo,
  findProblems,
  joinUrl,
  parseBatch,
  parseQuery,
  readHostInput,
  safeDecode,
  sanitizePath,
  sanitizeScheme,
  splitUrl,
} from "./editor";

function parts(url: string) {
  const split = splitUrl(url);
  if (!split) throw new Error(`did not split: ${url}`);
  return split.parts;
}

describe("field input (live QA regressions)", () => {
  it("writes a password with reserved characters so it reads back the same", () => {
    const p = parts("https://shop.example.com/x?q=1");
    const url = joinUrl({
      ...p,
      username: encodeUserinfo("bob smith"),
      password: encodeUserinfo("p@ss:w/rd"),
    });
    expect(url).toBe("https://bob%20smith:p%40ss%3Aw%2Frd@shop.example.com/x?q=1");
    const again = parts(url);
    expect(again.host).toBe("shop.example.com");
    expect(safeDecode(again.username)).toBe("bob smith");
    expect(safeDecode(again.password)).toBe("p@ss:w/rd");
  });

  it("keeps a question mark or hash typed into the path inside the path", () => {
    const p = parts("https://shop.example.com/a?q=1#reviews");
    const again = parts(joinUrl({ ...p, path: sanitizePath("/a b/c?d#e") }));
    expect(again.path).toBe("/a b/c%3Fd%23e");
    expect(again.query).toBe("q=1");
    expect(again.fragment).toBe("reviews");
  });

  it("reads a port typed or pasted into the host field", () => {
    expect(readHostInput("api.example.org.uk")).toEqual({
      host: "api.example.org.uk",
      wantsPort: false,
    });
    expect(readHostInput("api.example.org.uk:")).toEqual({
      host: "api.example.org.uk",
      wantsPort: true,
    });
    expect(readHostInput("api.example.org:81")).toEqual({
      host: "api.example.org",
      port: "81",
      wantsPort: false,
    });
    expect(readHostInput("user@exa mple.com/x?y#z")).toEqual({
      host: "userexample.comxyz",
      wantsPort: false,
    });
  });

  it("leaves the colons of an IPv6 literal alone", () => {
    expect(readHostInput("[2001:db8::1]")).toEqual({ host: "[2001:db8::1]", wantsPort: false });
    expect(readHostInput("[2001:db8::1]:8080")).toEqual({
      host: "[2001:db8::1]",
      port: "8080",
      wantsPort: false,
    });
    expect(readHostInput("[2001:db8:")).toEqual({ host: "[2001:db8:", wantsPort: false });
  });

  it("strips what a scheme cannot hold", () => {
    expect(sanitizeScheme("ht tp:s//")).toBe("https");
  });

  it("keeps the scheme as typed", () => {
    const url = "HTTPS://Example.COM:443/A/../b/./c?";
    expect(joinUrl(parts(url))).toBe(url);
  });

  it("keeps a row emptied mid edit, and drops it otherwise", () => {
    const rows = parseQuery("a=1&flag&b=2");
    rows[1] = { ...rows[1], key: "", hasEquals: true };
    expect(buildQuery(rows, true)).toBe("a=1&=&b=2");
    expect(parseQuery("a=1&=&b=2")).toHaveLength(3);
    expect(buildQuery(rows)).toBe("a=1&b=2");
  });

  it("flags an unbalanced IPv6 bracket", () => {
    const messages = findProblems(parts("http://[::1/x")).map((p) => p.message);
    expect(messages.some((m) => m.includes("bracket"))).toBe(true);
    expect(findProblems(parts("http://[::1]/x")).some((p) => p.message.includes("bracket"))).toBe(
      false,
    );
  });
});

describe("batch (live QA regressions)", () => {
  it("rejects a line that is not a URL", () => {
    const rows = parseBatch("not a url\nexample.com/a\nhttp://[::1]:8080/x\n/rel");
    expect(rows.map((r) => r.ok)).toEqual([false, true, true, false]);
    expect(rows[0].clean).toBe("");
  });

  it("leaves the port empty when the URL has none", () => {
    const rows = parseBatch("https://a.example/\nhttps://a.example:443/");
    expect(rows.map((r) => r.port)).toEqual(["", "443"]);
  });
});

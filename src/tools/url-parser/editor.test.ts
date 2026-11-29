import { describe, expect, it } from "vitest";
import {
  batchToCsv,
  buildQuery,
  defaultPort,
  detectNested,
  encodeParam,
  findProblems,
  hostToUnicode,
  isPlausibleHost,
  isTrackingParam,
  joinUrl,
  moveParam,
  newParam,
  parseBatch,
  parseQuery,
  pathSegments,
  setPathSegment,
  sortParams,
  splitUrl,
  stripTracking,
  toCurl,
  toJavaScript,
  toJson,
} from "./editor";

function parts(url: string) {
  const split = splitUrl(url);
  if (!split) throw new Error(`did not split: ${url}`);
  return split.parts;
}

describe("splitUrl and joinUrl", () => {
  it("splits every part of a full URL", () => {
    const p = parts("https://user:pw@shop.example.com:8443/a/b%20c?q=1&q=2#top");
    expect(p).toMatchObject({
      scheme: "https",
      username: "user",
      password: "pw",
      host: "shop.example.com",
      port: "8443",
      path: "/a/b%20c",
      query: "q=1&q=2",
      fragment: "top",
    });
  });

  it("round trips unusual URLs byte for byte", () => {
    const urls = [
      "https://example.com",
      "https://example.com/",
      "https://example.com/?",
      "https://example.com/#",
      "https://example.com/a?b=c+d&e=%7Bx%7D&flag&empty=#frag%20ment",
      "http://[2001:db8::1]:8080/path",
      "http://[::1]/",
      "mailto:someone@example.com?subject=hi",
      "ftp://anon@files.example.org/pub/",
      "file:///C:/Users/me/a.txt",
    ];
    for (const url of urls) expect(joinUrl(parts(url))).toBe(url);
  });

  it("assumes https for a bare domain and for host:port", () => {
    const bare = splitUrl("example.com/path?x=1");
    expect(bare?.assumedScheme).toBe(true);
    expect(bare?.parts.host).toBe("example.com");
    const hp = splitUrl("localhost:3000/api");
    expect(hp?.assumedScheme).toBe(true);
    expect(hp?.parts).toMatchObject({ host: "localhost", port: "3000", path: "/api" });
  });

  it("keeps an IPv6 host with no port intact", () => {
    expect(parts("http://[2001:db8::1]/x")).toMatchObject({ host: "[2001:db8::1]", port: "" });
  });

  it("returns null for empty input", () => {
    expect(splitUrl("   ")).toBeNull();
  });

  it("adds the slash a path needs after a host", () => {
    const p = parts("https://example.com");
    expect(joinUrl({ ...p, path: "docs" })).toBe("https://example.com/docs");
  });

  it("knows default ports", () => {
    expect(defaultPort("https")).toBe("443");
    expect(defaultPort("gopher")).toBe("");
  });
});

describe("query table", () => {
  it("parses decoded keys and values and keeps duplicates in order", () => {
    const rows = parseQuery("q=a+b&tag=x&tag=y&flag&n=%C3%A9");
    expect(rows.map((r) => [r.key, r.value])).toEqual([
      ["q", "a b"],
      ["tag", "x"],
      ["tag", "y"],
      ["flag", ""],
      ["n", String.fromCodePoint(0xe9)],
    ]);
    expect(rows[3].hasEquals).toBe(false);
  });

  it("rebuilds an untouched query byte for byte", () => {
    const q = "q=a+b&tag=x&flag&e=%7bx%7d&empty=";
    expect(buildQuery(parseQuery(q))).toBe(q);
  });

  it("encodes only the rows that were edited", () => {
    const rows = parseQuery("q=a+b&keep=c+d");
    rows[0] = { ...rows[0], value: "x y&z" };
    expect(buildQuery(rows)).toBe("q=x%20y%26z&keep=c+d");
  });

  it("drops blank rows and encodes new ones", () => {
    expect(buildQuery([newParam(), newParam("a b", "1=2")])).toBe("a%20b=1%3D2");
    expect(encodeParam(newParam("k"))).toBe("k=");
  });

  it("survives a malformed escape", () => {
    expect(parseQuery("a=%zz")[0].value).toBe("%zz");
    expect(buildQuery(parseQuery("a=%zz"))).toBe("a=%zz");
  });

  it("sorts stably by key", () => {
    const sorted = sortParams(parseQuery("b=1&a=2&b=0&a=1"));
    expect(sorted.map((r) => `${r.key}=${r.value}`)).toEqual(["a=2", "a=1", "b=1", "b=0"]);
  });

  it("moves rows and ignores out of range moves", () => {
    const rows = parseQuery("a=1&b=2&c=3");
    expect(moveParam(rows, 2, 0).map((r) => r.key)).toEqual(["c", "a", "b"]);
    expect(moveParam(rows, 0, 9).map((r) => r.key)).toEqual(["a", "b", "c"]);
  });

  it("strips tracking parameters and reports them", () => {
    const { kept, removed } = stripTracking(
      parseQuery("id=7&utm_source=news&UTM_Medium=email&fbclid=abc&gclid=x&page=2"),
    );
    expect(kept.map((r) => r.key)).toEqual(["id", "page"]);
    expect(removed).toHaveLength(4);
    expect(isTrackingParam("utm_anything")).toBe(true);
    expect(isTrackingParam("ref")).toBe(false);
  });
});

describe("path segments", () => {
  it("decodes segments", () => {
    expect(pathSegments("/a/b%20c/")).toEqual(["a", "b c", ""]);
    expect(pathSegments("/")).toEqual([]);
  });

  it("replaces one segment and leaves the rest alone", () => {
    expect(setPathSegment("/a%2Fx/b/c", 1, "new one")).toBe("/a%2Fx/new%20one/c");
    expect(setPathSegment("/a", 4, "x")).toBe("/a");
  });
});

describe("detectNested", () => {
  it("spots a URL, JSON, and base64 text", () => {
    expect(detectNested("https://example.com/next?a=1")?.kind).toBe("url");
    expect(detectNested('{"a":[1,2]}')).toEqual({
      kind: "json",
      text: '{\n  "a": [\n    1,\n    2\n  ]\n}',
    });
    expect(detectNested("eyJ1c2VyIjoiYWxpY2UifQ==")).toEqual({
      kind: "base64",
      text: '{"user":"alice"}',
    });
    expect(detectNested("eyJ1c2VyIjoiYWxpY2UifQ")).toEqual({
      kind: "base64",
      text: '{"user":"alice"}',
    });
  });

  it("leaves ordinary values alone", () => {
    expect(detectNested("newsletter")).toBeNull();
    expect(detectNested("running shoes")).toBeNull();
    expect(detectNested("{not json}")).toBeNull();
    expect(detectNested("1234567890123456")).toBeNull();
  });
});

describe("hosts", () => {
  it("decodes punycode labels", () => {
    expect(hostToUnicode("xn--mnchen-3ya.de")).toBe(`m${String.fromCodePoint(0xfc)}nchen.de`);
    expect(hostToUnicode("xn--bcher-kva.example")).toBe(
      `b${String.fromCodePoint(0xfc)}cher.example`,
    );
    expect(hostToUnicode("example.com")).toBe("example.com");
  });
});

describe("findProblems", () => {
  const messages = (url: string) => findProblems(parts(url)).map((p) => p.message);

  it("is quiet for a clean URL", () => {
    expect(findProblems(parts("https://example.com/a?b=c#d"))).toEqual([]);
  });

  it("flags credentials, bad escapes, spaces, and mixed space encodings", () => {
    expect(messages("https://paypal.com@evil.example/")[0]).toMatch(/evil\.example/);
    expect(messages("https://example.com/100%").some((m) => m.includes("%25"))).toBe(true);
    expect(messages("https://example.com/a b").some((m) => m.includes("%20"))).toBe(true);
    expect(messages("https://example.com/?a=b+c&d=e%20f").some((m) => m.includes("both"))).toBe(
      true,
    );
  });

  it("flags punycode hosts, double encoding, and redundant ports", () => {
    expect(messages("https://xn--mnchen-3ya.de/").some((m) => m.includes("punycode"))).toBe(true);
    expect(messages("https://example.com/?a=%2520").some((m) => m.includes("double"))).toBe(true);
    expect(messages("https://example.com:443/").some((m) => m.includes("default"))).toBe(true);
    expect(messages("https://example.com:70000/").some((m) => m.includes("65535"))).toBe(true);
  });
});

describe("snippets", () => {
  const p = parts("https://example.com/s?q=it's+ok&n=1#top");
  const rows = parseQuery(p.query);

  it("quotes for curl", () => {
    expect(toCurl("https://example.com/?q=it's")).toBe("curl 'https://example.com/?q=it'\\''s'");
  });

  it("writes a JavaScript builder", () => {
    expect(toJavaScript(p, rows)).toBe(
      [
        'const url = new URL("https://example.com/s");',
        'url.searchParams.append("q", "it\'s ok");',
        'url.searchParams.append("n", "1");',
        'url.hash = "top";',
        "console.log(url.href);",
      ].join("\n"),
    );
  });

  it("writes JSON with ordered pairs and the default port", () => {
    const json = JSON.parse(toJson(p, rows));
    expect(json.port).toBe("443");
    expect(json.segments).toEqual(["s"]);
    expect(json.query).toEqual([
      { key: "q", value: "it's ok" },
      { key: "n", value: "1" },
    ]);
  });
});

describe("batch", () => {
  it("parses one URL per line and cleans tracking", () => {
    const rows = parseBatch("https://a.example/x?utm_source=n&id=1\n\nb.example:8080/y#z\n");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      host: "a.example",
      params: 2,
      tracking: 1,
      clean: "https://a.example/x?id=1",
    });
    expect(rows[1]).toMatchObject({
      scheme: "https",
      host: "b.example",
      port: "8080",
      fragment: "z",
    });
  });

  it("exports CSV with quoting", () => {
    const csv = batchToCsv(parseBatch('https://a.example/?q="x",y'));
    expect(csv.split("\n")).toHaveLength(2);
    expect(csv).toContain('"https://a.example/?q=""x"",y"');
  });
});

describe("implausible hosts", () => {
  it("flags a host that could not be real", () => {
    const split = splitUrl("not a url");
    expect(split).not.toBeNull();
    const messages = findProblems(split!.parts).map((problem) => problem.message);
    expect(messages[0]).toMatch(/not a valid host name/);
  });

  it("accepts ordinary, internationalized and IPv6 hosts", () => {
    for (const host of [
      "example.com",
      "localhost",
      "192.168.1.5",
      "[::1]",
      "xn--caf-dma.example",
    ]) {
      expect(isPlausibleHost(host), host).toBe(true);
    }
    expect(isPlausibleHost("not%20a%20url")).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { explainClaims, relativeTime, setClaim } from "./claims";
import { buildHeader, fromBase64Url, run, signWithHeader } from "./index";

const NOW = 1_785_600_000;

describe("relativeTime", () => {
  it("uses the largest unit and a direction", () => {
    expect(relativeTime(NOW, NOW)).toBe("now");
    expect(relativeTime(NOW + 7200, NOW)).toBe("in 2 hours");
    expect(relativeTime(NOW - 86_400 * 3, NOW)).toBe("3 days ago");
    expect(relativeTime(NOW + 60, NOW)).toBe("in 1 minute");
  });
});

describe("explainClaims", () => {
  it("orders registered claims first and explains each", () => {
    const claims = explainClaims(
      { role: "admin", exp: NOW + 3600, sub: "user-42", iat: NOW - 60, nbf: NOW + 30 },
      NOW,
    );
    expect(claims.map((c) => c.name)).toEqual(["sub", "iat", "nbf", "exp", "role"]);
    const exp = claims.find((c) => c.name === "exp")!;
    expect(exp.label).toBe("Expires");
    expect(exp.status).toBe("ok");
    expect(exp.when).toContain("in 1 hour");
    expect(claims.find((c) => c.name === "nbf")!.status).toBe("warn");
    expect(claims.find((c) => c.name === "role")!.label).toBe("Custom claim");
    expect(claims.find((c) => c.name === "role")!.value).toBe("admin");
  });

  it("flags an expired token and a time claim that is not a number", () => {
    expect(explainClaims({ exp: NOW - 1 }, NOW)[0]!.status).toBe("bad");
    const bad = explainClaims({ exp: "tomorrow" }, NOW)[0]!;
    expect(bad.status).toBe("warn");
    expect(bad.when).toContain("number of seconds");
  });

  it("stringifies non-string values", () => {
    expect(explainClaims({ aud: ["a", "b"] }, NOW)[0]!.value).toBe('["a","b"]');
  });
});

describe("setClaim", () => {
  it("adds, replaces and removes a claim", () => {
    const added = setClaim('{"sub":"1"}', "exp", 123)!;
    expect(JSON.parse(added)).toEqual({ sub: "1", exp: 123 });
    expect(JSON.parse(setClaim(added, "exp", 456)!)).toEqual({ sub: "1", exp: 456 });
    expect(JSON.parse(setClaim(added, "exp", undefined)!)).toEqual({ sub: "1" });
    expect(JSON.parse(setClaim("", "iat", 5)!)).toEqual({ iat: 5 });
  });

  it("returns null when the text is not a JSON object", () => {
    expect(setClaim("{oops", "exp", 1)).toBeNull();
    expect(setClaim("[1]", "exp", 1)).toBeNull();
  });
});

describe("buildHeader", () => {
  it("defaults to alg and typ, in that order", () => {
    expect(JSON.stringify(buildHeader("", "HS256"))).toBe('{"alg":"HS256","typ":"JWT"}');
  });

  it("keeps extra fields and overrides a conflicting alg", () => {
    expect(buildHeader('{"kid":"key-1","alg":"none"}', "HS384")).toEqual({
      alg: "HS384",
      typ: "JWT",
      kid: "key-1",
    });
    expect(buildHeader('{"typ":"at+jwt"}', "HS256").typ).toBe("at+jwt");
  });

  it("rejects bad JSON and non-objects", () => {
    expect(() => buildHeader("{oops", "HS256")).toThrow(/header is not valid JSON/);
    expect(() => buildHeader("[]", "HS256")).toThrow(/JSON object/);
  });
});

describe("signWithHeader", () => {
  const PAYLOAD = '{"sub":"1234567890","name":"John Doe","iat":1516239022}';
  const SECRET = "your-256-bit-secret";

  it("produces the same token run() does for the default header", async () => {
    const viaRun = await run(PAYLOAD, { mode: "sign", alg: "HS256", key: SECRET });
    const signed = await signWithHeader("", PAYLOAD, SECRET, "HS256");
    expect(signed.token).toBe(viaRun.Token);
    expect(signed.parts.join(".")).toBe(signed.token);
  });

  it("signs a custom header that then verifies", async () => {
    const signed = await signWithHeader('{"kid":"key-1"}', PAYLOAD, SECRET, "HS512");
    const header = JSON.parse(new TextDecoder().decode(fromBase64Url(signed.parts[0])!));
    expect(header).toEqual({ alg: "HS512", typ: "JWT", kid: "key-1" });
    const check = await run(signed.token, { mode: "verify", key: SECRET });
    expect(check.Signature).toBe("valid");
  });

  it("asks for a key when none is given", async () => {
    await expect(signWithHeader("", PAYLOAD, "", "HS256")).rejects.toThrow(/shared secret/);
    await expect(signWithHeader("", PAYLOAD, "", "RS256")).rejects.toThrow(/PEM private key/);
  });
});

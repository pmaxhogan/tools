import { describe, expect, it } from "vitest";
import { ToolError } from "../types";
import { run } from "./index";
import {
  DEFAULT_VARIANTS,
  decodeText,
  decodeToBytes,
  encodeBytes,
  encodeText,
  hasBase64Variants,
  isByteFormat,
  isUrlFormat,
  locateDecodeError,
  normalizeBase64,
  normalizeHex,
  sniffBytes,
  stripJsonQuotes,
} from "./convert";

const bytes = (...values: number[]) => new Uint8Array(values);
const utf8 = (text: string) => new TextEncoder().encode(text);

describe("plain hex format in run()", () => {
  it("encodes text as space separated bytes", () => {
    expect(run("Hello", { format: "hex", direction: "escape" })).toBe("48 65 6c 6c 6f");
  });

  it("decodes hex with spaces, commas, colons and 0x prefixes", () => {
    expect(run("48 65 6c 6c 6f", { format: "hex", direction: "unescape" })).toBe("Hello");
    expect(run("0x48,0x65:6C6c6F", { format: "hex", direction: "unescape" })).toBe("Hello");
  });

  it("rejects an odd digit count and non hex characters", () => {
    expect(() => run("486", { format: "hex", direction: "unescape" })).toThrow(ToolError);
    expect(() => run("zz", { format: "hex", direction: "unescape" })).toThrow(ToolError);
  });

  it("rejects bytes that are not UTF-8", () => {
    expect(() => run("ff fe", { format: "hex", direction: "unescape" })).toThrow(ToolError);
  });
});

describe("format families", () => {
  it("classifies byte, base64 and URL formats", () => {
    expect(isByteFormat("base64")).toBe(true);
    expect(isByteFormat("hex")).toBe(true);
    expect(isByteFormat("json")).toBe(false);
    expect(hasBase64Variants("base64url")).toBe(true);
    expect(hasBase64Variants("hex")).toBe(false);
    expect(isUrlFormat("url-form")).toBe(true);
    expect(isUrlFormat("html")).toBe(false);
  });
});

describe("encodeText", () => {
  it("matches run() for formats without variants", () => {
    expect(encodeText("json", 'a"b')).toBe(run('a"b', { format: "json", direction: "escape" }));
    expect(encodeText("url", "a b")).toBe("a%20b");
  });

  it("returns empty for empty input", () => {
    expect(encodeText("base64", "")).toBe("");
  });

  it("pads standard base64 and leaves base64url unpadded by default", () => {
    expect(encodeText("base64", "a")).toBe("YQ==");
    expect(encodeText("base64url", "a")).toBe("YQ");
  });

  it("uses the URL-safe alphabet for base64url", () => {
    const text = String.fromCodePoint(0xfb, 0xff, 0xfe);
    const standard = encodeText("base64", text);
    const urlSafe = encodeText("base64url", text, { pad: "on", wrap: 0 });
    expect(urlSafe).toBe(standard.replace(/\+/g, "-").replace(/\//g, "_"));
  });

  it("honors the padding override in both directions", () => {
    expect(encodeText("base64", "a", { pad: "off", wrap: 0 })).toBe("YQ");
    expect(encodeText("base64url", "a", { pad: "on", wrap: 0 })).toBe("YQ==");
  });

  it("wraps output at the requested width", () => {
    const out = encodeText("base64", "x".repeat(100), { pad: "default", wrap: 76 });
    const lines = out.split("\n");
    expect(lines.length).toBe(2);
    expect(lines[0]!.length).toBe(76);
    expect(decodeText("base64", out)).toBe("x".repeat(100));
  });
});

describe("decodeText", () => {
  it("accepts wrapped, unpadded, and URL-safe base64 under either format", () => {
    expect(decodeText("base64", "aGVs\nbG8=\n")).toBe("hello");
    expect(decodeText("base64", "YQ")).toBe("a");
    const text = String.fromCodePoint(0xfb, 0xff, 0xfe);
    expect(decodeText("base64", encodeText("base64url", text))).toBe(text);
    expect(decodeText("base64url", encodeText("base64", text))).toBe(text);
  });

  it("accepts a data URL", () => {
    expect(decodeText("base64", "data:text/plain;base64,aGVsbG8=")).toBe("hello");
  });

  it("round trips every variant combination", () => {
    const text = "The quick brown fox, 1234567890 times.";
    for (const format of ["base64", "base64url"]) {
      for (const pad of ["default", "on", "off"] as const) {
        for (const wrap of [0, 64, 76]) {
          expect(decodeText(format, encodeText(format, text, { pad, wrap }))).toBe(text);
        }
      }
    }
  });

  it("decodes plain hex and reports binary hex as not text", () => {
    expect(decodeText("hex", "68 69")).toBe("hi");
    expect(() => decodeText("hex", "ff fe")).toThrow(ToolError);
  });

  it("passes other formats to run()", () => {
    expect(decodeText("url", "a%20b")).toBe("a b");
    expect(() => decodeText("url", "%zz")).toThrow(ToolError);
  });

  it("still rejects characters outside the alphabet", () => {
    expect(() => decodeText("base64", "aGVs*G8=")).toThrow(ToolError);
  });
});

describe("bytes", () => {
  it("encodes and decodes raw bytes as base64", () => {
    const data = bytes(0, 255, 16, 32, 128);
    const encoded = encodeBytes("base64", data, DEFAULT_VARIANTS);
    expect(encoded).toBe("AP8QIIA=");
    expect(Array.from(decodeToBytes("base64", encoded))).toEqual(Array.from(data));
  });

  it("round trips every length remainder", () => {
    for (let n = 0; n < 10; n++) {
      const data = new Uint8Array(n).map((_, i) => (i * 37 + 11) & 0xff);
      for (const format of ["base64", "base64url", "hex"] as const) {
        const encoded = encodeBytes(format, data);
        expect(Array.from(decodeToBytes(format, encoded))).toEqual(Array.from(data));
      }
    }
  });

  it("encodes bytes as hex and decodes sloppy hex", () => {
    expect(encodeBytes("hex", bytes(0, 171, 255))).toBe("00 ab ff");
    expect(Array.from(decodeToBytes("hex", "0x00, 0xAB:ff"))).toEqual([0, 171, 255]);
  });

  it("throws on malformed input", () => {
    expect(() => decodeToBytes("hex", "abc")).toThrow(ToolError);
    expect(() => decodeToBytes("hex", "xy")).toThrow(ToolError);
    expect(() => decodeToBytes("base64", "a")).toThrow(ToolError);
    expect(() => decodeToBytes("base64", "a$==")).toThrow(ToolError);
  });

  it("handles a large buffer across chunk boundaries", () => {
    const data = new Uint8Array(100_000).map((_, i) => i & 0xff);
    const back = decodeToBytes("base64", encodeBytes("base64", data));
    expect(back.length).toBe(data.length);
    expect(back[99_999]).toBe(data[99_999]);
    expect(back[24_577]).toBe(data[24_577]);
  });
});

describe("normalizers", () => {
  it("normalizes base64", () => {
    expect(normalizeBase64(" data:image/png;base64,ab-_\n cd== ")).toBe("ab+/cd");
  });

  it("normalizes hex", () => {
    expect(normalizeHex("\\x41 0x42,43:44")).toBe("41424344");
  });
});

describe("locateDecodeError", () => {
  it("returns null for valid or empty input", () => {
    expect(locateDecodeError("base64", "")).toBeNull();
    expect(locateDecodeError("base64", "aGVsbG8=")).toBeNull();
    expect(locateDecodeError("hex", "48 65")).toBeNull();
    expect(locateDecodeError("url", "a%20b")).toBeNull();
    expect(locateDecodeError("json", "a\\nb")).toBeNull();
    expect(locateDecodeError("morse", "anything")).toBeNull();
  });

  it("points at the first bad base64 character with line and column", () => {
    const loc = locateDecodeError("base64", "aGVs\nbG*8=");
    expect(loc).toMatchObject({ index: 7, line: 2, column: 3, length: 1 });
    expect(loc!.reason).toContain("*");
  });

  it("flags padding in the middle and a dangling character", () => {
    expect(locateDecodeError("base64", "aG=VsbG8")!.index).toBe(2);
    const dangling = locateDecodeError("base64", "aGVsb");
    expect(dangling!.index).toBe(4);
    expect(dangling!.reason).toMatch(/missing or extra/);
  });

  it("skips a data URL prefix", () => {
    expect(locateDecodeError("base64", "data:text/plain;base64,aGVsbG8=")).toBeNull();
  });

  it("points at a non hex character and at an incomplete byte", () => {
    expect(locateDecodeError("hex", "48 6g")).toMatchObject({ index: 4, column: 5 });
    expect(locateDecodeError("hex", "48 6")).toMatchObject({ index: 3 });
    expect(locateDecodeError("hex", "0x48 0x65")).toBeNull();
  });

  it("points at a broken percent escape", () => {
    expect(locateDecodeError("url", "ab%2")).toMatchObject({ index: 2, length: 2 });
    expect(locateDecodeError("url-form", "100%+sure")).toMatchObject({ index: 3 });
  });

  it("points at percent-encoded bytes that are not UTF-8", () => {
    const loc = locateDecodeError("url", "ok%20%E0%A4%A");
    expect(loc!.index).toBe(11);
    const bad = locateDecodeError("url", "x%FFy");
    expect(bad).toMatchObject({ index: 1, length: 3 });
    expect(locateDecodeError("url-bytes", "x%FFy")).toBeNull();
  });

  it("points at JSON escape problems", () => {
    expect(locateDecodeError("json", 'say "hi"')).toMatchObject({ index: 4 });
    expect(locateDecodeError("json", "a\\qb")).toMatchObject({ index: 1, length: 2 });
    expect(locateDecodeError("json", "a\\u12")).toMatchObject({ index: 1 });
    expect(locateDecodeError("json", "tail\\")).toMatchObject({ index: 4 });
    expect(locateDecodeError("json", "line\nbreak")).toMatchObject({ index: 4 });
  });
});

describe("pasted JSON string literals", () => {
  it("drops one pair of surrounding quotes before decoding", () => {
    expect(decodeText("json", '"a\\nb"')).toBe("a\nb");
    expect(decodeText("json", ' "say \\"hi\\"" ')).toBe('say "hi"');
    expect(decodeText("json", "plain\\ttab")).toBe("plain\ttab");
  });

  it("does not treat an escaped closing quote as a wrapper", () => {
    expect(stripJsonQuotes('"a\\"')).toEqual({ text: '"a\\"', offset: 0 });
    expect(stripJsonQuotes('"a\\\\"')).toEqual({ text: "a\\\\", offset: 1 });
    expect(stripJsonQuotes('"')).toEqual({ text: '"', offset: 0 });
  });

  it("reports the real problem inside the quotes, at its pasted position", () => {
    const loc = locateDecodeError("json", '"abc\\qdef"');
    expect(loc).toMatchObject({ index: 4, column: 5, length: 2 });
    expect(loc!.reason).toContain("\\q");
  });
});

describe("sniffBytes", () => {
  it("recognizes common signatures", () => {
    expect(sniffBytes(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a))).toMatchObject({
      mime: "image/png",
      ext: "png",
      isImage: true,
    });
    expect(sniffBytes(bytes(0xff, 0xd8, 0xff, 0xe0)).ext).toBe("jpg");
    expect(sniffBytes(utf8("%PDF-1.7")).ext).toBe("pdf");
    expect(sniffBytes(bytes(0x50, 0x4b, 0x03, 0x04)).ext).toBe("zip");
    expect(sniffBytes(utf8("RIFF0000WEBPVP8 ")).mime).toBe("image/webp");
    expect(sniffBytes(utf8("RIFF0000WAVEfmt ")).mime).toBe("audio/wav");
  });

  it("recognizes SVG and plain text", () => {
    expect(sniffBytes(utf8('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toMatchObject({
      ext: "svg",
      isImage: true,
      isText: true,
    });
    expect(sniffBytes(utf8("hello\nworld"))).toMatchObject({ ext: "txt", isText: true });
  });

  it("falls back to binary", () => {
    expect(sniffBytes(bytes(0xc3, 0x28, 0x01))).toMatchObject({ ext: "bin", isText: false });
    expect(sniffBytes(bytes(0x61, 0x00, 0x62)).ext).toBe("bin");
  });
});

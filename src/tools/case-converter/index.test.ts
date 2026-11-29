import { describe, expect, it } from "vitest";
import { convertAll, run, wordsOf, type CaseRow } from "./index";
import { ToolError } from "../types";

describe("case-converter", () => {
  it("converts a simple phrase to every case", () => {
    const out = run("hello world", {});
    expect(out.camelCase).toBe("helloWorld");
    expect(out.PascalCase).toBe("HelloWorld");
    expect(out.snake_case).toBe("hello_world");
    expect(out.SCREAMING_SNAKE_CASE).toBe("HELLO_WORLD");
    expect(out["kebab-case"]).toBe("hello-world");
    expect(out["Title Case"]).toBe("Hello World");
    expect(out["Sentence case"]).toBe("Hello world");
    expect(out.lowercase).toBe("hello world");
    expect(out.UPPERCASE).toBe("HELLO WORLD");
    expect(out["URL slug"]).toBe("hello-world");
  });

  it("splits camelCase acronym runs correctly", () => {
    const a = run("parseHTMLDocument", {});
    expect(a.snake_case).toBe("parse_html_document");
    expect(a.camelCase).toBe("parseHtmlDocument");
    expect(a["Title Case"]).toBe("Parse Html Document");

    const b = run("XMLHttpRequest", {});
    expect(b.snake_case).toBe("xml_http_request");
    expect(b.camelCase).toBe("xmlHttpRequest");
    expect(b.PascalCase).toBe("XmlHttpRequest");
  });

  it("folds diacritics to ASCII in the URL slug", () => {
    const out = run("café résumé déjà vu", {});
    expect(out["URL slug"]).toBe("cafe-resume-deja-vu");
    // Other forms preserve the original characters.
    expect(out.lowercase).toBe("café résumé déjà vu");
  });

  it("applies small-word rules in Title Case", () => {
    const out = run("the lord of the rings", {});
    expect(out["Title Case"]).toBe("The Lord of the Rings");
  });

  it("handles multi-line input by converting each line independently", () => {
    const out = run("hello world\nfoo_bar baz", {});
    expect(out.camelCase).toBe("helloWorld\nfooBarBaz");
    expect(out["kebab-case"]).toBe("hello-world\nfoo-bar-baz");
    expect(out["Title Case"]).toBe("Hello World\nFoo Bar Baz");
  });

  it("throws a typed error on empty input", () => {
    expect(() => run("", {})).toThrow(ToolError);
    expect(() => run("   \n  ", {})).toThrow(ToolError);
    try {
      run("", {});
    } catch (e) {
      expect((e as ToolError).code).toBe("empty-input");
      expect((e as ToolError).fix).toBeTruthy();
    }
  });
});

describe("convertAll", () => {
  const get = (rows: CaseRow[], id: string) => rows.find((r) => r.id === id)!.value;

  it("produces every identifier case from one phrase", () => {
    const rows = convertAll("hello big world");
    expect(get(rows, "camel")).toBe("helloBigWorld");
    expect(get(rows, "pascal")).toBe("HelloBigWorld");
    expect(get(rows, "snake")).toBe("hello_big_world");
    expect(get(rows, "constant")).toBe("HELLO_BIG_WORLD");
    expect(get(rows, "kebab")).toBe("hello-big-world");
    expect(get(rows, "train")).toBe("Hello-Big-World");
    expect(get(rows, "cobol")).toBe("HELLO-BIG-WORLD");
    expect(get(rows, "dot")).toBe("hello.big.world");
    expect(get(rows, "path")).toBe("hello/big/world");
    expect(get(rows, "flat")).toBe("hellobigworld");
    expect(get(rows, "slug")).toBe("hello-big-world");
  });

  it("keeps punctuation in the text cases", () => {
    const rows = convertAll("hello, world! it's the end of an era.");
    expect(get(rows, "title")).toBe("Hello, World! It's the End of an Era.");
    expect(get(rows, "sentence")).toBe("Hello, world! It's the end of an era.");
    expect(get(rows, "capitalized")).toBe("Hello, World! It's The End Of An Era.");
    expect(get(rows, "upper")).toBe("HELLO, WORLD! IT'S THE END OF AN ERA.");
    expect(get(rows, "lower")).toBe("hello, world! it's the end of an era.");
  });

  it("alternates and inverts letters only", () => {
    const rows = convertAll("Hi there 42");
    expect(get(rows, "alternating")).toBe("hI tHeRe 42");
    expect(get(rows, "inverse")).toBe("hI THERE 42");
  });

  it("treats acronyms as words by default and keeps them on request", () => {
    expect(get(convertAll("parseHTTPResponse"), "camel")).toBe("parseHttpResponse");
    expect(get(convertAll("parseHTTPResponse"), "pascal")).toBe("ParseHttpResponse");
    const kept = convertAll("parseHTTPResponse", { acronyms: "upper" });
    expect(get(kept, "camel")).toBe("parseHTTPResponse");
    expect(get(kept, "pascal")).toBe("ParseHTTPResponse");
    expect(get(kept, "train")).toBe("Parse-HTTP-Response");
    expect(get(convertAll("HTTP request", { acronyms: "upper" }), "camel")).toBe("httpRequest");
  });

  it("splits digits from letters only when asked", () => {
    expect(wordsOf("parseHTTPResponse2xx")).toEqual(["parse", "HTTP", "Response2xx"]);
    expect(wordsOf("parseHTTPResponse2xx", true)).toEqual(["parse", "HTTP", "Response", "2", "xx"]);
    expect(get(convertAll("response2xx"), "snake")).toBe("response2xx");
    expect(get(convertAll("response2xx", { splitDigits: true }), "snake")).toBe("response_2_xx");
  });

  it("keeps an acronym in title case when the text is mixed case", () => {
    expect(get(convertAll("the NASA launch of a rocket"), "title")).toBe(
      "The NASA Launch of a Rocket",
    );
    expect(get(convertAll("THE BIG LAUNCH"), "title")).toBe("The Big Launch");
  });

  it("converts per line, or the whole input as one phrase", () => {
    expect(get(convertAll("first name\nlast name"), "camel")).toBe("firstName\nlastName");
    expect(get(convertAll("first name\nlast name", { perLine: false }), "camel")).toBe(
      "firstNameLastName",
    );
  });

  it("returns empty values for empty input instead of throwing", () => {
    const rows = convertAll("");
    expect(rows.length).toBeGreaterThan(15);
    expect(rows.every((r) => r.value === "")).toBe(true);
  });

  it("folds diacritics in the slug only", () => {
    const text =
      "Cr" +
      String.fromCodePoint(0xe8) +
      "me Br" +
      String.fromCodePoint(0xfb) +
      "l" +
      String.fromCodePoint(0xe9) +
      "e";
    const rows = convertAll(text);
    expect(get(rows, "slug")).toBe("creme-brulee");
    expect(get(rows, "upper")).toBe(text.toUpperCase());
  });
});

describe("QA regressions", () => {
  const get = (rows: CaseRow[], id: string) => rows.find((r) => r.id === id)!.value;
  const cp = (...points: number[]) => String.fromCodePoint(...points);

  it("transliterates letters with no decomposition in the slug", () => {
    const strasse = "stra" + cp(0xdf) + "e";
    expect(get(convertAll(strasse), "slug")).toBe("strasse");
    expect(run(strasse, {})["URL slug"]).toBe("strasse");
    const mixed =
      cp(0xc6) +
      "ther sm" +
      cp(0xf8) +
      "rrebr" +
      cp(0xf8) +
      "d " +
      cp(0x141) +
      cp(0xf3) +
      "d" +
      cp(0x17a);
    expect(get(convertAll(mixed), "slug")).toBe("aether-smorrebrod-lodz");
  });

  it("keeps non-Latin words in the slug instead of returning nothing", () => {
    const japanese = cp(0x65e5, 0x672c, 0x8a9e) + " " + cp(0x30c6, 0x30b9, 0x30c8);
    expect(get(convertAll(japanese), "slug")).toBe(japanese.replace(" ", "-"));
    expect(get(convertAll("!!!"), "slug")).toBe("");
  });

  it("treats an apostrophe inside a word as part of the word", () => {
    const rows = convertAll("don't stop");
    expect(get(rows, "camel")).toBe("dontStop");
    expect(get(rows, "snake")).toBe("dont_stop");
    expect(get(rows, "slug")).toBe("dont-stop");
    expect(get(convertAll("don" + cp(0x2019) + "t stop"), "kebab")).toBe("dont-stop");
    expect(get(rows, "title")).toBe("Don't Stop");
  });

  it("keeps interior capitals in Title Case", () => {
    expect(get(convertAll("parseHTTPResponse for the user"), "title")).toBe(
      "ParseHTTPResponse for the User",
    );
    expect(get(convertAll("an iPhone for XMLHttpRequest"), "title")).toBe(
      "An IPhone for XMLHttpRequest",
    );
  });

  it("capitalizes a small word that opens a subtitle", () => {
    expect(get(convertAll("the lord of the rings: a tale of two cities"), "title")).toBe(
      "The Lord of the Rings: A Tale of Two Cities",
    );
  });

  it("keeps interior capitals and acronyms in Sentence case", () => {
    const sentence = (text: string) => convertAll(text).find((r) => r.id === "sentence")!.value;
    expect(sentence("parseHTTPResponse for the user_profile page")).toBe(
      "ParseHTTPResponse for the user_profile page",
    );
    expect(sentence("XMLHttpRequest IOError")).toBe("XMLHttpRequest IOError");
    expect(sentence("Ask NASA About The Launch. Then Go Home.")).toBe(
      "Ask NASA about the launch. Then go home.",
    );
    expect(sentence("ALL CAPS TEXT. SECOND ONE.")).toBe("All caps text. Second one.");
    expect(sentence("an iPhone")).toBe("An iPhone");
  });
});

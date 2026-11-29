import { describe, expect, it } from "vitest";
import type { OptionSpec, ToolExample } from "../tools/types";
import {
  exampleIndexForFragment,
  exampleIndexForOpts,
  examplePaneTexts,
  exampleOptsToState,
  hasExampleText,
  inputPlaceholderFor,
  isTextLike,
  modeOptionKeys,
  pickExample,
  quickEntryPlaceholder,
  type ExampleMeta,
} from "./examples";

const options: OptionSpec[] = [
  {
    kind: "select",
    id: "mode",
    label: "Mode",
    default: "format",
    options: [
      { value: "format", label: "Format", synonyms: ["pretty"] },
      { value: "minify", label: "Minify", synonyms: ["compact"] },
    ],
  },
  { kind: "number", id: "indent", label: "Indent", default: 2 },
  { kind: "slider", id: "quality", label: "Quality", default: 80, min: 1, max: 100 },
  { kind: "boolean", id: "header", label: "First row is a header", default: true },
  { kind: "text", id: "sort", label: "Sort by", default: "" },
];

const textMeta: ExampleMeta = {
  input: "application/json",
  examples: [
    { label: "Minified order", input: '{"id":1}', opts: { mode: "format", indent: "4" } },
    { label: "Nested invoice", input: '{"items":[]}' },
  ],
};

describe("isTextLike", () => {
  it("accepts every type the textarea can hold", () => {
    expect(isTextLike("text/plain")).toBe(true);
    expect(isTextLike("application/json")).toBe(true);
    expect(isTextLike("text/csv")).toBe(true);
    expect(isTextLike("text/html")).toBe(true);
    expect(isTextLike("image/svg+xml")).toBe(true);
  });

  it("rejects byte inputs and tools with no input", () => {
    expect(isTextLike("File")).toBe(false);
    expect(isTextLike("image/*")).toBe(false);
    expect(isTextLike("image/png")).toBe(false);
    expect(isTextLike("audio/*")).toBe(false);
    expect(isTextLike("video/*")).toBe(false);
    expect(isTextLike("application/octet-stream")).toBe(false);
    expect(isTextLike("none")).toBe(false);
  });
});

describe("pickExample", () => {
  it("returns the first example on a clean load", () => {
    expect(pickExample(textMeta, false, false)?.label).toBe("Minified order");
  });

  it("never overrides a shared link", () => {
    expect(pickExample(textMeta, true, false)).toBeNull();
  });

  it("never overrides a loaded file", () => {
    expect(pickExample(textMeta, false, true)).toBeNull();
  });

  it("pre-fills a secret-shaped input with the author's fake sample", () => {
    const example = pickExample({ ...textMeta, sensitiveInput: true }, false, false);
    expect(example).not.toBeNull();
    expect(example).toBe(pickExample(textMeta, false, false));
  });

  it("still lets a shared link win on a secret-shaped input", () => {
    expect(pickExample({ ...textMeta, sensitiveInput: true }, true, false)).toBeNull();
  });

  it("returns null for byte inputs, which use a sample file instead", () => {
    expect(pickExample({ ...textMeta, input: "image/*" }, false, false)).toBeNull();
  });

  it("returns null when the tool has no examples", () => {
    expect(pickExample({ input: "text/plain" }, false, false)).toBeNull();
    expect(pickExample({ input: "text/plain", examples: [] }, false, false)).toBeNull();
  });

  it("skips file-only examples and picks the first one with text", () => {
    const meta: ExampleMeta = {
      input: "text/csv",
      examples: [
        { label: "Sample file", file: "sample.csv" },
        { label: "Pasted rows", input: "a,b\n1,2" },
      ],
    };
    expect(pickExample(meta, false, false)?.label).toBe("Pasted rows");
  });
});

describe("exampleOptsToState", () => {
  it("coerces each value to the kind its option declares", () => {
    const state = exampleOptsToState(
      {
        label: "All kinds",
        opts: {
          mode: "minify",
          indent: "4",
          quality: "55",
          header: "false",
          sort: "-price",
        },
      },
      options,
    );
    expect(state).toEqual({
      mode: "minify",
      indent: 4,
      quality: 55,
      header: false,
      sort: "-price",
    });
  });

  it("leaves options the example does not mention alone", () => {
    expect(
      exampleOptsToState({ label: "Just the mode", opts: { mode: "minify" } }, options),
    ).toEqual({ mode: "minify" });
  });

  it("drops ids the tool does not declare", () => {
    expect(exampleOptsToState({ label: "Stale", opts: { nope: "1" } }, options)).toEqual({});
  });

  it("returns an empty state for an example with no opts", () => {
    expect(exampleOptsToState({ label: "Text only", input: "hi" }, options)).toEqual({});
    expect(exampleOptsToState({ label: "Text only", input: "hi" }, undefined)).toEqual({});
  });
});

describe("quickEntryPlaceholder", () => {
  it("uses the first quoted example from the hint", () => {
    expect(
      quickEntryPlaceholder(
        'Optional. Type a shorthand like "6x4TB raidz2" to set the drive count.',
      ),
    ).toBe("6x4TB raidz2");
  });

  it("keeps arrows and paths intact", () => {
    expect(quickEntryPlaceholder('Type "app.example.com -> http://127.0.0.1:3000" here.')).toBe(
      "app.example.com -> http://127.0.0.1:3000",
    );
  });

  it("falls back to the whole hint when nothing is quoted", () => {
    expect(quickEntryPlaceholder("Paste a slicer summary.")).toBe("Paste a slicer summary.");
  });
});

describe("multi pane examples", () => {
  const paneMeta: ExampleMeta = {
    input: "text/plain",
    inputs: [
      { id: "a", label: "Original" },
      { id: "b", label: "Changed" },
    ],
    examples: [
      { label: "Legacy single string", input: "one\n=====\ntwo" },
      { label: "Two panes", inputs: ["one", "two"] },
    ],
  };

  it("picks the first example that carries pane texts", () => {
    expect(pickExample(paneMeta, false, false)?.label).toBe("Two panes");
  });

  it("still refuses to override a shared link", () => {
    expect(pickExample(paneMeta, true, false)).toBeNull();
  });

  it("answers hasExampleText per tool shape", () => {
    expect(hasExampleText(paneMeta, { label: "x", input: "a" })).toBe(false);
    expect(hasExampleText(paneMeta, { label: "x", inputs: ["a", "b"] })).toBe(true);
    expect(hasExampleText({}, { label: "x", input: "a" })).toBe(true);
  });

  it("pads and trims example texts to the declared panes", () => {
    expect(examplePaneTexts(paneMeta, { label: "x", inputs: ["only"] })).toEqual(["only", ""]);
    expect(examplePaneTexts(paneMeta, { label: "x", inputs: ["a", "b", "c"] })).toEqual(["a", "b"]);
  });
});

describe("inputPlaceholderFor", () => {
  it("never returns a MIME type", () => {
    for (const input of [
      "text/plain",
      "application/json",
      "text/csv",
      "text/html",
      "image/svg+xml",
      "File",
      "image/*",
    ] as const) {
      const text = inputPlaceholderFor({ input });
      expect(text).not.toMatch(/\w\/\w/);
      expect(text.length).toBeGreaterThan(5);
    }
    expect(inputPlaceholderFor({ input: "application/json" })).toContain("JSON");
  });

  it("prefers the tool's own placeholder", () => {
    expect(inputPlaceholderFor({ input: "text/plain", inputPlaceholder: "10.0.0.0/24" })).toBe(
      "10.0.0.0/24",
    );
  });

  it("asks for a value rather than a file on a one line input", () => {
    expect(inputPlaceholderFor({ input: "text/plain", inputStyle: "line" })).toBe(
      "Type or paste a value",
    );
  });
});

const MODE: ReadonlySet<string> = new Set(["mode"]);

describe("exampleIndexForOpts", () => {
  const examples = [
    { label: "Format it", input: "{}", opts: { mode: "format" } },
    { label: "Minify it", input: "[1, 2]", opts: { mode: "minify" } },
    { label: "No options", input: "true" },
  ];

  it("finds the example for the mode the visitor switched to", () => {
    expect(exampleIndexForOpts(examples, options, { mode: "minify", indent: 2 }, 0, ["mode"])).toBe(
      1,
    );
  });

  it("ignores an edit to an option no example names", () => {
    expect(
      exampleIndexForOpts(examples, options, { mode: "format", indent: 4 }, 2, ["indent"]),
    ).toBe(-1);
  });

  it("returns -1 when no other example fits", () => {
    const two = examples.slice(0, 2);
    expect(exampleIndexForOpts(two, options, { mode: "format" }, 0, ["mode"])).toBe(-1);
    expect(exampleIndexForOpts([], options, { mode: "format" }, 0, ["mode"])).toBe(-1);
  });

  it("goes back to the example that leaves the default mode out", () => {
    const modes = [
      { label: "Default mode", input: "{}" },
      { label: "Minify it", input: "[1, 2]", opts: { mode: "minify" } },
    ];
    expect(exampleIndexForOpts(modes, options, { mode: "format" }, 1, ["mode"], MODE)).toBe(0);
    // Without knowing that "mode" is a mode, the strict rule alone finds none.
    expect(exampleIndexForOpts(modes, options, { mode: "format" }, 1, ["mode"])).toBe(-1);
  });

  it("follows a mode change to an example that also pins a second option", () => {
    const pinned = [
      { label: "Default mode", input: "{}" },
      { label: "Minify wide", input: "[1, 2]", opts: { mode: "minify", indent: "8" } },
    ];
    expect(
      exampleIndexForOpts(pinned, options, { mode: "minify", indent: 2 }, 0, ["mode"], MODE),
    ).toBe(1);
  });

  it("never swaps the example over an edit to a non-mode option an example pins", () => {
    const pinned = [
      { label: "Slow", input: "{}", opts: { mode: "minify", quality: "50" } },
      { label: "Fast", input: "[1]", opts: { mode: "format", quality: "60" } },
    ];
    expect(
      exampleIndexForOpts(pinned, options, { mode: "minify", quality: 60 }, 0, ["quality"], MODE),
    ).toBe(-1);
  });

  it("prefers an example whose every option already matches", () => {
    const both: ToolExample[] = [
      { label: "Minify wide", input: "[1]", opts: { mode: "minify", indent: "8" } },
      { label: "Minify", input: "[2]", opts: { mode: "minify" } },
    ];
    expect(exampleIndexForOpts(both, options, { mode: "minify", indent: 2 }, -1, ["mode"])).toBe(1);
  });
});

describe("modeOptionKeys", () => {
  it("collects the options a field's visibleWhen reads, plus one named mode", () => {
    const keys = modeOptionKeys({
      options,
      fields: [
        { key: "a", label: "A", visibleWhen: { option: "header", equals: true } },
        { key: "b", label: "B" },
      ],
    });
    expect([...keys].sort()).toEqual(["header", "mode"]);
  });
});

describe("exampleIndexForFragment", () => {
  const examples = [
    { label: "Default mode", input: "{}" },
    { label: "Minify it", input: "[1, 2]", opts: { mode: "minify" } },
  ];

  it("picks the example for the link's options", () => {
    expect(exampleIndexForFragment(examples, options, { mode: "minify" })).toBe(1);
    expect(exampleIndexForFragment(examples, options, { mode: "format" })).toBe(0);
  });

  it("ignores link options no example names", () => {
    expect(exampleIndexForFragment(examples, options, { indent: 6 })).toBe(0);
  });

  it("returns -1 rather than override the link's options", () => {
    const onlyMinify = examples.slice(1);
    expect(exampleIndexForFragment(onlyMinify, options, { mode: "format" })).toBe(-1);
  });
});

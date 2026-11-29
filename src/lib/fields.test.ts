import { describe, expect, it } from "vitest";
import type { ToolFieldSpec, ToolFieldsFormat } from "../tools/types";
import {
  cleanFieldValue,
  composeFields,
  parseFields,
  setFieldValue,
  visibleFields,
} from "./fields";

const divider: ToolFieldSpec[] = [
  { key: "vin", label: "Supply voltage", aliases: ["vs", "supply"] },
  { key: "r1", label: "R1" },
  { key: "r2", label: "R2" },
  { key: "vout", label: "Output voltage", aliases: ["target"] },
];

const COMMA: ToolFieldsFormat = { separator: "comma" };
const LINE: ToolFieldsFormat = { separator: "line", assign: ":" };

const prep: ToolFieldSpec[] = [
  { key: "formula", label: "Formula", bare: true },
  { key: "C", label: "Concentration" },
  { key: "V", label: "Volume" },
];

describe("parseFields", () => {
  it("reads space separated key=value tokens", () => {
    expect(parseFields("vin=12 r1=1k r2=2k", divider)).toEqual({
      values: { vin: "12", r1: "1k", r2: "2k" },
      extras: [],
    });
  });

  it("accepts commas, any case, and aliases", () => {
    expect(parseFields("VS=9, Target=3,r2=1k", divider).values).toEqual({
      vin: "9",
      vout: "3",
      r2: "1k",
    });
  });

  it("keeps tokens it does not know as extras", () => {
    expect(parseFields("vin=12 load=2k hello", divider)).toEqual({
      values: { vin: "12" },
      extras: ["load=2k", "hello"],
    });
  });

  it("lets the last repeat of a key win", () => {
    expect(parseFields("r1=1k r1=2k", divider).values).toEqual({ r1: "2k" });
  });

  it("returns nothing for empty text", () => {
    expect(parseFields("", divider)).toEqual({ values: {}, extras: [] });
    expect(parseFields("   \n ", divider)).toEqual({ values: {}, extras: [] });
  });

  it("keeps spaces inside a value in the comma dialect", () => {
    expect(parseFields("NaCl, C=0.5 M, V=250 mL", prep, COMMA)).toEqual({
      values: { formula: "NaCl", C: "0.5 M", V: "250 mL" },
      extras: [],
    });
  });

  it("reads a bare field typed with its own key", () => {
    expect(parseFields("formula=NaCl, C=1 M", prep, COMMA)).toEqual({
      values: { formula: "NaCl", C: "1 M" },
      extras: [],
    });
    // Written back in the bare form the tool's parser expects.
    expect(composeFields({ formula: "NaCl", C: "1 M" }, prep, COMMA)).toBe("NaCl, C=1 M");
  });

  it("gives only the first bare token to the bare field", () => {
    expect(parseFields("NaCl, KCl, C=1 M", prep, COMMA)).toEqual({
      values: { formula: "NaCl", C: "1 M" },
      extras: ["KCl"],
    });
  });

  it("reads one pair per line with a colon", () => {
    const fields: ToolFieldSpec[] = [
      { key: "apparent", label: "Apparent magnitude" },
      { key: "combine", label: "Combine" },
    ];
    expect(parseFields("apparent: -1.46\ncombine: 2.0, 3.0", fields, LINE).values).toEqual({
      apparent: "-1.46",
      combine: "2.0, 3.0",
    });
  });
});

describe("composeFields", () => {
  it("writes filled fields in declaration order and omits empty ones", () => {
    expect(composeFields({ r2: "2k", vin: "12", r1: "" }, divider)).toBe("vin=12 r2=2k");
  });

  it("removes whitespace a space dialect value cannot hold", () => {
    expect(composeFields({ r1: " 10 k " }, divider)).toBe("r1=10k");
  });

  it("appends extras untouched", () => {
    expect(composeFields({ vin: "5" }, divider, undefined, ["load=2k"])).toBe("vin=5 load=2k");
  });

  it("writes the bare value first with no key", () => {
    expect(composeFields({ V: "250 mL", formula: "NaCl", C: "0.5 M" }, prep, COMMA)).toBe(
      "NaCl, C=0.5 M, V=250 mL",
    );
  });

  it("writes the line dialect", () => {
    const fields: ToolFieldSpec[] = [
      { key: "apparent", label: "Apparent magnitude" },
      { key: "parallax", label: "Parallax" },
    ];
    expect(composeFields({ apparent: "-1.46", parallax: "379.21 mas" }, fields, LINE)).toBe(
      "apparent: -1.46\nparallax: 379.21 mas",
    );
  });

  it("returns an empty string when nothing is filled", () => {
    expect(composeFields({}, divider)).toBe("");
  });
});

describe("round trips", () => {
  const cases: Array<[string, ToolFieldSpec[], ToolFieldsFormat | undefined]> = [
    ["vin=12 r1=1k r2=2k", divider, undefined],
    ["vin=12 vout=5 rtotal=10k", divider, undefined],
    ["NaCl, C=0.5 M, V=250 mL", prep, COMMA],
  ];

  it.each(cases)("compose(parse(%s)) is stable", (text, fields, format) => {
    const parsed = parseFields(text, fields, format);
    expect(composeFields(parsed.values, fields, format, parsed.extras)).toBe(text);
  });

  it("parse(compose(values)) returns the values", () => {
    const values = { vin: "12", r1: "1k", vout: "5" };
    expect(parseFields(composeFields(values, divider), divider).values).toEqual(values);
  });
});

describe("setFieldValue", () => {
  it("changes one field and keeps the rest of the text", () => {
    expect(setFieldValue("vin=12 r1=1k load=2k", "r1", "4.7k", divider)).toBe(
      "vin=12 r1=4.7k load=2k",
    );
  });

  it("drops the pair when the field is emptied", () => {
    expect(setFieldValue("vin=12 r1=1k", "r1", "", divider)).toBe("vin=12");
  });

  it("folds an alias back onto the canonical key", () => {
    expect(setFieldValue("vs=12", "r1", "1k", divider)).toBe("vin=12 r1=1k");
  });
});

describe("cleanFieldValue", () => {
  it("strips what would end the pair early in each dialect", () => {
    expect(cleanFieldValue("1 0, k")).toBe("10k");
    expect(cleanFieldValue(" 2 M, x ", COMMA)).toBe("2 M  x");
    expect(cleanFieldValue("a, b\nc", LINE)).toBe("a, b c");
  });
});

describe("visibleFields", () => {
  const fields: ToolFieldSpec[] = [
    { key: "c", label: "Capacitor" },
    { key: "r1", label: "R1", visibleWhen: { option: "mode", equals: "astable" } },
    { key: "w", label: "Pulse width", visibleWhen: { option: "mode", equals: "monostable" } },
  ];
  const keys = (opts: Record<string, unknown> | undefined, values: Record<string, string>) =>
    visibleFields(fields, opts, values).map((field) => field.key);

  it("shows only the boxes for the current mode", () => {
    expect(keys({ mode: "astable" }, {})).toEqual(["c", "r1"]);
    expect(keys({ mode: "monostable" }, {})).toEqual(["c", "w"]);
  });

  it("never hides a box that holds a value", () => {
    expect(keys({ mode: "astable" }, { w: "10m" })).toEqual(["c", "r1", "w"]);
  });

  it("hides conditional boxes when there are no options to judge by", () => {
    expect(keys(undefined, {})).toEqual(["c"]);
  });
});

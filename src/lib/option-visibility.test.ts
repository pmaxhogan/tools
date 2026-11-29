import { describe, expect, it } from "vitest";
import type { OptionSpec } from "../tools/types";
import {
  conditionHolds,
  isOptionVisible,
  visibilityHolds,
  visibleOptions,
} from "./option-visibility";

const mode: OptionSpec = {
  kind: "select",
  id: "mode",
  label: "Mode",
  default: "password",
  options: [
    { value: "password", label: "Password", synonyms: [] },
    { value: "passphrase", label: "Passphrase", synonyms: [] },
    { value: "pin", label: "PIN", synonyms: [] },
  ],
};
const words: OptionSpec = {
  kind: "number",
  id: "words",
  label: "Word count",
  default: 4,
  visibleWhen: { option: "mode", equals: "passphrase" },
};
const length: OptionSpec = {
  kind: "number",
  id: "length",
  label: "Length",
  default: 16,
  visibleWhen: { option: "mode", notEquals: "passphrase" },
};
const timer: OptionSpec = { kind: "boolean", id: "timer", label: "Timer", default: false };
const schedule: OptionSpec = {
  kind: "text",
  id: "schedule",
  label: "Schedule",
  default: "",
  visibleWhen: { option: "timer", equals: true },
};

describe("conditionHolds", () => {
  it("matches one value or any of a list", () => {
    expect(conditionHolds({ option: "mode", equals: "pin" }, { mode: "pin" })).toBe(true);
    expect(conditionHolds({ option: "mode", equals: ["pin", "password"] }, { mode: "pin" })).toBe(
      true,
    );
    expect(conditionHolds({ option: "mode", equals: ["a", "b"] }, { mode: "pin" })).toBe(false);
  });

  it("supports notEquals, alone or alongside equals", () => {
    expect(conditionHolds({ option: "mode", notEquals: "pin" }, { mode: "pin" })).toBe(false);
    expect(conditionHolds({ option: "mode", notEquals: ["a", "b"] }, { mode: "pin" })).toBe(true);
    expect(
      conditionHolds({ option: "mode", equals: ["pin", "x"], notEquals: "x" }, { mode: "x" }),
    ).toBe(false);
  });

  it("compares booleans and numbers by their string form", () => {
    expect(conditionHolds({ option: "timer", equals: true }, { timer: true })).toBe(true);
    expect(conditionHolds({ option: "timer", equals: "true" }, { timer: true })).toBe(true);
    expect(conditionHolds({ option: "timer", equals: true }, { timer: false })).toBe(false);
    expect(conditionHolds({ option: "n", equals: 8 }, { n: 8 })).toBe(true);
    expect(conditionHolds({ option: "n", equals: "8" }, { n: 8 })).toBe(true);
  });

  it("never holds for an option the tool does not have", () => {
    expect(conditionHolds({ option: "missing", equals: "x" }, { mode: "pin" })).toBe(false);
    expect(conditionHolds({ option: "missing", notEquals: "x" }, { mode: "pin" })).toBe(false);
  });
});

describe("visibilityHolds", () => {
  it("is true with no rule", () => {
    expect(visibilityHolds(undefined, {})).toBe(true);
  });

  it("requires every condition of a list", () => {
    const rule = [
      { option: "mode", equals: "passphrase" },
      { option: "timer", equals: true },
    ];
    expect(visibilityHolds(rule, { mode: "passphrase", timer: true })).toBe(true);
    expect(visibilityHolds(rule, { mode: "passphrase", timer: false })).toBe(false);
  });
});

describe("isOptionVisible and visibleOptions", () => {
  const specs = [mode, words, length, timer, schedule];

  it("shows only the options that apply to the current mode", () => {
    const shown = visibleOptions(specs, { mode: "password", words: 4, length: 16, timer: false });
    expect(shown.map((spec) => spec.id)).toEqual(["mode", "length", "timer"]);
    const other = visibleOptions(specs, { mode: "passphrase", words: 4, length: 16, timer: true });
    expect(other.map((spec) => spec.id)).toEqual(["mode", "words", "timer", "schedule"]);
  });

  it("hides an option whose controlling option is itself hidden", () => {
    const separator: OptionSpec = {
      kind: "text",
      id: "separator",
      label: "Separator",
      default: "-",
      visibleWhen: { option: "words", notEquals: "1" },
    };
    const all = [mode, words, separator];
    expect(isOptionVisible(separator, { mode: "passphrase", words: 4 }, all)).toBe(true);
    expect(isOptionVisible(separator, { mode: "password", words: 4 }, all)).toBe(false);
  });

  it("does not loop on a cycle", () => {
    const a: OptionSpec = {
      kind: "boolean",
      id: "a",
      label: "A",
      default: true,
      visibleWhen: { option: "b", equals: true },
    };
    const b: OptionSpec = {
      kind: "boolean",
      id: "b",
      label: "B",
      default: true,
      visibleWhen: { option: "a", equals: true },
    };
    expect(isOptionVisible(a, { a: true, b: true }, [a, b])).toBe(true);
  });

  it("returns an empty list for a tool with no options", () => {
    expect(visibleOptions(undefined, {})).toEqual([]);
  });
});

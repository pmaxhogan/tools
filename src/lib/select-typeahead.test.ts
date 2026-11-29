import { describe, expect, it } from "vitest";
import { typeaheadMatch } from "./select-options";

const options = ["Seconds", "Minutes", "Hours", "Sidereal days", "Months"].map((label) => ({
  value: label.toLowerCase(),
  label,
  synonyms: [],
}));

describe("typeaheadMatch", () => {
  it("matches a label prefix without regard to case", () => {
    expect(typeaheadMatch(options, "h", "")?.value).toBe("hours");
    expect(typeaheadMatch(options, "MO", "")?.value).toBe("months");
  });

  it("moves past the current option on a single character", () => {
    expect(typeaheadMatch(options, "s", "seconds")?.value).toBe("sidereal days");
    expect(typeaheadMatch(options, "s", "sidereal days")?.value).toBe("seconds");
  });

  it("cycles when one character is typed repeatedly", () => {
    expect(typeaheadMatch(options, "mm", "minutes")?.value).toBe("months");
  });

  it("stays on the current option while a longer prefix still matches it", () => {
    expect(typeaheadMatch(options, "se", "seconds")?.value).toBe("seconds");
    expect(typeaheadMatch(options, "si", "seconds")?.value).toBe("sidereal days");
  });

  it("returns undefined for no match, a blank buffer, or no options", () => {
    expect(typeaheadMatch(options, "z", "")).toBeUndefined();
    expect(typeaheadMatch(options, " ", "")).toBeUndefined();
    expect(typeaheadMatch([], "s", "")).toBeUndefined();
  });
});

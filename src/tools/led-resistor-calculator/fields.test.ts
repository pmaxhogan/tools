import { describe, expect, it } from "vitest";
import { exampleOptsToState } from "../../lib/examples";
import { composeFields, parseFields } from "../../lib/fields";
import { run } from "./index";
import { meta } from "./meta";

/**
 * The labeled form is only a second view of the input string, so two things
 * have to hold for it to work: every example must land entirely in the boxes
 * (a leftover token forces the raw text box open), and the string the form
 * writes back out must still run.
 */
describe("led-resistor-calculator: labeled fields", () => {
  const fields = meta.fields ?? [];
  const defaults = Object.fromEntries((meta.options ?? []).map((o) => [o.id, o.default]));

  it("declares fields and examples", () => {
    expect(fields.length).toBeGreaterThan(0);
    expect((meta.examples ?? []).length).toBeGreaterThan(1);
  });

  for (const example of meta.examples ?? []) {
    it(`example "${example.label}" fills the form and runs`, async () => {
      const parsed = parseFields(example.input ?? "", fields, meta.fieldsFormat);
      expect(parsed.extras).toEqual([]);
      expect(Object.keys(parsed.values).length).toBeGreaterThan(0);

      const composed = composeFields(parsed.values, fields, meta.fieldsFormat);
      const opts = { ...defaults, ...exampleOptsToState(example, meta.options) };
      const out = await run(composed, opts as never);
      expect(Object.keys(out).length).toBeGreaterThan(0);
    });
  }
});

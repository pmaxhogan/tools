import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import type { OptionSpec } from "@/tools/types";
import OptionControl from "./OptionControl.vue";

function mountControl(spec: OptionSpec, modelValue: unknown) {
  return mount(OptionControl, { props: { spec, modelValue }, attachTo: document.body });
}

/** The last value the control emitted, or undefined when it emitted nothing. */
function lastEmit(wrapper: ReturnType<typeof mountControl>): unknown {
  const events = wrapper.emitted("update:modelValue");
  return events ? events[events.length - 1][0] : undefined;
}

describe("OptionControl number", () => {
  const spec: OptionSpec = {
    kind: "number",
    id: "count",
    label: "Count",
    default: 5,
    min: 1,
    max: 10,
    step: 1,
  };

  it("associates the label with the box and shows the model value", () => {
    const wrapper = mountControl(spec, 5);
    const input = wrapper.get("input");

    expect(wrapper.get("label").attributes("for")).toBe("count");
    expect(input.attributes("id")).toBe("count");
    expect((input.element as HTMLInputElement).value).toBe("5");
    expect(input.attributes("inputmode")).toBe("numeric");
    wrapper.unmount();
  });

  it("emits the typed number", async () => {
    const wrapper = mountControl(spec, 5);
    await wrapper.get("input").setValue("7");

    expect(lastEmit(wrapper)).toBe(7);
    wrapper.unmount();
  });

  it("emits nothing for an empty box, then restores the value on blur", async () => {
    const wrapper = mountControl(spec, 5);
    const input = wrapper.get("input");
    await input.setValue("");

    // No NaN and no 0: the tool keeps its last good value.
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();

    await input.trigger("blur");
    expect((input.element as HTMLInputElement).value).toBe("5");
    wrapper.unmount();
  });

  it("clamps what it emits to min and max", async () => {
    const wrapper = mountControl(spec, 5);
    const input = wrapper.get("input");

    await input.setValue("99");
    expect(lastEmit(wrapper)).toBe(10);

    await input.setValue("-3");
    expect(lastEmit(wrapper)).toBe(1);
    wrapper.unmount();
  });

  it("says why the result did not follow an out of range number", async () => {
    const wrapper = mountControl(spec, 5);
    await wrapper.get("input").setValue("40");

    const note = wrapper.get("[data-range-note]");
    expect(note.text()).toBe("The highest allowed value is 10.");
    expect(wrapper.get("input").attributes("aria-invalid")).toBe("true");
    expect(wrapper.get("input").attributes("aria-describedby")).toContain(note.attributes("id"));
    expect(lastEmit(wrapper)).toBe(10);

    await wrapper.get("input").setValue("7");
    expect(wrapper.find("[data-range-note]").exists()).toBe(false);
    expect(wrapper.get("input").attributes("aria-invalid")).toBeUndefined();
    wrapper.unmount();
  });

  it("rounds to a whole number when the step is whole, and shows it on blur", async () => {
    const wrapper = mountControl(spec, 5);
    await wrapper.get("input").setValue("6.6");
    expect(lastEmit(wrapper)).toBe(7);

    await wrapper.setProps({ modelValue: 7 });
    await wrapper.get("input").trigger("blur");
    expect((wrapper.get("input").element as HTMLInputElement).value).toBe("7");
    wrapper.unmount();
  });

  it("follows a model change that came from outside", async () => {
    const wrapper = mountControl(spec, 5);
    await wrapper.setProps({ modelValue: 8 });

    expect((wrapper.get("input").element as HTMLInputElement).value).toBe("8");
    wrapper.unmount();
  });

  it("renders a unit suffix and asks for a decimal pad on a fractional step", () => {
    const wrapper = mountControl(
      { kind: "number", id: "delay", label: "Delay", default: 1.5, min: 0, step: 0.1, unit: "ms" },
      1.5,
    );

    expect(wrapper.get("[data-unit]").text()).toBe("ms");
    expect(wrapper.get("input").attributes("inputmode")).toBe("decimal");
    wrapper.unmount();
  });

  it("leaves the keyboard alone when the range admits negatives", () => {
    const wrapper = mountControl({ kind: "number", id: "offset", label: "Offset", default: 0 }, 0);

    expect(wrapper.get("input").attributes("inputmode")).toBeUndefined();
    wrapper.unmount();
  });
});

describe("OptionControl hint", () => {
  it("renders the hint and ties it to the control", () => {
    const wrapper = mountControl(
      { kind: "text", id: "prefix", label: "Prefix", default: "", hint: "Added to every line." },
      "",
    );
    const hint = wrapper.get("[data-hint]");

    expect(hint.text()).toBe("Added to every line.");
    expect(hint.attributes("id")).toBe("prefix-hint");
    expect(wrapper.get("input").attributes("aria-describedby")).toBe("prefix-hint");
    wrapper.unmount();
  });

  it("adds neither the paragraph nor the attribute without a hint", () => {
    const wrapper = mountControl({ kind: "text", id: "prefix", label: "Prefix", default: "" }, "");

    expect(wrapper.find("[data-hint]").exists()).toBe(false);
    expect(wrapper.get("input").attributes("aria-describedby")).toBeUndefined();
    wrapper.unmount();
  });
});

describe("OptionControl boolean", () => {
  const spec: OptionSpec = { kind: "boolean", id: "upper", label: "Uppercase", default: false };

  it("is one row: a switch with a clickable label pointing at it", () => {
    const wrapper = mountControl(spec, false);
    const labels = wrapper.findAll("label");
    const toggle = wrapper.get('[role="switch"]');

    expect(labels).toHaveLength(1);
    expect(labels[0].text()).toBe("Uppercase");
    expect(labels[0].attributes("for")).toBe("upper");
    expect(toggle.attributes("id")).toBe("upper");
    wrapper.unmount();
  });

  it("emits the flipped value when the switch is clicked", async () => {
    const wrapper = mountControl(spec, false);
    await wrapper.get('[role="switch"]').trigger("click");

    expect(lastEmit(wrapper)).toBe(true);
    wrapper.unmount();
  });
});

describe("OptionControl slider", () => {
  it("appends the unit to the live readout", () => {
    const wrapper = mountControl(
      { kind: "slider", id: "quality", label: "Quality", default: 80, min: 0, max: 100, unit: "%" },
      80,
    );

    expect(wrapper.text()).toContain("80 %");
    wrapper.unmount();
  });
});

describe("OptionControl slider naming", () => {
  it("names the thumb after the option and speaks the unit", () => {
    const wrapper = mountControl(
      { kind: "slider", id: "width", label: "Maximum width", default: 80, min: 20, max: 200 },
      80,
    );
    const thumb = wrapper.get('[role="slider"]');
    expect(thumb.attributes("aria-label")).toBe("Maximum width");
    wrapper.unmount();

    const withUnit = mountControl(
      {
        kind: "slider",
        id: "quality",
        label: "Quality",
        default: 80,
        min: 1,
        max: 100,
        unit: "%",
      },
      80,
    );
    expect(withUnit.get('[role="slider"]').attributes("aria-valuetext")).toBe("80 %");
    withUnit.unmount();
  });
});

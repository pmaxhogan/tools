import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import Segmented from "./Segmented.vue";

const options = [
  { value: "lines", label: "Lines" },
  { value: "words", label: "Words" },
  { value: "chars", label: "Characters", disabled: true },
  { value: "json", label: "JSON" },
];

function mountGroup(props: Record<string, unknown> = {}) {
  return mount(Segmented, {
    props: { options, modelValue: "lines", label: "Mode", ...props },
    attachTo: document.body,
  });
}

describe("Segmented", () => {
  it("is a named radio group with one tab stop", () => {
    const wrapper = mountGroup();
    const group = wrapper.get('[role="radiogroup"]');
    expect(group.attributes("aria-label")).toBe("Mode");
    const radios = wrapper.findAll('[role="radio"]');
    expect(radios.map((r) => r.attributes("aria-checked"))).toEqual([
      "true",
      "false",
      "false",
      "false",
    ]);
    expect(radios.map((r) => r.attributes("tabindex"))).toEqual(["0", "-1", "-1", "-1"]);
    wrapper.unmount();
  });

  it("prefers aria-labelledby over the label", () => {
    const wrapper = mountGroup({ ariaLabelledby: "mode-heading" });
    const group = wrapper.get('[role="radiogroup"]');
    expect(group.attributes("aria-labelledby")).toBe("mode-heading");
    expect(group.attributes("aria-label")).toBeUndefined();
    wrapper.unmount();
  });

  it("moves the selection with the arrow keys, skipping disabled options and wrapping", async () => {
    const wrapper = mountGroup({ modelValue: "words" });
    const radios = wrapper.findAll('[role="radio"]');
    await radios[1].trigger("keydown", { key: "ArrowRight" });
    expect(wrapper.emitted("update:modelValue")?.[0]).toEqual(["json"]);
    await radios[3].trigger("keydown", { key: "ArrowDown" });
    expect(wrapper.emitted("update:modelValue")?.[1]).toEqual(["lines"]);
    await radios[0].trigger("keydown", { key: "End" });
    expect(wrapper.emitted("update:modelValue")?.[2]).toEqual(["json"]);
    wrapper.unmount();
  });

  it("does not emit for the active or a disabled option", async () => {
    const wrapper = mountGroup();
    const radios = wrapper.findAll('[role="radio"]');
    await radios[0].trigger("click");
    await radios[2].trigger("click");
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    await radios[1].trigger("click");
    expect(wrapper.emitted("update:modelValue")?.[0]).toEqual(["words"]);
    wrapper.unmount();
  });

  it("wraps long labels instead of overflowing, and grows for touch", () => {
    const wrapper = mountGroup();
    expect(wrapper.get('[role="radiogroup"]').classes()).toEqual(
      expect.arrayContaining(["flex-wrap", "max-w-full"]),
    );
    const radio = wrapper.get('[role="radio"]');
    expect(radio.classes()).toEqual(
      expect.arrayContaining(["whitespace-normal", "min-w-0", "pointer-coarse:min-h-9"]),
    );
    wrapper.unmount();
  });

  it("falls back to the first enabled option as the tab stop for an unknown value", () => {
    const wrapper = mountGroup({ modelValue: "stale" });
    expect(wrapper.findAll('[role="radio"]')[0].attributes("tabindex")).toBe("0");
    wrapper.unmount();
  });
});

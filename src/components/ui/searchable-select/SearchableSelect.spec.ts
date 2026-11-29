import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import type { SelectOptionSpec } from "@/tools/types";
import SearchableSelect from "./SearchableSelect.vue";

const spec: SelectOptionSpec = {
  kind: "select",
  id: "unit",
  label: "Unit",
  default: "seconds",
  options: ["Seconds", "Minutes", "Hours", "Months"].map((label) => ({
    value: label.toLowerCase(),
    label,
    synonyms: [],
  })),
};

function mountSelect(props: Record<string, unknown> = {}) {
  return mount(SearchableSelect, {
    props: { spec, modelValue: "seconds", ...props },
    attachTo: document.body,
  });
}

describe("SearchableSelect", () => {
  it("puts the trigger in the tab order with a real accessible name", () => {
    const wrapper = mountSelect({ id: "unit" });
    const trigger = wrapper.get("button");
    expect(trigger.attributes("tabindex")).toBe("0");
    expect(trigger.attributes("id")).toBe("unit");
    expect(trigger.attributes("aria-label")).toBe("Unit: Seconds");
    expect(trigger.attributes("aria-haspopup")).toBe("listbox");
    expect(trigger.attributes("aria-expanded")).toBe("false");
    wrapper.unmount();
  });

  it("takes its name from aria-label when one is passed", () => {
    const wrapper = mountSelect({ ariaLabel: "Rank foods by" });
    expect(wrapper.get("button").attributes("aria-label")).toBe("Rank foods by: Seconds");
    wrapper.unmount();
  });

  it("points at a visible label and its own value with aria-labelledby", () => {
    const wrapper = mountSelect({ ariaLabelledby: "unit-heading" });
    const trigger = wrapper.get("button");
    const ids = (trigger.attributes("aria-labelledby") ?? "").split(" ");
    expect(ids[0]).toBe("unit-heading");
    expect(wrapper.get(`[id="${ids[1]}"]`).text()).toBe("Seconds");
    expect(trigger.attributes("aria-label")).toBeUndefined();
    wrapper.unmount();
  });

  it("shows a muted placeholder for a blank value", () => {
    const wrapper = mountSelect({ modelValue: "", placeholder: "Choose one" });
    const value = wrapper.get("button span");
    expect(value.text()).toBe("Choose one");
    expect(value.classes()).toContain("text-muted-foreground");
    expect(wrapper.get("button").attributes("aria-label")).toBe("Unit: none selected");
    wrapper.unmount();
  });

  it("falls back to the raw value when it matches no option and has no placeholder", () => {
    const wrapper = mountSelect({ modelValue: "fortnights" });
    expect(wrapper.get("button span").text()).toBe("fortnights");
    wrapper.unmount();
  });

  it("selects by typed prefix while closed, like a native select", async () => {
    const wrapper = mountSelect();
    await wrapper.get("button").trigger("keydown", { key: "h" });
    expect(wrapper.emitted("update:modelValue")?.[0]).toEqual(["hours"]);
    wrapper.unmount();
  });

  it("opens on ArrowDown", async () => {
    const wrapper = mountSelect();
    const trigger = wrapper.get("button");
    await trigger.trigger("keydown", { key: "ArrowDown" });
    expect(trigger.attributes("aria-expanded")).toBe("true");
    wrapper.unmount();
  });

  it("ignores shortcuts with a modifier held", async () => {
    const wrapper = mountSelect();
    await wrapper.get("button").trigger("keydown", { key: "h", ctrlKey: true });
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    wrapper.unmount();
  });

  it("leaves the tab order and ignores keys when disabled", async () => {
    const wrapper = mountSelect({ disabled: true });
    const trigger = wrapper.get("button");
    expect(trigger.attributes("tabindex")).toBe("-1");
    expect(trigger.attributes("disabled")).toBeDefined();
    await trigger.trigger("keydown", { key: "ArrowDown" });
    await trigger.trigger("keydown", { key: "h" });
    expect(trigger.attributes("aria-expanded")).toBe("false");
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    wrapper.unmount();
  });
});

describe("SearchableSelect, open list", () => {
  const flush = async () => {
    for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  };

  it("renders the options into the document and keeps focus on its input", async () => {
    const wrapper = mountSelect();
    await wrapper.get("button").trigger("click");
    await flush();
    const options = [...document.querySelectorAll('[role="option"]')];
    expect(options.map((o) => o.textContent?.trim())).toEqual([
      "Seconds",
      "Minutes",
      "Hours",
      "Months",
    ]);
    expect(document.querySelector('[role="listbox"]')).not.toBeNull();
    wrapper.unmount();
  });

  it("moves the highlight to a typed prefix in a short list with no search field", async () => {
    const wrapper = mountSelect();
    await wrapper.get("button").trigger("keydown", { key: "ArrowDown" });
    await flush();
    const input = document.querySelector<HTMLInputElement>('input[role="combobox"]');
    expect(input).not.toBeNull();
    input!.value = "h";
    input!.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    const highlighted = document.querySelector('[role="option"][data-highlighted]');
    expect(highlighted?.textContent?.trim()).toBe("Hours");
    // A short list is never filtered: every option stays on screen.
    expect(document.querySelectorAll('[role="option"]').length).toBe(4);
    wrapper.unmount();
  });

  it("emits the chosen value and closes", async () => {
    const wrapper = mountSelect();
    const trigger = wrapper.get("button");
    await trigger.trigger("click");
    await flush();
    const months = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (o) => o.textContent?.trim() === "Months",
    );
    months!.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    months!.click();
    await flush();
    expect(wrapper.emitted("update:modelValue")?.[0]).toEqual(["months"]);
    expect(trigger.attributes("aria-expanded")).toBe("false");
    wrapper.unmount();
  });
});

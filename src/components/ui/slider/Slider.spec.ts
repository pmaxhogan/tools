import { flushPromises, mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import Slider from "./Slider.vue";

describe("Slider", () => {
  it("names the thumb, not the root, from aria-label", async () => {
    const wrapper = mount(Slider, {
      props: { modelValue: [40], min: 0, max: 100, ariaLabel: "Quality" },
      attachTo: document.body,
    });
    // The thumb learns its index, and with it its value, after mount.
    await flushPromises();
    const thumb = wrapper.get('[role="slider"]');
    expect(thumb.attributes("aria-label")).toBe("Quality");
    expect(thumb.attributes("aria-valuenow")).toBe("40");
    expect(thumb.attributes("aria-valuemin")).toBe("0");
    expect(thumb.attributes("aria-valuemax")).toBe("100");
    expect(wrapper.attributes("aria-label")).toBeUndefined();
    wrapper.unmount();
  });

  it("supports aria-labelledby and a spoken value", () => {
    const wrapper = mount(Slider, {
      props: {
        modelValue: [40],
        ariaLabel: "Quality",
        ariaLabelledby: "quality-label",
        valueText: (value: number) => `${value} percent`,
      },
      attachTo: document.body,
    });
    const thumb = wrapper.get('[role="slider"]');
    expect(thumb.attributes("aria-labelledby")).toBe("quality-label");
    expect(thumb.attributes("aria-valuetext")).toBe("40 percent");
    wrapper.unmount();
  });

  it("gives the thumb a hit area larger than its 16px face", () => {
    const wrapper = mount(Slider, { props: { modelValue: [1] }, attachTo: document.body });
    expect(wrapper.get('[role="slider"]').classes()).toEqual(
      expect.arrayContaining(["relative", "after:absolute", "after:-inset-2.5"]),
    );
    wrapper.unmount();
  });
});

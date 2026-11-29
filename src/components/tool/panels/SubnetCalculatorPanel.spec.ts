import { afterEach, describe, expect, it } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import SubnetCalculatorPanel from "./SubnetCalculatorPanel.vue";
import { meta } from "@/tools/subnet-calculator/meta";

afterEach(() => {
  history.replaceState(null, "", window.location.pathname);
});

describe("SubnetCalculatorPanel", () => {
  it("shows the result table and an equal split for a shared link", async () => {
    window.location.hash = "#i=192.168.0.0%2F24&split=4";
    const wrapper = mount(SubnetCalculatorPanel, { props: { meta }, attachTo: document.body });
    await flushPromises();

    const text = wrapper.text();
    expect(text).toContain("192.168.0.255");
    expect(text).toContain("192.168.0.64/26");
    expect(text).toContain("192.168.0.192/26");
    expect(wrapper.findAll("tbody tr")).toHaveLength(4);
    wrapper.unmount();
  });

  it("reports a bad network with its fix", async () => {
    window.location.hash = "#i=300.1.1.1%2F24";
    const wrapper = mount(SubnetCalculatorPanel, { props: { meta }, attachTo: document.body });
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain("0-255");
    wrapper.unmount();
  });

  it("recalculates when the network is retyped, IPv6 included", async () => {
    const wrapper = mount(SubnetCalculatorPanel, { props: { meta }, attachTo: document.body });
    await flushPromises();
    expect(wrapper.text()).toContain("Example input");

    await wrapper.get("#subnet-input").setValue("2001:db8::/48");
    expect(wrapper.text()).toContain("2001:db8::/50");
    expect(wrapper.text()).not.toContain("Example input");
    wrapper.unmount();
  });
});

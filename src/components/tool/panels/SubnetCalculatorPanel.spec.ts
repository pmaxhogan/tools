import { afterEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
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

  it("survives the split count arriving as a number (live QA blocker)", async () => {
    window.location.hash = "#i=10.20.4.0%2F22";
    const wrapper = mount(SubnetCalculatorPanel, { props: { meta }, attachTo: document.body });
    await flushPromises();

    await wrapper.get("#subnet-split").setValue("8");
    expect(wrapper.text()).toContain("10.20.4.128/25");

    // What an Input bound with type="number" hands back: a number, not text.
    const box = wrapper
      .findAllComponents({ name: "Input" })
      .find((c) => c.attributes("id") === "subnet-split");
    box?.vm.$emit("update:modelValue", 2);
    await flushPromises();
    expect(wrapper.text()).toContain("10.20.6.0/23");
    wrapper.unmount();
  });

  it("does not raise a red error for a network too small to split", async () => {
    window.location.hash = "#i=192.168.1.37";
    const wrapper = mount(SubnetCalculatorPanel, { props: { meta }, attachTo: document.body });
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("past /32");
    wrapper.unmount();
  });

  it("keeps Aggregate usable with no network entered", async () => {
    window.location.hash = "#tab=aggregate&list=10.0.0.0%2F24%2010.0.1.0%2F24";
    const wrapper = mount(SubnetCalculatorPanel, { props: { meta }, attachTo: document.body });
    await flushPromises();
    await wrapper.get("#subnet-input").setValue("");
    expect(wrapper.text()).toContain("10.0.0.0/23");
    wrapper.unmount();
  });

  it("renders the worked example on the server, so hydration does not move the page", async () => {
    const app = createSSRApp({ render: () => h(SubnetCalculatorPanel, { meta }) });
    app.provide("toolSlug", meta.slug);
    app.provide("toolName", meta.name);
    const html = await renderToString(app);
    expect(html).toContain("Example input");
    expect(html).toContain("10.20.7.255");
    expect(html).toContain("Planning tool");
    expect(html).toContain("10.20.5.0/24");
  });

  it("hydrates the server HTML without a mismatch", async () => {
    const app = createSSRApp({ render: () => h(SubnetCalculatorPanel, { meta }) });
    app.provide("toolSlug", meta.slug);
    app.provide("toolName", meta.name);
    const html = await renderToString(app);

    const host = document.createElement("div");
    host.innerHTML = html;
    document.body.appendChild(host);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const client = createSSRApp({ render: () => h(SubnetCalculatorPanel, { meta }) });
    client.provide("toolSlug", meta.slug);
    client.provide("toolName", meta.name);
    client.mount(host);
    await flushPromises();
    const noise = [...warn.mock.calls, ...error.mock.calls].map((c) => String(c[0]));
    warn.mockRestore();
    error.mockRestore();
    expect(noise.filter((m) => /hydrat|mismatch/i.test(m))).toEqual([]);
    expect(host.textContent).toContain("Example input");
    client.unmount();
    host.remove();
  });

  it("writes the split count to the fragment even on the example network", async () => {
    const wrapper = mount(SubnetCalculatorPanel, { props: { meta }, attachTo: document.body });
    await flushPromises();
    expect(wrapper.text()).toContain("Example input");

    await wrapper.get("#subnet-split").setValue("8");
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(window.location.hash).toContain("split=8");
    expect(decodeURIComponent(window.location.hash)).toContain("i=10.20.4.0/22");
    wrapper.unmount();
  });
});

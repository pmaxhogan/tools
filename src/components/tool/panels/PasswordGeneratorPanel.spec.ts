import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it } from "vitest";
import PasswordGeneratorPanel from "./PasswordGeneratorPanel.vue";
import UuidGeneratorPanel from "./UuidGeneratorPanel.vue";
import { meta as passwordMeta } from "@/tools/password-generator/meta";
import { meta as uuidMeta } from "@/tools/uuid/meta";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

beforeEach(() => {
  history.replaceState(null, "", window.location.pathname);
});

describe("PasswordGeneratorPanel", () => {
  it("shows a 20 character password on mount and a new one on Regenerate", async () => {
    const wrapper = mount(PasswordGeneratorPanel, { props: { meta: passwordMeta } });
    await flushPromises();
    const value = () => wrapper.get('[data-testid="generated-value"]').text();
    const before = value();
    expect(before).toHaveLength(20);
    const regenerate = wrapper.findAll("button").find((b) => b.text().includes("Regenerate"));
    await regenerate!.trigger("click");
    expect(value()).toHaveLength(20);
    expect(value()).not.toBe(before);
    wrapper.unmount();
  });

  it("regenerates on R and never writes the value to the fragment", async () => {
    const wrapper = mount(PasswordGeneratorPanel, {
      props: { meta: passwordMeta },
      attachTo: document.body,
    });
    await flushPromises();
    const el = wrapper.get('[data-testid="generated-value"]');
    const before = el.text();
    await el.trigger("keydown", { key: "r" });
    const after = wrapper.get('[data-testid="generated-value"]').text();
    expect(after).not.toBe(before);
    expect(decodeURIComponent(window.location.hash)).not.toContain(after);
    wrapper.unmount();
  });

  it("restores settings from the fragment and lists a batch", async () => {
    history.replaceState(null, "", "#mode=pin&pinLength=8&count=3");
    const wrapper = mount(PasswordGeneratorPanel, { props: { meta: passwordMeta } });
    await flushPromises();
    expect(wrapper.get('[data-testid="generated-value"]').text()).toMatch(/^[0-9]{8}$/);
    expect(wrapper.get('[data-testid="bulk-list"]').findAll("li")).toHaveLength(3);
    wrapper.unmount();
  });
});

describe("UuidGeneratorPanel", () => {
  it("lists five v4 UUIDs on mount", async () => {
    const wrapper = mount(UuidGeneratorPanel, { props: { meta: uuidMeta } });
    await flushPromises();
    const rows = wrapper.get('[data-testid="uuid-list"]').findAll("li");
    expect(rows).toHaveLength(5);
    expect(rows[0]!.find("span.font-mono").text()).toMatch(UUID_RE);
    wrapper.unmount();
  });

  it("builds a v5 UUID from the fragment and applies format toggles", async () => {
    history.replaceState(null, "", "#version=v5&name=www.example.com&uppercase=true&braces=true");
    const wrapper = mount(UuidGeneratorPanel, { props: { meta: uuidMeta } });
    await flushPromises();
    const rows = wrapper.get('[data-testid="uuid-list"]').findAll("li");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("{2ED6657D-E927-568B-95E1-2665A8AEA6A2}");
    wrapper.unmount();
  });

  it("decodes a pasted UUID in the inspector", async () => {
    const wrapper = mount(UuidGeneratorPanel, { props: { meta: uuidMeta } });
    await flushPromises();
    await wrapper.get("#uuid-probe").setValue("017F22E2-79B0-7CC3-98C4-DC0C0C07398F");
    expect(wrapper.text()).toContain("2022-02-22T19:22:22.000Z");
    await wrapper.get("#uuid-probe").setValue("nope");
    expect(wrapper.text()).toContain("That is not a UUID.");
    wrapper.unmount();
  });
});

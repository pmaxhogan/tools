/**
 * Regressions from the browser QA pass over the Password and UUID panels:
 * typed number boxes, the page-level R shortcut, the seeded Regenerate, and
 * the reserved (invisible) cards in the server rendered HTML.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { renderToString } from "vue/server-renderer";
import { createSSRApp } from "vue";
import { beforeEach, describe, expect, it } from "vitest";
import PasswordGeneratorPanel from "./PasswordGeneratorPanel.vue";
import UuidGeneratorPanel from "./UuidGeneratorPanel.vue";
import { meta as passwordMeta } from "@/tools/password-generator/meta";
import { meta as uuidMeta } from "@/tools/uuid/meta";

beforeEach(() => {
  history.replaceState(null, "", window.location.pathname);
});

function passwordValue(wrapper: ReturnType<typeof mount>): string {
  return wrapper.get('[data-testid="generated-value"]').text();
}

describe("PasswordGeneratorPanel, QA round 2", () => {
  it("shows the current length in the number box and takes a typed value", async () => {
    const wrapper = mount(PasswordGeneratorPanel, {
      props: { meta: passwordMeta },
      attachTo: document.body,
    });
    await flushPromises();
    const box = wrapper.get<HTMLInputElement>("#pw-length");
    expect(box.element.value).toBe("20");

    // "2" alone is below the minimum, so nothing changes until "24".
    box.element.value = "2";
    await box.trigger("input");
    expect(passwordValue(wrapper)).toHaveLength(20);
    expect(box.element.value).toBe("2");
    box.element.value = "24";
    await box.trigger("input");
    expect(passwordValue(wrapper)).toHaveLength(24);
    expect(box.element.value).toBe("24");

    // Out of range clamps on change, not while typing.
    box.element.value = "500";
    await box.trigger("input");
    expect(box.element.value).toBe("500");
    await box.trigger("change");
    expect(box.element.value).toBe("128");
    expect(passwordValue(wrapper)).toHaveLength(128);
    wrapper.unmount();
  });

  it("reaches batch mode by typing a count", async () => {
    const wrapper = mount(PasswordGeneratorPanel, { props: { meta: passwordMeta } });
    await flushPromises();
    const box = wrapper.get<HTMLInputElement>("#pw-count");
    expect(box.element.value).toBe("1");
    box.element.value = "5";
    await box.trigger("input");
    await box.trigger("change");
    expect(wrapper.get('[data-testid="bulk-list"]').findAll("li")).toHaveLength(5);
    wrapper.unmount();
  });

  it("regenerates on R pressed with focus on the body, but not in a text field", async () => {
    const wrapper = mount(PasswordGeneratorPanel, {
      props: { meta: passwordMeta },
      attachTo: document.body,
    });
    await flushPromises();
    const before = passwordValue(wrapper);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true }));
    await flushPromises();
    const after = passwordValue(wrapper);
    expect(after).not.toBe(before);

    await wrapper.get("#pw-exclude").trigger("keydown", { key: "r" });
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "r", ctrlKey: true, bubbles: true }),
    );
    await flushPromises();
    expect(passwordValue(wrapper)).toBe(after);

    wrapper.unmount();
    // The listener is gone with the panel.
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true }));
  });

  it("disables Regenerate and says why while a seed is set", async () => {
    const wrapper = mount(PasswordGeneratorPanel, { props: { meta: passwordMeta } });
    await flushPromises();
    const regenerate = () =>
      wrapper.findAll("button").find((b) => b.text().includes("Regenerate"))!;
    expect(regenerate().attributes("disabled")).toBeUndefined();
    await wrapper.get("#pw-seed").setValue("abc");
    expect(regenerate().attributes("disabled")).toBeDefined();
    expect(wrapper.text()).toContain("Fixed while a seed is set");
    wrapper.unmount();
  });

  it("reserves the value card, invisibly, in the server rendered HTML", async () => {
    const html = await renderToString(createSSRApp(PasswordGeneratorPanel, { meta: passwordMeta }));
    expect(html).toContain("invisible");
    expect(html).toContain("0".repeat(20));
    expect(html).not.toContain('data-testid="generated-value"');
    expect(html).toContain("bits of entropy");
  });
});

describe("UuidGeneratorPanel, QA round 2", () => {
  it("takes a typed count of 200", async () => {
    const wrapper = mount(UuidGeneratorPanel, { props: { meta: uuidMeta } });
    await flushPromises();
    const box = wrapper.get<HTMLInputElement>("#uuid-count");
    expect(box.element.value).toBe("5");
    for (const text of ["2", "20", "200"]) {
      box.element.value = text;
      await box.trigger("input");
      expect(box.element.value).toBe(text);
    }
    await box.trigger("change");
    expect(wrapper.get('[data-testid="uuid-list"]').findAll("li")).toHaveLength(200);
    wrapper.unmount();
  });

  it("lists a v7 batch in sorted order", async () => {
    history.replaceState(null, "", "#version=v7&count=50");
    const wrapper = mount(UuidGeneratorPanel, { props: { meta: uuidMeta } });
    await flushPromises();
    const values = wrapper
      .get('[data-testid="uuid-list"]')
      .findAll("[data-uuid]")
      .map((el) => el.text());
    expect(values).toHaveLength(50);
    expect([...values].sort()).toEqual(values);
    wrapper.unmount();
  });

  it("generates the empty-name v5 and keeps Inspect on every row", async () => {
    history.replaceState(null, "", "#version=v5");
    const wrapper = mount(UuidGeneratorPanel, { props: { meta: uuidMeta } });
    await flushPromises();
    const list = wrapper.get('[data-testid="uuid-list"]');
    expect(list.text()).toContain("4ebd0208-8328-5d69-8c44-ec50939c0967");
    const inspect = list.get('button[aria-label="Inspect UUID 1"]');
    expect(inspect.classes()).not.toContain("hidden");
    await inspect.trigger("click");
    expect(wrapper.get<HTMLInputElement>("#uuid-probe").element.value).toBe(
      "4ebd0208-8328-5d69-8c44-ec50939c0967",
    );
    wrapper.unmount();
  });

  it("reserves five invisible rows in the server rendered HTML", async () => {
    const html = await renderToString(createSSRApp(UuidGeneratorPanel, { meta: uuidMeta }));
    expect(html).toContain("invisible");
    expect(html.split("00000000-0000-0000-0000-000000000000").length - 1).toBe(5);
    expect(html).not.toContain('data-testid="uuid-list"');
  });
});

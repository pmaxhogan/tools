/**
 * Smoke tests for the character counter, base converter and Morse panels:
 * each mounts, shows its worked example, reacts to typing, and round trips a
 * shared link. The math itself is covered by the tool directories' own tests.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it } from "vitest";
import BaseConverterPanel from "./BaseConverterPanel.vue";
import CharacterCounterPanel from "./CharacterCounterPanel.vue";
import MorseCodePanel from "./MorseCodePanel.vue";
import { meta as baseMeta } from "@/tools/base-converter/meta";
import { meta as counterMeta } from "@/tools/character-counter/meta";
import { meta as morseMeta } from "@/tools/morse-code-translator/meta";

const provide = { toolSlug: "test", toolName: "Test" };

beforeEach(() => {
  history.replaceState(null, "", window.location.pathname);
});

async function settle(): Promise<void> {
  await flushPromises();
  await new Promise((resolve) => setTimeout(resolve, 10));
  await flushPromises();
}

describe("CharacterCounterPanel", () => {
  it("counts a shared link's text and reports an exceeded limit", async () => {
    history.replaceState(null, "", `#i=${encodeURIComponent("one two three")}&limit=2&unit=words`);
    const wrapper = mount(CharacterCounterPanel, {
      props: { meta: counterMeta },
      global: { provide },
    });
    await settle();
    const tiles = wrapper.get('[data-testid="tiles"]').text();
    expect(tiles).toContain("Characters13");
    expect(tiles).toContain("Words3");
    expect(wrapper.text()).toContain("Your limit (2 words)");
    expect(wrapper.text()).toContain("1 over");
    wrapper.unmount();
  });

  it("recounts on typing and writes short text to the fragment", async () => {
    history.replaceState(null, "", "#i=seed");
    const wrapper = mount(CharacterCounterPanel, {
      props: { meta: counterMeta },
      global: { provide },
    });
    await settle();
    await wrapper.get("textarea").setValue("hello world");
    await settle();
    expect(wrapper.get('[data-testid="tiles"]').text()).toContain("Words2");
    expect(decodeURIComponent(window.location.hash)).toContain("i=hello+world");
    wrapper.unmount();
  });

  it("shows where a character limit cuts the text", async () => {
    history.replaceState(null, "", `#i=${"a".repeat(70)}`);
    const wrapper = mount(CharacterCounterPanel, {
      props: { meta: counterMeta },
      global: { provide },
    });
    await settle();
    const link = wrapper.findAll("button").find((b) => b.text().includes("Show where"));
    await link!.trigger("click");
    expect(wrapper.get('[data-testid="overflow"]').text()).toContain("Meta title");
    wrapper.unmount();
  });
});

describe("BaseConverterPanel", () => {
  const row = (wrapper: ReturnType<typeof mount>, id: string) =>
    wrapper.get(`input[data-base="${id}"]`);
  const val = (wrapper: ReturnType<typeof mount>, id: string) =>
    (row(wrapper, id).element as HTMLInputElement).value;

  it("fills every row from a legacy link", async () => {
    history.replaceState(null, "", "#i=ff&inputBase=16");
    const wrapper = mount(BaseConverterPanel, { props: { meta: baseMeta } });
    await settle();
    expect(val(wrapper, "dec")).toBe("255");
    expect(val(wrapper, "bin")).toBe("1111 1111");
    expect(val(wrapper, "oct")).toBe("377");
    wrapper.unmount();
  });

  it("updates the other rows when one is edited", async () => {
    history.replaceState(null, "", "#i=1");
    const wrapper = mount(BaseConverterPanel, { props: { meta: baseMeta } });
    await settle();
    const hex = row(wrapper, "hex");
    await hex.trigger("focus");
    await hex.setValue("0x1F");
    expect(val(wrapper, "dec")).toBe("31");
    expect(val(wrapper, "hex")).toBe("0x1F");
    expect(window.location.hash).toContain("i=31");
    wrapper.unmount();
  });

  it("offers to read letters typed into decimal as hexadecimal", async () => {
    history.replaceState(null, "", "#i=1");
    const wrapper = mount(BaseConverterPanel, { props: { meta: baseMeta } });
    await settle();
    const dec = row(wrapper, "dec");
    await dec.trigger("focus");
    await dec.setValue("ff");
    const rescue = wrapper.findAll("button").find((b) => b.text().includes("Read as hexadecimal"));
    expect(rescue).toBeTruthy();
    await rescue!.trigger("click");
    expect(val(wrapper, "dec")).toBe("255");
    wrapper.unmount();
  });

  it("shows two's complement at a fixed width and flips a bit", async () => {
    history.replaceState(null, "", "#i=-42&w=8");
    const wrapper = mount(BaseConverterPanel, { props: { meta: baseMeta } });
    await settle();
    expect(val(wrapper, "bin")).toBe("1101 0110");
    expect(val(wrapper, "hex")).toBe("d6");
    expect(val(wrapper, "dec")).toBe("-42");
    const bit0 = wrapper.get('[data-testid="bit-grid"] button[aria-label="Bit 0"]');
    await bit0.trigger("click");
    expect(val(wrapper, "dec")).toBe("-41");
    wrapper.unmount();
  });
});

describe("MorseCodePanel", () => {
  const areas = (wrapper: ReturnType<typeof mount>) =>
    wrapper.findAll("textarea").map((t) => (t.element as HTMLTextAreaElement).value);

  it("encodes the example and translates in both directions", async () => {
    const wrapper = mount(MorseCodePanel, { props: { meta: morseMeta } });
    await settle();
    expect(areas(wrapper)).toEqual(["SOS", "... --- ..."]);
    await wrapper.get("#mc-morse").setValue(".... ..");
    expect(areas(wrapper)[0]).toBe("HI");
    await wrapper.get("#mc-text").setValue("a b");
    expect(areas(wrapper)[1]).toBe(".- / -...");
    wrapper.unmount();
  });

  it("names characters it cannot send and keeps going", async () => {
    history.replaceState(null, "", `#i=${encodeURIComponent("a~b")}`);
    const wrapper = mount(MorseCodePanel, { props: { meta: morseMeta } });
    await settle();
    expect(areas(wrapper)[1]).toBe(".- # -...");
    expect(wrapper.get('[data-testid="unknown-note"]').text()).toContain("~");
    wrapper.unmount();
  });

  it("decodes a legacy link that carried Morse", async () => {
    history.replaceState(
      null,
      "",
      `#i=${encodeURIComponent("... --- ...")}&separator=space&wpm=15`,
    );
    const wrapper = mount(MorseCodePanel, { props: { meta: morseMeta } });
    await settle();
    expect(areas(wrapper)[0]).toBe("SOS");
    expect(wrapper.text()).toContain("15 WPM");
    wrapper.unmount();
  });
});

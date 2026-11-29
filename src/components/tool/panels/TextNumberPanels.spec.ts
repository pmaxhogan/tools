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

describe("round 2 regressions", () => {
  const val = (wrapper: ReturnType<typeof mount>, selector: string) =>
    (wrapper.get(selector).element as HTMLInputElement).value;

  /** One real keystroke: change the DOM value, then fire the native event. */
  async function type(wrapper: ReturnType<typeof mount>, selector: string, text: string) {
    const el = wrapper.get(selector).element as HTMLInputElement;
    el.value = text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    await flushPromises();
  }

  it("lets a base row be typed into one key at a time without reformatting it", async () => {
    history.replaceState(null, "", "#i=5");
    const wrapper = mount(BaseConverterPanel, { props: { meta: baseMeta } });
    await settle();
    await wrapper.get('input[data-base="dec"]').trigger("focus");
    await type(wrapper, 'input[data-base="dec"]', "57");
    expect(val(wrapper, 'input[data-base="dec"]')).toBe("57");
    expect(val(wrapper, 'input[data-base="hex"]')).toBe("39");
    await type(wrapper, 'input[data-base="dec"]', "5712");
    // Still the raw draft: grouping it to 5,712 would move the caret mid edit.
    expect(val(wrapper, 'input[data-base="dec"]')).toBe("5712");
    await type(wrapper, 'input[data-base="hex"]', "xyz");
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it("shows the custom base on first load and accepts a new one", async () => {
    history.replaceState(null, "", "#i=10");
    const wrapper = mount(BaseConverterPanel, { props: { meta: baseMeta } });
    await settle();
    expect(val(wrapper, "#bc-radix")).toBe("62");
    const el = wrapper.get("#bc-radix").element as HTMLInputElement;
    el.value = "7";
    el.dispatchEvent(new Event("change", { bubbles: true }));
    await flushPromises();
    expect(val(wrapper, 'input[data-base="custom"]')).toBe("13");
    wrapper.unmount();
  });

  it("counts the sign bit in the overflow notice and locks the grid", async () => {
    history.replaceState(null, "", "#i=-129&w=8");
    const wrapper = mount(BaseConverterPanel, { props: { meta: baseMeta } });
    await settle();
    expect(wrapper.text()).toContain("needs 9 bits as a signed number");
    const bit = wrapper.get('[data-testid="bit-grid"] button[aria-label="Bit 0"]');
    expect(bit.attributes("disabled")).toBeDefined();
    wrapper.unmount();
  });

  it("says so when a link's number cannot be read, and keeps one bit in the tab order", async () => {
    history.replaceState(null, "", "#i=zzz");
    const wrapper = mount(BaseConverterPanel, { props: { meta: baseMeta } });
    await settle();
    expect(wrapper.get('[data-testid="link-error"]').text()).toContain("zzz");
    const stops = wrapper
      .findAll('[data-testid="bit-grid"] button')
      .filter((b) => b.attributes("tabindex") === "0");
    expect(stops).toHaveLength(1);
    wrapper.unmount();
  });

  it("accepts a typed custom limit in the character counter", async () => {
    history.replaceState(null, "", "#i=one+two+three");
    const wrapper = mount(CharacterCounterPanel, {
      props: { meta: counterMeta },
      global: { provide },
    });
    await settle();
    await type(wrapper, "#cc-limit", "1");
    await type(wrapper, "#cc-limit", "10");
    expect(val(wrapper, "#cc-limit")).toBe("10");
    expect(wrapper.text()).toContain("Your limit (10 characters)");
    expect(window.location.hash).toContain("limit=10");
    wrapper.unmount();
  });

  it("notes when the text is too long for a share link", async () => {
    history.replaceState(null, "", "#i=seed");
    const wrapper = mount(CharacterCounterPanel, {
      props: { meta: counterMeta },
      global: { provide },
    });
    await settle();
    expect(wrapper.find('[data-testid="link-note"]').exists()).toBe(false);
    await wrapper.get("textarea").setValue("a".repeat(2001));
    await settle();
    expect(wrapper.find('[data-testid="link-note"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it("keeps Farnsworth off when the Morse speed is raised, and restores a linked setting", async () => {
    history.replaceState(null, "", "#i=SOS&wpm=30&fw=20");
    const linked = mount(MorseCodePanel, { props: { meta: morseMeta } });
    await settle();
    expect(linked.text()).toContain("30 WPM");
    expect(linked.text()).toContain("20 WPM");
    linked.unmount();

    history.replaceState(null, "", "#i=SOS&wpm=40");
    const wrapper = mount(MorseCodePanel, { props: { meta: morseMeta } });
    await settle();
    expect(wrapper.get("#mc-fw").text()).toContain("off");
    wrapper.unmount();
  });

  it("uses one play button and reserves the strip before anything is keyed", async () => {
    history.replaceState(null, "", "#i=SOS");
    const wrapper = mount(MorseCodePanel, { props: { meta: morseMeta } });
    await settle();
    expect(wrapper.findAll('[data-testid="play"]')).toHaveLength(1);
    await wrapper.get("#mc-text").setValue("");
    expect(wrapper.find('[data-testid="strip"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it("rewrites typed Morse when the word separator changes, and folds an ellipsis", async () => {
    const wrapper = mount(MorseCodePanel, { props: { meta: morseMeta } });
    await settle();
    await wrapper.get("#mc-morse").setValue(`${String.fromCodePoint(0x2026)} --- ... / .`);
    const morse = () => (wrapper.get("#mc-morse").element as HTMLTextAreaElement).value;
    expect(morse()).toBe("... --- ... / .");
    const wide = wrapper.findAll('[role="radio"]').find((r) => r.text().includes("Wide space"));
    await wide!.trigger("click");
    expect(morse()).toBe("... --- ...   .");
    wrapper.unmount();
  });
});

describe("round 3 regressions", () => {
  const val = (wrapper: ReturnType<typeof mount>, selector: string) =>
    (wrapper.get(selector).element as HTMLInputElement).value;

  it("clamps an out of range custom base, shows it in the box and says so", async () => {
    history.replaceState(null, "", "#i=10&r=7");
    const wrapper = mount(BaseConverterPanel, { props: { meta: baseMeta } });
    await settle();
    const el = wrapper.get("#bc-radix").element as HTMLInputElement;
    el.value = "99";
    el.dispatchEvent(new Event("change", { bubbles: true }));
    await flushPromises();
    expect(el.value).toBe("62");
    expect(wrapper.get('[data-testid="radix-note"]').text()).toContain("2 to 62");
    el.value = "1";
    el.dispatchEvent(new Event("change", { bubbles: true }));
    await flushPromises();
    expect(el.value).toBe("2");
    el.value = "16";
    el.dispatchEvent(new Event("change", { bubbles: true }));
    await flushPromises();
    expect(wrapper.find('[data-testid="radix-note"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("reads a prefixed value typed into another row, but keeps a row's own reading", async () => {
    history.replaceState(null, "", "#i=1");
    const wrapper = mount(BaseConverterPanel, { props: { meta: baseMeta } });
    await settle();
    const type = async (id: string, text: string) => {
      const el = wrapper.get(`input[data-base="${id}"]`).element as HTMLInputElement;
      el.dispatchEvent(new Event("focus"));
      el.value = text;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      await flushPromises();
      el.dispatchEvent(new Event("blur"));
      await flushPromises();
    };
    await type("dec", "0xFF");
    expect(val(wrapper, 'input[data-base="oct"]')).toBe("377");
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    await type("hex", "0b1");
    expect(val(wrapper, 'input[data-base="dec"]')).toBe("177");
    wrapper.unmount();
  });

  it("renders the example and its chip before mount, so hydration moves nothing", async () => {
    const { renderToString } = await import("vue/server-renderer");
    const { createSSRApp } = await import("vue");
    const html = await renderToString(
      createSSRApp(CharacterCounterPanel, { meta: counterMeta }).provide("toolSlug", "test"),
    );
    expect(html).toContain("Example text");
    expect(html).toContain("Clear example");
  });

  it("flags a custom limit that is not a positive whole number", async () => {
    history.replaceState(null, "", "#i=abc");
    const wrapper = mount(CharacterCounterPanel, {
      props: { meta: counterMeta },
      global: { provide },
    });
    await settle();
    const el = wrapper.get("#cc-limit").element as HTMLInputElement;
    el.value = "-5";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    await flushPromises();
    expect(wrapper.text()).toContain("Enter a whole number, 1 or more.");
    wrapper.unmount();
  });

  it("moves focus to Play when Stop is used", async () => {
    history.replaceState(null, "", "#i=SOS");
    const wrapper = mount(MorseCodePanel, { props: { meta: morseMeta }, attachTo: document.body });
    await settle();
    const stopButton = wrapper.findAll("button").find((b) => b.text().trim() === "Stop");
    (stopButton!.element as HTMLButtonElement).removeAttribute("disabled");
    await stopButton!.trigger("click");
    expect(document.activeElement).toBe(wrapper.get('[data-testid="play"]').element);
    wrapper.unmount();
  });
});

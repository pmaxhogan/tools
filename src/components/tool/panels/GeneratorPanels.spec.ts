/**
 * Smoke tests for the four generator panels: each mounts, shows a result from
 * its defaults, and restores a shared link. Runs in the "components" project.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it } from "vitest";
import FakeDataGeneratorPanel from "./FakeDataGeneratorPanel.vue";
import LoremIpsumPanel from "./LoremIpsumPanel.vue";
import PlaceholderImagePanel from "./PlaceholderImagePanel.vue";
import RandomPickerPanel from "./RandomPickerPanel.vue";
import { meta as fakeMeta } from "@/tools/fake-data-generator/meta";
import { meta as loremMeta } from "@/tools/lorem-ipsum-generator/meta";
import { meta as placeholderMeta } from "@/tools/placeholder-image/meta";
import { meta as pickerMeta } from "@/tools/random-picker/meta";

beforeEach(() => {
  history.replaceState(null, "", window.location.pathname);
});

function button(wrapper: ReturnType<typeof mount>, text: string) {
  // Mode switches are radios; skip them so "Pick" means the draw button.
  const found = wrapper
    .findAll("button")
    .find((b) => b.attributes("role") !== "radio" && b.text().includes(text));
  if (!found) throw new Error(`no button containing "${text}"`);
  return found;
}

describe("FakeDataGeneratorPanel", () => {
  it("previews the Users preset and builds JSON output", async () => {
    const wrapper = mount(FakeDataGeneratorPanel, { props: { meta: fakeMeta } });
    await flushPromises();
    const headers = wrapper.findAll("thead th").map((th) => th.text());
    expect(headers).toEqual(["id", "name", "email", "city", "signed_up", "active"]);
    expect(wrapper.findAll("tbody tr")).toHaveLength(8);
    expect(wrapper.get("pre").text().startsWith("[")).toBe(true);
    expect(wrapper.text()).toContain("100 rows");
    expect(wrapper.text()).toContain("Showing the first 200 lines");
    wrapper.unmount();
  });

  it("restores a schema, seed and format from the fragment", async () => {
    history.replaceState(null, "", "#s=n:sequence:5:5;k:constant:x&n=3&fmt=csv&seed=abc");
    const wrapper = mount(FakeDataGeneratorPanel, { props: { meta: fakeMeta } });
    await flushPromises();
    expect(wrapper.get("pre").text()).toBe("n,k\n5,x\n10,x\n15,x");
    wrapper.unmount();
  });

  it("maps a legacy type link onto a schema", async () => {
    history.replaceState(null, "", "#type=companies&count=2&seed=old");
    const wrapper = mount(FakeDataGeneratorPanel, { props: { meta: fakeMeta } });
    await flushPromises();
    expect(wrapper.findAll("thead th").map((th) => th.text())).toEqual([
      "company",
      "department",
      "tagline",
    ]);
    expect(wrapper.findAll("tbody tr")).toHaveLength(2);
    wrapper.unmount();
  });

  it("names a schema problem instead of generating", async () => {
    history.replaceState(null, "", "#s=a:word;a:uuid");
    const wrapper = mount(FakeDataGeneratorPanel, { props: { meta: fakeMeta } });
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('both named "a"');
    wrapper.unmount();
  });
});

describe("RandomPickerPanel", () => {
  it("draws only when asked, then shows the pick", async () => {
    const wrapper = mount(RandomPickerPanel, { props: { meta: pickerMeta } });
    await flushPromises();
    expect(wrapper.text()).toContain("7 items");
    expect(wrapper.get('[role="status"]').text()).toBe("");
    expect(wrapper.text()).toContain("Nothing is picked until you ask");
    await button(wrapper, "Pick").trigger("click");
    const status = wrapper.get('[role="status"]').text();
    expect(status).toContain("Picked 1 of 7");
    expect(status).toContain("Cryptographic randomness");
    wrapper.unmount();
  });

  it("repeats a seeded team split from a legacy link", async () => {
    history.replaceState(null, "", "#i=A%0AB%0AC%0AD%0AE&mode=teams&count=2&seed=sprint");
    const texts: string[] = [];
    for (let i = 0; i < 2; i++) {
      const wrapper = mount(RandomPickerPanel, { props: { meta: pickerMeta } });
      await flushPromises();
      await button(wrapper, "Make teams").trigger("click");
      const status = wrapper.get('[role="status"]').text();
      expect(status).toContain("5 names in 2 teams");
      expect(status).toContain('Seed "sprint", draw 1');
      texts.push(status);
      wrapper.unmount();
    }
    expect(texts[0]).toBe(texts[1]);
  });

  it("reads dice notation from a legacy link and rolls it", async () => {
    history.replaceState(null, "", "#i=2d6%2B3&mode=dice&seed=x");
    const wrapper = mount(RandomPickerPanel, { props: { meta: pickerMeta } });
    await flushPromises();
    await button(wrapper, "Roll").trigger("click");
    expect(wrapper.get('[role="status"]').text()).toContain("Rolled 2d6+3");
    wrapper.unmount();
  });

  it("explains an impossible pick", async () => {
    history.replaceState(null, "", "#i=A%0AB&count=5");
    const wrapper = mount(RandomPickerPanel, { props: { meta: pickerMeta } });
    await flushPromises();
    await button(wrapper, "Pick").trigger("click");
    expect(wrapper.get('[role="alert"]').text()).toContain("Cannot pick 5");
    wrapper.unmount();
  });
});

describe("PlaceholderImagePanel", () => {
  it("renders the default image and its text forms", async () => {
    const wrapper = mount(PlaceholderImagePanel, { props: { meta: placeholderMeta } });
    await flushPromises();
    const img = wrapper.get('[data-testid="placeholder-preview"]');
    expect(img.attributes("src")).toMatch(/^data:image\/svg\+xml,/);
    expect(img.attributes("width")).toBe("600");
    expect(wrapper.text()).toContain("/api/placeholder-image");
    wrapper.unmount();
  });

  it("restores size and colors from the fragment and applies a preset", async () => {
    history.replaceState(null, "", "#width=300&height=100&background=%23000&label=Hi");
    const wrapper = mount(PlaceholderImagePanel, { props: { meta: placeholderMeta } });
    await flushPromises();
    const img = () => wrapper.get('[data-testid="placeholder-preview"]');
    expect(img().attributes("width")).toBe("300");
    expect(decodeURIComponent(img().attributes("src")!)).toContain(">Hi<");
    await button(wrapper, "Open Graph").trigger("click");
    expect(img().attributes("width")).toBe("1200");
    expect(img().attributes("height")).toBe("630");
    wrapper.unmount();
  });

  it("shows the error for a bad color from a link", async () => {
    history.replaceState(null, "", "#background=nope");
    const wrapper = mount(PlaceholderImagePanel, { props: { meta: placeholderMeta } });
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain("not a valid hex color");
    wrapper.unmount();
  });
});

describe("LoremIpsumPanel", () => {
  it("shows five paragraphs by default and keeps them until Regenerate", async () => {
    const wrapper = mount(LoremIpsumPanel, { props: { meta: loremMeta } });
    await flushPromises();
    const text = () => wrapper.get('[data-testid="lorem-output"]').text();
    const before = text();
    expect(before.startsWith("Lorem ipsum dolor sit amet")).toBe(true);
    expect(wrapper.text()).toContain("5 paragraphs");
    await button(wrapper, "Regenerate").trigger("click");
    expect(text()).not.toBe(before);
    wrapper.unmount();
  });

  it("reproduces a seeded link exactly", async () => {
    history.replaceState(null, "", "#i=my-design-mockup&units=characters&count=160");
    const outputs: string[] = [];
    for (let i = 0; i < 2; i++) {
      const wrapper = mount(LoremIpsumPanel, { props: { meta: loremMeta } });
      await flushPromises();
      outputs.push(wrapper.get('[data-testid="lorem-output"]').text());
      wrapper.unmount();
    }
    expect(outputs[0]).toBe(outputs[1]);
    expect(outputs[0]!.length).toBeGreaterThanOrEqual(159);
    expect(outputs[0]!.length).toBeLessThanOrEqual(160);
  });
});

describe("round 2 regressions", () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("no panel rewrites the address bar on an untouched visit", async () => {
    const panels = [
      [FakeDataGeneratorPanel, fakeMeta],
      [RandomPickerPanel, pickerMeta],
      [PlaceholderImagePanel, placeholderMeta],
      [LoremIpsumPanel, loremMeta],
    ] as const;
    for (const [panel, meta] of panels) {
      history.replaceState(null, "", window.location.pathname);
      const wrapper = mount(panel, { props: { meta } });
      await flushPromises();
      await wait(350);
      expect(window.location.hash).toBe("");
      wrapper.unmount();
    }
  });

  it("random picker: Ctrl+Enter in the dice box rolls once", async () => {
    history.replaceState(null, "", "#mode=dice&seed=k");
    const wrapper = mount(RandomPickerPanel, { props: { meta: pickerMeta } });
    await flushPromises();
    await wrapper.get("#picker-dice").trigger("keydown", { key: "Enter", ctrlKey: true });
    expect(wrapper.get('[role="status"]').text()).toContain('Seed "k", draw 1');
    expect(wrapper.text()).not.toContain("Earlier draws");
    wrapper.unmount();
  });

  it("random picker: a preset click restarts the seeded sequence", async () => {
    history.replaceState(null, "", "#mode=dice&seed=abc");
    const wrapper = mount(RandomPickerPanel, { props: { meta: pickerMeta } });
    await flushPromises();
    await button(wrapper, "Roll").trigger("click");
    await button(wrapper, "Roll").trigger("click");
    expect(wrapper.get('[role="status"]').text()).toContain("draw 2");
    const d6 = wrapper.findAll("button").find((b) => b.text() === "d6")!;
    await d6.trigger("click");
    const status = wrapper.get('[role="status"]').text();
    expect(status).toContain("Rolled d6");
    expect(status).toContain('Seed "abc", draw 1');
    wrapper.unmount();
  });

  it("random picker: repeated names in a team render without key clashes", async () => {
    history.replaceState(null, "", "#i=Ada%0AAda%0ABob&mode=teams&count=1");
    const wrapper = mount(RandomPickerPanel, { props: { meta: pickerMeta } });
    await flushPromises();
    await button(wrapper, "Make teams").trigger("click");
    const status = wrapper.get('[role="status"]');
    expect(status.text()).toContain("3 names in 1 team");
    expect(status.findAll("li")).toHaveLength(3);
    wrapper.unmount();
  });

  it("random picker: each mode keeps its own count and Teams starts at 2", async () => {
    const wrapper = mount(RandomPickerPanel, { props: { meta: pickerMeta } });
    await flushPromises();
    const countBox = () => wrapper.get("#picker-count").element as HTMLInputElement;
    expect(countBox().value).toBe("1");
    const teams = wrapper.findAll('button[role="radio"]').find((b) => b.text() === "Teams")!;
    await teams.trigger("click");
    expect(countBox().value).toBe("2");
    wrapper.unmount();
  });

  it("placeholder image: a fontSize link keeps its size", async () => {
    history.replaceState(null, "", "#fontSize=120");
    const wrapper = mount(PlaceholderImagePanel, { props: { meta: placeholderMeta } });
    await flushPromises();
    await wait(350);
    const src = decodeURIComponent(
      wrapper.get('[data-testid="placeholder-preview"]').attributes("src")!,
    );
    expect(src).toContain('font-size="120"');
    expect(window.location.hash).toContain("fontSize=120");
    wrapper.unmount();
  });

  it("placeholder image: a half typed color keeps the last good preview", async () => {
    const wrapper = mount(PlaceholderImagePanel, { props: { meta: placeholderMeta } });
    await flushPromises();
    await wrapper.get("#ph-bg").setValue("#e2");
    expect(wrapper.find('[data-testid="placeholder-preview"]').exists()).toBe(true);
    expect(wrapper.get('[role="alert"]').text()).toContain("not a valid hex color");
    wrapper.unmount();
  });

  it("fake data: a format change re-serializes the same rows", async () => {
    history.replaceState(null, "", "#s=n:sequence;w:word&n=3&seed=keep");
    const wrapper = mount(FakeDataGeneratorPanel, { props: { meta: fakeMeta } });
    await flushPromises();
    const json = JSON.parse(wrapper.get("pre").text()) as { n: number; w: string }[];
    const csv = wrapper.findAll('button[role="radio"]').find((b) => b.text() === "CSV")!;
    await csv.trigger("click");
    await wait(350);
    await flushPromises();
    const lines = wrapper.get("pre").text().split("\n");
    expect(lines[0]).toBe("n,w");
    expect(lines.slice(1)).toEqual(json.map((row) => `${row.n},${row.w}`));
    wrapper.unmount();
  });

  it("fake data: a blank field name keeps the last preview on screen", async () => {
    const wrapper = mount(FakeDataGeneratorPanel, { props: { meta: fakeMeta } });
    await flushPromises();
    const nameBox = wrapper.get('input[id^="fake-name-"]');
    await nameBox.setValue("");
    await wait(350);
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain("no name");
    expect(wrapper.findAll("tbody tr")).toHaveLength(8);
    wrapper.unmount();
  });
});

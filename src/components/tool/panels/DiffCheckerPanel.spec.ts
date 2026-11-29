/**
 * The diff checker's bespoke panel: two boxes in, a rendered diff out.
 *
 * The comparison itself is covered next to the logic in
 * src/tools/diff-checker/. This spec covers what only the panel does: loading
 * state from a link (both the two-box form and the older single string around
 * a ===== line), drawing rows, switching layout, swapping sides, and keeping
 * an untouched example out of the URL.
 *
 *   npx vitest run src/components/tool/panels/DiffCheckerPanel.spec.ts
 */
import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import DiffCheckerPanel from "./DiffCheckerPanel.vue";
import { meta } from "@/tools/diff-checker/meta";

function mountPanel(): VueWrapper {
  return mount(DiffCheckerPanel, {
    props: { meta },
    attachTo: document.body,
    global: { provide: { toolSlug: meta.slug, toolName: meta.name } },
  });
}

function setHash(params: Record<string, string>): void {
  window.location.hash = new URLSearchParams(params).toString();
}

/** Lets the debounced compare and the render that follows it finish. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(500);
  await nextTick();
}

function boxes(wrapper: VueWrapper): [HTMLTextAreaElement, HTMLTextAreaElement] {
  const [a, b] = wrapper.findAll("textarea").map((t) => t.element as HTMLTextAreaElement);
  return [a, b];
}

describe("DiffCheckerPanel", () => {
  let wrapper: VueWrapper;

  beforeEach(() => {
    vi.useFakeTimers();
    history.replaceState(null, "", window.location.pathname);
  });

  afterEach(() => {
    wrapper?.unmount();
    vi.useRealTimers();
    history.replaceState(null, "", window.location.pathname);
  });

  it("loads both texts from a two-box link and draws the changed rows", async () => {
    setHash({ a: "keep\nold line here\nend", b: "keep\nnew line here\nend", view: "split" });
    wrapper = mountPanel();
    await settle();

    const [a, b] = boxes(wrapper);
    expect(a.value).toBe("keep\nold line here\nend");
    expect(b.value).toBe("keep\nnew line here\nend");
    expect(wrapper.text()).not.toContain("Example input");

    const rows = wrapper.findAll(".dc-row.dc-split");
    expect(rows).toHaveLength(3);
    const changed = rows[1];
    expect(changed.find('[data-k="remove"]').text()).toBe("old line here");
    expect(changed.find('[data-k="add"]').text()).toBe("new line here");
    expect(changed.find('[data-k="remove"] .dc-seg').text()).toBe("old");
    expect(changed.find('[data-k="add"] .dc-seg').text()).toBe("new");
    expect(wrapper.text()).toContain("1 addition, 1 deletion");
  });

  it("still opens a link from before the page had two boxes", async () => {
    setHash({ i: "alpha\nbeta\n=====\nalpha\ngamma", mode: "lines" });
    wrapper = mountPanel();
    await settle();

    const [a, b] = boxes(wrapper);
    expect(a.value).toBe("alpha\nbeta");
    expect(b.value).toBe("alpha\ngamma");
    expect(wrapper.findAll(".dc-row").length).toBeGreaterThan(0);
  });

  it("keeps a ===== line inside a text as ordinary content", async () => {
    setHash({ a: "Title\n=====\nbody", b: "Title\n=====\nbody two", view: "split" });
    wrapper = mountPanel();
    await settle();

    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    const rows = wrapper.findAll(".dc-row.dc-split");
    expect(rows).toHaveLength(3);
    expect(rows[1].find('[data-k="same"]').text()).toBe("=====");
  });

  it("the unified layout lists removals before additions", async () => {
    setHash({ a: "one\ntwo", b: "one\nTWO", view: "unified" });
    wrapper = mountPanel();
    await settle();

    const kinds = wrapper
      .findAll(".dc-row.dc-unified .dc-cell")
      .map((cell) => cell.attributes("data-k"));
    expect(kinds).toEqual(["same", "remove", "add"]);
  });

  it("swap exchanges the two boxes", async () => {
    setHash({ a: "left text", b: "right text" });
    wrapper = mountPanel();
    await settle();

    await wrapper.find('button[aria-label="Swap the original and changed texts"]').trigger("click");
    await settle();
    const [a, b] = boxes(wrapper);
    expect(a.value).toBe("right text");
    expect(b.value).toBe("left text");
  });

  it("writes typed texts and non default options to the fragment", async () => {
    setHash({ a: "x", b: "y" });
    wrapper = mountPanel();
    await settle();

    const [a] = wrapper.findAll("textarea");
    await a.setValue("typed original");
    await settle();
    const params = new URLSearchParams(window.location.hash.slice(1));
    expect(params.get("a")).toBe("typed original");
    expect(params.get("b")).toBe("y");
    expect(params.has("mode")).toBe(false);
  });

  it("says the texts are identical instead of drawing an empty diff", async () => {
    setHash({ a: "same\ntext", b: "same\ntext" });
    wrapper = mountPanel();
    await settle();

    expect(wrapper.text()).toContain("The two texts are identical");
    expect(wrapper.find(".dc-diff").exists()).toBe(false);
  });

  it("JSON mode lists differences by path and reports a parse error by side", async () => {
    setHash({ a: '{"role":"editor","n":1}', b: '{"n":1,"role":"admin"}', mode: "json" });
    wrapper = mountPanel();
    await settle();
    expect(wrapper.find("table").text()).toContain("role");
    expect(wrapper.find("table").text()).toContain('"admin"');

    const [, b] = wrapper.findAll("textarea");
    await b.setValue("{broken");
    await settle();
    expect(wrapper.find('[role="alert"]').text()).toContain("Side B is not valid JSON");
  });

  it("loads the worked example on a clean visit and keeps it out of the URL", async () => {
    wrapper = mountPanel();
    await settle();

    expect(wrapper.text()).toContain("Example input");
    expect(wrapper.findAll(".dc-row").length).toBeGreaterThan(0);
    expect(window.location.hash).toBe("");

    await wrapper.find('button[aria-label="Clear example"]').trigger("click");
    await settle();
    const [a, b] = boxes(wrapper);
    expect(a.value).toBe("");
    expect(b.value).toBe("");
    expect(wrapper.text()).toContain("Nothing to compare yet");
  });
});

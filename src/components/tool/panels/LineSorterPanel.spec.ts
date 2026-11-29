/**
 * LineSorterPanel: the wiring between the step controls and the pure
 * pipeline, plus the old shared link mapping.
 *
 *   npx vitest run src/components/tool/panels/LineSorterPanel.spec.ts
 */
import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import LineSorterPanel from "./LineSorterPanel.vue";
import { meta } from "@/tools/line-sorter/meta";

let wrapper: VueWrapper | undefined;

async function settle(): Promise<void> {
  await nextTick();
  vi.advanceTimersByTime(400);
  await nextTick();
}

async function open(hash = ""): Promise<VueWrapper> {
  window.location.hash = hash;
  wrapper = mount(LineSorterPanel, {
    props: { meta },
    attachTo: document.body,
    global: { provide: { toolSlug: meta.slug, toolName: meta.name } },
  });
  await settle();
  return wrapper;
}

function result(w: VueWrapper): string {
  return (w.find("textarea[readonly]").element as HTMLTextAreaElement).value;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  window.location.hash = "";
  vi.useRealTimers();
});

describe("LineSorterPanel", () => {
  it("shows a worked example on a fresh visit", async () => {
    const w = await open();
    expect(w.text()).toContain("Example input");
    expect(result(w)).toBe("apple\nbanana\nCherry\ndate\nitem2\nitem10");
  });

  it("sorts a shared input A to Z by default", async () => {
    const w = await open("#i=b%0Aa%0Ac");
    expect(w.text()).not.toContain("Example input");
    expect(result(w)).toBe("a\nb\nc");
  });

  it("maps an old single operation link", async () => {
    const w = await open("#i=b%0Aa%0Ab&operation=dedupe");
    expect(result(w)).toBe("b\na");
    const reversed = await open("#i=1%0A2%0A3&operation=reverse");
    expect(result(reversed)).toBe("3\n2\n1");
  });

  it("reads the panel's own short keys", async () => {
    const w = await open("#i=b%0A%0Aa&sort=none&empty=true&num=true&join=%2C+");
    expect(result(w)).toBe("1. b, 2. a");
  });

  it("reports a bad regex instead of throwing", async () => {
    const w = await open("#i=a&f=(&fr=true");
    expect(w.find('[role="alert"]').exists()).toBe(true);
    expect(result(w)).toBe("");
  });

  it("re-runs when the input changes", async () => {
    const w = await open("#i=b%0Aa");
    await w.find("#lines-input").setValue("z\ny\nx");
    await settle();
    expect(result(w)).toBe("x\ny\nz");
  });
});

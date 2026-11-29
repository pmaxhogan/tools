/**
 * LineSorterPanel: the wiring between the step controls and the pure
 * pipeline, plus the old shared link mapping.
 *
 *   npx vitest run src/components/tool/panels/LineSorterPanel.spec.ts
 */
import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, h, nextTick } from "vue";
import { renderToString } from "vue/server-renderer";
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

  it("reports a bad regex and keeps the rest of the pipeline on screen", async () => {
    const w = await open("#i=b%0Aa&f=(&fr=true");
    expect(w.find('[role="alert"]').exists()).toBe(true);
    expect(w.text()).toContain("filter step is skipped");
    // Sorted, with the filter step skipped rather than the result blanked.
    expect(result(w)).toBe("a\nb");
    expect(w.find("#lines-filter").attributes("aria-invalid")).toBe("true");
  });

  it("never runs a regex from a link on the page thread, and stops a runaway one", async () => {
    // A worker that never answers stands in for a pattern that backtracks
    // forever. If the panel ran the regex inline this test would hang on the
    // real catastrophic pattern below instead of finishing.
    const posted: unknown[] = [];
    let terminated = 0;
    class SilentWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      postMessage(message: unknown): void {
        posted.push(message);
      }
      terminate(): void {
        terminated++;
      }
    }
    vi.stubGlobal("Worker", SilentWorker);
    try {
      const evil = "a".repeat(35) + "!";
      const w = await open(`#i=${evil}%0Ab&f=(a%2B)%2B%24&fr=true`);
      expect(posted.length).toBeGreaterThan(0);
      expect(w.text()).toContain("Filtering");
      // While the linked pattern runs, the box must not show the server
      // rendered example's result as if it were the answer, and nothing may
      // copy or download it.
      expect(result(w)).toBe("");
      const copy = w.findAll("button").find((b) => b.text() === "Copy");
      expect(copy!.attributes("disabled")).toBeDefined();
      vi.advanceTimersByTime(1500);
      await nextTick();
      expect(w.text()).not.toContain("took too long");
      vi.advanceTimersByTime(1000);
      await nextTick();
      expect(terminated).toBeGreaterThan(0);
      expect(w.text()).toContain("took too long");
      // The list is still shown, sorted, with the filter step skipped.
      expect(result(w)).toBe(`${evil}\nb`);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("applies the worker's answer when it arrives", async () => {
    const instances: { onmessage: ((event: MessageEvent) => void) | null }[] = [];
    const posted: { id: number }[] = [];
    class EchoWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        instances.push(this);
      }
      postMessage(message: { id: number }): void {
        posted.push(message);
      }
      terminate(): void {}
    }
    vi.stubGlobal("Worker", EchoWorker);
    try {
      const w = await open("#i=a1%0Ab%0Ac2&f=%5Cd&fr=true");
      const last = posted[posted.length - 1]!;
      instances[instances.length - 1]!.onmessage!({
        data: {
          id: last.id,
          result: {
            lines: ["a1", "c2"],
            text: "a1\nc2",
            stats: { input: 3, output: 2, emptyRemoved: 0, filteredOut: 1, duplicatesRemoved: 0 },
          },
        },
      } as MessageEvent);
      await nextTick();
      expect(result(w)).toBe("a1\nc2");
      expect(w.text()).toContain("1 filtered out");
      expect(w.find('[role="alert"]').exists()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("re-runs when the input changes", async () => {
    const w = await open("#i=b%0Aa");
    await w.find("#lines-input").setValue("z\ny\nx");
    await settle();
    expect(result(w)).toBe("x\ny\nz");
  });

  it("renders the worked example on the server, so hydration does not move the page", async () => {
    // The panel used to render empty on the server and fill the example in
    // onMounted, which grew the island and shoved the page down (CLS).
    const app = createSSRApp({ render: () => h(LineSorterPanel, { meta }) });
    app.provide("toolSlug", meta.slug);
    app.provide("toolName", meta.name);
    const html = await renderToString(app);
    expect(html).toContain("Example input");
    expect(html).toContain("item10");
  });
});

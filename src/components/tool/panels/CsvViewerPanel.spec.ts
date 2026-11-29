/**
 * Smoke coverage for the CSV viewer panel: the worked example reaches the
 * grid, a header click sorts, the search narrows the rows, and a shared link's
 * fragment wins over the example. The data rules themselves are unit tested
 * in src/tools/csv-viewer/grid.test.ts; this only proves the wiring.
 *
 *   npx vitest run src/components/tool/panels/CsvViewerPanel.spec.ts
 */
import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, h, nextTick } from "vue";
import { renderToString } from "vue/server-renderer";
import CsvViewerPanel from "./CsvViewerPanel.vue";
import { meta } from "@/tools/csv-viewer/meta";

let wrapper: VueWrapper | null = null;

async function settle(predicate: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

function mountPanel(): VueWrapper {
  wrapper = mount(CsvViewerPanel, {
    props: { meta },
    attachTo: document.body,
    global: { provide: { toolSlug: meta.slug, toolName: meta.name } },
  });
  return wrapper;
}

function firstColumn(w: VueWrapper): string[] {
  return w.findAll('[role="gridcell"][data-c="0"]').map((cell) => cell.text());
}

beforeEach(() => {
  history.replaceState(null, "", window.location.pathname);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  history.replaceState(null, "", window.location.pathname);
});

describe("CsvViewerPanel", () => {
  it("renders the worked example as a grid, then sorts and searches it", async () => {
    const w = mountPanel();
    await settle(() => w.find('[role="grid"]').exists(), "the grid to render");

    const headers = w.findAll('[role="columnheader"]').map((h) => h.text());
    expect(headers.some((h) => h.includes("order_id"))).toBe(true);
    expect(firstColumn(w)).toEqual([
      "1001",
      "1002",
      "1003",
      "1004",
      "1005",
      "1006",
      "1007",
      "1008",
    ]);
    expect(w.text()).toContain("comma delimiter");
    expect(w.text()).toContain("Example data");

    // quantity is the sixth data column: sort it descending with two clicks.
    const quantity = w
      .findAll('[role="columnheader"] button')
      .find((b) => b.text().includes("quantity"));
    expect(quantity).toBeDefined();
    await quantity?.trigger("click");
    await quantity?.trigger("click");
    await settle(() => firstColumn(w)[0] === "1004", "the descending sort");
    expect(firstColumn(w).slice(0, 2)).toEqual(["1004", "1008"]);

    await w.find('input[type="search"]').setValue("riverbend");
    await settle(() => firstColumn(w).length === 2, "the search filter");
    expect(firstColumn(w).sort()).toEqual(["1001", "1005"]);
    expect(w.findAll("mark").length).toBeGreaterThan(0);
  });

  it("loads a shared link's data and view instead of the example", async () => {
    const params = new URLSearchParams();
    params.set("i", "name;qty\nbolt;7\nnut;12\nwasher;3\n");
    params.set("sort", "-qty");
    params.set("filter", "qty>5");
    history.replaceState(null, "", `#${params.toString()}`);

    const w = mountPanel();
    await settle(() => w.find('[role="grid"]').exists(), "the grid to render");
    await settle(() => firstColumn(w).length === 2, "the legacy filter");

    expect(w.text()).toContain("semicolon delimiter");
    expect(w.text()).not.toContain("Example data");
    expect(firstColumn(w)).toEqual(["nut", "bolt"]);
  });

  // Regression: the example used to be loaded in onMounted, so the server
  // render and the first client render had no grid and the page jumped by
  // about 560px when it arrived. It must be there synchronously.
  it("renders the example grid in the very first render", () => {
    const w = mountPanel();
    expect(w.find('[role="grid"]').exists()).toBe(true);
    expect(firstColumn(w)).toHaveLength(8);
    expect(w.text()).toContain("Example data");
  });

  it("renders the grid on the server and hydrates it without a mismatch", async () => {
    const make = () => {
      const app = createSSRApp({ render: () => h(CsvViewerPanel, { meta }) });
      app.provide("toolSlug", meta.slug);
      app.provide("toolName", meta.name);
      return app;
    };
    const html = await renderToString(make());
    expect(html).toContain('role="grid"');
    expect(html).toContain("Riverbend Roasters");
    expect(html).toContain("Download .csv");

    const warnings: string[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    });
    const error = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    });
    const host = document.createElement("div");
    host.innerHTML = html;
    document.body.append(host);
    const app = make();
    try {
      app.mount(host);
      await nextTick();
      await nextTick();
      expect(warnings.filter((w) => /hydrat|mismatch/i.test(w))).toEqual([]);
      expect(host.querySelectorAll('[role="gridcell"][data-c="0"]')).toHaveLength(8);
    } finally {
      app.unmount();
      host.remove();
      warn.mockRestore();
      error.mockRestore();
    }
  });

  // Regression: q= was written to the fragment but blanked on load, because
  // the parse that follows mount resets the view.
  it("restores the search from a shared link", async () => {
    const params = new URLSearchParams();
    params.set("i", "id;name;amt\n3;c;30\n1;a;10\n2;b;20\n");
    params.set("q", "a");
    history.replaceState(null, "", `#${params.toString()}`);

    const w = mountPanel();
    await settle(() => firstColumn(w).length === 1, "the restored search");

    expect(firstColumn(w)).toEqual(["1"]);
    expect((w.find('input[type="search"]').element as HTMLInputElement).value).toBe("a");
  });

  // Regression: two tab stops per column (sort button, resize handle) meant
  // 16 presses of Tab to cross the example's heading row.
  it("keeps one tab stop for the whole heading row", async () => {
    const w = mountPanel();
    const buttons = w.findAll("[data-head]");
    expect(buttons).toHaveLength(8);
    expect(buttons.filter((b) => b.attributes("tabindex") === "0")).toHaveLength(1);
    for (const handle of w.findAll('[role="separator"]')) {
      expect(handle.attributes("tabindex")).toBe("-1");
    }
  });
});

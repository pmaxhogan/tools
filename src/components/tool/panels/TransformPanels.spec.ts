/**
 * Smoke tests for the four two-pane code transform panels built on CodePane:
 * each loads its worked example, shows a live result, honors a shared link's
 * fragment, and marks a parse error. Runs in the "components" vitest project:
 *
 *   npx vitest run --project components src/components/tool/panels/TransformPanels.spec.ts
 */
import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Component } from "vue";
import type { ToolMeta } from "@/tools/types";
import { meta as dataMeta } from "@/tools/data-format-converter/meta";
import { meta as htmlMeta } from "@/tools/html-to-markdown/meta";
import { meta as typesMeta } from "@/tools/json-to-typescript/meta";
import { meta as sqlMeta } from "@/tools/sql-formatter/meta";
import DataFormatConverterPanel from "./DataFormatConverterPanel.vue";
import HtmlToMarkdownPanel from "./HtmlToMarkdownPanel.vue";
import JsonToTypescriptPanel from "./JsonToTypescriptPanel.vue";
import SqlFormatterPanel from "./SqlFormatterPanel.vue";

let wrapper: VueWrapper | null = null;

async function open(panel: Component, meta: ToolMeta, hash = ""): Promise<VueWrapper> {
  history.replaceState(null, "", hash ? `#${hash}` : window.location.pathname);
  wrapper = mount(panel, {
    props: { meta },
    attachTo: document.body,
    global: { provide: { toolSlug: meta.slug, toolName: meta.name } },
  });
  await settle();
  return wrapper;
}

/** Lets the mount hook, the debounce, and the resulting render all land. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(400);
}

function areas(w: VueWrapper): HTMLTextAreaElement[] {
  return w.findAll("textarea").map((a) => a.element as HTMLTextAreaElement);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.useRealTimers();
  history.replaceState(null, "", window.location.pathname);
});

describe("DataFormatConverterPanel", () => {
  it("loads the example, converts it, and names the detected format", async () => {
    const w = await open(DataFormatConverterPanel, dataMeta);
    const [source, result] = areas(w);
    expect(source!.value).toContain("Grace Hopper");
    expect(JSON.parse(result!.value)[0].name).toBe("Grace Hopper");
    expect(w.text()).toContain("Detected CSV");
    expect(w.text()).toContain("Example input");
    // An untouched example never reaches the URL.
    expect(window.location.hash).toBe("");
  });

  it("loads a shared link instead of the example and marks a parse error", async () => {
    const params = new URLSearchParams({ i: '{\n  "a": 1,\n}', from: "json", to: "yaml" });
    const w = await open(DataFormatConverterPanel, dataMeta, params.toString());
    expect(areas(w)[0]!.value).toBe('{\n  "a": 1,\n}');
    expect(w.text()).not.toContain("Example input");
    expect(w.text()).toContain("JSON parse failed");
    expect(w.text()).toContain("Line 3, column 1");
    expect(w.find('[data-testid="code-pane-error-line"]').exists()).toBe(true);
  });

  it("swaps the result back into the source", async () => {
    const params = new URLSearchParams({ i: "a: 1", to: "json" });
    const w = await open(DataFormatConverterPanel, dataMeta, params.toString());
    const swap = w.findAll("button").find((b) => b.text() === "Swap")!;
    await swap.trigger("click");
    await settle();
    const [source, result] = areas(w);
    expect(JSON.parse(source!.value)).toEqual({ a: 1 });
    expect(result!.value.trim()).toBe("a: 1");
  });

  it("lists what a conversion could not carry across", async () => {
    const params = new URLSearchParams({ i: "# note\na: 1", from: "yaml", to: "json" });
    const w = await open(DataFormatConverterPanel, dataMeta, params.toString());
    expect(w.text()).toContain("Comments in the source are not carried over.");
  });
});

describe("SqlFormatterPanel", () => {
  it("formats the example live", async () => {
    const w = await open(SqlFormatterPanel, sqlMeta);
    const result = areas(w)[1]!;
    expect(result.value).toContain("SELECT\n");
    expect(result.value).toContain("ORDER BY");
  });

  it("minifies from a shared link and marks a parse error with its line", async () => {
    const minified = await open(
      SqlFormatterPanel,
      sqlMeta,
      new URLSearchParams({ i: "select  1 -- c\nfrom t", mode: "minify" }).toString(),
    );
    expect(areas(minified)[1]!.value).toBe("select 1 from t");
    minified.unmount();

    const broken = await open(
      SqlFormatterPanel,
      sqlMeta,
      new URLSearchParams({ i: "SELECT *\nFROM (" }).toString(),
    );
    expect(broken.text()).toContain("Could not format the SQL");
    expect(broken.text()).toMatch(/Line 2, column \d+/);
  });
});

describe("large inputs", () => {
  it("pauses live conversion past the limit until Convert now is pressed", async () => {
    const w = await open(
      SqlFormatterPanel,
      sqlMeta,
      new URLSearchParams({ i: "select 1" }).toString(),
    );
    expect(w.text()).not.toContain("Large input");
    const big = "select 1;\n".repeat(21000);
    await w.get("textarea").setValue(big);
    await settle();
    await settle();
    expect(w.text()).toContain("Large input");
    // The result on screen is still the one for the earlier, small query.
    expect(areas(w)[1]!.value.length).toBeLessThan(100);
    // Nothing that large is written to the address bar either.
    expect(window.location.hash.length).toBeLessThan(200);
    // The old result is marked stale and cannot be copied as if it were new.
    expect(w.find('[data-testid="code-pane-stale"]').exists()).toBe(true);
    const copies = w.findAll("button").filter((b) => b.text() === "Copy");
    expect(copies[1]!.attributes("disabled")).toBeDefined();
  });

  it("formats a large script in a worker with progress and Cancel", async () => {
    const posted: unknown[] = [];
    const instances: FakeWorker[] = [];
    class FakeWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      terminated = false;
      constructor() {
        instances.push(this);
      }
      postMessage(message: unknown): void {
        posted.push(message);
      }
      terminate(): void {
        this.terminated = true;
      }
      reply(data: unknown): void {
        this.onmessage?.({ data } as MessageEvent);
      }
    }
    vi.stubGlobal("Worker", FakeWorker);
    try {
      const w = await open(
        SqlFormatterPanel,
        sqlMeta,
        new URLSearchParams({ i: "select 1" }).toString(),
      );
      await w.get("textarea").setValue("select 1;\n".repeat(21000));
      await settle();
      const convert = w.findAll("button").find((b) => b.text() === "Convert now")!;
      await convert.trigger("click");
      await settle();
      expect(instances).toHaveLength(1);
      expect(posted).toHaveLength(1);
      expect(w.find('[data-testid="sql-busy"]').exists()).toBe(true);
      expect(w.text()).toContain("Formatting. This result is from the earlier input.");

      const id = (posted[0] as { id: number }).id;
      instances[0]!.reply({ id, progress: { done: 2, total: 5 } });
      await settle();
      expect(w.text()).toContain("2 of 5 batches");

      const cancel = w.findAll("button").find((b) => b.text() === "Cancel")!;
      await cancel.trigger("click");
      await settle();
      expect(instances[0]!.terminated).toBe(true);
      expect(w.find('[data-testid="sql-busy"]').exists()).toBe(false);
      expect(w.text()).toContain("Formatting canceled");

      // Formatting again finishes and the result is no longer stale.
      const again = w.findAll("button").find((b) => b.text() === "Format again")!;
      await again.trigger("click");
      await settle();
      const second = (posted[1] as { id: number }).id;
      instances[1]!.reply({ id: second, result: "SELECT\n  1;" });
      await settle();
      expect(areas(w)[1]!.value).toBe("SELECT\n  1;");
      expect(w.find('[data-testid="code-pane-stale"]').exists()).toBe(false);
      expect(w.find('[data-testid="sql-busy"]').exists()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("renders the example and its result before mount, so hydration does not shift", () => {
    vi.useRealTimers();
    history.replaceState(null, "", window.location.pathname);
    wrapper = mount(SqlFormatterPanel, {
      props: { meta: sqlMeta },
      global: { provide: { toolSlug: sqlMeta.slug, toolName: sqlMeta.name } },
    });
    // No awaiting: this is the first synchronous render.
    expect(areas(wrapper)[0]!.value).toContain("select o.id");
    expect(areas(wrapper)[1]!.value).toContain("SELECT");
    expect(wrapper.text()).toContain("Example input");
  });
});

describe("JsonToTypescriptPanel", () => {
  it("generates types for the example", async () => {
    const w = await open(JsonToTypescriptPanel, typesMeta);
    expect(areas(w)[1]!.value).toContain("export interface Root {");
  });

  it("switches target from a shared link and locates bad JSON", async () => {
    const schema = await open(
      JsonToTypescriptPanel,
      typesMeta,
      new URLSearchParams({ i: '{"a": 1}', target: "json-schema" }).toString(),
    );
    expect(JSON.parse(areas(schema)[1]!.value).properties.a).toEqual({ type: "integer" });
    // The TypeScript only knobs step aside for another target.
    expect(schema.text()).not.toContain("Readonly properties");
    schema.unmount();

    const broken = await open(
      JsonToTypescriptPanel,
      typesMeta,
      new URLSearchParams({ i: '{\n  "a": 1,\n}' }).toString(),
    );
    expect(broken.text()).toContain("Line 3, column 1");
  });
});

describe("HtmlToMarkdownPanel", () => {
  it("converts the example to Markdown", async () => {
    const w = await open(HtmlToMarkdownPanel, htmlMeta);
    expect(areas(w)[1]!.value).toContain("## Q3 Roadmap");
  });

  it("renders a sanitized preview: no scripts, handlers, unsafe links, or images", async () => {
    const html =
      '<h1>Title</h1><p>Hi <a href="https://example.com/x">link</a> ' +
      '<a href="javascript:alert(1)">bad</a></p><img src="https://example.com/a.png" alt="Logo">';
    const w = await open(
      HtmlToMarkdownPanel,
      htmlMeta,
      new URLSearchParams({ i: html }).toString(),
    );
    const preview = w.findAll("button").find((b) => b.text() === "Preview")!;
    await preview.trigger("click");
    await settle();
    const region = w.get('[data-testid="code-pane-body"]');
    expect(region.attributes("tabindex")).toBe("0");
    expect(region.attributes("role")).toBe("region");
    expect(region.attributes("aria-label")).toBe("Markdown preview");
    const body = w.get(".md-preview");
    expect(body.find("h1").text()).toBe("Title");
    expect(body.find("img").exists()).toBe(false);
    expect(body.text()).toContain("[image: Logo]");
    const links = body.findAll("a");
    expect(links[0]!.attributes("href")).toBe("https://example.com/x");
    expect(links[0]!.attributes("rel")).toContain("noopener");
    expect(links.every((a) => !(a.attributes("href") ?? "").startsWith("javascript"))).toBe(true);
    expect(body.html()).not.toContain("<script");
  });

  it("uses the rich flavor of a paste and leaves pasted source alone", async () => {
    const w = await open(HtmlToMarkdownPanel, htmlMeta, new URLSearchParams({ i: "x" }).toString());
    const area = w.get("textarea");
    (area.element as HTMLTextAreaElement).setSelectionRange(0, 1);

    const rich = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(rich, "clipboardData", {
      value: {
        getData: (type: string) => (type === "text/html" ? "<h2>Pasted</h2>" : "Pasted"),
      },
    });
    area.element.dispatchEvent(rich);
    await settle();
    expect(rich.defaultPrevented).toBe(true);
    expect(areas(w)[0]!.value).toBe("<h2>Pasted</h2>");
    expect(areas(w)[1]!.value).toContain("## Pasted");

    const source = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(source, "clipboardData", {
      value: { getData: () => "<p>source</p>" },
    });
    area.element.dispatchEvent(source);
    expect(source.defaultPrevented).toBe(false);
  });
});

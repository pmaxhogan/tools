/**
 * CaseConverterPanel: rows render from the pure convertAll(), a row can be
 * sent back up as the input, and options reach the conversion.
 *
 *   npx vitest run src/components/tool/panels/CaseConverterPanel.spec.ts
 */
import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { createSSRApp, h, nextTick } from "vue";
import { renderToString } from "vue/server-renderer";
import CaseConverterPanel from "./CaseConverterPanel.vue";
import { meta } from "@/tools/case-converter/meta";

let wrapper: VueWrapper | undefined;

async function open(hash = ""): Promise<VueWrapper> {
  window.location.hash = hash;
  wrapper = mount(CaseConverterPanel, {
    props: { meta },
    attachTo: document.body,
    global: { provide: { toolSlug: meta.slug, toolName: meta.name } },
  });
  await nextTick();
  await nextTick();
  return wrapper;
}

function row(w: VueWrapper, label: string): string {
  return w.find(`pre[aria-label="${label} result"]`).text();
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  window.location.hash = "";
});

describe("CaseConverterPanel", () => {
  it("shows every case for a shared input", async () => {
    const w = await open("#i=hello+big+world");
    expect(row(w, "camelCase")).toBe("helloBigWorld");
    expect(row(w, "SCREAMING_SNAKE_CASE")).toBe("HELLO_BIG_WORLD");
    expect(row(w, "Title Case")).toBe("Hello Big World");
    expect(w.text()).not.toContain("Example input");
  });

  it("loads a worked example on a fresh visit and clears it", async () => {
    const w = await open();
    expect(w.text()).toContain("Example input");
    expect(row(w, "snake_case")).toBe("parse_http_response_for_the_user_profile_page");
    await w.find('button[aria-label="Clear example"]').trigger("click");
    await nextTick();
    expect((w.find("#case-input").element as HTMLTextAreaElement).value).toBe("");
  });

  it("reads options from the link", async () => {
    const w = await open("#i=parseHTTPResponse2xx&acronyms=upper&digits=true");
    expect(row(w, "PascalCase")).toBe("ParseHTTPResponse2Xx");
    expect(row(w, "kebab-case")).toBe("parse-http-response-2-xx");
  });

  it("sends a row back up as the input", async () => {
    const w = await open("#i=hello+world");
    await w.find('button[aria-label="Use kebab-case result as the input"]').trigger("click");
    await nextTick();
    expect((w.find("#case-input").element as HTMLTextAreaElement).value).toBe("hello-world");
  });

  it("renders the worked example on the server, so hydration does not move the page", async () => {
    // The panel used to render empty on the server and fill the example in
    // onMounted, which grew the island and shoved the page down (CLS).
    const app = createSSRApp({ render: () => h(CaseConverterPanel, { meta }) });
    app.provide("toolSlug", meta.slug);
    app.provide("toolName", meta.name);
    const html = await renderToString(app);
    expect(html).toContain("Example input");
    expect(html).toContain("parse_http_response_for_the_user_profile_page");
  });
});

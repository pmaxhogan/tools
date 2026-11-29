/**
 * EscapeUnescapePanel: the two way wiring. The conversions themselves are
 * covered in src/tools/escape-unescape; this checks that typing on either
 * side drives the other, that errors name a position, and that old shared
 * links still open the way the generic page opened them.
 *
 *   npx vitest run src/components/tool/panels/EscapeUnescapePanel.spec.ts
 */
import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { createSSRApp, h, nextTick } from "vue";
import { renderToString } from "vue/server-renderer";
import EscapeUnescapePanel from "./EscapeUnescapePanel.vue";
import { meta } from "@/tools/escape-unescape/meta";

let wrapper: VueWrapper | undefined;

async function open(hash = ""): Promise<VueWrapper> {
  window.location.hash = hash;
  wrapper = mount(EscapeUnescapePanel, {
    props: { meta },
    attachTo: document.body,
    global: { provide: { toolSlug: meta.slug, toolName: meta.name } },
  });
  await nextTick();
  await nextTick();
  return wrapper;
}

function plain(w: VueWrapper): HTMLTextAreaElement {
  return w.find("#escape-plain").element as HTMLTextAreaElement;
}
function encoded(w: VueWrapper): HTMLTextAreaElement {
  return w.find("#escape-encoded").element as HTMLTextAreaElement;
}

async function type(w: VueWrapper, selector: string, value: string): Promise<void> {
  const el = w.find(selector);
  (el.element as HTMLTextAreaElement).value = value;
  await el.trigger("input");
  await nextTick();
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  window.location.hash = "";
});

describe("EscapeUnescapePanel", () => {
  it("encodes plain text as you type on the left", async () => {
    const w = await open();
    await type(w, "#escape-plain", "hello");
    expect(encoded(w).value).toBe("aGVsbG8=");
  });

  it("decodes as you type on the right", async () => {
    const w = await open();
    await type(w, "#escape-encoded", "aGVsbG8");
    expect(plain(w).value).toBe("hello");
  });

  it("names the position of a bad character", async () => {
    const w = await open();
    await type(w, "#escape-encoded", "aGVs*G8=");
    expect(w.text()).toContain("Line 1, column 5");
    expect(w.find('[role="alert"]').exists()).toBe(true);
  });

  it("offers a file when the encoded bytes are not text", async () => {
    const w = await open();
    // The first bytes of a PNG.
    await type(w, "#escape-encoded", "iVBORw0KGgo=");
    expect(w.text()).toContain("Decoded file: PNG image");
    expect(w.text()).toContain("Download .png");
  });

  it("opens an old shared link the way the generic page did", async () => {
    const w = await open("#i=a%2520b&format=url&direction=unescape");
    expect(encoded(w).value).toBe("a%20b");
    expect(plain(w).value).toBe("a b");
  });

  it("defaults an old link without a format to JSON", async () => {
    const w = await open("#i=say+%22hi%22");
    expect(plain(w).value).toBe('say "hi"');
    expect(encoded(w).value).toBe('say \\"hi\\"');
  });

  it("switches encoding from a quick chip and re-encodes", async () => {
    const w = await open();
    await type(w, "#escape-plain", "a b");
    const chip = w.findAll("button").find((b) => b.text() === "URL");
    await chip!.trigger("click");
    await nextTick();
    expect(encoded(w).value).toBe("a%20b");
    expect(chip!.attributes("aria-pressed")).toBe("true");
  });

  it("renders the worked example on the server, so hydration does not move the page", async () => {
    // The panel used to render empty on the server and fill the example in
    // onMounted, which grew the island and shoved the page down (CLS).
    const app = createSSRApp({ render: () => h(EscapeUnescapePanel, { meta }) });
    app.provide("toolSlug", meta.slug);
    app.provide("toolName", meta.name);
    const html = await renderToString(app);
    expect(html).toContain("Example input");
    expect(html).toContain("SGVsbG8sIHdvcmxkISBF");
  });
});

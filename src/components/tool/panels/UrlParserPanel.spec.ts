import { afterEach, describe, expect, it } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import UrlParserPanel from "./UrlParserPanel.vue";
import { meta } from "@/tools/url-parser/meta";

function field(wrapper: ReturnType<typeof mount>, id: string): HTMLInputElement {
  return wrapper.get(`#${id}`).element as HTMLInputElement;
}

afterEach(() => {
  history.replaceState(null, "", window.location.pathname);
});

describe("UrlParserPanel", () => {
  it("splits a shared link into editable parts", async () => {
    window.location.hash = `#i=${encodeURIComponent("https://example.com:8443/a/b?x=1&y=two+words#top")}`;
    const wrapper = mount(UrlParserPanel, { props: { meta }, attachTo: document.body });
    await flushPromises();

    expect(field(wrapper, "url-scheme").value).toBe("https");
    expect(field(wrapper, "url-host").value).toBe("example.com");
    expect(field(wrapper, "url-port").value).toBe("8443");
    expect(field(wrapper, "url-path").value).toBe("/a/b");
    expect(field(wrapper, "url-fragment").value).toBe("top");
    const value = wrapper.get('[aria-label="Parameter 2 value"]').element as HTMLInputElement;
    expect(value.value).toBe("two words");
    wrapper.unmount();
  });

  it("rebuilds the URL when a part or a parameter is edited", async () => {
    window.location.hash = `#i=${encodeURIComponent("https://example.com/a?x=1")}`;
    const wrapper = mount(UrlParserPanel, { props: { meta }, attachTo: document.body });
    await flushPromises();

    await wrapper.get("#url-host").setValue("example.org");
    await wrapper.get('[aria-label="Parameter 1 value"]').setValue("a b");
    expect(field(wrapper, "url-full").value).toBe("https://example.org/a?x=a%20b");
    expect(wrapper.get('[aria-label="Output"]').text()).toBe("https://example.org/a?x=a%20b");
    wrapper.unmount();
  });

  it("loads the worked example on a clean first visit", async () => {
    const wrapper = mount(UrlParserPanel, { props: { meta }, attachTo: document.body });
    await flushPromises();
    expect(field(wrapper, "url-full").value).toBe(meta.examples?.[0]?.input);
    expect(wrapper.text()).toContain("Example input");
    wrapper.unmount();
  });

  it("encodes reserved characters typed into a part (live QA regressions)", async () => {
    window.location.hash = `#i=${encodeURIComponent("https://example.com/a?x=1#top")}`;
    const wrapper = mount(UrlParserPanel, { props: { meta }, attachTo: document.body });
    await flushPromises();

    await wrapper.get("#url-user").setValue("bob");
    await wrapper.get("#url-pass").setValue("p@ss:w/rd");
    expect(field(wrapper, "url-pass").value).toBe("p@ss:w/rd");
    expect(field(wrapper, "url-host").value).toBe("example.com");

    await wrapper.get("#url-path").setValue("/a?b#c");
    expect(field(wrapper, "url-fragment").value).toBe("top");
    await wrapper.get("#url-host").setValue("example.org:81");
    expect(field(wrapper, "url-host").value).toBe("example.org");
    expect(field(wrapper, "url-port").value).toBe("81");
    expect(field(wrapper, "url-full").value).toBe(
      "https://bob:p%40ss%3Aw%2Frd@example.org:81/a%3Fb%23c?x=1#top",
    );
    wrapper.unmount();
  });

  it("keeps a query row while its key is emptied to be retyped", async () => {
    window.location.hash = `#i=${encodeURIComponent("https://example.com/?a=1&flag&b=2")}`;
    const wrapper = mount(UrlParserPanel, { props: { meta }, attachTo: document.body });
    await flushPromises();
    await wrapper.get('[aria-label="Parameter 2 key"]').setValue("");
    expect(wrapper.find('[aria-label="Parameter 3 key"]').exists()).toBe(true);
    wrapper.unmount();
  });
});

import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import OutputView from "./OutputView.vue";

const downloadText = vi.hoisted(() => vi.fn());
vi.mock("@/lib/download", () => ({ downloadText }));

afterEach(() => {
  downloadText.mockClear();
});

function mountView(props: Record<string, unknown>, slug = "demo-tool") {
  return mount(OutputView, {
    props: props as { output: string },
    global: { provide: { toolSlug: slug } },
  });
}

describe("OutputView string output", () => {
  it("renders the text with a line and size readout", () => {
    const wrapper = mountView({ output: "one\ntwo\nthree" });

    expect(wrapper.get("pre").text()).toBe("one\ntwo\nthree");
    expect(wrapper.get("[data-readout]").text()).toBe("3 lines, 13 B");
  });

  it("wraps by default and toggles to horizontal scrolling", async () => {
    const wrapper = mountView({ output: "a long line" });
    const toggle = wrapper.get('button[aria-label="Wrap long lines"]');

    expect(wrapper.get("pre").classes()).toContain("whitespace-pre-wrap");
    expect(toggle.attributes("aria-pressed")).toBe("true");

    await toggle.trigger("click");
    expect(wrapper.get("pre").classes()).toContain("whitespace-pre");
    expect(wrapper.get("pre").classes()).not.toContain("whitespace-pre-wrap");
    expect(toggle.attributes("aria-pressed")).toBe("false");
  });

  it("starts unwrapped when nowrap is set", () => {
    const wrapper = mountView({ output: "ascii art", nowrap: true });

    expect(wrapper.get("pre").classes()).toContain("whitespace-pre");
  });

  it("offers the height toggle only for long output", async () => {
    const short = mountView({ output: "short" });
    expect(short.find('button[aria-label="Show full height"]').exists()).toBe(false);

    const long = mountView({ output: Array.from({ length: 40 }, (_, i) => `row ${i}`).join("\n") });
    const toggle = long.get('button[aria-label="Show full height"]');
    expect(long.get("pre").classes()).toContain("max-h-96");

    await toggle.trigger("click");
    expect(long.get("pre").classes()).not.toContain("max-h-96");
  });

  it("truncates the rendered view of a very large output and can show all", async () => {
    const big = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join("\n");
    const wrapper = mountView({ output: big });

    expect(wrapper.get("pre").text().split("\n")).toHaveLength(2000);
    expect(wrapper.get("[data-truncated]").text()).toContain(
      "Showing the first 2,000 lines of 5,000. Copy and download include everything.",
    );
    // The readout still describes the whole output, not the visible head.
    expect(wrapper.get("[data-readout]").text()).toContain("5,000 lines");

    await wrapper.get("[data-truncated] button").trigger("click");
    expect(wrapper.find("[data-truncated]").exists()).toBe(false);
    expect(wrapper.get("pre").text().split("\n")).toHaveLength(5000);
  });

  it("downloads the full text under the tool slug, sniffing JSON from plain text", async () => {
    const wrapper = mountView({ output: '{"a":1}', type: "text/plain" });
    await wrapper.get('button[aria-label="Download output"]').trigger("click");

    expect(downloadText).toHaveBeenCalledWith(
      '{"a":1}',
      "demo-tool-output.json",
      "application/json",
    );
  });

  it("trusts a declared type and an explicit filename", async () => {
    const wrapper = mountView({ output: "a,b\n1,2", type: "text/csv", filename: "report" });
    await wrapper.get('button[aria-label="Download output"]').trigger("click");

    expect(downloadText).toHaveBeenCalledWith("a,b\n1,2", "report.csv", "text/csv");
  });
});

describe("OutputView record output", () => {
  const few = { Name: "Ada", Born: "1815" };
  const many = Object.fromEntries(
    Array.from({ length: 14 }, (_, i) => [`Key ${i}`, i === 3 ? "needle" : `value ${i}`]),
  );

  it("renders the rows and no filter for a short record", () => {
    const wrapper = mountView({ output: few });

    expect(wrapper.findAll("dt").map((dt) => dt.text())).toEqual(["Name", "Born"]);
    expect(wrapper.find('input[aria-label="Filter rows"]').exists()).toBe(false);
    expect(wrapper.get("[data-readout]").text()).toBe("2 rows");
  });

  it("filters a long record and reports how many rows are shown", async () => {
    const wrapper = mountView({ output: many });
    const filter = wrapper.get('input[aria-label="Filter rows"]');

    await filter.setValue("needle");
    expect(wrapper.findAll("dt").map((dt) => dt.text())).toEqual(["Key 3"]);
    expect(wrapper.get("[data-readout]").text()).toBe("1 of 14 rows");

    await filter.setValue("no such thing");
    expect(wrapper.findAll("dt")).toHaveLength(0);
    expect(wrapper.text()).toContain("No rows match that filter.");
  });

  it("downloads the record as JSON", async () => {
    const wrapper = mountView({ output: few });
    await wrapper.get('button[aria-label="Download as JSON"]').trigger("click");

    expect(downloadText).toHaveBeenCalledWith(
      JSON.stringify(few, null, 2),
      "demo-tool-output.json",
      "application/json",
    );
  });

  it("offers copy as JSON next to copy", () => {
    const wrapper = mountView({ output: few });

    expect(wrapper.find('button[aria-label="Copy as JSON"]').exists()).toBe(true);
  });
});

describe("OutputView layout hints", () => {
  it("moves primary rows to the top", () => {
    const wrapper = mount(OutputView, {
      props: {
        output: { Category: "Users", Note: "x", Command: "gam info user" },
        primary: ["Command"],
      },
    });
    const text = wrapper.text();
    expect(text.indexOf("Command")).toBeLessThan(text.indexOf("Category"));
    wrapper.unmount();
  });

  it("ignores a primary label the output does not have", () => {
    const wrapper = mount(OutputView, {
      props: { output: { A: "1", B: "2" }, primary: ["Missing"] },
    });
    const text = wrapper.text();
    expect(text.indexOf("A")).toBeLessThan(text.indexOf("B"));
    wrapper.unmount();
  });

  it("follows nowrap when it changes and tightens the leading on request", async () => {
    const wrapper = mount(OutputView, { props: { output: "a  b", tight: true } });
    expect(wrapper.get("pre").classes()).toContain("whitespace-pre-wrap");
    expect(wrapper.get("pre").classes()).toContain("leading-none");

    await wrapper.setProps({ nowrap: true });
    await nextTick();
    expect(wrapper.get("pre").classes()).toContain("whitespace-pre");
    wrapper.unmount();
  });
});

/**
 * CodePane: the labeled mono editor well shared by the two-pane code
 * transform panels. Runs in the "components" vitest project (happy-dom):
 *
 *   npx vitest run --project components src/components/tool/CodePane.spec.ts
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import CodePane from "./CodePane.vue";

function pane(props: Record<string, unknown> = {}, slots: Record<string, string> = {}) {
  return mount(CodePane, {
    props: { modelValue: "", label: "Source", ...props },
    slots,
    attachTo: document.body,
  });
}

describe("CodePane", () => {
  it("labels the text box and emits what is typed", async () => {
    const wrapper = pane();
    const area = wrapper.get("textarea");
    const label = wrapper.get("label");
    expect(label.text()).toBe("Source");
    expect(label.attributes("for")).toBe(area.attributes("id"));

    await area.setValue("select 1");
    expect(wrapper.emitted("update:modelValue")?.[0]).toEqual(["select 1"]);
    wrapper.unmount();
  });

  it("shows a line and size readout once there is text", () => {
    const empty = pane();
    expect(empty.find('[data-testid="code-pane-readout"]').exists()).toBe(false);
    empty.unmount();

    const wrapper = pane({ modelValue: "a\nb\nc" });
    expect(wrapper.get('[data-testid="code-pane-readout"]').text()).toBe("3 lines, 5 B");
    wrapper.unmount();
  });

  it("numbers the lines while wrapping is off and drops the gutter when it is on", async () => {
    const wrapper = pane({ modelValue: "a\nb\nc" });
    expect(wrapper.get('[data-testid="code-pane-gutter"]').text()).toBe("1\n2\n3");
    expect(wrapper.get("textarea").attributes("wrap")).toBe("off");

    const wrap = wrapper.findAll("button").find((b) => b.text() === "Wrap")!;
    await wrap.trigger("click");
    expect(wrap.attributes("aria-pressed")).toBe("true");
    expect(wrapper.find('[data-testid="code-pane-gutter"]').exists()).toBe(false);
    expect(wrapper.get("textarea").attributes("wrap")).toBe("soft");
    wrapper.unmount();
  });

  it("marks the error line, and only when that line exists", () => {
    const marked = pane({ modelValue: "a\nb\nc", errorLine: 2 });
    const band = marked.get('[data-testid="code-pane-error-line"]');
    // 8px top padding plus one 20px line above it.
    expect(band.attributes("style")).toContain("top: 28px");
    marked.unmount();

    const outOfRange = pane({ modelValue: "a", errorLine: 9 });
    expect(outOfRange.find('[data-testid="code-pane-error-line"]').exists()).toBe(false);
    outOfRange.unmount();
  });

  it("dims a stale result, says so, and turns Copy and Download off", () => {
    const wrapper = pane({ modelValue: "old", readonly: true, filename: "o.txt", stale: true });
    expect(wrapper.get('[data-testid="code-pane-stale"]').text()).toBe(
      "This result is from the earlier input.",
    );
    const copy = wrapper.findAll("button").find((b) => b.text() === "Copy")!;
    const download = wrapper.findAll("button").find((b) => b.text() === "Download")!;
    expect(copy.attributes("disabled")).toBeDefined();
    expect(download.attributes("disabled")).toBeDefined();
    wrapper.unmount();

    const fresh = pane({ modelValue: "new", readonly: true, filename: "o.txt" });
    expect(fresh.find('[data-testid="code-pane-stale"]').exists()).toBe(false);
    const freshCopy = fresh.findAll("button").find((b) => b.text() === "Copy")!;
    expect(freshCopy.attributes("disabled")).toBeUndefined();
    fresh.unmount();
  });

  it("is read only without a file picker when readonly", () => {
    const wrapper = pane({ modelValue: "out", readonly: true, filename: "out.txt" });
    expect(wrapper.get("textarea").attributes("readonly")).toBeDefined();
    const labels = wrapper.findAll("button").map((b) => b.text());
    expect(labels).not.toContain("Open file...");
    expect(labels).toContain("Download");
    expect(wrapper.find('input[type="file"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("offers Open file on an editable pane and no Download without a filename", () => {
    const wrapper = pane({ modelValue: "x" });
    const labels = wrapper.findAll("button").map((b) => b.text());
    expect(labels).toContain("Open file...");
    expect(labels).not.toContain("Download");
    expect(wrapper.find('input[type="file"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it("reads a dropped file into the model", async () => {
    const wrapper = pane();
    const file = new File(["hello\nworld"], "note.txt", { type: "text/plain" });
    const input = wrapper.get('input[type="file"]');
    Object.defineProperty(input.element, "files", { value: [file], configurable: true });
    await input.trigger("change");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(wrapper.emitted("update:modelValue")?.[0]).toEqual(["hello\nworld"]);
    expect(wrapper.emitted("file-loaded")?.[0]).toEqual(["note.txt"]);
    wrapper.unmount();
  });

  it("shows the example chip and emits when it is cleared", async () => {
    const wrapper = pane({ modelValue: "x", exampleActive: true });
    expect(wrapper.text()).toContain("Example input");
    await wrapper.get('button[aria-label="Clear example"]').trigger("click");
    expect(wrapper.emitted("clear-example")).toHaveLength(1);
    wrapper.unmount();
  });

  it("selects the offending position on jumpTo", async () => {
    const wrapper = pane({ modelValue: "one\ntwo words\nthree" });
    await (wrapper.vm as unknown as { jumpTo: (l: number, c?: number) => Promise<void> }).jumpTo(
      2,
      5,
    );
    const el = wrapper.get("textarea").element as HTMLTextAreaElement;
    expect(el.selectionStart).toBe(8);
    expect(el.selectionEnd).toBe(13);
    wrapper.unmount();
  });

  it("renders a caller's body in place of the text box", () => {
    const wrapper = pane(
      { modelValue: "# hi", readonly: true },
      { default: '<div class="preview">rendered</div>' },
    );
    expect(wrapper.find("textarea").exists()).toBe(false);
    expect(wrapper.get(".preview").text()).toBe("rendered");
    wrapper.unmount();
  });
});

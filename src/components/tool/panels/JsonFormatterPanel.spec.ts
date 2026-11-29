/**
 * The JSON formatter panel end to end in a DOM: the worked example, the
 * located syntax error with its repair and undo, the tree with search, and a
 * shared link's fragment.
 *
 *   npx vitest run src/components/tool/panels/JsonFormatterPanel.spec.ts
 */
import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JsonFormatterPanel from "./JsonFormatterPanel.vue";
import { clearCarriedInput } from "@/lib/carry-input";
import { meta } from "@/tools/json-formatter/meta";

const mounted: VueWrapper[] = [];

function mountPanel(): VueWrapper {
  const wrapper = mount(JsonFormatterPanel, { props: { meta }, attachTo: document.body });
  mounted.push(wrapper);
  return wrapper;
}

function inputOf(wrapper: VueWrapper): HTMLTextAreaElement {
  return wrapper.get("#json-input").element as HTMLTextAreaElement;
}

function button(wrapper: VueWrapper, label: string) {
  const found = wrapper.findAll("button").find((b) => b.text().trim() === label);
  if (!found) throw new Error(`no "${label}" button`);
  return found;
}

beforeEach(() => {
  history.replaceState(null, "", window.location.pathname);
  clearCarriedInput();
});

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount();
});

describe("JsonFormatterPanel", () => {
  it("formats the worked example on first paint and keeps it out of the URL", async () => {
    const wrapper = mountPanel();
    await vi.waitFor(() => expect(wrapper.text()).toContain('"invoice"'));
    expect(wrapper.text()).toContain("Example input");
    expect(wrapper.text()).toContain("Max depth");
    // Line numbers and one row per formatted line.
    expect(wrapper.text()).toContain('"INV-2024-0417"');
    expect(window.location.hash).toBe("");
  });

  it("locates a syntax error, repairs it, and undoes the repair", async () => {
    const wrapper = mountPanel();
    await wrapper.get("#json-input").setValue('{\n  "a": 1,\n}');
    await vi.waitFor(() => expect(wrapper.text()).toContain("Invalid JSON at line 2, column 9"));
    expect(wrapper.text()).toContain("Trailing comma before the closing }");
    expect(wrapper.get("pre").text()).toContain('2 |   "a": 1,');
    expect(wrapper.get("pre").text()).toContain("^");

    await button(wrapper, "Go to error").trigger("click");
    expect(inputOf(wrapper).selectionStart).toBe(10);
    expect(inputOf(wrapper).selectionEnd).toBe(11);

    await button(wrapper, "Repair it").trigger("click");
    expect(inputOf(wrapper).value).toBe('{\n  "a": 1\n}');
    expect(wrapper.text()).toContain("Removed 1 trailing comma.");
    expect(wrapper.text()).not.toContain("Invalid JSON");

    await button(wrapper, "Undo repair").trigger("click");
    expect(inputOf(wrapper).value).toBe('{\n  "a": 1,\n}');
    await vi.waitFor(() => expect(wrapper.text()).toContain("Invalid JSON"));
  });

  it("shows a searchable tree and names the selected node's path", async () => {
    const wrapper = mountPanel();
    await vi.waitFor(() => expect(wrapper.text()).toContain('"invoice"'));

    const treeTab = wrapper.findAll('[role="radio"]').find((r) => r.text() === "Tree");
    expect(treeTab).toBeDefined();
    await treeTab!.trigger("click");
    await vi.waitFor(() => expect(wrapper.text()).toContain("{ 5 keys }"));
    // Two levels open by default: the customer object's own keys are visible.
    expect(wrapper.text()).toContain("Riverbend Coffee Roasters");
    expect(window.location.hash).toContain("view=tree");

    await wrapper.get('input[type="search"]').setValue("riverbend");
    await vi.waitFor(() => expect(wrapper.text()).toContain("1 of 2"));
    expect(wrapper.get("code").text()).toBe("$.customer.name");
    expect(wrapper.findAll("mark").length).toBeGreaterThan(0);

    await wrapper.get('button[aria-label="Next match"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.get("code").text()).toBe("$.customer.email"));

    await button(wrapper, "Collapse all").trigger("click");
    await vi.waitFor(() => expect(wrapper.text()).not.toContain("Riverbend Coffee Roasters"));
  });

  it("loads a shared link instead of the example", async () => {
    history.replaceState(
      null,
      "",
      "#i=%7B%22b%22%3A+1%2C+%22a%22%3A+2%7D&mode=minify&sortKeys=true",
    );
    const wrapper = mountPanel();
    await vi.waitFor(() => expect(wrapper.text()).toContain('{"a":2,"b":1}'));
    expect(wrapper.text()).not.toContain("Example input");
    expect(inputOf(wrapper).value).toBe('{"b": 1, "a": 2}');
  });

  it("renders row output for the JWT mode from an old style link", async () => {
    const part = (value: unknown) =>
      btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const token = `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: "42" })}.sig`;
    history.replaceState(null, "", `#i=${encodeURIComponent(token)}&mode=jwt-decode&indent=2`);
    const wrapper = mountPanel();
    await vi.waitFor(() => expect(wrapper.text()).toContain("HS256"));
    expect(wrapper.text()).toContain("Signature verified");
    // No tree for a mode that is not a JSON document.
    expect(wrapper.findAll('[role="radio"]').some((r) => r.text() === "Tree")).toBe(false);
  });

  it("formats without changing numbers, key order or duplicate keys", async () => {
    const wrapper = mountPanel();
    await wrapper
      .get("#json-input")
      .setValue('{"dup":1,"dup":2,"b":1.0,"10":12345678901234567890,"2":1e400}');
    await vi.waitFor(() => expect(wrapper.text()).toContain("12345678901234567890"));
    // The gutter's line numbers are part of the text, so check piece by piece.
    const region = wrapper.get('[role="region"]').text().replace(/\s+/g, "");
    expect(region.split('"dup":').length - 1).toBe(2);
    expect(region).toContain('"dup":1,');
    expect(region).toContain('"b":1.0,');
    expect(region).toContain('"10":12345678901234567890,');
    expect(region).toContain('"2":1e400');
    expect(region.indexOf('"dup"')).toBeLessThan(region.indexOf('"b"'));
    expect(region.indexOf('"b"')).toBeLessThan(region.indexOf('"10"'));
    expect(region.indexOf('"10"')).toBeLessThan(region.indexOf('"2":1e400'));
    // Nothing changed in the code view, so there is nothing to warn about there.
    expect(wrapper.text()).not.toContain("duplicate key");

    // The tree is built from parsed values, so it says what differs.
    const treeTab = wrapper.findAll('[role="radio"]').find((r) => r.text() === "Tree");
    await treeTab!.trigger("click");
    await vi.waitFor(() => expect(wrapper.text()).toContain("The Tree view shows parsed values"));
    expect(wrapper.text()).toContain("1 duplicate key");
    expect(wrapper.text()).toContain("2 numbers are too large or too precise");
    expect(wrapper.text()).toContain("number-like keys");
  });

  it("reads past a byte order mark", async () => {
    const wrapper = mountPanel();
    await wrapper.get("#json-input").setValue(String.fromCharCode(0xfeff) + '{"a":1}');
    await vi.waitFor(() => expect(wrapper.get('[role="region"]').text()).toContain('"a"'));
    expect(wrapper.text()).not.toContain("Invalid JSON");
  });

  it("formats 5,000 levels of nesting instead of overflowing the stack", async () => {
    const wrapper = mountPanel();
    history.replaceState(null, "", "#mode=minify");
    await wrapper.get("#json-input").setValue("[".repeat(5000) + "]".repeat(5000));
    await vi.waitFor(() => expect(wrapper.text()).toContain("Max depth"));
    expect(wrapper.text()).not.toContain("Maximum call stack");
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it("exposes the tree as one tab stop with arrow key navigation", async () => {
    const wrapper = mountPanel();
    await wrapper.get("#json-input").setValue('{"a":{"":3,"z":4},"b":[1,2]}');
    await vi.waitFor(() => expect(wrapper.text()).toContain('"a"'));
    const treeTab = wrapper.findAll('[role="radio"]').find((r) => r.text() === "Tree");
    await treeTab!.trigger("click");
    const tree = wrapper.get('[role="tree"]');
    expect(tree.attributes("tabindex")).toBe("0");
    // No focusable descendants: rows are reached with the arrow keys.
    expect(tree.findAll("button, [tabindex]").length).toBe(0);

    const active = () => {
      const id = wrapper.get('[role="tree"]').attributes("aria-activedescendant");
      return id ? wrapper.get("#" + id) : null;
    };
    await tree.trigger("focus");
    expect(active()!.attributes("aria-level")).toBe("1");
    expect(active()!.attributes("aria-expanded")).toBe("true");
    expect(active()!.attributes("aria-selected")).toBe("true");

    await tree.trigger("keydown", { key: "ArrowDown" });
    expect(active()!.text()).toContain('"a"');
    expect(active()!.attributes("aria-level")).toBe("2");
    expect(wrapper.get("code").text()).toBe("$.a");
    // Right opens the node. An empty key is shown quoted, not as nothing.
    expect(active()!.attributes("aria-expanded")).toBe("false");
    await tree.trigger("keydown", { key: "ArrowRight" });
    expect(active()!.attributes("aria-expanded")).toBe("true");
    expect(wrapper.get('[role="tree"]').text()).toContain('"":3');

    // Left closes it again; Right twice opens it and steps inside.
    await tree.trigger("keydown", { key: "ArrowLeft" });
    expect(active()!.attributes("aria-expanded")).toBe("false");
    expect(wrapper.get('[role="tree"]').text()).not.toContain('"":3');
    await tree.trigger("keydown", { key: "ArrowRight" });
    await tree.trigger("keydown", { key: "ArrowRight" });
    expect(wrapper.get("code").text()).toBe('$.a[""]');
    await tree.trigger("keydown", { key: "ArrowLeft" });
    expect(wrapper.get("code").text()).toBe("$.a");

    await tree.trigger("keydown", { key: "End" });
    expect(wrapper.get("code").text()).toBe("$.b");
    expect(active()!.attributes("aria-expanded")).toBe("false");
    await tree.trigger("keydown", { key: "Home" });
    expect(wrapper.get("code").text()).toBe("$");
  });

  it("repairs without changing numbers, key order or duplicate keys", async () => {
    const wrapper = mountPanel();
    await wrapper
      .get("#json-input")
      .setValue(`{big:12345678901234567890, 'f':1.0, 'h':1e400, "dup":1, "dup":2, "10":1, "2":2,}`);
    await vi.waitFor(() => expect(wrapper.text()).toContain("Invalid JSON"));
    await button(wrapper, "Repair it").trigger("click");
    expect(inputOf(wrapper).value).toBe(
      [
        "{",
        '  "big": 12345678901234567890,',
        '  "f": 1.0,',
        '  "h": 1e400,',
        '  "dup": 1,',
        '  "dup": 2,',
        '  "10": 1,',
        '  "2": 2',
        "}",
      ].join("\n"),
    );
    expect(wrapper.text()).toContain("Quoted 1 bare key");
  });

  it("pauses live formatting for a very large input until Format now", async () => {
    const wrapper = mountPanel();
    const big = "[" + Array.from({ length: 90_000 }, (_, i) => `"item ${i}"`).join(",") + "]";
    expect(big.length).toBeGreaterThan(1_000_000);
    await wrapper.get("#json-input").setValue(big);
    await vi.waitFor(() => expect(wrapper.text()).toContain("Live formatting is paused"));
    expect(wrapper.find('[role="region"]').exists()).toBe(false);
    await button(wrapper, "Format now").trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[role="region"]').exists()).toBe(true));
    expect(wrapper.text()).not.toContain("Live formatting is paused");
  });
});

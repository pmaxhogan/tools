/**
 * ToolShell's sample-file path, which is the one place the generic panel feeds
 * `run()` something other than the textarea.
 *
 * The regression this guards: "Try a sample" on a binary tool loaded the bytes
 * and showed the file chip, but the run stayed behind the 150ms keystroke
 * debounce, so for that frame the panel showed a fresh file next to the old
 * "provide a file" message, promoted to a red error because `isHint` reads
 * `fileBytes`. Live QA read that frame as the bytes never reaching `run()`.
 *
 * From the click onward `setTimeout` is faked and never advanced, so
 * everything asserted below happened without the debounce ever firing: if a
 * sample only landed on the timer, these fail.
 *
 * Needs a DOM, so it is a `.spec.ts` (the happy-dom "components" project):
 *
 *   npx vitest run src/components/tool/ToolShell.spec.ts
 */
import { readFileSync } from "node:fs";
import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import ToolShell from "./ToolShell.vue";
import { clearCarriedInput, getCarriedInput, setCarriedInput } from "@/lib/carry-input";
import { meta as bufferMeta } from "@/tools/buffer-calculator/meta";
import { meta as dilutionMeta } from "@/tools/dilution-calculator/meta";
import { meta as halfLifeMeta } from "@/tools/half-life-decay/meta";
import { meta as hashIdMeta } from "@/tools/hash-identifier/meta";
import { meta as hmacFullMeta } from "@/tools/hmac-generator/meta";
import { meta as icsMeta } from "@/tools/ics-inspector/meta";
import { meta as oryxMeta } from "@/tools/oryx-layout-diff/meta";
import { meta as patchMeta } from "@/tools/unified-diff-patch-applier/meta";
import { meta as loremMeta } from "@/tools/lorem-ipsum-generator/meta";
import { meta as printCostMeta } from "@/tools/print-cost-calculator/meta";
import { meta as raidzMeta } from "@/tools/raidz-calculator/meta";
import { meta as dividerMeta } from "@/tools/voltage-divider/meta";
import { meta as wasmMeta } from "@/tools/wasm-inspector/meta";

/**
 * The samples are served straight off disk, so this spec fails if a bundled
 * sample stops being what its tool can read, not only if the shell breaks.
 */
function sampleBytes(name: string): ArrayBuffer {
  const buffer = readFileSync(`public/samples/${name}`);
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;
}

/** Serves /samples/<name> from public/, the way the deployed site does. */
function stubSamples(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const name = /^\/samples\/(.+)$/.exec(String(url))?.[1];
      if (!name) throw new Error(`unexpected fetch: ${String(url)}`);
      return new Response(sampleBytes(name), { status: 200 });
    }),
  );
}

/**
 * Drain promises and renders until `text` is on screen, or give up.
 *
 * Deliberately never touches the clock, because this is what runs after the
 * click: loading a sample is a chain of awaits (fetch, blob, arrayBuffer) and
 * not one of them is a timer, so if the panel updates here it did so without
 * the debounce, which is the whole point of the spec.
 */
async function settleUntil(wrapper: VueWrapper, text: string): Promise<void> {
  for (let i = 0; i < 500; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    await nextTick();
    if (wrapper.text().includes(text)) return;
  }
}

/**
 * Mount and wait for the tool's logic module to arrive, which it announces by
 * rejecting the empty input the shell starts with. Clicking before that would
 * test nothing: `run()` is a no-op until the module lands.
 *
 * The clock stays real until that has happened, because the lazy import is a
 * transform that costs real milliseconds, and more of them when the rest of
 * the suite is running. The debounce is frozen only once the panel is ready,
 * so it can never be what delivers the sample.
 */
async function mountShell(meta: typeof wasmMeta, emptyInputMessage: string) {
  // Attached to the document because FileDrop's shared paste dispatcher only
  // considers zones whose element is connected: a detached shell never gets a
  // paste, so the paste cases below would pass for the wrong reason.
  const wrapper = mount(ToolShell, { props: { meta }, attachTo: document.body });
  mountedShells.push(wrapper);
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline && !wrapper.text().includes(emptyInputMessage)) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    await nextTick();
  }
  expect(wrapper.text()).toContain(emptyInputMessage);

  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  return wrapper;
}

/** Attached shells, torn down in afterEach so the next case starts clean. */
const mountedShells: VueWrapper[] = [];

const WASM_EMPTY = "Add a .wasm module to inspect it.";
const ICS_EMPTY = "Paste .ics text or drop a calendar file.";
const HMAC_EMPTY = "Nothing to authenticate.";
/**
 * hmac-generator without its worked example. A secret-shaped tool now opens
 * on its (fake) example like any other, and these cases want the empty box.
 */
const hmacMeta: typeof hmacFullMeta = {
  ...hmacFullMeta,
  examples: undefined,
  // Every option on screen at once: these cases are about the fragment and
  // masking, not about which controls a mode shows.
  options: (hmacFullMeta.options ?? []).map((spec) => ({ ...spec, visibleWhen: undefined })),
};

/** The fragment as it stands right now, parsed rather than matched as text. */
function fragmentParams(): URLSearchParams {
  return new URLSearchParams(window.location.hash.replace(/^#/, ""));
}

/** Puts the page on a shared link before a shell is mounted onto it. */
function setFragment(hash: string): void {
  history.replaceState(null, "", hash);
}

function sampleButton(wrapper: VueWrapper) {
  const button = wrapper.findAll("button").find((b) => b.text().includes("Try a sample"));
  if (!button) throw new Error("no sample button rendered");
  return button;
}

/**
 * The carry store is a module global that FileDrop now writes to on every file
 * the shell receives, so a leftover entry would leak between cases.
 */
beforeEach(() => {
  clearCarriedInput();
});

afterEach(() => {
  // The fragment is a document global, so a case that wrote one would put the
  // next mount on a shared link it never asked for.
  history.replaceState(null, "", window.location.pathname);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const wrapper of mountedShells.splice(0)) wrapper.unmount();
  clearCarriedInput();
});

describe("ToolShell sample files", () => {
  it("feeds a binary sample to run() without waiting for the debounce", async () => {
    stubSamples();
    const wrapper = await mountShell(wasmMeta, WASM_EMPTY);

    await sampleButton(wrapper).trigger("click");
    await settleUntil(wrapper, "env.log");

    const text = wrapper.text();
    // The chip reports the bytes the shell holds...
    expect(text).toContain("sample.wasm");
    expect(text).toContain("35 B");
    // ...and run() parsed those same bytes, with the debounce still frozen.
    expect(text).toContain("env.log");
    expect(text).toContain("35 bytes");
    expect(text).not.toContain(WASM_EMPTY);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it("does the same for a sample whose bytes are text", async () => {
    stubSamples();
    const wrapper = await mountShell(icsMeta, ICS_EMPTY);

    await sampleButton(wrapper).trigger("click");
    await settleUntil(wrapper, "Quarterly planning sync");

    const text = wrapper.text();
    expect(text).toContain("sample.ics");
    expect(text).toContain("Quarterly planning sync");
    expect(text).not.toContain(ICS_EMPTY);
  });

  it("clears the output and the chip when the file chip's x is pressed", async () => {
    stubSamples();
    const wrapper = await mountShell(wasmMeta, WASM_EMPTY);

    await sampleButton(wrapper).trigger("click");
    await settleUntil(wrapper, "env.log");
    expect(wrapper.text()).toContain("env.log");

    await wrapper.get('[aria-label="Remove file"]').trigger("click");
    await settleUntil(wrapper, WASM_EMPTY);

    expect(wrapper.text()).not.toContain("sample.wasm");
    expect(wrapper.text()).toContain(WASM_EMPTY);
    // Back to waiting for input, so the message is a neutral hint, not an alert.
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it("reports a sample that could not be fetched", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 404 })),
    );
    const wrapper = await mountShell(wasmMeta, WASM_EMPTY);

    await sampleButton(wrapper).trigger("click");
    await settleUntil(wrapper, "Could not load the sample file.");

    expect(wrapper.text()).toContain("Could not load the sample file.");
  });
});

/**
 * The input well is a `bare` FileDrop now, so drop, the picker, and clipboard
 * paste all arrive through the shared component instead of the shell's own
 * handlers. These cases pin the three routes down to `readFile`, plus the two
 * things the migration must not break: a text paste into the textarea, and the
 * fact that clicking inside the well does not fire the file picker.
 */
describe("ToolShell file input through FileDrop", () => {
  /** A real module off disk, so `run()` has something it can actually parse. */
  function wasmFile(name: string): File {
    return new File([sampleBytes("sample.wasm")], name, { type: "application/wasm" });
  }

  function buttonSaying(wrapper: VueWrapper, text: string) {
    const button = wrapper.findAll("button").find((b) => b.text().includes(text));
    if (!button) throw new Error(`no button saying ${text}`);
    return button;
  }

  /** Throws rather than silently skipping, so a renamed chip fails the case. */
  function spanSaying(wrapper: VueWrapper, text: string) {
    const span = wrapper.findAll("span").find((s) => s.text() === text);
    if (!span) throw new Error(`no span saying ${text}`);
    return span;
  }

  it("reads a file dropped on the well and carries it to the next tool", async () => {
    const wrapper = await mountShell(wasmMeta, WASM_EMPTY);
    const file = wasmFile("dropped.wasm");

    // The well is not a role="button" any more (`:interactive="false"`), so it
    // is addressed by its test id; drop still works exactly as before.
    await wrapper
      .get('[data-testid="filedrop-zone"]')
      .trigger("drop", { dataTransfer: { files: [file] } });
    await settleUntil(wrapper, "env.log");

    expect(wrapper.text()).toContain("dropped.wasm");
    expect(wrapper.text()).toContain("env.log");
    // FileDrop, not the shell, owns the file half of the cross tool carry.
    const carried = getCarriedInput();
    expect(carried?.kind).toBe("file");
    expect(carried?.file).toBe(file);
    expect(carried?.fromSlug).toBe("wasm-inspector");
  });

  it("reads a file chosen from the picker", async () => {
    const wrapper = await mountShell(wasmMeta, WASM_EMPTY);
    const picker = wrapper.get('input[type="file"]');
    Object.defineProperty(picker.element, "files", {
      value: [wasmFile("picked.wasm")],
      configurable: true,
    });

    await picker.trigger("change");
    await settleUntil(wrapper, "env.log");

    expect(wrapper.text()).toContain("picked.wasm");
    expect(wrapper.text()).toContain("env.log");
  });

  it("opens the picker from the Open file button", async () => {
    const wrapper = await mountShell(wasmMeta, WASM_EMPTY);
    const picker = wrapper.get('input[type="file"]').element as HTMLInputElement;
    const click = vi.spyOn(picker, "click").mockImplementation(() => {});

    await buttonSaying(wrapper, "Open file").trigger("click");

    expect(click).toHaveBeenCalledTimes(1);
  });

  it("reads a file pasted from the clipboard", async () => {
    const wrapper = await mountShell(wasmMeta, WASM_EMPTY);
    const event = new Event("paste");
    Object.defineProperty(event, "clipboardData", { value: { files: [wasmFile("pasted.wasm")] } });

    document.dispatchEvent(event);
    await settleUntil(wrapper, "env.log");

    expect(wrapper.text()).toContain("pasted.wasm");
  });

  it("leaves a text paste in the textarea alone", async () => {
    const wrapper = await mountShell(wasmMeta, WASM_EMPTY);
    (wrapper.get("textarea").element as HTMLTextAreaElement).focus();

    const event = new Event("paste", { cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { files: [] } });
    document.dispatchEvent(event);
    await nextTick();

    // Nothing intercepted it, so the browser's own paste into the box stands.
    expect(event.defaultPrevented).toBe(false);
    expect(wrapper.text()).toContain(WASM_EMPTY);
    expect(wrapper.text()).not.toContain("35 B");
  });

  it("does not open the picker from the textarea, the label, or the file chip", async () => {
    stubSamples();
    const wrapper = await mountShell(wasmMeta, WASM_EMPTY);
    await sampleButton(wrapper).trigger("click");
    await settleUntil(wrapper, "env.log");

    const picker = wrapper.get('input[type="file"]').element as HTMLInputElement;
    const click = vi.spyOn(picker, "click").mockImplementation(() => {});

    await wrapper.get("textarea").trigger("click");
    await spanSaying(wrapper, "Input").trigger("click");
    await spanSaying(wrapper, "sample.wasm").trigger("click");

    expect(click).not.toHaveBeenCalled();
    // The chip's own x still works, and it is not a picker click either.
    await wrapper.get('[aria-label="Remove file"]').trigger("click");
    await settleUntil(wrapper, WASM_EMPTY);
    expect(click).not.toHaveBeenCalled();
    expect(wrapper.text()).not.toContain("sample.wasm");
  });

  /*
   * A quick entry box is hidden with v-show, so its FileDrop stays mounted and
   * connected and would still be a candidate for the page wide paste listener.
   * A file pasted with the box shut would then load into a well nobody can see.
   */
  it("ignores a file paste while a quick entry box is collapsed", async () => {
    const wrapper = mount(ToolShell, { props: { meta: raidzMeta }, attachTo: document.body });
    mountedShells.push(wrapper);
    await nextTick();

    const event = new Event("paste");
    Object.defineProperty(event, "clipboardData", {
      value: { files: [new File(["6x4TB raidz2"], "layout.txt", { type: "text/plain" })] },
    });
    document.dispatchEvent(event);
    for (let i = 0; i < 50; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      await nextTick();
    }

    expect((wrapper.get("textarea").element as HTMLTextAreaElement).value).toBe("");

    // Opened, it takes pastes like any other well.
    await buttonSaying(wrapper, "Quick entry").trigger("click");
    const second = new Event("paste");
    Object.defineProperty(second, "clipboardData", {
      value: { files: [new File(["6x4TB raidz2"], "layout.txt", { type: "text/plain" })] },
    });
    document.dispatchEvent(second);
    for (let i = 0; i < 50; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      await nextTick();
      if ((wrapper.get("textarea").element as HTMLTextAreaElement).value) break;
    }
    expect((wrapper.get("textarea").element as HTMLTextAreaElement).value).toBe("6x4TB raidz2");
  });

  it("puts one focus ring on the well and none on the textarea", async () => {
    const wrapper = await mountShell(wasmMeta, WASM_EMPTY);
    const well = wrapper.get("#tool-input-well");

    expect(well.classes()).toContain("focus-within:ring-3");
    expect(well.classes()).toContain("focus-within:ring-ring/50");
    expect(wrapper.get("textarea").classes()).toContain("focus-visible:ring-0");
  });
});

/**
 * The text half of the cross tool carry, which lives in the shell because only
 * the shell knows what is in the box. The file half is FileDrop's and is
 * covered by FileDrop.spec.ts.
 */
describe("ToolShell text carry", () => {
  function carryText(text: string): void {
    setCarriedInput({
      kind: "text",
      text,
      fromSlug: "json-formatter",
      fromName: "JSON formatter",
      at: Date.now(),
    });
  }

  it("offers text from another tool and fills the box with it", async () => {
    carryText("(module)");
    const wrapper = await mountShell(wasmMeta, WASM_EMPTY);
    expect(wrapper.text()).toContain("Use text from JSON formatter");

    const fill = wrapper.findAll("button").find((b) => b.text().includes("Use text from"));
    if (!fill) throw new Error("no chip offering the carried text");
    await fill.trigger("click");
    await nextTick();

    expect((wrapper.get("textarea").element as HTMLTextAreaElement).value).toBe("(module)");
    // Filled, so the offer has nothing left to offer.
    expect(wrapper.text()).not.toContain("Use text from JSON formatter");
  });

  it("drops the offer when the chip is dismissed", async () => {
    carryText("(module)");
    const wrapper = await mountShell(wasmMeta, WASM_EMPTY);

    await wrapper.get('[aria-label="Dismiss the carried text"]').trigger("click");
    await nextTick();

    expect(wrapper.text()).not.toContain("Use text from");
    expect(getCarriedInput()).toBeNull();
  });

  it("does not offer text this same tool carried", async () => {
    setCarriedInput({
      kind: "text",
      text: "(module)",
      fromSlug: "wasm-inspector",
      fromName: "WASM Inspector",
      at: Date.now(),
    });
    const wrapper = await mountShell(wasmMeta, WASM_EMPTY);
    expect(wrapper.text()).not.toContain("Use text from");
  });

  it("carries the text it just ran with", async () => {
    const wrapper = await mountShell(wasmMeta, WASM_EMPTY);

    await wrapper.get("textarea").setValue("(module)");
    vi.advanceTimersByTime(200);
    await nextTick();

    const carried = getCarriedInput();
    expect(carried?.kind).toBe("text");
    expect(carried?.text).toBe("(module)");
    expect(carried?.fromSlug).toBe("wasm-inspector");
    expect(carried?.fromName).toBe("WASM Inspector");
  });
});

/*
 * Sensitive options. hmac-generator declares a `key` option flagged sensitive
 * (a signing key) alongside plain ones, so one tool exercises both paths. The
 * fragment is parsed rather than string matched, because "keyEncoding" is a
 * visible option whose id starts with the sensitive one's.
 */
describe("ToolShell sensitive options", () => {
  it("keeps a sensitive value out of the fragment and round-trips the rest", async () => {
    const wrapper = await mountShell(hmacMeta, HMAC_EMPTY);

    await wrapper.get("#tool-input-well textarea").setValue("what do ya want for nothing?");
    await wrapper.get("#key").setValue("Jefe");
    await wrapper.get("#expected").setValue("abc123");
    vi.advanceTimersByTime(300);
    await nextTick();

    // hmac-generator also sets `sensitiveInput`, because its message box still
    // accepts the older "--- then the key" form, so the input stays out too.
    const params = fragmentParams();
    expect(params.has("i")).toBe(false);
    expect(params.get("expected")).toBe("abc123");
    expect(params.get("keyEncoding")).toBe("utf8");
    expect(params.has("key")).toBe(false);
    expect(window.location.hash).not.toContain("Jefe");
  });

  it("masks the sensitive control and leaves the others as they were", async () => {
    const wrapper = await mountShell(hmacMeta, HMAC_EMPTY);
    expect(wrapper.get("#key").attributes("type")).toBe("password");
    expect(wrapper.get("#key").attributes("autocomplete")).toBe("off");
    expect(wrapper.get("#expected").attributes("type")).toBeUndefined();
  });

  it("never pre-fills a sensitive option from a shared link", async () => {
    setFragment("#key=leaked-signing-key&expected=abc123&encoding=base64");
    const wrapper = await mountShell(hmacMeta, HMAC_EMPTY);

    expect((wrapper.get("#key").element as HTMLInputElement).value).toBe("");
    expect((wrapper.get("#expected").element as HTMLInputElement).value).toBe("abc123");

    // And the link is rewritten without it as soon as the shell syncs again.
    await wrapper.get("#tool-input-well textarea").setValue("hello there");
    vi.advanceTimersByTime(300);
    await nextTick();
    expect(fragmentParams().has("key")).toBe(false);
    expect(window.location.hash).not.toContain("leaked-signing-key");
  });
});

/* ------------------------------------------------------------------ *
 * Multi pane tools and fields forms
 *
 * These tools ship a worked example, so there is no empty-input message to
 * wait for: the shell is ready once the example's output is on screen. The
 * clock stays real throughout, and every assertion waits for its condition.
 * ------------------------------------------------------------------ */

async function waitFor(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
    await nextTick();
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function mountReady(meta: typeof wasmMeta, readyText: string): Promise<VueWrapper> {
  const wrapper = mount(ToolShell, { props: { meta }, attachTo: document.body });
  mountedShells.push(wrapper);
  await waitFor(() => wrapper.text().includes(readyText), `"${readyText}"`);
  return wrapper;
}

function textareaValues(wrapper: VueWrapper): string[] {
  return wrapper.findAll("textarea").map((t) => (t.element as HTMLTextAreaElement).value);
}

describe("ToolShell multi pane input", () => {
  const PATCH_READY = "Patched text";
  const DIFF = "@@ -2 +2 @@\n-beta\n+BETA";

  it("renders one labeled pane per declared input and fills them from the example", async () => {
    const wrapper = await mountReady(patchMeta, PATCH_READY);

    const labels = wrapper.findAll("label").map((l) => l.text());
    expect(labels).toContain("Original text");
    expect(labels).toContain("Unified diff");
    // Each label is bound to its own textarea.
    expect(wrapper.get("#tool-input-original").element.tagName).toBe("TEXTAREA");
    expect(wrapper.get('label[for="tool-input-diff"]').text()).toBe("Unified diff");

    const [original, diff] = textareaValues(wrapper);
    expect(original).toContain('greet("world");');
    expect(original).not.toContain("=====");
    expect(diff?.startsWith("--- a/greet.js")).toBe(true);
    expect(wrapper.text()).toContain("Example input");
    // The single box is not rendered beside the panes.
    expect(wrapper.find("#tool-input-well").exists()).toBe(false);
  });

  it("runs the panes as separate texts, so a ===== line in a document is just a line", async () => {
    const wrapper = await mountReady(patchMeta, PATCH_READY);
    await wrapper.get("#tool-input-original").setValue("Title\n=====\nbeta");
    await wrapper.get("#tool-input-diff").setValue("@@ -3 +3 @@\n-beta\n+BETA");
    await waitFor(() => wrapper.text().includes("Title\n=====\nBETA"), "the patched text");
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it("round-trips the panes through the fragment, one key each", async () => {
    const wrapper = await mountReady(patchMeta, PATCH_READY);
    // An untouched example stays out of the URL.
    expect(window.location.hash).toBe("");

    await wrapper.get("#tool-input-original").setValue("alpha\nbeta\ngamma");
    await wrapper.get("#tool-input-diff").setValue(DIFF);
    await waitFor(() => fragmentParams().has("i.1"), "the pane keys");
    const params = fragmentParams();
    expect(params.get("i.0")).toBe("alpha\nbeta\ngamma");
    expect(params.get("i.1")).toBe(DIFF);
    expect(params.has("i")).toBe(false);

    // A fresh mount on that link restores both panes and skips the example.
    const hash = window.location.hash;
    wrapper.unmount();
    setFragment(hash);
    const again = await mountReady(patchMeta, "alpha\nBETA\ngamma");
    expect(textareaValues(again)).toEqual(["alpha\nbeta\ngamma", DIFF]);
    expect(again.text()).not.toContain("Example input");
  });

  it("splits a link from before the panes existed with the tool's own splitInput", async () => {
    const legacy = new URLSearchParams({ i: `alpha\nbeta\ngamma\n=====\n${DIFF}` });
    setFragment(`#${legacy.toString()}`);
    const wrapper = await mountReady(patchMeta, "alpha\nBETA\ngamma");
    expect(textareaValues(wrapper)).toEqual(["alpha\nbeta\ngamma", DIFF]);
  });

  it("clears one pane with its own Clear button", async () => {
    const wrapper = await mountReady(patchMeta, PATCH_READY);
    await wrapper.get('[aria-label="Clear Unified diff"]').trigger("click");
    await waitFor(() => wrapper.text().includes("There is no diff to apply yet."), "the error");
    const [original, diff] = textareaValues(wrapper);
    expect(original).toContain('greet("world");');
    expect(diff).toBe("");
  });

  it("offers Undo after one pane's Clear and puts focus back in that pane", async () => {
    const wrapper = await mountReady(patchMeta, PATCH_READY);
    await wrapper.get("#tool-input-diff").setValue("--- a\n+++ b\n");
    await wrapper.get('[aria-label="Clear Unified diff"]').trigger("click");
    await nextTick();
    await nextTick();
    expect(textareaValues(wrapper)[1]).toBe("");
    expect(wrapper.find('[data-testid="cleared-note"]').exists()).toBe(true);
    expect(document.activeElement?.id).toBe("tool-input-diff");

    await wrapper.get('[data-testid="cleared-note"] button').trigger("click");
    await nextTick();
    expect(textareaValues(wrapper)[1]).toBe("--- a\n+++ b\n");
  });

  it("hands a pasted file to the pane focus is in", async () => {
    const wrapper = await mountReady(patchMeta, PATCH_READY);
    await wrapper.get("#tool-input-original").setValue("alpha\nbeta\ngamma");
    (wrapper.get("#tool-input-diff").element as HTMLTextAreaElement).focus();

    const event = new Event("paste");
    Object.defineProperty(event, "clipboardData", {
      value: { files: [new File([DIFF], "change.patch", { type: "text/x-diff" })] },
    });
    document.dispatchEvent(event);

    await waitFor(() => textareaValues(wrapper)[1] === DIFF, "the pasted diff");
    expect(textareaValues(wrapper)[0]).toBe("alpha\nbeta\ngamma");
  });

  it("neither offers nor hands on a text carry", async () => {
    setCarriedInput({
      kind: "text",
      text: "(module)",
      fromSlug: "json-formatter",
      fromName: "JSON formatter",
      at: Date.now(),
    });
    const wrapper = await mountReady(patchMeta, PATCH_READY);
    expect(wrapper.text()).not.toContain("Use text from");

    await wrapper.get("#tool-input-original").setValue("alpha\nbeta\ngamma");
    await wrapper.get("#tool-input-diff").setValue(DIFF);
    await waitFor(() => wrapper.text().includes("alpha\nBETA\ngamma"), "the patched text");
    expect(getCarriedInput()?.fromSlug).toBe("json-formatter");
  });

  it("swaps two like panes", async () => {
    const wrapper = await mountReady(oryxMeta, "BASE");
    const before = textareaValues(wrapper);
    const swap = wrapper.findAll("button").find((b) => b.text().includes("Swap"));
    if (!swap) throw new Error("no Swap button");
    await swap.trigger("click");
    await nextTick();
    expect(textareaValues(wrapper)).toEqual([before[1], before[0]]);
    // Patch and original are not interchangeable, so that tool has no Swap.
    const patch = await mountReady(patchMeta, PATCH_READY);
    expect(patch.findAll("button").some((b) => b.text().includes("Swap"))).toBe(false);
  });

  /*
   * Last on purpose: clearing an example is remembered for the session (the
   * shell never re-fills a box someone just emptied), so every later mount of
   * this tool in the same file would start without its example.
   */
  it("clears every pane with the example chip and shows a hint, not an error", async () => {
    const wrapper = await mountReady(patchMeta, PATCH_READY);
    await wrapper.get('[aria-label="Clear example"]').trigger("click");
    await waitFor(() => wrapper.text().includes("There is nothing to patch yet."), "the hint");
    expect(textareaValues(wrapper)).toEqual(["", ""]);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find('[role="status"]').exists()).toBe(true);
  });
});

describe("ToolShell fields form", () => {
  const DIVIDER_READY = "Formula";

  function field(wrapper: VueWrapper, key: string) {
    return wrapper.get(`#voltage-divider-field-${key}`);
  }
  function fieldValue(wrapper: VueWrapper, key: string): string {
    return (field(wrapper, key).element as HTMLInputElement).value;
  }
  function raw(wrapper: VueWrapper) {
    return wrapper.get("#tool-input-raw");
  }
  function rawHidden(wrapper: VueWrapper): boolean {
    return (raw(wrapper).element as HTMLElement).style.display === "none";
  }

  it("shows labeled boxes filled from the example and keeps the raw box out of the way", async () => {
    const wrapper = await mountReady(dividerMeta, DIVIDER_READY);

    expect(wrapper.get('label[for="voltage-divider-field-vin"]').text()).toContain(
      "Supply voltage",
    );
    expect(fieldValue(wrapper, "vin")).toBe("12");
    expect(fieldValue(wrapper, "r1")).toBe("1k");
    expect(fieldValue(wrapper, "r2")).toBe("2k");
    expect(fieldValue(wrapper, "vout")).toBe("");
    expect(rawHidden(wrapper)).toBe(true);
    // Two examples, so the chip is the picker, and it is still showing.
    expect(wrapper.find('[aria-label="Clear example"]').exists()).toBe(true);
  });

  it("composes the same string the tool always took and writes it to the fragment", async () => {
    const wrapper = await mountReady(dividerMeta, DIVIDER_READY);
    await field(wrapper, "r2").setValue("3k");
    await waitFor(() => fragmentParams().get("i") === "vin=12 r1=1k r2=3k", "the fragment");
    expect((raw(wrapper).element as HTMLTextAreaElement).value).toBe("vin=12 r1=1k r2=3k");
    // The first real edit ends the example.
    expect(wrapper.find('[aria-label="Clear example"]').exists()).toBe(false);
  });

  it("drops an emptied field from the string instead of sending an empty pair", async () => {
    const wrapper = await mountReady(dividerMeta, DIVIDER_READY);
    await field(wrapper, "r2").setValue("");
    await field(wrapper, "vout").setValue("5");
    await waitFor(() => fragmentParams().get("i") === "vin=12 vout=5 r1=1k", "the fragment");
  });

  it("keeps the two views in sync when the raw box is opened and typed in", async () => {
    const wrapper = await mountReady(dividerMeta, DIVIDER_READY);
    const toggle = wrapper.findAll("button").find((b) => b.text().includes("Type it instead"));
    if (!toggle) throw new Error("no Type it instead button");
    await toggle.trigger("click");
    expect(rawHidden(wrapper)).toBe(false);
    expect(toggle.attributes("aria-pressed")).toBe("true");

    await raw(wrapper).setValue("vs=9 target=3 r2=1k");
    await nextTick();
    expect(fieldValue(wrapper, "vin")).toBe("9");
    expect(fieldValue(wrapper, "vout")).toBe("3");
    expect(fieldValue(wrapper, "r2")).toBe("1k");
    expect(fieldValue(wrapper, "r1")).toBe("");
  });

  it("forces the raw box open when a shared link holds text no field can show", async () => {
    const link = new URLSearchParams({ i: "vin=12 r1=1k r2=2k mystery=7" });
    setFragment(`#${link.toString()}`);
    const wrapper = await mountReady(dividerMeta, "Unrecognized key");
    expect(rawHidden(wrapper)).toBe(false);
    expect(wrapper.text()).toContain("Part of this text has no box above");
    expect(fieldValue(wrapper, "vin")).toBe("12");

    // Editing a field keeps the stray token rather than eating it.
    await field(wrapper, "vin").setValue("5");
    await nextTick();
    expect((raw(wrapper).element as HTMLTextAreaElement).value).toBe("vin=5 r1=1k r2=2k mystery=7");
  });
});

describe("ToolShell examples follow the options", () => {
  function fieldOf(wrapper: VueWrapper, slug: string, key: string) {
    return wrapper.find(`#${slug}-field-${key}`);
  }
  function valueOf(wrapper: VueWrapper, slug: string, key: string): string | null {
    const box = fieldOf(wrapper, slug, key);
    return box.exists() ? (box.element as HTMLInputElement).value : null;
  }
  async function mountWith(meta: typeof wasmMeta, slug: string, key: string, value: string) {
    const wrapper = mount(ToolShell, { props: { meta }, attachTo: document.body });
    mountedShells.push(wrapper);
    await waitFor(() => valueOf(wrapper, slug, key) === value, `${key}=${value}`);
    return wrapper;
  }
  async function pick(wrapper: VueWrapper, label: string): Promise<void> {
    const button = wrapper.findAll("button").find((b) => b.text() === label);
    if (!button) throw new Error(`no "${label}" segment`);
    await button.trigger("click");
    await nextTick();
  }

  it("opens a link with options but no input on the example for those options", async () => {
    setFragment("#mode=serial");
    const wrapper = await mountWith(dilutionMeta, "dilution-calculator", "factor", "1:10");
    expect(valueOf(wrapper, "dilution-calculator", "C2")).toBeNull();
    expect(fragmentParams().get("mode")).toBe("serial");
  });

  it("opens empty rather than override the link's options when no example fits", async () => {
    setFragment("#mode=solve");
    const meta = { ...dilutionMeta, examples: dilutionMeta.examples?.filter((e) => e.opts) };
    const wrapper = mount(ToolShell, { props: { meta }, attachTo: document.body });
    mountedShells.push(wrapper);
    await waitFor(() => fieldOf(wrapper, "dilution-calculator", "C2").exists(), "solve boxes");
    await waitFor(() => wrapper.find('[role="alert"], [role="status"]').exists(), "a run");
    expect(valueOf(wrapper, "dilution-calculator", "C1")).toBe("");
    expect(valueOf(wrapper, "dilution-calculator", "factor")).toBeNull();
    expect(wrapper.find('[aria-label="Clear example"]').exists()).toBe(false);
  });

  it("follows back to the default mode's example, which leaves the mode out", async () => {
    const wrapper = await mountWith(dilutionMeta, "dilution-calculator", "C2", "0.1 M");
    await pick(wrapper, "Serial dilution series");
    await waitFor(() => valueOf(wrapper, "dilution-calculator", "factor") === "1:10", "serial");
    await pick(wrapper, "Single dilution (C1V1 = C2V2)");
    await waitFor(() => valueOf(wrapper, "dilution-calculator", "C2") === "0.1 M", "solve again");
    expect(fieldOf(wrapper, "dilution-calculator", "factor").exists()).toBe(false);
  });

  it("follows to an example that pins another option, and hides the other mode's boxes", async () => {
    const wrapper = await mountWith(halfLifeMeta, "half-life-decay", "remaining", "25%");
    expect(fieldOf(wrapper, "half-life-decay", "t").exists()).toBe(false);
    await pick(wrapper, "What is left after a time");
    await waitFor(() => valueOf(wrapper, "half-life-decay", "t") === "7 d", "the iodine example");
    expect(fieldOf(wrapper, "half-life-decay", "remaining").exists()).toBe(false);
    expect((wrapper.get("#isotope").element as HTMLElement).textContent).toContain("Iodine 131");
  });

  it("follows buffer-calculator to its ratio recipe, and a step edit does not swap it", async () => {
    const wrapper = await mountWith(bufferMeta, "buffer-calculator", "pKa", "4.76");
    await pick(wrapper, "Amounts from a target pH");
    await waitFor(() => valueOf(wrapper, "buffer-calculator", "pH") === "7.4", "the recipe");
    expect(fieldOf(wrapper, "buffer-calculator", "HA").exists()).toBe(false);

    await wrapper.get("#step").setValue("1");
    await new Promise((resolve) => setTimeout(resolve, 50));
    await nextTick();
    expect(valueOf(wrapper, "buffer-calculator", "pH")).toBe("7.4");
    expect(fieldOf(wrapper, "buffer-calculator", "HA").exists()).toBe(false);
  });

  it("keeps following after a change that had no example of its own", async () => {
    const meta = {
      ...dilutionMeta,
      options: (dilutionMeta.options ?? []).map((spec) =>
        spec.id === "mode" && spec.kind === "select"
          ? {
              ...spec,
              options: [
                ...(spec.options ?? []),
                { value: "check", label: "Check only", synonyms: [] },
              ],
            }
          : spec,
      ),
    };
    const wrapper = await mountWith(meta, "dilution-calculator", "C2", "0.1 M");
    await pick(wrapper, "Check only");
    await waitFor(() => !wrapper.find('[aria-label="Clear example"]').exists(), "the chip gone");
    await pick(wrapper, "Serial dilution series");
    await waitFor(() => valueOf(wrapper, "dilution-calculator", "factor") === "1:10", "serial");
    expect(wrapper.find('[aria-label="Clear example"]').exists()).toBe(true);
  });
});

/* ------------------------------------------------------------------ *
 * Fixes from the live audit: conditional options, placeholders, the one
 * line input, Esc and Clear with Undo, the stale output under an error,
 * the Regenerate button, and the quick-entry example.
 * ------------------------------------------------------------------ */

describe("ToolShell audit fixes", () => {
  const HASH = "5f4dcc3b5aa765d61d8327deb882cf99";
  const OTHER = "d41d8cd98f00b204e9800998ecf8427e";

  function input(wrapper: VueWrapper) {
    return wrapper.get("#tool-input-raw");
  }
  function inputValue(wrapper: VueWrapper): string {
    return (input(wrapper).element as HTMLTextAreaElement).value;
  }
  function pressEscape(target: Element): void {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  }
  function optionLabels(wrapper: VueWrapper): string[] {
    return wrapper
      .get('[data-testid="options"]')
      .findAll("label")
      .map((label) => label.text());
  }

  it("hides an option whose visibleWhen condition is false", async () => {
    const meta = {
      ...hmacMeta,
      options: (hmacMeta.options ?? []).map((spec) =>
        spec.id === "key" ? { ...spec, visibleWhen: { option: "mode", equals: "verify" } } : spec,
      ),
    };
    const wrapper = await mountReady(meta, HMAC_EMPTY);
    expect(optionLabels(wrapper)).not.toContain("Key");

    const verify = wrapper.findAll("button").find((b) => b.text() === "Verify a MAC");
    if (!verify) throw new Error("no Verify segment");
    await verify.trigger("click");
    await nextTick();
    expect(optionLabels(wrapper)).toContain("Key");
  });

  it("never shows a MIME type as the placeholder", async () => {
    const wrapper = await mountReady(
      { ...hashIdMeta, input: "application/json", inputPlaceholder: undefined },
      "MD5",
    );
    const placeholder = input(wrapper).attributes("placeholder") ?? "";
    expect(placeholder).toContain("JSON");
    expect(placeholder).not.toContain("application/");
    wrapper.unmount();

    const own = await mountReady({ ...hashIdMeta, inputPlaceholder: "A hash, any kind" }, "MD5");
    expect(input(own).attributes("placeholder")).toBe("A hash, any kind");
  });

  it("renders a one line input with no file button, and grows back for several lines", async () => {
    const wrapper = await mountReady({ ...hashIdMeta, inputStyle: "line" }, "MD5");
    expect(input(wrapper).attributes("rows")).toBe("1");
    expect(input(wrapper).attributes("data-line")).toBe("");
    expect(wrapper.findAll("button").some((b) => b.text().includes("Open file"))).toBe(false);

    await input(wrapper).setValue([HASH, OTHER].join(String.fromCharCode(10)));
    await nextTick();
    expect(input(wrapper).attributes("data-line")).toBeUndefined();
    expect(wrapper.findAll("button").some((b) => b.text().includes("Open file"))).toBe(true);
  });

  it("keeps typed text on Esc inside the box, and offers Undo once it does clear", async () => {
    const wrapper = await mountReady(hashIdMeta, "MD5");
    await input(wrapper).setValue(OTHER);
    await nextTick();

    // First press, from inside the text box: focus steps out, the text stays.
    (input(wrapper).element as HTMLElement).focus();
    pressEscape(input(wrapper).element);
    await nextTick();
    expect(inputValue(wrapper)).toBe(OTHER);
    const shell = wrapper.get('[data-testid="tool-shell"]').element;
    expect(document.activeElement).toBe(shell);

    // Second press, focus now on the panel: cleared, with the way back shown.
    pressEscape(shell);
    await nextTick();
    expect(inputValue(wrapper)).toBe("");
    const note = wrapper.get('[data-testid="cleared-note"]');
    expect(note.text()).toContain("Input cleared.");

    await note.get("button").trigger("click");
    await nextTick();
    await nextTick();
    expect(inputValue(wrapper)).toBe(OTHER);
    expect(wrapper.find('[data-testid="cleared-note"]').exists()).toBe(false);
  });

  it("clears with the visible Clear button and drops the Undo offer on the next edit", async () => {
    const wrapper = await mountReady(hashIdMeta, "MD5");
    // An untouched example has its own chip, not a Clear button.
    expect(wrapper.find('[data-testid="clear-input"]').exists()).toBe(false);

    await input(wrapper).setValue("abc");
    await nextTick();
    await wrapper.get('[data-testid="clear-input"]').trigger("click");
    await nextTick();
    expect(inputValue(wrapper)).toBe("");
    expect(wrapper.find('[data-testid="cleared-note"]').exists()).toBe(true);

    await input(wrapper).setValue("something new");
    await nextTick();
    expect(wrapper.find('[data-testid="cleared-note"]').exists()).toBe(false);
  });

  it("dismisses an untouched example on Esc even from inside the box", async () => {
    const wrapper = await mountReady(hashIdMeta, "MD5");
    expect(inputValue(wrapper)).toBe(HASH);
    pressEscape(input(wrapper).element);
    await nextTick();
    expect(inputValue(wrapper)).toBe("");
    // Nothing the visitor typed was lost, so there is nothing to undo.
    expect(wrapper.find('[data-testid="cleared-note"]').exists()).toBe(false);
  });

  it("keeps the last good output, dimmed, under an error", async () => {
    const wrapper = await mountReady(
      {
        ...hmacMeta,
        sensitiveInput: false,
        examples: [{ label: "Sample", input: "hello", opts: { key: "secret" } }],
      },
      "Example input",
    );
    await waitFor(() => wrapper.find("pre, dl, table").exists(), "a first result");
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find("[data-stale]").exists()).toBe(false);

    // An empty key is rejected; the digest that was on screen stays.
    await wrapper.get("#key").setValue("");
    await waitFor(() => wrapper.find('[role="alert"]').exists(), "the error");
    expect(wrapper.find("[data-stale]").exists()).toBe(true);
    expect(wrapper.text()).toContain("Showing the last result that worked.");

    // Fixing the option recovers at once.
    await wrapper.get("#key").setValue("secret");
    await waitFor(() => !wrapper.find('[role="alert"]').exists(), "the recovery");
    expect(wrapper.find("[data-stale]").exists()).toBe(false);
  });

  it("labels the no-input button Regenerate and hides it for a deterministic tool", async () => {
    const random = mount(ToolShell, { props: { meta: loremMeta }, attachTo: document.body });
    mountedShells.push(random);
    await waitFor(() => random.find("pre").exists(), "the generated text");
    expect(random.get('[data-testid="regenerate"]').text()).toContain("Regenerate");
    expect(random.findAll("button").some((b) => b.text().trim() === "Generate")).toBe(false);

    const fixed = mount(ToolShell, {
      props: { meta: { ...loremMeta, regenerate: false } },
      attachTo: document.body,
    });
    mountedShells.push(fixed);
    await waitFor(() => fixed.find("pre").exists(), "the generated text");
    expect(fixed.find('[data-testid="regenerate"]').exists()).toBe(false);
  }, 20_000);

  it("does not replace a manual tool's output when an option changes", async () => {
    const wrapper = mount(ToolShell, {
      props: { meta: { ...loremMeta, regenerate: "manual" as const } },
      attachTo: document.body,
    });
    mountedShells.push(wrapper);
    await waitFor(() => wrapper.find("pre").exists(), "the generated text");
    const first = wrapper.get("pre").text();

    await wrapper.get("#count").setValue("2");
    await new Promise((resolve) => setTimeout(resolve, 400));
    await nextTick();
    expect(wrapper.get("pre").text()).toBe(first);
    expect(wrapper.text()).toContain("Options changed. Regenerate to apply them.");

    await wrapper.get('[data-testid="regenerate"]').trigger("click");
    await waitFor(() => wrapper.get("pre").text() !== first, "the new text");
    expect(wrapper.text()).not.toContain("Options changed.");
  }, 20_000);

  it("leaves a quick-entry box empty on first load so the options are live", async () => {
    const wrapper = await mountReady(printCostMeta, "Total per gram");
    expect(inputValue(wrapper)).toBe("");
    expect(wrapper.text()).not.toContain("Example input");
    expect(wrapper.find('[data-testid="quick-override"]').exists()).toBe(false);

    // The example is still one click away. Before its run the shell says what
    // the box does to the form; once the tool's own note on the quick-entry
    // text arrives, that note speaks for it and the shell's stands down.
    await wrapper.get('[data-testid="quick-example"]').trigger("click");
    await nextTick();
    expect(inputValue(wrapper)).toContain("Filament used: 23.4g");
    expect(wrapper.get('[data-testid="quick-override"]').text()).toContain(
      "takes the place of the options above",
    );
    await waitFor(() => wrapper.text().includes("from the Quick entry text"), "the tool's note");
    expect(wrapper.find('[data-testid="quick-override"]').exists()).toBe(false);
  });

  it("shows only the tool's own note when quick-entry text is junk", async () => {
    const wrapper = await mountReady(printCostMeta, "Total per gram");
    await wrapper.get('[data-testid="quick-example"]').trigger("click");
    await nextTick();
    await input(wrapper).setValue("just some random notes");
    await waitFor(() => wrapper.text().includes("fields above were used"), "the tool's note");
    expect(wrapper.find('[data-testid="quick-override"]').exists()).toBe(false);
  });

  it("uses one option column on a phone", async () => {
    const wrapper = await mountReady(hmacMeta, HMAC_EMPTY);
    const grid = wrapper.get('[data-testid="options"]');
    expect(grid.classes()).toContain("grid-cols-1");
    expect(grid.classes()).not.toContain("grid-cols-2");
  });
});

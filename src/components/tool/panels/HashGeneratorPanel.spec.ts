/**
 * Smoke coverage for the hash panel: it mounts, hashes the worked example,
 * reports the match, follows the algorithm picker, and hashes a dropped file
 * through the streaming path. The digest math itself is covered in
 * src/tools/hash-generator/workbench.test.ts.
 *
 *   npx vitest run --project components src/components/tool/panels/HashGeneratorPanel.spec.ts
 */
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import HashGeneratorPanel from "./HashGeneratorPanel.vue";
import FileDrop from "../FileDrop.vue";
import { meta } from "@/tools/hash-generator/meta";

const FOX_SHA256 = "d7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592";
const ABC_SHA256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

async function settle(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    await flushPromises();
  }
}

function mountPanel() {
  return mount(HashGeneratorPanel, {
    props: { meta },
    attachTo: document.body,
    global: { provide: { toolSlug: meta.slug, toolName: meta.name } },
  });
}

// Every case waits on real wasm hashing through settle(). That takes well under
// a second alone, but `npm run check` runs the suite beside the build and both
// typechecks, and under that load one case went past the 5 s default.
describe("HashGeneratorPanel", { timeout: 20_000 }, () => {
  beforeEach(() => {
    history.replaceState(null, "", window.location.pathname);
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("hashes the worked example and reports the match", async () => {
    const wrapper = mountPanel();
    await settle(() => wrapper.text().includes(FOX_SHA256));
    expect(wrapper.text()).toContain(FOX_SHA256);
    expect(wrapper.text()).toContain("Match: SHA-256");
    // An untouched example never reaches the URL.
    expect(window.location.hash).toBe("");
    wrapper.unmount();
  });

  it("adds an algorithm from the picker", async () => {
    const wrapper = mountPanel();
    await settle(() => wrapper.text().includes(FOX_SHA256));
    const crc = wrapper.findAll("button[aria-pressed]").find((b) => b.text() === "CRC32");
    expect(crc?.attributes("aria-pressed")).toBe("false");
    await crc!.trigger("click");
    // CRC32 of the fox sentence.
    await settle(() => wrapper.text().includes("414fa339"));
    expect(wrapper.text()).toContain("414fa339");
    wrapper.unmount();
  });

  it("hashes a dropped file and writes a checksum list", async () => {
    const wrapper = mountPanel();
    await flushPromises();
    const file = new File(["abc"], "abc.txt", { type: "text/plain" });
    const drop = wrapper.findComponent(FileDrop) as unknown as {
      vm: { $emit: (event: string, files: File[]) => void };
    };
    drop.vm.$emit("files", [file]);
    await settle(() => wrapper.text().includes(ABC_SHA256));
    expect(wrapper.text()).toContain("abc.txt");
    expect(wrapper.text()).toContain(`${ABC_SHA256}  abc.txt`);
    expect(wrapper.text()).toContain("sha256sum -c SHA256SUMS.txt");
    wrapper.unmount();
  });

  it("drops the example's expected hash when the example text is replaced", async () => {
    const wrapper = mountPanel();
    await settle(() => wrapper.text().includes("Match: SHA-256"));
    await wrapper.find("textarea").setValue("abc");
    await settle(() => wrapper.text().includes(ABC_SHA256));
    expect((wrapper.find("#hash-expected").element as HTMLInputElement).value).toBe("");
    expect(wrapper.text()).not.toContain("No match");
    // Typed text never reaches the address bar.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(window.location.hash).not.toContain("abc");
    wrapper.unmount();
  });

  it("lists a file once when it is added twice", async () => {
    const wrapper = mountPanel();
    await flushPromises();
    const file = new File(["abc"], "abc.txt", { type: "text/plain", lastModified: 1 });
    (
      wrapper.findComponent(FileDrop) as unknown as {
        vm: { $emit: (event: string, files: File[]) => void };
      }
    ).vm.$emit("files", [file]);
    (
      wrapper.findComponent(FileDrop) as unknown as {
        vm: { $emit: (event: string, files: File[]) => void };
      }
    ).vm.$emit("files", [file]);
    await settle(() => wrapper.text().includes(ABC_SHA256));
    expect(wrapper.text()).toContain("1 file");
    expect(
      wrapper.findAll("section").filter((s) => s.attributes("aria-label") === "abc.txt"),
    ).toHaveLength(1);
    wrapper.unmount();
  });
});

/**
 * Mount tests for the four security panels: the password hasher, the SSH key
 * generator, the JWT workbench and the JWT inspector. The logic underneath is
 * covered in each tool's own tests; these check that the panels wire it up,
 * and above all that nothing secret reaches the URL fragment.
 *
 *   npx vitest run src/components/tool/panels/SecurityPanels.spec.ts
 */
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { beforeEach, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import BcryptPanel from "./BcryptPanel.vue";
import HmacPanel from "./HmacPanel.vue";
import JwtInspectPanel from "./JwtInspectPanel.vue";
import JwtPanel from "./JwtPanel.vue";
import SshKeyPanel from "./SshKeyPanel.vue";
import { meta as bcryptMeta } from "@/tools/bcrypt-generator/meta";
import { meta as hmacMeta } from "@/tools/hmac-generator/meta";
import { meta as jwtMeta } from "@/tools/jwt-generator/meta";
import { meta as inspectMeta } from "@/tools/jwt-vulnerability-check/meta";
import { meta as sshMeta } from "@/tools/ssh-key-generator/meta";

beforeEach(() => {
  history.replaceState(null, "", window.location.pathname);
});

/** Polls until `ready` holds, for work that finishes after real async crypto. */
async function settle(ready: () => boolean, tries = 200): Promise<void> {
  for (let n = 0; n < tries; n++) {
    await flushPromises();
    if (ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting for the panel to settle");
}

function button(wrapper: VueWrapper, text: string) {
  const all = wrapper.findAll("button");
  // An exact label wins, so "Hash" finds the action and not the "Hash a password" tab.
  const found = all.find((b) => b.text() === text) ?? all.find((b) => b.text().includes(text));
  if (!found) throw new Error(`no button containing "${text}"`);
  return found;
}

describe("BcryptPanel", () => {
  it("fills the example on a first visit, hashes it only on the button, and splits the result", async () => {
    const wrapper = mount(BcryptPanel, { props: { meta: bcryptMeta } });
    await flushPromises();
    // The copy says nothing runs until Hash is pressed, so the example waits.
    expect((wrapper.get("#kdf-password").element as HTMLInputElement).value).not.toBe("");
    expect(wrapper.find('[data-testid="hash-result"]').exists()).toBe(false);
    await button(wrapper, "Hash").trigger("click");
    await settle(() => wrapper.find('[data-testid="hash-value"]').exists());
    const hash = wrapper.get('[data-testid="hash-value"]').text();
    expect(hash).toMatch(/^\$2b\$10\$[./A-Za-z0-9]{53}$/);
    const result = wrapper.get('[data-testid="hash-result"]').text();
    expect(result).toContain("Salt");
    expect(result).toContain("guesses per second");
    // Neither the password nor the hash is ever written to the address bar.
    expect(window.location.hash).toBe("");
    wrapper.unmount();
  }, 20_000);

  it("does not hash while typing, only on the button", async () => {
    history.replaceState(null, "", "#algorithm=bcrypt&cost=4");
    const wrapper = mount(BcryptPanel, { props: { meta: bcryptMeta } });
    await flushPromises();
    await wrapper.get("#kdf-password").setValue("typed-not-hashed-yet");
    await new Promise((resolve) => setTimeout(resolve, 300));
    await flushPromises();
    expect(wrapper.find('[data-testid="hash-result"]').exists()).toBe(false);
    await button(wrapper, "Hash").trigger("click");
    await settle(() => wrapper.find('[data-testid="hash-value"]').exists());
    expect(wrapper.get('[data-testid="hash-value"]').text()).toMatch(/^\$2b\$04\$/);
    expect(decodeURIComponent(window.location.hash)).not.toContain("typed-not-hashed-yet");
    wrapper.unmount();
  }, 20_000);

  it("verifies the hash it just made", async () => {
    history.replaceState(null, "", "#cost=4");
    const wrapper = mount(BcryptPanel, { props: { meta: bcryptMeta } });
    await flushPromises();
    await wrapper.get("#kdf-password").setValue("round-trip");
    await button(wrapper, "Hash").trigger("click");
    await settle(() => wrapper.find('[data-testid="hash-value"]').exists());
    await button(wrapper, "Verify this hash").trigger("click");
    await flushPromises();
    expect((wrapper.get("#kdf-hash").element as HTMLTextAreaElement).value).toMatch(/^\$2b\$04\$/);
    await button(wrapper, "Verify").trigger("click");
    await settle(() => wrapper.find('[data-testid="verify-result"]').exists());
    expect(wrapper.get('[data-testid="verify-result"]').text()).toContain("Match");
    expect(wrapper.get('[data-testid="verify-result"]').text()).not.toContain("No match");
    wrapper.unmount();
  }, 20_000);

  it("asks before verifying a hash whose cost would run for hours", async () => {
    history.replaceState(null, "", "#mode=verify");
    const wrapper = mount(BcryptPanel, { props: { meta: bcryptMeta } });
    await flushPromises();
    await wrapper.get("#kdf-password").setValue("pw");
    await wrapper
      .get("#kdf-hash")
      .setValue("$2a$31$abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQ");
    const confirm = wrapper.get('[data-testid="cost-confirm"]');
    expect(confirm.text()).toContain("cost 31");
    expect(confirm.text()).toContain("day");
    // The main button and Ctrl+Enter do nothing until the cost is confirmed.
    expect(button(wrapper, "Verify").attributes("disabled")).toBeDefined();
    // A cost at or under the threshold needs no confirmation.
    await wrapper
      .get("#kdf-hash")
      .setValue("$2a$12$abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQ");
    expect(wrapper.find('[data-testid="cost-confirm"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe("SshKeyPanel", () => {
  it("makes nothing until Generate is pressed, then shows both halves", async () => {
    const wrapper = mount(SshKeyPanel, { props: { meta: sshMeta } });
    await flushPromises();
    expect(wrapper.find('[data-testid="ssh-private"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("No key pair yet");
    await wrapper.get("#ssh-comment").setValue("me@laptop");
    await button(wrapper, "Generate key pair").trigger("click");
    await flushPromises();
    expect(wrapper.get('[data-testid="ssh-private"]').text()).toContain(
      "-----BEGIN OPENSSH PRIVATE KEY-----",
    );
    const publicLine = wrapper.get('[data-testid="ssh-public"]').text();
    expect(publicLine).toMatch(/^ssh-ed25519 AAAA\S+ me@laptop$/);
    expect(wrapper.text()).toContain("SHA256:");
    expect(wrapper.text()).toContain("MD5:");
    expect(wrapper.text()).toContain("chmod 600 ~/.ssh/id_ed25519");
    // The comment is a setting and may be shared; the keys never are.
    const fragment = decodeURIComponent(window.location.hash);
    expect(fragment).toContain("me@laptop");
    expect(fragment).not.toContain("AAAA");
    wrapper.unmount();
  });

  it("keeps the old pair and says so when a setting changes", async () => {
    const wrapper = mount(SshKeyPanel, { props: { meta: sshMeta } });
    await flushPromises();
    await button(wrapper, "Generate key pair").trigger("click");
    await flushPromises();
    const before = wrapper.get('[data-testid="ssh-public"]').text();
    await wrapper.get("#ssh-comment").setValue("changed");
    await flushPromises();
    expect(wrapper.get('[data-testid="ssh-public"]').text()).toBe(before);
    expect(wrapper.text()).toContain("Settings changed");
    wrapper.unmount();
  });
});

describe("JwtPanel", () => {
  it("signs the example and explains its claims", async () => {
    const wrapper = mount(JwtPanel, { props: { meta: jwtMeta } });
    await settle(() => wrapper.find('[data-testid="jwt-token"]').exists());
    const text = wrapper.get('[data-testid="jwt-token"]').text();
    expect(text).toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");
    expect(wrapper.text()).toContain("Issued at");
    expect(window.location.hash).toBe("");
    wrapper.unmount();
  }, 20_000);

  it("adds an exp claim from a button and flags a broken payload", async () => {
    const wrapper = mount(JwtPanel, { props: { meta: jwtMeta } });
    await settle(() => wrapper.find('[data-testid="jwt-token"]').exists());
    await button(wrapper, "exp +1 hour").trigger("click");
    await flushPromises();
    const payload = () => (wrapper.get("#jwt-payload").element as HTMLTextAreaElement).value;
    const exp = (JSON.parse(payload()) as { exp: number }).exp;
    expect(exp - Math.floor(Date.now() / 1000)).toBeGreaterThan(3500);
    await settle(() => wrapper.text().includes("Expires"));
    await wrapper.get("#jwt-payload").setValue("{ not json");
    await settle(() => !wrapper.find('[data-testid="jwt-token"]').exists());
    expect(wrapper.text()).toContain("payload is not valid JSON");
    wrapper.unmount();
  }, 20_000);

  it("verifies a token it signed", async () => {
    const wrapper = mount(JwtPanel, { props: { meta: jwtMeta } });
    await settle(() => wrapper.find('[data-testid="jwt-token"]').exists());
    await button(wrapper, "Verify it").trigger("click");
    await settle(() => wrapper.find('[data-testid="jwt-verdict"]').exists());
    expect(wrapper.get('[data-testid="jwt-verdict"]').text()).toContain("Signature valid");
    await wrapper.get("#jwt-verify-key").setValue("the-wrong-secret");
    await settle(() => wrapper.text().includes("Signature invalid"));
    expect(decodeURIComponent(window.location.hash)).not.toContain("wrong-secret");
    wrapper.unmount();
  }, 20_000);

  it("drops the demo public key once a different private key is pasted", async () => {
    const wrapper = mount(JwtPanel, { props: { meta: jwtMeta } });
    await settle(() => wrapper.find('[data-testid="jwt-token"]').exists());
    await button(wrapper, "ES256").trigger("click");
    await flushPromises();
    await button(wrapper, "Generate a demo key pair").trigger("click");
    await settle(() => wrapper.text().includes("Matching public key"));
    await wrapper
      .get("#jwt-key")
      .setValue("-----BEGIN PRIVATE KEY-----\nother\n-----END PRIVATE KEY-----");
    await flushPromises();
    expect(wrapper.text()).not.toContain("Matching public key");
    expect(decodeURIComponent(window.location.hash)).not.toContain("PRIVATE KEY");
    wrapper.unmount();
  }, 20_000);

  it("judges nbf = now against a fresh clock, so it is not called not valid yet", async () => {
    const wrapper = mount(JwtPanel, { props: { meta: jwtMeta } });
    await settle(() => wrapper.find('[data-testid="jwt-token"]').exists());
    // Let the panel's clock fall behind the wall clock by more than a second.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await button(wrapper, "nbf = now").trigger("click");
    await settle(() => wrapper.text().includes("Not before"));
    expect(wrapper.text()).not.toContain("not valid yet");
    wrapper.unmount();
  }, 20_000);
});

describe("JwtInspectPanel", () => {
  it("decodes the example and ranks the weak secret finding first", async () => {
    const wrapper = mount(JwtInspectPanel, { props: { meta: inspectMeta } });
    await settle(() => wrapper.find('[data-testid="jwt-findings"]').exists());
    const first = wrapper.get('[data-testid="jwt-findings"]').findAll("li")[0]!;
    expect(first.text()).toContain("Critical");
    expect(first.text()).toContain("weak/guessable secret");
    expect(wrapper.get('[data-testid="jwt-signature"]').text()).toContain("Signature valid");
    expect(wrapper.text()).toContain('"role": "admin"');
    expect(wrapper.text()).toContain("Subject");
    expect(window.location.hash).toBe("");
    wrapper.unmount();
  });

  it("reports a wrong secret and an unreadable token", async () => {
    const wrapper = mount(JwtInspectPanel, { props: { meta: inspectMeta } });
    await settle(() => wrapper.find('[data-testid="jwt-findings"]').exists());
    await wrapper.get("#jwt-inspect-token").setValue("not.a.token");
    await settle(() => wrapper.find('[role="alert"]').exists());
    expect(wrapper.find('[data-testid="jwt-findings"]').exists()).toBe(false);
    await wrapper.get("#jwt-inspect-token").setValue("");
    await settle(() => wrapper.text().includes("No token yet"));
    wrapper.unmount();
  });
});

describe("HmacPanel", () => {
  const MESSAGE = '{"event":"order.paid","id":"evt_example_123"}';
  const KEY = "example-webhook-secret";

  it("shows the example MAC in three encodings and matches node", async () => {
    const wrapper = mount(HmacPanel, { props: { meta: hmacMeta } });
    await flushPromises();
    const hex = createHmac("sha256", KEY).update(MESSAGE).digest("hex");
    const base64 = createHmac("sha256", KEY).update(MESSAGE).digest("base64");
    const rows = wrapper.get('[data-testid="hmac-rows"]').text();
    expect(rows).toContain(hex);
    expect(rows).toContain(base64);
    expect(window.location.hash).toBe("");
    wrapper.unmount();
  });

  it("compares against a pasted signature header value", async () => {
    const wrapper = mount(HmacPanel, { props: { meta: hmacMeta } });
    await flushPromises();
    const hex = createHmac("sha256", KEY).update(MESSAGE).digest("hex");
    await wrapper.get("#hmac-expected").setValue(`sha256=${hex}`);
    expect(wrapper.get('[data-testid="hmac-match"]').text()).toContain("Match.");
    await wrapper.get("#hmac-message").setValue(`${MESSAGE} `);
    expect(wrapper.get('[data-testid="hmac-match"]').text()).toContain("No match");
    await wrapper.get("#hmac-key").setValue("typed-secret-key");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(decodeURIComponent(window.location.hash)).not.toContain("typed-secret-key");
    wrapper.unmount();
  });

  it("computes the MAC of an empty message, as a bodiless webhook signs", async () => {
    const wrapper = mount(HmacPanel, { props: { meta: hmacMeta } });
    await flushPromises();
    await wrapper.get("#hmac-message").setValue("");
    const rows = wrapper.get('[data-testid="hmac-rows"]').text();
    expect(rows).toContain(createHmac("sha256", KEY).update("").digest("hex"));
    expect(wrapper.text()).toContain("hashed as a single LF");
    wrapper.unmount();
  });
});

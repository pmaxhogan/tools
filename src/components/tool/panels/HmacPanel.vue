<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { Check, Eye, EyeOff, Sparkles, X } from "@lucide/vue";
import { ToolError, type ToolMeta } from "@/tools/types";
import { run as runHmac, type HmacResult } from "@/tools/hmac-generator/index";
import { readFragment, writeFragment } from "@/lib/fragment";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";

/**
 * Bespoke panel for the HMAC generator: message, key, and the MAC in every
 * encoding at once, with a compare box for checking a webhook signature.
 *
 * All of the math is run() from src/tools/hmac-generator, called once per
 * output encoding. The message and the key never reach the URL fragment or
 * storage; only the algorithm and the key encoding round trip through a link.
 */
defineProps<{ meta: ToolMeta }>();

const ALGORITHMS = [
  { value: "sha256", label: "SHA-256" },
  { value: "sha1", label: "SHA-1" },
  { value: "sha384", label: "SHA-384" },
  { value: "sha512", label: "SHA-512" },
];

const KEY_ENCODINGS = [
  { value: "utf8", label: "Text" },
  { value: "hex", label: "Hex" },
  { value: "base64", label: "Base64" },
];

const OUTPUTS = [
  { value: "hex", label: "Hex" },
  { value: "base64", label: "Base64" },
  { value: "base64url", label: "Base64url" },
];

const EXAMPLE_MESSAGE = '{"event":"order.paid","id":"evt_example_123"}';
const EXAMPLE_KEY = "example-webhook-secret";

const algorithm = ref("sha256");
const keyEncoding = ref("utf8");
const message = ref("");
const key = ref("");
const expected = ref("");
const showKey = ref(false);
const ready = ref(false);
const exampleActive = ref(false);

interface Computed {
  rows: { label: string; value: string }[];
  facts: HmacResult;
  /** null when no expected value was given; otherwise whether it matched. */
  match: boolean | null;
  compareError: string | null;
}

const result = computed<{ ok: Computed } | { error: { message: string; fix?: string } } | null>(
  () => {
    // An empty message is valid (a bodiless webhook signs zero bytes), so only
    // a missing key holds the MAC back.
    if (key.value === "") return null;
    try {
      const base = { key: key.value, algorithm: algorithm.value, keyEncoding: keyEncoding.value };
      const rows = OUTPUTS.map((out) => ({
        label: out.label,
        value: runHmac(message.value, { ...base, mode: "compute", encoding: out.value }).MAC ?? "",
      }));
      const facts = runHmac(message.value, { ...base, mode: "compute", encoding: "hex" });
      let match: boolean | null = null;
      let compareError: string | null = null;
      // Signature headers often look like "sha256=abc..." or "v1=abc...": take
      // what follows the last equals sign that is not base64 padding.
      const pasted = expected.value.trim().replace(/^[A-Za-z0-9_-]{1,12}=(?=[^=])/, "");
      if (pasted !== "") {
        try {
          const verified = runHmac(message.value, {
            ...base,
            mode: "verify",
            encoding: "hex",
            expected: pasted,
          });
          match = verified.Match === "yes";
        } catch (e) {
          compareError = e instanceof Error ? e.message : "The expected MAC could not be read.";
        }
      }
      return { ok: { rows, facts, match, compareError } };
    } catch (e) {
      return {
        error:
          e instanceof ToolError
            ? { message: e.message, fix: e.fix }
            : { message: e instanceof Error ? e.message : "The MAC could not be computed." },
      };
    }
  },
);

const ok = computed(() => (result.value && "ok" in result.value ? result.value.ok : null));
const error = computed(() => (result.value && "error" in result.value ? result.value.error : null));
/** An empty key on a half filled form is a prompt, not a failure. */
const waiting = computed(() => key.value === "");

function clearExample(): void {
  exampleActive.value = false;
  message.value = "";
  key.value = "";
  expected.value = "";
}

function syncFragment(): void {
  const opts: Record<string, string> = {};
  if (algorithm.value !== "sha256") opts.algorithm = algorithm.value;
  if (keyEncoding.value !== "utf8") opts.keyEncoding = keyEncoding.value;
  // Settings only: the message and the key stay in this tab.
  writeFragment({ opts });
}

onMounted(() => {
  const raw = readFragment().opts;
  const shared = raw.algorithm !== undefined || raw.keyEncoding !== undefined;
  if (ALGORITHMS.some((a) => a.value === raw.algorithm)) algorithm.value = raw.algorithm!;
  if (KEY_ENCODINGS.some((k) => k.value === raw.keyEncoding)) keyEncoding.value = raw.keyEncoding!;
  ready.value = true;
  if (!shared) {
    message.value = EXAMPLE_MESSAGE;
    key.value = EXAMPLE_KEY;
    showKey.value = true;
    exampleActive.value = true;
  }
});

watch([message, key], () => {
  if (exampleActive.value && (message.value !== EXAMPLE_MESSAGE || key.value !== EXAMPLE_KEY)) {
    exampleActive.value = false;
  }
});
watch([algorithm, keyEncoding], () => {
  if (ready.value) syncFragment();
});
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <div class="flex flex-col gap-4 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]">
      <div class="flex flex-col gap-1.5">
        <!-- min-h holds the row at the chip's height, so the chip appearing after hydration moves nothing -->
        <div class="flex min-h-7 flex-wrap items-center gap-2">
          <Label for="hmac-message" class="text-xs text-muted-foreground">Message</Label>
          <span
            v-if="exampleActive"
            class="inline-flex items-center gap-1.5 rounded-[8px] border bg-card py-0.5 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
          >
            <Sparkles class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="font-medium">Example input</span>
            <button
              type="button"
              aria-label="Clear example"
              class="relative grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none after:absolute after:-inset-2 hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              @click="clearExample"
            >
              <X class="size-3.5" aria-hidden="true" />
            </button>
          </span>
        </div>
        <Textarea
          id="hmac-message"
          v-model="message"
          rows="4"
          class="min-h-24 bg-card font-mono text-sm"
          spellcheck="false"
          autocapitalize="off"
          placeholder="The exact bytes that were signed, for example a webhook request body"
        />
        <p class="text-xs text-muted-foreground">
          Every character counts, including a trailing line break. Paste the body exactly as it was
          sent. An empty message is valid and has its own MAC.
        </p>
        <p class="text-xs text-muted-foreground">
          Line breaks are hashed as a single LF character, because browsers turn a pasted CRLF into
          LF. A body sent with CRLF line endings has a different MAC than the one shown here.
        </p>
      </div>

      <div class="flex flex-col gap-1.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <Label for="hmac-key" class="text-xs text-muted-foreground">Secret key</Label>
          <Segmented
            v-model="keyEncoding"
            :options="KEY_ENCODINGS"
            label="How the key is written"
            size="sm"
          />
        </div>
        <div class="flex items-center gap-2">
          <Input
            id="hmac-key"
            v-model="key"
            :type="showKey ? 'text' : 'password'"
            class="min-w-0 flex-1 bg-card font-mono"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder="The shared secret"
          />
          <Button
            variant="outline"
            size="icon"
            :aria-pressed="showKey"
            :aria-label="showKey ? 'Hide key' : 'Show key'"
            @click="showKey = !showKey"
          >
            <EyeOff v-if="showKey" class="size-4" aria-hidden="true" />
            <Eye v-else class="size-4" aria-hidden="true" />
          </Button>
        </div>
        <p class="text-xs text-muted-foreground">
          The key and the message stay in this tab and are never put in the page address.
        </p>
      </div>
    </div>

    <div class="flex flex-col gap-1.5">
      <span id="hmac-alg-label" class="text-xs text-muted-foreground">Hash</span>
      <Segmented
        v-model="algorithm"
        :options="ALGORITHMS"
        aria-labelledby="hmac-alg-label"
        wrap
        class="self-start"
      />
    </div>

    <p v-if="!ok && waiting" class="text-sm text-muted-foreground" role="status">
      Enter a key to see the MAC.
    </p>
    <ErrorBanner v-else-if="error" :message="error.message" :hint="error.fix" />

    <template v-if="ok">
      <div class="flex flex-col gap-2" data-testid="hmac-rows">
        <div
          v-for="row in ok.rows"
          :key="row.label"
          class="flex items-center gap-2 rounded-[10px] bg-secondary px-3 py-2 shadow-[var(--sh-inset)]"
        >
          <span class="w-20 shrink-0 text-xs text-muted-foreground">{{ row.label }}</span>
          <span class="min-w-0 flex-1 font-mono text-sm break-all select-all">{{ row.value }}</span>
          <CopyButton :text="row.value" :aria-label="`Copy ${row.label} MAC`" />
        </div>
        <p class="text-xs text-muted-foreground">
          {{ ok.facts.Algorithm }}, {{ ok.facts["Digest size"] }}, key {{ ok.facts["Key size"] }}.
          <span v-if="ok.facts.Note" class="text-foreground">{{ ok.facts.Note }}</span>
        </p>
      </div>

      <div class="flex flex-col gap-1.5">
        <Label for="hmac-expected" class="text-xs text-muted-foreground"
          >Compare with a MAC you received (optional)</Label
        >
        <Input
          id="hmac-expected"
          v-model="expected"
          class="font-mono"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="Hex or base64, with or without a sha256= prefix"
        />
        <p
          v-if="ok.match !== null"
          class="flex items-center gap-2 text-sm font-medium"
          :class="ok.match ? 'text-[color:var(--positive)]' : 'text-destructive'"
          role="status"
          data-testid="hmac-match"
        >
          <Check v-if="ok.match" class="size-4" aria-hidden="true" />
          <X v-else class="size-4" aria-hidden="true" />
          {{
            ok.match
              ? "Match. This message and key produce that MAC."
              : "No match. The message changed, the key is wrong, or a different hash was used."
          }}
        </p>
        <p v-else-if="ok.compareError" class="text-sm text-muted-foreground" role="status">
          {{ ok.compareError }}
        </p>
      </div>
    </template>
  </div>
</template>

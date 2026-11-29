<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Download, RefreshCw } from "lucide-vue-next";
import { ToolError, type ToolMeta } from "@/tools/types";
import { countText, run } from "@/tools/lorem-ipsum-generator/index";
import { readFragment, writeFragment } from "@/lib/fragment";
import { downloadText } from "@/lib/download";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";

/**
 * Bespoke panel for the lorem ipsum generator: the controls on top, the text
 * underneath, live. All generation and counting is run() and countText() in
 * src/tools/lorem-ipsum-generator/index.ts.
 *
 * With a blank seed the tool is random on every run, which would reshuffle
 * the text on each keystroke in an unrelated box. The panel therefore keeps a
 * private seed for the visit and only changes it on Regenerate; a typed seed
 * replaces it and is the only one written to the link.
 */
defineProps<{ meta: ToolMeta }>();

const UNITS = [
  { value: "paragraphs", label: "Paragraphs" },
  { value: "sentences", label: "Sentences" },
  { value: "words", label: "Words" },
  { value: "characters", label: "Characters" },
];

const VARIANTS = [
  { value: "classic", label: "Classic Latin" },
  { value: "english", label: "Plain English" },
];

const FORMATS = [
  { value: "plain", label: "Plain text" },
  { value: "markdown", label: "Markdown" },
  { value: "html", label: "HTML paragraphs" },
  { value: "html-list", label: "HTML list" },
  { value: "html-headings", label: "HTML with headings" },
];

/** A sensible count to land on when the unit changes. */
const UNIT_DEFAULTS: Record<string, number> = {
  paragraphs: 5,
  sentences: 8,
  words: 50,
  characters: 160,
};

const UNIT_MAX: Record<string, number> = {
  paragraphs: 2000,
  sentences: 2000,
  words: 2000,
  characters: 100_000,
};

const units = ref("paragraphs");
const count = ref(5);
const variant = ref("classic");
const startWithLorem = ref(true);
const format = ref("plain");
const seed = ref("");
const autoSeed = ref("");
const ready = ref(false);

function rollAutoSeed(): void {
  const a = new Uint32Array(2);
  crypto.getRandomValues(a);
  autoSeed.value = `${a[0]!.toString(36)}${a[1]!.toString(36)}`;
}

const result = computed(() => {
  if (!ready.value) return { text: "", error: null };
  try {
    const text = run(seed.value.trim() || autoSeed.value, {
      units: units.value,
      count: count.value,
      variant: variant.value,
      startWithLorem: startWithLorem.value,
      format: format.value,
    });
    return { text, error: null };
  } catch (e) {
    return {
      text: "",
      error:
        e instanceof ToolError
          ? { message: e.message, fix: e.fix }
          : { message: e instanceof Error ? e.message : "Could not generate text." },
    };
  }
});

const counts = computed(() => countText(result.value.text));
const isHtml = computed(() => format.value.startsWith("html"));
const openerLabel = computed(() =>
  variant.value === "english"
    ? 'Start with "This is placeholder text"'
    : 'Start with "Lorem ipsum dolor sit amet"',
);

function setUnits(value: string): void {
  if (value === units.value) return;
  units.value = value;
  count.value = UNIT_DEFAULTS[value] ?? 5;
}

function commitCount(event: Event): void {
  const el = event.target as HTMLInputElement;
  const n = Math.floor(Number(el.value));
  const max = UNIT_MAX[units.value] ?? 2000;
  count.value = Number.isFinite(n) && n >= 1 ? Math.min(max, n) : count.value;
  el.value = String(count.value);
}

/** Follows typing while the box holds a usable count; blur or Enter tidies the box. */
function liveCount(event: Event): void {
  const n = Number((event.target as HTMLInputElement).value);
  if (Number.isInteger(n) && n >= 1 && n <= (UNIT_MAX[units.value] ?? 2000)) count.value = n;
}

function download(): void {
  const ext = isHtml.value ? "html" : format.value === "markdown" ? "md" : "txt";
  downloadText(result.value.text, `lorem-ipsum.${ext}`, isHtml.value ? "text/html" : "text/plain");
}

function syncFragment(): void {
  const opts: Record<string, string> = {};
  if (units.value !== "paragraphs") opts.units = units.value;
  if (count.value !== 5) opts.count = String(count.value);
  if (variant.value !== "classic") opts.variant = variant.value;
  if (!startWithLorem.value) opts.startWithLorem = "false";
  if (format.value !== "plain") opts.format = format.value;
  // The seed keeps the key the generic shell used, so old links still load.
  writeFragment({ input: seed.value.trim() || undefined, opts });
}

function loadFragment(): void {
  const frag = readFragment();
  const raw = frag.opts;
  if (raw.units && UNITS.some((u) => u.value === raw.units)) units.value = raw.units;
  const n = Math.floor(Number(raw.count));
  if (Number.isFinite(n) && n >= 1) count.value = Math.min(UNIT_MAX[units.value] ?? 2000, n);
  else if (raw.units) count.value = UNIT_DEFAULTS[units.value] ?? 5;
  if (raw.variant && VARIANTS.some((v) => v.value === raw.variant)) variant.value = raw.variant;
  if (raw.startWithLorem !== undefined) startWithLorem.value = raw.startWithLorem === "true";
  if (raw.format && FORMATS.some((f) => f.value === raw.format)) format.value = raw.format;
  if (frag.input) seed.value = frag.input;
}

let debounce: ReturnType<typeof setTimeout> | undefined;

/** Set a tick after `ready`, so restoring a link never rewrites the address bar. */
let syncReady = false;

onMounted(() => {
  rollAutoSeed();
  loadFragment();
  ready.value = true;
  void nextTick(() => {
    syncReady = true;
  });
});

watch([units, count, variant, startWithLorem, format, seed], () => {
  if (!syncReady) return;
  clearTimeout(debounce);
  debounce = setTimeout(syncFragment, 200);
});

onBeforeUnmount(() => clearTimeout(debounce));
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <div class="flex flex-wrap items-end gap-x-4 gap-y-3">
      <div class="flex flex-col gap-1.5">
        <Label for="lorem-count" class="text-xs text-muted-foreground">How much</Label>
        <Input
          id="lorem-count"
          type="number"
          inputmode="numeric"
          min="1"
          :max="UNIT_MAX[units]"
          :value="count"
          class="w-28 font-mono tabular-nums"
          @input="liveCount"
          @change="commitCount"
        />
      </div>
      <div class="flex flex-col gap-1.5">
        <span id="lorem-units-label" class="text-xs text-muted-foreground">Unit</span>
        <Segmented
          :model-value="units"
          :options="UNITS"
          aria-labelledby="lorem-units-label"
          wrap
          @update:model-value="setUnits"
        />
      </div>
    </div>

    <div class="flex flex-wrap items-end gap-x-4 gap-y-3">
      <div class="flex flex-col gap-1.5">
        <span id="lorem-variant-label" class="text-xs text-muted-foreground">Vocabulary</span>
        <Segmented
          v-model="variant"
          :options="VARIANTS"
          aria-labelledby="lorem-variant-label"
          wrap
        />
      </div>
      <div class="flex flex-col gap-1.5">
        <span id="lorem-format-label" class="text-xs text-muted-foreground">Format</span>
        <Segmented v-model="format" :options="FORMATS" aria-labelledby="lorem-format-label" wrap />
      </div>
    </div>

    <div class="flex flex-wrap items-end gap-x-6 gap-y-3">
      <div class="flex items-center gap-2 pb-1.5">
        <Switch id="lorem-opener" v-model="startWithLorem" />
        <Label for="lorem-opener" class="cursor-pointer text-sm">{{ openerLabel }}</Label>
      </div>
      <div class="flex min-w-0 flex-col gap-1.5">
        <Label for="lorem-seed" class="text-xs text-muted-foreground"
          >Seed, for text a link can reproduce</Label
        >
        <Input
          id="lorem-seed"
          v-model="seed"
          class="w-64 max-w-full font-mono"
          spellcheck="false"
          autocomplete="off"
          placeholder="Blank for a random draw"
        />
      </div>
    </div>

    <ErrorBanner v-if="result.error" :message="result.error.message" :hint="result.error.fix" />

    <div v-else class="rounded-[10px] bg-secondary shadow-[var(--sh-inset)]">
      <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
        <span class="text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {{ counts.paragraphs.toLocaleString("en-US") }}
          {{ counts.paragraphs === 1 ? "paragraph" : "paragraphs" }},
          {{ counts.words.toLocaleString("en-US") }} {{ counts.words === 1 ? "word" : "words" }},
          {{ counts.characters.toLocaleString("en-US") }}
          {{ counts.characters === 1 ? "character" : "characters" }}
        </span>
        <div class="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="sm" :disabled="seed.trim() !== ''" @click="rollAutoSeed">
            <RefreshCw class="size-4" aria-hidden="true" />
            Regenerate
          </Button>
          <CopyButton :text="result.text" label="Copy" toast-title="Text copied" />
          <Button variant="ghost" size="sm" @click="download">
            <Download class="size-4" aria-hidden="true" />
            Download
          </Button>
        </div>
      </div>
      <pre
        class="max-h-[32rem] overflow-auto px-3 py-3 text-sm leading-relaxed break-words whitespace-pre-wrap"
        :class="[isHtml ? 'font-mono' : 'font-sans', ready ? '' : 'min-h-[30rem]']"
        tabindex="0"
        role="region"
        aria-label="Generated text, scrollable"
        data-testid="lorem-output"
        >{{ result.text }}</pre>
    </div>
  </div>
</template>

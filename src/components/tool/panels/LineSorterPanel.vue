<script lang="ts">
/**
 * Set once the visitor clears the worked example. Module scope on purpose: the
 * island remounts on every view transition, and refilling a box someone just
 * emptied is the most annoying thing an example could do. Nothing is stored.
 */
let exampleDismissed = false;
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { ArrowLeftToLine, Download, Shuffle, Sparkles, X } from "lucide-vue-next";
import { ToolError, type ToolMeta } from "@/tools/types";
import {
  DEFAULT_PIPELINE,
  fromLegacyOperation,
  processLines,
  type DedupeMode,
  type FilterMode,
  type PipelineOpts,
  type PipelineResult,
  type SortMode,
} from "@/tools/line-sorter/pipeline";
import { readFragment, writeFragment } from "@/lib/fragment";
import { readText } from "@/lib/clipboard";
import { downloadText } from "@/lib/download";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";
import FileDrop from "../FileDrop.vue";

/**
 * Bespoke panel for Line Tools: text in on the left, result on the right, and
 * the operations laid out as numbered steps in the order they are applied, so
 * combining "trim, dedupe, sort, number" is one screen instead of four trips
 * through a single-operation dropdown. Every step is the pure processLines()
 * in src/tools/line-sorter/pipeline.ts; this file only renders and wires it.
 */
defineProps<{ meta: ToolMeta }>();

const EXAMPLE = [
  "banana",
  "apple",
  "",
  "Cherry",
  "  apple",
  "item10",
  "item2",
  "banana  ",
  "date",
].join("\n");
const EXAMPLE_OPTS: Partial<PipelineOpts> = {
  trim: true,
  removeEmpty: true,
  dedupe: "first",
  sort: "natural",
};

/** The panel opens ready to sort, which is the job most visitors arrive for. */
const BASE: PipelineOpts = { ...DEFAULT_PIPELINE, sort: "az" };

const SORT_OPTIONS = [
  { value: "none", label: "Keep order" },
  { value: "az", label: "A to Z" },
  { value: "natural", label: "Natural" },
  { value: "length", label: "Length" },
  { value: "shuffle", label: "Shuffle" },
];
const DEDUPE_OPTIONS = [
  { value: "off", label: "Keep all" },
  { value: "first", label: "Keep first" },
  { value: "last", label: "Keep last" },
  { value: "duplicates", label: "Only duplicated" },
  { value: "unique", label: "Only unique" },
];
const FILTER_OPTIONS = [
  { value: "keep", label: "Keep matches" },
  { value: "drop", label: "Drop matches" },
];
const SORT_VALUES = new Set(SORT_OPTIONS.map((o) => o.value));
const DEDUPE_VALUES = new Set(DEDUPE_OPTIONS.map((o) => o.value));

const input = ref("");
/** Trails `input` by a short debounce so a 100k line paste is not re-sorted per keystroke. */
const settledInput = ref("");
const opts = reactive<PipelineOpts>({ ...BASE });
const exampleActive = ref(false);
const mounted = ref(false);
/** Bumped by "Shuffle again" so an unseeded shuffle can be re-rolled on demand. */
const shuffleNonce = ref(0);
const inputEl = ref<HTMLTextAreaElement | null>(null);
let debounce: ReturnType<typeof setTimeout> | undefined;
let applyingExample = false;

const outcome = computed<{ result: PipelineResult | null; error: ToolError | null }>(() => {
  // Read so the computed re-runs when the visitor asks for another shuffle.
  void shuffleNonce.value;
  try {
    return { result: processLines(settledInput.value, { ...opts }), error: null };
  } catch (e) {
    if (e instanceof ToolError) return { result: null, error: e };
    throw e;
  }
});
const result = computed(() => outcome.value.result);
const resultText = computed(() => result.value?.text ?? "");

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

const summary = computed(() => {
  const stats = result.value?.stats;
  if (!stats || stats.input === 0) return "";
  const parts = [
    `${plural(stats.input, "line", "lines")} in, ${stats.output.toLocaleString("en-US")} out`,
  ];
  if (stats.emptyRemoved)
    parts.push(`${plural(stats.emptyRemoved, "empty line", "empty lines")} removed`);
  if (stats.filteredOut) parts.push(`${stats.filteredOut.toLocaleString("en-US")} filtered out`);
  if (stats.duplicatesRemoved) {
    parts.push(
      opts.dedupe === "duplicates" || opts.dedupe === "unique"
        ? `${stats.duplicatesRemoved.toLocaleString("en-US")} dropped by the duplicates step`
        : `${plural(stats.duplicatesRemoved, "duplicate", "duplicates")} removed`,
    );
  }
  return parts.join(", ");
});

const inputLineCount = computed(() => (input.value === "" ? 0 : input.value.split(/\r?\n/).length));

/** Which numbered steps are doing something, for the highlighted step badges. */
const active = computed(() => ({
  split: opts.split !== "",
  trim: opts.trim,
  empty: opts.removeEmpty,
  filter: opts.filter !== "",
  dedupe: opts.dedupe !== "off",
  sort: opts.sort !== "none" || opts.reverse,
  affix: opts.prefix !== "" || opts.suffix !== "",
  number: opts.number,
  join: opts.join !== "",
}));

function badgeClass(on: boolean): string {
  return on
    ? "bg-primary text-primary-foreground"
    : "bg-secondary text-muted-foreground shadow-[var(--sh-inset)]";
}

/* ------------------------------------------------------------------ */
/* fragment                                                            */
/* ------------------------------------------------------------------ */

const BOOLEAN_KEYS = {
  trim: "trim",
  removeEmpty: "empty",
  filterRegex: "fr",
  reverse: "rev",
  caseInsensitive: "ci",
  number: "num",
} as const;
const STRING_KEYS = {
  split: "split",
  filter: "f",
  filterMode: "fm",
  dedupe: "dd",
  sort: "sort",
  seed: "seed",
  prefix: "pre",
  suffix: "suf",
  join: "join",
} as const;

function syncFragment(): void {
  if (!mounted.value || exampleActive.value) return;
  const out: Record<string, string> = {};
  for (const [key, short] of Object.entries(BOOLEAN_KEYS) as [
    keyof typeof BOOLEAN_KEYS,
    string,
  ][]) {
    if (opts[key] !== BASE[key]) out[short] = String(opts[key]);
  }
  for (const [key, short] of Object.entries(STRING_KEYS) as [keyof typeof STRING_KEYS, string][]) {
    if (opts[key] !== BASE[key]) out[short] = opts[key];
  }
  writeFragment({ input: input.value || undefined, opts: out });
}

function readOpts(raw: Record<string, string>): void {
  // A link from before the panel existed carries one `operation` plus the
  // long flag names; map it so the link opens to the same result it always did.
  if (raw.operation !== undefined) {
    Object.assign(opts, { sort: "none" }, fromLegacyOperation(raw.operation));
    if (raw.caseInsensitive === "true") opts.caseInsensitive = true;
    if (raw.removeEmpty === "true") opts.removeEmpty = true;
    if (raw.trim === "true") opts.trim = true;
    if (raw.seed !== undefined) opts.seed = raw.seed;
    return;
  }
  for (const [key, short] of Object.entries(BOOLEAN_KEYS) as [
    keyof typeof BOOLEAN_KEYS,
    string,
  ][]) {
    if (raw[short] !== undefined) opts[key] = raw[short] === "true";
  }
  if (raw.split !== undefined) opts.split = raw.split;
  if (raw.f !== undefined) opts.filter = raw.f;
  if (raw.fm === "keep" || raw.fm === "drop") opts.filterMode = raw.fm;
  if (raw.dd !== undefined && DEDUPE_VALUES.has(raw.dd)) opts.dedupe = raw.dd as DedupeMode;
  if (raw.sort !== undefined && SORT_VALUES.has(raw.sort)) opts.sort = raw.sort as SortMode;
  if (raw.seed !== undefined) opts.seed = raw.seed;
  if (raw.pre !== undefined) opts.prefix = raw.pre;
  if (raw.suf !== undefined) opts.suffix = raw.suf;
  if (raw.join !== undefined) opts.join = raw.join;
}

/* ------------------------------------------------------------------ */
/* input handling                                                      */
/* ------------------------------------------------------------------ */

watch(input, (value) => {
  if (exampleActive.value && value !== EXAMPLE) exampleActive.value = false;
  clearTimeout(debounce);
  debounce = setTimeout(
    () => {
      settledInput.value = value;
      syncFragment();
    },
    value.length > 200_000 ? 300 : 120,
  );
});
watch(
  opts,
  () => {
    // Changing a step makes the state the visitor's own, the same rule the
    // generic shell applies to an example.
    if (exampleActive.value && !applyingExample) exampleActive.value = false;
    syncFragment();
  },
  { deep: true },
);

function setInputNow(value: string): void {
  input.value = value;
  clearTimeout(debounce);
  settledInput.value = value;
}

function clearExample(): void {
  exampleDismissed = true;
  exampleActive.value = false;
  Object.assign(opts, BASE);
  setInputNow("");
  inputEl.value?.focus();
}

function clearInput(): void {
  if (exampleActive.value) {
    clearExample();
    return;
  }
  setInputNow("");
  syncFragment();
  inputEl.value?.focus();
}

function resetSteps(): void {
  Object.assign(opts, DEFAULT_PIPELINE);
}

async function paste(): Promise<void> {
  const pasted = await readText();
  if (pasted !== null) setInputNow(pasted);
}

async function onFiles(files: File[]): Promise<void> {
  const file = files[0];
  if (file) setInputNow(await file.text());
}

function useResult(): void {
  setInputNow(resultText.value);
  syncFragment();
}

function download(): void {
  downloadText(resultText.value, "lines.txt");
}

onMounted(() => {
  const frag = readFragment();
  const shared = frag.input !== undefined || Object.keys(frag.opts).length > 0;
  if (shared) {
    readOpts(frag.opts);
    setInputNow(frag.input ?? "");
  } else if (!exampleDismissed) {
    applyingExample = true;
    exampleActive.value = true;
    Object.assign(opts, BASE, EXAMPLE_OPTS);
    setInputNow(EXAMPLE);
    // The deep watcher on opts runs after this tick; release the guard then.
    queueMicrotask(() => {
      applyingExample = false;
    });
  }
  mounted.value = true;
});

onBeforeUnmount(() => clearTimeout(debounce));
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <div class="grid gap-4 lg:grid-cols-2">
      <!-- Input -->
      <FileDrop
        bare
        :interactive="false"
        accept="text/*,.txt,.csv,.log,.md,.json"
        class="rounded-[10px] focus-within:ring-3 focus-within:ring-ring/50"
        @files="onFiles"
      >
        <template #default="{ open }">
          <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2" @click.stop>
            <div class="flex min-w-0 flex-wrap items-center gap-2">
              <label
                for="lines-input"
                class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
                >Input</label
              >
              <span
                v-if="exampleActive"
                class="inline-flex max-w-full items-center gap-1.5 rounded-[8px] border bg-card py-1 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
              >
                <Sparkles class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span class="truncate font-medium">Example input</span>
                <button
                  type="button"
                  aria-label="Clear example"
                  class="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                  @click="clearExample"
                >
                  <X class="size-3.5" aria-hidden="true" />
                </button>
              </span>
            </div>
            <div class="flex items-center gap-1">
              <Button variant="ghost" size="sm" @click="paste">Paste</Button>
              <Button variant="ghost" size="sm" @click="open">Open file</Button>
              <Button variant="ghost" size="sm" :disabled="input === ''" @click="clearInput">
                Clear
              </Button>
            </div>
          </div>
          <textarea
            id="lines-input"
            ref="inputEl"
            v-model="input"
            spellcheck="false"
            autocapitalize="off"
            autocomplete="off"
            placeholder="Paste a list, one item per line, or drop a text file"
            class="block h-64 w-full resize-y bg-transparent px-3 py-2 font-mono text-sm outline-none placeholder:text-muted-foreground"
          />
          <p class="px-3 pb-2 text-xs text-muted-foreground tabular-nums">
            {{ inputLineCount.toLocaleString("en-US") }}
            {{ inputLineCount === 1 ? "line" : "lines" }}
          </p>
        </template>
      </FileDrop>

      <!-- Result -->
      <div class="flex flex-col rounded-[10px] bg-secondary shadow-[var(--sh-inset)]">
        <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
          <span
            id="lines-result-label"
            class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
            >Result</span
          >
          <div class="flex items-center gap-1">
            <Button
              v-if="opts.sort === 'shuffle' && opts.seed === ''"
              variant="ghost"
              size="sm"
              :disabled="resultText === ''"
              @click="shuffleNonce++"
            >
              <Shuffle class="size-4" aria-hidden="true" />
              Again
            </Button>
            <Button
              variant="ghost"
              size="sm"
              :disabled="resultText === '' || resultText === input"
              title="Use the result as the new input"
              @click="useResult"
            >
              <ArrowLeftToLine class="size-4" aria-hidden="true" />
              Use as input
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Download the result as a text file"
              :disabled="resultText === ''"
              @click="download"
            >
              <Download class="size-4" aria-hidden="true" />
            </Button>
            <CopyButton :text="resultText" label="Copy" :disabled="resultText === ''" />
          </div>
        </div>
        <textarea
          readonly
          :value="resultText"
          aria-labelledby="lines-result-label"
          spellcheck="false"
          placeholder="The processed lines appear here"
          class="block h-64 w-full flex-1 resize-y bg-transparent px-3 py-2 font-mono text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <p class="px-3 pb-2 text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {{ summary || "Nothing to process yet" }}
        </p>
      </div>
    </div>

    <ErrorBanner v-if="outcome.error" :message="outcome.error.message" :hint="outcome.error.fix" />

    <!-- Steps, in the order the pipeline applies them. -->
    <div class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
          Steps, applied top to bottom
        </h3>
        <div class="flex flex-wrap items-center gap-3">
          <div class="flex items-center gap-2.5">
            <Switch
              id="lines-ci"
              :model-value="opts.caseInsensitive"
              @update:model-value="(v) => (opts.caseInsensitive = Boolean(v))"
            />
            <Label for="lines-ci" class="cursor-pointer py-1.5 text-sm font-normal"
              >Ignore case</Label
            >
          </div>
          <Button variant="outline" size="sm" @click="resetSteps">Reset steps</Button>
        </div>
      </div>

      <ol class="flex flex-col gap-2">
        <li class="step">
          <span class="badge" :class="badgeClass(active.split)" aria-hidden="true">1</span>
          <Label for="lines-split" class="step-name">Split on</Label>
          <div class="step-body">
            <Input
              id="lines-split"
              :model-value="opts.split"
              class="h-8 w-40 font-mono"
              placeholder="line breaks"
              autocomplete="off"
              spellcheck="false"
              @update:model-value="(v) => (opts.split = String(v))"
            />
            <span class="text-xs text-muted-foreground"
              >Leave empty for line breaks. Try a comma, or \t for a tab.</span
            >
          </div>
        </li>

        <li class="step">
          <span class="badge" :class="badgeClass(active.trim || active.empty)" aria-hidden="true"
            >2</span
          >
          <span class="step-name">Clean up</span>
          <div class="step-body">
            <div class="flex items-center gap-2.5">
              <Switch
                id="lines-trim"
                :model-value="opts.trim"
                @update:model-value="(v) => (opts.trim = Boolean(v))"
              />
              <Label for="lines-trim" class="cursor-pointer py-1.5 text-sm font-normal"
                >Trim spaces</Label
              >
            </div>
            <div class="flex items-center gap-2.5">
              <Switch
                id="lines-empty"
                :model-value="opts.removeEmpty"
                @update:model-value="(v) => (opts.removeEmpty = Boolean(v))"
              />
              <Label for="lines-empty" class="cursor-pointer py-1.5 text-sm font-normal"
                >Remove empty lines</Label
              >
            </div>
          </div>
        </li>

        <li class="step">
          <span class="badge" :class="badgeClass(active.filter)" aria-hidden="true">3</span>
          <Label for="lines-filter" class="step-name">Filter</Label>
          <div class="step-body">
            <Input
              id="lines-filter"
              :model-value="opts.filter"
              class="h-8 w-48 font-mono"
              :placeholder="opts.filterRegex ? 'regular expression' : 'text to match'"
              autocomplete="off"
              spellcheck="false"
              @update:model-value="(v) => (opts.filter = String(v))"
            />
            <Segmented
              :model-value="opts.filterMode"
              :options="FILTER_OPTIONS"
              label="Filter mode"
              @update:model-value="(v) => (opts.filterMode = v as FilterMode)"
            />
            <div class="flex items-center gap-2.5">
              <Switch
                id="lines-regex"
                :model-value="opts.filterRegex"
                @update:model-value="(v) => (opts.filterRegex = Boolean(v))"
              />
              <Label for="lines-regex" class="cursor-pointer py-1.5 text-sm font-normal"
                >Regex</Label
              >
            </div>
          </div>
        </li>

        <li class="step">
          <span class="badge" :class="badgeClass(active.dedupe)" aria-hidden="true">4</span>
          <span id="lines-dedupe-label" class="step-name">Duplicates</span>
          <div class="step-body">
            <Segmented
              :model-value="opts.dedupe"
              :options="DEDUPE_OPTIONS"
              aria-labelledby="lines-dedupe-label"
              @update:model-value="(v) => (opts.dedupe = v as DedupeMode)"
            />
          </div>
        </li>

        <li class="step">
          <span class="badge" :class="badgeClass(active.sort)" aria-hidden="true">5</span>
          <span id="lines-sort-label" class="step-name">Sort</span>
          <div class="step-body">
            <Segmented
              :model-value="opts.sort"
              :options="SORT_OPTIONS"
              aria-labelledby="lines-sort-label"
              @update:model-value="(v) => (opts.sort = v as SortMode)"
            />
            <div class="flex items-center gap-2.5">
              <Switch
                id="lines-reverse"
                :model-value="opts.reverse"
                @update:model-value="(v) => (opts.reverse = Boolean(v))"
              />
              <Label for="lines-reverse" class="cursor-pointer py-1.5 text-sm font-normal"
                >Reverse</Label
              >
            </div>
            <div v-if="opts.sort === 'shuffle'" class="flex items-center gap-2">
              <Label for="lines-seed" class="text-sm font-normal text-muted-foreground">Seed</Label>
              <Input
                id="lines-seed"
                :model-value="opts.seed"
                class="h-8 w-32 font-mono"
                placeholder="random"
                autocomplete="off"
                spellcheck="false"
                @update:model-value="(v) => (opts.seed = String(v))"
              />
            </div>
          </div>
        </li>

        <li class="step">
          <span class="badge" :class="badgeClass(active.affix)" aria-hidden="true">6</span>
          <span class="step-name">Wrap each line</span>
          <div class="step-body">
            <Input
              :model-value="opts.prefix"
              aria-label="Prefix added before each line"
              class="h-8 w-32 font-mono"
              placeholder="prefix"
              autocomplete="off"
              spellcheck="false"
              @update:model-value="(v) => (opts.prefix = String(v))"
            />
            <span class="text-xs text-muted-foreground" aria-hidden="true">line</span>
            <Input
              :model-value="opts.suffix"
              aria-label="Suffix added after each line"
              class="h-8 w-32 font-mono"
              placeholder="suffix"
              autocomplete="off"
              spellcheck="false"
              @update:model-value="(v) => (opts.suffix = String(v))"
            />
          </div>
        </li>

        <li class="step">
          <span class="badge" :class="badgeClass(active.number)" aria-hidden="true">7</span>
          <span class="step-name">Number</span>
          <div class="step-body">
            <div class="flex items-center gap-2.5">
              <Switch
                id="lines-number"
                :model-value="opts.number"
                @update:model-value="(v) => (opts.number = Boolean(v))"
              />
              <Label for="lines-number" class="cursor-pointer py-1.5 text-sm font-normal"
                >Number the lines</Label
              >
            </div>
          </div>
        </li>

        <li class="step">
          <span class="badge" :class="badgeClass(active.join)" aria-hidden="true">8</span>
          <Label for="lines-join" class="step-name">Join with</Label>
          <div class="step-body">
            <Input
              id="lines-join"
              :model-value="opts.join"
              class="h-8 w-40 font-mono"
              placeholder="line breaks"
              autocomplete="off"
              spellcheck="false"
              @update:model-value="(v) => (opts.join = String(v))"
            />
            <span class="text-xs text-muted-foreground"
              >Leave empty for line breaks. A comma and a space makes one line.</span
            >
          </div>
        </li>
      </ol>
    </div>
  </div>
</template>

<style scoped>
.step {
  display: grid;
  grid-template-columns: 1.5rem minmax(0, 1fr);
  column-gap: 0.75rem;
  row-gap: 0.25rem;
  align-items: center;
}
.badge {
  display: grid;
  place-items: center;
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 9999px;
  font-size: 0.75rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  transition:
    background-color 120ms ease-out,
    color 120ms ease-out;
}
.step-name {
  font-size: 0.875rem;
  font-weight: 500;
}
.step-body {
  grid-column: 2;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1rem;
  min-width: 0;
}
@media (min-width: 640px) {
  .step {
    grid-template-columns: 1.5rem 8.5rem minmax(0, 1fr);
  }
  .step-body {
    grid-column: 3;
  }
}
@media (prefers-reduced-motion: reduce) {
  .badge {
    transition: none;
  }
}
</style>

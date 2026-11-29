<script lang="ts">
/**
 * Set once the visitor clears the worked example. Module scope on purpose: the
 * island remounts on every view transition, and refilling a box someone just
 * emptied is the most annoying thing an example could do. Nothing is stored.
 */
let exampleDismissed = false;
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from "vue";
import { ArrowLeftToLine, Download, Shuffle, Sparkles, X } from "@lucide/vue";
import type { ToolMeta } from "@/tools/types";
import {
  DEFAULT_PIPELINE,
  checkFilterRegex,
  fromLegacyOperation,
  processLines,
  usesRegexFilter,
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

/*
 * The refs start out holding the worked example rather than empty, so the
 * server rendered HTML already has the example chip and a full result. An
 * empty first render made the header row grow and the page jump once the
 * example landed in onMounted. onMounted then swaps in a shared link's state,
 * or empties the box if the example was dismissed earlier in this session.
 */
const input = ref(EXAMPLE);
/** Trails `input` by a short debounce so a 100k line paste is not re-sorted per keystroke. */
const settledInput = ref(EXAMPLE);
const opts = reactive<PipelineOpts>({ ...BASE, ...EXAMPLE_OPTS });
const exampleActive = ref(true);
const mounted = ref(false);
/** Bumped by "Shuffle again" so an unseeded shuffle can be re-rolled on demand. */
const shuffleNonce = ref(0);
const inputEl = ref<HTMLTextAreaElement | null>(null);
let debounce: ReturnType<typeof setTimeout> | undefined;
let applyingExample = false;

/* ------------------------------------------------------------------ */
/* running the pipeline                                                */
/* ------------------------------------------------------------------ */

/**
 * How long a regex filter may run before its worker is stopped. Two seconds
 * is plenty for an ordinary list, and it ends a runaway pattern on a two line
 * input quickly. A big input earns more room: a 200,000 line list with dedupe
 * and natural sort honestly needs about three seconds.
 */
const FILTER_BUDGET_BASE_MS = 2000;
const FILTER_BUDGET_MAX_MS = 10000;
function filterBudget(inputLength: number): number {
  return Math.min(FILTER_BUDGET_MAX_MS, FILTER_BUDGET_BASE_MS + Math.floor(inputLength / 500));
}

interface Problem {
  message: string;
  hint?: string;
  variant: "error" | "warning";
}

const result = shallowRef<PipelineResult | null>(null);
/** Why the filter step was skipped: a bad pattern, a runaway one, or no worker. */
const problem = ref<Problem | null>(null);
/** Set by Open file when the file is not text. */
const fileProblem = ref<string | null>(null);
/** True while a regex filter is running in the worker. */
const filtering = ref(false);
const resultText = computed(() => result.value?.text ?? "");
/**
 * The input the result on screen was computed from. While a filter is pending
 * the previous result stays visible only if it came from this same input (the
 * visitor is editing the pattern); a result for different text, such as the
 * server rendered example when a shared link replaces it, is cleared instead
 * of being shown, copied, or downloaded as if it were the answer.
 */
let resultInput: string | null = null;
function setResult(next: PipelineResult | null, from: string | null): void {
  result.value = next;
  resultInput = from;
}

/*
 * A regex the visitor typed (or one restored from a shared link) never runs on
 * this thread. The JavaScript regex engine cannot be interrupted, so a pattern
 * that backtracks catastrophically, `(a+)+$` against a long run of a's, would
 * freeze the tab for minutes, and because the pattern is in the URL a reload
 * would freeze it again. It runs in a worker that is terminated when the
 * budget runs out; the panel then shows the list with the filter step skipped.
 */
let worker: Worker | null = null;
let workerBroken = false;
let pendingId = 0;
let pendingTimer: ReturnType<typeof setTimeout> | undefined;
let busy = false;
/** The input the outstanding worker request was sent with. */
let pendingInput: string | null = null;

function stopWorker(): void {
  clearTimeout(pendingTimer);
  worker?.terminate();
  worker = null;
  busy = false;
}

/** Runs everything except a regex filter, which is safe on this thread. */
function runWithoutFilter(snapshot: PipelineOpts): void {
  setResult(processLines(settledInput.value, { ...snapshot, filter: "" }), settledInput.value);
}

interface WorkerReply {
  id: number;
  result?: PipelineResult;
  error?: { message: string; fix?: string };
}

function ensureWorker(): Worker | null {
  if (workerBroken) return null;
  if (worker) return worker;
  try {
    const created = new Worker(new URL("../../../lib/line-filter-worker.ts", import.meta.url), {
      type: "module",
    });
    created.onmessage = (event: MessageEvent<WorkerReply>) => {
      if (event.data.id !== pendingId) return;
      clearTimeout(pendingTimer);
      busy = false;
      filtering.value = false;
      if (event.data.result) {
        setResult(event.data.result, pendingInput);
        problem.value = null;
      } else {
        runWithoutFilter({ ...opts });
        problem.value = {
          message: event.data.error?.message ?? "The filter could not run.",
          hint: event.data.error?.fix,
          variant: "error",
        };
      }
    };
    created.onerror = () => {
      // The worker script failed to load. The pattern is never run inline as a
      // fallback: skipping the filter is safe, hanging the tab is not.
      workerBroken = true;
      stopWorker();
      filtering.value = false;
      runWithoutFilter({ ...opts });
      problem.value = WORKER_PROBLEM;
    };
    worker = created;
    return created;
  } catch {
    workerBroken = true;
    return null;
  }
}

const WORKER_PROBLEM: Problem = {
  message: "The regex filter could not start in this browser, so the filter step is skipped.",
  hint: "Turn Regex off to filter by plain text instead.",
  variant: "warning",
};

function recompute(): void {
  const snapshot: PipelineOpts = { ...opts };

  if (!usesRegexFilter(snapshot)) {
    stopWorker();
    filtering.value = false;
    problem.value = null;
    setResult(processLines(settledInput.value, snapshot), settledInput.value);
    return;
  }

  // Compiling a pattern cannot hang; only matching can. A half typed pattern
  // keeps the rest of the pipeline's output on screen instead of blanking it.
  const bad = checkFilterRegex(snapshot);
  if (bad) {
    stopWorker();
    filtering.value = false;
    runWithoutFilter(snapshot);
    problem.value = {
      message: `${bad.message} The filter step is skipped until the pattern is fixed.`,
      hint: bad.fix,
      variant: "error",
    };
    return;
  }

  if (typeof Worker === "undefined") {
    // No workers at all means server rendering or a unit test, never a
    // browser. The server only ever renders the built in example, which has
    // no filter, so no visitor supplied pattern reaches this line in a tab.
    problem.value = null;
    setResult(processLines(settledInput.value, snapshot), settledInput.value);
    return;
  }

  // A worker still chewing on the previous request is replaced, not queued.
  if (busy) stopWorker();
  const target = ensureWorker();
  if (!target) {
    filtering.value = false;
    runWithoutFilter(snapshot);
    problem.value = WORKER_PROBLEM;
    return;
  }
  const id = ++pendingId;
  busy = true;
  filtering.value = true;
  pendingInput = settledInput.value;
  if (resultInput !== pendingInput) setResult(null, null);
  pendingTimer = setTimeout(() => {
    if (id !== pendingId) return;
    stopWorker();
    filtering.value = false;
    runWithoutFilter(snapshot);
    problem.value = {
      message:
        "The filter pattern took too long and was stopped, so the filter step is skipped below.",
      hint: "Patterns with nested repeats such as (a+)+ can take almost forever on some lines. Simplify the pattern, or turn Regex off.",
      variant: "warning",
    };
  }, filterBudget(settledInput.value.length));
  target.postMessage({ id, input: settledInput.value, opts: snapshot });
}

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
    recompute();
    syncFragment();
  },
  { deep: true },
);
// `settledInput` trails typing by the debounce; "Again" bumps the nonce to
// re-roll an unseeded shuffle.
watch([settledInput, shuffleNonce], recompute);
// The first run happens during setup so the server HTML carries the result.
recompute();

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

/** Turns every step off, so the result equals the input. */
function clearSteps(): void {
  Object.assign(opts, DEFAULT_PIPELINE);
}

async function paste(): Promise<void> {
  const pasted = await readText();
  if (pasted !== null) setInputNow(pasted);
}

async function onFiles(files: File[]): Promise<void> {
  const file = files[0];
  if (!file) return;
  const text = await file.text();
  // A NUL character means a binary file read as text: mojibake, not a list.
  if (text.includes(String.fromCharCode(0))) {
    fileProblem.value = `${file.name} does not look like a text file, so it was not loaded.`;
    return;
  }
  fileProblem.value = null;
  setInputNow(text);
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
  if (shared || exampleDismissed) {
    // Setup started from the example; replace it with the visitor's own state.
    applyingExample = true;
    exampleActive.value = false;
    Object.assign(opts, BASE);
    if (shared) readOpts(frag.opts);
    setInputNow(shared ? (frag.input ?? "") : "");
    // The deep watcher on opts runs after this tick; release the guard then.
    queueMicrotask(() => {
      applyingExample = false;
    });
  }
  mounted.value = true;
});

onBeforeUnmount(() => {
  clearTimeout(debounce);
  stopWorker();
});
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
              :disabled="resultText === '' || filtering"
              @click="shuffleNonce++"
            >
              <Shuffle class="size-4" aria-hidden="true" />
              Again
            </Button>
            <Button
              variant="ghost"
              size="sm"
              :disabled="resultText === '' || resultText === input || filtering"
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
              :disabled="resultText === '' || filtering"
              @click="download"
            >
              <Download class="size-4" aria-hidden="true" />
            </Button>
            <CopyButton
              :text="resultText"
              label="Copy"
              :disabled="resultText === '' || filtering"
            />
          </div>
        </div>
        <textarea
          readonly
          :value="resultText"
          aria-labelledby="lines-result-label"
          :aria-busy="filtering ? 'true' : undefined"
          spellcheck="false"
          :placeholder="filtering ? 'Filtering' : 'The processed lines appear here'"
          :class="filtering ? 'opacity-60' : undefined"
          class="block min-h-64 w-full grow resize-y bg-transparent px-3 py-2 font-mono text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <p class="px-3 pb-2 text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {{
            filtering
              ? "Filtering. Copy and Download unlock when it finishes."
              : summary || "Nothing to process yet"
          }}
        </p>
      </div>
    </div>

    <ErrorBanner
      v-if="problem"
      id="lines-filter-problem"
      :variant="problem.variant"
      :message="problem.message"
      :hint="problem.hint"
    />
    <ErrorBanner
      v-if="fileProblem"
      variant="warning"
      dismissible
      :message="fileProblem"
      hint="Open a plain text file such as .txt, .csv or .log, or paste the lines in."
      @dismiss="fileProblem = null"
    />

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
          <Button variant="outline" size="sm" @click="clearSteps">Turn all steps off</Button>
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
              :aria-invalid="problem ? 'true' : undefined"
              :aria-describedby="problem ? 'lines-filter-problem' : undefined"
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

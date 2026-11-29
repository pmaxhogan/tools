<script lang="ts">
/**
 * Set once the visitor clears the worked example. Module scope on purpose: the
 * island remounts on every view transition, and refilling a box someone just
 * emptied is the most annoying thing an example could do. Nothing is stored.
 */
let exampleDismissed = false;
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ArrowUpToLine, Sparkles, X } from "lucide-vue-next";
import type { ToolMeta } from "@/tools/types";
import { convertAll, wordsOf, type CaseOptions, type CaseRow } from "@/tools/case-converter/index";
import { readFragment, writeFragment } from "@/lib/fragment";
import { readText } from "@/lib/clipboard";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import CopyButton from "../CopyButton.vue";

/**
 * Bespoke panel for the case converter: one box in, every case out at once.
 * Each row has its own copy button and can be sent back up as the new input,
 * which is how you chain "Title Case, then kebab". All conversion is the pure
 * convertAll() in src/tools/case-converter; this file only renders it.
 */
defineProps<{ meta: ToolMeta }>();

const EXAMPLE = "parseHTTPResponse for the user_profile page";

const ACRONYM_OPTIONS = [
  { value: "word", label: "Http" },
  { value: "upper", label: "HTTP" },
];

/*
 * The refs start out holding the worked example rather than empty, so the
 * server rendered HTML already has the example chip and its results. An empty
 * first render made the page jump once the example landed in onMounted.
 * onMounted then swaps in a shared link's state, or empties the box if the
 * example was dismissed earlier in this session.
 */
const input = ref(EXAMPLE);
const acronyms = ref<CaseOptions["acronyms"]>("word");
const splitDigits = ref(false);
const perLine = ref(true);
const exampleActive = ref(true);
const mounted = ref(false);
const inputEl = ref<HTMLTextAreaElement | null>(null);
let debounce: ReturnType<typeof setTimeout> | undefined;

const options = computed<CaseOptions>(() => ({
  acronyms: acronyms.value,
  splitDigits: splitDigits.value,
  perLine: perLine.value,
}));

const rows = computed<CaseRow[]>(() => convertAll(input.value, options.value));
const identifierRows = computed(() => rows.value.filter((row) => row.group === "identifier"));
const textRows = computed(() => rows.value.filter((row) => row.group === "text"));
const hasInput = computed(() => input.value.trim() !== "");
const multiline = computed(() => /\n/.test(input.value));

/** The words the identifier cases are built from, shown so the split is never a mystery. */
const firstLine = computed(() => input.value.split(/\r?\n/).find((line) => line.trim()) ?? "");
const words = computed(() => wordsOf(firstLine.value, splitDigits.value));

const counts = computed(() => {
  const text = input.value;
  const lineCount = text === "" ? 0 : text.split(/\r?\n/).length;
  const wordCount = text
    .split(/\r?\n/)
    .reduce((sum, line) => sum + wordsOf(line, splitDigits.value).length, 0);
  return `${Array.from(text).length.toLocaleString("en-US")} characters, ${wordCount.toLocaleString("en-US")} words, ${lineCount.toLocaleString("en-US")} ${lineCount === 1 ? "line" : "lines"}`;
});

function syncFragment(): void {
  if (!mounted.value || exampleActive.value) return;
  const opts: Record<string, string> = {};
  if (acronyms.value !== "word") opts.acronyms = acronyms.value;
  if (splitDigits.value) opts.digits = "true";
  if (!perLine.value) opts.lines = "false";
  writeFragment({ input: input.value || undefined, opts });
}

watch(input, (value) => {
  if (exampleActive.value && value !== EXAMPLE) exampleActive.value = false;
});
watch([input, acronyms, splitDigits, perLine], () => {
  clearTimeout(debounce);
  debounce = setTimeout(syncFragment, 200);
});

function clearExample(): void {
  exampleDismissed = true;
  exampleActive.value = false;
  input.value = "";
  inputEl.value?.focus();
}

function clearInput(): void {
  if (exampleActive.value) {
    clearExample();
    return;
  }
  input.value = "";
  inputEl.value?.focus();
}

/** Sends a row's result back up as the new input, to chain conversions. */
function useRow(row: CaseRow): void {
  input.value = row.value;
  inputEl.value?.focus();
}

async function paste(): Promise<void> {
  const pasted = await readText();
  if (pasted !== null) input.value = pasted;
}

onMounted(() => {
  const frag = readFragment();
  if (frag.opts.acronyms === "upper") acronyms.value = "upper";
  if (frag.opts.digits === "true") splitDigits.value = true;
  if (frag.opts.lines === "false") perLine.value = false;
  const shared = frag.input !== undefined || Object.keys(frag.opts).length > 0;
  if (shared || exampleDismissed) {
    exampleActive.value = false;
    input.value = shared ? (frag.input ?? "") : "";
  }
  mounted.value = true;
});

onBeforeUnmount(() => clearTimeout(debounce));
</script>

<template>
  <div class="flex flex-col gap-4 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <!-- Input well. The ring sits on the wrapper; the textarea keeps its own off. -->
    <div
      class="rounded-[10px] bg-secondary shadow-[var(--sh-inset)] focus-within:ring-3 focus-within:ring-ring/50"
    >
      <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <label
            for="case-input"
            class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
            >Text</label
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
          <Button variant="ghost" size="sm" :disabled="input === ''" @click="clearInput">
            Clear
          </Button>
        </div>
      </div>
      <textarea
        id="case-input"
        ref="inputEl"
        v-model="input"
        rows="3"
        spellcheck="false"
        autocapitalize="off"
        autocomplete="off"
        placeholder="Type or paste text, a variable name, or a list of names, one per line"
        class="block max-h-72 min-h-20 w-full resize-y bg-transparent px-3 py-2 font-mono text-sm outline-none placeholder:text-muted-foreground"
      />
      <p class="px-3 pb-2 text-xs text-muted-foreground tabular-nums" aria-live="polite">
        {{ counts }}
      </p>
    </div>

    <!-- Options -->
    <div class="flex flex-wrap items-end gap-x-6 gap-y-3">
      <div class="flex flex-col gap-1.5">
        <span id="case-acronyms-label" class="text-xs font-medium text-muted-foreground"
          >Acronyms in camelCase and PascalCase</span
        >
        <Segmented
          :model-value="acronyms"
          :options="ACRONYM_OPTIONS"
          aria-labelledby="case-acronyms-label"
          @update:model-value="(v) => (acronyms = v === 'upper' ? 'upper' : 'word')"
        />
      </div>
      <div class="flex min-h-8 items-center gap-2.5">
        <Switch
          id="case-digits"
          :model-value="splitDigits"
          @update:model-value="(v) => (splitDigits = Boolean(v))"
        />
        <Label for="case-digits" class="cursor-pointer py-1.5 text-sm font-normal"
          >Split numbers from letters</Label
        >
      </div>
      <div class="flex min-h-8 items-center gap-2.5">
        <Switch
          id="case-lines"
          :model-value="perLine"
          @update:model-value="(v) => (perLine = Boolean(v))"
        />
        <Label for="case-lines" class="cursor-pointer py-1.5 text-sm font-normal"
          >Convert each line separately</Label
        >
      </div>
    </div>

    <!-- The detected words, so an acronym or digit split is visible before it surprises. -->
    <div v-if="hasInput" class="flex flex-wrap items-center gap-1.5 text-xs">
      <span class="text-muted-foreground">
        {{ multiline ? "Words found in the first line" : "Words found" }}
      </span>
      <span
        v-for="(word, index) in words"
        :key="`${index}-${word}`"
        class="rounded-[8px] bg-secondary px-1.5 py-0.5 font-mono"
        >{{ word }}</span
      >
      <span v-if="words.length === 0" class="text-muted-foreground">none</span>
    </div>

    <p
      v-if="!hasInput"
      class="rounded-[10px] bg-secondary/60 px-3 py-2 text-sm text-muted-foreground"
    >
      Type something above and every case appears below, each with its own copy button.
    </p>

    <template v-else>
      <section
        v-for="group in [
          { id: 'identifier', title: 'Identifier cases', rows: identifierRows },
          { id: 'text', title: 'Text cases', rows: textRows },
        ]"
        :key="group.id"
        class="flex flex-col gap-2"
        :aria-labelledby="`case-group-${group.id}`"
      >
        <h3
          :id="`case-group-${group.id}`"
          class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
        >
          {{ group.title }}
        </h3>
        <ul class="grid gap-2 lg:grid-cols-2">
          <li
            v-for="row in group.rows"
            :key="row.id"
            class="flex min-w-0 items-start gap-1 rounded-[10px] bg-secondary py-2 pr-1.5 pl-3 shadow-[var(--sh-inset)]"
          >
            <div class="min-w-0 flex-1">
              <div class="font-mono text-xs text-muted-foreground">{{ row.label }}</div>
              <pre
                class="mt-0.5 max-h-32 overflow-auto font-mono text-sm break-words whitespace-pre-wrap"
                tabindex="0"
                :aria-label="`${row.label} result`"
                >{{ row.value || " " }}</pre>
            </div>
            <Button
              variant="ghost"
              size="sm"
              class="shrink-0 px-2"
              :aria-label="`Use ${row.label} result as the input`"
              title="Use as input"
              :disabled="row.value === '' || row.value === input"
              @click="useRow(row)"
            >
              <ArrowUpToLine class="size-4" aria-hidden="true" />
            </Button>
            <CopyButton
              class="shrink-0"
              :text="row.value"
              :disabled="row.value === ''"
              :aria-label="`Copy ${row.label}`"
              :toast-title="`${row.label} copied`"
            />
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>

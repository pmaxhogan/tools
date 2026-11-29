<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { Check, Search } from "lucide-vue-next";
import type { ToolMeta } from "@/tools/types";
import { readFragment, writeFragment } from "@/lib/fragment";
import { copyText } from "@/lib/clipboard";
import { search } from "@/tools/unicode-picker/index";
import { CATEGORIES, type UnicodeEntry } from "@/tools/unicode-picker/data";
import { Input } from "@/components/ui/input";
import { Segmented, type SegmentedOption } from "@/components/ui/segmented";
import CopyButton from "../CopyButton.vue";
import EmptyState from "../EmptyState.vue";

/**
 * Bespoke panel for the unicode picker: a glyph grid you can scan, not a list
 * of rows. Search and category round-trip through the URL fragment so a
 * filtered view is shareable. Copying happens on the cell itself; the detail
 * strip below carries the name, code point and HTML entity for the last pick.
 */
defineProps<{ meta: ToolMeta }>();

/** Rendered cells are capped so a bare "all categories" browse stays cheap. */
const CAP = 200;

/** Short stand-in labels for characters that have nothing to draw. */
const ABBREVIATIONS: Record<string, string> = {
  "no-break space": "NBSP",
  "narrow no-break space": "NNBSP",
  "zero width space": "ZWSP",
  "zero width joiner": "ZWJ",
  "zero width non-joiner": "ZWNJ",
  "zero width no-break space": "ZWNBSP",
  "soft hyphen": "SHY",
  "word joiner": "WJ",
  "en space": "ENSP",
  "em space": "EMSP",
  "thin space": "THINSP",
  "hair space": "HAIRSP",
  "figure space": "FIGSP",
  "punctuation space": "PUNCSP",
};

/**
 * The category filter is one mutually exclusive choice, so it renders through
 * the shared Segmented control rather than a hand rolled pill row: that buys
 * radiogroup semantics, roving arrow-key focus, and the brand gradient on the
 * active segment. It is wider than the four options the generic panel promotes
 * automatically, which types.ts explicitly allows for a list that still reads
 * well as a wrapped row of short labels.
 */
const categoryOptions: SegmentedOption[] = [
  { value: "all", label: "All" },
  ...CATEGORIES.map((c) => ({ value: c.id, label: c.label })),
];

const typed = ref("");
const query = ref("");
const category = ref("all");
const selected = ref<UnicodeEntry | null>(null);
const copiedKey = ref<string | null>(null);
const grid = ref<HTMLElement>();
const mounted = ref(false);

let debounce: ReturnType<typeof setTimeout> | undefined;
let copyTimer: ReturnType<typeof setTimeout> | undefined;

const results = computed(() => search(query.value, category.value));
const visible = computed(() => results.value.slice(0, CAP));

function isInvisible(entry: UnicodeEntry): boolean {
  return entry.category === "invisible";
}

/** "NBSP" where we have a familiar abbreviation, else the code point. */
function chipLabel(entry: UnicodeEntry): string {
  return ABBREVIATIONS[entry.name] ?? entry.codepoint;
}

function tooltip(entry: UnicodeEntry): string {
  return `${entry.name} ${entry.codepoint}`;
}

async function pick(entry: UnicodeEntry) {
  selected.value = entry;
  // The grid cell is the copy affordance here, so it copies through the shared
  // helper rather than a CopyButton, which would restyle the grid.
  if (!(await copyText(entry.char))) return;
  copiedKey.value = entry.codepoint;
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => (copiedKey.value = null), 1200);
}

/** Arrow keys move focus between cells. Tab order is untouched. */
function columns(): number {
  if (!grid.value) return 1;
  const tracks = getComputedStyle(grid.value).gridTemplateColumns.split(" ").filter(Boolean);
  return Math.max(1, tracks.length);
}

function onGridKeydown(event: KeyboardEvent) {
  const steps: Record<string, number> = {
    ArrowRight: 1,
    ArrowLeft: -1,
    ArrowDown: columns(),
    ArrowUp: -columns(),
  };
  const step = steps[event.key];
  if (!step || !grid.value) return;
  const cells = Array.from(grid.value.querySelectorAll<HTMLButtonElement>("button[data-cell]"));
  const from = cells.indexOf(document.activeElement as HTMLButtonElement);
  if (from === -1) return;
  const to = Math.min(cells.length - 1, Math.max(0, from + step));
  if (to === from) return;
  event.preventDefault();
  cells[to].focus();
}

watch(typed, (value) => {
  clearTimeout(debounce);
  debounce = setTimeout(() => (query.value = value), 100);
});

watch([query, category], () => {
  if (!mounted.value) return;
  writeFragment({
    input: query.value,
    opts: category.value === "all" ? {} : { cat: category.value },
  });
});

onMounted(() => {
  const frag = readFragment();
  if (frag.input) {
    typed.value = frag.input;
    query.value = frag.input;
  }
  const cat = frag.opts.cat;
  if (cat && CATEGORIES.some((c) => c.id === cat)) category.value = cat;
  mounted.value = true;
});

onUnmounted(() => {
  clearTimeout(debounce);
  clearTimeout(copyTimer);
});
</script>

<template>
  <div class="flex flex-col gap-4 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <div class="flex flex-col gap-3">
      <div
        class="flex items-center gap-2 rounded-[10px] bg-secondary px-3 shadow-[var(--sh-inset)] focus-within:ring-3 focus-within:ring-ring/50"
      >
        <Search class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <Input
          v-model="typed"
          type="text"
          aria-label="Search Unicode characters"
          placeholder="Search by name or code point: arrow, em dash, greek, U+2192"
          class="h-10 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
      </div>

      <Segmented
        v-model="category"
        :options="categoryOptions"
        size="sm"
        label="Filter by category"
      />
    </div>

    <p v-if="results.length > CAP" class="text-xs text-muted-foreground">
      Showing {{ CAP }} of {{ results.length }} matches. Narrow the search or pick a category to see
      the rest.
    </p>

    <div
      v-if="visible.length"
      ref="grid"
      class="grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-2"
      @keydown="onGridKeydown"
    >
      <button
        v-for="entry in visible"
        :key="entry.codepoint"
        data-cell
        type="button"
        :title="tooltip(entry)"
        :aria-label="entry.name"
        class="relative flex h-16 items-center justify-center rounded-[10px] border bg-secondary px-1 transition-colors duration-[120ms] hover:bg-accent"
        :class="selected?.codepoint === entry.codepoint ? 'border-primary' : 'border-transparent'"
        @click="pick(entry)"
      >
        <span
          v-if="isInvisible(entry)"
          class="rounded-[6px] bg-background px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground"
        >
          {{ chipLabel(entry) }}
        </span>
        <span v-else class="font-mono text-2xl leading-none">{{ entry.char }}</span>

        <span
          v-if="copiedKey === entry.codepoint"
          class="absolute inset-0 flex items-center justify-center rounded-[10px] bg-[var(--positive-soft)] text-[var(--positive)]"
        >
          <Check class="size-5" aria-hidden="true" />
          <span class="sr-only">Copied</span>
        </span>
      </button>
    </div>

    <EmptyState
      v-else
      title="Nothing matches that search"
      hint="Try something shorter like arrow, dash or space, a code point like U+2192, a different category, or paste the character itself to identify it."
      icon="Sigma"
    />

    <div
      v-if="selected"
      class="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]"
    >
      <span
        v-if="isInvisible(selected)"
        class="flex h-12 w-12 shrink-0 items-center justify-center rounded-[6px] bg-background font-mono text-[10px] font-semibold text-muted-foreground"
      >
        {{ chipLabel(selected) }}
      </span>
      <span
        v-else
        class="flex h-12 w-12 shrink-0 items-center justify-center rounded-[6px] bg-background font-mono text-3xl leading-none"
        >{{ selected.char }}</span
      >

      <div class="min-w-0 flex-1">
        <p class="text-sm font-medium">
          {{ selected.name }}
        </p>
        <p class="font-mono text-xs text-muted-foreground">
          {{ selected.codepoint }} &middot; {{ selected.htmlEntity }}
        </p>
      </div>

      <div class="flex items-center gap-1">
        <CopyButton :text="selected.char" label="Copy character" />
        <CopyButton :text="selected.htmlEntity" label="Copy entity" />
      </div>
    </div>
  </div>
</template>

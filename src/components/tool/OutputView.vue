<script setup lang="ts">
import { computed, inject, ref, watch } from "vue";
import { Braces, Download, Maximize2, Minimize2, Search, WrapText, X } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import CopyButton from "./CopyButton.vue";
import KeyValueGrid from "./KeyValueGrid.vue";
import {
  FILTER_THRESHOLD,
  filterRows,
  recordToRows,
  rowsToJson,
  rowsToText,
} from "@/lib/key-value";
import {
  clampForDisplay,
  downloadFilename,
  downloadKindFor,
  formatLineCount,
  textStats,
} from "@/lib/output-text";
import { downloadText } from "@/lib/download";
import { formatBytes } from "@/lib/format";

/**
 * Renders tool output. Supports:
 *  - string: a mono block with a size readout, wrap and height toggles, copy,
 *    and download
 *  - Record<string, string>: a responsive labeled grid, each row with its own
 *    copy button, under one toolbar (filter, copy all, copy as JSON, download)
 *
 * Every prop besides `output` is optional, so a caller that only has a value
 * still gets the whole toolbar with sensible defaults.
 *
 * LARGE OUTPUT
 * ------------
 * A multi megabyte `pre` is slow to lay out and slower to wrap, so the string
 * view renders only the head of a very large result (see clampForDisplay) and
 * says so. Copy and download always carry the complete text.
 */
const props = withDefaults(
  defineProps<{
    output: string | Record<string, string>;
    /**
     * The tool's declared output type (ToolMeta.output). Picks the download
     * extension for a string output; plain text is sniffed for JSON, SVG and
     * HTML because most formatters declare plain text regardless.
     */
    type?: string;
    /** Download filename, with or without an extension. Defaults to `<slug>-output`. */
    filename?: string;
    /**
     * Start with wrapping off: for output whose rows are meaningful only as
     * whole lines (ASCII art, aligned tables). The visitor can still toggle it.
     */
    nowrap?: boolean;
    /**
     * Tight line height, for text drawn with block characters (a QR code in
     * half blocks, ASCII art) where the default leading leaves stripes.
     */
    tight?: boolean;
    /**
     * Labels of the record rows that are the answer itself. They move to the
     * top and take the full width. Unknown labels are ignored.
     */
    primary?: string[];
    /** The eyebrow label. */
    label?: string;
  }>(),
  {
    type: undefined,
    filename: undefined,
    nowrap: false,
    tight: false,
    primary: undefined,
    label: "Output",
  },
);

/** Provided by PanelHost and ToolShell; absent when mounted on its own. */
const toolSlug = inject<string | undefined>("toolSlug", undefined);

const isRecord = computed(() => typeof props.output !== "string");

/* ---------------------------------------------------------------- */
/* string output                                                     */
/* ---------------------------------------------------------------- */

const text = computed(() => (typeof props.output === "string" ? props.output : ""));
const stats = computed(() => textStats(text.value));
const readout = computed(() =>
  stats.value.bytes === 0
    ? ""
    : `${formatLineCount(stats.value.lines)}, ${formatBytes(stats.value.bytes)}`,
);

const wrap = ref(!props.nowrap);
// The caller may only learn that a result is column aligned once it arrives,
// so the starting state follows the prop; the toggle still wins afterwards
// until the prop changes again.
watch(
  () => props.nowrap,
  (nowrap) => {
    wrap.value = !nowrap;
  },
);
/** Lifts the height cap so a long result reads as one page instead of a scroll box. */
const expanded = ref(false);
/** Set by "Show all": render the full text even past the display cap. */
const showAll = ref(false);

// A new result is a new decision: never keep rendering megabytes because the
// previous, smaller-looking result was expanded.
watch(text, () => {
  showAll.value = false;
});

const display = computed(() =>
  showAll.value
    ? { text: text.value, truncated: false, shownLines: stats.value.lines }
    : clampForDisplay(text.value),
);

/** Says how much of the text is on screen while the view is truncated. */
const truncatedNote = computed(() => {
  const shown = display.value;
  // One enormous line: a line count would read "1 of 1", so count characters.
  const part =
    shown.shownLines >= stats.value.lines
      ? `the first ${shown.text.length.toLocaleString("en-US")} characters`
      : `the first ${formatLineCount(shown.shownLines)} of ${stats.value.lines.toLocaleString("en-US")}`;
  return `Showing ${part}. Copy and download include everything.`;
});

/** Only worth offering once the block is taller than its capped height. */
const canExpand = computed(() => stats.value.lines > 16 || text.value.length > 1600);

/* ---------------------------------------------------------------- */
/* record output                                                     */
/* ---------------------------------------------------------------- */

const rows = computed(() => {
  if (typeof props.output === "string") return [];
  const all = recordToRows(props.output);
  const primary = props.primary;
  if (!primary?.length) return all;
  // The rows the visitor came for go first, each on a full width row.
  const lead = all
    .filter((row) => primary.includes(row.key))
    .map((row) => ({ ...row, long: true }));
  if (lead.length === 0) return all;
  return [...lead, ...all.filter((row) => !primary.includes(row.key))];
});
const query = ref("");
const filterable = computed(() => rows.value.length >= FILTER_THRESHOLD);
const filtering = computed(() => filterable.value && query.value.trim() !== "");
const shownRows = computed(() =>
  filtering.value ? filterRows(rows.value, query.value) : rows.value,
);
const rowReadout = computed(() =>
  filtering.value
    ? `${shownRows.value.length} of ${rows.value.length} rows`
    : rows.value.length > 1
      ? `${rows.value.length} rows`
      : "",
);

/* ---------------------------------------------------------------- */
/* copy and download                                                 */
/* ---------------------------------------------------------------- */

/** Copy takes what is on screen: a filtered record copies the matching rows. */
const copyAll = computed(() => (isRecord.value ? rowsToText(shownRows.value) : text.value));
const copyLabel = computed(() => (filtering.value ? "Copy shown" : "Copy"));

function download(): void {
  if (isRecord.value) {
    const kind = { extension: "json", mime: "application/json" };
    downloadText(
      rowsToJson(shownRows.value),
      downloadFilename(kind, { filename: props.filename, slug: toolSlug }),
      kind.mime,
    );
    return;
  }
  const kind = downloadKindFor(props.type, text.value);
  downloadText(
    text.value,
    downloadFilename(kind, { filename: props.filename, slug: toolSlug }),
    kind.mime,
  );
}
</script>

<template>
  <div class="rounded-[10px] bg-secondary shadow-[var(--sh-inset)]">
    <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 pt-2">
      <div class="flex min-w-0 items-baseline gap-2">
        <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">{{
          label
        }}</span>
        <span
          v-if="isRecord ? rowReadout : readout"
          data-readout
          class="truncate text-xs text-muted-foreground tabular-nums"
          aria-live="polite"
          >{{ isRecord ? rowReadout : readout }}</span
        >
      </div>

      <div class="flex flex-wrap items-center justify-end gap-0.5">
        <!-- Record: a filter once there are enough rows to be worth scanning. -->
        <label
          v-if="isRecord && filterable"
          class="mr-1 flex h-8 items-center gap-1.5 rounded-md border border-input bg-card px-2 text-sm shadow-xs transition-[color,box-shadow] duration-[120ms] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30"
        >
          <Search class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            v-model="query"
            type="search"
            aria-label="Filter rows"
            placeholder="Filter rows"
            autocomplete="off"
            spellcheck="false"
            class="w-28 min-w-0 bg-transparent outline-none placeholder:text-muted-foreground sm:w-36 [&::-webkit-search-cancel-button]:hidden"
            @keydown.esc.stop="query = ''"
          />
          <button
            v-if="query"
            type="button"
            aria-label="Clear filter"
            class="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground outline-none transition-colors duration-[120ms] hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            @click="query = ''"
          >
            <X class="size-3.5" aria-hidden="true" />
          </button>
        </label>

        <template v-if="!isRecord">
          <Button
            variant="ghost"
            size="icon-sm"
            :aria-pressed="wrap"
            aria-label="Wrap long lines"
            title="Wrap long lines"
            :class="wrap ? 'text-primary' : 'text-muted-foreground'"
            @click="wrap = !wrap"
          >
            <WrapText />
          </Button>
          <Button
            v-if="canExpand"
            variant="ghost"
            size="icon-sm"
            :aria-pressed="expanded"
            aria-label="Show full height"
            title="Show full height"
            :class="expanded ? 'text-primary' : 'text-muted-foreground'"
            @click="expanded = !expanded"
          >
            <component :is="expanded ? Minimize2 : Maximize2" />
          </Button>
        </template>

        <CopyButton :text="copyAll" :label="copyLabel" />
        <CopyButton
          v-if="isRecord"
          :get-text="() => rowsToJson(shownRows)"
          :icon="Braces"
          label="JSON"
          aria-label="Copy as JSON"
          title="Copy as JSON"
          toast-title="Copied as JSON"
        />
        <Button
          variant="ghost"
          size="icon-sm"
          class="text-muted-foreground"
          :aria-label="isRecord ? 'Download as JSON' : 'Download output'"
          :title="isRecord ? 'Download as JSON' : 'Download'"
          :disabled="isRecord ? shownRows.length === 0 : text === ''"
          @click="download"
        >
          <Download />
        </Button>
      </div>
    </div>

    <template v-if="isRecord">
      <KeyValueGrid v-if="shownRows.length" :rows="shownRows" />
      <p v-else class="px-3 py-4 text-sm text-muted-foreground" role="status">
        No rows match that filter.
      </p>
    </template>

    <template v-else>
      <pre
        tabindex="0"
        :aria-label="label"
        class="overflow-auto rounded-b-[10px] px-3 py-2 font-mono text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
        :class="[
          wrap ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre',
          tight ? 'leading-none' : '',
          expanded ? '' : 'max-h-96',
        ]"
        >{{ display.text }}</pre>
      <div
        v-if="display.truncated"
        data-truncated
        role="status"
        class="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-3 py-2 text-xs text-muted-foreground"
      >
        <span>{{ truncatedNote }}</span>
        <Button variant="outline" size="xs" @click="showAll = true">Show all</Button>
      </div>
    </template>
  </div>
</template>

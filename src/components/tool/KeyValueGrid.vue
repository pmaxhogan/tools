<script setup lang="ts">
import { computed } from "vue";
import CopyButton from "./CopyButton.vue";
import {
  isLongValue,
  parseTableValue,
  recordToRows,
  valueKind,
  type KeyValueRow,
  type TableValue,
} from "@/lib/key-value";

/**
 * The shared labeled value grid. One place to render "here are twelve facts
 * about your file" so that every tool spells it the same way.
 *
 * LAYOUT
 * ------
 * A CSS grid, one column on phones, two at `lg` and three at `xl`. The
 * breakpoints are viewport based on purpose: a panel that has been popped out
 * into its own small window gets that window's viewport, so it collapses to a
 * single readable column without any container query plumbing.
 *
 * HAIRLINES
 * ---------
 * Every cell draws its own right and bottom seam, and the grid pulls itself 1px
 * past the clipping wrapper so the outermost two never show. Each cell owning
 * its seams is what survives a long value taking `col-span-full`: `divide-*` and
 * nth-child rules both assume a fixed number of cells per row, and a
 * gap-plus-background grid paints every empty cell of a ragged last row in the
 * border color. The surface lives on the wrapper so those empty cells match the
 * filled ones exactly; `surface` picks the one that matches the box the grid was
 * dropped into.
 *
 * VALUES
 * ------
 * With `rich` on (the default) a value that is, as a whole, a web address
 * renders as a link, a CSS color gains a swatch, and a multi line value whose
 * lines are padded into columns scrolls sideways instead of wrapping, because
 * wrapping an aligned table smears it. The text itself is never changed, so the
 * copy buttons and any test reading the cell see exactly the value passed in.
 */

const props = withDefaults(
  defineProps<{
    /** Rows to render. Takes precedence over `record` when both are given. */
    rows?: KeyValueRow[];
    /** Convenience input: a plain record, converted in insertion order. */
    record?: Record<string, string>;
    /**
     * Column count. "auto" is the responsive 1/2/3 ladder. A fixed count still
     * collapses to one column on phones so the page never scrolls sideways.
     * Pass it bound (`:columns="2"`), never as a bare attribute.
     */
    columns?: "auto" | 1 | 2 | 3;
    /** Per row copy buttons. */
    copy?: boolean;
    /** Tighter padding and smaller value text, for supporting detail. */
    dense?: boolean;
    /** The surface the cells sit on. Match the box that contains the grid. */
    surface?: "secondary" | "card" | "background";
    /** Draw links, color swatches and scrolling tables. Off renders plain text. */
    rich?: boolean;
  }>(),
  // `rows` and `record` default to undefined on purpose: one of the two is
  // always supplied, and an empty array default would make `record` unreachable
  // because `rows ?? ...` would never fall through. Spelled out rather than
  // omitted so vue/require-default-prop can see the intent.
  {
    rows: undefined,
    record: undefined,
    columns: "auto",
    copy: true,
    dense: false,
    surface: "secondary",
    rich: true,
  },
);

/**
 * Written out in full so Tailwind's scanner sees every class literally. Keyed
 * by string because a `columns="2"` attribute that forgot its binding arrives
 * as the string "2", and silently falling back to "auto" would be a layout bug
 * nobody notices in review.
 */
const COLUMN_CLASSES: Record<string, string> = {
  auto: "grid-cols-1 lg:grid-cols-2 xl:grid-cols-3",
  "1": "grid-cols-1",
  "2": "grid-cols-1 sm:grid-cols-2",
  "3": "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3",
};

const SURFACE_CLASSES: Record<string, string> = {
  secondary: "bg-secondary",
  card: "bg-card",
  background: "bg-background",
};

const allRows = computed<KeyValueRow[]>(() => props.rows ?? recordToRows(props.record ?? {}));

const columnClass = computed(() => COLUMN_CLASSES[String(props.columns)] ?? COLUMN_CLASSES.auto);
const surfaceClass = computed(() => SURFACE_CLASSES[props.surface] ?? SURFACE_CLASSES.secondary);
const cellPadClass = computed(() => (props.dense ? "px-2.5 py-1.5" : "px-3 py-2"));
const valueTextClass = computed(() => (props.dense ? "text-xs" : "text-sm"));

/** An explicit `long` on the row wins over the length test in both directions. */
function isLong(row: KeyValueRow): boolean {
  return row.long ?? (isLongValue(row.value) || kindOf(row) === "grid");
}

/**
 * The cells of a value `kindOf` called a grid: lines that split cleanly on
 * tabs or pipes into the same number of cells. Drawn as a real table inside a
 * scroll wrapper; the copy button still sends the original text.
 */
function tableOf(row: KeyValueRow): TableValue {
  return parseTableValue(row.value.trim()) ?? { header: null, rows: [] };
}

/** How to draw one value. Always "text" when `rich` is off. */
function kindOf(row: KeyValueRow): ReturnType<typeof valueKind> {
  return props.rich ? valueKind(row.value) : "text";
}

/**
 * Past this many characters a cell shows only the start of its value. A row
 * that echoes megabytes back (a formatter fed a whole log) would otherwise put
 * all of it in the DOM and stall the page; the copy button still sends it all.
 */
const MAX_CELL_CHARS = 20_000;

function shownValue(row: KeyValueRow): string {
  return row.value.length > MAX_CELL_CHARS ? row.value.slice(0, MAX_CELL_CHARS) : row.value;
}

function isCut(row: KeyValueRow): boolean {
  return row.value.length > MAX_CELL_CHARS;
}

/** The copy button is unlabeled, so name the row it belongs to. */
function copyLabel(row: KeyValueRow): string {
  return `Copy ${row.key}`;
}
</script>

<template>
  <div v-if="allRows.length" class="overflow-hidden rounded-[10px]" :class="surfaceClass">
    <dl class="-mr-px -mb-px grid" :class="columnClass">
      <div
        v-for="(row, i) in allRows"
        :key="`${row.key}-${i}`"
        class="min-w-0 border-r border-b border-border/60"
        :class="[cellPadClass, isLong(row) ? 'col-span-full' : '']"
      >
        <dt class="text-xs text-muted-foreground">{{ row.key }}</dt>
        <dd
          class="flex min-w-0 justify-between gap-2"
          :class="isLong(row) ? 'items-start' : 'items-center'"
        >
          <a
            v-if="kindOf(row) === 'url'"
            :href="row.value.trim()"
            target="_blank"
            rel="noopener noreferrer nofollow"
            class="min-w-0 flex-1 rounded-[4px] font-mono break-all text-primary underline decoration-[color:var(--brand-hairline)] underline-offset-2 outline-none transition-colors duration-[120ms] hover:decoration-current focus-visible:ring-3 focus-visible:ring-ring/50"
            :class="valueTextClass"
            >{{ row.value }}</a
          >
          <div
            v-else-if="kindOf(row) === 'grid'"
            tabindex="0"
            role="group"
            :aria-label="row.key"
            data-value-table
            class="max-h-72 min-w-0 flex-1 overflow-auto rounded-[4px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <table class="border-collapse font-mono tabular-nums" :class="valueTextClass">
              <thead v-if="tableOf(row).header">
                <tr>
                  <th
                    v-for="(cell, c) in tableOf(row).header"
                    :key="c"
                    scope="col"
                    class="border-b border-border px-2 py-1 text-left text-xs font-semibold whitespace-nowrap text-muted-foreground first:pl-0"
                  >
                    {{ cell }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(cells, r) in tableOf(row).rows" :key="r">
                  <td
                    v-for="(cell, c) in cells"
                    :key="c"
                    class="border-b border-border/60 px-2 py-1 align-top whitespace-nowrap first:pl-0"
                  >
                    {{ cell }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <span
            v-else-if="kindOf(row) === 'table'"
            tabindex="0"
            role="group"
            :aria-label="row.key"
            class="max-h-64 min-w-0 flex-1 overflow-auto rounded-[4px] font-mono whitespace-pre outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            :class="valueTextClass"
            >{{ row.value }}</span
          >
          <span
            v-else
            class="flex min-w-0 flex-1 gap-2"
            :class="isLong(row) ? 'items-start' : 'items-center'"
          >
            <span
              v-if="kindOf(row) === 'color'"
              aria-hidden="true"
              data-swatch
              class="size-4 shrink-0 rounded-[4px] border border-border shadow-[var(--sh-inset)]"
              :style="{ backgroundColor: row.value.trim() }"
            />
            <span
              class="min-w-0 flex-1 font-mono break-words whitespace-pre-wrap"
              :class="[valueTextClass, isLong(row) ? 'max-h-40 overflow-y-auto' : '']"
              >{{ shownValue(row)
              }}<span
                v-if="isCut(row)"
                data-cut
                class="mt-1 block font-sans text-xs text-muted-foreground"
                >Showing the first {{ MAX_CELL_CHARS.toLocaleString("en-US") }} of
                {{ row.value.length.toLocaleString("en-US") }} characters. Copy sends all of
                it.</span
              ></span
            >
          </span>
          <CopyButton v-if="copy" :text="row.value" :aria-label="copyLabel(row)" class="shrink-0" />
        </dd>
      </div>
    </dl>
  </div>
</template>

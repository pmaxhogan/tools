<script lang="ts">
/**
 * Set once the visitor clears the worked example. Module scope on purpose: the
 * island remounts on every view transition, and refilling a box someone just
 * emptied is the most annoying thing an example could do. Nothing is stored.
 */
let exampleDismissed = false;
</script>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  shallowRef,
  watch,
} from "vue";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Columns3,
  Download,
  Filter,
  Search,
  Sparkles,
  X,
} from "lucide-vue-next";
import { ToolError, type ToolMeta } from "@/tools/types";
import {
  DELIMITER_LABELS,
  ENCODING_LABELS,
  EXPORT_FORMATS,
  MIN_COLUMN_WIDTH,
  autoColumnWidths,
  columnOffsets,
  columnStats,
  countMatches,
  decodeBytes,
  distributeSpareWidth,
  exportView,
  filterRows,
  formatStatNumber,
  highlightSegments,
  inferColumnTypes,
  parseBlob,
  parseCsv,
  sortOrder,
  splitLegacyFilter,
  visibleColumnWindow,
  visibleWindow,
  type EncodingId,
  type ColumnStats,
  type ColumnType,
  type DelimiterId,
  type DialectOverrides,
  type ExportFormat,
  type ParsedTable,
  type SortDirection,
  type TextSegment,
} from "@/tools/csv-viewer/grid";
import { readFragment, writeFragment } from "@/lib/fragment";
import { formatBytes } from "@/lib/format";
import { downloadText } from "@/lib/download";
import { copyText } from "@/lib/clipboard";
import CopyButton from "../CopyButton.vue";
import EmptyState from "../EmptyState.vue";
import ErrorBanner from "../ErrorBanner.vue";
import FileDrop from "../FileDrop.vue";
import ProgressBar from "../ProgressBar.vue";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Segmented } from "@/components/ui/segmented";
import type { SegmentedOption } from "@/components/ui/segmented";

/**
 * Bespoke panel for the CSV viewer: a virtualized, sortable, filterable grid.
 *
 * The generic ToolShell can only print a block of text, and a CSV viewer has
 * to show a table. This panel draws it. Every decision about what the data
 * means stays in src/tools/csv-viewer/grid.ts (rule 27): dialect detection,
 * the chunked parse, type inference, the sort comparator, the filter grammar,
 * the statistics, and all four exporters. What lives here is rendering, the
 * scroll window, and event wiring.
 *
 * Sorting, filtering and hiding are views over the parsed rows, never edits:
 * the original row number travels with each row, and the exports write what
 * the grid currently shows.
 */
const props = defineProps<{ meta: ToolMeta }>();

/** Row height in px. Fixed, because a virtual scroller needs to know it. */
const ROW_H = 28;
const HEADER_H = 34;
const FILTER_H = 34;
/** Files at or under this size also land in the text box, so they stay editable. */
const EDITABLE_BYTES = 256 * 1024;
/** A parse shows its progress bar only for sources larger than this. */
const PROGRESS_BYTES = 512 * 1024;
/** Characters rendered per cell. Copying still yields the whole value. */
const CELL_CAP = 300;

const example = props.meta.examples?.find((e) => e.input !== undefined)?.input ?? "";

/* ---------------------------------------------------------------- */
/* state                                                             */
/* ---------------------------------------------------------------- */

const text = ref("");
const sourceFile = shallowRef<File | null>(null);
const fileName = ref("");
const fileSize = ref(0);
const exampleActive = ref(false);

const delimiterChoice = ref<"auto" | DelimiterId>("auto");
const headerChoice = ref<"auto" | "yes" | "no">("auto");
const quoteChoice = ref<"auto" | "double" | "single">("auto");

const table = shallowRef<ParsedTable | null>(null);
const types = shallowRef<ColumnType[]>([]);
const encoding = ref<EncodingId>("utf-8");
const hadBom = ref(false);
const encodingChoice = ref<"auto" | EncodingId>("auto");
/**
 * A small file is decoded into the text box, so the parse that follows only
 * ever sees a string. These keep the file itself (to decode again when the
 * encoding is overridden) and what it was decoded as (to report it). Both are
 * dropped as soon as the visitor edits the text.
 */
const smallFile = shallowRef<File | null>(null);
const textEncoding = shallowRef<{ encoding: EncodingId; bom: boolean } | null>(null);

const error = ref<{ message: string; fix?: string } | null>(null);
const busy = ref(false);
const progress = ref<{ percent: number; rows: number } | null>(null);

const searchInput = ref("");
const search = ref("");
const filterInputs = reactive<Record<number, string>>({});
const filters = ref<Record<number, string>>({});
const hidden = ref<Set<number>>(new Set());
const sort = ref<{ column: number; direction: SortDirection } | null>(null);
const widths = ref<number[]>([]);

const filtersOpen = ref(false);
const columnsOpen = ref(false);
const statsOpen = ref(false);
const exportFormat = ref<ExportFormat>("csv");

const active = ref<{ p: number; c: number } | null>(null);
const copiedKey = ref<string | null>(null);
let copyTimer: ReturnType<typeof setTimeout> | undefined;

/** View state from a shared link, applied once the first table arrives. */
let pendingView: {
  q?: string;
  sort?: string;
  filters?: Record<string, string>;
  hide?: string[];
} | null = null;

let parseSeq = 0;
let textTimer: ReturnType<typeof setTimeout> | undefined;
let filterTimer: ReturnType<typeof setTimeout> | undefined;
let fragmentTimer: ReturnType<typeof setTimeout> | undefined;
/** True while the panel itself is writing `text`, so the watcher stands down. */
let settingText = false;
let disposed = false;

/* ---------------------------------------------------------------- */
/* option lists                                                      */
/* ---------------------------------------------------------------- */

const DELIMITER_OPTIONS: SegmentedOption[] = [
  { value: "auto", label: "Auto" },
  { value: "comma", label: "Comma" },
  { value: "tab", label: "Tab" },
  { value: "semicolon", label: "Semicolon" },
  { value: "pipe", label: "Pipe" },
];
const HEADER_OPTIONS: SegmentedOption[] = [
  { value: "auto", label: "Auto" },
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];
const QUOTE_OPTIONS: SegmentedOption[] = [
  { value: "auto", label: "Auto" },
  { value: "double", label: 'Double "' },
  { value: "single", label: "Single '" },
];
const FORMAT_OPTIONS: SegmentedOption[] = (Object.keys(EXPORT_FORMATS) as ExportFormat[]).map(
  (id) => ({ value: id, label: EXPORT_FORMATS[id].label }),
);

function setDelimiterChoice(value: string) {
  delimiterChoice.value = value as "auto" | DelimiterId;
}
function setHeaderChoice(value: string) {
  headerChoice.value = value as "auto" | "yes" | "no";
}
function setQuoteChoice(value: string) {
  quoteChoice.value = value as "auto" | "double" | "single";
}
function setExportFormat(value: string) {
  exportFormat.value = value as ExportFormat;
}
function setEncodingChoice(value: string) {
  encodingChoice.value = value as "auto" | EncodingId;
}

const ENCODING_OPTIONS: SegmentedOption[] = [
  { value: "auto", label: "Auto" },
  { value: "utf-8", label: "UTF-8" },
  { value: "windows-1252", label: "Windows-1252" },
  { value: "utf-16le", label: "UTF-16" },
];

function forcedEncoding(): EncodingId | undefined {
  return encodingChoice.value === "auto" ? undefined : encodingChoice.value;
}

/* ---------------------------------------------------------------- */
/* helpers                                                           */
/* ---------------------------------------------------------------- */

function toToolError(e: unknown): { message: string; fix?: string } {
  return e instanceof ToolError
    ? { message: e.message, fix: e.fix }
    : { message: e instanceof Error ? e.message : String(e) };
}

function count(n: number, one: string, many: string): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

function overrides(): DialectOverrides {
  return {
    delimiter: delimiterChoice.value === "auto" ? undefined : delimiterChoice.value,
    header: headerChoice.value === "auto" ? undefined : headerChoice.value === "yes",
    quote: quoteChoice.value === "auto" ? undefined : quoteChoice.value === "single" ? "'" : '"',
  };
}

function baseName(): string {
  const name = fileName.value;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return stem || "table";
}

/* ---------------------------------------------------------------- */
/* parsing                                                           */
/* ---------------------------------------------------------------- */

function clearTable() {
  table.value = null;
  types.value = [];
  widths.value = [];
  active.value = null;
  progress.value = null;
}

function resetView() {
  searchInput.value = "";
  search.value = "";
  for (const key of Object.keys(filterInputs)) delete filterInputs[Number(key)];
  filters.value = {};
  hidden.value = new Set();
  sort.value = null;
}

/** Applies the sort, filters and hidden columns a shared link asked for. */
function applyPendingView(parsed: ParsedTable) {
  const view = pendingView;
  pendingView = null;
  if (!view) return;
  const indexOf = (name: string) => parsed.columns.indexOf(name);

  // The search rides along here, not set directly on mount: the parse that
  // follows resets the view first, which would blank it again.
  if (view.q) {
    searchInput.value = view.q;
    search.value = view.q;
  }

  if (view.sort) {
    let name = view.sort;
    let direction: SortDirection = "asc";
    if (indexOf(name) === -1 && name.startsWith("-")) {
      name = name.slice(1).trim();
      direction = "desc";
    }
    const column = indexOf(name);
    if (column !== -1) sort.value = { column, direction };
  }
  const next: Record<number, string> = {};
  for (const [name, value] of Object.entries(view.filters ?? {})) {
    const column = indexOf(name);
    if (column === -1 || !value) continue;
    next[column] = value;
    filterInputs[column] = value;
  }
  if (Object.keys(next).length > 0) {
    filters.value = next;
    filtersOpen.value = true;
  }
  const hide = (view.hide ?? []).map(indexOf).filter((i) => i !== -1);
  if (hide.length > 0 && hide.length < parsed.columns.length) hidden.value = new Set(hide);
}

/**
 * Parses a source. `keepView` is for a re-parse of text the visitor is still
 * typing into, where throwing away their sort and filters on every keystroke
 * would be hostile; a new file or a dialect change starts clean.
 */
async function load(source: Blob, keepView: boolean) {
  const seq = ++parseSeq;
  busy.value = true;
  error.value = null;
  progress.value = source.size > PROGRESS_BYTES ? { percent: 0, rows: 0 } : null;

  try {
    const result = await parseBlob(source, {
      overrides: overrides(),
      // A string the panel decoded itself is UTF-8 by construction.
      encoding: source === sourceFile.value ? forcedEncoding() : undefined,
      isCanceled: () => seq !== parseSeq || disposed,
      onProgress: (p) => {
        if (seq === parseSeq && progress.value) progress.value = p;
      },
    });
    if (!result || seq !== parseSeq || disposed) return;

    const previous = table.value;
    const sameShape =
      keepView &&
      previous !== null &&
      previous.columns.length === result.table.columns.length &&
      previous.columns.every((name, i) => name === result.table.columns[i]);

    if (!sameShape) {
      resetView();
      widths.value = autoColumnWidths(result.table);
      active.value = null;
    }
    table.value = result.table;
    types.value = inferColumnTypes(result.table);
    encoding.value = textEncoding.value?.encoding ?? result.encoding;
    hadBom.value = textEncoding.value?.bom ?? result.bom;
    applyPendingView(result.table);
    if (!sameShape) {
      void nextTick(() => {
        scroller.value?.scrollTo({ top: 0, left: 0 });
        fitWidths();
      });
    }
  } catch (e) {
    if (seq !== parseSeq || disposed) return;
    clearTable();
    error.value = toToolError(e);
  } finally {
    if (seq === parseSeq) {
      busy.value = false;
      progress.value = null;
    }
  }
}

function reparse(keepView: boolean) {
  if (sourceFile.value) {
    void load(sourceFile.value, keepView);
  } else if (text.value.trim() !== "") {
    void load(new Blob([text.value]), keepView);
  } else {
    parseSeq++;
    busy.value = false;
    error.value = null;
    clearTable();
  }
}

/*
 * The worked example is parsed right here in setup, synchronously, and not in
 * onMounted. The server render and the first client render then both contain
 * the full grid, so nothing below the panel moves when the island hydrates.
 * (Built in onMounted, the grid appeared a frame late and pushed the page
 * copy down by about 560px.) A shared link or a dismissed example replaces
 * this state after mount, where the fragment can be read.
 */
if (example) {
  try {
    const parsed = parseCsv(example);
    text.value = example;
    exampleActive.value = true;
    table.value = parsed;
    types.value = inferColumnTypes(parsed);
    widths.value = autoColumnWidths(parsed);
  } catch {
    // A broken example is a meta bug, not a reason to fail the panel.
  }
}

function setText(value: string) {
  settingText = true;
  text.value = value;
  void nextTick(() => {
    settingText = false;
  });
}

watch(text, (value) => {
  if (exampleActive.value && value !== example) exampleActive.value = false;
  if (settingText) return;
  // An edit makes the box the source: it is no longer that file's bytes.
  smallFile.value = null;
  textEncoding.value = null;
  // Typing replaces a loaded file: whichever input was set last wins.
  if (sourceFile.value && value !== "") dropFile();
  clearTimeout(textTimer);
  textTimer = setTimeout(() => {
    reparse(true);
    scheduleFragment();
  }, 200);
});

watch([delimiterChoice, headerChoice, quoteChoice], () => {
  reparse(false);
  scheduleFragment();
});

watch(encodingChoice, () => {
  if (smallFile.value) void onFiles([smallFile.value]);
  else if (sourceFile.value) void load(sourceFile.value, false);
});

function dropFile() {
  sourceFile.value = null;
  smallFile.value = null;
  textEncoding.value = null;
  fileName.value = "";
  fileSize.value = 0;
}

async function onFiles(files: File[]) {
  const file = files[0];
  if (!file) return;
  clearTimeout(textTimer);
  exampleActive.value = false;
  fileName.value = file.name;
  fileSize.value = file.size;
  if (file.size <= EDITABLE_BYTES) {
    // Small enough to edit in place: it becomes the text box's content.
    // Decoded here rather than with file.text(), which assumes UTF-8 and
    // would turn a Windows-1252 export's accented letters into junk.
    sourceFile.value = null;
    try {
      const decoded = decodeBytes(new Uint8Array(await file.arrayBuffer()), forcedEncoding());
      smallFile.value = file;
      textEncoding.value = { encoding: decoded.encoding, bom: decoded.bom };
      setText(decoded.text);
    } catch (e) {
      parseSeq++;
      busy.value = false;
      smallFile.value = null;
      textEncoding.value = null;
      setText("");
      clearTable();
      error.value = toToolError(e);
      return;
    }
    reparse(false);
  } else {
    sourceFile.value = file;
    setText("");
    void load(file, false);
  }
  scheduleFragment();
}

function clearInput() {
  clearTimeout(textTimer);
  if (exampleActive.value) exampleDismissed = true;
  exampleActive.value = false;
  dropFile();
  setText("");
  reparse(false);
  scheduleFragment();
}

function loadExample() {
  if (!example) return;
  dropFile();
  exampleActive.value = true;
  setText(example);
  reparse(false);
}

/* ---------------------------------------------------------------- */
/* derived view                                                      */
/* ---------------------------------------------------------------- */

const visibleColumns = computed<number[]>(() => {
  const t = table.value;
  if (!t) return [];
  const out: number[] = [];
  for (let i = 0; i < t.columns.length; i++) if (!hidden.value.has(i)) out.push(i);
  return out;
});

const filteredOrder = computed<Uint32Array>(() => {
  const t = table.value;
  if (!t) return new Uint32Array(0);
  return filterRows(t.rows, t.columns.length, {
    search: search.value,
    columns: filters.value,
    searchColumns: visibleColumns.value,
  });
});

const displayOrder = computed<Uint32Array>(() => {
  const t = table.value;
  const s = sort.value;
  if (!t || !s) return filteredOrder.value;
  return sortOrder(
    t.rows,
    filteredOrder.value,
    s.column,
    s.direction,
    types.value[s.column] ?? "text",
  );
});

const matchCount = computed(() => {
  const t = table.value;
  if (!t || !search.value.trim()) return 0;
  return countMatches(t.rows, filteredOrder.value, visibleColumns.value, search.value);
});

const activeFilterCount = computed(
  () => Object.values(filters.value).filter((v) => v.trim() !== "").length,
);

const isFiltered = computed(() => search.value.trim() !== "" || activeFilterCount.value > 0);

const stats = computed<ColumnStats[]>(() => {
  const t = table.value;
  if (!t || !statsOpen.value) return [];
  return visibleColumns.value.map((c) =>
    columnStats(t.rows, filteredOrder.value, c, t.columns[c] ?? "", types.value[c] ?? "text"),
  );
});

function scheduleFilters() {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(() => {
    search.value = searchInput.value;
    filters.value = { ...filterInputs };
    scheduleFragment();
  }, 180);
}
watch(searchInput, scheduleFilters);
watch(filterInputs, scheduleFilters);

function clearFilters() {
  searchInput.value = "";
  for (const key of Object.keys(filterInputs)) delete filterInputs[Number(key)];
}

function toggleSort(column: number) {
  const s = sort.value;
  if (!s || s.column !== column) sort.value = { column, direction: "asc" };
  else if (s.direction === "asc") sort.value = { column, direction: "desc" };
  else sort.value = null;
  scheduleFragment();
}

function ariaSort(column: number): "none" | "ascending" | "descending" {
  const s = sort.value;
  if (!s || s.column !== column) return "none";
  return s.direction === "asc" ? "ascending" : "descending";
}

function setColumnVisible(column: number, visible: boolean) {
  const next = new Set(hidden.value);
  if (visible) next.delete(column);
  else next.add(column);
  // The last visible column cannot be hidden: an empty grid helps nobody.
  const t = table.value;
  if (t && next.size >= t.columns.length) return;
  hidden.value = next;
  scheduleFragment();
}

function showAllColumns() {
  hidden.value = new Set();
  scheduleFragment();
}

const TYPE_LABELS: Record<ColumnType, string> = {
  number: "123",
  date: "date",
  text: "abc",
  empty: "empty",
};
const TYPE_NAMES: Record<ColumnType, string> = {
  number: "Number",
  date: "Date",
  text: "Text",
  empty: "Empty",
};

/* ---------------------------------------------------------------- */
/* virtual scroll                                                    */
/* ---------------------------------------------------------------- */

const scroller = ref<HTMLElement>();
const scrollTop = ref(0);
const scrollLeft = ref(0);
const viewportHeight = ref(544);
/** Assumed until measured, and on the server: wide enough for a desktop panel. */
const DEFAULT_VIEWPORT_WIDTH = 1400;
const viewportWidth = ref(DEFAULT_VIEWPORT_WIDTH);
let resizeObserver: ResizeObserver | null = null;

const rowNumberWidth = computed(() => {
  const digits = String(table.value?.rows.length ?? 0).length;
  return Math.max(44, digits * 8 + 22);
});

/** Left edge of every visible column, measured from the end of the row numbers. */
const offsets = computed(() => columnOffsets(widths.value, visibleColumns.value));

const totalWidth = computed(
  () => rowNumberWidth.value + (offsets.value[visibleColumns.value.length] ?? 0),
);

/*
 * Columns are windowed the same way rows are. Without this a 300 column file
 * put 8,000 cells in the DOM and scrolled at a few frames per second. Cells
 * and headings are absolutely positioned from `offsets`, so only the columns
 * that overlap the viewport (plus a little overscan) exist at any moment.
 */
const colRange = computed(() =>
  visibleColumnWindow(
    offsets.value,
    scrollLeft.value,
    Math.max(0, viewportWidth.value - rowNumberWidth.value),
  ),
);

interface WindowColumn {
  /** Column index in the parsed table. */
  c: number;
  /** Position among the visible columns, for aria-colindex. */
  i: number;
  left: number;
  width: number;
}

const windowColumns = computed<WindowColumn[]>(() => {
  const cols = visibleColumns.value;
  const { start, end } = colRange.value;
  const out: WindowColumn[] = [];
  for (let i = start; i < end; i++) {
    const c = cols[i] as number;
    out.push({
      c,
      i,
      left: rowNumberWidth.value + (offsets.value[i] ?? 0),
      width: widths.value[c] ?? MIN_COLUMN_WIDTH,
    });
  }
  return out;
});

/** Widens the columns to fill the panel when the table is narrower than it. */
function fitWidths() {
  const el = scroller.value;
  if (!el || !table.value) return;
  const available = el.clientWidth - rowNumberWidth.value - 1;
  if (available <= 0) return;
  widths.value = distributeSpareWidth(widths.value, visibleColumns.value, available);
}

const stickyTop = computed(() => HEADER_H + (filtersOpen.value ? FILTER_H : 0));

const windowRange = computed(() =>
  visibleWindow(
    scrollTop.value,
    Math.max(0, viewportHeight.value - stickyTop.value),
    ROW_H,
    displayOrder.value.length,
  ),
);

interface WindowRow {
  /** Position in the displayed order. */
  p: number;
  /** Index into the parsed rows: the row's place in the file. */
  r: number;
  cells: string[];
}

const windowRows = computed<WindowRow[]>(() => {
  const t = table.value;
  if (!t) return [];
  const order = displayOrder.value;
  const { start, end } = windowRange.value;
  const out: WindowRow[] = [];
  for (let p = start; p < end; p++) {
    const r = order[p] as number;
    out.push({ p, r, cells: t.rows[r] ?? [] });
  }
  return out;
});

function onScroll() {
  const el = scroller.value;
  if (!el) return;
  scrollTop.value = el.scrollTop;
  scrollLeft.value = el.scrollLeft;
}

watch(scroller, (el) => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (!el) return;
  viewportHeight.value = el.clientHeight || 544;
  viewportWidth.value = el.clientWidth || DEFAULT_VIEWPORT_WIDTH;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      viewportHeight.value = el.clientHeight || 544;
      viewportWidth.value = el.clientWidth || DEFAULT_VIEWPORT_WIDTH;
    });
    resizeObserver.observe(el);
  }
});

// A shorter result set can leave the scroll position past its end.
watch(displayOrder, () => {
  void nextTick(onScroll);
  const a = active.value;
  if (a && a.p >= displayOrder.value.length) active.value = null;
});

function cellText(raw: string | undefined): string {
  const value = raw ?? "";
  return value.length > CELL_CAP ? `${value.slice(0, CELL_CAP)}...` : value;
}

function cellSegments(raw: string | undefined): TextSegment[] {
  return highlightSegments(cellText(raw), search.value);
}

/* ---------------------------------------------------------------- */
/* cells: copy and keyboard                                          */
/* ---------------------------------------------------------------- */

async function copyCell(p: number, c: number) {
  const t = table.value;
  if (!t) return;
  const r = displayOrder.value[p];
  if (r === undefined) return;
  const value = t.rows[r]?.[c] ?? "";
  const ok = await copyText(value, "Cell copied");
  if (!ok) return;
  copiedKey.value = `${p}:${c}`;
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    copiedKey.value = null;
  }, 900);
}

function onBodyClick(event: MouseEvent) {
  const cell = (event.target as HTMLElement).closest<HTMLElement>("[data-c]");
  if (!cell) return;
  const p = Number(cell.dataset.p);
  const c = Number(cell.dataset.c);
  active.value = { p, c };
  // A drag that selected text is a selection, not a click to copy.
  const selection = cell.ownerDocument.defaultView?.getSelection();
  if (selection && !selection.isCollapsed) return;
  void copyCell(p, c);
}

function ensureVisible(p: number, c: number) {
  const el = scroller.value;
  if (!el) return;
  const top = p * ROW_H;
  const viewTop = el.scrollTop;
  const viewBottom = viewTop + el.clientHeight - stickyTop.value;
  if (top < viewTop) el.scrollTop = top;
  else if (top + ROW_H > viewBottom)
    el.scrollTop = top + ROW_H - (el.clientHeight - stickyTop.value);

  ensureColumnVisible(c);
  // Read the new position now instead of waiting for the scroll event, so
  // the row and column windows already include the cell on the next render.
  onScroll();
}

function ensureColumnVisible(c: number) {
  const el = scroller.value;
  if (!el) return;
  const index = visibleColumns.value.indexOf(c);
  if (index === -1) return;
  const left = offsets.value[index] ?? 0;
  const width = widths.value[c] ?? MIN_COLUMN_WIDTH;
  const viewLeft = el.scrollLeft;
  const viewRight = viewLeft + el.clientWidth - rowNumberWidth.value;
  if (left < viewLeft) el.scrollLeft = left;
  else if (left + width > viewRight) {
    el.scrollLeft = left + width - (el.clientWidth - rowNumberWidth.value);
  }
}

/* ---------------------------------------------------------------- */
/* headings: one tab stop, arrow keys between them                   */
/* ---------------------------------------------------------------- */

/**
 * The heading row is a single tab stop with a roving tabindex. Two stops per
 * column (the sort button and the resize handle) meant 16 presses of Tab to
 * get past the eight column example, and 100 for a fifty column file. Arrow
 * keys move between headings, and Alt plus an arrow key resizes the focused
 * column, which is what the separator's own tab stop used to be for.
 */
const headFocus = ref<number | null>(null);

function headTabindex(c: number): 0 | -1 {
  const cols = windowColumns.value;
  const wanted = headFocus.value;
  const target = cols.some((col) => col.c === wanted) ? wanted : cols[0]?.c;
  return c === target ? 0 : -1;
}

function focusHeading(c: number) {
  headFocus.value = c;
  ensureColumnVisible(c);
  onScroll();
  void nextTick(() => {
    scroller.value?.querySelector<HTMLElement>(`[data-head="${c}"]`)?.focus();
  });
}

function onHeadingKey(event: KeyboardEvent, c: number) {
  const cols = visibleColumns.value;
  const index = cols.indexOf(c);
  if (index === -1) return;
  if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    onResizeKey(event, c);
    return;
  }
  let next: number;
  if (event.key === "ArrowLeft") next = Math.max(0, index - 1);
  else if (event.key === "ArrowRight") next = Math.min(cols.length - 1, index + 1);
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = cols.length - 1;
  else return;
  event.preventDefault();
  event.stopPropagation();
  if (next !== index) focusHeading(cols[next] as number);
}

function onGridKeydown(event: KeyboardEvent) {
  // Keys typed into a header button, a filter box, or a resize handle belong
  // to that control, not to cell navigation.
  if (event.target !== scroller.value) return;
  const total = displayOrder.value.length;
  const cols = visibleColumns.value;
  if (total === 0 || cols.length === 0) return;

  const current = active.value;
  let p = current?.p ?? 0;
  let ci = current ? Math.max(0, cols.indexOf(current.c)) : 0;
  const page = Math.max(1, Math.floor((viewportHeight.value - stickyTop.value) / ROW_H) - 1);

  switch (event.key) {
    case "ArrowDown":
      p = current ? Math.min(total - 1, p + 1) : 0;
      break;
    case "ArrowUp":
      p = Math.max(0, p - 1);
      break;
    case "ArrowRight":
      ci = current ? Math.min(cols.length - 1, ci + 1) : 0;
      break;
    case "ArrowLeft":
      ci = Math.max(0, ci - 1);
      break;
    case "PageDown":
      p = Math.min(total - 1, p + page);
      break;
    case "PageUp":
      p = Math.max(0, p - page);
      break;
    case "Home":
      if (event.ctrlKey || event.metaKey) p = 0;
      ci = 0;
      break;
    case "End":
      if (event.ctrlKey || event.metaKey) p = total - 1;
      ci = cols.length - 1;
      break;
    case "Enter":
      if (current) void copyCell(current.p, current.c);
      event.preventDefault();
      return;
    case "c":
    case "C":
      if ((event.ctrlKey || event.metaKey) && current) {
        void copyCell(current.p, current.c);
        event.preventDefault();
      }
      return;
    default:
      return;
  }
  event.preventDefault();
  const c = cols[ci] as number;
  active.value = { p, c };
  ensureVisible(p, c);
}

const activeDescendant = computed(() => {
  const a = active.value;
  if (!a) return undefined;
  const { start, end } = windowRange.value;
  const drawn = a.p >= start && a.p < end && windowColumns.value.some((col) => col.c === a.c);
  return drawn ? `csv-cell-${a.p}-${a.c}` : undefined;
});

/* ---------------------------------------------------------------- */
/* column resize                                                     */
/* ---------------------------------------------------------------- */

let resizing: { column: number; startX: number; startWidth: number } | null = null;

function setWidth(column: number, width: number) {
  const next = [...widths.value];
  next[column] = Math.round(Math.min(1200, Math.max(MIN_COLUMN_WIDTH, width)));
  widths.value = next;
}

function onResizeDown(event: PointerEvent, column: number) {
  event.preventDefault();
  event.stopPropagation();
  resizing = {
    column,
    startX: event.clientX,
    startWidth: widths.value[column] ?? MIN_COLUMN_WIDTH,
  };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function onResizeMove(event: PointerEvent) {
  if (!resizing) return;
  setWidth(resizing.column, resizing.startWidth + event.clientX - resizing.startX);
}

function onResizeUp(event: PointerEvent) {
  if (!resizing) return;
  resizing = null;
  (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
}

function onResizeKey(event: KeyboardEvent, column: number) {
  const step = event.shiftKey ? 48 : 16;
  const current = widths.value[column] ?? MIN_COLUMN_WIDTH;
  if (event.key === "ArrowLeft") setWidth(column, current - step);
  else if (event.key === "ArrowRight") setWidth(column, current + step);
  else return;
  event.preventDefault();
  event.stopPropagation();
}

/** Double-click a handle: back to the width the content suggested. */
function autoFit(column: number) {
  const t = table.value;
  if (!t) return;
  const auto = autoColumnWidths(t)[column];
  if (auto !== undefined) setWidth(column, auto);
}

/* ---------------------------------------------------------------- */
/* export                                                            */
/* ---------------------------------------------------------------- */

function exportText(): string {
  const t = table.value;
  if (!t) return "";
  return exportView(
    {
      columns: t.columns,
      rows: t.rows,
      order: displayOrder.value,
      visible: visibleColumns.value,
      // JSON keys and a Markdown header need names either way; a delimited
      // export of a headerless file stays headerless.
      header: t.dialect.header || exportFormat.value === "markdown",
      types: types.value,
    },
    exportFormat.value,
  );
}

function download() {
  const format = EXPORT_FORMATS[exportFormat.value];
  downloadText(exportText(), `${baseName()}.${format.ext}`, format.mime);
}

/* ---------------------------------------------------------------- */
/* reports                                                           */
/* ---------------------------------------------------------------- */

const detectedLine = computed(() => {
  const t = table.value;
  if (!t) return "";
  const parts = [
    `${DELIMITER_LABELS[t.dialect.delimiter].toLowerCase()} delimiter`,
    t.dialect.quote === "'" ? "single quotes" : "double quotes",
    t.dialect.header ? "first row is a header" : "no header row",
    hadBom.value
      ? `${ENCODING_LABELS[encoding.value]} with a byte order mark`
      : ENCODING_LABELS[encoding.value],
  ];
  return parts.join(", ");
});

/** One string, so no template whitespace can land before a comma. */
const statusLine = computed(() => {
  const t = table.value;
  if (!t) return "";
  const rows = isFiltered.value
    ? `${displayOrder.value.length.toLocaleString("en-US")} of ${count(t.rows.length, "row", "rows")}`
    : count(t.rows.length, "row", "rows");
  let line = `${rows} x ${count(t.columns.length, "column", "columns")}`;
  if (hidden.value.size > 0) line += ` (${visibleColumns.value.length} shown)`;
  if (search.value.trim()) {
    line += `, ${count(matchCount.value, "matching cell", "matching cells")}`;
  }
  return line;
});

/* ---------------------------------------------------------------- */
/* column chooser                                                    */
/* ---------------------------------------------------------------- */

const columnQuery = ref("");
/** The chooser grows a search box once the list is too long to scan. */
const CHOOSER_SEARCH_AT = 12;

const chooserColumns = computed<{ i: number; name: string }[]>(() => {
  const t = table.value;
  if (!t) return [];
  const needle = columnQuery.value.trim().toLowerCase();
  const out: { i: number; name: string }[] = [];
  t.columns.forEach((name, i) => {
    if (!needle || name.toLowerCase().includes(needle)) out.push({ i, name });
  });
  return out;
});

const raggedMessage = computed(() => {
  const t = table.value;
  if (!t || t.raggedTotal === 0) return "";
  const listed = t.ragged
    .slice(0, 8)
    .map((r) => `row ${r.row.toLocaleString("en-US")} has ${r.fields}`)
    .join(", ");
  const more = t.raggedTotal > 8 ? `, and ${(t.raggedTotal - 8).toLocaleString("en-US")} more` : "";
  return `The first row has ${count(t.expectedFields, "field", "fields")}, but ${listed}${more}. Short rows show empty cells and long rows get extra columns.`;
});

const warningMessage = computed(() => {
  const t = table.value;
  if (!t || t.warnings.length === 0) return "";
  return t.warnings
    .slice(0, 5)
    .map((w) => (w.row ? `Row ${w.row.toLocaleString("en-US")}: ${w.message}` : w.message))
    .join(". ");
});

/* ---------------------------------------------------------------- */
/* URL fragment                                                      */
/* ---------------------------------------------------------------- */

function syncFragment() {
  // An untouched example is the panel's suggestion, not the visitor's state.
  if (exampleActive.value) return;
  const t = table.value;
  const opts: Record<string, string> = {};
  if (headerChoice.value !== "auto") opts.h = headerChoice.value;
  if (delimiterChoice.value !== "auto") opts.d = delimiterChoice.value;
  if (quoteChoice.value !== "auto") opts.qc = quoteChoice.value;
  if (search.value.trim()) opts.q = search.value;
  if (t) {
    const s = sort.value;
    if (s) {
      const name = t.columns[s.column] ?? "";
      if (name) opts.sort = s.direction === "desc" ? `-${name}` : name;
    }
    const named: Record<string, string> = {};
    for (const [key, value] of Object.entries(filters.value)) {
      const name = t.columns[Number(key)];
      if (name && value.trim()) named[name] = value;
    }
    if (Object.keys(named).length > 0) opts.cf = JSON.stringify(named);
    if (hidden.value.size > 0) {
      opts.hide = JSON.stringify([...hidden.value].map((i) => t.columns[i] ?? ""));
    }
  }
  if (statsOpen.value) opts.view = "stats";
  if (filtersOpen.value) opts.fo = "1";
  if (exportFormat.value !== "csv") opts.fmt = exportFormat.value;
  // writeFragment drops an input past its own size cap; a loaded file is
  // never shareable state, so it is simply not written.
  writeFragment({ input: sourceFile.value ? undefined : text.value, opts });
}

function scheduleFragment() {
  clearTimeout(fragmentTimer);
  fragmentTimer = setTimeout(syncFragment, 250);
}

watch([statsOpen, filtersOpen, exportFormat], scheduleFragment);

function parseJson<T>(raw: string | undefined, guard: (value: unknown) => value is T): T | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return guard(value) ? value : null;
  } catch {
    return null;
  }
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((v) => typeof v === "string")
  );
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

onMounted(() => {
  const frag = readFragment();
  const o = frag.opts;

  // Links made by the old text-only viewer always wrote header=true or
  // header=false. True was its default and detection reaches the same answer,
  // so only an explicit false is honored from them. This panel writes its own
  // h key, and only when the visitor forced a choice.
  if (o.h === "yes" || o.h === "no") headerChoice.value = o.h;
  else if (o.header === "false") headerChoice.value = "no";
  if (o.d === "comma" || o.d === "tab" || o.d === "semicolon" || o.d === "pipe") {
    delimiterChoice.value = o.d;
  }
  if (o.qc === "double" || o.qc === "single") quoteChoice.value = o.qc;
  if (o.view === "stats") statsOpen.value = true;
  if (o.fo === "1") filtersOpen.value = true;
  if (o.fmt === "tsv" || o.fmt === "json" || o.fmt === "markdown") exportFormat.value = o.fmt;

  const named = parseJson(o.cf, isStringRecord) ?? {};
  // The legacy single condition, e.g. filter=status=active.
  const legacy = o.filter ? splitLegacyFilter(o.filter) : null;
  if (legacy && named[legacy.column] === undefined) named[legacy.column] = legacy.filter;
  const hasFragmentInput = frag.input !== undefined && frag.input !== "";
  if (hasFragmentInput) {
    // A shared link always wins over the example that setup pre-rendered.
    pendingView = {
      q: o.q || undefined,
      sort: o.sort || undefined,
      filters: named,
      hide: parseJson(o.hide, isStringArray) ?? undefined,
    };
    setText(frag.input as string);
    reparse(false);
  } else if (exampleActive.value && exampleDismissed) {
    // Cleared earlier in this visit: do not hand the example back.
    clearInput();
  } else {
    void nextTick(fitWidths);
  }
});

onBeforeUnmount(() => {
  disposed = true;
  clearTimeout(textTimer);
  clearTimeout(filterTimer);
  clearTimeout(fragmentTimer);
  clearTimeout(copyTimer);
  resizeObserver?.disconnect();
});
</script>

<template>
  <div class="flex flex-col gap-4 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <!--
      Input well. Same shape as the generic shell's: a non interactive FileDrop
      wrapping a textarea, so drop, paste and the carried-file chip all work and
      the only tab stops are real controls.
    -->
    <FileDrop
      bare
      :interactive="false"
      accept=".csv,.tsv,.tab,.txt,.psv,text/csv,text/tab-separated-values,text/plain"
      class="rounded-[10px] focus-within:ring-3 focus-within:ring-ring/50"
      @files="onFiles"
    >
      <template #default="{ open }">
        <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2" @click.stop>
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
              >Input</span
            >
            <span
              v-if="exampleActive"
              class="inline-flex max-w-full items-center gap-1.5 rounded-[8px] border bg-card py-1 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
            >
              <Sparkles class="size-3.5 shrink-0 text-muted-foreground" />
              <span class="truncate font-medium">Example data</span>
              <button
                type="button"
                aria-label="Clear example"
                class="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                @click="clearInput"
              >
                <X class="size-3.5" />
              </button>
            </span>
            <span
              v-else-if="fileName"
              class="inline-flex max-w-full items-center gap-2 rounded-full border bg-card py-1 pr-1 pl-3 text-xs shadow-[var(--sh-sm)]"
            >
              <span class="truncate font-medium">{{ fileName }}</span>
              <span class="shrink-0 text-muted-foreground">{{ formatBytes(fileSize) }}</span>
              <button
                type="button"
                aria-label="Remove file"
                class="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                @click="clearInput"
              >
                <X class="size-3.5" />
              </button>
            </span>
          </div>
          <div class="flex items-center gap-1">
            <Button variant="ghost" size="sm" @click="open">Open file…</Button>
          </div>
        </div>

        <p v-if="sourceFile" class="px-3 py-3 text-xs text-muted-foreground" @click.stop>
          This file is too large to edit in the box, so it is read straight from disk. Type or paste
          here to replace it.
        </p>
        <Textarea
          v-model="text"
          :placeholder="
            sourceFile
              ? 'Paste CSV or TSV here to replace the file…'
              : 'Paste CSV or TSV here, or drop a file…'
          "
          aria-label="CSV input"
          spellcheck="false"
          class="max-h-44 overflow-y-auto border-0 bg-transparent font-mono text-sm whitespace-pre shadow-none focus-visible:ring-0 dark:bg-transparent"
          :class="sourceFile ? 'min-h-10' : 'min-h-24'"
        />
      </template>
    </FileDrop>

    <ProgressBar
      v-if="busy && progress"
      :value="progress.percent"
      label="Reading the file"
      :detail="count(progress.rows, 'row', 'rows')"
    />

    <ErrorBanner v-if="error" :message="error.message" :hint="error.fix" />

    <template v-if="table">
      <!-- Detected dialect and its overrides -->
      <div class="flex flex-col gap-3 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]">
        <p class="text-xs text-muted-foreground">
          <span class="font-medium text-foreground">Detected:</span> {{ detectedLine }}.
        </p>
        <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs text-muted-foreground">Delimiter</span>
            <Segmented
              :model-value="delimiterChoice"
              :options="DELIMITER_OPTIONS"
              label="Delimiter"
              size="sm"
              @update:model-value="setDelimiterChoice"
            />
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs text-muted-foreground">Header row</span>
            <Segmented
              :model-value="headerChoice"
              :options="HEADER_OPTIONS"
              label="Header row"
              size="sm"
              @update:model-value="setHeaderChoice"
            />
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs text-muted-foreground">Quote</span>
            <Segmented
              :model-value="quoteChoice"
              :options="QUOTE_OPTIONS"
              label="Quote character"
              size="sm"
              @update:model-value="setQuoteChoice"
            />
          </div>
          <div v-if="sourceFile || smallFile" class="flex flex-wrap items-center gap-2">
            <span class="text-xs text-muted-foreground">Encoding</span>
            <Segmented
              :model-value="encodingChoice"
              :options="ENCODING_OPTIONS"
              label="Text encoding"
              size="sm"
              @update:model-value="setEncodingChoice"
            />
          </div>
        </div>
      </div>

      <ErrorBanner
        v-if="raggedMessage"
        variant="warning"
        :title="`${count(table.raggedTotal, 'row has', 'rows have')} a different field count`"
        :message="raggedMessage"
      />
      <ErrorBanner
        v-if="warningMessage"
        variant="warning"
        :title="`${count(table.warnings.length, 'parse warning', 'parse warnings')}`"
        :message="warningMessage"
        hint="A quoted field needs a closing quote, and a quote inside a quoted field is written twice."
      />

      <!-- Toolbar -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <div class="relative">
            <Search
              class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              v-model="searchInput"
              type="search"
              placeholder="Search all cells"
              aria-label="Search all cells"
              class="h-8 w-48 pl-8 text-sm sm:w-56"
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            :aria-expanded="filtersOpen"
            aria-controls="csv-filter-row"
            @click="filtersOpen = !filtersOpen"
          >
            <Filter class="size-3.5" />
            Filters
            <span v-if="activeFilterCount > 0" class="tabular-nums">({{ activeFilterCount }})</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            :aria-expanded="columnsOpen"
            aria-controls="csv-columns"
            @click="columnsOpen = !columnsOpen"
          >
            <Columns3 class="size-3.5" />
            Columns
            <span v-if="hidden.size > 0" class="tabular-nums"
              >({{ visibleColumns.length }}/{{ table.columns.length }})</span
            >
          </Button>
          <Button
            variant="outline"
            size="sm"
            :aria-expanded="statsOpen"
            aria-controls="csv-stats"
            @click="statsOpen = !statsOpen"
          >
            <BarChart3 class="size-3.5" />
            Stats
          </Button>
          <Button v-if="isFiltered" variant="ghost" size="sm" @click="clearFilters">
            <X class="size-3.5" />
            Clear filters
          </Button>
        </div>

        <div class="text-xs text-muted-foreground tabular-nums" role="status" aria-live="polite">
          {{ statusLine }}
        </div>
      </div>

      <!-- Column chooser -->
      <div
        v-if="columnsOpen"
        id="csv-columns"
        class="flex flex-col gap-2 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
            >Columns shown</span
          >
          <Button variant="ghost" size="sm" :disabled="hidden.size === 0" @click="showAllColumns">
            Show all
          </Button>
        </div>
        <Input
          v-if="table.columns.length > CHOOSER_SEARCH_AT"
          v-model="columnQuery"
          type="search"
          placeholder="Find a column"
          aria-label="Find a column"
          class="h-8 w-full bg-card text-sm sm:w-64"
        />
        <p class="text-xs text-muted-foreground">
          At least one column stays visible, so the last one cannot be unchecked.
        </p>
        <div class="flex max-h-40 flex-wrap gap-x-4 gap-y-2 overflow-y-auto">
          <p v-if="chooserColumns.length === 0" class="text-xs text-muted-foreground">
            No column name contains that text.
          </p>
          <div
            v-for="{ i, name } in chooserColumns"
            :key="`pick-${i}`"
            class="flex items-center gap-2"
          >
            <Checkbox
              :id="`csv-col-${i}`"
              :model-value="!hidden.has(i)"
              @update:model-value="(v) => setColumnVisible(i, Boolean(v))"
            />
            <Label :for="`csv-col-${i}`" class="max-w-[14rem] truncate font-mono text-xs">{{
              name
            }}</Label>
          </div>
        </div>
      </div>

      <!-- Grid -->
      <div
        ref="scroller"
        role="grid"
        tabindex="0"
        aria-label="CSV data"
        :aria-rowcount="displayOrder.length + 1"
        :aria-colcount="visibleColumns.length + 1"
        :aria-activedescendant="activeDescendant"
        class="csv-grid relative max-h-[34rem] overflow-auto overscroll-contain rounded-[10px] bg-secondary shadow-[var(--sh-inset)] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        @scroll.passive="onScroll"
        @keydown="onGridKeydown"
      >
        <div :style="{ width: `${totalWidth}px`, minWidth: '100%' }">
          <!-- Header -->
          <div
            role="row"
            aria-rowindex="1"
            class="sticky top-0 z-20 flex border-b bg-secondary text-xs text-muted-foreground"
            :style="{ height: `${HEADER_H}px` }"
          >
            <div
              role="columnheader"
              class="sticky left-0 z-30 flex shrink-0 items-center justify-end border-r bg-secondary px-2 font-medium"
              :style="{ width: `${rowNumberWidth}px` }"
            >
              #
            </div>
            <div
              v-for="{ c, i, left, width } in windowColumns"
              :key="`head-${c}`"
              role="columnheader"
              :aria-colindex="i + 2"
              :aria-sort="ariaSort(c)"
              class="absolute top-0 flex h-full items-center border-r border-border/60"
              :style="{ left: `${left}px`, width: `${width}px` }"
            >
              <button
                type="button"
                :data-head="c"
                :tabindex="headTabindex(c)"
                class="flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-left outline-none hover:bg-card focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
                :title="`${table.columns[c]} (${TYPE_NAMES[types[c] ?? 'text']}). Click to sort.`"
                @click="toggleSort(c)"
                @focus="headFocus = c"
                @keydown="onHeadingKey($event, c)"
              >
                <span
                  class="shrink-0 rounded-[4px] bg-card px-1 font-mono text-[10px] leading-4 text-muted-foreground"
                  aria-hidden="true"
                  >{{ TYPE_LABELS[types[c] ?? "text"] }}</span
                >
                <span class="truncate font-medium text-foreground">{{ table.columns[c] }}</span>
                <ArrowUp
                  v-if="sort?.column === c && sort.direction === 'asc'"
                  class="size-3 shrink-0 text-foreground"
                />
                <ArrowDown v-else-if="sort?.column === c" class="size-3 shrink-0 text-foreground" />
                <ArrowUpDown v-else class="size-3 shrink-0 opacity-40" />
              </button>
              <span
                role="separator"
                aria-orientation="vertical"
                tabindex="-1"
                :aria-label="`Resize column ${table.columns[c]}`"
                :aria-valuenow="widths[c] ?? MIN_COLUMN_WIDTH"
                :aria-valuemin="MIN_COLUMN_WIDTH"
                aria-valuemax="1200"
                class="csv-resize absolute top-0 right-0 z-10 h-full w-2 cursor-col-resize touch-none outline-none"
                @pointerdown="onResizeDown($event, c)"
                @pointermove="onResizeMove"
                @pointerup="onResizeUp"
                @pointercancel="onResizeUp"
                @dblclick.stop="autoFit(c)"
                @keydown="onResizeKey($event, c)"
              />
            </div>
          </div>

          <!-- Per-column filters -->
          <div
            v-if="filtersOpen"
            id="csv-filter-row"
            role="row"
            class="sticky z-20 flex border-b bg-secondary"
            :style="{ top: `${HEADER_H}px`, height: `${FILTER_H}px` }"
          >
            <div
              class="sticky left-0 z-30 flex shrink-0 items-center justify-end border-r bg-secondary px-2"
              :style="{ width: `${rowNumberWidth}px` }"
            >
              <Filter class="size-3 text-muted-foreground" aria-hidden="true" />
            </div>
            <div
              v-for="{ c, left, width } in windowColumns"
              :key="`filter-${c}`"
              role="gridcell"
              class="absolute top-0 flex h-full items-center border-r border-border/60 px-1"
              :style="{ left: `${left}px`, width: `${width}px` }"
            >
              <input
                v-model="filterInputs[c]"
                type="text"
                spellcheck="false"
                autocomplete="off"
                :aria-label="`Filter ${table.columns[c]}`"
                :placeholder="types[c] === 'number' ? '>10' : 'contains'"
                class="h-6 w-full min-w-0 rounded-[6px] border border-input bg-card px-1.5 font-mono text-xs outline-none placeholder:text-muted-foreground/60 focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </div>
          </div>

          <!-- Body: only the rows in view are in the DOM -->
          <div
            class="relative"
            :style="{ height: `${displayOrder.length * ROW_H}px` }"
            @click="onBodyClick"
          >
            <div
              v-for="row in windowRows"
              :key="row.p"
              role="row"
              :aria-rowindex="row.p + 2"
              class="csv-row absolute left-0 flex w-full"
              :style="{ transform: `translateY(${row.p * ROW_H}px)`, height: `${ROW_H}px` }"
            >
              <div
                role="rowheader"
                class="sticky left-0 z-10 flex shrink-0 items-center justify-end border-r bg-secondary px-2 font-mono text-[11px] text-muted-foreground tabular-nums"
                :style="{ width: `${rowNumberWidth}px` }"
              >
                {{ row.r + 1 }}
              </div>
              <div
                v-for="{ c, i, left, width } in windowColumns"
                :id="`csv-cell-${row.p}-${c}`"
                :key="c"
                role="gridcell"
                :aria-colindex="i + 2"
                :data-p="row.p"
                :data-c="c"
                class="csv-cell absolute top-0 h-full cursor-pointer truncate border-r border-border/40 px-2 font-mono text-xs"
                :class="[
                  types[c] === 'number' ? 'text-right tabular-nums' : '',
                  copiedKey === `${row.p}:${c}` ? 'text-[var(--positive)]' : '',
                  active && active.p === row.p && active.c === c ? 'csv-active' : '',
                ]"
                :style="{ left: `${left}px`, width: `${width}px`, lineHeight: `${ROW_H}px` }"
              >
                <template v-if="search.trim()">
                  <template v-for="(seg, si) in cellSegments(row.cells[c])" :key="si">
                    <mark v-if="seg.match" class="csv-mark">{{ seg.text }}</mark>
                    <template v-else>{{ seg.text }}</template>
                  </template>
                </template>
                <template v-else>{{ cellText(row.cells[c]) }}</template>
              </div>
            </div>
          </div>

          <p
            v-if="displayOrder.length === 0"
            class="sticky left-0 px-3 py-6 text-center text-sm text-muted-foreground"
          >
            {{
              table.rows.length === 0
                ? "This file has a header row and no data rows."
                : "No rows match the search and filters."
            }}
          </p>
        </div>
      </div>

      <p class="text-xs text-muted-foreground">
        Click a cell to copy its full value. Click a column heading to sort, again to reverse, and a
        third time for the file's own order. Drag the edge of a heading to resize it. A filter box
        matches text it contains, or takes an operator: =paid, !=paid, &gt;100, &lt;=2024-06-30.
        With the grid focused, the arrow keys move between cells and Enter copies. With a heading
        focused, the left and right arrow keys move between headings, and Alt with an arrow key
        resizes that column.
      </p>

      <!-- Column statistics -->
      <div
        v-if="statsOpen"
        id="csv-stats"
        class="overflow-x-auto rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
      >
        <table class="w-full border-collapse text-xs">
          <caption class="px-3 pt-2 text-left text-xs text-muted-foreground">
            Column statistics over
            {{
              isFiltered ? "the rows that pass the filters" : "every row"
            }}
          </caption>
          <thead>
            <tr class="text-left text-muted-foreground">
              <th scope="col" class="px-3 py-2 font-medium">Column</th>
              <th scope="col" class="px-3 py-2 font-medium">Type</th>
              <th scope="col" class="px-3 py-2 text-right font-medium">Filled</th>
              <th scope="col" class="px-3 py-2 text-right font-medium">Empty</th>
              <th scope="col" class="px-3 py-2 text-right font-medium">Unique</th>
              <th scope="col" class="px-3 py-2 font-medium">Min</th>
              <th scope="col" class="px-3 py-2 font-medium">Max</th>
              <th scope="col" class="px-3 py-2 text-right font-medium">Mean</th>
              <th scope="col" class="px-3 py-2 text-right font-medium">Sum</th>
              <th scope="col" class="px-3 py-2 font-medium">Most common</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border/60 font-mono">
            <tr v-for="(s, i) in stats" :key="`stat-${i}`">
              <th scope="row" class="max-w-[14rem] truncate px-3 py-1.5 text-left font-medium">
                {{ s.name }}
              </th>
              <td class="px-3 py-1.5 font-sans text-muted-foreground">{{ TYPE_NAMES[s.type] }}</td>
              <td class="px-3 py-1.5 text-right tabular-nums">
                {{ s.filled.toLocaleString("en-US") }}
              </td>
              <td class="px-3 py-1.5 text-right tabular-nums">
                {{ s.empty.toLocaleString("en-US") }}
              </td>
              <td class="px-3 py-1.5 text-right tabular-nums">
                {{ s.unique.toLocaleString("en-US") }}
              </td>
              <td class="max-w-[10rem] truncate px-3 py-1.5">{{ s.min ?? "" }}</td>
              <td class="max-w-[10rem] truncate px-3 py-1.5">{{ s.max ?? "" }}</td>
              <td class="px-3 py-1.5 text-right tabular-nums">
                {{ s.mean === undefined ? "" : formatStatNumber(s.mean) }}
              </td>
              <td class="px-3 py-1.5 text-right tabular-nums">
                {{ s.sum === undefined ? "" : formatStatNumber(s.sum) }}
              </td>
              <td class="max-w-[14rem] truncate px-3 py-1.5">
                <template v-if="s.top !== undefined">
                  {{ s.top }}
                  <span class="text-muted-foreground"
                    >({{ s.topCount?.toLocaleString("en-US") }})</span
                  >
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Export -->
      <div
        class="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]"
      >
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
            >Export</span
          >
          <Segmented
            :model-value="exportFormat"
            :options="FORMAT_OPTIONS"
            label="Export format"
            size="sm"
            @update:model-value="setExportFormat"
          />
          <span class="text-xs text-muted-foreground tabular-nums">
            {{ count(displayOrder.length, "row", "rows") }} x
            {{ count(visibleColumns.length, "column", "columns") }}, as shown
          </span>
        </div>
        <div class="flex items-center gap-2">
          <CopyButton
            variant="outline"
            :disabled="displayOrder.length === 0"
            :get-text="exportText"
            label="Copy"
            :toast-title="`${EXPORT_FORMATS[exportFormat].label} copied`"
          />
          <Button size="sm" :disabled="displayOrder.length === 0" @click="download">
            <Download class="size-3.5" />
            Download .{{ EXPORT_FORMATS[exportFormat].ext }}
          </Button>
        </div>
      </div>
    </template>

    <EmptyState
      v-else-if="!error && !busy"
      title="No table yet"
      hint="Paste CSV or TSV above, or drop a file. Comma, tab, semicolon and pipe delimiters are detected for you."
      icon="Table2"
    >
      <template v-if="example" #actions>
        <Button variant="outline" size="sm" @click="loadExample">
          <Sparkles class="size-4" />
          Try a sample
        </Button>
      </template>
    </EmptyState>
  </div>
</template>

<style scoped>
.csv-row:hover .csv-cell {
  background: color-mix(in srgb, var(--card) 70%, transparent);
}
.csv-cell.csv-active {
  outline: 2px solid var(--ring);
  outline-offset: -2px;
  border-radius: 4px;
}
.csv-mark {
  background: color-mix(in srgb, var(--primary) 28%, transparent);
  color: inherit;
  border-radius: 3px;
}
.csv-resize::after {
  content: "";
  position: absolute;
  top: 20%;
  right: 0;
  height: 60%;
  width: 2px;
  border-radius: 1px;
  background: transparent;
  transition: background-color 120ms ease-out;
}
.csv-resize:hover::after,
.csv-resize:focus-visible::after {
  background: var(--ring);
}
@media (prefers-reduced-motion: reduce) {
  .csv-resize::after {
    transition: none;
  }
}
</style>

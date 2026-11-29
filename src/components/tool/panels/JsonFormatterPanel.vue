<script lang="ts">
/**
 * Set once the visitor clears the worked example. Module scope on purpose: the
 * island remounts on every view transition, and re-filling a box someone just
 * emptied is the most annoying thing an example could do. Nothing is stored.
 */
let exampleDismissed = false;
</script>

<script setup lang="ts">
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type Ref,
} from "vue";
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardPaste,
  Download,
  Search,
  Sparkles,
  Undo2,
  Wrench,
  X,
} from "@lucide/vue";
import { ToolError, type SelectOptionSpec, type ToolMeta } from "@/tools/types";
import {
  formatLossless,
  parseDocument,
  readLossless,
  repairJson,
  run,
  type JsonSyntaxError,
  type JsonToolsMode,
  type RepairChange,
} from "@/tools/json-formatter/index";
import { layoutRows, tokenizeLine, type TokenType } from "@/tools/json-formatter/tokenize";
import {
  ancestorIds,
  buildRows,
  collectExpandable,
  jsonStats,
  searchTree,
  toJsonPath,
  type JsonStats,
  type JsonType,
  type TreeRow,
} from "@/tools/json-formatter/tree";
import { describeFidelity, inspectLossless } from "@/tools/json-formatter/lossless";
import { readFragment, writeFragment } from "@/lib/fragment";
import { formatBytes } from "@/lib/format";
import { downloadText } from "@/lib/download";
import { readText } from "@/lib/clipboard";
import { toast } from "@/lib/toast";
import { setCarriedInput } from "@/lib/carry-input";
import { recordToRows, rowsToText } from "@/lib/key-value";
import { flattenSelectOptions } from "@/lib/select-options";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Segmented } from "@/components/ui/segmented";
import CopyButton from "../CopyButton.vue";
import EmptyState from "../EmptyState.vue";
import ErrorBanner from "../ErrorBanner.vue";
import FileDrop from "../FileDrop.vue";
import KeyValueGrid from "../KeyValueGrid.vue";

/**
 * Bespoke panel for the JSON formatter: an input pane, an output pane with a
 * highlighted code view and a collapsible tree, exact error locations, and a
 * one click repair.
 *
 * Rule 27: nothing here parses, formats, repairs, tokenizes, lays out rows or
 * walks the tree. Every one of those is a pure, tested function under
 * src/tools/json-formatter/, the same code run() and the /api endpoint use, so
 * the page and the API cannot disagree. This file only holds state and draws.
 *
 * Both output views are virtualized: only the rows on screen exist in the DOM,
 * so a multi megabyte document costs the same to paint as a small one.
 */
const props = defineProps<{ meta: ToolMeta }>();

const toolSlug = inject<string>("toolSlug", props.meta.slug);
const toolName = inject<string>("toolName", props.meta.name);

/* ---------------------------------------------------------------- */
/* options                                                           */
/* ---------------------------------------------------------------- */

const FALLBACK_MODE: SelectOptionSpec = {
  kind: "select",
  id: "mode",
  label: "Mode",
  default: "format",
  options: [
    { value: "format", label: "Format JSON", synonyms: [] },
    { value: "minify", label: "Minify JSON", synonyms: [] },
  ],
};

/** The mode list comes from meta.ts so the page, the API docs and the palette agree. */
const modeSpec: SelectOptionSpec = (() => {
  const spec = props.meta.options?.find((o) => o.id === "mode");
  const base = spec && spec.kind === "select" ? spec : FALLBACK_MODE;
  return { ...base, id: "json-mode" };
})();
const MODES = new Set(flattenSelectOptions(modeSpec).map((o) => o.value));

const INDENTS = [
  { value: "2", label: "2 spaces" },
  { value: "4", label: "4 spaces" },
  { value: "tab", label: "Tab" },
];
const VIEWS = [
  { value: "code", label: "Code" },
  { value: "tree", label: "Tree" },
];

/** Modes whose input is a JSON document, so the tree and stats apply. */
const JSON_MODES = new Set<string>(["format", "minify", "validate", "repair"]);

const mode = ref<JsonToolsMode>("format");
const indent = ref("2");
const sortKeys = ref(false);
const view = ref<"code" | "tree">("code");
const wrap = ref(true);

const isJsonMode = computed(() => JSON_MODES.has(mode.value));
const usesIndent = computed(() => mode.value === "format" || mode.value === "repair");
const usesSort = computed(() => usesIndent.value || mode.value === "minify");

/* ---------------------------------------------------------------- */
/* input                                                             */
/* ---------------------------------------------------------------- */

const rootEl = ref<HTMLElement | null>(null);
const inputEl = ref<HTMLTextAreaElement | null>(null);
const input = ref("");
const fileName = ref("");

const example = (props.meta.examples ?? []).find((e) => e.input !== undefined) ?? null;
/** True while the box still holds exactly the example the panel put there. */
const exampleActive = ref(false);

/** Guards the fragment write so it never fires before the fragment is read. */
const mounted = ref(false);

function clearInput(): void {
  if (exampleActive.value) exampleDismissed = true;
  exampleActive.value = false;
  input.value = "";
  fileName.value = "";
  inputEl.value?.focus();
}

async function onFiles(files: File[]): Promise<void> {
  const file = files[0];
  if (!file) return;
  try {
    const text = await file.text();
    exampleActive.value = false;
    fileName.value = file.name;
    input.value = text;
  } catch {
    toast({
      title: "Could not read that file",
      description: "Try again, or paste its contents into the box.",
      variant: "error",
    });
  }
}

async function pasteFromClipboard(): Promise<void> {
  const text = await readText();
  if (text === null) return;
  exampleActive.value = false;
  fileName.value = "";
  input.value = text;
}

/* ---------------------------------------------------------------- */
/* evaluation                                                        */
/* ---------------------------------------------------------------- */

interface Outcome {
  /** Text output for the code view, the copy button and the download. */
  text: string | null;
  /** Row output (validate, JWT). */
  record: Record<string, string> | null;
  /** The parsed document, when the mode works on JSON and it parsed. */
  value: unknown;
  hasValue: boolean;
  syntaxError: JsonSyntaxError | null;
  toolError: { message: string; hint?: string } | null;
  /** What live Repair mode changed. */
  changes: RepairChange[] | null;
  /** Ways a parsed view (the tree, Copy value) differs from the source text. */
  notes: string[];
  duplicateKeys: number;
  /** Valid JSON the engine would not parse (extreme nesting): no tree, no stats. */
  tooDeep: boolean;
  stats: JsonStats | null;
  inputBytes: number;
  outputBytes: number;
}

const EMPTY: Outcome = {
  text: null,
  record: null,
  value: undefined,
  hasValue: false,
  syntaxError: null,
  toolError: null,
  changes: null,
  notes: [],
  duplicateKeys: 0,
  tooDeep: false,
  stats: null,
  inputBytes: 0,
  outputBytes: 0,
};

const outcome = shallowRef<Outcome>(EMPTY);
const encoder = new TextEncoder();

function byteLength(text: string): number {
  // Counting UTF-8 bytes of a huge string allocates; past a few megabytes the
  // character count is a close enough stand in for the size readout.
  return text.length > 4_000_000 ? text.length : encoder.encode(text).length;
}

function evaluate(): void {
  const raw = input.value;
  if (!raw.trim()) {
    outcome.value = EMPTY;
    return;
  }
  const next: Outcome = { ...EMPTY, inputBytes: byteLength(raw) };
  try {
    if (mode.value === "format" || mode.value === "minify" || mode.value === "validate") {
      const parsed = parseDocument(raw);
      if (!parsed.ok) {
        next.syntaxError = parsed.error;
      } else {
        next.value = parsed.value;
        next.hasValue = parsed.hasValue;
        next.tooDeep = !parsed.hasValue;
        if (mode.value === "validate") {
          next.record = run(raw, { mode: "validate" }) as Record<string, string>;
        } else {
          // Never through the parsed value: Format and Minify only move
          // whitespace, so numbers, key order and duplicate keys survive.
          const doc = readLossless(raw);
          next.notes = doc.notes;
          next.duplicateKeys = doc.duplicateKeys;
          next.text = formatLossless(doc.tree, {
            style: mode.value,
            indent: indent.value,
            sortKeys: sortKeys.value,
          });
        }
      }
    } else if (mode.value === "repair") {
      const repaired = repairJson(raw);
      next.value = repaired.value;
      next.hasValue = true;
      next.changes = repaired.changes;
      const report = inspectLossless(repaired.tree);
      next.notes = describeFidelity(report);
      next.duplicateKeys = report.duplicateKeys;
      next.text = formatLossless(repaired.tree, {
        style: "format",
        indent: indent.value,
        sortKeys: sortKeys.value,
      });
    } else {
      const result = run(raw, { mode: mode.value, indent: indent.value });
      if (typeof result === "string") next.text = result;
      else next.record = result;
    }
  } catch (e) {
    next.text = null;
    next.toolError =
      e instanceof ToolError
        ? { message: e.message, hint: e.fix }
        : e instanceof RangeError
          ? {
              message: "This document is nested too deeply to process in this mode.",
              hint: "Format and Minify handle any depth. Repair and the other modes stop at a few thousand levels.",
            }
          : { message: e instanceof Error ? e.message : String(e) };
  }
  if (next.hasValue) next.stats = jsonStats(next.value);
  if (next.text !== null) next.outputBytes = byteLength(next.text);
  outcome.value = next;
  carryOut(raw);
}

/** Hands the text to the next tool the visitor opens. In memory only. */
function carryOut(raw: string): void {
  if (exampleActive.value || raw.length > 200_000) return;
  setCarriedInput({
    kind: "text",
    text: raw,
    fromSlug: toolSlug,
    fromName: toolName,
    at: Date.now(),
  });
}

let debounce: ReturnType<typeof setTimeout> | undefined;

function syncFragment(): void {
  if (!mounted.value) return;
  // An untouched example is the panel's suggestion, not the visitor's state.
  const allDefault =
    mode.value === "format" && indent.value === "2" && !sortKeys.value && view.value === "code";
  if (exampleActive.value && allDefault) return;
  const opts: Record<string, string> = {};
  if (mode.value !== "format") opts.mode = mode.value;
  if (indent.value !== "2") opts.indent = indent.value;
  if (sortKeys.value) opts.sortKeys = "true";
  if (view.value !== "code") opts.view = view.value;
  // writeFragment drops an input past its own size guard, so a huge document
  // never lands in the address bar.
  writeFragment({ input: exampleActive.value ? undefined : input.value, opts });
}

/**
 * Past this many characters live work stops: one parse, format and layout of
 * a multi megabyte document costs seconds of main thread, and repeating that
 * on every keystroke freezes the page. The visitor runs it with Format now.
 */
const LIVE_LIMIT = 1_000_000;
const paused = ref(false);

/** Holds live work for a large input, clearing the stale output. True when paused. */
function holdIfLarge(): boolean {
  if (input.value.length <= LIVE_LIMIT) {
    paused.value = false;
    return false;
  }
  clearTimeout(debounce);
  paused.value = true;
  outcome.value = { ...EMPTY, inputBytes: input.value.length };
  return true;
}

/** The Format now button: one deliberate run, whatever the size. */
function formatNow(): void {
  paused.value = false;
  evaluateNow();
}

function schedule(): void {
  clearTimeout(debounce);
  if (holdIfLarge()) return;
  // Typing in a small document should feel instant; a larger one is reparsed
  // less eagerly so each keystroke does not cost a full parse.
  const size = input.value.length;
  const delay = size > 200_000 ? 400 : 120;
  debounce = setTimeout(() => {
    evaluate();
    syncFragment();
  }, delay);
}

function evaluateNow(): void {
  clearTimeout(debounce);
  evaluate();
  syncFragment();
}

/* ---------------------------------------------------------------- */
/* repair                                                            */
/* ---------------------------------------------------------------- */

interface RepairNote {
  changes: RepairChange[];
  previous: string;
  /** The text the repair wrote, so an edit after it retires the note. */
  written: string;
}
const repairNote = ref<RepairNote | null>(null);

const repairSummary = computed(() => {
  const note = repairNote.value;
  if (!note) return "";
  if (note.changes.length === 0) return "Nothing needed fixing: the input was already valid JSON.";
  return note.changes.map((c) => c.label).join(". ") + ".";
});

const liveRepairSummary = computed(() => {
  const changes = outcome.value.changes;
  if (!changes) return "";
  if (changes.length === 0) return "Nothing needed fixing: the input is already valid JSON.";
  return changes.map((c) => c.label).join(". ") + ".";
});

function repairInput(): void {
  const previous = input.value;
  try {
    const repaired = repairJson(previous);
    const written = formatLossless(repaired.tree, { style: "format", indent: indent.value });
    repairNote.value = { changes: repaired.changes, previous, written };
    exampleActive.value = false;
    input.value = written;
    evaluateNow();
  } catch (e) {
    toast({
      title: "Could not repair this input",
      description: e instanceof ToolError ? (e.fix ?? e.message) : "Fix the marked spot by hand.",
      variant: "error",
    });
  }
}

function undoRepair(): void {
  const note = repairNote.value;
  if (!note) return;
  repairNote.value = null;
  input.value = note.previous;
  evaluateNow();
}

/** Selects the offending character in the input and scrolls it into view. */
function goToError(): void {
  const el = inputEl.value;
  const error = outcome.value.syntaxError;
  if (!el || !error) return;
  const start = Math.min(error.offset, el.value.length);
  const end = Math.min(start + 1, el.value.length);
  // A rough scroll first (exact when nothing wraps), then the blur and focus
  // pair, which makes the browser bring the caret itself into view.
  const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 20;
  el.scrollTop = Math.max(0, (error.line - 1) * lineHeight - el.clientHeight / 2);
  el.setSelectionRange(start, end);
  el.blur();
  el.focus();
  el.setSelectionRange(start, end);
}

/* ---------------------------------------------------------------- */
/* virtual scrolling                                                 */
/* ---------------------------------------------------------------- */

interface VirtualList {
  el: Ref<HTMLElement | null>;
  start: Ref<number>;
  end: Ref<number>;
  width: Ref<number>;
  onScroll: () => void;
  scrollToIndex: (index: number) => void;
  /** Scrolls only as far as needed to bring a row fully into view. */
  ensureVisible: (index: number) => void;
  dispose: () => void;
}

function useVirtual(count: Ref<number>, rowHeight: number): VirtualList {
  const el = ref<HTMLElement | null>(null);
  const scrollTop = ref(0);
  const height = ref(480);
  const width = ref(0);
  let observer: ResizeObserver | null = null;

  const measure = () => {
    if (!el.value) return;
    height.value = el.value.clientHeight || 480;
    width.value = el.value.clientWidth;
    scrollTop.value = el.value.scrollTop;
  };

  const stop = watch(el, (node) => {
    observer?.disconnect();
    observer = null;
    if (!node) return;
    measure();
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(measure);
      observer.observe(node);
    }
  });

  const start = computed(() => Math.max(0, Math.floor(scrollTop.value / rowHeight) - 10));
  const end = computed(() =>
    Math.min(count.value, Math.ceil((scrollTop.value + height.value) / rowHeight) + 10),
  );

  return {
    el,
    start,
    end,
    width,
    onScroll: () => {
      if (el.value) scrollTop.value = el.value.scrollTop;
    },
    scrollToIndex: (index: number) => {
      if (!el.value) return;
      const top = Math.max(0, index * rowHeight - height.value / 2 + rowHeight);
      el.value.scrollTop = top;
      scrollTop.value = top;
    },
    ensureVisible: (index: number) => {
      if (!el.value) return;
      const top = index * rowHeight;
      const current = el.value.scrollTop;
      let next = current;
      if (top < current) next = top;
      else if (top + rowHeight > current + height.value) next = top + rowHeight - height.value;
      if (next !== current) {
        el.value.scrollTop = next;
        scrollTop.value = next;
      }
    },
    dispose: () => {
      stop();
      observer?.disconnect();
    },
  };
}

/* ---------------------------------------------------------------- */
/* code view                                                         */
/* ---------------------------------------------------------------- */

const CODE_ROW = 20;
const codeText = computed(() => outcome.value.text ?? "");

/** Width of one mono character, measured from a hidden ruler in the pane. */
const rulerEl = ref<HTMLElement | null>(null);
const charWidth = ref(7.8);

const codeRowCount = ref(0);
const codeList = useVirtual(codeRowCount, CODE_ROW);

const gutterChars = computed(() => String(codeLayout.value.lineCount).length);

/** How many characters fit on a row at the current pane width. */
const columns = computed(() => {
  if (!wrap.value) return 2000;
  const paneWidth = codeList.width.value;
  if (paneWidth <= 0) return 100;
  // The gutter width depends on the line count, which depends on the layout;
  // budgeting seven digits keeps this from feeding back into itself.
  const usable = paneWidth - 7 * charWidth.value - 40;
  return Math.max(24, Math.floor(usable / charWidth.value));
});

const codeLayout = computed(() => layoutRows(codeText.value, columns.value));
watch(
  codeLayout,
  (layout) => {
    codeRowCount.value = layout.starts.length;
  },
  { immediate: true },
);

const TOKEN_CLASS: Record<TokenType, string> = {
  key: "text-primary",
  string: "text-[color:var(--positive)]",
  number: "font-medium text-foreground",
  literal: "font-medium text-foreground italic",
  punct: "text-muted-foreground",
  plain: "",
};

const visibleCodeRows = computed(() => {
  const layout = codeLayout.value;
  const text = codeText.value;
  const colorize = isJsonMode.value;
  const rows = [];
  for (let i = codeList.start.value; i < codeList.end.value; i++) {
    const line = text.slice(layout.starts[i], layout.ends[i]);
    rows.push({
      index: i,
      lineNumber: layout.lineNumbers[i],
      tokens: colorize
        ? tokenizeLine(line, layout.startsInString[i])
        : [{ type: "plain" as TokenType, text: line }],
    });
  }
  return rows;
});

/* ---------------------------------------------------------------- */
/* tree view                                                         */
/* ---------------------------------------------------------------- */

const TREE_ROW = 26;
/** Indent stops growing past this depth so a deep document stays on screen. */
const MAX_INDENT_DEPTH = 24;

const expanded = shallowRef<Set<string>>(new Set());
/** False until the first document arrives, and again after the input is cleared. */
let treeSeeded = false;
const selectedId = ref<string | null>(null);

const treeBuild = computed(() => {
  const o = outcome.value;
  if (!o.hasValue) return { rows: [] as TreeRow[], truncated: false };
  return buildRows(o.value, expanded.value);
});
const treeRows = computed(() => treeBuild.value.rows);
const treeRowCount = computed(() => treeRows.value.length);
const treeList = useVirtual(treeRowCount, TREE_ROW);

const visibleTreeRows = computed(() =>
  treeRows.value.slice(treeList.start.value, treeList.end.value),
);

const selectedRow = computed(
  () => treeRows.value.find((row) => row.id === selectedId.value) ?? null,
);
const selectedPath = computed(() => (selectedRow.value ? toJsonPath(selectedRow.value.path) : ""));

/** Index of the selected row among the visible rows, or -1. */
const activeIndex = computed(() =>
  selectedId.value === null ? -1 : treeRows.value.findIndex((row) => row.id === selectedId.value),
);

function moveTo(index: number): void {
  const rows = treeRows.value;
  if (rows.length === 0) return;
  const clamped = Math.max(0, Math.min(rows.length - 1, index));
  selectedId.value = rows[clamped].id;
  treeList.ensureVisible(clamped);
}

/** Focus arriving by keyboard needs an active row to announce. */
function onTreeFocus(): void {
  if (activeIndex.value < 0) moveTo(0);
}

/**
 * The tree is one tab stop. Arrow keys follow the WAI-ARIA tree pattern: Up
 * and Down move, Right opens a node or steps into it, Left closes a node or
 * steps out to its parent, Home and End jump, Enter and Space toggle.
 */
function onTreeKeydown(event: KeyboardEvent): void {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const rows = treeRows.value;
  if (rows.length === 0) return;
  const index = Math.max(0, activeIndex.value);
  const row = rows[index];
  switch (event.key) {
    case "ArrowDown":
      moveTo(activeIndex.value < 0 ? 0 : index + 1);
      break;
    case "ArrowUp":
      moveTo(index - 1);
      break;
    case "PageDown":
      moveTo(index + 10);
      break;
    case "PageUp":
      moveTo(index - 10);
      break;
    case "Home":
      moveTo(0);
      break;
    case "End":
      moveTo(rows.length - 1);
      break;
    case "ArrowRight":
      if (row.expandable && !row.expanded) toggle(row.id);
      else if (row.expanded) moveTo(index + 1);
      break;
    case "ArrowLeft":
      if (row.expanded) {
        toggle(row.id);
      } else {
        for (let i = index - 1; i >= 0; i--) {
          if (rows[i].depth < row.depth) {
            moveTo(i);
            break;
          }
        }
      }
      break;
    case "Enter":
    case " ":
      selectedId.value = row.id;
      if (row.expandable) toggle(row.id);
      break;
    default:
      return;
  }
  event.preventDefault();
}

/** A key as the tree shows it: strings quoted, so "" and "0" are unmistakable. */
function keyText(key: string | number): string {
  return typeof key === "number" ? String(key) : JSON.stringify(key);
}

/** What the output pane says about fidelity, if anything. */
const fidelity = computed<{ title: string; message: string } | null>(() => {
  const o = outcome.value;
  if (showTree.value && o.notes.length > 0) {
    return { title: "The Tree view shows parsed values", message: o.notes.join(" ") };
  }
  if (sortKeys.value && o.duplicateKeys > 0 && o.text !== null) {
    const n = o.duplicateKeys.toLocaleString("en-US");
    return {
      title: o.duplicateKeys === 1 ? "1 duplicate key" : `${n} duplicate keys`,
      message:
        "Sorting keeps every occurrence, side by side in the order they were written. Most parsers keep only the last one.",
    };
  }
  return null;
});

function valueText(row: TreeRow): string {
  if (row.type === "string") return row.value as string;
  if (row.type === "object" || row.type === "array") {
    return JSON.stringify(row.value, null, 2);
  }
  return row.type === "null" ? "null" : String(row.value);
}

function toggle(id: string): void {
  const next = new Set(expanded.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expanded.value = next;
}

function expandToDepth(depth: number): void {
  const o = outcome.value;
  if (!o.hasValue) return;
  const { ids, capped } = collectExpandable(o.value, Math.min(depth, 500));
  expanded.value = ids;
  if (capped) {
    toast({
      title: "Expanded the first 200,000 containers",
      description: "The rest stay collapsed. Open them one at a time or use search.",
    });
  }
}

const TYPE_BADGE: Record<JsonType, string> = {
  object: "obj",
  array: "arr",
  string: "str",
  number: "num",
  boolean: "bool",
  null: "null",
};
const VALUE_CLASS: Record<JsonType, string> = {
  object: "text-muted-foreground",
  array: "text-muted-foreground",
  string: "text-[color:var(--positive)]",
  number: "font-medium text-foreground",
  boolean: "font-medium text-foreground italic",
  null: "font-medium text-foreground italic",
};

function summaryOf(row: TreeRow): string {
  const n = row.size.toLocaleString("en-US");
  if (row.type === "array") return `[ ${n} ${row.size === 1 ? "item" : "items"} ]`;
  return `{ ${n} ${row.size === 1 ? "key" : "keys"} }`;
}

function indentOf(depth: number): string {
  return `${Math.min(depth, MAX_INDENT_DEPTH) * 14 + 6}px`;
}

/* ---- search ---- */

const searchInput = ref("");
const searchQuery = ref("");
let searchDebounce: ReturnType<typeof setTimeout> | undefined;
watch(searchInput, (value) => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => {
    searchQuery.value = value.trim();
  }, 180);
});

const search = computed(() => {
  const o = outcome.value;
  if (!o.hasValue || searchQuery.value === "") return { matches: [], capped: false };
  return searchTree(o.value, searchQuery.value);
});
const matchIds = computed(() => new Set(search.value.matches.map((m) => m.id)));
const matchIndex = ref(-1);
const currentMatchId = computed(() => search.value.matches[matchIndex.value]?.id ?? null);

const matchLabel = computed(() => {
  if (searchQuery.value === "") return "";
  const total = search.value.matches.length;
  if (total === 0) return "No matches";
  const count = `${total.toLocaleString("en-US")}${search.value.capped ? "+" : ""}`;
  return matchIndex.value >= 0 ? `${matchIndex.value + 1} of ${count}` : `${count} found`;
});

async function goToMatch(index: number): Promise<void> {
  const matches = search.value.matches;
  if (matches.length === 0) return;
  const wrapped = ((index % matches.length) + matches.length) % matches.length;
  matchIndex.value = wrapped;
  const match = matches[wrapped];
  // Open every ancestor so the row exists, then scroll to it.
  const next = new Set(expanded.value);
  let changed = false;
  for (const id of ancestorIds(match.path)) {
    if (!next.has(id)) {
      next.add(id);
      changed = true;
    }
  }
  if (changed) expanded.value = next;
  selectedId.value = match.id;
  await nextTick();
  const rowIndex = treeRows.value.findIndex((row) => row.id === match.id);
  if (rowIndex >= 0) treeList.scrollToIndex(rowIndex);
}

watch(search, (result) => {
  matchIndex.value = -1;
  if (result.matches.length > 0) void goToMatch(0);
});

/** Splits text around every case insensitive hit of the active query. */
function hitParts(text: string): { text: string; hit: boolean }[] {
  const needle = searchQuery.value.toLowerCase();
  if (needle === "") return [{ text, hit: false }];
  const lower = text.toLowerCase();
  const parts: { text: string; hit: boolean }[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const at = lower.indexOf(needle, cursor);
    if (at === -1) break;
    if (at > cursor) parts.push({ text: text.slice(cursor, at), hit: false });
    parts.push({ text: text.slice(at, at + needle.length), hit: true });
    cursor = at + needle.length;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), hit: false });
  return parts.length > 0 ? parts : [{ text, hit: false }];
}

/* ---------------------------------------------------------------- */
/* output actions                                                    */
/* ---------------------------------------------------------------- */

const recordRows = computed(() => (outcome.value.record ? recordToRows(outcome.value.record) : []));

/** What Copy and Download hand over: the text, or the rows as text. */
const outputText = computed(() => {
  const o = outcome.value;
  if (mode.value !== "validate" && o.text !== null) return o.text;
  if (o.record) return rowsToText(recordRows.value);
  return o.text ?? "";
});

const hasOutput = computed(() => outcome.value.text !== null || outcome.value.record !== null);
/** The tree and the code view both apply; otherwise there is nothing to switch. */
const canSwitchView = computed(() => outcome.value.hasValue && mode.value !== "validate");
const showTree = computed(() => canSwitchView.value && view.value === "tree");
const showCode = computed(
  () => outcome.value.text !== null && !showTree.value && mode.value !== "validate",
);
/** Replacing the input with the output only makes sense for a text result. */
const canReplace = computed(
  () =>
    outcome.value.text !== null && mode.value !== "validate" && outcome.value.text !== input.value,
);

function download(): void {
  const text = outputText.value;
  if (!text) return;
  const json = isJsonMode.value && mode.value !== "validate";
  const base = fileName.value.replace(/\.[^.]+$/, "") || "document";
  const suffix = mode.value === "minify" ? ".min" : "";
  downloadText(
    text.endsWith("\n") ? text : text + "\n",
    json ? `${base}${suffix}.json` : `${base}.txt`,
    json ? "application/json" : "text/plain",
  );
}

/** Ctrl+Enter: the formatted result becomes the input, ready to edit further. */
function replaceInput(): void {
  if (!canReplace.value) return;
  const text = outcome.value.text;
  if (text === null) return;
  exampleActive.value = false;
  input.value = text;
  evaluateNow();
  toast({ title: "Input replaced with the output" });
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.shiftKey) {
    event.preventDefault();
    if (canReplace.value) replaceInput();
    else evaluateNow();
  }
}

const sizeDelta = computed(() => {
  const o = outcome.value;
  if (o.text === null || o.inputBytes === 0 || mode.value === "validate") return "";
  const change = ((o.outputBytes - o.inputBytes) / o.inputBytes) * 100;
  if (Math.abs(change) < 0.5) return "same size";
  return `${change > 0 ? "+" : ""}${change.toFixed(change > -10 && change < 10 ? 1 : 0)}%`;
});

const statChips = computed(() => {
  const s = outcome.value.stats;
  if (!s) return [];
  const n = (value: number) => value.toLocaleString("en-US");
  return [
    { label: "Values", value: n(s.nodes) },
    { label: "Objects", value: n(s.objects) },
    { label: "Arrays", value: n(s.arrays) },
    { label: "Keys", value: n(s.keys) },
    { label: "Max depth", value: n(s.maxDepth) },
  ];
});

/* ---------------------------------------------------------------- */
/* wiring                                                            */
/* ---------------------------------------------------------------- */

watch(input, (value) => {
  if (exampleActive.value && example && value !== example.input) exampleActive.value = false;
  if (repairNote.value && value !== repairNote.value.written) repairNote.value = null;
  if (value === "") {
    treeSeeded = false;
    selectedId.value = null;
  }
  schedule();
});

watch([mode, indent, sortKeys], () => {
  if (!mounted.value) return;
  if (holdIfLarge()) return;
  evaluateNow();
});

watch(view, () => syncFragment());

/** The first document opens two levels deep; later edits keep what is open. */
/** The error excerpt box, scrolled so its caret is in view on a narrow screen. */
const excerptEl = ref<HTMLElement | null>(null);
watch(
  () => outcome.value.syntaxError,
  async (error) => {
    if (!error) return;
    await nextTick();
    const el = excerptEl.value;
    if (!el) return;
    const caretColumn = String(error.line).length + 3 + error.caret;
    const caretPx = caretColumn * charWidth.value;
    el.scrollLeft = Math.max(0, caretPx - el.clientWidth / 2);
  },
);

watch(outcome, (o) => {
  if (!o.hasValue) return;
  if (!treeSeeded) {
    treeSeeded = true;
    expanded.value = collectExpandable(o.value, 2, 2000).ids;
  }
});

function measureCharWidth(): void {
  if (!rulerEl.value) return;
  const measured = rulerEl.value.getBoundingClientRect().width / 100;
  if (measured > 0) charWidth.value = measured;
}

onMounted(() => {
  const frag = readFragment();
  if (frag.opts.mode && MODES.has(frag.opts.mode)) mode.value = frag.opts.mode as JsonToolsMode;
  if (frag.opts.indent && INDENTS.some((i) => i.value === frag.opts.indent)) {
    indent.value = frag.opts.indent;
  }
  if (frag.opts.sortKeys === "true") sortKeys.value = true;
  if (frag.opts.view === "tree") view.value = "tree";

  const hasFragmentInput = frag.input !== undefined && frag.input !== "";
  if (hasFragmentInput) {
    input.value = frag.input ?? "";
  } else if (example && !exampleDismissed && (!frag.opts.mode || frag.opts.mode === "format")) {
    exampleActive.value = true;
    input.value = example.input ?? "";
  }

  measureCharWidth();
  // The mono face may still be loading; measure again once it has arrived.
  void document.fonts?.ready.then(measureCharWidth);

  mounted.value = true;
  clearTimeout(debounce);
  evaluate();
});

onBeforeUnmount(() => {
  clearTimeout(debounce);
  clearTimeout(searchDebounce);
  codeList.dispose();
  treeList.dispose();
});
</script>

<template>
  <div
    ref="rootEl"
    class="flex flex-col gap-4 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6"
    @keydown="onKeydown"
  >
    <!-- toolbar -->
    <div class="flex flex-wrap items-end gap-x-5 gap-y-3">
      <div class="flex min-w-48 flex-col gap-1.5">
        <Label for="json-mode" class="text-xs font-medium text-muted-foreground">Mode</Label>
        <SearchableSelect
          id="json-mode"
          :spec="modeSpec"
          :model-value="mode"
          @update:model-value="(v) => (mode = v as JsonToolsMode)"
        />
      </div>

      <div v-if="usesIndent" class="flex flex-col gap-1.5">
        <span id="json-indent-label" class="text-xs font-medium text-muted-foreground">Indent</span>
        <Segmented v-model="indent" :options="INDENTS" label="Indent" />
      </div>

      <div v-if="usesSort" class="flex min-h-8 items-center gap-2.5">
        <Switch
          id="json-sort-keys"
          :model-value="sortKeys"
          @update:model-value="(v) => (sortKeys = Boolean(v))"
        />
        <Label for="json-sort-keys" class="cursor-pointer py-1.5 text-sm font-normal">
          Sort keys
        </Label>
      </div>

      <div class="ml-auto flex flex-wrap items-center gap-2">
        <Button
          v-if="isJsonMode && mode !== 'repair'"
          variant="outline"
          size="sm"
          :disabled="!input.trim()"
          title="Fix comments, quotes, bare keys, commas and unclosed brackets"
          @click="repairInput"
        >
          <Wrench />
          Repair
        </Button>
        <Button
          variant="outline"
          size="sm"
          :disabled="!canReplace"
          title="Replace the input with the output (Ctrl+Enter)"
          @click="replaceInput"
        >
          Use output as input
        </Button>
      </div>
    </div>

    <div class="grid min-w-0 gap-4 lg:grid-cols-2">
      <!-- input pane -->
      <div class="flex min-w-0 flex-col gap-2">
        <FileDrop
          bare
          :interactive="false"
          accept=".json,.jsonc,.json5,.jsonl,.ndjson,.geojson,.har,.map,.txt,.log,application/json,text/*"
          class="rounded-[10px] focus-within:ring-3 focus-within:ring-ring/50"
          @files="onFiles"
        >
          <template #default="{ open }">
            <div
              class="flex min-h-10 flex-wrap items-center justify-between gap-2 px-3 pt-2"
              @click.stop
            >
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <label
                  for="json-input"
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
                    @click="clearInput"
                  >
                    <X class="size-3.5" aria-hidden="true" />
                  </button>
                </span>
                <span
                  v-else-if="fileName"
                  class="inline-flex max-w-full items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs shadow-[var(--sh-sm)]"
                >
                  <span class="truncate font-medium">{{ fileName }}</span>
                </span>
                <span
                  v-if="outcome.inputBytes > 0"
                  class="text-xs text-muted-foreground tabular-nums"
                >
                  {{ formatBytes(outcome.inputBytes) }}
                </span>
              </div>
              <div class="flex items-center gap-1">
                <Button variant="ghost" size="sm" @click="pasteFromClipboard">
                  <ClipboardPaste />
                  Paste
                </Button>
                <Button variant="ghost" size="sm" @click="open">Open file...</Button>
                <Button variant="ghost" size="sm" :disabled="input === ''" @click="clearInput">
                  Clear
                </Button>
              </div>
            </div>
            <textarea
              id="json-input"
              ref="inputEl"
              v-model="input"
              spellcheck="false"
              autocomplete="off"
              autocapitalize="off"
              autocorrect="off"
              :aria-invalid="outcome.syntaxError ? 'true' : undefined"
              placeholder="Paste JSON here, or drop a file..."
              class="block h-[30rem] max-h-[75vh] min-h-40 w-full resize-y bg-transparent px-3 py-2 font-mono text-[13px] leading-5 outline-none placeholder:text-muted-foreground"
            ></textarea>
          </template>
        </FileDrop>
      </div>

      <!-- output pane -->
      <div class="flex min-w-0 flex-col gap-2">
        <div
          class="flex min-h-[33rem] min-w-0 flex-col rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
        >
          <div class="flex min-h-10 flex-wrap items-center justify-between gap-2 px-3 pt-2">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
                >Output</span
              >
              <Segmented
                v-if="canSwitchView"
                :model-value="view"
                :options="VIEWS"
                size="sm"
                label="Output view"
                @update:model-value="(v) => (view = v === 'tree' ? 'tree' : 'code')"
              />
              <span
                v-if="outcome.text !== null && mode !== 'validate'"
                class="text-xs text-muted-foreground tabular-nums"
              >
                {{ formatBytes(outcome.outputBytes) }}
                <template v-if="sizeDelta">({{ sizeDelta }})</template>
              </span>
            </div>
            <div class="flex items-center gap-1">
              <Button
                v-if="showCode"
                variant="ghost"
                size="sm"
                :aria-pressed="wrap ? 'true' : 'false'"
                title="Wrap long lines"
                @click="wrap = !wrap"
              >
                {{ wrap ? "Wrap: on" : "Wrap: off" }}
              </Button>
              <CopyButton :text="outputText" label="Copy" :disabled="!hasOutput" />
              <Button variant="ghost" size="sm" :disabled="!hasOutput" @click="download">
                <Download />
                Download
              </Button>
            </div>
          </div>

          <!-- hidden ruler: 100 mono characters, for the wrap column -->
          <div class="relative h-0 overflow-hidden" aria-hidden="true">
            <span ref="rulerEl" class="invisible absolute font-mono text-[13px] whitespace-pre">{{
              "0".repeat(100)
            }}</span>
          </div>

          <!--
            Every notice lives inside the output pane. Above the panes it
            pushed the input box down by its own height each time the text
            flipped between valid and invalid, under the visitor's cursor.
          -->
          <div
            v-if="
              paused ||
              repairNote ||
              outcome.syntaxError ||
              outcome.toolError ||
              fidelity ||
              outcome.tooDeep ||
              (mode === 'repair' && outcome.changes)
            "
            class="flex flex-col gap-2 px-3 pt-2"
          >
            <ErrorBanner
              v-if="paused"
              variant="info"
              title="Large input"
              :message="`Live formatting is paused for an input this large (${formatBytes(outcome.inputBytes)}) so typing stays responsive. Formatting it can take a few seconds, and the page may not respond until it finishes.`"
            >
              <Button size="sm" @click="formatNow">Format now</Button>
            </ErrorBanner>

            <!-- what the Repair button changed -->
            <ErrorBanner
              v-if="repairNote"
              variant="info"
              title="Repaired"
              :message="repairSummary"
              dismissible
              @dismiss="repairNote = null"
            >
              <Button variant="outline" size="xs" @click="undoRepair">
                <Undo2 />
                Undo repair
              </Button>
            </ErrorBanner>

            <!-- syntax error, with the exact spot -->
            <ErrorBanner
              v-if="outcome.syntaxError"
              :title="`Invalid JSON at line ${outcome.syntaxError.line.toLocaleString('en-US')}, column ${outcome.syntaxError.column.toLocaleString('en-US')}`"
              :message="`${outcome.syntaxError.reason}.`"
              :hint="outcome.syntaxError.hint"
            >
              <div class="flex flex-col gap-2">
                <pre
                  v-if="outcome.syntaxError.lineText !== ''"
                  ref="excerptEl"
                  class="overflow-x-auto rounded-[8px] bg-card px-3 py-2 font-mono text-[13px] leading-5 shadow-[var(--sh-inset)]"
                  aria-hidden="true"
                ><span class="text-muted-foreground select-none">{{ outcome.syntaxError.line }} | </span>{{ outcome.syntaxError.lineText }}
<span class="select-none">{{ " ".repeat(String(outcome.syntaxError.line).length + 3 + outcome.syntaxError.caret) }}</span><span class="font-bold text-destructive">^</span></pre>
                <div class="flex flex-wrap gap-2">
                  <Button variant="outline" size="xs" @click="goToError">Go to error</Button>
                  <Button
                    v-if="outcome.syntaxError.repairable"
                    variant="outline"
                    size="xs"
                    @click="repairInput"
                  >
                    <Wrench />
                    Repair it
                  </Button>
                </div>
              </div>
            </ErrorBanner>

            <ErrorBanner
              v-if="outcome.toolError"
              :message="outcome.toolError.message"
              :hint="outcome.toolError.hint"
            />

            <!-- live Repair mode: what it is changing -->
            <ErrorBanner
              v-if="mode === 'repair' && outcome.changes"
              variant="info"
              :title="
                outcome.changes.length > 0 ? 'Repairs applied to the output' : 'No repairs needed'
              "
              :message="liveRepairSummary"
            />

            <ErrorBanner
              v-if="fidelity"
              variant="warning"
              :title="fidelity.title"
              :message="fidelity.message"
            />
            <ErrorBanner
              v-if="outcome.tooDeep"
              variant="info"
              message="This document is nested too deeply for the Tree view and the statistics. Format and Minify still work."
            />
          </div>

          <!-- tree view -->
          <template v-if="showTree">
            <div class="flex flex-wrap items-center gap-2 px-3 pt-2">
              <div class="relative min-w-40 flex-1">
                <Search
                  class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  :model-value="searchInput"
                  type="search"
                  aria-label="Search keys and values"
                  placeholder="Search"
                  autocomplete="off"
                  spellcheck="false"
                  class="h-8 bg-card pl-8 text-sm"
                  @update:model-value="(v) => (searchInput = String(v))"
                  @keydown.enter.prevent="goToMatch(matchIndex + ($event.shiftKey ? -1 : 1))"
                />
              </div>
              <span
                v-if="matchLabel"
                class="text-xs text-muted-foreground tabular-nums"
                role="status"
                >{{ matchLabel }}</span
              >
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Previous match"
                :disabled="search.matches.length === 0"
                @click="goToMatch(matchIndex - 1)"
              >
                <ChevronUp />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Next match"
                :disabled="search.matches.length === 0"
                @click="goToMatch(matchIndex + 1)"
              >
                <ChevronDown />
              </Button>
            </div>
            <div class="flex flex-wrap items-center gap-1 px-3 pt-2">
              <Button variant="outline" size="xs" @click="expandToDepth(Infinity)">
                Expand all
              </Button>
              <Button variant="outline" size="xs" @click="expandToDepth(1)">Level 1</Button>
              <Button variant="outline" size="xs" @click="expandToDepth(2)">Level 2</Button>
              <Button variant="outline" size="xs" @click="expandToDepth(3)">Level 3</Button>
              <Button variant="outline" size="xs" @click="expandToDepth(0)">Collapse all</Button>
            </div>

            <div
              :ref="(el) => (treeList.el.value = el as HTMLElement | null)"
              class="group/tree mt-2 h-[26rem] max-h-[70vh] overflow-auto border-t border-border/60 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
              role="tree"
              aria-label="JSON document"
              tabindex="0"
              :aria-activedescendant="activeIndex >= 0 ? `json-tree-row-${activeIndex}` : undefined"
              @scroll="treeList.onScroll"
              @focus="onTreeFocus"
              @keydown="onTreeKeydown"
            >
              <div
                role="none"
                :style="{ height: `${treeRowCount * TREE_ROW}px` }"
                class="relative min-w-max"
              >
                <div
                  role="none"
                  class="absolute inset-x-0 top-0"
                  :style="{ transform: `translateY(${treeList.start.value * TREE_ROW}px)` }"
                >
                  <div
                    v-for="(row, offset) in visibleTreeRows"
                    :id="`json-tree-row-${treeList.start.value + offset}`"
                    :key="row.id"
                    role="treeitem"
                    :aria-level="row.depth + 1"
                    :aria-expanded="row.expandable ? (row.expanded ? 'true' : 'false') : undefined"
                    :aria-selected="row.id === selectedId ? 'true' : 'false'"
                    class="flex h-[26px] cursor-default items-center gap-1 pr-3 font-mono text-[13px] whitespace-nowrap"
                    :class="[
                      row.id === selectedId
                        ? 'bg-[var(--accent-soft)] group-focus-visible/tree:ring-2 group-focus-visible/tree:ring-ring group-focus-visible/tree:ring-inset'
                        : 'hover:bg-accent',
                      row.id === currentMatchId ? 'ring-1 ring-ring ring-inset' : '',
                    ]"
                    :style="{ paddingLeft: indentOf(row.depth) }"
                    @click="selectedId = row.id"
                    @dblclick="row.expandable && toggle(row.id)"
                  >
                    <span
                      v-if="row.expandable"
                      class="grid size-5 shrink-0 cursor-pointer place-items-center rounded-[6px] text-muted-foreground hover:bg-secondary hover:text-foreground"
                      aria-hidden="true"
                      data-tree-toggle
                      @click.stop="toggle(row.id)"
                    >
                      <ChevronRight
                        class="size-3.5 transition-transform duration-[120ms] motion-reduce:transition-none"
                        :class="row.expanded ? 'rotate-90' : ''"
                      />
                    </span>
                    <span v-else class="size-5 shrink-0" aria-hidden="true"></span>

                    <span class="flex min-w-0 items-center gap-1.5 px-1">
                      <template v-if="row.key !== null">
                        <span
                          :class="
                            typeof row.key === 'number' ? 'text-muted-foreground' : 'text-primary'
                          "
                          ><template v-for="(part, i) in hitParts(keyText(row.key))" :key="i"
                            ><mark
                              v-if="part.hit && matchIds.has(row.id) && typeof row.key === 'string'"
                              class="rounded-[3px] bg-primary px-px text-primary-foreground"
                              >{{ part.text }}</mark
                            ><template v-else>{{ part.text }}</template></template
                          ></span
                        ><span class="text-muted-foreground">:</span>
                      </template>
                      <span
                        v-if="row.type === 'object' || row.type === 'array'"
                        :class="VALUE_CLASS[row.type]"
                        >{{
                          row.expandable ? summaryOf(row) : row.type === "array" ? "[]" : "{}"
                        }}</span
                      >
                      <span v-else :class="VALUE_CLASS[row.type]"
                        ><template v-for="(part, i) in hitParts(row.preview)" :key="i"
                          ><mark
                            v-if="part.hit && matchIds.has(row.id)"
                            class="rounded-[3px] bg-primary px-px text-primary-foreground"
                            >{{ part.text }}</mark
                          ><template v-else>{{ part.text }}</template></template
                        ></span
                      >
                      <span
                        class="ml-1 rounded-[5px] border border-border/70 px-1 font-sans text-[10px] leading-4 text-muted-foreground"
                        aria-hidden="true"
                        >{{ TYPE_BADGE[row.type] }}</span
                      >
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <!-- the selected node: its path and the two copy actions -->
            <div
              class="flex min-h-11 flex-wrap items-center gap-2 border-t border-border/60 px-3 py-1.5"
            >
              <template v-if="selectedRow">
                <code class="min-w-0 flex-1 truncate font-mono text-xs" :title="selectedPath">{{
                  selectedPath
                }}</code>
                <CopyButton :text="selectedPath" label="Copy path" toast-title="Path copied" />
                <CopyButton
                  :get-text="() => (selectedRow ? valueText(selectedRow) : '')"
                  label="Copy value"
                  toast-title="Value copied"
                />
              </template>
              <p v-else class="text-xs text-muted-foreground">
                Select a row to copy its value or its JSONPath. Arrow keys move, Right and Left open
                and close.
              </p>
            </div>
            <p v-if="treeBuild.truncated" class="px-3 pb-2 text-xs text-muted-foreground">
              Showing the first 500,000 rows. Collapse a branch to reach the rest.
            </p>
          </template>

          <!-- code view -->
          <div
            v-else-if="showCode"
            :ref="(el) => (codeList.el.value = el as HTMLElement | null)"
            class="mt-2 h-[30rem] max-h-[75vh] overflow-auto border-t border-border/60"
            tabindex="0"
            role="region"
            aria-label="Formatted output"
            @scroll="codeList.onScroll"
          >
            <div
              :style="{ height: `${codeRowCount * CODE_ROW}px` }"
              class="relative"
              :class="wrap ? '' : 'min-w-max'"
            >
              <div
                class="absolute top-0 left-0"
                :class="wrap ? 'right-0' : ''"
                :style="{ transform: `translateY(${codeList.start.value * CODE_ROW}px)` }"
              >
                <div
                  v-for="row in visibleCodeRows"
                  :key="row.index"
                  class="flex h-5 font-mono text-[13px] leading-5 whitespace-pre"
                >
                  <span
                    class="shrink-0 pr-3 pl-3 text-right text-muted-foreground/70 select-none tabular-nums"
                    :style="{ width: `calc(${gutterChars}ch + 1.5rem)` }"
                    aria-hidden="true"
                    >{{ row.lineNumber || "" }}</span><span class="pr-3"
                    ><span
                      v-for="(token, i) in row.tokens"
                      :key="i"
                      :class="TOKEN_CLASS[token.type]"
                      >{{ token.text }}</span
                    ></span
                  >
                </div>
              </div>
            </div>
          </div>

          <!-- row output: validate and JWT -->
          <KeyValueGrid v-else-if="outcome.record" :rows="recordRows" />

          <div v-else class="p-3">
            <EmptyState
              v-if="!input.trim()"
              icon="Braces"
              title="Nothing to format yet"
              hint="Paste JSON on the left, drop a file onto it, or use Open file."
            />
            <p v-else-if="!paused" class="px-1 py-6 text-center text-sm text-muted-foreground">
              No output yet: fix the error above, or press Repair.
            </p>
          </div>
        </div>
      </div>
    </div>

    <!-- document stats -->
    <dl v-if="statChips.length > 0" class="flex flex-wrap gap-2">
      <div
        v-for="chip in statChips"
        :key="chip.label"
        class="flex items-baseline gap-1.5 rounded-[8px] bg-secondary px-2.5 py-1 text-xs shadow-[var(--sh-inset)]"
      >
        <dt class="text-muted-foreground">{{ chip.label }}</dt>
        <dd class="font-mono font-medium tabular-nums">{{ chip.value }}</dd>
      </div>
    </dl>
  </div>
</template>

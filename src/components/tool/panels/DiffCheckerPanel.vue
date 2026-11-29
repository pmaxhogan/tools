<script lang="ts">
/**
 * Set once the visitor clears the worked example. Module scope on purpose: the
 * island remounts on every view transition, and refilling two boxes someone
 * just emptied is the most annoying thing an example could do. Nothing is
 * written to storage.
 */
let exampleDismissed = false;
</script>

<script setup lang="ts">
import {
  computed,
  h,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type FunctionalComponent,
} from "vue";
import { ToolError, type ToolMeta } from "@/tools/types";
import {
  diffDocuments,
  diffInline,
  diffSemantic,
  foldRows,
  formatValue,
  hasSeparator,
  looksBinary,
  run,
  splitDocuments,
  unifiedDiff,
  unifiedItems,
  type DiffMode,
  type DiffResult,
  type InlineResult,
  type Intraline,
  type Segment,
  type SemanticEntry,
} from "@/tools/diff-checker/index";
import { readFragment, writeFragment } from "@/lib/fragment";
import { downloadText } from "@/lib/download";
import { readText } from "@/lib/clipboard";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Segmented } from "@/components/ui/segmented";
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Download,
  Sparkles,
  UnfoldVertical,
  X,
} from "@lucide/vue";
import CopyButton from "../CopyButton.vue";
import EmptyState from "../EmptyState.vue";
import ErrorBanner from "../ErrorBanner.vue";
import FileDrop from "../FileDrop.vue";

/**
 * Bespoke panel for the diff checker: two input boxes and a rendered diff.
 *
 * The generic shell could only offer one box (both texts around a ===== line)
 * and a plain text block. Here each text has its own box, and the result is a
 * real side by side or unified view with line numbers, intraline highlights,
 * folded unchanged regions, and change navigation.
 *
 * Every comparison comes from the pure functions in
 * src/tools/diff-checker/index.ts (rule 27); this file only draws rows. The
 * same module still answers the curl endpoint and the pipelines tool.
 *
 * Every browser read happens in onMounted or a handler, so the server rendered
 * shell never touches window, history, or the DOM.
 */
const props = defineProps<{ meta: ToolMeta }>();

/* ---------------------------------------------------------------- */
/* state                                                             */
/* ---------------------------------------------------------------- */

type View = "split" | "unified";
type Side = "left" | "right";

const DEFAULT_CONTEXT = 3;
const MAX_CONTEXT = 10;
/** Past this many characters the texts stay out of the share link. */
const MAX_SHARE_CHARS = 8000;
/** Rows drawn at once; "Show more" and change navigation raise it. */
const RENDER_STEP = 1500;
/** Inline (word and character) parts drawn at once. */
const INLINE_RENDER_STEP = 20000;
/** Longest the core comparison may hold the main thread before falling back. */
const COMPARE_BUDGET_MS = 1500;

const left = ref("");
const right = ref("");
const leftName = ref("");
const rightName = ref("");

const mode = ref<DiffMode>("lines");
const view = ref<View>("split");
/** True once the visitor (or a shared link) picked a view, so resize stops choosing. */
let viewChosen = false;
const intraline = ref<Intraline>("words");
const ignoreWhitespace = ref(false);
const ignoreCase = ref(false);
const ignoreBlankLines = ref(false);
const context = ref(DEFAULT_CONTEXT);

const lineResult = shallowRef<DiffResult | null>(null);
const inlineResult = shallowRef<InlineResult | null>(null);
const semantic = shallowRef<SemanticEntry[] | null>(null);
const error = ref<{ message: string; fix?: string } | null>(null);

/** Starts of the folds the visitor opened. Reset whenever the diff changes. */
const expanded = ref<Set<number>>(new Set());
const renderLimit = ref(RENDER_STEP);
const inlineLimit = ref(INLINE_RENDER_STEP);
/** Index into blockStarts of the change the navigation is parked on, or -1. */
const currentBlock = ref(-1);

const exampleActive = ref(false);
/** Guards the fragment write so it never fires before the fragment is read. */
const mounted = ref(false);
const rootEl = ref<HTMLElement>();
const diffEl = ref<HTMLElement>();
let debounce: ReturnType<typeof setTimeout> | undefined;
let mediaQuery: MediaQueryList | undefined;

const MODE_OPTIONS = [
  { value: "lines", label: "Lines" },
  { value: "words", label: "Words" },
  { value: "chars", label: "Characters" },
  { value: "json", label: "JSON" },
  { value: "yaml", label: "YAML" },
];
/**
 * Whether there is room for two columns. Below lg the layout toggle is hidden
 * and the diff is always unified; two 12 character columns help nobody. True
 * until mounted so the server render matches a desktop first paint.
 */
const wide = ref(true);
const shownView = computed<View>(() => (wide.value ? view.value : "unified"));

const VIEW_OPTIONS = [
  { value: "split", label: "Side by side" },
  { value: "unified", label: "Unified" },
];
const INTRALINE_OPTIONS = [
  { value: "words", label: "Words" },
  { value: "chars", label: "Characters" },
  { value: "none", label: "Off" },
];

/* ---------------------------------------------------------------- */
/* examples                                                          */
/* ---------------------------------------------------------------- */

interface PanelExample {
  label: string;
  left: string;
  right: string;
  mode: DiffMode;
}

/** meta.ts keeps its examples in the single string form the curl endpoint takes. */
const examples: PanelExample[] = (props.meta.examples ?? []).flatMap((example) => {
  if (!example.input || !hasSeparator(example.input)) return [];
  const [a, b] = splitDocuments(example.input);
  return [
    { label: example.label, left: a, right: b, mode: (example.opts?.mode ?? "lines") as DiffMode },
  ];
});

function loadExample(example: PanelExample) {
  left.value = example.left;
  right.value = example.right;
  leftName.value = "";
  rightName.value = "";
  mode.value = example.mode;
  exampleActive.value = true;
  appliedExample = example;
}

let appliedExample: PanelExample | null = null;

/** Forgets the example without touching the boxes, when a link supplies the texts. */
function dropExample() {
  exampleActive.value = false;
  appliedExample = null;
}

function clearExample() {
  exampleDismissed = true;
  exampleActive.value = false;
  appliedExample = null;
  left.value = "";
  right.value = "";
}

/* ---------------------------------------------------------------- */
/* comparing                                                         */
/* ---------------------------------------------------------------- */

const bothEmpty = computed(() => left.value === "" && right.value === "");

function compare() {
  error.value = null;
  lineResult.value = null;
  inlineResult.value = null;
  semantic.value = null;
  expanded.value = new Set();
  renderLimit.value = RENDER_STEP;
  inlineLimit.value = INLINE_RENDER_STEP;
  currentBlock.value = -1;
  if (bothEmpty.value) return;

  const a = left.value;
  const b = right.value;
  try {
    if (mode.value === "lines") {
      lineResult.value = diffDocuments(a, b, {
        ignoreWhitespace: ignoreWhitespace.value,
        ignoreCase: ignoreCase.value,
        ignoreBlankLines: ignoreBlankLines.value,
        intraline: intraline.value,
        timeoutMs: COMPARE_BUDGET_MS,
      });
    } else if (mode.value === "words" || mode.value === "chars") {
      inlineResult.value = diffInline(a, b, mode.value, {
        ignoreCase: ignoreCase.value,
        timeoutMs: COMPARE_BUDGET_MS,
      });
    } else if (a.trim() !== "" && b.trim() !== "") {
      // A semantic compare needs two documents; one empty box is "still
      // typing", not a parse error worth a red banner.
      semantic.value = diffSemantic(a, b, mode.value);
    }
  } catch (e) {
    error.value =
      e instanceof ToolError
        ? { message: e.message, fix: e.fix }
        : { message: e instanceof Error ? e.message : String(e) };
  }
}

const shareTooLong = computed(() => left.value.length + right.value.length > MAX_SHARE_CHARS);

function syncFragment() {
  if (!mounted.value) return;
  // An untouched example is the page's suggestion, not the visitor's state, so
  // a link copied from a fresh page stays clean.
  if (exampleActive.value) return;
  const opts: Record<string, string> = {};
  if (!shareTooLong.value) {
    if (left.value) opts.a = left.value;
    if (right.value) opts.b = right.value;
  }
  if (mode.value !== "lines") opts.mode = mode.value;
  if (viewChosen) opts.view = view.value;
  if (intraline.value !== "words") opts.hl = intraline.value;
  if (ignoreWhitespace.value) opts.ignoreWhitespace = "true";
  if (ignoreCase.value) opts.ignoreCase = "true";
  if (ignoreBlankLines.value) opts.ignoreBlankLines = "true";
  if (context.value !== DEFAULT_CONTEXT) opts.context = String(context.value);
  writeFragment({ opts });
}

function schedule() {
  clearTimeout(debounce);
  // A big paste gets a longer pause so typing in the other box stays smooth.
  const delay = left.value.length + right.value.length > 200_000 ? 400 : 150;
  debounce = setTimeout(() => {
    compare();
    syncFragment();
  }, delay);
}

watch([left, right], () => {
  if (
    exampleActive.value &&
    appliedExample &&
    (left.value !== appliedExample.left || right.value !== appliedExample.right)
  ) {
    exampleActive.value = false;
  }
  schedule();
});
watch([mode, intraline, ignoreWhitespace, ignoreCase, ignoreBlankLines], () => {
  if (exampleActive.value && appliedExample && mode.value !== appliedExample.mode) {
    exampleActive.value = false;
  }
  schedule();
});
// Context and view only change how the same result is listed.
watch([context, view], () => {
  expanded.value = new Set();
  syncFragment();
});

/* ---------------------------------------------------------------- */
/* the listed rows                                                   */
/* ---------------------------------------------------------------- */

const stats = computed(() => lineResult.value?.stats ?? null);

const foldedItems = computed(() =>
  lineResult.value ? foldRows(lineResult.value.rows, context.value, expanded.value) : [],
);
const unifiedList = computed(() =>
  shownView.value === "unified" ? unifiedItems(foldedItems.value) : [],
);

const activeLength = computed(() =>
  shownView.value === "unified" ? unifiedList.value.length : foldedItems.value.length,
);
const splitVisible = computed(() => foldedItems.value.slice(0, renderLimit.value));
const unifiedVisible = computed(() => unifiedList.value.slice(0, renderLimit.value));
const hiddenRows = computed(() => Math.max(0, activeLength.value - renderLimit.value));

/** Gutter width in ch, sized to the longest line number. */
const gutterStyle = computed(() => {
  const most = Math.max(stats.value?.leftLines ?? 1, stats.value?.rightLines ?? 1);
  return { "--dc-ln": `${String(most).length + 1.5}ch` };
});

/**
 * Expanding removes the button that was just pressed, and focus would fall
 * back to the top of the page. It goes to the row that took the button's
 * place (made focusable for the occasion), or to the diff scroller.
 */
async function focusAfterExpand(row: number | null) {
  await nextTick();
  const scroller = diffEl.value;
  if (!scroller) return;
  const target = row === null ? null : scroller.querySelector<HTMLElement>(`[data-row="${row}"]`);
  if (target) {
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
  } else {
    scroller.focus({ preventScroll: true });
  }
}

/** The sentence beside the +N and -N badges, built whole so it reads cleanly aloud. */
const lineSummary = computed(() => {
  const st = stats.value;
  if (!st) return "";
  const edited = st.changed ? ` (${plural(st.changed, "line")} edited in place)` : "";
  return `${plural(st.additions, "addition")}, ${plural(st.deletions, "deletion")}${edited} in ${plural(st.blocks, "change")}`;
});

function expandFold(start: number) {
  const next = new Set(expanded.value);
  next.add(start);
  expanded.value = next;
  void focusAfterExpand(start);
}

function expandAll() {
  const next = new Set(expanded.value);
  for (const item of foldedItems.value) if (item.type === "fold") next.add(item.start);
  expanded.value = next;
  void focusAfterExpand(null);
}

const hasFolds = computed(() => foldedItems.value.some((item) => item.type === "fold"));

/** The rows [start, end) of the change the navigation is parked on. */
const currentRange = computed<[number, number] | null>(() => {
  const result = lineResult.value;
  if (!result || currentBlock.value < 0) return null;
  const start = result.blockStarts[currentBlock.value];
  if (start === undefined) return null;
  let end = start;
  while (end < result.rows.length && result.rows[end].kind !== "same") end++;
  return [start, end];
});

function isCurrent(index: number): boolean {
  const range = currentRange.value;
  return range !== null && index >= range[0] && index < range[1];
}

async function goToChange(step: 1 | -1) {
  const result = lineResult.value;
  if (!result || result.blockStarts.length === 0) return;
  const count = result.blockStarts.length;
  currentBlock.value =
    currentBlock.value < 0
      ? step === 1
        ? 0
        : count - 1
      : (currentBlock.value + step + count) % count;
  const rowIndex = result.blockStarts[currentBlock.value];

  // The target may sit past the rows drawn so far.
  const position =
    shownView.value === "unified"
      ? unifiedList.value.findIndex((item) => item.type === "line" && item.index === rowIndex)
      : foldedItems.value.findIndex((item) => item.type === "row" && item.index === rowIndex);
  if (position >= renderLimit.value) renderLimit.value = position + RENDER_STEP;

  await nextTick();
  const target = diffEl.value?.querySelector<HTMLElement>(`[data-row="${rowIndex}"]`);
  // Instant, not smooth: DESIGN.md caps motion at 200ms and a long scroll
  // animation would blow through that.
  target?.scrollIntoView({ block: "center", behavior: "auto" });
}

function onKeydown(e: KeyboardEvent) {
  if (mode.value !== "lines" || !lineResult.value) return;
  if (document.querySelector("[data-dismissable-layer]")) return;
  const next = (e.altKey && e.key === "ArrowDown") || (e.key === "F7" && !e.shiftKey);
  const previous = (e.altKey && e.key === "ArrowUp") || (e.key === "F7" && e.shiftKey);
  // Plain n and p also step, but only while focus is not in a text box.
  const el = e.target instanceof HTMLElement ? e.target : null;
  const typing =
    el !== null && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName));
  const plain = !typing && !e.altKey && !e.ctrlKey && !e.metaKey;
  if (next || (plain && e.key === "n")) {
    e.preventDefault();
    void goToChange(1);
  } else if (previous || (plain && e.key === "p")) {
    e.preventDefault();
    void goToChange(-1);
  }
}

/* ---------------------------------------------------------------- */
/* inline and semantic views                                         */
/* ---------------------------------------------------------------- */

const inlineVisible = computed(() => inlineResult.value?.parts.slice(0, inlineLimit.value) ?? []);
const inlineHidden = computed(() =>
  Math.max(0, (inlineResult.value?.parts.length ?? 0) - inlineLimit.value),
);

const semanticCounts = computed(() => {
  const counts = { added: 0, removed: 0, changed: 0 };
  for (const entry of semantic.value ?? []) counts[entry.kind]++;
  return counts;
});

const identical = computed(() => {
  if (mode.value === "lines") return stats.value?.identical === true;
  if (mode.value === "words" || mode.value === "chars")
    return inlineResult.value?.identical === true;
  return semantic.value !== null && semantic.value.length === 0;
});

const waitingForSecondDocument = computed(
  () =>
    (mode.value === "json" || mode.value === "yaml") &&
    !bothEmpty.value &&
    (left.value.trim() === "" || right.value.trim() === ""),
);

const unitNoun = computed(() => (mode.value === "chars" ? "character" : "word"));

function plural(count: number, noun: string): string {
  return `${count.toLocaleString("en-US")} ${noun}${count === 1 ? "" : "s"}`;
}

/* ---------------------------------------------------------------- */
/* output                                                            */
/* ---------------------------------------------------------------- */

function patchText(): string {
  return unifiedDiff(left.value, right.value, {
    context: context.value,
    fromName: leftName.value || "original",
    toName: rightName.value || "changed",
  });
}

const canPatch = computed(() => left.value !== right.value);

function downloadPatch() {
  const text = patchText();
  if (!text) return;
  const base = (rightName.value || leftName.value || "changes").replace(/\.[^.]+$/, "");
  downloadText(text, `${base}.patch`, "text/x-diff");
}

/** The plain text report run() gives the curl endpoint, for the other modes. */
function reportText(): string {
  return run([left.value, right.value], {
    mode: mode.value,
    ignoreWhitespace: ignoreWhitespace.value,
    ignoreCase: ignoreCase.value,
    ignoreBlankLines: ignoreBlankLines.value,
    context: context.value,
  });
}

/* ---------------------------------------------------------------- */
/* inputs                                                            */
/* ---------------------------------------------------------------- */

function countsOf(text: string): string {
  if (text === "") return "Empty";
  const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  return `${plural(lines, "line")}, ${plural(text.length, "character")}`;
}

const leftCounts = computed(() => countsOf(left.value));
const rightCounts = computed(() => countsOf(right.value));

async function onFiles(side: Side, files: File[]) {
  const file = files[0];
  if (!file) return;
  const text = await file.text();
  // A binary file decodes to mojibake that no line diff can say anything
  // useful about, so it is refused with a reason rather than loaded.
  if (looksBinary(text)) {
    toast({
      title: `${file.name} does not look like a text file`,
      description:
        "It was not loaded. Pick a plain text file, such as source code, a config file, or a log.",
      variant: "error",
      durationMs: 6000,
    });
    return;
  }
  if (side === "left") {
    left.value = text;
    leftName.value = file.name;
  } else {
    right.value = text;
    rightName.value = file.name;
  }
}

async function pasteInto(side: Side) {
  const pasted = await readText();
  if (pasted === null) return;
  if (side === "left") {
    left.value = pasted;
    leftName.value = "";
  } else {
    right.value = pasted;
    rightName.value = "";
  }
}

function clearSide(side: Side) {
  if (side === "left") {
    left.value = "";
    leftName.value = "";
  } else {
    right.value = "";
    rightName.value = "";
  }
  // The Clear button disables itself once the box is empty, which drops focus.
  document.getElementById(side === "left" ? "diff-original" : "diff-changed")?.focus();
}

function swap() {
  // Swapping an untouched example keeps it an example, mirrored.
  if (appliedExample) {
    appliedExample = { ...appliedExample, left: appliedExample.right, right: appliedExample.left };
  }
  [left.value, right.value] = [right.value, left.value];
  [leftName.value, rightName.value] = [rightName.value, leftName.value];
}

function setContext(raw: string | number) {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return;
  context.value = Math.min(MAX_CONTEXT, Math.max(0, n));
}

/**
 * What the Context lines box shows. It follows the keyboard while typing and
 * snaps to the value actually in use (clamped to 0..10) on blur, so the box
 * never keeps showing a number the diff is not using.
 */
const contextDraft = ref<string | number>(DEFAULT_CONTEXT);

function onContextInput(raw: string | number) {
  contextDraft.value = raw;
  if (String(raw).trim() !== "") setContext(raw);
}

function onContextBlur() {
  contextDraft.value = context.value;
}

watch(context, (value) => {
  if (Number(contextDraft.value) !== value) contextDraft.value = value;
});

function chooseView(value: string) {
  viewChosen = true;
  view.value = value === "unified" ? "unified" : "split";
}

function onMediaChange(e: MediaQueryListEvent) {
  wide.value = e.matches;
}

/* ---------------------------------------------------------------- */
/* lifecycle                                                         */
/* ---------------------------------------------------------------- */

const MODES: DiffMode[] = ["lines", "words", "chars", "json", "yaml"];

onMounted(() => {
  // Side by side needs room for two columns; below lg the unified view reads better.
  mediaQuery = window.matchMedia("(min-width: 1024px)");
  wide.value = mediaQuery.matches;
  mediaQuery.addEventListener("change", onMediaChange);

  const frag = readFragment();
  const o = frag.opts;
  let hadInput = false;
  let fromLink: [string, string] | null = null;
  if (o.a !== undefined || o.b !== undefined) {
    fromLink = [o.a ?? "", o.b ?? ""];
  } else if (frag.inputs && frag.inputs.some(Boolean)) {
    // The generic shell's two pane form, #i.0=...&i.1=..., in case a link in
    // that shape is ever made for this tool.
    fromLink = [frag.inputs[0] ?? "", frag.inputs[1] ?? ""];
  }
  if (fromLink) {
    hadInput = fromLink[0] !== "" || fromLink[1] !== "";
    if (hadInput) {
      dropExample();
      [left.value, right.value] = fromLink;
    }
  } else if (frag.input) {
    // A link shared before the page had two boxes: both texts in one string.
    hadInput = true;
    dropExample();
    right.value = "";
    if (hasSeparator(frag.input)) [left.value, right.value] = splitDocuments(frag.input);
    else left.value = frag.input;
  }
  if (o.mode && MODES.includes(o.mode as DiffMode)) mode.value = o.mode as DiffMode;
  if (o.view === "split" || o.view === "unified") {
    view.value = o.view;
    viewChosen = true;
  }
  if (o.hl === "words" || o.hl === "chars" || o.hl === "none") intraline.value = o.hl;
  ignoreWhitespace.value = o.ignoreWhitespace === "true";
  ignoreCase.value = o.ignoreCase === "true";
  ignoreBlankLines.value = o.ignoreBlankLines === "true";
  if (o.context !== undefined) setContext(o.context);

  // A shared link always wins over the example.
  if (!hadInput && !exampleDismissed && examples.length > 0) {
    const wanted = examples.find((example) => example.mode === mode.value) ?? examples[0];
    if (wanted.label !== appliedExample?.label) loadExample(wanted);
  }

  mounted.value = true;
  compare();
  document.addEventListener("keydown", onKeydown);
});

onBeforeUnmount(() => {
  clearTimeout(debounce);
  mediaQuery?.removeEventListener("change", onMediaChange);
  document.removeEventListener("keydown", onKeydown);
});

/*
 * The first state is computed during setup, not in onMounted, so the server
 * render already holds the worked example and its diff. Mounting used to turn
 * an empty panel into a full one, which pushed the page copy down after first
 * paint. A shared link still replaces this in onMounted.
 */
if (!exampleDismissed && examples.length > 0) {
  loadExample(examples[0]);
  compare();
}

/* ---------------------------------------------------------------- */
/* cell text                                                         */
/* ---------------------------------------------------------------- */

/**
 * The text of one diff cell. A render function rather than template markup
 * because the cell is `white-space: pre-wrap`: any whitespace a formatter puts
 * between template tags would show up as part of the visitor's text.
 *
 * It must render the same nodes on the server and in the browser, or hydration
 * reports a mismatch. Server HTML cannot express an empty text node or keep two
 * adjacent text nodes apart, so the cell is one <span>: an empty line or a
 * missing side renders it with no children at all, and the segments arrive
 * from the logic layer already merged, so plain text and <mark> alternate.
 */
const CellText: FunctionalComponent<{ text: string | null; segs?: Segment[] }> = (p) => {
  if (p.segs) {
    return h(
      "span",
      p.segs
        .filter((seg) => seg.text !== "")
        .map((seg) => (seg.changed ? h("mark", { class: "dc-seg" }, seg.text) : seg.text)),
    );
  }
  return p.text ? h("span", p.text) : h("span");
};
CellText.props = ["text", "segs"];
</script>

<template>
  <div
    ref="rootEl"
    class="flex flex-col gap-4 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6"
  >
    <!-- inputs -->
    <div class="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-stretch">
      <FileDrop
        bare
        :interactive="false"
        class="rounded-[10px] has-[textarea:focus-visible]:ring-3 has-[textarea:focus-visible]:ring-ring/50"
        @files="(files) => onFiles('left', files)"
      >
        <template #default="{ open }">
          <div
            class="flex min-h-10 flex-wrap items-center justify-between gap-2 px-3 pt-2"
            @click.stop
          >
            <div class="flex min-w-0 items-baseline gap-2">
              <label
                for="diff-original"
                class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
                >Original</label
              >
              <span v-if="leftName" class="truncate text-xs font-medium">{{ leftName }}</span>
            </div>
            <div class="flex items-center gap-0.5">
              <Button variant="ghost" size="sm" @click="pasteInto('left')">
                <ClipboardPaste class="size-4" />
                Paste
              </Button>
              <Button variant="ghost" size="sm" @click="open">Open file…</Button>
              <CopyButton :text="left" :disabled="!left" toast-title="Original copied" />
              <Button
                variant="ghost"
                size="sm"
                aria-label="Clear the original text"
                :disabled="!left"
                @click="clearSide('left')"
              >
                <X class="size-4" />
              </Button>
            </div>
          </div>
          <Textarea
            id="diff-original"
            v-model="left"
            placeholder="Paste the original text, or drop a file here…"
            spellcheck="false"
            autocapitalize="off"
            autocomplete="off"
            class="max-h-80 min-h-40 overflow-y-auto border-0 bg-transparent font-mono text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <p class="px-3 pb-2 text-xs text-muted-foreground tabular-nums" @click.stop>
            {{ leftCounts }}
          </p>
        </template>
      </FileDrop>

      <div class="flex items-center justify-center lg:flex-col">
        <Button
          variant="outline"
          size="sm"
          aria-label="Swap the original and changed texts"
          :disabled="bothEmpty"
          @click="swap"
        >
          <ArrowLeftRight class="size-4 max-lg:rotate-90" />
          <span class="lg:sr-only">Swap</span>
        </Button>
      </div>

      <FileDrop
        bare
        :interactive="false"
        class="rounded-[10px] has-[textarea:focus-visible]:ring-3 has-[textarea:focus-visible]:ring-ring/50"
        @files="(files) => onFiles('right', files)"
      >
        <template #default="{ open }">
          <div
            class="flex min-h-10 flex-wrap items-center justify-between gap-2 px-3 pt-2"
            @click.stop
          >
            <div class="flex min-w-0 items-baseline gap-2">
              <label
                for="diff-changed"
                class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
                >Changed</label
              >
              <span v-if="rightName" class="truncate text-xs font-medium">{{ rightName }}</span>
            </div>
            <div class="flex items-center gap-0.5">
              <Button variant="ghost" size="sm" @click="pasteInto('right')">
                <ClipboardPaste class="size-4" />
                Paste
              </Button>
              <Button variant="ghost" size="sm" @click="open">Open file…</Button>
              <CopyButton :text="right" :disabled="!right" toast-title="Changed text copied" />
              <Button
                variant="ghost"
                size="sm"
                aria-label="Clear the changed text"
                :disabled="!right"
                @click="clearSide('right')"
              >
                <X class="size-4" />
              </Button>
            </div>
          </div>
          <Textarea
            id="diff-changed"
            v-model="right"
            placeholder="Paste the changed text, or drop a file here…"
            spellcheck="false"
            autocapitalize="off"
            autocomplete="off"
            class="max-h-80 min-h-40 overflow-y-auto border-0 bg-transparent font-mono text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <p class="px-3 pb-2 text-xs text-muted-foreground tabular-nums" @click.stop>
            {{ rightCounts }}
          </p>
        </template>
      </FileDrop>
    </div>

    <div v-if="exampleActive" class="-mt-1">
      <span
        class="inline-flex max-w-full items-center gap-1.5 rounded-[8px] border bg-card py-1 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
      >
        <Sparkles class="size-3.5 shrink-0 text-muted-foreground" />
        <span class="truncate font-medium">Example input</span>
        <button
          type="button"
          aria-label="Clear example"
          class="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          @click="clearExample"
        >
          <X class="size-3.5" />
        </button>
      </span>
    </div>

    <!-- options -->
    <div class="flex flex-wrap items-end gap-x-5 gap-y-3">
      <div class="flex flex-col gap-1.5">
        <span class="text-xs text-muted-foreground">Compare by</span>
        <Segmented
          :model-value="mode"
          :options="MODE_OPTIONS"
          label="Compare by"
          @update:model-value="(v) => (mode = v as DiffMode)"
        />
      </div>

      <template v-if="mode === 'lines'">
        <div class="flex flex-col gap-1.5">
          <span class="text-xs text-muted-foreground">Highlight inside lines</span>
          <Segmented
            :model-value="intraline"
            :options="INTRALINE_OPTIONS"
            label="Highlight inside lines"
            @update:model-value="(v) => (intraline = v as Intraline)"
          />
        </div>
        <div class="flex w-24 flex-col gap-1.5">
          <Label for="diff-context" class="text-xs text-muted-foreground">Context lines</Label>
          <Input
            id="diff-context"
            type="number"
            inputmode="numeric"
            min="0"
            :max="MAX_CONTEXT"
            step="1"
            class="h-8"
            :model-value="contextDraft"
            @update:model-value="onContextInput"
            @blur="onContextBlur"
          />
        </div>
      </template>

      <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
        <div v-if="mode === 'lines'" class="flex items-center gap-2">
          <Switch
            id="diff-ignore-ws"
            v-model="ignoreWhitespace"
            class="relative after:absolute after:-inset-x-1 after:-inset-y-2 after:content-['']"
          />
          <Label for="diff-ignore-ws" class="cursor-pointer py-1.5 text-sm font-normal"
            >Ignore whitespace</Label
          >
        </div>
        <div v-if="mode !== 'json' && mode !== 'yaml'" class="flex items-center gap-2">
          <Switch
            id="diff-ignore-case"
            v-model="ignoreCase"
            class="relative after:absolute after:-inset-x-1 after:-inset-y-2 after:content-['']"
          />
          <Label for="diff-ignore-case" class="cursor-pointer py-1.5 text-sm font-normal"
            >Ignore case</Label
          >
        </div>
        <div v-if="mode === 'lines'" class="flex items-center gap-2">
          <Switch
            id="diff-ignore-blank"
            v-model="ignoreBlankLines"
            class="relative after:absolute after:-inset-x-1 after:-inset-y-2 after:content-['']"
          />
          <Label for="diff-ignore-blank" class="cursor-pointer py-1.5 text-sm font-normal"
            >Ignore blank lines</Label
          >
        </div>
      </div>
    </div>

    <ErrorBanner v-if="error" :message="error.message" :hint="error.fix" />

    <!-- nothing to compare yet -->
    <EmptyState
      v-else-if="bothEmpty"
      title="Nothing to compare yet"
      hint="Paste or drop the original text on the left and the changed text on the right. The comparison updates as you type."
      icon="GitCompare"
    >
      <template v-if="examples.length" #actions>
        <Button
          v-for="example in examples"
          :key="example.label"
          variant="outline"
          size="sm"
          @click="loadExample(example)"
        >
          <Sparkles class="size-4" />
          {{ example.label }}
        </Button>
      </template>
    </EmptyState>

    <EmptyState
      v-else-if="waitingForSecondDocument"
      :title="`Add ${mode === 'json' ? 'JSON' : 'YAML'} to both boxes`"
      hint="This mode parses both sides and compares the values by path, so it needs two documents."
      icon="GitCompare"
    />

    <!-- ============================ lines ============================ -->
    <section
      v-else-if="mode === 'lines' && lineResult && stats"
      class="flex flex-col gap-2"
      aria-label="Differences"
    >
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" role="status">
          <template v-if="stats.identical">
            <span class="font-medium text-[color:var(--positive)]"
              >The two texts are identical</span
            >
            <span class="text-muted-foreground">{{ plural(stats.leftLines, "line") }}</span>
          </template>
          <template v-else>
            <span
              aria-hidden="true"
              class="font-mono font-medium text-[color:var(--positive)] tabular-nums"
              >+{{ stats.additions.toLocaleString("en-US") }}</span
            >
            <span aria-hidden="true" class="font-mono font-medium text-destructive tabular-nums"
              >-{{ stats.deletions.toLocaleString("en-US") }}</span
            >
            <span class="text-muted-foreground">{{ lineSummary }}</span>
          </template>
        </p>

        <div class="flex flex-wrap items-center gap-1.5">
          <template v-if="!stats.identical">
            <span class="text-xs text-muted-foreground tabular-nums">
              {{ currentBlock >= 0 ? currentBlock + 1 : 0 }} of {{ stats.blocks }}
            </span>
            <Button
              variant="outline"
              size="sm"
              aria-label="Previous change"
              title="Previous change (Alt+Up)"
              @click="goToChange(-1)"
            >
              <ChevronUp class="size-4" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-label="Next change"
              title="Next change (Alt+Down)"
              @click="goToChange(1)"
            >
              <ChevronDown class="size-4" />
            </Button>
            <Button v-if="hasFolds" variant="ghost" size="sm" @click="expandAll">
              <UnfoldVertical class="size-4" />
              Expand all
            </Button>
          </template>
          <Segmented
            v-if="wide"
            :model-value="view"
            :options="VIEW_OPTIONS"
            label="Layout"
            @update:model-value="chooseView"
          />
        </div>
      </div>

      <p v-if="lineResult.approximate" class="text-xs text-muted-foreground">
        These texts are very large and very different, so the changed region is shown as one block
        of removals followed by one block of additions rather than matched line by line.
      </p>
      <p v-if="lineResult.intralineCapped" class="text-xs text-muted-foreground">
        Some changed lines are too long or too numerous for highlights inside the line, so those are
        marked as whole lines.
      </p>
      <p v-if="lineResult.lineEndingsDiffer" class="text-xs text-muted-foreground">
        The two texts use different line endings (CRLF and LF). That is not counted as a change
        here, but the patch below records it.
      </p>
      <p v-if="lineResult.finalNewlineDiffers" class="text-xs text-muted-foreground">
        Only one of the texts ends with a newline. That is not counted as a change here, but the
        patch below records it.
      </p>

      <div
        v-if="!stats.identical"
        ref="diffEl"
        class="dc-diff max-h-[70vh] overflow-auto rounded-[10px] bg-secondary font-mono text-[13px] leading-[1.55] shadow-[var(--sh-inset)]"
        :style="gutterStyle"
        tabindex="0"
        role="group"
        :aria-label="shownView === 'split' ? 'Side by side differences' : 'Unified differences'"
      >
        <template v-if="shownView === 'split'">
          <template
            v-for="item in splitVisible"
            :key="item.type === 'fold' ? `f${item.start}` : item.index"
          >
            <button
              v-if="item.type === 'fold'"
              type="button"
              class="dc-fold"
              @click="expandFold(item.start)"
            >
              <UnfoldVertical class="size-3.5" aria-hidden="true" />
              Show {{ plural(item.count, "unchanged line") }}
            </button>
            <div
              v-else
              class="dc-row dc-split"
              :class="isCurrent(item.index) ? 'dc-current' : undefined"
              :data-row="item.index"
            >
              <span class="dc-ln">{{ item.row.leftNo ?? "" }}</span>
              <div
                class="dc-cell"
                :data-k="
                  item.row.left === null ? 'void' : item.row.kind === 'same' ? 'same' : 'remove'
                "
              >
                <CellText :text="item.row.left" :segs="item.row.leftSegs" />
              </div>
              <span class="dc-ln dc-mid">{{ item.row.rightNo ?? "" }}</span>
              <div
                class="dc-cell"
                :data-k="
                  item.row.right === null ? 'void' : item.row.kind === 'same' ? 'same' : 'add'
                "
              >
                <CellText :text="item.row.right" :segs="item.row.rightSegs" />
              </div>
            </div>
          </template>
        </template>

        <template v-else>
          <template
            v-for="item in unifiedVisible"
            :key="item.type === 'fold' ? `f${item.start}` : `${item.kind}${item.index}`"
          >
            <button
              v-if="item.type === 'fold'"
              type="button"
              class="dc-fold"
              @click="expandFold(item.start)"
            >
              <UnfoldVertical class="size-3.5" aria-hidden="true" />
              Show {{ plural(item.count, "unchanged line") }}
            </button>
            <div
              v-else
              class="dc-row dc-unified"
              :class="isCurrent(item.index) ? 'dc-current' : undefined"
              :data-row="item.index"
            >
              <span class="dc-ln">{{ item.leftNo ?? "" }}</span>
              <span class="dc-ln">{{ item.rightNo ?? "" }}</span>
              <div class="dc-cell" :data-k="item.kind">
                <CellText :text="item.text" :segs="item.segs" />
              </div>
            </div>
          </template>
        </template>

        <div v-if="hiddenRows > 0" class="flex justify-center p-3">
          <Button variant="outline" size="sm" @click="renderLimit += RENDER_STEP * 2">
            Show more ({{ hiddenRows.toLocaleString("en-US") }} rows not drawn yet)
          </Button>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-xs text-muted-foreground">
          <template v-if="!stats.identical">
            Step through changes with <kbd class="dc-kbd">Alt</kbd> +
            <kbd class="dc-kbd">Down</kbd> and <kbd class="dc-kbd">Alt</kbd> +
            <kbd class="dc-kbd">Up</kbd>.
          </template>
          <template v-if="canPatch">
            The patch is always exact: it ignores the ignore switches.
          </template>
        </p>
        <div class="flex items-center gap-1.5">
          <CopyButton
            :get-text="patchText"
            :disabled="!canPatch"
            label="Copy patch"
            variant="outline"
            toast-title="Unified diff copied"
          />
          <Button variant="outline" size="sm" :disabled="!canPatch" @click="downloadPatch">
            <Download class="size-4" />
            Download .patch
          </Button>
        </div>
      </div>
    </section>

    <!-- ======================= words / characters ==================== -->
    <section
      v-else-if="(mode === 'words' || mode === 'chars') && inlineResult"
      class="flex flex-col gap-2"
      aria-label="Differences"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="flex flex-wrap items-center gap-x-3 text-sm" role="status">
          <span v-if="identical" class="font-medium text-[color:var(--positive)]"
            >The two texts are identical</span
          >
          <template v-else>
            <span
              aria-hidden="true"
              class="font-mono font-medium text-[color:var(--positive)] tabular-nums"
              >+{{ inlineResult.additions.toLocaleString("en-US") }}</span
            >
            <span aria-hidden="true" class="font-mono font-medium text-destructive tabular-nums"
              >-{{ inlineResult.deletions.toLocaleString("en-US") }}</span
            >
            <span class="text-muted-foreground">
              {{ plural(inlineResult.additions, unitNoun) }} added,
              {{ plural(inlineResult.deletions, unitNoun) }} removed
            </span>
          </template>
        </p>
        <CopyButton
          v-if="!identical"
          :get-text="reportText"
          label="Copy marked text"
          variant="outline"
          toast-title="Marked text copied"
        />
      </div>
      <div
        v-if="!identical"
        class="dc-inline max-h-[70vh] overflow-auto rounded-[10px] bg-secondary px-4 py-3 font-mono text-sm leading-[1.6] shadow-[var(--sh-inset)]"
        tabindex="0"
        role="group"
        aria-label="Inline differences"
      >
        <template v-for="(part, i) in inlineVisible" :key="i">
          <ins v-if="part.kind === 'add'" class="dc-ins">{{ part.text }}</ins>
          <del v-else-if="part.kind === 'remove'" class="dc-del">{{ part.text }}</del>
          <template v-else>{{ part.text }}</template>
        </template>
      </div>
      <div v-if="inlineHidden > 0" class="flex justify-center">
        <Button variant="outline" size="sm" @click="inlineLimit += INLINE_RENDER_STEP">
          Show more of the text
        </Button>
      </div>
    </section>

    <!-- ========================= JSON / YAML ========================= -->
    <section
      v-else-if="(mode === 'json' || mode === 'yaml') && semantic"
      class="flex flex-col gap-2"
      aria-label="Differences"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="flex flex-wrap items-center gap-x-3 text-sm" role="status">
          <span v-if="identical" class="font-medium text-[color:var(--positive)]">
            No semantic differences: the two documents hold the same values
          </span>
          <span v-else class="text-muted-foreground">
            {{ plural(semanticCounts.changed, "value") }} changed, {{ semanticCounts.added }} added,
            {{ semanticCounts.removed }} removed
          </span>
        </p>
        <CopyButton
          v-if="!identical"
          :get-text="reportText"
          label="Copy report"
          variant="outline"
          toast-title="Report copied"
        />
      </div>
      <div
        v-if="!identical"
        class="max-h-[70vh] overflow-auto rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
      >
        <table class="w-full min-w-[36rem] border-collapse text-left font-mono text-[13px]">
          <thead class="sticky top-0 bg-secondary text-xs text-muted-foreground">
            <tr>
              <th scope="col" class="px-3 py-2 font-medium">Change</th>
              <th scope="col" class="px-3 py-2 font-medium">Path</th>
              <th scope="col" class="px-3 py-2 font-medium">Original</th>
              <th scope="col" class="px-3 py-2 font-medium">Changed</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in semantic" :key="`${entry.kind}:${entry.path}`" class="border-t">
              <td class="px-3 py-1.5 align-top font-sans text-xs font-medium">
                <span
                  :class="
                    entry.kind === 'added'
                      ? 'text-[color:var(--positive)]'
                      : entry.kind === 'removed'
                        ? 'text-destructive'
                        : 'text-foreground'
                  "
                  >{{ entry.kind }}</span
                >
              </td>
              <td class="px-3 py-1.5 align-top break-words">{{ entry.path }}</td>
              <td class="px-3 py-1.5 align-top break-words">
                <span v-if="entry.kind !== 'added'" class="dc-del-soft">{{
                  formatValue(entry.before)
                }}</span>
              </td>
              <td class="px-3 py-1.5 align-top break-words">
                <span v-if="entry.kind !== 'removed'" class="dc-ins-soft">{{
                  formatValue(entry.after)
                }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <p v-if="shareTooLong && !exampleActive" class="text-xs text-muted-foreground">
      These texts are too long to fit in a share link, so a copied link carries the settings only.
    </p>
  </div>
</template>

<!--
  Not scoped: the cell text is drawn by a render function whose <mark> nodes
  would not carry this component's scope id. Every class is dc- prefixed.
-->
<style>
.dc-diff {
  --dc-remove: color-mix(in oklab, var(--destructive) 11%, transparent);
  --dc-remove-strong: color-mix(in oklab, var(--destructive) 30%, transparent);
  --dc-add: color-mix(in oklab, var(--positive) 14%, transparent);
  --dc-add-strong: color-mix(in oklab, var(--positive) 34%, transparent);
}

.dc-row {
  display: grid;
}
.dc-split {
  grid-template-columns: var(--dc-ln) minmax(0, 1fr) var(--dc-ln) minmax(0, 1fr);
}
.dc-unified {
  grid-template-columns: var(--dc-ln) var(--dc-ln) minmax(0, 1fr);
}

.dc-ln {
  padding: 0 0.6ch;
  text-align: right;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
  user-select: none;
}
.dc-mid {
  box-shadow: inset 1px 0 0 var(--border);
}

.dc-cell {
  position: relative;
  min-height: 1.55em;
  padding: 0 1ch 0 2.4ch;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dc-cell[data-k="remove"] {
  background: var(--dc-remove);
}
.dc-cell[data-k="add"] {
  background: var(--dc-add);
}
.dc-cell[data-k="void"] {
  background: color-mix(in oklab, var(--muted-foreground) 7%, transparent);
}
/* The sign is generated content so a copied selection holds only the text. */
.dc-cell[data-k="remove"]::before,
.dc-cell[data-k="add"]::before {
  position: absolute;
  left: 0.8ch;
  font-weight: 600;
}
.dc-cell[data-k="remove"]::before {
  content: "-";
  color: var(--destructive);
}
.dc-cell[data-k="add"]::before {
  content: "+";
  color: var(--positive);
}

.dc-seg {
  border-radius: 3px;
  color: inherit;
  background: transparent;
}
.dc-cell[data-k="remove"] .dc-seg {
  background: var(--dc-remove-strong);
}
.dc-cell[data-k="add"] .dc-seg {
  background: var(--dc-add-strong);
}

.dc-current .dc-ln {
  color: var(--primary);
  font-weight: 600;
}
.dc-current .dc-ln:first-child {
  box-shadow: inset 3px 0 0 var(--primary);
}

.dc-fold {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  padding: 0.3rem 0.75rem;
  font-family: var(--font-sans, inherit);
  font-size: 12px;
  color: var(--muted-foreground);
  background: color-mix(in oklab, var(--muted-foreground) 9%, transparent);
  transition: color 120ms ease-out;
  outline: none;
}
.dc-fold:hover {
  color: var(--foreground);
}
.dc-fold:focus-visible {
  box-shadow: inset 0 0 0 2px var(--ring);
}

.dc-inline {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dc-ins,
.dc-ins-soft {
  border-radius: 3px;
  text-decoration: none;
  background: color-mix(in oklab, var(--positive) 30%, transparent);
}
.dc-del,
.dc-del-soft {
  border-radius: 3px;
  background: color-mix(in oklab, var(--destructive) 26%, transparent);
}
.dc-del {
  text-decoration: line-through;
  text-decoration-color: color-mix(in oklab, var(--destructive) 70%, transparent);
}

.dc-kbd {
  border-radius: 8px;
  padding: 0.05rem 0.4rem;
  font-family: inherit;
  font-size: 11px;
  background: var(--secondary);
  box-shadow: inset 0 0 0 1px var(--border);
}
</style>

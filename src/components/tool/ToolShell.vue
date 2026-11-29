<script lang="ts">
/**
 * Slugs whose worked example the visitor has cleared. Module scope on purpose:
 * the island remounts on every view transition, and re-filling a box someone
 * just emptied is the most annoying thing an example could do. It is a
 * session-lifetime preference, so nothing is written to storage.
 */
const dismissedExamples = new Set<string>();
</script>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  shallowRef,
  watch,
} from "vue";
import type { OptionSpec, SelectOptionSpec, ToolExample, ToolMeta } from "@/tools/types";
import { ToolError, type ToolLogic } from "@/tools/types";
import { loaders } from "@/tools/loaders";
import { coerceOpts, readFragment, withoutSensitiveOpts, writeFragment } from "@/lib/fragment";
import {
  exampleIndexForFragment,
  exampleIndexForOpts,
  modeOptionKeys,
  examplePaneTexts,
  exampleOptsToState,
  hasExampleText,
  inputPlaceholderFor,
  isTextLike,
  pickExample,
  quickEntryPlaceholder,
} from "@/lib/examples";
import { visibleOptions } from "@/lib/option-visibility";
import { flattenSelectOptions, shouldRenderSegmented } from "@/lib/select-options";
import { parseFields } from "@/lib/fields";
import { formatBytes } from "@/lib/format";
import { recordToRows, rowsToText } from "@/lib/key-value";
import { looksAligned } from "@/lib/output-text";
import { copyText } from "@/lib/clipboard";
import { installToolShortcuts } from "@/lib/shortcuts";
import {
  clearCarriedInput,
  getCarriedInput,
  setCarriedInput,
  shouldOfferCarried,
  subscribeCarriedInput,
  type CarriedInput,
} from "@/lib/carry-input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ArrowLeftRight, ChevronRight, RefreshCw, Sparkles, Undo2, X } from "@lucide/vue";
import ExampleChip from "./ExampleChip.vue";
import FieldsForm from "./FieldsForm.vue";
import FileDrop from "./FileDrop.vue";
import InputPane from "./InputPane.vue";
import OptionControl from "./OptionControl.vue";
import OutputView from "./OutputView.vue";
import ShortcutSheet from "./ShortcutSheet.vue";

/**
 * The generic tool island. Renders input (paste / drop / file picker),
 * schema-driven options, and output with copy actions. State round-trips
 * through the URL fragment. Tools needing bespoke UI provide their own
 * island instead; this shell covers the common shape.
 */
const props = defineProps<{ meta: ToolMeta }>();

// Shared components (FileDrop, ShareLinkButton, ...) read these instead of
// taking the whole meta as a prop. PanelHost already provides both for every
// panel it mounts, including this one, but ToolShell provides them again so
// the generic shell always has them even if it is ever mounted on its own.
provide("toolSlug", props.meta.slug);
provide("toolName", props.meta.name);

/** The shell's own root element, so the Esc shortcut can tell whether focus sits inside it. */
const rootEl = ref<HTMLElement>();

/** Opened by the `?` shortcut; see installToolShortcuts below. */
const shortcutSheetOpen = ref(false);

/**
 * Tools whose string output is wide "ASCII art" rows rather than prose: each
 * row is meaningful as a whole line, so the generic word-wrapping the shell
 * gives every other string output would slice a row (and the glyph it draws)
 * in half. These scroll horizontally instead of wrapping. Keyed off the slug
 * rather than a new meta field so every other string-output tool is
 * untouched by this change.
 */
const HORIZONTAL_SCROLL_TOOLS = new Set(["figlet", "terminal-qr-code"]);
/** Drawn with block characters: also needs a tight line height (see OutputView). */
const BLOCK_ART_TOOLS = new Set(["terminal-qr-code"]);
const declaredNowrap =
  HORIZONTAL_SCROLL_TOOLS.has(props.meta.slug) || props.meta.outputStyle !== undefined;
const tightOutput = BLOCK_ART_TOOLS.has(props.meta.slug) || props.meta.outputStyle === "art";

const hasInput = props.meta.input !== "none";
const acceptsFiles = props.meta.input === "File" || props.meta.input.startsWith("image/");

/** Types whose `run()` takes raw bytes; everything else stays a string. */
const BINARY_INPUTS: string[] = ["File", "image/*", "image/png", "application/octet-stream"];
const isBinary = computed(() => BINARY_INPUTS.includes(props.meta.input));

/**
 * Set when the text box is a shorthand shortcut rather than the main event
 * (a "6x4TB raidz2" line, a pasted slicer summary). The options alone are a
 * complete UI for those tools, so they read options-first and the box lives
 * under a toggle.
 */
/**
 * Several separate text panes instead of the one box (`ToolMeta.inputs`): an
 * original and a patch, two revisions of a file. `run()` then receives a
 * `string[]`, one text per pane, so no separator line is ever involved and a
 * document that happens to contain one cannot be split in the wrong place.
 * Text only: a byte input keeps the single well.
 */
const paneSpecs = hasInput && !isBinary.value ? (props.meta.inputs ?? []) : [];
const multi = paneSpecs.length > 1;
const panes = ref<string[]>(paneSpecs.map(() => ""));
const canSwap = multi && paneSpecs.length === 2 && props.meta.swapInputs === true;

const quickEntry = multi ? undefined : props.meta.inputOptional;
const quickEntryOpen = ref(false);

/**
 * A labeled form over a `key=value` shorthand (`ToolMeta.fields`). The form is
 * a second view of the same `input` string, so everything downstream of it
 * (run, the fragment, examples, the carry) is untouched. Not combined with
 * panes or a quick-entry box, which are different answers to the same
 * question of what the input area should be.
 */
const fieldSpecs = !multi && !quickEntry && !isBinary.value ? (props.meta.fields ?? []) : [];
const hasFields = fieldSpecs.length > 0;
/** The visitor asked for the raw text box with "Type it instead". */
const rawOpen = ref(false);

/**
 * `inputStyle: "line"`: the input is one short token (a number, a date, a
 * CIDR), so the box is one line tall and there is no file button. Not combined
 * with panes, fields, a quick-entry box, or a byte input.
 */
const lineStyle =
  hasInput &&
  !multi &&
  !quickEntry &&
  !hasFields &&
  !isBinary.value &&
  props.meta.inputStyle === "line";

/**
 * What the button under a no-input tool does (`ToolMeta.regenerate`). `false`
 * hides it: the output follows the options live and pressing it would change
 * nothing. "manual" means an option edit must not replace the output (a key
 * pair someone may already have copied); only the button does.
 */
const regenerateMode = props.meta.regenerate;
const showRegenerate = !hasInput && regenerateMode !== false;
/** Options were edited on a "manual" tool since the output was generated. */
const optionsPending = ref(false);

/** Examples the textarea can hold, and examples that arrive as a sample file. */
const textExamples: ToolExample[] = isTextLike(props.meta.input)
  ? (props.meta.examples ?? []).filter((example) => hasExampleText(props.meta, example))
  : [];
/** The options an example follows across in its looser, mode-only way. */
const exampleModeKeys = modeOptionKeys(props.meta);
type FileExample = ToolExample & { file: string };
const fileExamples: FileExample[] = (props.meta.examples ?? []).filter(
  (example): example is FileExample => example.file !== undefined,
);

const input = ref("");
/** Bytes of the loaded file, for binary tools only. Never hits the fragment. */
const fileBytes = shallowRef<Uint8Array | null>(null);
const fileName = ref("");
const fileSize = ref(0);

function defaultOpts(): Record<string, unknown> {
  return Object.fromEntries((props.meta.options ?? []).map((o) => [o.id, o.default]));
}

const opts = ref<Record<string, unknown>>(defaultOpts());
const output = ref<string | Record<string, string> | null>(null);
const error = ref<{ message: string; fix?: string; detail?: string } | null>(null);
/**
 * The output on screen is from the last run that worked, not from the current
 * input and options, because the current ones were rejected. It stays, dimmed,
 * under the error instead of vanishing: one out of range number should not
 * blank a result the visitor was reading.
 */
const outputStale = ref(false);

/**
 * The options that apply right now (`OptionSpec.visibleWhen`). A hidden option
 * keeps its value in `opts` and is still passed to run().
 */
const shownOptions = computed(() => visibleOptions(props.meta.options, opts.value));

/**
 * A segmented control with long labels needs the width of two grid cells, or
 * its last segment runs past the edge of its own track on a narrow screen.
 */
function optionSpan(spec: OptionSpec): string | undefined {
  if (spec.kind !== "select" || !shouldRenderSegmented(spec)) return undefined;
  const width = segmentedWidth(spec);
  if (width > 56) return "col-span-full";
  return width > 26 ? "min-[420px]:col-span-2" : undefined;
}

/**
 * Whether the string output starts with wrapping off. Declared by the tool
 * (`outputStyle`, or the slug lists above), or read off the text itself: a
 * table drawn with spaces loses its alignment the moment a phone wraps it, so
 * that one scrolls sideways instead. The visitor can still flip the toggle.
 */
const scrollsHorizontally = computed(
  () => declaredNowrap || (typeof output.value === "string" && looksAligned(output.value)),
);

/**
 * Columns a segmented control needs. Each segment is roughly its label plus
 * padding; a group too wide for one cell takes two, and one too wide for two
 * takes the whole row, rather than wrapping its segments onto extra lines.
 */
function segmentedWidth(spec: SelectOptionSpec): number {
  return flattenSelectOptions(spec).reduce((sum, option) => sum + option.label.length + 3, 0);
}

/** One column on a phone, where two would wrap every label to three lines. */
const OPTION_GRID = "grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4";

/**
 * Whether the tool's own output says how it read the quick-entry text (a
 * "Quick entry" row). It knows whether the text was used or ignored as junk,
 * so the shell's generic "this box takes the place of the options" notice
 * stands down rather than contradict it.
 */
const toolNotesQuickEntry = computed(
  () =>
    output.value !== null &&
    typeof output.value === "object" &&
    Object.prototype.hasOwnProperty.call(output.value, "Quick entry"),
);

/** True while the box still holds exactly the example text the shell put there. */
const exampleActive = ref(false);
const exampleIndex = ref(0);
const sampleLoading = ref(false);
let appliedExampleInput = "";
let appliedExamplePanes: string[] = [];
let appliedExampleOpts: Record<string, unknown> = {};
/** Option state from before the example landed, so clearing restores it. */
let optsBeforeExample: Record<string, unknown> | null = null;
/**
 * True while the box still holds the text the shell last put there, even after
 * an option change found no example for itself and the chip went away. A later
 * option change that does have an example then still follows to it.
 */
let exampleFollowable = false;

/** The example picker, when a tool ships more than one worked example. */
const exampleSpec: SelectOptionSpec = {
  kind: "select",
  id: `${props.meta.slug}-example`,
  label: "Example",
  default: "0",
  options: textExamples.map((example, index) => ({
    value: String(index),
    label: example.label,
    synonyms: [],
  })),
};

/** Narrows the picker for known types; leaves it open for File and raw bytes. */
const acceptAttr = computed(() => {
  if (props.meta.input === "image/*" || props.meta.input === "image/png") return props.meta.input;
  if (acceptsFiles || isBinary.value) return undefined;
  return "text/*,.json,.csv,.txt";
});

/* ---------------------------------------------------------------- */
/* cross tool carry                                                  */
/* ---------------------------------------------------------------- */

/*
 * FileDrop owns the file half of this: it stores whatever file it receives and
 * offers a matching one from another tool as its own chip. The text half lives
 * here, because only the shell knows what is in the box. Both halves share the
 * one in memory store in src/lib/carry-input.ts, so nothing is persisted.
 */

const carried = ref<CarriedInput | null>(getCarriedInput());
/** Set by the chip's x, so a dismissed offer stays dismissed for this mount. */
const carriedTextDismissed = ref(false);
/** Whether the page was opened on a shared link that already carries an input. */
const fragmentHadInput = ref(false);
let unsubscribeCarried: (() => void) | null = null;

const carriedText = computed(() => {
  // A carried text has no obvious pane to land in, so multi pane tools neither
  // offer one nor (see carryTextInput) hand theirs on.
  if (!hasInput || multi || carriedTextDismissed.value) return null;
  const value = carried.value;
  if (!value || value.kind !== "text" || !value.text) return null;
  if (!shouldOfferCarried(value, props.meta.slug)) return null;
  // Only offered into an empty box, and never over a shared link's own input.
  if (input.value || fileBytes.value || fragmentHadInput.value) return null;
  return { text: value.text, fromName: value.fromName };
});

function useCarriedText(): void {
  const offer = carriedText.value;
  if (!offer) return;
  input.value = offer.text;
}

function dismissCarriedText(): void {
  carriedTextDismissed.value = true;
  clearCarriedInput();
}

/**
 * Hands the text the visitor just ran to the next tool they open.
 *
 * Three things are deliberately not carried: an untouched worked example (the
 * shell's suggestion, not the visitor's state, the same rule syncFragment
 * applies to the URL), a sensitive input (a password or a signing key has no
 * business appearing on another tool's chip), and text that is only the shadow
 * of a loaded file, which FileDrop has already carried as the file itself.
 */
function carryTextInput(): void {
  if (!hasInput || multi || props.meta.sensitiveInput) return;
  if (exampleActive.value || fileBytes.value) return;
  const text = input.value;
  if (!text) return;
  setCarriedInput({
    kind: "text",
    text,
    fromSlug: props.meta.slug,
    fromName: props.meta.name,
    at: Date.now(),
  });
}

/**
 * A tool that rejects an empty input is not reporting a failure on first load,
 * it is waiting. Those messages render as a neutral hint, not a red error.
 */
const isHint = computed(() => {
  if (!hasInput) return false;
  if (multi) return panes.value.every((pane) => !pane);
  return !input.value && !fileBytes.value;
});

/**
 * Text in the box that fits no field (a bare token, a key the form does not
 * list). The raw box is forced open while there is any, so the form never
 * hides part of what will be run.
 */
const hasFieldExtras = computed(
  () =>
    hasFields && parseFields(input.value, fieldSpecs, props.meta.fieldsFormat).extras.length > 0,
);
const rawVisible = computed(() => !hasFields || rawOpen.value || hasFieldExtras.value);

const placeholder = computed(() => {
  if (quickEntry) return quickEntryPlaceholder(quickEntry.hint);
  return inputPlaceholderFor(props.meta);
});

/**
 * True while a "line" input still fits on one line. Pasting several lines
 * turns it back into the full box (and brings the file button back) rather
 * than hiding most of the paste behind a one line window.
 */
const lineActive = computed(() => lineStyle && !input.value.includes(String.fromCharCode(10)));

/** Enter in a one line input runs now instead of inserting a line break. */
function onInputKeydown(event: KeyboardEvent): void {
  if (!lineActive.value || event.key !== "Enter" || event.isComposing) return;
  if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  runNow();
}

/* ---------------------------------------------------------------- */
/* clear, with undo                                                  */
/* ---------------------------------------------------------------- */

/**
 * What the input held just before Clear (or Esc) emptied it. While set, an
 * "Input cleared" row with an Undo button is on screen; the next edit drops
 * it. Text only: a cleared file is one click to load again.
 */
const cleared = ref<{ input: string; panes: string[] } | null>(null);

/**
 * True from first paint until the tool's logic module has loaded and the
 * worked example has (or has not) been applied. The example chip only exists
 * after that, and on a phone it wraps under the "Input" label, so its late
 * arrival pushed the text box and everything under it down by 40 to 60px.
 * While this is set the header rows hold an invisible stand-in of the chip's
 * size, so the row is already its final height when the chip lands.
 */
const examplePending = ref(
  textExamples.length > 0 && !quickEntry && !dismissedExamples.has(props.meta.slug),
);
/** True while undoClear is writing the text back, so the watchers keep quiet. */
let restoring = false;

const hasTypedInput = computed(() =>
  multi ? panes.value.some(Boolean) : input.value !== "" && !fileBytes.value,
);

/**
 * Puts focus back in the input after a control that was under it went away.
 * Clear and Undo both remove the button that was just pressed, and a removed
 * button drops focus on <body>: for a keyboard user that is the top of a page
 * with two hundred sidebar links between them and the tool.
 */
function focusInput(paneIndex = 0): void {
  void nextTick(() => {
    const root = rootEl.value;
    if (!root) return;
    const panesEls = root.querySelectorAll<HTMLElement>("[data-pane] textarea");
    const target =
      panesEls[paneIndex] ??
      panesEls[0] ??
      root.querySelector<HTMLElement>('[data-testid="fields"] input') ??
      root.querySelector<HTMLElement>("#tool-input-well textarea, #tool-input-well input");
    // A collapsed quick-entry box or a hidden raw box cannot take focus.
    if (target && target.offsetParent !== null) target.focus();
    else root.focus();
  });
}

/** Empties every text input and offers to put it back. */
function clearInput(): void {
  if (!hasTypedInput.value) return;
  if (exampleActive.value) {
    // An example is the shell's own text: clearing it has nothing to undo.
    clearExample();
    focusInput();
    return;
  }
  const snapshot = { input: input.value, panes: [...panes.value] };
  input.value = "";
  if (multi) panes.value = paneSpecs.map(() => "");
  cleared.value = snapshot;
  focusInput();
}

/**
 * One pane's own Clear button. The other panes are left alone, and the same
 * Undo row comes up as for clearing everything. An untouched example is the
 * exception, as it is everywhere: the remaining pane simply stops being one.
 */
function clearPane(index: number): void {
  if (!panes.value[index]) return;
  const snapshot = { input: input.value, panes: [...panes.value] };
  const wasExample = exampleActive.value;
  // The other pane still holds text, which the panes watcher would read as
  // "typing again" and use to withdraw the Undo offer it is about to make.
  restoring = true;
  panes.value = panes.value.map((pane, i) => (i === index ? "" : pane));
  cleared.value = wasExample ? null : snapshot;
  void Promise.resolve().then(() => {
    restoring = false;
  });
  focusInput(index);
}

function undoClear(): void {
  const snapshot = cleared.value;
  if (!snapshot) return;
  restoring = true;
  cleared.value = null;
  input.value = snapshot.input;
  if (multi) panes.value = [...snapshot.panes];
  // The watchers run after this tick, so the flag has to outlive it.
  void Promise.resolve().then(() => {
    restoring = false;
  });
  focusInput();
}

let logic: ToolLogic | null = null;
let debounce: ReturnType<typeof setTimeout> | undefined;

async function run() {
  if (!logic) return;
  carryTextInput();
  try {
    const value = multi ? [...panes.value] : (fileBytes.value ?? input.value);
    const result = await logic.run(hasInput ? value : undefined, opts.value);
    output.value = result as string | Record<string, string>;
    outputStale.value = false;
    optionsPending.value = false;
    error.value = null;
  } catch (e) {
    // An empty input is the tool waiting, not failing, so nothing stale is
    // kept under that hint. Any other rejection leaves the last good output
    // in place, dimmed, under the message.
    if (isHint.value) output.value = null;
    outputStale.value = output.value !== null;
    error.value =
      e instanceof ToolError
        ? { message: e.message, fix: e.fix }
        : {
            // Not one of ours: a library or the engine threw. Its text is
            // written for a developer, so it goes in a detail line under a
            // sentence a visitor can act on.
            message: "This input could not be processed.",
            fix: "Check the input and the options, then try again.",
            detail: e instanceof Error ? e.message : String(e),
          };
  }
}

function syncFragment() {
  // An untouched example is the shell's suggestion, not the visitor's state,
  // so it stays out of the URL: a link copied from a fresh page is either
  // clean or exactly what they typed. The first real edit ends that.
  if (exampleActive.value) return;
  writeFragment({
    // File bytes are never shareable state, so they are simply not
    // persisted; neither is a secret input (passwords, signing keys).
    input:
      hasInput && !multi && !fileBytes.value && !props.meta.sensitiveInput
        ? input.value
        : undefined,
    inputs: multi && !props.meta.sensitiveInput ? [...panes.value] : undefined,
    // An option flagged `sensitive` holds a password, a shared secret, or a
    // signing key, so it is dropped here rather than stringified: the rest of
    // the options still round-trip through a shared link, and the secret one
    // never reaches the address bar, browser history, or a pasted link. An
    // example is allowed to fill such an option, and this is what keeps that
    // value from being written back out once the example is edited.
    opts: withoutSensitiveOpts(
      props.meta.options,
      Object.fromEntries(Object.entries(opts.value).map(([k, v]) => [k, String(v)])),
    ),
  });
}

function scheduleRun() {
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    run();
    syncFragment();
  }, 150);
}

/**
 * Runs now instead of after the debounce.
 *
 * The debounce exists to coalesce keystrokes. Loading or dropping a file is
 * one deliberate act with nothing to coalesce, and waiting made the panel
 * contradict itself: the file chip appears immediately while the previous
 * "provide a file" message is still on screen, and because `isHint` reads
 * `fileBytes`, that message turns from a neutral hint into a red error for the
 * length of the debounce. Live QA caught exactly that frame on the WASM
 * inspector's "Try a sample" and read it as the sample never reaching run().
 */
function runNow() {
  clearTimeout(debounce);
  void run();
  syncFragment();
}

/** True while every option still matches what the example asked for. */
function optsMatchExample(): boolean {
  const current = opts.value;
  for (const key of Object.keys(current)) {
    if (current[key] !== appliedExampleOpts[key]) return false;
  }
  return true;
}

watch(input, (value) => {
  // Whichever input was set last wins: real typing drops a loaded file, but
  // the empty string we write when a file loads must leave the file alone.
  if (value && fileBytes.value) clearFileState();
  // Typing again after a Clear means the old text is no longer wanted back.
  if (value && !restoring) cleared.value = null;
  if (value !== appliedExampleInput) {
    exampleActive.value = false;
    exampleFollowable = false;
  }
  scheduleRun();
});
watch(
  panes,
  (value) => {
    if (value.some((pane, index) => pane !== appliedExamplePanes[index])) {
      exampleActive.value = false;
      exampleFollowable = false;
    }
    if (value.some(Boolean) && !restoring) cleared.value = null;
    scheduleRun();
  },
  { deep: true },
);
watch(
  opts,
  () => {
    if ((exampleActive.value || exampleFollowable) && !optsMatchExample()) followOrEndExample();
    if (regenerateMode === "manual" && output.value !== null) {
      // The output is random and precious (a key pair): an option edit must
      // not replace what the visitor may already have copied. Only the
      // Regenerate button does. The fragment still follows the options.
      optionsPending.value = true;
      clearTimeout(debounce);
      debounce = setTimeout(syncFragment, 150);
      return;
    }
    scheduleRun();
  },
  { deep: true },
);

/**
 * An option changed while the box still holds an untouched example. If the
 * tool ships an example for the options as they now stand (the visitor flipped
 * a mode), the box follows to that one, so the suggestion keeps demonstrating
 * what is selected instead of raising an error against the shell's own text.
 * The new example's other options (a preset it pins) come along, and options
 * only the old example set go back to what they were before any example.
 * Otherwise the chip goes, but the text is still the shell's, so a later
 * change that does have an example follows to it.
 */
function followOrEndExample(): void {
  const current = opts.value;
  const changed = Object.keys(current).filter((key) => current[key] !== appliedExampleOpts[key]);
  const next = exampleIndexForOpts(
    textExamples,
    props.meta.options,
    current,
    exampleActive.value ? exampleIndex.value : -1,
    changed,
    exampleModeKeys,
  );
  const example = next >= 0 ? textExamples[next] : undefined;
  if (!example) {
    exampleActive.value = false;
    appliedExampleOpts = { ...current };
    return;
  }
  const previous = textExamples[exampleIndex.value];
  const wanted = exampleOptsToState(example, props.meta.options);
  const merged: Record<string, unknown> = { ...current };
  for (const key of Object.keys(previous ? exampleOptsToState(previous, props.meta.options) : {})) {
    if (!(key in wanted) && !changed.includes(key) && optsBeforeExample && key in optsBeforeExample)
      merged[key] = optsBeforeExample[key];
  }
  Object.assign(merged, wanted);
  for (const key of changed) merged[key] = current[key];
  // Back to an untouched example after the stale text was written to the URL:
  // syncFragment skips an active example, so the old link is cleared here.
  if (!exampleActive.value) writeFragment({ opts: {} });
  exampleIndex.value = next;
  exampleActive.value = true;
  exampleFollowable = true;
  appliedExampleInput = example.input ?? "";
  appliedExampleOpts = merged;
  opts.value = { ...merged };
  if (multi) {
    appliedExamplePanes = examplePaneTexts(props.meta, example);
    panes.value = [...appliedExamplePanes];
  } else {
    input.value = appliedExampleInput;
  }
}

function applyExample(index: number) {
  const example = textExamples[index];
  if (!example) return;
  optsBeforeExample ??= { ...opts.value };
  exampleIndex.value = index;
  appliedExampleInput = example.input ?? "";
  appliedExampleOpts = {
    ...optsBeforeExample,
    ...exampleOptsToState(example, props.meta.options),
  };
  // Set before writing the refs so the watchers above see an active example.
  exampleActive.value = true;
  exampleFollowable = true;
  opts.value = { ...appliedExampleOpts };
  if (multi) {
    appliedExamplePanes = examplePaneTexts(props.meta, example);
    panes.value = [...appliedExamplePanes];
  } else {
    input.value = appliedExampleInput;
  }
}

function selectExample(value: string) {
  applyExample(Number(value));
}

/** The x on the example chip: empty the box and do not offer it again. */
function clearExample() {
  dismissedExamples.add(props.meta.slug);
  exampleActive.value = false;
  exampleFollowable = false;
  exampleIndex.value = 0;
  appliedExampleInput = "";
  appliedExamplePanes = [];
  appliedExampleOpts = {};
  if (optsBeforeExample) opts.value = { ...optsBeforeExample };
  optsBeforeExample = null;
  input.value = "";
  if (multi) panes.value = paneSpecs.map(() => "");
  scheduleRun();
}

/** "Load example" inside an open quick-entry box: the visitor asked for it. */
function loadQuickExample(): void {
  quickEntryOpen.value = true;
  applyExample(0);
}

/** The Regenerate button of a no-input tool. */
function regenerate(): void {
  clearTimeout(debounce);
  void run();
  syncFragment();
}

/** The Swap button between two like panes (old and new, A and B). */
function swapPanes(): void {
  const [first = "", second = ""] = panes.value;
  panes.value = [second, first];
}

/**
 * Loads a bundled sample through the same path as a dropped file. The file is
 * a static asset of this site, so this is a same-origin request for something
 * already on the page's own server, not a third-party call.
 */
async function loadSample(example: FileExample) {
  if (sampleLoading.value) return;
  sampleLoading.value = true;
  try {
    const response = await fetch(`/samples/${example.file}`);
    if (!response.ok) throw new Error(String(response.status));
    const blob = await response.blob();
    const name = example.file.split("/").pop() ?? example.file;
    Object.assign(opts.value, exampleOptsToState(example, props.meta.options));
    await readFile(new File([blob], name, { type: blob.type }));
  } catch {
    output.value = null;
    error.value = {
      message: "Could not load the sample file.",
      fix: "Try again, or pick a file of your own with Open file.",
    };
  } finally {
    sampleLoading.value = false;
  }
}

/**
 * Copies the current output to the clipboard: the same text OutputView's own
 * copy button would send, built the same way (rowsToText over recordToRows
 * for a Record output, the raw string otherwise). A no-op when there is no
 * output yet.
 */
async function copyOutput(): Promise<void> {
  if (output.value === null) return;
  const text =
    typeof output.value === "string" ? output.value : rowsToText(recordToRows(output.value));
  // Through the shared helper, never navigator.clipboard directly: the
  // keyboard path has to raise the same "Copied" and "Copy failed" toasts the
  // copy buttons do, or a shortcut that silently did nothing is
  // indistinguishable from one that worked.
  await copyText(text, "Output copied");
}

/**
 * The Esc shortcut. A loaded file or a worked example goes at once: neither is
 * something the visitor typed, and both come back in one click. Typed text is
 * different. Esc gets pressed out of habit, to dismiss an IME or a browser
 * autocomplete popup, so while the cursor is in a text field the first press
 * only steps focus out to the panel; a second press, with focus no longer in a
 * field, clears, and even then an Undo is offered.
 */
function clearInputShortcut(context?: { typing: boolean }): void {
  if (fileBytes.value) {
    clearFile();
    return;
  }
  if (exampleActive.value) {
    clearExample();
    return;
  }
  if (context?.typing) {
    rootEl.value?.focus();
    return;
  }
  clearInput();
}

let uninstallShortcuts: (() => void) | undefined;
/**
 * Set once the island is gone. onMounted resumes after an await (the tool's
 * logic module is loaded lazily), and without this the tail of it would run on
 * a page the visitor has already navigated away from: it would rewrite that
 * page's fragment and push its input into the cross tool carry store.
 */
let disposed = false;

onMounted(async () => {
  unsubscribeCarried = subscribeCarriedInput((value) => {
    carried.value = value;
  });

  uninstallShortcuts = installToolShortcuts({
    onShowHelp: () => {
      shortcutSheetOpen.value = true;
    },
    onRun: () => {
      run();
    },
    onCopyOutput: () => {
      void copyOutput();
    },
    onClearInput: clearInputShortcut,
    isInsideToolIsland: (e) => rootEl.value?.contains(e.target as Node) ?? false,
    // Not just the shortcut sheet: an open SearchableSelect dropdown (an
    // option picker, the example picker) is also a reka-ui DismissableLayer,
    // and it owns Escape itself (closing the dropdown). Without this check,
    // Escape while a dropdown is open would both close the dropdown AND wipe
    // the tool's input, since this listener sits on document and fires
    // regardless. Every reka-ui layer (Dialog, Combobox/Select, Popover)
    // marks its host with data-dismissable-layer, so one query covers all of
    // them without naming the sheet specifically.
    isDialogOpen: () => document.querySelector("[data-dismissable-layer]") !== null,
  });

  // A shared link never gets an example, so there is no chip to hold room for.
  const early = readFragment();
  if (early.input || early.inputs?.some(Boolean)) examplePending.value = false;

  const mod = (await loaders[props.meta.slug]()) as ToolLogic;
  if (disposed) return;
  logic = mod;

  const frag = readFragment();
  if (multi) {
    // A link written since the panes existed carries one key per pane. An
    // older one carries the single string the tool used to take, separator
    // line and all, and only the tool knows how to cut that, so its logic
    // module does it. Anything it cannot cut lands whole in the first pane.
    let texts: string[] | undefined = frag.inputs;
    if (!texts && frag.input) {
      try {
        texts = mod.splitInput?.(frag.input) ?? [frag.input];
      } catch {
        texts = [frag.input];
      }
    }
    if (texts) {
      const restored = texts;
      panes.value = paneSpecs.map((_, index) => restored[index] ?? "");
    }
  } else if (frag.input !== undefined) {
    input.value = frag.input;
  }
  // Sensitive ids are stripped before coercion, not after: `coerceOpts` only
  // drops ids the tool does not declare, and a sensitive one is declared, so
  // a hand-crafted link would otherwise pre-fill a password box.
  const fragmentOpts = coerceOpts(
    props.meta.options,
    withoutSensitiveOpts(props.meta.options, frag.opts),
  );
  Object.assign(opts.value, fragmentOpts);

  // A shared link always wins over an example, and a shared shorthand has to
  // be visible, so a fragment input opens a collapsed quick-entry box.
  const hasFragmentInput = multi
    ? panes.value.some(Boolean)
    : frag.input !== undefined && frag.input !== "";
  fragmentHadInput.value = hasFragmentInput;
  if (quickEntry && hasFragmentInput) quickEntryOpen.value = true;

  if (!dismissedExamples.has(props.meta.slug)) {
    const example = pickExample(props.meta, hasFragmentInput, fileBytes.value !== null);
    // Never into a quick-entry box: there the options above are the real
    // controls and already produce a result, and text in the box overrides
    // them, so a preloaded example left the whole form dead until someone
    // noticed the chip and cleared it. The box offers "Load example" instead.
    // A link with options but no input ("#mode=serial") opens on the example
    // for those options, or on none: an example's options never replace the
    // ones the link asked for.
    if (example && !quickEntry) {
      const index =
        Object.keys(fragmentOpts).length > 0
          ? exampleIndexForFragment(textExamples, props.meta.options, fragmentOpts)
          : textExamples.indexOf(example);
      if (index >= 0) applyExample(index);
    }
  }
  examplePending.value = false;

  run();
});

onBeforeUnmount(() => {
  disposed = true;
  uninstallShortcuts?.();
  unsubscribeCarried?.();
  unsubscribeCarried = null;
  // A pending debounce outlives the island otherwise, and its run() would push
  // this tool's input into the cross tool carry store after the visitor has
  // already navigated away from it.
  clearTimeout(debounce);
});

function clearFileState() {
  fileBytes.value = null;
  fileName.value = "";
  fileSize.value = 0;
}

/** The x on the file chip: drop the bytes and re-run on the empty string. */
function clearFile() {
  clearFileState();
  runNow();
}

async function readFile(file: File) {
  if (isBinary.value) {
    fileBytes.value = new Uint8Array(await file.arrayBuffer());
    fileName.value = file.name;
    fileSize.value = file.size;
    // Clearing the textarea leaves the bytes intact (see the input watcher).
    input.value = "";
    runNow();
    return;
  }
  clearFileState();
  input.value = await file.text();
}

/**
 * Every file reaches the shell through here now: drop, the picker, a clipboard
 * paste carrying a file, and FileDrop's own cross tool carry chip. FileDrop
 * owns the drag state, the hidden input, the shared paste listener, and the
 * reset that lets the same file be picked twice in a row, so none of that is
 * spelled out here any more. `multiple` is off, so at most one file arrives.
 */
function onFiles(files: File[]) {
  const file = files[0];
  if (file) void readFile(file);
}
</script>

<template>
  <!-- tabindex -1: Esc in a text field parks focus here (see clearInputShortcut). -->
  <div
    ref="rootEl"
    tabindex="-1"
    data-testid="tool-shell"
    class="flex flex-col gap-4 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] outline-none sm:p-6"
  >
    <!--
      Quick-entry tools read options first: the text box is a shorthand for the
      controls below it, not the thing you came to fill in. The grid is spelled
      out twice rather than reordered with CSS so the tab order keeps matching
      what is on screen.
    -->
    <div v-if="quickEntry && shownOptions.length" :class="OPTION_GRID" data-testid="options">
      <OptionControl
        v-for="spec in shownOptions"
        :key="spec.id"
        v-model="opts[spec.id]"
        :spec="spec"
        :class="optionSpan(spec)"
      />
    </div>

    <!-- After a Clear (button or Esc): say so, and offer the text back. -->
    <div
      v-if="cleared"
      role="status"
      data-testid="cleared-note"
      class="flex flex-wrap items-center gap-2 rounded-lg border bg-secondary/60 px-3 py-1.5 text-sm text-muted-foreground"
    >
      <span>Input cleared.</span>
      <Button variant="outline" size="sm" @click="undoClear">
        <Undo2 class="size-4" aria-hidden="true" />
        Undo
      </Button>
    </div>

    <!--
      Multi pane tools: one labeled well per document, side by side once there
      is room and stacked below that. The example chip and the Swap button sit
      on a row above them, because both act on every pane at once.
    -->
    <div v-if="multi" class="flex flex-col gap-2" data-testid="input-panes">
      <div
        v-if="exampleActive || examplePending || canSwap"
        class="flex flex-wrap items-center justify-between gap-2"
      >
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <ExampleChip
            v-if="exampleActive"
            :spec="exampleSpec"
            :index="exampleIndex"
            @select="selectExample"
            @clear="clearExample"
          />
          <span
            v-else-if="examplePending"
            aria-hidden="true"
            data-testid="example-placeholder"
            class="invisible max-w-full"
            :class="textExamples.length < 2 ? 'h-[30px] w-36' : 'h-8 w-60'"
          />
        </div>
        <Button v-if="canSwap" variant="ghost" size="sm" @click="swapPanes">
          <ArrowLeftRight class="size-4" aria-hidden="true" />
          Swap
        </Button>
      </div>
      <div
        class="grid grid-cols-1 gap-3"
        :class="paneSpecs.length === 2 ? 'lg:grid-cols-2' : 'lg:grid-cols-3'"
      >
        <InputPane
          v-for="(spec, index) in paneSpecs"
          :key="spec.id"
          v-model="panes[index]"
          :spec="spec"
          @clear="clearPane(index)"
        />
      </div>
    </div>

    <div v-else-if="hasInput" class="flex flex-col gap-2">
      <div v-if="quickEntry">
        <Button
          variant="ghost"
          size="sm"
          class="-ml-2.5 text-muted-foreground"
          :aria-expanded="quickEntryOpen"
          aria-controls="tool-input-well"
          @click="quickEntryOpen = !quickEntryOpen"
        >
          <ChevronRight
            class="size-4 transition-transform duration-150 motion-reduce:transition-none"
            :class="quickEntryOpen ? 'rotate-90' : ''"
          />
          {{ quickEntry.label }}
        </Button>
      </div>

      <!--
        The well is a FileDrop in `bare` mode: it brings the inset surface, the
        drag ring, the hidden picker, the shared clipboard listener, and the
        carried-file chip, and the body below is this shell's own. The focus
        ring sits on the wrapper (DESIGN.md: composite controls move the ring to
        the wrapper) because the thing focus actually lands on is the textarea,
        which keeps its own ring off so exactly one ring ever shows.
        The well is `:interactive="false"`: the body it wraps is a textarea, and
        a role="button" with its own tab stop around a textarea is a mess for a
        screen reader, so the zone drops the role, the tab stop, and the click
        to open. Drop and paste still work, and the "Open file…" button is the
        pointer and keyboard path to the picker.
        Paste is off while a quick-entry box is collapsed: v-show leaves the
        zone mounted and connected, so a file pasted anywhere on the page would
        otherwise load into a well nobody can see.
      -->
      <FileDrop
        v-show="!quickEntry || quickEntryOpen"
        id="tool-input-well"
        bare
        :interactive="false"
        :accept="acceptAttr"
        :paste="!quickEntry || quickEntryOpen"
        class="rounded-[10px] focus-within:ring-3 focus-within:ring-ring/50"
        @files="onFiles"
      >
        <template #default="{ open }">
          <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2" @click.stop>
            <div class="flex min-w-0 flex-wrap items-center gap-2">
              <span
                v-if="!quickEntry"
                class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
                >Input</span
              >

              <ExampleChip
                v-if="exampleActive"
                :spec="exampleSpec"
                :index="exampleIndex"
                @select="selectExample"
                @clear="clearExample"
              />
              <span
                v-else-if="examplePending"
                aria-hidden="true"
                data-testid="example-placeholder"
                class="invisible max-w-full"
                :class="textExamples.length < 2 ? 'h-[30px] w-36' : 'h-8 w-60'"
              />
            </div>

            <div class="flex items-center gap-1">
              <Button
                v-for="example in fileExamples"
                :key="example.file"
                variant="outline"
                size="sm"
                :disabled="sampleLoading"
                @click="loadSample(example)"
              >
                <Sparkles class="size-4" />
                {{
                  sampleLoading
                    ? "Loading sample…"
                    : fileExamples.length > 1
                      ? example.label
                      : "Try a sample"
                }}
              </Button>
              <Button
                v-if="hasFields"
                variant="ghost"
                size="sm"
                :aria-pressed="rawOpen"
                aria-controls="tool-input-raw"
                @click="rawOpen = !rawOpen"
              >
                {{ rawOpen ? "Hide the text box" : "Type it instead" }}
              </Button>
              <Button
                v-if="quickEntry && textExamples.length && !exampleActive && !input"
                variant="ghost"
                size="sm"
                data-testid="quick-example"
                @click="loadQuickExample"
              >
                <Sparkles class="size-4" aria-hidden="true" />
                Load example
              </Button>
              <Button
                v-if="hasTypedInput && !exampleActive"
                variant="ghost"
                size="sm"
                aria-label="Clear input"
                data-testid="clear-input"
                @click="clearInput"
              >
                <X class="size-4" aria-hidden="true" />
                Clear
              </Button>
              <Button v-if="rawVisible && !lineActive" variant="ghost" size="sm" @click="open">
                Open file…
              </Button>
            </div>
          </div>

          <p v-if="quickEntry" class="px-3 pt-2 text-xs text-muted-foreground" @click.stop>
            {{ quickEntry.hint }}
          </p>
          <p
            v-if="quickEntry && input && !toolNotesQuickEntry"
            role="status"
            data-testid="quick-override"
            class="px-3 pt-1 text-xs font-medium text-foreground"
            @click.stop
          >
            While this box has text, it takes the place of the options above. Clear it to use them
            again.
          </p>

          <!--
            The text half of the cross tool carry. FileDrop shows the file half
            itself, under the well; this one sits above the box it fills.
          -->
          <div v-if="carriedText" class="px-3 pt-2" @click.stop>
            <span
              class="inline-flex max-w-full items-center gap-1 rounded-[8px] border bg-card p-1 text-xs shadow-[var(--sh-sm)]"
            >
              <button
                type="button"
                class="min-w-0 truncate rounded-[6px] px-1.5 py-0.5 font-medium transition-colors duration-[120ms] outline-none hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50"
                @click="useCarriedText"
              >
                Use text from {{ carriedText.fromName }}
              </button>
              <button
                type="button"
                aria-label="Dismiss the carried text"
                class="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-[120ms] outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                @click="dismissCarriedText"
              >
                <X class="size-3.5" aria-hidden="true" />
              </button>
            </span>
          </div>

          <div v-if="fileBytes" class="px-3 pt-2" @click.stop>
            <span
              class="inline-flex max-w-full items-center gap-2 rounded-full border bg-card py-1 pr-1 pl-3 text-xs shadow-[var(--sh-sm)]"
            >
              <span class="truncate font-medium">{{ fileName }}</span>
              <span class="shrink-0 text-muted-foreground">{{ formatBytes(fileSize) }}</span>
              <button
                type="button"
                aria-label="Remove file"
                class="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                @click="clearFile"
              >
                <X class="size-3.5" />
              </button>
            </span>
          </div>

          <!--
            The form is a view of the same string the textarea holds, so both
            edit `input` and either one updates the other.
          -->
          <div v-if="hasFields" class="px-3 pt-3" :class="rawVisible ? '' : 'pb-3'" @click.stop>
            <FieldsForm
              v-model="input"
              :fields="fieldSpecs"
              :format="meta.fieldsFormat"
              :opts="opts"
              :id-prefix="meta.slug"
            />
            <p v-if="hasFieldExtras" class="mt-3 text-xs text-muted-foreground">
              Part of this text has no box above, so the text box below stays open.
            </p>
          </div>

          <Textarea
            v-show="rawVisible"
            id="tool-input-raw"
            v-model="input"
            :placeholder="placeholder"
            :aria-label="hasFields ? 'Input as text' : 'Input'"
            :rows="lineActive ? 1 : undefined"
            :data-line="lineActive ? '' : undefined"
            class="overflow-y-auto border-0 bg-transparent font-mono text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
            :class="lineActive ? 'min-h-10 resize-none' : 'max-h-80 min-h-28'"
            @keydown="onInputKeydown"
          />
        </template>
      </FileDrop>
    </div>

    <div v-if="!quickEntry && shownOptions.length" :class="OPTION_GRID" data-testid="options">
      <OptionControl
        v-for="spec in shownOptions"
        :key="spec.id"
        v-model="opts[spec.id]"
        :spec="spec"
        :class="optionSpan(spec)"
      />
    </div>

    <!--
      Only where pressing it does something: a tool whose output is fully set
      by its options (`regenerate: false`) already follows them live.
    -->
    <div v-if="showRegenerate" class="flex flex-wrap items-center gap-3">
      <Button data-testid="regenerate" @click="regenerate">
        <RefreshCw class="size-4" aria-hidden="true" />
        Regenerate
      </Button>
      <p v-if="optionsPending" role="status" class="text-sm text-muted-foreground">
        Options changed. Regenerate to apply them.
      </p>
    </div>

    <div
      v-if="error"
      :role="isHint ? 'status' : 'alert'"
      class="rounded-lg border px-3 py-2 text-sm"
      :class="isHint ? 'bg-secondary/60' : 'border-destructive/50 bg-destructive/5'"
    >
      <p :class="isHint ? 'font-medium text-muted-foreground' : 'font-medium text-destructive'">
        {{ error.message }}
      </p>
      <p v-if="error.fix" class="mt-1 text-muted-foreground">
        {{ error.fix }}
      </p>
      <p
        v-if="error.detail"
        data-testid="error-detail"
        class="mt-1 font-mono text-xs break-words text-muted-foreground"
      >
        {{ error.detail }}
      </p>
    </div>

    <!--
      While an error is up the last good output stays, dimmed and labeled, so a
      rejected edit does not blank what the visitor was reading. It is still
      real output, so it stays selectable and copyable.
    -->
    <div
      v-if="output !== null && (!error || outputStale)"
      :class="error ? 'flex flex-col gap-1.5' : undefined"
      :data-stale="error ? '' : undefined"
    >
      <p v-if="error" class="text-xs text-muted-foreground">Showing the last result that worked.</p>
      <OutputView
        :output="output"
        :type="meta.output"
        :nowrap="scrollsHorizontally"
        :tight="tightOutput"
        :primary="meta.primaryOutput"
        :class="error ? 'opacity-60' : undefined"
      />
    </div>
  </div>

  <ShortcutSheet v-model:open="shortcutSheetOpen" />
</template>

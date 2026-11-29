<script setup lang="ts">
/**
 * A labeled mono editor well: the "source on the left, result on the right"
 * building block for the code transform panels (data format converter, SQL
 * formatter, JSON to types, HTML to Markdown).
 *
 * It is a plain textarea, not an editor library, with the things a code box
 * needs around it: a line number gutter, a wrap toggle, a line and size
 * readout, Copy, Download, and (when editable) Open file and drop through the
 * shared FileDrop. A parse error can be pinned to a line, which tints that row
 * and its number, and `jumpTo` selects the offending position.
 *
 * The gutter only renders while wrapping is off: with soft wraps a logical
 * line spans several rows and a plain numbered column would drift out of step
 * with the text, which is worse than no numbers at all.
 */
import { computed, nextTick, ref, useId, useSlots } from "vue";
import { Sparkles, X } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { downloadText } from "@/lib/download";
import { formatBytes } from "@/lib/format";
import CopyButton from "./CopyButton.vue";
import FileDrop from "./FileDrop.vue";

const props = withDefaults(
  defineProps<{
    modelValue: string;
    /** Eyebrow label, also the accessible name of the text box. */
    label: string;
    /** A result pane: not editable, no file input, still selectable and scrollable. */
    readonly?: boolean;
    placeholder?: string;
    /** Download file name. The Download button only renders when this is set. */
    filename?: string;
    /** MIME type for the download. */
    mime?: string;
    /** HTML accept filter for the Open file picker. */
    accept?: string;
    /** 1-based line to mark as the site of an error, or null for none. */
    errorLine?: number | null;
    /** Shows the dismissable "Example input" chip. */
    exampleActive?: boolean;
    /** Whether this pane takes part in the page wide file paste listener. */
    paste?: boolean;
    /** Start with soft wrapping on (prose-like content). */
    wrapDefault?: boolean;
    /** Accessible name of the region a caller's own body renders in. Defaults to `label`. */
    bodyLabel?: string;
    /** Hide the Copy and Download buttons (a pane whose slot shows a preview). */
    hideActions?: boolean;
    /**
     * The text no longer matches the input (a large input waiting on Convert
     * now, or a conversion still running). The pane dims, says so, and turns
     * Copy and Download off so a stale result cannot be taken for the new one.
     */
    stale?: boolean;
    /** Wording of the stale note. */
    staleNote?: string;
  }>(),
  {
    readonly: false,
    placeholder: undefined,
    filename: undefined,
    mime: "text/plain",
    accept: undefined,
    errorLine: null,
    exampleActive: false,
    paste: true,
    wrapDefault: false,
    bodyLabel: undefined,
    hideActions: false,
    stale: false,
    staleNote: "This result is from the earlier input.",
  },
);

const emit = defineEmits<{
  "update:modelValue": [value: string];
  /** The x on the example chip. */
  "clear-example": [];
  /** A file was read into the pane; carries its name. */
  "file-loaded": [name: string];
  /** The raw paste event on the text box, before the browser inserts anything. */
  paste: [event: ClipboardEvent];
}>();

const slots = useSlots();
const id = useId();
const areaEl = ref<HTMLTextAreaElement | null>(null);
const wrap = ref(props.wrapDefault);
const scrollTop = ref(0);

/** Line height and top padding of the text box in px; the gutter math relies on both. */
const LINE_HEIGHT = 20;
const PAD_TOP = 8;
/** Past this many lines the gutter is dropped rather than rendered as one huge node. */
const MAX_GUTTER_LINES = 20000;

const lineCount = computed(() => {
  const text = props.modelValue;
  if (!text) return 0;
  let count = 1;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) count += 1;
  return count;
});

const showGutter = computed(
  () => !wrap.value && lineCount.value > 0 && lineCount.value <= MAX_GUTTER_LINES,
);

const gutterText = computed(() => {
  if (!showGutter.value) return "";
  const out: string[] = [];
  for (let n = 1; n <= lineCount.value; n += 1) out.push(String(n));
  return out.join("\n");
});

/** Width of the gutter in ch, wide enough for the largest number. */
const gutterWidth = computed(() => `${Math.max(2, String(lineCount.value).length) + 2}ch`);

const readout = computed(() => {
  const text = props.modelValue;
  if (!text) return "";
  const bytes = new TextEncoder().encode(text).length;
  const lines = lineCount.value;
  return `${lines.toLocaleString("en-US")} ${lines === 1 ? "line" : "lines"}, ${formatBytes(bytes)}`;
});

/** Top offset of the error band, or null when it cannot be drawn honestly. */
const errorTop = computed(() => {
  if (!props.errorLine || wrap.value) return null;
  if (props.errorLine < 1 || props.errorLine > Math.max(1, lineCount.value)) return null;
  return PAD_TOP + (props.errorLine - 1) * LINE_HEIGHT - scrollTop.value;
});

function onInput(event: Event): void {
  emit("update:modelValue", (event.target as HTMLTextAreaElement).value);
}

function onScroll(event: Event): void {
  scrollTop.value = (event.target as HTMLTextAreaElement).scrollTop;
}

async function onFiles(files: File[]): Promise<void> {
  const file = files[0];
  if (!file || props.readonly) return;
  emit("update:modelValue", await file.text());
  emit("file-loaded", file.name);
}

function download(): void {
  if (!props.filename) return;
  downloadText(props.modelValue, props.filename, props.mime);
}

/**
 * Selects from the given 1-based line and column to the end of that line and
 * scrolls it into the middle of the box.
 */
async function jumpTo(line: number, column = 1): Promise<void> {
  const el = areaEl.value;
  if (!el) return;
  const text = props.modelValue;
  let offset = 0;
  for (let n = 1; n < line; n += 1) {
    const next = text.indexOf("\n", offset);
    if (next === -1) break;
    offset = next + 1;
  }
  const lineEnd = text.indexOf("\n", offset);
  const end = lineEnd === -1 ? text.length : lineEnd;
  const start = Math.min(end, offset + Math.max(0, column - 1));
  el.focus();
  el.setSelectionRange(start, Math.max(end, start));
  await nextTick();
  el.scrollTop = Math.max(0, (line - 1) * LINE_HEIGHT - el.clientHeight / 2);
  scrollTop.value = el.scrollTop;
}

function focus(): void {
  areaEl.value?.focus();
}

defineExpose({ jumpTo, focus });
</script>

<template>
  <component
    :is="readonly ? 'div' : FileDrop"
    v-bind="readonly ? {} : { bare: true, interactive: false, accept, paste }"
    class="min-w-0 rounded-[10px] focus-within:ring-3 focus-within:ring-ring/50"
    :class="readonly ? 'bg-secondary shadow-[var(--sh-inset)]' : ''"
    data-testid="code-pane"
    @files="onFiles"
  >
    <template #default="slotProps">
      <div
        class="flex min-h-10 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 pt-2"
        @click.stop
      >
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <label
            :for="id"
            class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
            >{{ label }}</label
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
              @click="emit('clear-example')"
            >
              <X class="size-3.5" aria-hidden="true" />
            </button>
          </span>
          <span
            v-if="readout"
            class="text-xs text-muted-foreground tabular-nums"
            data-testid="code-pane-readout"
            >{{ readout }}</span
          >
          <span
            v-if="stale && modelValue"
            class="text-xs font-medium text-muted-foreground"
            role="status"
            data-testid="code-pane-stale"
            >{{ staleNote }}</span
          >
        </div>

        <div class="flex flex-wrap items-center gap-1">
          <slot name="actions" />
          <Button
            v-if="!slots.default"
            variant="ghost"
            size="sm"
            :aria-pressed="wrap"
            :aria-label="`Wrap ${label}`"
            :class="wrap ? 'bg-accent' : ''"
            @click="wrap = !wrap"
          >
            Wrap
          </Button>
          <Button
            v-if="!readonly && slotProps?.open"
            variant="ghost"
            size="sm"
            @click="slotProps.open"
          >
            Open file...
          </Button>
          <template v-if="!hideActions">
            <CopyButton
              :text="modelValue"
              label="Copy"
              :aria-label="`Copy ${label}`"
              :disabled="!modelValue || stale"
            />
            <Button
              v-if="filename"
              variant="ghost"
              size="sm"
              :disabled="!modelValue || stale"
              :aria-label="`Download ${label}`"
              @click="download"
            >
              Download
            </Button>
          </template>
        </div>
      </div>

      <!-- A caller's own body (a rendered preview) replaces the text box. -->
      <div
        v-if="slots.default"
        class="h-72 overflow-auto rounded-b-[10px] px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 lg:h-[26rem]"
        tabindex="0"
        role="region"
        :aria-label="bodyLabel ?? label"
        data-testid="code-pane-body"
        :class="stale ? 'opacity-50' : ''"
        @click.stop
      >
        <slot />
      </div>

      <div
        v-else
        class="relative flex h-72 overflow-hidden transition-opacity duration-[120ms] lg:h-[26rem]"
        :class="stale ? 'opacity-50' : ''"
        @click.stop
      >
        <div
          v-if="errorTop !== null"
          class="pointer-events-none absolute inset-x-0 bg-destructive/10"
          :style="{ top: `${errorTop}px`, height: `${LINE_HEIGHT}px` }"
          data-testid="code-pane-error-line"
          aria-hidden="true"
        />
        <pre
          v-if="showGutter"
          class="shrink-0 overflow-hidden py-2 pr-2 pl-3 text-right font-mono text-sm leading-5 text-muted-foreground/70 tabular-nums select-none"
          :style="{ width: gutterWidth }"
          aria-hidden="true"
          data-testid="code-pane-gutter"
        ><span class="block" :style="{ transform: `translateY(${-scrollTop}px)` }">{{ gutterText }}</span></pre>
        <textarea
          :id="id"
          ref="areaEl"
          :value="modelValue"
          :readonly="readonly"
          :placeholder="placeholder"
          :wrap="wrap ? 'soft' : 'off'"
          spellcheck="false"
          autocapitalize="off"
          autocomplete="off"
          class="h-full min-w-0 flex-1 resize-none border-0 bg-transparent py-2 pr-3 font-mono text-sm leading-5 outline-none placeholder:text-muted-foreground"
          :class="[showGutter ? 'pl-1' : 'pl-3', wrap ? 'break-words whitespace-pre-wrap' : '']"
          @input="onInput"
          @scroll="onScroll"
          @paste="emit('paste', $event)"
        />
      </div>
    </template>
  </component>
</template>

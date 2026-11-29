<script lang="ts">
/**
 * Set once the visitor clears the worked example. Module scope so it survives
 * the island remounting on a view transition; nothing is written to storage.
 */
let exampleDismissed = false;
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Sparkles, X } from "@lucide/vue";
import type { ToolMeta } from "@/tools/types";
import { countTokens } from "@/tools/character-counter/index";
import {
  LIMIT_PRESETS,
  classBreakdown,
  countStats,
  formatDuration,
  limitStatus,
  smsInfo,
  splitAtLimit,
  wordFrequency,
  type LimitTone,
} from "@/tools/character-counter/stats";
import { readFragment, writeFragment } from "@/lib/fragment";
import { formatBytes } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";
import FileDrop from "../FileDrop.vue";
import ProgressBar from "../ProgressBar.vue";

/**
 * Bespoke panel for the character counter: a roomy editor, live stat tiles,
 * limit meters, a character class breakdown and a keyword table. Every count
 * comes from src/tools/character-counter (stats.ts for the synchronous
 * numbers, index.ts for the tokenizer); this file holds state and renders.
 *
 * The text is never written to storage. It reaches the URL fragment only
 * while it is short (the shared fragment helper drops anything over 2,000
 * characters), and never while it is still the untouched example.
 */
const props = defineProps<{ meta: ToolMeta }>();

const ENCODINGS = [
  { value: "o200k_base", label: "GPT-4o and newer" },
  { value: "cl100k_base", label: "GPT-4 and 3.5" },
];
const LIMIT_UNITS = [
  { value: "characters", label: "Characters" },
  { value: "words", label: "Words" },
];

const example = props.meta.examples?.[0]?.input ?? "";

/**
 * The example is the initial state, not something added on mount, so the
 * server HTML already carries the chip and the counts and nothing moves when
 * the island hydrates. A shared link replaces it in onMounted.
 */
const startWithExample = example !== "" && !exampleDismissed;
const text = ref(startWithExample ? example : "");
/** The text the stats describe: `text`, debounced so a huge paste stays typeable. */
const analyzed = ref(startWithExample ? example : "");
const exampleActive = ref(startWithExample);
const encoding = ref("o200k_base");
const customLimit = ref<number | null>(null);
const customUnit = ref("characters");
const excludeStopWords = ref(true);
/** Which limit's overflow preview is open ("" for none). */
const overflowFor = ref("");
const ready = ref(false);

/* ---------------------------------------------------------------- */
/* selection                                                         */
/* ---------------------------------------------------------------- */

const areaWrap = ref<HTMLElement | null>(null);
const rootEl = ref<HTMLElement | null>(null);
const selection = ref("");

/**
 * The selection stays in force while focus is anywhere in the panel, so
 * "Copy all counts" or the token encoding switch still act on it. It ends
 * when focus leaves the panel altogether.
 */
function onFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget as Node | null;
  if (next && rootEl.value?.contains(next)) return;
  selection.value = "";
}

function readSelection(): void {
  const el = areaWrap.value?.querySelector("textarea");
  if (!el) return;
  const { selectionStart, selectionEnd } = el;
  selection.value =
    selectionStart !== selectionEnd ? el.value.slice(selectionStart, selectionEnd) : "";
}

/** A selection can change without any event on the textarea (shift plus arrows, select all). */
function onSelectionChange(): void {
  if (document.activeElement === areaWrap.value?.querySelector("textarea")) readSelection();
}

/** Text past this length is left out of the share link by the fragment helper. */
const LINK_LIMIT = 2000;
const tooLongForLink = computed(() => !exampleActive.value && text.value.length > LINK_LIMIT);

/** Why the last opened file was not loaded, if it was not. */
const fileNote = ref("");

/** What the tiles count: the selection when there is one, otherwise everything. */
const target = computed(() => selection.value || analyzed.value);

/* ---------------------------------------------------------------- */
/* counts                                                            */
/* ---------------------------------------------------------------- */

const stats = computed(() => countStats(target.value));
const sms = computed(() => smsInfo(target.value));
const classes = computed(() => classBreakdown(target.value));
const frequency = computed(() =>
  wordFrequency(target.value, { excludeStopWords: excludeStopWords.value, limit: 20 }),
);

const tokens = ref<number | null>(0);
let tokenRun = 0;

async function refreshTokens(): Promise<void> {
  const run = ++tokenRun;
  const value = target.value;
  if (value === "") {
    tokens.value = 0;
    return;
  }
  tokens.value = null;
  try {
    const count = await countTokens(
      value,
      encoding.value === "cl100k_base" ? "cl100k_base" : "o200k_base",
    );
    if (run === tokenRun) tokens.value = count;
  } catch {
    if (run === tokenRun) tokens.value = null;
  }
}

watch([target, encoding], () => void refreshTokens());

function n(value: number): string {
  return value.toLocaleString("en-US");
}

const tiles = computed(() => {
  const s = stats.value;
  return [
    { label: "Characters", value: n(s.characters) },
    { label: "Without spaces", value: n(s.charactersNoSpaces) },
    { label: "Words", value: n(s.words) },
    { label: "Sentences", value: n(s.sentences) },
    { label: "Paragraphs", value: n(s.paragraphs) },
    { label: "Lines", value: n(s.lines) },
    { label: "Reading time", value: formatDuration(s.readingSeconds) },
    { label: "Speaking time", value: formatDuration(s.speakingSeconds) },
  ];
});

const technical = computed(() => {
  const s = stats.value;
  return [
    { label: "UTF-8 bytes", value: n(s.utf8Bytes), note: formatBytes(s.utf8Bytes) },
    { label: "UTF-16 bytes", value: n(s.utf16Bytes), note: `${n(s.utf16Units)} code units` },
    { label: "Code points", value: n(s.codePoints), note: "Unicode scalar values" },
    { label: "Graphemes", value: n(s.characters), note: "what a reader sees" },
  ];
});

const classRows = computed(() => {
  const c = classes.value;
  return [
    { label: "Letters", value: c.letters },
    { label: "Uppercase", value: c.uppercase },
    { label: "Lowercase", value: c.lowercase },
    { label: "Digits", value: c.digits },
    { label: "Whitespace", value: c.whitespace },
    { label: "Punctuation", value: c.punctuation },
    { label: "Symbols", value: c.symbols },
    { label: "Emoji", value: c.emoji },
    { label: "Other", value: c.other },
  ];
});

const summaryText = computed(() =>
  [...tiles.value, ...technical.value]
    .map((row) => `${row.label}: ${row.value}`)
    .concat(tokens.value === null ? [] : [`Tokens: ${n(tokens.value)}`])
    .join("\n"),
);

/* ---------------------------------------------------------------- */
/* limits                                                            */
/* ---------------------------------------------------------------- */

const TONE: Record<LimitTone, "brand" | "warning" | "destructive"> = {
  ok: "brand",
  warning: "warning",
  over: "destructive",
};

interface Meter {
  id: string;
  label: string;
  unit: string;
  detail: string;
  percent: number;
  tone: LimitTone;
  /** A character limit can show where the text gets cut. */
  cutAt: number;
}

const meters = computed<Meter[]>(() => {
  const s = stats.value;
  const list: Meter[] = LIMIT_PRESETS.map((preset) => {
    const status = limitStatus(s.characters, preset.limit);
    return {
      id: preset.id,
      label: `${preset.label} (${preset.limit})`,
      unit: "characters",
      detail:
        status.remaining >= 0 ? `${n(status.remaining)} left` : `${n(-status.remaining)} over`,
      percent: status.percent,
      tone: status.tone,
      cutAt: preset.limit,
    };
  });
  const limit = customLimit.value;
  if (limit && limit > 0) {
    const words = customUnit.value === "words";
    const status = limitStatus(words ? s.words : s.characters, limit);
    list.push({
      id: "custom",
      label: `Your limit (${n(status.limit)} ${words ? "words" : "characters"})`,
      unit: customUnit.value,
      detail:
        status.remaining >= 0 ? `${n(status.remaining)} left` : `${n(-status.remaining)} over`,
      percent: status.percent,
      tone: status.tone,
      cutAt: words ? 0 : status.limit,
    });
  }
  return list;
});

const smsTone = computed<LimitTone>(() => (sms.value.segments > 1 ? "warning" : "ok"));
const smsPercent = computed(() => {
  const info = sms.value;
  if (info.segments === 0) return 0;
  const used = info.perSegment - (info.remaining % info.perSegment || 0);
  return info.remaining === 0 ? 100 : (used / info.perSegment) * 100;
});
const smsDetail = computed(() => {
  const info = sms.value;
  if (info.segments === 0) return "160 left";
  const parts = info.segments === 1 ? "1 message" : `${n(info.segments)} messages`;
  return `${parts}, ${n(info.remaining)} left`;
});

const overflow = computed(() => {
  const meter = meters.value.find((m) => m.id === overflowFor.value);
  if (!meter || meter.cutAt <= 0 || meter.tone !== "over") return null;
  return { label: meter.label, ...splitAtLimit(target.value, meter.cutAt) };
});

function toggleOverflow(id: string): void {
  overflowFor.value = overflowFor.value === id ? "" : id;
}

function onCustomLimit(event: Event): void {
  const raw = (event.target as HTMLInputElement).value.trim();
  const value = Math.floor(Number(raw));
  const valid = raw !== "" && Number.isFinite(value) && value > 0;
  limitInvalid.value = raw !== "" && !valid;
  customLimit.value = valid ? value : null;
}

/** True while the limit box holds something that is not a whole number above zero. */
const limitInvalid = ref(false);

/* ---------------------------------------------------------------- */
/* input plumbing                                                    */
/* ---------------------------------------------------------------- */

let debounce: ReturnType<typeof setTimeout> | undefined;

function syncFragment(): void {
  if (!ready.value) return;
  const opts: Record<string, string> = {};
  if (encoding.value !== "o200k_base") opts.encoding = encoding.value;
  if (customLimit.value) opts.limit = String(customLimit.value);
  if (customUnit.value !== "characters") opts.unit = customUnit.value;
  if (!excludeStopWords.value) opts.stop = "keep";
  // An untouched example is a suggestion, not the visitor's text.
  writeFragment({ input: exampleActive.value ? undefined : text.value, opts });
}

watch(text, (value) => {
  if (exampleActive.value && value !== example) exampleActive.value = false;
  clearTimeout(debounce);
  // Short text counts on the keystroke; a long paste waits for a pause.
  const delay = value.length > 20_000 ? 250 : 0;
  debounce = setTimeout(() => {
    analyzed.value = value;
    syncFragment();
  }, delay);
});
watch([encoding, customLimit, customUnit, excludeStopWords], syncFragment);

function clearAll(): void {
  if (exampleActive.value) exampleDismissed = true;
  exampleActive.value = false;
  selection.value = "";
  text.value = "";
}

async function onFiles(files: File[]): Promise<void> {
  const file = files[0];
  if (!file) return;
  // A NUL byte in the first stretch means this is not text; counting the
  // replacement characters a binary file decodes to would be meaningless.
  const head = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
  if (head.includes(0)) {
    fileNote.value = `${file.name} does not look like a text file, so it was not loaded. Open a plain text file such as .txt, .md or .csv.`;
    return;
  }
  fileNote.value = "";
  exampleActive.value = false;
  selection.value = "";
  text.value = await file.text();
}

onMounted(() => {
  const frag = readFragment();
  if (frag.opts.encoding === "cl100k_base") encoding.value = "cl100k_base";
  const limit = Math.floor(Number(frag.opts.limit));
  if (Number.isFinite(limit) && limit > 0) customLimit.value = limit;
  if (frag.opts.unit === "words") customUnit.value = "words";
  if (frag.opts.stop === "keep") excludeStopWords.value = false;

  if (frag.input) {
    exampleActive.value = false;
    text.value = frag.input;
    analyzed.value = frag.input;
  }
  ready.value = true;
  document.addEventListener("selectionchange", onSelectionChange);
  void refreshTokens();
});

onBeforeUnmount(() => {
  clearTimeout(debounce);
  document.removeEventListener("selectionchange", onSelectionChange);
});

const frequencyCsv = computed(() =>
  ["word,count,percent"]
    .concat(frequency.value.rows.map((r) => `${r.word},${r.count},${r.percent.toFixed(1)}`))
    .join("\n"),
);
</script>

<template>
  <div
    ref="rootEl"
    class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6"
    @focusout="onFocusOut"
  >
    <!-- editor -->
    <FileDrop
      bare
      :interactive="false"
      accept="text/*,.txt,.md,.json,.csv"
      class="rounded-[10px] focus-within:ring-3 focus-within:ring-ring/50"
      @files="onFiles"
    >
      <template #default="{ open }">
        <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2" @click.stop>
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <Label
              for="cc-text"
              class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
              >Text</Label
            >
            <span
              v-if="exampleActive"
              class="inline-flex items-center gap-1.5 rounded-[8px] border bg-card py-1 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
            >
              <Sparkles class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="font-medium">Example text</span>
              <button
                type="button"
                aria-label="Clear example"
                class="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                @click="clearAll"
              >
                <X class="size-3.5" aria-hidden="true" />
              </button>
            </span>
            <span
              v-if="selection"
              class="rounded-[8px] bg-[image:var(--grad-brand-soft)] px-2 py-1 text-xs font-medium"
              role="status"
              data-testid="selection-note"
            >
              Counting the selection only
            </span>
          </div>
          <div class="flex items-center gap-1">
            <Button variant="ghost" size="sm" :disabled="!text" @click="clearAll">Clear</Button>
            <Button variant="ghost" size="sm" @click="open">Open file...</Button>
          </div>
        </div>
        <div ref="areaWrap">
          <Textarea
            id="cc-text"
            v-model="text"
            placeholder="Type or paste text here. Select part of it to count just that part."
            spellcheck="false"
            class="max-h-[32rem] min-h-56 resize-y overflow-y-auto border-0 bg-transparent text-[15px] leading-relaxed shadow-none focus-visible:ring-0 dark:bg-transparent"
            @select="readSelection"
            @keyup="readSelection"
            @mouseup="readSelection"
          />
        </div>
      </template>
    </FileDrop>

    <ErrorBanner
      v-if="fileNote"
      variant="warning"
      :message="fileNote"
      dismissible
      @dismiss="fileNote = ''"
    />
    <p v-if="tooLongForLink" class="-mt-2 text-xs text-muted-foreground" data-testid="link-note">
      This text is over {{ n(LINK_LIMIT) }} characters, so a shared link carries your settings but
      not the text.
    </p>

    <!-- headline tiles -->
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="tiles">
      <div
        v-for="tile in tiles"
        :key="tile.label"
        class="flex flex-col gap-0.5 rounded-[10px] bg-secondary px-3 py-2.5 shadow-[var(--sh-inset)]"
      >
        <span class="text-xs text-muted-foreground">{{ tile.label }}</span>
        <span class="font-mono text-xl font-medium tabular-nums">{{ tile.value }}</span>
      </div>
    </div>

    <!-- technical counts -->
    <div class="flex flex-col gap-3 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >Encoding and tokens</span
        >
        <CopyButton :text="summaryText" label="Copy all counts" toast-title="Counts copied" />
      </div>
      <dl class="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <div v-for="row in technical" :key="row.label" class="flex min-w-0 flex-col">
          <dt class="text-xs text-muted-foreground">{{ row.label }}</dt>
          <dd class="font-mono text-base font-medium tabular-nums">{{ row.value }}</dd>
          <dd class="truncate text-xs text-muted-foreground">{{ row.note }}</dd>
        </div>
      </dl>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3">
        <div class="flex flex-col">
          <span class="text-xs text-muted-foreground">LLM tokens</span>
          <span class="font-mono text-base font-medium tabular-nums" data-testid="tokens">{{
            tokens === null ? "counting" : n(tokens)
          }}</span>
        </div>
        <Segmented v-model="encoding" :options="ENCODINGS" label="Token encoding" size="sm" wrap />
      </div>
    </div>

    <!-- limits -->
    <section class="flex flex-col gap-3" aria-labelledby="cc-limits">
      <h3
        id="cc-limits"
        class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
      >
        Limits
      </h3>
      <div class="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <div v-for="meter in meters" :key="meter.id" class="flex flex-col gap-1">
          <ProgressBar
            :value="meter.percent"
            :label="meter.label"
            :detail="meter.detail"
            :aria-label="`${meter.label}: ${meter.detail}`"
            :tone="TONE[meter.tone]"
            size="sm"
          />
          <button
            v-if="meter.tone === 'over' && meter.cutAt > 0"
            type="button"
            class="self-start rounded-[6px] text-xs text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            :aria-expanded="overflowFor === meter.id"
            @click="toggleOverflow(meter.id)"
          >
            {{ overflowFor === meter.id ? "Hide the cut" : "Show where it gets cut" }}
          </button>
        </div>

        <div class="flex flex-col gap-1">
          <ProgressBar
            :value="smsPercent"
            :label="`SMS, ${sms.encoding}`"
            :detail="smsDetail"
            :aria-label="`SMS, ${sms.encoding}, ${sms.perSegment} per message: ${smsDetail}`"
            :tone="TONE[smsTone]"
            size="sm"
          />
          <p v-if="sms.encoding === 'GSM-7'" class="text-xs text-muted-foreground">
            {{ sms.perSegment }} characters per message.
          </p>
          <p v-else class="text-xs text-muted-foreground">
            {{ sms.perSegment }} per message.
            <span class="font-mono text-foreground">{{ sms.forcing.join(" ") }}</span>
            is outside the GSM alphabet, so the whole message is sent as UCS-2 and each part holds
            fewer characters.
          </p>
        </div>
      </div>

      <div class="flex flex-wrap items-end gap-3">
        <div class="flex flex-col gap-1.5">
          <Label for="cc-limit" class="text-xs text-muted-foreground">Your own limit</Label>
          <Input
            id="cc-limit"
            type="number"
            inputmode="numeric"
            min="1"
            placeholder="none"
            :aria-invalid="limitInvalid"
            :value="customLimit ?? ''"
            class="w-28 font-mono tabular-nums"
            @input="onCustomLimit"
          />
        </div>
        <Segmented v-model="customUnit" :options="LIMIT_UNITS" label="Limit counts" />
        <p v-if="limitInvalid" role="alert" class="basis-full text-xs text-destructive">
          Enter a whole number, 1 or more.
        </p>
      </div>

      <div
        v-if="overflow"
        class="rounded-[10px] bg-secondary p-3 text-sm leading-relaxed shadow-[var(--sh-inset)]"
        data-testid="overflow"
      >
        <p class="mb-1 text-xs text-muted-foreground">
          {{ overflow.label }}: the shaded part does not fit.
        </p>
        <p class="max-h-48 overflow-y-auto break-words whitespace-pre-wrap">
          <span>{{ overflow.within }}</span><span
            class="rounded-[4px] bg-destructive/15 text-destructive"
            >{{ overflow.overflow }}</span
          >
        </p>
      </div>
    </section>

    <!-- breakdown and keywords -->
    <div class="grid gap-5 lg:grid-cols-2">
      <section class="flex flex-col gap-2" aria-labelledby="cc-classes">
        <h3
          id="cc-classes"
          class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
        >
          Character types
        </h3>
        <dl class="grid grid-cols-3 gap-2">
          <div
            v-for="row in classRows"
            :key="row.label"
            class="flex flex-col rounded-[8px] bg-secondary px-2.5 py-1.5 shadow-[var(--sh-inset)]"
          >
            <dt class="text-xs text-muted-foreground">{{ row.label }}</dt>
            <dd class="font-mono text-sm font-medium tabular-nums">{{ n(row.value) }}</dd>
          </div>
        </dl>
      </section>

      <section class="flex flex-col gap-2" aria-labelledby="cc-words">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3
            id="cc-words"
            class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >
            Most used words
          </h3>
          <div class="flex items-center gap-2">
            <Switch id="cc-stop" v-model="excludeStopWords" />
            <Label for="cc-stop" class="cursor-pointer text-sm">Skip common words</Label>
          </div>
        </div>
        <div
          v-if="frequency.rows.length"
          class="rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
        >
          <div class="flex items-center justify-between gap-2 px-3 pt-2">
            <span class="text-xs text-muted-foreground"
              >{{ n(frequency.unique) }} distinct of {{ n(frequency.total) }}</span
            >
            <CopyButton :text="frequencyCsv" label="Copy CSV" toast-title="Word counts copied" />
          </div>
          <div
            class="max-h-72 overflow-y-auto px-1 pb-2"
            role="region"
            tabindex="0"
            aria-label="Word counts"
          >
            <table class="w-full text-sm">
              <thead class="sr-only">
                <tr>
                  <th>Word</th>
                  <th>Count</th>
                  <th>Share</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in frequency.rows" :key="row.word">
                  <td class="max-w-0 truncate px-2 py-0.5 font-mono">{{ row.word }}</td>
                  <td class="w-14 px-2 py-0.5 text-right font-mono tabular-nums">
                    {{ n(row.count) }}
                  </td>
                  <td class="w-16 px-2 py-0.5 text-right text-muted-foreground tabular-nums">
                    {{ row.percent.toFixed(1) }}%
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <p v-else class="text-sm text-muted-foreground">
          Words appear here once there is text to count.
        </p>
      </section>
    </div>
  </div>
</template>

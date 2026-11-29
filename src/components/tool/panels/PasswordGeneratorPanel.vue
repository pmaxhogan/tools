<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { RefreshCw, Download } from "lucide-vue-next";
import { ToolError, type ToolMeta } from "@/tools/types";
import {
  GUESSES_PER_SECOND,
  generateMany,
  segmentByClass,
  strengthLabel,
  type Generated,
  type PasswordOpts,
} from "@/tools/password-generator/index";
import { readFragment, writeFragment } from "@/lib/fragment";
import { downloadText } from "@/lib/download";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";

/**
 * Bespoke panel for the password generator: the generated value is the page,
 * and every control regenerates it. All generation and all entropy math live
 * in src/tools/password-generator/index.ts; this file only holds control
 * state and renders.
 *
 * A generated secret never reaches the URL fragment or storage. Only the
 * settings round trip through the fragment, and the seed is left out as well,
 * because a link that carried a seed would let its reader rebuild the value.
 */
defineProps<{ meta: ToolMeta }>();

const MODES = [
  { value: "password", label: "Password" },
  { value: "passphrase", label: "Passphrase" },
  { value: "pin", label: "PIN" },
];

interface State {
  mode: string;
  length: number;
  lowercase: boolean;
  uppercase: boolean;
  digits: boolean;
  symbols: boolean;
  excludeAmbiguous: boolean;
  requireEach: boolean;
  excludeChars: string;
  words: number;
  separator: string;
  capitalize: boolean;
  appendNumber: boolean;
  pinLength: number;
  count: number;
}

const DEFAULTS: State = {
  mode: "password",
  length: 20,
  lowercase: true,
  uppercase: true,
  digits: true,
  symbols: true,
  excludeAmbiguous: false,
  requireEach: false,
  excludeChars: "",
  words: 6,
  separator: "-",
  capitalize: false,
  appendNumber: false,
  pinLength: 6,
  count: 1,
};

const LIMITS = {
  length: [8, 128],
  words: [3, 12],
  pinLength: [3, 32],
  count: [1, 500],
} as const;

const state = ref<State>({ ...DEFAULTS });
/** Kept in memory only; see the note on the component. */
const seed = ref("");

const results = ref<Generated[]>([]);
const error = ref<{ message: string; fix?: string } | null>(null);
const ready = ref(false);

const CHARSETS: { key: "lowercase" | "uppercase" | "digits" | "symbols"; label: string }[] = [
  { key: "lowercase", label: "a-z" },
  { key: "uppercase", label: "A-Z" },
  { key: "digits", label: "0-9" },
  { key: "symbols", label: "!@#$" },
];

function clamp(value: number, [min, max]: readonly [number, number], fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function generate(): void {
  const s = state.value;
  const opts: PasswordOpts = { ...s, seed: seed.value };
  try {
    results.value = generateMany(opts);
    error.value = null;
  } catch (e) {
    results.value = [];
    error.value =
      e instanceof ToolError
        ? { message: e.message, fix: e.fix }
        : { message: e instanceof Error ? e.message : "Could not generate a value." };
  }
}

function syncFragment(): void {
  const opts: Record<string, string> = {};
  const s = state.value as unknown as Record<string, unknown>;
  const d = DEFAULTS as unknown as Record<string, unknown>;
  // Only what differs from the defaults, so an untouched page keeps a clean URL.
  for (const key of Object.keys(d)) {
    if (s[key] !== d[key]) opts[key] = String(s[key]);
  }
  writeFragment({ opts });
}

function loadFragment(): void {
  const raw = readFragment().opts;
  const next = { ...DEFAULTS } as unknown as Record<string, unknown>;
  const d = DEFAULTS as unknown as Record<string, unknown>;
  for (const key of Object.keys(d)) {
    const value = raw[key];
    if (value === undefined) continue;
    if (typeof d[key] === "boolean") next[key] = value === "true";
    else if (typeof d[key] === "number") next[key] = Number(value);
    else next[key] = value;
  }
  const s = next as unknown as State;
  if (!MODES.some((m) => m.value === s.mode)) s.mode = "password";
  s.length = clamp(s.length, LIMITS.length, DEFAULTS.length);
  s.words = clamp(s.words, LIMITS.words, DEFAULTS.words);
  s.pinLength = clamp(s.pinLength, LIMITS.pinLength, DEFAULTS.pinLength);
  s.count = clamp(s.count, LIMITS.count, DEFAULTS.count);
  state.value = s;
}

onMounted(() => {
  loadFragment();
  ready.value = true;
  generate();
  document.addEventListener("keydown", onDocumentKey);
});

watch(
  [state, seed],
  () => {
    if (!ready.value) return;
    generate();
    syncFragment();
  },
  { deep: true },
);

/**
 * A number box applies a typed value as soon as it is in range, and clamps
 * only on change (blur or Enter), so a half typed value is never rewritten
 * under the cursor.
 */
function typeNumber(key: keyof typeof LIMITS, event: Event): void {
  const text = (event.target as HTMLInputElement).value;
  const value = Number(text);
  const [min, max] = LIMITS[key];
  if (text.trim() !== "" && Number.isInteger(value) && value >= min && value <= max)
    state.value[key] = value;
}

function commitNumber(key: keyof typeof LIMITS, event: Event): void {
  const el = event.target as HTMLInputElement;
  const value = clamp(Number(el.value), LIMITS[key], state.value[key]);
  state.value[key] = value;
  el.value = String(value);
}

function setSlider(key: keyof typeof LIMITS, value: number[] | undefined): void {
  const first = value?.[0];
  if (first !== undefined) state.value[key] = clamp(first, LIMITS[key], state.value[key]);
}

const first = computed(() => results.value[0] ?? null);

/**
 * Stands in for the value in the server rendered page and until the first
 * real one exists, drawn invisibly. A secret cannot be generated at build
 * time (every visitor would be served the same one), so without this the
 * whole card appeared on hydration and pushed the controls down the page.
 * It has the default length, so the card is already the right height.
 */
const PLACEHOLDER: Generated = {
  value: "0".repeat(DEFAULTS.length),
  bits: 128.9,
  poolSize: 87,
  crackTime: "0",
};
const pending = computed(() => first.value === null);
const shown = computed(() => first.value ?? (error.value ? null : PLACEHOLDER));
const segments = computed(() => (shown.value ? segmentByClass(shown.value.value) : []));
const strength = computed(() => (shown.value ? strengthLabel(shown.value.bits) : null));

/** A seed pins the output, so asking for another value cannot change anything. */
const seeded = computed(() => seed.value !== "");
const allText = computed(() => results.value.map((r) => r.value).join("\n"));
const isBulk = computed(() => results.value.length > 1);

const noun = computed(() =>
  state.value.mode === "passphrase"
    ? "passphrase"
    : state.value.mode === "pin"
      ? "PIN"
      : "password",
);

const poolNote = computed(() => {
  const r = shown.value;
  if (!r) return "";
  if (state.value.mode === "passphrase")
    return `${state.value.words} words from a list of ${r.poolSize.toLocaleString("en-US")}`;
  if (state.value.mode === "pin") return `${state.value.pinLength} digits`;
  return `${state.value.length} characters from a pool of ${r.poolSize}`;
});

const rateText = GUESSES_PER_SECOND.toLocaleString("en-US");

const SEGMENT_CLASS: Record<string, string> = {
  lower: "",
  upper: "",
  digit: "text-primary",
  symbol: "text-[color:var(--positive)]",
};

const BAR_TONE = [
  "bg-destructive",
  "bg-destructive",
  "bg-[color:var(--chart-4,var(--primary))]",
  "bg-[color:var(--positive)]",
  "bg-[color:var(--positive)]",
];

const valueEl = ref<HTMLElement | null>(null);

/**
 * R from anywhere on the page while this panel is mounted, plus Space and
 * Enter on the value itself. Listening on the document matters: right after
 * load focus is on the body, and a listener on the panel never saw the key.
 * Text fields, other editable regions, and modifier chords are left alone.
 */
function onDocumentKey(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target as HTMLElement | null;
  const tag = target?.tagName ?? "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable)
    return;
  // An open dialog, palette, or dropdown owns the keyboard.
  if (document.querySelector("[data-dismissable-layer]")) return;
  const onValue = target !== null && target === valueEl.value;
  if (
    event.key === "r" ||
    event.key === "R" ||
    (onValue && (event.key === " " || event.key === "Enter"))
  ) {
    event.preventDefault();
    generate();
  }
}

function download(): void {
  downloadText(`${allText.value}\n`, `${noun.value.toLowerCase()}s.txt`);
}

onBeforeUnmount(() => {
  document.removeEventListener("keydown", onDocumentKey);
  // Do not keep generated secrets reachable after the visitor leaves the page.
  results.value = [];
});
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <Segmented v-model="state.mode" :options="MODES" label="What to generate" class="self-start" />

    <!-- the value -->
    <div
      v-if="shown"
      class="flex flex-col gap-4 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)] sm:p-6"
      :class="pending ? 'invisible' : ''"
      :aria-hidden="pending ? 'true' : undefined"
    >
      <div
        ref="valueEl"
        :tabindex="pending ? -1 : 0"
        role="group"
        :aria-label="`Generated ${noun}. Press Space, Enter or R for a new one.`"
        class="rounded-[8px] font-mono text-2xl leading-snug font-medium tracking-[0.02em] break-all outline-none select-all focus-visible:ring-3 focus-visible:ring-ring/50 sm:text-3xl"
        :class="state.mode === 'passphrase' ? 'break-words' : ''"
        :data-testid="pending ? undefined : 'generated-value'"
      >
        <span v-for="(part, i) in segments" :key="i" :class="SEGMENT_CLASS[part.kind]">{{
          part.text
        }}</span>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <CopyButton
          :text="shown.value"
          :disabled="pending"
          :label="`Copy ${noun}`"
          variant="default"
          size="default"
          :toast-title="`${noun.charAt(0).toUpperCase()}${noun.slice(1)} copied`"
        />
        <Button variant="outline" :disabled="pending || seeded" @click="generate">
          <RefreshCw class="size-4" aria-hidden="true" />
          Regenerate
        </Button>
        <span v-if="seeded" class="text-xs text-muted-foreground">
          Fixed while a seed is set. Clear the seed for a new value.
        </span>
        <span v-else class="hidden text-xs text-muted-foreground sm:inline">
          or press
          <kbd class="rounded-[8px] bg-card px-1.5 py-0.5 font-mono shadow-[var(--sh-sm)]">R</kbd>
        </span>
      </div>

      <!-- strength -->
      <div v-if="strength" class="flex flex-col gap-2" role="status" aria-live="off">
        <div class="flex gap-1" aria-hidden="true">
          <span
            v-for="n in 5"
            :key="n"
            class="h-1.5 flex-1 rounded-full transition-colors duration-[120ms] motion-reduce:transition-none"
            :class="n - 1 <= strength.level ? BAR_TONE[strength.level] : 'bg-card'"
          />
        </div>
        <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
          <span class="font-semibold">{{ strength.label }}</span>
          <span class="font-mono tabular-nums">{{ shown.bits.toFixed(1) }} bits of entropy</span>
          <span class="text-muted-foreground">{{ poolNote }}</span>
        </div>
        <p class="text-xs text-muted-foreground">
          Time to try every combination at {{ rateText }} guesses per second (an offline attack on a
          fast hash):
          <span class="font-mono font-medium text-foreground">{{ shown.crackTime }}</span
          >. The estimate assumes the attacker knows these settings but not the value.
        </p>
      </div>
    </div>

    <ErrorBanner v-if="error" :message="error.message" :hint="error.fix" />

    <!-- password controls -->
    <div v-if="state.mode === 'password'" class="flex flex-col gap-4">
      <div class="flex flex-col gap-1.5">
        <Label for="pw-length" class="text-xs text-muted-foreground">Length</Label>
        <div class="flex items-center gap-3">
          <Slider
            :model-value="[state.length]"
            :min="LIMITS.length[0]"
            :max="LIMITS.length[1]"
            :step="1"
            aria-label="Password length"
            class="min-w-0 flex-1"
            @update:model-value="(v) => setSlider('length', v)"
          />
          <Input
            id="pw-length"
            type="number"
            inputmode="numeric"
            :min="LIMITS.length[0]"
            :max="LIMITS.length[1]"
            :value="state.length"
            class="w-20 font-mono tabular-nums"
            @input="(e: Event) => typeNumber('length', e)"
            @change="(e: Event) => commitNumber('length', e)"
          />
        </div>
      </div>

      <fieldset class="flex flex-col gap-2">
        <legend class="mb-2 text-xs text-muted-foreground">Character sets</legend>
        <div class="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
          <div v-for="set in CHARSETS" :key="set.key" class="flex items-center gap-2">
            <Switch :id="`pw-${set.key}`" v-model="state[set.key]" />
            <Label :for="`pw-${set.key}`" class="cursor-pointer font-mono text-sm">{{
              set.label
            }}</Label>
          </div>
        </div>
      </fieldset>

      <div class="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <div class="flex items-center gap-2">
          <Switch id="pw-ambiguous" v-model="state.excludeAmbiguous" />
          <Label for="pw-ambiguous" class="cursor-pointer text-sm"
            >Skip look-alikes
            <span class="font-mono text-muted-foreground">0 O 1 l I |</span></Label
          >
        </div>
        <div class="flex items-center gap-2">
          <Switch id="pw-each" v-model="state.requireEach" />
          <Label for="pw-each" class="cursor-pointer text-sm">At least one of each set</Label>
        </div>
      </div>

      <div class="flex flex-col gap-1.5 sm:max-w-sm">
        <Label for="pw-exclude" class="text-xs text-muted-foreground"
          >Also exclude these characters</Label
        >
        <Input
          id="pw-exclude"
          v-model="state.excludeChars"
          class="font-mono"
          spellcheck="false"
          autocomplete="off"
          placeholder="for example {}[]&quot;'"
        />
      </div>
    </div>

    <!-- passphrase controls -->
    <div v-else-if="state.mode === 'passphrase'" class="flex flex-col gap-4">
      <div class="flex flex-col gap-1.5">
        <Label for="pw-words" class="text-xs text-muted-foreground">Words</Label>
        <div class="flex items-center gap-3">
          <Slider
            :model-value="[state.words]"
            :min="LIMITS.words[0]"
            :max="LIMITS.words[1]"
            :step="1"
            aria-label="Word count"
            class="min-w-0 flex-1"
            @update:model-value="(v) => setSlider('words', v)"
          />
          <Input
            id="pw-words"
            type="number"
            inputmode="numeric"
            :min="LIMITS.words[0]"
            :max="LIMITS.words[1]"
            :value="state.words"
            class="w-20 font-mono tabular-nums"
            @input="(e: Event) => typeNumber('words', e)"
            @change="(e: Event) => commitNumber('words', e)"
          />
        </div>
      </div>
      <div class="grid items-end gap-x-4 gap-y-3 sm:grid-cols-3">
        <div class="flex flex-col gap-1.5">
          <Label for="pw-separator" class="text-xs text-muted-foreground">Separator</Label>
          <Input
            id="pw-separator"
            v-model="state.separator"
            class="font-mono"
            spellcheck="false"
            autocomplete="off"
            placeholder="none"
          />
        </div>
        <div class="flex h-8 items-center gap-2">
          <Switch id="pw-capitalize" v-model="state.capitalize" />
          <Label for="pw-capitalize" class="cursor-pointer text-sm">Capitalize words</Label>
        </div>
        <div class="flex h-8 items-center gap-2">
          <Switch id="pw-number" v-model="state.appendNumber" />
          <Label for="pw-number" class="cursor-pointer text-sm">Add a digit</Label>
        </div>
      </div>
    </div>

    <!-- pin controls -->
    <div v-else class="flex flex-col gap-1.5">
      <Label for="pw-pin" class="text-xs text-muted-foreground">Digits</Label>
      <div class="flex items-center gap-3">
        <Slider
          :model-value="[state.pinLength]"
          :min="LIMITS.pinLength[0]"
          :max="LIMITS.pinLength[1]"
          :step="1"
          aria-label="PIN length"
          class="min-w-0 flex-1"
          @update:model-value="(v) => setSlider('pinLength', v)"
        />
        <Input
          id="pw-pin"
          type="number"
          inputmode="numeric"
          :min="LIMITS.pinLength[0]"
          :max="LIMITS.pinLength[1]"
          :value="state.pinLength"
          class="w-20 font-mono tabular-nums"
          @input="(e: Event) => typeNumber('pinLength', e)"
          @change="(e: Event) => commitNumber('pinLength', e)"
        />
      </div>
    </div>

    <!-- bulk and seed -->
    <div class="grid gap-x-4 gap-y-3 border-t pt-4 sm:grid-cols-[auto_1fr]">
      <div class="flex flex-col gap-1.5">
        <Label for="pw-count" class="text-xs text-muted-foreground">How many</Label>
        <Input
          id="pw-count"
          type="number"
          inputmode="numeric"
          :min="LIMITS.count[0]"
          :max="LIMITS.count[1]"
          :value="state.count"
          class="w-24 font-mono tabular-nums"
          @input="(e: Event) => typeNumber('count', e)"
          @change="(e: Event) => commitNumber('count', e)"
        />
      </div>
      <div class="flex flex-col gap-1.5">
        <Label for="pw-seed" class="text-xs text-muted-foreground"
          >Seed (optional, makes the output reproducible)</Label
        >
        <Input
          id="pw-seed"
          v-model="seed"
          class="font-mono"
          spellcheck="false"
          autocomplete="off"
          placeholder="leave empty for true randomness"
        />
        <p v-if="seed" class="text-xs text-muted-foreground">
          A seeded value is predictable to anyone who knows the seed. Use it for tests, not for real
          accounts.
        </p>
      </div>
    </div>

    <!-- bulk list -->
    <div
      v-if="isBulk"
      class="flex flex-col rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
      data-testid="bulk-list"
    >
      <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
        <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >{{ results.length }} values</span
        >
        <div class="flex items-center gap-1">
          <CopyButton :text="allText" label="Copy all" toast-title="All values copied" />
          <Button variant="ghost" size="sm" @click="download">
            <Download class="size-4" aria-hidden="true" />
            Download .txt
          </Button>
        </div>
      </div>
      <ol class="max-h-96 overflow-y-auto px-1 py-2" tabindex="0" aria-label="Generated values">
        <li
          v-for="(row, i) in results"
          :key="i"
          class="flex items-center gap-2 rounded-[8px] px-2 py-0.5 hover:bg-card"
        >
          <span class="w-8 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{{
            i + 1
          }}</span>
          <span class="min-w-0 flex-1 font-mono text-sm break-all">{{ row.value }}</span>
          <CopyButton :text="row.value" :aria-label="`Copy value ${i + 1}`" />
        </li>
      </ol>
    </div>
  </div>
</template>

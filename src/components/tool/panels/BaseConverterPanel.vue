<script lang="ts">
/** Set once the visitor clears the worked example; survives view transitions, never stored. */
let exampleDismissed = false;
</script>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { Sparkles, X } from "@lucide/vue";
import type { ToolMeta } from "@/tools/types";
import {
  BASES,
  bitFacts,
  bitsNeeded,
  customBase,
  fitsWidth,
  formatInBase,
  naturalWidth,
  parseInBase,
  suggestBase,
  toPattern,
  toSigned,
  toggleBit,
  type BaseSpec,
} from "@/tools/base-converter/convert";
import { readFragment, writeFragment } from "@/lib/fragment";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import CopyButton from "../CopyButton.vue";

/**
 * Bespoke panel for the base converter: one editable row per base, all kept
 * in step, plus a clickable bit grid. Parsing, formatting, two's complement
 * and the bit facts all live in src/tools/base-converter/convert.ts; this
 * file holds the one canonical BigInt and the row being typed in.
 */
const props = defineProps<{ meta: ToolMeta }>();

const WIDTH_OPTIONS = [
  { value: "auto", label: "Any size" },
  { value: "8", label: "8 bit" },
  { value: "16", label: "16 bit" },
  { value: "32", label: "32 bit" },
  { value: "64", label: "64 bit" },
];

const value = ref<bigint | null>(null);
const width = ref("auto");
const group = ref(true);
const prefix = ref(false);
const uppercase = ref(false);
const radix = ref(62);
const exampleActive = ref(false);
const ready = ref(false);

/** The row being typed in, its raw text, and what went wrong with it. */
const editing = ref<string | null>(null);
const draft = ref("");
const failure = ref<{ id: string; message: string; fix: string; suggest: BaseSpec | null } | null>(
  null,
);

const rows = computed<BaseSpec[]>(() => [...BASES, customBase(radix.value)]);
const bits = computed(() => (width.value === "auto" ? null : Number(width.value)));

/** Digits a base needs to show every bit of the chosen width. */
function digitsFor(spec: BaseSpec, w: number): number {
  return Math.ceil(w / Math.log2(spec.radix));
}

function display(spec: BaseSpec): string {
  const v = value.value;
  if (v === null) return "";
  const w = bits.value;
  // Decimal always shows the number itself; every other base shows the bit
  // pattern once a width is chosen, which is what makes -42 read as d6.
  if (w === null || spec.id === "dec")
    return formatInBase(v, spec, {
      group: group.value,
      prefix: prefix.value,
      uppercase: uppercase.value,
    });
  const padded = spec.radix === 2 || spec.radix === 8 || spec.radix === 16;
  return formatInBase(toPattern(v, w), spec, {
    group: group.value,
    prefix: prefix.value,
    uppercase: uppercase.value,
    minDigits: padded ? digitsFor(spec, w) : undefined,
  });
}

function shown(spec: BaseSpec): string {
  return editing.value === spec.id ? draft.value : display(spec);
}

function onFocus(spec: BaseSpec): void {
  editing.value = spec.id;
  draft.value = display(spec);
}

function onBlur(spec: BaseSpec): void {
  if (editing.value !== spec.id) return;
  // Keep a broken draft on screen so the error under it still makes sense.
  if (failure.value?.id === spec.id) return;
  editing.value = null;
}

function prefixedBase(raw: string): BaseSpec | null {
  const body = raw.trim().replace(/^[+-]/, "").slice(0, 2).toLowerCase();
  return BASES.find((b) => b.prefix === body) ?? null;
}

function onInput(spec: BaseSpec, event: Event): void {
  const raw = (event.target as HTMLInputElement).value;
  editing.value = spec.id;
  draft.value = raw;
  exampleActive.value = false;
  if (raw.trim() === "") {
    value.value = null;
    failure.value = null;
    return;
  }
  // A value pasted with its own 0x, 0b or 0o prefix is read in that base when
  // the row it landed in cannot read it (0b1 typed into hex stays hex).
  let result = parseInBase(raw, spec);
  if (!result.ok) {
    const other = prefixedBase(raw);
    if (other) result = parseInBase(raw, other);
  }
  if (result.ok) {
    value.value = result.value;
    failure.value = null;
  } else {
    failure.value = {
      id: spec.id,
      message: result.message,
      fix: result.fix,
      suggest: suggestBase(raw, spec),
    };
  }
}

/** The "read as hexadecimal" rescue under a failed row. */
function readAs(spec: BaseSpec): void {
  const result = parseInBase(draft.value, spec);
  if (!result.ok) return;
  value.value = result.value;
  failure.value = null;
  editing.value = null;
}

function clearAll(): void {
  if (exampleActive.value) exampleDismissed = true;
  exampleActive.value = false;
  value.value = null;
  failure.value = null;
  editing.value = null;
  draft.value = "";
}

/* ---------------------------------------------------------------- */
/* bits                                                              */
/* ---------------------------------------------------------------- */

const gridWidth = computed(() => {
  if (value.value === null) return bits.value ?? 8;
  return bits.value ?? naturalWidth(value.value);
});

const pattern = computed(() =>
  value.value === null || gridWidth.value === null ? null : toPattern(value.value, gridWidth.value),
);

const overflowed = computed(
  () => value.value !== null && bits.value !== null && !fitsWidth(value.value, bits.value),
);

/** Bytes of the grid, most significant first, each a list of bit indexes. */
const gridBytes = computed(() => {
  const w = gridWidth.value;
  if (w === null) return [];
  const out: { index: number; bits: number[] }[] = [];
  for (let byte = w / 8 - 1; byte >= 0; byte--) {
    const list: number[] = [];
    for (let bit = byte * 8 + 7; bit >= byte * 8; bit--) list.push(bit);
    out.push({ index: byte, bits: list });
  }
  return out;
});

function bitOn(bit: number): boolean {
  return pattern.value !== null && ((pattern.value >> BigInt(bit)) & 1n) === 1n;
}

/** The one bit that is in the tab order; arrow keys move it (roving tabindex). */
const focusBit = ref(0);
const gridEl = ref<HTMLElement | null>(null);

/**
 * The bit drawn directly under (or over) the focused one. How many bytes share
 * a line depends on the panel width, so this is read from where the buttons
 * actually are instead of assumed. Null when there is no line that way.
 */
function bitBelowOrAbove(down: boolean): number | null {
  const buttons = Array.from(gridEl.value?.querySelectorAll<HTMLElement>("[data-bit]") ?? []);
  const current = buttons.find((b) => b.dataset.bit === String(focusBit.value));
  if (!current) return null;
  const from = current.getBoundingClientRect();
  let best: { bit: number; rowGap: number; drift: number } | null = null;
  for (const button of buttons) {
    const rect = button.getBoundingClientRect();
    const rowGap = down ? rect.top - from.top : from.top - rect.top;
    if (rowGap < 4) continue;
    const drift = Math.abs(rect.left - from.left);
    if (
      best === null ||
      rowGap < best.rowGap - 2 ||
      (Math.abs(rowGap - best.rowGap) <= 2 && drift < best.drift)
    )
      best = { bit: Number(button.dataset.bit), rowGap, drift };
  }
  return best === null ? null : best.bit;
}

function onGridKey(event: KeyboardEvent): void {
  const w = gridWidth.value;
  if (w === null) return;
  // Bits are drawn most significant first, so "left" is the higher index.
  let next = focusBit.value;
  if (event.key === "ArrowLeft") next += 1;
  else if (event.key === "ArrowRight") next -= 1;
  else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    event.preventDefault();
    const below = bitBelowOrAbove(event.key === "ArrowDown");
    if (below === null) return;
    next = below;
  } else if (event.key === "Home") next = w - 1;
  else if (event.key === "End") next = 0;
  else return;
  event.preventDefault();
  focusBit.value = Math.min(w - 1, Math.max(0, next));
  gridEl.value?.querySelector<HTMLElement>(`[data-bit="${focusBit.value}"]`)?.focus();
}

watch(gridWidth, (w) => {
  if (w !== null && focusBit.value > w - 1) focusBit.value = w - 1;
});

function flip(bit: number): void {
  const w = gridWidth.value;
  // While the value does not fit the width the grid shows only its low bits,
  // and flipping one would quietly throw the rest of the number away.
  if (w === null || overflowed.value) return;
  focusBit.value = bit;
  const next = toggleBit(pattern.value ?? 0n, bit);
  exampleActive.value = false;
  editing.value = null;
  failure.value = null;
  // A negative number stays a negative number while a width is pinned.
  value.value =
    bits.value !== null && value.value !== null && value.value < 0n ? toSigned(next, w) : next;
}

const facts = computed(() => {
  const w = gridWidth.value;
  const p = pattern.value;
  if (w === null || p === null) return null;
  const f = bitFacts(p, w);
  const hex = BASES.find((b) => b.id === "hex")!;
  return [
    { label: "Unsigned", value: p.toString() },
    { label: "Signed (two's complement)", value: toSigned(p, w).toString() },
    { label: "Bits set", value: String(f.popcount) },
    { label: "Leading zeros", value: String(f.leadingZeros) },
    { label: "Trailing zeros", value: String(f.trailingZeros) },
    {
      label: "Bytes",
      value: f.bytes.map((b) => b.toString(16).padStart(2, "0")).join(" "),
    },
    {
      label: "Byte order swapped",
      value: formatInBase(f.swapped, hex, { prefix: true, minDigits: w / 4 }),
    },
    { label: "As ASCII", value: f.ascii },
    ...(f.utf8 !== null && f.utf8 !== f.ascii ? [{ label: "As UTF-8", value: f.utf8 }] : []),
  ];
});

const neededBits = computed(() => (value.value === null ? null : bitsNeeded(value.value)));

/** Set when a shared link carried something that is not a number. */
const linkError = ref("");

/* ---------------------------------------------------------------- */
/* fragment                                                          */
/* ---------------------------------------------------------------- */

function syncFragment(): void {
  if (!ready.value) return;
  const opts: Record<string, string> = {};
  if (width.value !== "auto") opts.w = width.value;
  if (!group.value) opts.g = "off";
  if (prefix.value) opts.p = "on";
  if (uppercase.value) opts.u = "on";
  if (radix.value !== 62) opts.r = String(radix.value);
  writeFragment({
    input: exampleActive.value || value.value === null ? undefined : value.value.toString(),
    opts,
  });
}

watch([value, width, group, prefix, uppercase, radix], syncFragment);

/** Reads a link's input the way the old single box did: prefix first, then the chosen base. */
function parseLinked(raw: string, inputBase: string | undefined): bigint | null {
  const body = raw.trim().replace(/^[+-]/, "").toLowerCase();
  const byPrefix = body.startsWith("0x")
    ? "hex"
    : body.startsWith("0b")
      ? "bin"
      : body.startsWith("0o")
        ? "oct"
        : null;
  const legacy = inputBase && inputBase !== "auto" ? Number(inputBase) : 10;
  const spec =
    BASES.find((b) => b.id === byPrefix) ??
    BASES.find((b) => b.radix === legacy && b.id !== "b32") ??
    customBase(legacy);
  const result = parseInBase(raw, spec);
  return result.ok ? result.value : null;
}

/** Shown under the custom row when a typed base had to be pulled back into range. */
const radixNote = ref("");

function onRadix(event: Event): void {
  const el = event.target as HTMLInputElement;
  const typed = Math.floor(Number(el.value));
  const valid = el.value.trim() !== "" && Number.isFinite(typed);
  const next = valid ? Math.min(62, Math.max(2, typed)) : radix.value;
  radixNote.value =
    valid && next === typed ? "" : `Bases run from 2 to 62, so this stays at base ${next}.`;
  radix.value = next;
  // The bound value may not have changed, so nothing would re-patch the box.
  el.value = String(next);
}

onMounted(() => {
  const frag = readFragment();
  if (WIDTH_OPTIONS.some((o) => o.value === frag.opts.w)) width.value = frag.opts.w!;
  if (frag.opts.g === "off") group.value = false;
  if (frag.opts.p === "on") prefix.value = true;
  if (frag.opts.u === "on") uppercase.value = true;
  const r = Math.floor(Number(frag.opts.r));
  if (Number.isFinite(r) && r >= 2 && r <= 62) radix.value = r;

  const linked = frag.input ? parseLinked(frag.input, frag.opts.inputBase) : null;
  if (frag.input && linked === null) {
    const shown = frag.input.length > 40 ? `${frag.input.slice(0, 40)}...` : frag.input;
    linkError.value = `This link carried "${shown}", which is not a whole number in its base. Type a number in any row instead.`;
  }
  if (linked !== null) {
    value.value = linked;
  } else if (!exampleDismissed && !frag.input) {
    const example = props.meta.examples?.[0]?.input;
    const parsed = example ? parseLinked(example, undefined) : null;
    if (parsed !== null) {
      value.value = parsed;
      exampleActive.value = true;
    }
  }
  ready.value = true;
});
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <!-- settings -->
    <div class="flex flex-wrap items-center gap-x-5 gap-y-3">
      <Segmented v-model="width" :options="WIDTH_OPTIONS" label="Bit width" wrap />
      <div class="flex items-center gap-2">
        <Switch id="bc-group" v-model="group" />
        <Label for="bc-group" class="cursor-pointer text-sm">Group digits</Label>
      </div>
      <div class="flex items-center gap-2">
        <Switch id="bc-prefix" v-model="prefix" />
        <Label for="bc-prefix" class="cursor-pointer text-sm">Prefixes (0x, 0b, 0o)</Label>
      </div>
      <div class="flex items-center gap-2">
        <Switch id="bc-upper" v-model="uppercase" />
        <Label for="bc-upper" class="cursor-pointer text-sm">Uppercase</Label>
      </div>
      <div class="ml-auto flex items-center gap-2">
        <span
          v-if="exampleActive"
          class="inline-flex items-center gap-1.5 rounded-[8px] border bg-card py-1 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
        >
          <Sparkles class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span class="font-medium">Example value</span>
          <button
            type="button"
            aria-label="Clear example"
            class="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            @click="clearAll"
          >
            <X class="size-3.5" aria-hidden="true" />
          </button>
        </span>
        <Button v-else variant="ghost" size="sm" :disabled="value === null" @click="clearAll"
          >Clear</Button
        >
      </div>
    </div>

    <p
      v-if="linkError && value === null"
      role="alert"
      class="rounded-[10px] bg-amber-500/10 px-3 py-2 text-sm"
      data-testid="link-error"
    >
      {{ linkError }}
    </p>

    <!-- one editable row per base -->
    <div class="flex flex-col gap-3" data-testid="rows">
      <div v-for="spec in rows" :key="spec.id" class="flex flex-col gap-1">
        <div
          class="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 sm:grid-cols-[9rem_1fr_auto]"
        >
          <div class="col-span-2 flex items-center gap-2 sm:col-span-1">
            <Label
              :for="spec.id === 'custom' ? 'bc-radix' : `bc-${spec.id}`"
              class="text-sm font-medium"
              >{{ spec.id === "custom" ? "Base" : spec.label }}</Label
            >
            <Input
              v-if="spec.id === 'custom'"
              id="bc-radix"
              type="number"
              inputmode="numeric"
              min="2"
              max="62"
              :value="radix"
              aria-label="Custom base, 2 to 62"
              class="h-7 w-16 font-mono tabular-nums"
              @change="onRadix"
            />
            <span v-else class="text-xs text-muted-foreground tabular-nums">{{ spec.radix }}</span>
          </div>
          <Input
            :id="`bc-${spec.id}`"
            :value="shown(spec)"
            :data-base="spec.id"
            :aria-label="spec.id === 'custom' ? `Value in base ${spec.radix}` : undefined"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            :inputmode="spec.radix <= 10 ? 'numeric' : 'text'"
            :aria-invalid="failure?.id === spec.id"
            :aria-describedby="failure?.id === spec.id ? `bc-${spec.id}-error` : undefined"
            :placeholder="spec.id === 'dec' ? 'Type a number in any row' : ''"
            class="min-w-0 font-mono tabular-nums"
            :class="failure?.id === spec.id ? 'border-destructive' : ''"
            @focus="onFocus(spec)"
            @blur="onBlur(spec)"
            @input="onInput(spec, $event)"
          />
          <CopyButton
            :text="display(spec)"
            :disabled="value === null"
            :aria-label="`Copy ${spec.label}`"
          />
        </div>
        <p
          v-if="spec.id === 'custom' && radixNote"
          role="status"
          class="text-xs text-muted-foreground sm:pl-[9.5rem]"
          data-testid="radix-note"
        >
          {{ radixNote }}
        </p>
        <p
          v-if="failure?.id === spec.id"
          :id="`bc-${spec.id}-error`"
          role="alert"
          class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:pl-[9.5rem]"
        >
          <span class="font-medium text-destructive">{{ failure.message }}</span>
          <span class="text-muted-foreground">{{ failure.fix }}</span>
          <Button
            v-if="failure.suggest"
            variant="outline"
            size="sm"
            class="h-6 px-2 text-xs"
            @mousedown.prevent
            @click="readAs(failure.suggest)"
          >
            Read as {{ failure.suggest.label.toLowerCase() }}
          </Button>
        </p>
      </div>
    </div>

    <p v-if="overflowed" role="status" class="rounded-[10px] bg-amber-500/10 px-3 py-2 text-sm">
      This value needs {{ neededBits }} bits{{
        value !== null && value < 0n ? " as a signed number" : ""
      }}, so the {{ bits }} bit rows show only its low {{ bits }} bits and the bit grid is locked.
      Pick a wider size to see all of it.
    </p>

    <!-- bit grid -->
    <section
      class="flex flex-col gap-3 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]"
      aria-labelledby="bc-bits"
    >
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h3
          id="bc-bits"
          class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
        >
          Bits
        </h3>
        <span v-if="gridWidth" class="text-xs text-muted-foreground"
          >{{ gridWidth }} bits, most significant first. Click a bit to flip it, or move with the
          arrow keys.</span
        >
      </div>

      <div
        v-if="gridWidth"
        ref="gridEl"
        role="group"
        aria-labelledby="bc-bits"
        class="grid w-fit max-w-full grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2"
        data-testid="bit-grid"
        @keydown="onGridKey"
      >
        <div v-for="byte in gridBytes" :key="byte.index" class="flex flex-col items-center gap-1">
          <div class="flex gap-0.5">
            <button
              v-for="bit in byte.bits"
              :key="bit"
              type="button"
              :data-bit="bit"
              :tabindex="bit === focusBit ? 0 : -1"
              :disabled="overflowed"
              :aria-pressed="bitOn(bit)"
              :aria-label="`Bit ${bit}`"
              :title="`Bit ${bit}`"
              class="grid size-7 place-items-center rounded-[6px] font-mono text-sm tabular-nums transition-colors duration-[120ms] outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none sm:size-8"
              :class="
                bitOn(bit)
                  ? 'bg-[image:var(--grad-brand)] font-semibold text-primary-foreground'
                  : 'bg-card text-muted-foreground hover:text-foreground'
              "
              @click="flip(bit)"
            >
              {{ bitOn(bit) ? 1 : 0 }}
            </button>
          </div>
          <span class="text-[11px] text-muted-foreground tabular-nums"
            >{{ byte.index * 8 + 7 }} to {{ byte.index * 8 }}</span
          >
        </div>
      </div>
      <p v-else class="text-sm text-muted-foreground">
        {{
          value !== null && value < 0n
            ? "Pick a bit width above to see a negative number as two's complement."
            : "This value is wider than 64 bits, so there is no grid for it. Every row above still converts exactly."
        }}
      </p>

      <dl v-if="facts" class="grid gap-x-4 gap-y-2 border-t pt-3 sm:grid-cols-2 lg:grid-cols-3">
        <div v-for="fact in facts" :key="fact.label" class="flex min-w-0 flex-col">
          <dt class="text-xs text-muted-foreground">{{ fact.label }}</dt>
          <dd class="font-mono text-sm break-all tabular-nums">{{ fact.value }}</dd>
        </div>
      </dl>
    </section>
  </div>
</template>

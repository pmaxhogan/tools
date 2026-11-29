<script lang="ts">
/**
 * Set once the visitor clears the worked example. Module scope on purpose: the
 * island remounts on every view transition, and refilling a box someone just
 * emptied is the most annoying thing an example could do. Nothing is stored.
 */
let exampleDismissed = false;
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Pause, Play, Sparkles, X } from "@lucide/vue";
import { ToolError, type SelectOptionSpec, type ToolMeta } from "@/tools/types";
import {
  UNIT_LABELS,
  adjustInstant,
  batchToCsv,
  buildZoneGroups,
  extractTimestamps,
  formatInstant,
  fromPickerValues,
  isValidZone,
  isoInZone,
  modernZoneName,
  parseInstant,
  relativeTime,
  toPickerValues,
  type Adjustment,
  type EpochUnit,
  type ParsedInstant,
} from "@/tools/epoch-converter/convert";
import { readFragment, writeFragment } from "@/lib/fragment";
import { copyText } from "@/lib/clipboard";
import { downloadText } from "@/lib/download";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Segmented } from "@/components/ui/segmented";
import { SearchableSelect } from "@/components/ui/searchable-select";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";
import KeyValueGrid from "../KeyValueGrid.vue";

/**
 * Bespoke panel for the epoch converter. All parsing, formatting and batch
 * extraction is the pure code in src/tools/epoch-converter/convert.ts; this
 * file owns the clock, the controls, and the URL fragment.
 *
 * Every browser read happens in onMounted or a handler, so the server
 * rendered shell never touches window, Intl zone lists, or the clock.
 */
defineProps<{ meta: ToolMeta }>();

const EXAMPLE = "1754521200";
/** Batch text longer than this stays out of the shared link. */
const MAX_BATCH_FRAGMENT = 2000;
/** Rows drawn in the batch table; copy and download always carry every row. */
const BATCH_RENDER_LIMIT = 300;

type Mode = "single" | "batch";
type UnitChoice = EpochUnit | "auto";

const mode = ref<Mode>("single");
const text = ref("");
const batchText = ref("");
const unit = ref<UnitChoice>("auto");
const tz = ref("UTC");
const exampleActive = ref(false);

/** The clock. Zero until mounted so the server render carries no time. */
const nowMs = ref(0);
const paused = ref(false);
const mounted = ref(false);
const localZone = ref("");
const zoneNames = ref<string[]>([]);
let timer: ReturnType<typeof setInterval> | undefined;
let debounce: ReturnType<typeof setTimeout> | undefined;

const MODE_OPTIONS = [
  { value: "single", label: "One timestamp" },
  { value: "batch", label: "Batch or log text" },
];
const UNIT_OPTIONS = [
  { value: "auto", label: "Auto" },
  { value: "s", label: "s" },
  { value: "ms", label: "ms" },
  { value: "us", label: "us" },
  { value: "ns", label: "ns" },
];
const ADJUSTMENTS: { id: Adjustment; label: string; aria: string }[] = [
  { id: "minus-day", label: "-1 d", aria: "Back one day" },
  { id: "minus-hour", label: "-1 h", aria: "Back one hour" },
  { id: "minus-minute", label: "-1 min", aria: "Back one minute" },
  { id: "plus-minute", label: "+1 min", aria: "Forward one minute" },
  { id: "plus-hour", label: "+1 h", aria: "Forward one hour" },
  { id: "plus-day", label: "+1 d", aria: "Forward one day" },
  { id: "start-of-day", label: "Start of day", aria: "Jump to the start of the day" },
  { id: "end-of-day", label: "End of day", aria: "Jump to the end of the day" },
];

/* ---------------------------------------------------------------- */
/* zones                                                             */
/* ---------------------------------------------------------------- */

const zoneSpec = computed<SelectOptionSpec>(() => ({
  kind: "select",
  id: "epoch-zone",
  label: "Time zone",
  default: "UTC",
  groups: buildZoneGroups(zoneNames.value, localZone.value),
}));

/** The real IANA name behind the selection; "local" resolves to the device zone. */
const resolvedZone = computed(() => {
  if (tz.value === "local") return localZone.value || "UTC";
  return isValidZone(tz.value) ? tz.value : "UTC";
});
const zoneLabel = computed(() =>
  tz.value === "local" ? "Local time" : modernZoneName(resolvedZone.value),
);

/* ---------------------------------------------------------------- */
/* single conversion                                                 */
/* ---------------------------------------------------------------- */

interface Outcome {
  parsed: ParsedInstant | null;
  /** The instant shown: the parsed one, or the live clock for an empty box. */
  ms: number | null;
  error: { message: string; fix?: string } | null;
}

const outcome = computed<Outcome>(() => {
  if (!mounted.value) return { parsed: null, ms: null, error: null };
  if (!text.value.trim()) return { parsed: null, ms: nowMs.value, error: null };
  try {
    const parsed = parseInstant(text.value, {
      unit: unit.value,
      now: nowMs.value,
      tz: resolvedZone.value,
    });
    return { parsed, ms: parsed.ms, error: null };
  } catch (e) {
    return {
      parsed: null,
      ms: null,
      error:
        e instanceof ToolError
          ? { message: e.message, fix: e.fix }
          : { message: e instanceof Error ? e.message : String(e) },
    };
  }
});

const showingNow = computed(() => mounted.value && !text.value.trim());

const resultRows = computed(() => {
  const ms = outcome.value.ms;
  if (ms === null) return [];
  return formatInstant(ms, {
    tz: resolvedZone.value,
    zoneLabel: zoneLabel.value,
    now: nowMs.value,
  }).map((row) => ({ key: row.label, value: row.value }));
});

/** What the input was read as, in a short line under the box. */
const readAs = computed(() => {
  const parsed = outcome.value.parsed;
  if (!parsed) return "";
  if (parsed.kind === "unix" && parsed.unit) {
    return `Read as Unix ${UNIT_LABELS[parsed.unit]}${parsed.unitDetected ? " (detected from the length)" : ""}`;
  }
  if (parsed.kind === "relative") return "Read as a time relative to now";
  const what =
    parsed.kind === "iso"
      ? "an ISO 8601 date"
      : parsed.kind === "rfc2822"
        ? "an RFC 2822 date"
        : "a date";
  // No offset in the text means the selected zone decided the instant: say so.
  return parsed.zoneAssumed
    ? `Read as ${what} in ${zoneLabel.value === "Local time" ? "local time" : zoneLabel.value}, because it names no offset`
    : `Read as ${what}`;
});

/** Bumped to remount the native pickers when they drift from the box. */
const pickerKey = ref(0);

const numericInput = computed(() => /^\s*[-+]?[\d_,]+(\.\d+)?\s*$/.test(text.value));

const picker = computed(() => {
  const ms = outcome.value.ms;
  if (ms === null) return { date: "", time: "" };
  return toPickerValues(ms, resolvedZone.value);
});

/** Write an instant back into the box, keeping the style the visitor was using. */
function setInstant(ms: number) {
  const parsed = outcome.value.parsed;
  if (parsed?.kind === "unix" && parsed.unit) {
    const whole = BigInt(Math.trunc(ms));
    const scale: Record<EpochUnit, string> = {
      s: String(Math.floor(ms / 1000)),
      ms: String(whole),
      us: String(whole * 1000n),
      ns: String(whole * 1000000n),
    };
    text.value = scale[parsed.unit];
  } else {
    text.value = isoInZone(ms, resolvedZone.value);
  }
}

function onPickerChange(field: "date" | "time", value: string) {
  const date = field === "date" ? value : picker.value.date;
  const time = field === "time" ? value : picker.value.time;
  const ms = fromPickerValues(date, time, resolvedZone.value);
  // A cleared or half typed picker is not an instant. Redraw both pickers
  // from the box so they never sit blank beside a value that is still there.
  if (ms === null || Number.isNaN(ms)) {
    pickerKey.value += 1;
    return;
  }
  setInstant(ms);
}

function adjust(how: Adjustment) {
  const ms = outcome.value.ms;
  if (ms === null) return;
  setInstant(adjustInstant(ms, how, resolvedZone.value));
}

function useNow() {
  text.value = String(Math.floor(nowMs.value / 1000));
  unit.value = "auto";
}

function clearInput() {
  if (exampleActive.value) exampleDismissed = true;
  text.value = "";
}

/* ---------------------------------------------------------------- */
/* batch                                                             */
/* ---------------------------------------------------------------- */

/**
 * The batch is parsed against the time the text last changed, not the ticking
 * clock: re-scanning thousands of lines every second would be wasted work, and
 * only the relative column depends on now.
 */
const batchNow = ref(0);
const batch = computed(() => {
  if (!mounted.value || !batchText.value.trim()) return { rows: [], truncated: false };
  return extractTimestamps(batchText.value, {
    unit: unit.value,
    now: batchNow.value,
    tz: resolvedZone.value,
  });
});
const batchShown = computed(() =>
  batch.value.rows.slice(0, BATCH_RENDER_LIMIT).map((row) => ({
    ...row,
    seconds: String(Math.floor(row.ms / 1000)),
    iso: isoInZone(row.ms, resolvedZone.value),
    relative: relativeTime(row.ms, nowMs.value),
  })),
);
const batchCsv = () => batchToCsv(batch.value.rows, resolvedZone.value, zoneLabel.value);

function downloadCsv() {
  downloadText(batchCsv(), "timestamps.csv", "text/csv");
}

const BATCH_EXAMPLE = [
  "[1754521200] worker started pid=4821",
  'level=info ts=2025-08-06T23:00:05Z msg="listening" port=8080',
  '{"time":1754521212345,"status":200,"path":"/health"}',
  "1754521260",
].join("\n");

/* ---------------------------------------------------------------- */
/* clock, fragment, lifecycle                                        */
/* ---------------------------------------------------------------- */

function tick() {
  if (!paused.value) nowMs.value = Date.now();
}

function syncFragment() {
  if (!mounted.value) return;
  // Defaults stay out of the link, so a page nobody has touched keeps a clean
  // address and a copied link reopens exactly like a fresh visit.
  const opts: Record<string, string> = {};
  if (tz.value !== "UTC") opts.tz = tz.value;
  if (unit.value !== "auto") opts.u = unit.value;
  if (mode.value === "batch") {
    opts.m = "batch";
    if (batchText.value && batchText.value.length <= MAX_BATCH_FRAGMENT) opts.b = batchText.value;
  }
  writeFragment({
    // An untouched example is a suggestion, not the visitor's state.
    input: exampleActive.value ? undefined : text.value || undefined,
    opts,
  });
}

function scheduleSync() {
  clearTimeout(debounce);
  debounce = setTimeout(syncFragment, 150);
}

watch(text, (value) => {
  if (exampleActive.value && value !== EXAMPLE) exampleActive.value = false;
  scheduleSync();
});
watch(batchText, () => {
  batchNow.value = Date.now();
  scheduleSync();
});
watch([unit, tz, mode], scheduleSync);

onMounted(() => {
  nowMs.value = Date.now();
  batchNow.value = nowMs.value;
  try {
    localZone.value = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
    const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
    zoneNames.value = supported ? supported.call(Intl, "timeZone") : [];
  } catch {
    zoneNames.value = [];
  }

  const frag = readFragment();
  const fragTz = frag.opts.tz;
  if (fragTz && (fragTz === "local" || isValidZone(fragTz))) tz.value = fragTz;
  const fragUnit = frag.opts.u;
  if (fragUnit === "s" || fragUnit === "ms" || fragUnit === "us" || fragUnit === "ns")
    unit.value = fragUnit;
  if (frag.opts.m === "batch") mode.value = "batch";
  if (frag.opts.b) batchText.value = frag.opts.b;
  const shared = frag.input !== undefined && frag.input !== "";
  if (shared) text.value = frag.input ?? "";
  // A zone the device does not list (an old link, a newer tz database) still
  // has to appear in the picker, or the trigger would render blank.
  if (tz.value !== "UTC" && tz.value !== "local" && !zoneNames.value.includes(tz.value))
    zoneNames.value = [...zoneNames.value, tz.value];

  const plainVisit = !shared && Object.keys(frag.opts).length === 0;
  if (plainVisit && !exampleDismissed) {
    exampleActive.value = true;
    text.value = EXAMPLE;
  }

  mounted.value = true;
  timer = setInterval(tick, 1000);
});

onBeforeUnmount(() => {
  clearInterval(timer);
  clearTimeout(debounce);
});

const nowSeconds = computed(() => (nowMs.value ? String(Math.floor(nowMs.value / 1000)) : ""));
const nowMillis = computed(() => (nowMs.value ? String(nowMs.value) : ""));
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <!-- The live clock. Each number is a button so one click copies it. -->
    <div
      class="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-secondary px-4 py-3 shadow-[var(--sh-inset)]"
    >
      <div class="flex min-w-0 flex-col gap-1">
        <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
          Current Unix time{{ paused ? " (paused)" : "" }}
        </span>
        <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <button
            type="button"
            class="rounded-[8px] font-mono text-2xl font-semibold tabular-nums outline-none hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 sm:text-3xl"
            :aria-label="`Copy the current time in seconds, ${nowSeconds}`"
            :disabled="!nowSeconds"
            @click="copyText(nowSeconds, 'Seconds copied')"
          >
            {{ nowSeconds || "..." }}
          </button>
          <button
            type="button"
            class="rounded-[8px] font-mono text-sm text-muted-foreground tabular-nums outline-none hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50"
            :aria-label="`Copy the current time in milliseconds, ${nowMillis}`"
            :disabled="!nowMillis"
            @click="copyText(nowMillis, 'Milliseconds copied')"
          >
            {{ nowMillis ? `${nowMillis} ms` : "" }}
          </button>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <Button variant="outline" size="sm" :aria-pressed="paused" @click="paused = !paused">
          <component :is="paused ? Play : Pause" class="size-4" />
          {{ paused ? "Resume" : "Pause" }}
        </Button>
        <Button variant="outline" size="sm" @click="useNow">Convert this</Button>
      </div>
    </div>

    <Segmented
      :model-value="mode"
      :options="MODE_OPTIONS"
      label="Conversion mode"
      class="self-start"
      @update:model-value="(v: string) => (mode = v as Mode)"
    />

    <!-- ------------------------------------------------------------ -->
    <!-- one timestamp                                                 -->
    <!-- ------------------------------------------------------------ -->
    <template v-if="mode === 'single'">
      <div class="flex flex-col gap-2">
        <!-- Fixed height, no wrap: the chip arrives after hydration and must not move the page. -->
        <div class="flex min-h-8 items-center justify-between gap-2">
          <label
            for="epoch-input"
            class="min-w-0 truncate text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >
            Timestamp or date
          </label>
          <span
            v-if="exampleActive"
            class="inline-flex shrink-0 items-center gap-1.5 rounded-[8px] border bg-card py-1 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
          >
            <Sparkles class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="font-medium">Example input</span>
            <button
              type="button"
              aria-label="Clear example"
              class="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              @click="clearInput"
            >
              <X class="size-3.5" aria-hidden="true" />
            </button>
          </span>
        </div>
        <div class="flex gap-2">
          <Input
            id="epoch-input"
            :model-value="text"
            type="text"
            autocomplete="off"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            placeholder="1754521200, 2026-08-06T21:00:00Z, in 3 hours, or leave empty for now"
            aria-describedby="epoch-read-as"
            class="h-auto min-w-0 flex-1 rounded-[10px] border-0 bg-secondary px-4 py-3 font-mono text-base shadow-[var(--sh-inset)] md:text-lg"
            @update:model-value="(v) => (text = String(v))"
          />
          <Button
            v-if="text"
            variant="ghost"
            size="icon"
            class="self-center"
            aria-label="Clear the input"
            @click="clearInput"
          >
            <X class="size-4" aria-hidden="true" />
          </Button>
        </div>
        <p id="epoch-read-as" class="min-h-5 text-xs text-muted-foreground" aria-live="polite">
          <template v-if="showingNow">Showing the current time. Type or paste to convert.</template>
          <template v-else>{{ readAs }}</template>
        </p>
      </div>

      <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-[auto_auto_minmax(0,1fr)_auto]">
        <div class="flex flex-col gap-1.5">
          <label for="epoch-date" class="text-xs font-medium text-muted-foreground">Date</label>
          <Input
            id="epoch-date"
            :key="`date-${pickerKey}`"
            type="date"
            class="font-mono"
            :model-value="picker.date"
            @change="(e: Event) => onPickerChange('date', (e.target as HTMLInputElement).value)"
          />
        </div>
        <div class="flex flex-col gap-1.5">
          <label for="epoch-time" class="text-xs font-medium text-muted-foreground">Time</label>
          <Input
            id="epoch-time"
            :key="`time-${pickerKey}`"
            type="time"
            step="1"
            class="font-mono"
            :model-value="picker.time"
            @change="(e: Event) => onPickerChange('time', (e.target as HTMLInputElement).value)"
          />
        </div>
        <div class="flex min-w-0 flex-col gap-1.5">
          <span id="epoch-zone-label" class="text-xs font-medium text-muted-foreground">
            Time zone
          </span>
          <SearchableSelect v-model="tz" :spec="zoneSpec" aria-labelledby="epoch-zone-label" />
        </div>
        <div class="flex flex-col gap-1.5">
          <span id="epoch-unit-label" class="text-xs font-medium text-muted-foreground">
            Number unit
          </span>
          <Segmented
            :model-value="unit"
            :options="UNIT_OPTIONS"
            aria-labelledby="epoch-unit-label"
            :class="numericInput || !text ? '' : 'opacity-60'"
            @update:model-value="(v: string) => (unit = v as UnitChoice)"
          />
        </div>
      </div>

      <div class="flex flex-wrap gap-2" role="group" aria-label="Adjust the time">
        <Button
          v-for="step in ADJUSTMENTS"
          :key="step.id"
          variant="outline"
          size="sm"
          class="font-mono"
          :aria-label="step.aria"
          :disabled="outcome.ms === null"
          @click="adjust(step.id)"
        >
          {{ step.label }}
        </Button>
      </div>

      <ErrorBanner
        v-if="outcome.error"
        :message="outcome.error.message"
        :hint="outcome.error.fix"
      />

      <div
        v-else-if="resultRows.length"
        class="rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
      >
        <div class="flex items-center justify-between px-3 pt-2">
          <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
            {{ showingNow ? "Right now" : "Converted" }}
          </span>
          <CopyButton
            :get-text="() => resultRows.map((row) => `${row.key}: ${row.value}`).join('\n')"
            label="Copy all"
          />
        </div>
        <KeyValueGrid :rows="resultRows" :columns="2" :rich="false" />
      </div>
    </template>

    <!-- ------------------------------------------------------------ -->
    <!-- batch                                                         -->
    <!-- ------------------------------------------------------------ -->
    <template v-else>
      <div class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <label
            for="epoch-batch"
            class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >
            Timestamps, one per line, or log text
          </label>
          <div class="flex items-center gap-1">
            <Button variant="ghost" size="sm" @click="batchText = BATCH_EXAMPLE">
              <Sparkles class="size-4" aria-hidden="true" />
              Load example
            </Button>
            <Button v-if="batchText" variant="ghost" size="sm" @click="batchText = ''">
              Clear
            </Button>
          </div>
        </div>
        <Textarea
          id="epoch-batch"
          v-model="batchText"
          spellcheck="false"
          placeholder="Paste a column of timestamps, or log lines that contain them"
          class="max-h-72 min-h-32 overflow-y-auto rounded-[10px] border-0 bg-secondary font-mono text-sm shadow-[var(--sh-inset)]"
        />
      </div>

      <div class="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div class="flex min-w-0 flex-col gap-1.5">
          <span id="epoch-batch-zone-label" class="text-xs font-medium text-muted-foreground">
            Time zone
          </span>
          <SearchableSelect
            v-model="tz"
            :spec="zoneSpec"
            aria-labelledby="epoch-batch-zone-label"
          />
        </div>
        <div class="flex flex-col gap-1.5">
          <span id="epoch-batch-unit-label" class="text-xs font-medium text-muted-foreground">
            Number unit
          </span>
          <Segmented
            :model-value="unit"
            :options="UNIT_OPTIONS"
            aria-labelledby="epoch-batch-unit-label"
            @update:model-value="(v: string) => (unit = v as UnitChoice)"
          />
        </div>
      </div>

      <p
        v-if="batchText.trim() && batch.rows.length === 0"
        class="rounded-[10px] bg-secondary px-3 py-2 text-sm text-muted-foreground"
        role="status"
      >
        No timestamps found. The scan looks for 10, 13, 16 and 19 digit Unix values and ISO 8601
        dates.
      </p>

      <div
        v-if="batch.rows.length"
        class="flex flex-col rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
          <span
            class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
            aria-live="polite"
          >
            {{ batch.rows.length.toLocaleString("en-US") }}
            {{ batch.rows.length === 1 ? "timestamp" : "timestamps" }}
          </span>
          <div class="flex items-center gap-1">
            <CopyButton :get-text="batchCsv" label="Copy CSV" toast-title="CSV copied" />
            <Button variant="ghost" size="sm" @click="downloadCsv">Download CSV</Button>
          </div>
        </div>
        <!-- tabindex makes the scroll area reachable and scrollable by keyboard. -->
        <div
          class="max-h-[28rem] overflow-auto px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          tabindex="0"
          role="region"
          aria-label="Converted timestamps"
        >
          <table class="w-full border-separate border-spacing-0 text-left text-sm">
            <thead>
              <tr class="text-xs text-muted-foreground">
                <th scope="col" class="sticky top-0 bg-secondary py-1.5 pr-3 font-medium">Line</th>
                <th scope="col" class="sticky top-0 bg-secondary py-1.5 pr-3 font-medium">Found</th>
                <th scope="col" class="sticky top-0 bg-secondary py-1.5 pr-3 font-medium">
                  Unix seconds
                </th>
                <th scope="col" class="sticky top-0 bg-secondary py-1.5 pr-3 font-medium">
                  ISO 8601 ({{ zoneLabel }})
                </th>
                <th scope="col" class="sticky top-0 bg-secondary py-1.5 font-medium">Relative</th>
              </tr>
            </thead>
            <tbody class="font-mono tabular-nums">
              <tr v-for="(row, index) in batchShown" :key="index">
                <td class="border-t py-1.5 pr-3 text-muted-foreground">{{ row.line }}</td>
                <td class="max-w-56 truncate border-t py-1.5 pr-3" :title="row.source">
                  {{ row.source }}
                </td>
                <td class="border-t py-1.5 pr-3 whitespace-nowrap">{{ row.seconds }}</td>
                <td class="border-t py-1.5 pr-3 whitespace-nowrap">{{ row.iso }}</td>
                <td class="border-t py-1.5 font-sans whitespace-nowrap text-muted-foreground">
                  {{ row.relative }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p
          v-if="batch.rows.length > BATCH_RENDER_LIMIT || batch.truncated"
          class="px-3 pb-2 text-xs text-muted-foreground"
        >
          <template v-if="batch.truncated">
            Stopped at {{ batch.rows.length.toLocaleString("en-US") }} timestamps.
          </template>
          Showing the first {{ Math.min(batch.rows.length, BATCH_RENDER_LIMIT) }} rows. Copy and
          download include all {{ batch.rows.length.toLocaleString("en-US") }}.
        </p>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { ToolError, type ToolMeta } from "@/tools/types";
import { run } from "@/tools/duration-calculator/index";
import {
  ZERO_PARTS,
  between,
  buildZoneSpec,
  describeIn,
  describeParts,
  formatNumber,
  formatWall,
  instantOf,
  isZeroParts,
  isZone,
  isoDuration,
  isoIn,
  parseHolidays,
  parseParts,
  parseWall,
  shift,
  wholeCalendarParts,
  wallIn,
  type Parts,
} from "@/tools/duration-calculator/dates";
import { readFragment, writeFragment } from "@/lib/fragment";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Segmented } from "@/components/ui/segmented";
import EmptyState from "../EmptyState.vue";
import ErrorBanner from "../ErrorBanner.vue";
import KeyValueGrid from "../KeyValueGrid.vue";

/**
 * Bespoke panel for the duration calculator. Three jobs behind one switch:
 * the span between two moments, a moment shifted by a duration, and the
 * original typed arithmetic ("1:30:00 + 45m"). The date maths is pure code in
 * src/tools/duration-calculator/dates.ts and the arithmetic is the tool's own
 * `run()`; this file holds the form state and lays the answers out.
 */
defineProps<{ meta: ToolMeta }>();

type Mode = "between" | "shift" | "sum";

const MODES = [
  { value: "between", label: "Between two dates" },
  { value: "shift", label: "Add or subtract" },
  { value: "sum", label: "Sum durations" },
];

const DIRECTIONS = [
  { value: "add", label: "Add" },
  { value: "sub", label: "Subtract" },
];

const mode = ref<Mode>("between");
const ready = ref(false);
/** Whether the visitor's locale writes times as 9:00 PM, like the pickers do. */
const hour12 = ref(false);
const localZone = ref("UTC");
const supported = ref<string[]>([]);

/* between */
const startText = ref("");
const endText = ref("");
const startZone = ref("UTC");
const endZone = ref("UTC");
const holidayText = ref("");

/* shift */
const baseText = ref("");
const baseZone = ref("UTC");
const direction = ref<"add" | "sub">("add");
const parts = ref<Parts>({ ...ZERO_PARTS });
const typed = ref("");

/* sum */
const expression = ref("");

const startSpec = computed(() =>
  buildZoneSpec(supported.value, localZone.value, "start-zone", "Start time zone"),
);
const endSpec = computed(() =>
  buildZoneSpec(supported.value, localZone.value, "end-zone", "End time zone"),
);
const baseSpec = computed(() =>
  buildZoneSpec(supported.value, localZone.value, "base-zone", "Time zone"),
);

/* ------------------------------------------------------------------ */
/* between two dates                                                    */
/* ------------------------------------------------------------------ */

const holidays = computed(() => parseHolidays(holidayText.value));

const span = computed(() => {
  const a = parseWall(startText.value);
  const b = parseWall(endText.value);
  if (!a || !b) return null;
  try {
    const aMs = instantOf(startZone.value, a);
    const bMs = instantOf(endZone.value, b);
    if (!Number.isFinite(aMs) || !Number.isFinite(bMs)) return null;
    return { aMs, bMs, result: between(aMs, bMs, startZone.value, holidays.value) };
  } catch {
    return null;
  }
});

const spanHeadline = computed(() => {
  const s = span.value;
  if (!s) return "";
  const text = describeParts(s.result.parts);
  return s.result.negative ? `${text} earlier` : text;
});

const spanRows = computed<Record<string, string>>(() => {
  const s = span.value;
  if (!s) return {};
  const r = s.result;
  const sign = r.negative ? "-" : "";
  const out: Record<string, string> = {
    "Total days": `${sign}${formatNumber(r.totalMs / 86_400_000, 3)}`,
    "Total hours": `${sign}${formatNumber(r.totalMs / 3_600_000, 2)}`,
    "Total minutes": `${sign}${formatNumber(r.totalMs / 60_000, 1)}`,
    "Total seconds": `${sign}${formatNumber(r.totalMs / 1000, 0)}`,
    "Total weeks": `${sign}${formatNumber(r.totalMs / 604_800_000, 2)}`,
    "Business days":
      r.holidaysSkipped > 0
        ? `${formatNumber(r.businessDays, 0)} (${r.holidaysSkipped} holiday${r.holidaysSkipped === 1 ? "" : "s"} excluded)`
        : formatNumber(r.businessDays, 0),
    "Calendar days": formatNumber(r.calendarDays, 0),
    "ISO 8601 duration": `${sign}${r.iso}`,
  };
  return out;
});

function swapDates(): void {
  [startText.value, endText.value] = [endText.value, startText.value];
  [startZone.value, endZone.value] = [endZone.value, startZone.value];
}

function nowIn(zone: string): string {
  return formatWall(wallIn(zone, Date.now()));
}

/* ------------------------------------------------------------------ */
/* add or subtract                                                      */
/* ------------------------------------------------------------------ */

const PART_FIELDS: { key: keyof Parts; label: string }[] = [
  { key: "years", label: "Years" },
  { key: "months", label: "Months" },
  { key: "weeks", label: "Weeks" },
  { key: "days", label: "Days" },
  { key: "hours", label: "Hours" },
  { key: "minutes", label: "Minutes" },
  { key: "seconds", label: "Seconds" },
];

/** Bumped to redraw the part fields when a typed value is refused. */
const partsKey = ref(0);
/** A one line explanation of the last refused or adjusted entry. */
const partNote = ref("");

const WHOLE_ONLY: ReadonlySet<keyof Parts> = new Set(["years", "months"]);

function onPart(key: keyof Parts, raw: string | number): void {
  const n = raw === "" ? 0 : Number(raw);
  if (!Number.isFinite(n)) return;
  if (n < 0) {
    // The field keeps showing what was typed unless it is redrawn.
    partNote.value = "Durations are positive here. Switch to Subtract to go back in time.";
    partsKey.value++;
    return;
  }
  if (WHOLE_ONLY.has(key) && !Number.isInteger(n)) {
    partNote.value =
      "Years and months move the calendar in whole steps, so the fraction was dropped. Use days for part of a month.";
    parts.value = { ...parts.value, [key]: Math.trunc(n) };
    partsKey.value++;
  } else {
    partNote.value = "";
    parts.value = { ...parts.value, [key]: n };
  }
  typed.value = "";
}

const typedInvalid = computed(() => typed.value.trim() !== "" && parseParts(typed.value) === null);
const typedNegative = computed(() => typedInvalid.value && /^\s*-/.test(typed.value));

function applyParts(next: Parts): void {
  const whole = wholeCalendarParts(next);
  partNote.value =
    whole.years !== next.years || whole.months !== next.months
      ? "Years and months move the calendar in whole steps, so the fraction was dropped. Use days for part of a month."
      : "";
  parts.value = whole;
}

watch(typed, (value) => {
  const parsed = parseParts(value);
  if (parsed) applyParts(parsed);
});

function clearParts(): void {
  parts.value = { ...ZERO_PARTS };
  typed.value = "";
  partNote.value = "";
}

const baseValid = computed(() => parseWall(baseText.value) !== null);

const shifted = computed(() => {
  const base = parseWall(baseText.value);
  if (!base) return null;
  // Never let a bad value throw out of a computed: that unmounts the panel.
  try {
    const startMs = instantOf(baseZone.value, base);
    const ms = shift(startMs, baseZone.value, parts.value, direction.value === "add" ? 1 : -1);
    if (!Number.isFinite(startMs) || !Number.isFinite(ms)) return null;
    return { startMs, ms };
  } catch {
    return null;
  }
});

const shiftRows = computed<Record<string, string>>(() => {
  const s = shifted.value;
  if (!s) return {};
  const zone = baseZone.value;
  const out: Record<string, string> = {
    [`ISO 8601 (${zone})`]: isoIn(zone, s.ms),
    "ISO 8601 (UTC)": new Date(s.ms).toISOString(),
    "Unix seconds": String(Math.floor(s.ms / 1000)),
    Duration: `${describeParts(parts.value)} (${isoDuration(parts.value)})`,
    "Exact elapsed time": `${formatNumber(Math.abs(s.ms - s.startMs) / 3_600_000, 2)} hours`,
  };
  return out;
});

/* ------------------------------------------------------------------ */
/* sum durations (the tool's original run)                              */
/* ------------------------------------------------------------------ */

const sum = computed<{
  rows: Record<string, string> | null;
  error: { message: string; fix?: string } | null;
}>(() => {
  if (!expression.value.trim()) return { rows: null, error: null };
  try {
    return { rows: run(expression.value, {}), error: null };
  } catch (e) {
    return {
      rows: null,
      error:
        e instanceof ToolError
          ? { message: e.message, fix: e.fix }
          : { message: e instanceof Error ? e.message : "Could not read that duration." },
    };
  }
});

const SUM_EXAMPLES = ["1:30:00 + 45min - 20s", "2h 30m + 90m", "8h - 45m - 15m"];

/* ------------------------------------------------------------------ */
/* fragment                                                             */
/* ------------------------------------------------------------------ */

function syncFragment(): void {
  if (!ready.value) return;
  const opts: Record<string, string> = { mode: mode.value };
  if (mode.value === "between") {
    opts.a = startText.value;
    opts.b = endText.value;
    opts.za = startZone.value;
    opts.zb = endZone.value;
    if (holidays.value.length) opts.hol = holidays.value.join(",");
  } else if (mode.value === "shift") {
    opts.s = baseText.value;
    opts.zs = baseZone.value;
    opts.dir = direction.value;
    opts.dur = isoDuration(parts.value);
  }
  writeFragment({
    // The expression keeps the key the older single box used, so links made
    // before this panel existed and links made now are the same shape.
    input: mode.value === "sum" ? expression.value : undefined,
    opts,
  });
}

watch(
  [
    mode,
    startText,
    endText,
    startZone,
    endZone,
    holidayText,
    baseText,
    baseZone,
    direction,
    parts,
    expression,
  ],
  syncFragment,
  { deep: true },
);

function zoneOr(raw: string | undefined, fallback: string): string {
  return raw && isZone(raw) ? raw : fallback;
}

onMounted(() => {
  try {
    localZone.value = new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    localZone.value = "UTC";
  }
  try {
    supported.value = Intl.supportedValuesOf("timeZone");
  } catch {
    supported.value = [];
  }

  const frag = readFragment();
  const o = frag.opts;
  const local = localZone.value;

  // Sensible starting state instead of empty boxes: now, and a week from now.
  const now = Date.now();
  startZone.value = zoneOr(o.za, local);
  endZone.value = zoneOr(o.zb, local);
  baseZone.value = zoneOr(o.zs, local);
  startText.value = o.a && parseWall(o.a) ? o.a : formatWall(wallIn(startZone.value, now));
  endText.value =
    o.b && parseWall(o.b) ? o.b : formatWall(wallIn(endZone.value, now + 7 * 86_400_000));
  baseText.value = o.s && parseWall(o.s) ? o.s : formatWall(wallIn(baseZone.value, now));
  if (o.hol) holidayText.value = parseHolidays(o.hol).join("\n");
  if (o.dir === "sub") direction.value = "sub";
  parts.value = wholeCalendarParts((o.dur && parseParts(o.dur)) || { ...ZERO_PARTS, days: 30 });
  try {
    hour12.value =
      new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 === true;
  } catch {
    hour12.value = false;
  }

  if (o.mode === "between" || o.mode === "shift" || o.mode === "sum") {
    mode.value = o.mode;
  } else if (frag.input) {
    // A link from the single box days carries only an expression.
    mode.value = "sum";
  }
  if (frag.input) expression.value = frag.input;

  ready.value = true;
});
</script>

<template>
  <!-- The min height is the panel's mounted size, held from the first paint
       so the page below does not jump when the results arrive. -->
  <div
    class="flex min-h-[640px] flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:min-h-[600px] sm:p-6"
  >
    <Segmented
      :model-value="mode"
      :options="MODES"
      label="What to calculate"
      @update:model-value="mode = $event as Mode"
    />

    <!-- between two dates -->
    <template v-if="mode === 'between'">
      <div class="grid gap-4 lg:grid-cols-[1fr_auto_1fr] lg:items-end">
        <fieldset class="flex min-w-0 flex-col gap-2">
          <legend
            class="mb-1.5 text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >
            Start
          </legend>
          <div class="flex gap-2">
            <Input
              v-model="startText"
              type="datetime-local"
              aria-label="Start date and time"
              class="tabular-nums"
            />
            <Button variant="outline" @click="startText = nowIn(startZone)">Now</Button>
          </div>
          <SearchableSelect v-model="startZone" :spec="startSpec" aria-label="Start time zone" />
        </fieldset>

        <Button variant="ghost" size="sm" class="justify-self-center" @click="swapDates">
          Swap
        </Button>

        <fieldset class="flex min-w-0 flex-col gap-2">
          <legend
            class="mb-1.5 text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >
            End
          </legend>
          <div class="flex gap-2">
            <Input
              v-model="endText"
              type="datetime-local"
              aria-label="End date and time"
              class="tabular-nums"
            />
            <Button variant="outline" @click="endText = nowIn(endZone)">Now</Button>
          </div>
          <SearchableSelect v-model="endZone" :spec="endSpec" aria-label="End time zone" />
        </fieldset>
      </div>

      <div class="flex flex-col gap-1.5">
        <Label for="duration-holidays" class="text-xs text-muted-foreground"
          >Holidays to leave out of the business day count (optional, one date per line)</Label
        >
        <Textarea
          id="duration-holidays"
          v-model="holidayText"
          class="min-h-16 font-mono text-sm"
          placeholder="2026-12-25"
          spellcheck="false"
        />
      </div>

      <div
        v-if="span"
        class="flex flex-col gap-3 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]"
      >
        <p
          class="text-2xl leading-tight font-semibold tabular-nums"
          role="status"
          aria-live="polite"
        >
          {{ spanHeadline }}
        </p>
        <p v-if="span.result.negative" class="text-sm text-muted-foreground">
          The end is before the start, so the totals below are negative.
        </p>
        <p v-if="startZone !== endZone" class="text-xs text-muted-foreground">
          Years, months, days and business days are read on the {{ startZone }} clock; the totals
          are exact elapsed time.
        </p>
        <p v-if="span.result.clockShiftMinutes !== 0" class="text-xs text-muted-foreground">
          Clocks in {{ startZone }} change by {{ Math.abs(span.result.clockShiftMinutes) }} minutes
          inside this range, so the calendar breakdown above and the exact totals below differ by
          that much.
        </p>
        <KeyValueGrid :record="spanRows" surface="card" />
      </div>
      <EmptyState
        v-else-if="ready"
        title="Pick both dates"
        hint="Choose a start and an end to see the time between them."
        icon="Hourglass"
      />
    </template>

    <!-- add or subtract -->
    <template v-else-if="mode === 'shift'">
      <div class="grid gap-3 sm:grid-cols-2">
        <div class="flex min-w-0 flex-col gap-1.5">
          <Label for="duration-base" class="text-xs text-muted-foreground">Start from</Label>
          <div class="flex gap-2">
            <Input
              id="duration-base"
              v-model="baseText"
              type="datetime-local"
              class="tabular-nums"
            />
            <Button variant="outline" @click="baseText = nowIn(baseZone)">Now</Button>
          </div>
        </div>
        <div class="flex min-w-0 flex-col gap-1.5">
          <span id="duration-base-zone" class="text-xs text-muted-foreground">Time zone</span>
          <SearchableSelect
            v-model="baseZone"
            :spec="baseSpec"
            aria-labelledby="duration-base-zone"
          />
        </div>
      </div>

      <div class="flex flex-wrap items-end gap-3">
        <Segmented
          :model-value="direction"
          :options="DIRECTIONS"
          label="Add or subtract"
          @update:model-value="direction = $event as 'add' | 'sub'"
        />
        <Button variant="ghost" size="sm" :disabled="isZeroParts(parts)" @click="clearParts">
          Clear duration
        </Button>
      </div>

      <div class="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        <div
          v-for="field in PART_FIELDS"
          :key="`${field.key}-${partsKey}`"
          class="flex flex-col gap-1.5"
        >
          <Label :for="`duration-part-${field.key}`" class="text-xs text-muted-foreground">{{
            field.label
          }}</Label>
          <Input
            :id="`duration-part-${field.key}`"
            type="number"
            min="0"
            :step="WHOLE_ONLY.has(field.key) ? 1 : 'any'"
            :inputmode="WHOLE_ONLY.has(field.key) ? 'numeric' : 'decimal'"
            class="h-8 tabular-nums"
            :model-value="parts[field.key]"
            @update:model-value="onPart(field.key, $event)"
          />
        </div>
      </div>

      <p v-if="partNote" class="text-xs text-muted-foreground" role="status">{{ partNote }}</p>

      <div class="flex flex-col gap-1.5">
        <Label for="duration-typed" class="text-xs text-muted-foreground"
          >Or type it: 1h 30m, 2 weeks 3 days, 1:30, or ISO 8601 like P1DT2H</Label
        >
        <Input
          id="duration-typed"
          v-model="typed"
          type="text"
          class="font-mono"
          spellcheck="false"
          autocomplete="off"
          placeholder="1h 30m"
          :aria-invalid="typedInvalid ? 'true' : undefined"
        />
        <p v-if="typedInvalid" class="text-xs text-destructive" role="alert">
          {{
            typedNegative
              ? "Type the duration without the minus sign and switch to Subtract."
              : "That is not a duration this box can read. Try 90m, 2 weeks 3 days, or P1DT2H."
          }}
        </p>
      </div>

      <div
        v-if="shifted"
        class="flex flex-col gap-3 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]"
      >
        <p
          class="text-2xl leading-tight font-semibold tabular-nums"
          role="status"
          aria-live="polite"
        >
          {{ describeIn(baseZone, shifted.ms, hour12) }}
        </p>
        <KeyValueGrid :record="shiftRows" surface="card" />
      </div>
      <ErrorBanner
        v-else-if="ready && baseValid"
        variant="warning"
        message="That lands outside the range of dates a calendar can represent."
        hint="Use a smaller duration: anything within about 270,000 years of today works."
      />
      <EmptyState
        v-else-if="ready"
        title="Pick a start date"
        hint="Choose the date to count from, then enter a duration."
        icon="Hourglass"
      />
    </template>

    <!-- sum durations -->
    <template v-else>
      <div class="flex flex-col gap-1.5">
        <Label for="duration-expression" class="text-xs text-muted-foreground"
          >Durations joined with + and -, or one per line to add them up</Label
        >
        <Textarea
          id="duration-expression"
          v-model="expression"
          class="min-h-24 font-mono text-sm"
          placeholder="1:30:00 + 45min - 20s"
          spellcheck="false"
        />
        <div class="flex flex-wrap gap-1.5">
          <Button
            v-for="example in SUM_EXAMPLES"
            :key="example"
            variant="outline"
            size="sm"
            class="font-mono"
            @click="expression = example"
          >
            {{ example }}
          </Button>
        </div>
      </div>

      <ErrorBanner v-if="sum.error" :message="sum.error.message" :hint="sum.error.fix" />
      <div v-else-if="sum.rows" class="rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]">
        <KeyValueGrid :record="sum.rows" surface="card" />
      </div>
      <EmptyState
        v-else
        title="No durations yet"
        hint="Type clock times like 1:30:00, shorthand like 90m or 1.5h, or bare minutes."
        icon="Hourglass"
      />
    </template>
  </div>
</template>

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
import { Sparkles, X } from "@lucide/vue";
import type { SelectGroup, SelectOptionSpec, ToolMeta } from "@/tools/types";
import { isoInZone } from "@/tools/cron-parser/index";
import {
  DIALECTS,
  DIALECT_ORDER,
  PRESETS,
  convertDialect,
  dayBuckets,
  describeFields,
  detectDialect,
  explainField,
  fromStandard,
  isValidZone,
  joinFields,
  relativeFrom,
  splitExpression,
  upcomingRuns,
  validateField,
  validateFields,
  dedupeZones,
  modernZoneName,
  zoneSynonyms,
  type DayBucket,
  type Dialect,
} from "@/tools/cron-parser/fields";
import { readFragment, writeFragment } from "@/lib/fragment";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { SearchableSelect } from "@/components/ui/searchable-select";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";

/**
 * Bespoke panel for the cron parser: the expression as one line and as one
 * labeled box per field, kept in sync, with a reading of every field, the
 * whole schedule in a sentence, the next runs, and a two week strip.
 *
 * Splitting, validation, explanation and evaluation are the pure code in
 * src/tools/cron-parser/fields.ts; this file owns state, the clock, and the
 * URL fragment. Every browser read happens in onMounted or a handler.
 */
defineProps<{ meta: ToolMeta }>();

const RUN_COUNT = 10;
const STRIP_DAYS = 14;

const dialect = ref<Dialect>("standard");
const expr = ref("");
const tz = ref("UTC");
const exampleActive = ref(false);
let exampleText = "";

/** Zero until mounted, so the server render computes no schedule. */
const nowMs = ref(0);
const mounted = ref(false);
const localZone = ref("");
const zoneNames = ref<string[]>([]);
let timer: ReturnType<typeof setInterval> | undefined;
let debounce: ReturnType<typeof setTimeout> | undefined;

const DIALECT_OPTIONS = DIALECT_ORDER.map((id) => ({ value: id, label: DIALECTS[id].label }));

const info = computed(() => DIALECTS[dialect.value]);

/* ---------------------------------------------------------------- */
/* zones                                                             */
/* ---------------------------------------------------------------- */

const zoneSpec = computed<SelectOptionSpec>(() => {
  const groups: SelectGroup[] = [
    {
      label: "Universal and local",
      synonyms: ["utc", "gmt", "my time zone", "browser time zone"],
      options: [
        { value: "UTC", label: "UTC", synonyms: ["gmt", "coordinated universal time", "zulu"] },
        {
          value: "local",
          label: localZone.value ? `Local time (${modernZoneName(localZone.value)})` : "Local time",
          synonyms: ["my time zone", "browser time zone", "device time zone"],
        },
      ],
    },
  ];
  const byRegion = new Map<string, string[]>();
  for (const zone of dedupeZones(zoneNames.value)) {
    if (zone === "UTC") continue;
    const slash = zone.indexOf("/");
    const region = slash > 0 ? zone.slice(0, slash) : "Other";
    byRegion.set(region, [...(byRegion.get(region) ?? []), zone]);
  }
  for (const region of [...byRegion.keys()].sort()) {
    groups.push({
      label: region === "America" ? "Americas" : region,
      synonyms: [region.toLowerCase()],
      // Sorted by what is shown, so a relabeled zone sits where it is read.
      options: (byRegion.get(region) ?? [])
        .map((zone) => ({ value: zone, label: modernZoneName(zone), synonyms: zoneSynonyms(zone) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    });
  }
  return { kind: "select", id: "cron-zone", label: "Time zone", default: "UTC", groups };
});

const resolvedZone = computed(() => {
  if (tz.value === "local") return localZone.value || "UTC";
  return isValidZone(tz.value) ? tz.value : "UTC";
});

/* ---------------------------------------------------------------- */
/* the expression, as a line and as fields                           */
/* ---------------------------------------------------------------- */

const split = computed(() => splitExpression(expr.value, dialect.value));
const fields = computed(() => split.value.fields);
const isEmpty = computed(() => !expr.value.trim());

const check = computed(() =>
  isEmpty.value || split.value.error
    ? { fieldErrors: info.value.fields.map(() => null), error: null }
    : validateFields(fields.value, dialect.value),
);

/**
 * The box being typed in, and exactly what it holds. The line above cannot
 * carry an empty field (it would lose a column), so a blank box reads as a
 * star there; without this draft the box would refill with that star the
 * moment it was emptied, and nothing could be retyped from scratch.
 */
const draft = ref<{ index: number; text: string } | null>(null);

const fieldViews = computed(() =>
  info.value.fields.map((def, index) => {
    const editing = draft.value?.index === index ? draft.value.text : null;
    const value = editing ?? fields.value[index] ?? "";
    // A draft with a space in it never reached the line, so judge it here.
    const error =
      editing !== null && /\s/.test(editing)
        ? validateField(def, editing, dialect.value)
        : editing === ""
          ? null
          : check.value.fieldErrors[index];
    return {
      def,
      index,
      value,
      error,
      meaning:
        error || isEmpty.value
          ? ""
          : editing === ""
            ? "Empty means any, written as a star."
            : explainField(def, value),
      id: `cron-field-${def.key}`,
    };
  }),
);

const fieldsValid = computed(
  () =>
    !isEmpty.value &&
    !split.value.error &&
    !check.value.error &&
    check.value.fieldErrors.every((e) => e === null),
);

interface Evaluation {
  description: string;
  runs: Date[];
  buckets: DayBucket[];
  error: string | null;
}

const evaluation = computed<Evaluation | null>(() => {
  if (!mounted.value || !fieldsValid.value) return null;
  const from = new Date(nowMs.value);
  try {
    return {
      description: describeFields(fields.value, dialect.value),
      runs: upcomingRuns(fields.value, dialect.value, {
        tz: resolvedZone.value,
        from,
        count: RUN_COUNT,
      }),
      buckets: dayBuckets(fields.value, dialect.value, {
        tz: resolvedZone.value,
        from,
        days: STRIP_DAYS,
      }),
      error: null,
    };
  } catch (e) {
    return {
      description: "",
      runs: [],
      buckets: [],
      error: e instanceof Error ? e.message : String(e),
    };
  }
});

/** The one problem to show under the expression, most specific first. */
const problem = computed<{ message: string; hint?: string } | null>(() => {
  if (isEmpty.value) return null;
  if (split.value.error)
    return {
      message: split.value.error,
      hint: `For example: ${info.value.example}. Pick another dialect above if your scheduler uses a different shape.`,
    };
  const firstField = fieldViews.value.find((f) => f.error);
  if (firstField) return { message: `${firstField.def.label}: ${firstField.error}` };
  if (check.value.error) return { message: check.value.error };
  if (evaluation.value?.error)
    return {
      message: `This expression could not be evaluated: ${evaluation.value.error}`,
      hint: `Check each field against a working expression such as ${info.value.example}.`,
    };
  return null;
});

const runFormat = computed(
  () =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: resolvedZone.value,
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      second: dialect.value === "standard" || dialect.value === "aws" ? undefined : "2-digit",
      timeZoneName: "short",
    }),
);
const firstFormat = computed(
  () =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: resolvedZone.value,
      hour: "numeric",
      minute: "2-digit",
    }),
);

const runRows = computed(() => {
  const now = new Date(nowMs.value);
  return (evaluation.value?.runs ?? []).map((run) => ({
    iso: isoInZone(run, resolvedZone.value),
    human: runFormat.value.format(run),
    relative: relativeFrom(run, now),
  }));
});

const stripCells = computed(() =>
  (evaluation.value?.buckets ?? []).map((bucket) => {
    const count = bucket.capped ? `${bucket.count}+` : String(bucket.count);
    const first = bucket.first ? firstFormat.value.format(bucket.first) : "";
    const label =
      bucket.count === 0
        ? `${bucket.weekday} ${bucket.date}: does not run`
        : `${bucket.weekday} ${bucket.date}: runs ${count} ${bucket.count === 1 && !bucket.capped ? "time" : "times"}, first at ${first}`;
    return { ...bucket, countText: count, firstText: first, label };
  }),
);

/** What to paste into the scheduler: EventBridge wants its cron() wrapper. */
const copyValue = computed(() => {
  const joined = isEmpty.value ? "" : joinFields(fields.value);
  return dialect.value === "aws" && joined ? `cron(${joined})` : joined;
});

/* ---------------------------------------------------------------- */
/* editing                                                           */
/* ---------------------------------------------------------------- */

function onExpressionInput(value: string) {
  draft.value = null;
  expr.value = value;
  // Follow a pasted expression into the dialect its shape belongs to, rather
  // than rejecting it for having the wrong number of fields.
  if (splitExpression(value, dialect.value).error) {
    const detected = detectDialect(value);
    if (detected && detected !== dialect.value && !splitExpression(value, detected).error)
      dialect.value = detected;
  }
}

function onFieldInput(index: number, value: string) {
  draft.value = { index, text: value };
  // "2 3" is a typo, not 23: flag it on the box and leave the line alone.
  if (/\s/.test(value)) return;
  const next = info.value.fields.map((_, i) => fields.value[i] ?? "");
  next[index] = value;
  // Required fields left blank become a star so the line stays well formed.
  expr.value = joinFields(next);
}

function onFieldBlur(index: number) {
  if (draft.value?.index === index) draft.value = null;
}

function setDialect(value: string) {
  const next = value as Dialect;
  if (next === dialect.value) return;
  const previous = dialect.value;
  const wasExample = exampleActive.value;
  const converted =
    isEmpty.value || split.value.error ? null : convertDialect(fields.value, previous, next);
  dialect.value = next;
  if (converted !== null) expr.value = converted;
  else if (isEmpty.value || wasExample) expr.value = isEmpty.value ? "" : DIALECTS[next].example;
  // Otherwise the text is left as typed; the field count error explains why.
  if (wasExample && expr.value) {
    exampleText = expr.value;
    exampleActive.value = true;
  }
}

function usePreset(standard: string) {
  expr.value = fromStandard(standard, dialect.value);
}

const activePreset = computed(() => {
  if (isEmpty.value || split.value.error) return "";
  const current = joinFields(fields.value);
  return PRESETS.find((p) => fromStandard(p.expr, dialect.value) === current)?.expr ?? "";
});

function clearExpression() {
  if (exampleActive.value) exampleDismissed = true;
  expr.value = "";
}

/* ---------------------------------------------------------------- */
/* fragment and lifecycle                                            */
/* ---------------------------------------------------------------- */

function syncFragment() {
  if (!mounted.value) return;
  // Defaults stay out of the link, so a page nobody has touched keeps a clean
  // address and a copied link reopens exactly like a fresh visit.
  const opts: Record<string, string> = {};
  if (tz.value !== "UTC") opts.tz = tz.value;
  if (dialect.value !== "standard") opts.d = dialect.value;
  writeFragment({
    // An untouched example is a suggestion, not the visitor's state.
    input: exampleActive.value ? undefined : expr.value || undefined,
    opts,
  });
}

function scheduleSync() {
  clearTimeout(debounce);
  debounce = setTimeout(syncFragment, 150);
}

watch(expr, (value) => {
  if (exampleActive.value && value !== exampleText) exampleActive.value = false;
  scheduleSync();
});
watch([tz, dialect], scheduleSync);

onMounted(() => {
  nowMs.value = Date.now();
  try {
    localZone.value = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
    const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
    zoneNames.value = supported ? supported.call(Intl, "timeZone") : [];
  } catch {
    zoneNames.value = [];
  }

  const frag = readFragment();
  const fragTz = (frag.opts.tz ?? "").trim();
  if (fragTz && (fragTz === "local" || isValidZone(fragTz))) tz.value = fragTz;
  if (tz.value !== "UTC" && tz.value !== "local" && !zoneNames.value.includes(tz.value))
    zoneNames.value = [...zoneNames.value, tz.value];

  const fragDialect = frag.opts.d;
  if (fragDialect && fragDialect in DIALECTS) dialect.value = fragDialect as Dialect;
  // Links from before the dialect picker carried a seconds toggle instead.
  else if (frag.opts.seconds === "true") dialect.value = "seconds";

  const shared = frag.input !== undefined && frag.input !== "";
  if (shared) {
    expr.value = frag.input ?? "";
    // An old link has no dialect; let the expression's own shape pick one.
    if (!fragDialect && splitExpression(expr.value, dialect.value).error) {
      const detected = detectDialect(expr.value);
      if (detected) dialect.value = detected;
    }
  } else if (!exampleDismissed && Object.keys(frag.opts).length === 0) {
    exampleText = DIALECTS[dialect.value].example;
    exampleActive.value = true;
    expr.value = exampleText;
  }

  mounted.value = true;
  // Keeps "in 4 minutes" honest and rolls the list forward as runs pass.
  timer = setInterval(() => {
    nowMs.value = Date.now();
  }, 15000);
});

onBeforeUnmount(() => {
  clearInterval(timer);
  clearTimeout(debounce);
});
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <div class="flex flex-col gap-2">
      <span
        id="cron-dialect-label"
        class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
      >
        Dialect
      </span>
      <Segmented
        :model-value="dialect"
        :options="DIALECT_OPTIONS"
        aria-labelledby="cron-dialect-label"
        class="self-start"
        @update:model-value="setDialect"
      />
      <p class="max-w-[72ch] text-sm text-muted-foreground">{{ info.hint }}</p>
    </div>

    <!-- The whole expression on one line. -->
    <div class="flex flex-col gap-2">
      <!--
        Fixed height: the chip arrives after hydration and must not move the
        page. Copy and clear live up here so the box below keeps the full
        width on a phone, where a seven field line needs all of it.
      -->
      <div class="flex h-8 items-center gap-2">
        <label
          for="cron-expression"
          class="mr-auto min-w-0 truncate text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
        >
          Cron expression
        </label>
        <span
          v-if="exampleActive"
          class="inline-flex shrink-0 items-center gap-1.5 rounded-[8px] border bg-card py-1 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
        >
          <Sparkles class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <!-- Spoken everywhere, shown from sm up: a phone has no room for the words. -->
          <span class="sr-only font-medium sm:not-sr-only">Example input</span>
          <button
            type="button"
            aria-label="Clear example"
            class="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            @click="clearExpression"
          >
            <X class="size-3.5" aria-hidden="true" />
          </button>
        </span>
        <CopyButton
          :text="copyValue"
          :disabled="!copyValue"
          size="icon-sm"
          aria-label="Copy the expression"
          toast-title="Expression copied"
        />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Clear the expression"
          :disabled="!expr"
          @click="clearExpression"
        >
          <X class="size-4" aria-hidden="true" />
        </Button>
      </div>
      <div class="flex items-center gap-2">
        <Input
          id="cron-expression"
          :model-value="expr"
          type="text"
          autocomplete="off"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
          :placeholder="info.example"
          :aria-invalid="problem ? 'true' : undefined"
          class="h-auto min-w-0 flex-1 rounded-[10px] border-0 bg-secondary px-4 py-3 font-mono text-base shadow-[var(--sh-inset)] md:text-lg"
          @update:model-value="(v) => onExpressionInput(String(v))"
        />
      </div>
      <p v-if="split.macro" class="text-xs text-muted-foreground">
        {{ split.macro }} is shorthand for {{ joinFields(fields) }}.
      </p>
    </div>

    <!-- One box per field, in the same order as the line above. -->
    <div
      class="grid grid-cols-2 gap-3 sm:grid-cols-3"
      :class="info.fields.length > 5 ? 'lg:grid-cols-6' : 'lg:grid-cols-5'"
      role="group"
      aria-label="Expression fields"
    >
      <div
        v-for="field in fieldViews"
        :key="field.def.key"
        class="flex min-w-0 flex-col gap-1.5"
        :class="info.fields.length === 7 && field.index === 6 ? 'lg:col-span-6' : ''"
      >
        <label :for="field.id" class="text-xs font-medium text-muted-foreground">
          {{ field.def.label }}
          <span v-if="field.def.optional" class="font-normal">(optional)</span>
        </label>
        <Input
          :id="field.id"
          :model-value="field.value"
          type="text"
          autocomplete="off"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
          :placeholder="field.def.optional ? 'any' : '*'"
          :aria-invalid="field.error ? 'true' : undefined"
          :aria-describedby="`${field.id}-note`"
          class="font-mono"
          :class="info.fields.length === 7 && field.index === 6 ? 'lg:max-w-40' : ''"
          @update:model-value="(v) => onFieldInput(field.index, String(v))"
          @blur="onFieldBlur(field.index)"
        />
        <p
          :id="`${field.id}-note`"
          class="min-h-8 text-xs leading-4 break-words"
          :class="field.error ? 'text-destructive' : 'text-muted-foreground'"
        >
          {{ field.error ?? field.meaning }}
        </p>
      </div>
    </div>

    <div class="flex flex-col gap-2">
      <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
        Common schedules
      </span>
      <div class="flex flex-wrap gap-2">
        <button
          v-for="preset in PRESETS"
          :key="preset.expr"
          type="button"
          class="rounded-[8px] border px-3 py-1.5 text-sm transition-colors duration-[120ms] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          :class="
            preset.expr === activePreset ? 'border-ring bg-accent' : 'bg-secondary hover:bg-accent'
          "
          :aria-pressed="preset.expr === activePreset"
          @click="usePreset(preset.expr)"
        >
          {{ preset.label }}
        </button>
      </div>
    </div>

    <ErrorBanner v-if="problem" :message="problem.message" :hint="problem.hint" />

    <p
      v-else-if="isEmpty"
      class="rounded-[10px] bg-secondary px-4 py-3 text-sm text-muted-foreground shadow-[var(--sh-inset)]"
      role="status"
    >
      Type a cron expression, fill in the fields, or pick a common schedule to see when it runs.
    </p>

    <template v-else-if="evaluation && !evaluation.error">
      <!-- The schedule in one sentence. -->
      <div
        class="flex items-start justify-between gap-3 rounded-[10px] bg-secondary px-4 py-3 shadow-[var(--sh-inset)]"
        aria-live="polite"
      >
        <div class="min-w-0">
          <div class="text-xs text-muted-foreground">In plain English</div>
          <div class="text-lg leading-snug font-semibold break-words sm:text-xl">
            {{ evaluation.description }}
          </div>
        </div>
        <CopyButton :text="evaluation.description" label="Copy" />
      </div>

      <div class="flex min-w-0 flex-col gap-1.5 sm:max-w-sm">
        <span id="cron-zone-label" class="text-xs font-medium text-muted-foreground">
          Time zone the scheduler runs in
        </span>
        <SearchableSelect v-model="tz" :spec="zoneSpec" aria-labelledby="cron-zone-label" />
      </div>

      <!-- Two weeks at a glance. -->
      <div class="flex flex-col gap-2">
        <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
          Next {{ STRIP_DAYS }} days
        </span>
        <ul
          class="grid grid-cols-7 gap-1.5"
          aria-label="Days the schedule runs over the next two weeks"
        >
          <li
            v-for="cell in stripCells"
            :key="cell.date"
            class="flex min-w-0 flex-col items-center gap-0.5 rounded-[8px] border px-1 py-1.5 text-center"
            :class="
              cell.count > 0
                ? 'border-[color:var(--brand-hairline)] bg-primary/10'
                : 'bg-secondary text-muted-foreground'
            "
            :title="cell.label"
          >
            <span class="sr-only">{{ cell.label }}</span>
            <span class="text-[11px] leading-none" aria-hidden="true">{{ cell.weekday }}</span>
            <span class="font-mono text-sm leading-tight font-semibold" aria-hidden="true">
              {{ cell.day }}
            </span>
            <span
              class="w-full truncate font-mono text-[11px] leading-none tabular-nums"
              aria-hidden="true"
            >
              {{
                cell.count === 0 ? "none" : cell.count === 1 ? cell.firstText : `${cell.countText}x`
              }}
            </span>
          </li>
        </ul>
      </div>

      <!-- The next runs. -->
      <div class="rounded-[10px] bg-secondary shadow-[var(--sh-inset)]">
        <div class="flex items-center justify-between px-3 pt-2">
          <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
            Next {{ runRows.length }} {{ runRows.length === 1 ? "run" : "runs" }}
          </span>
          <CopyButton
            v-if="runRows.length"
            :get-text="() => runRows.map((row) => row.iso).join('\n')"
            label="Copy all"
          />
        </div>
        <p v-if="runRows.length === 0" class="px-3 py-3 text-sm text-muted-foreground">
          This expression never matches a future date.
        </p>
        <ol v-else class="flex flex-col px-3 pb-2">
          <li
            v-for="(row, index) in runRows"
            :key="row.iso + index"
            class="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-t py-1.5 first:border-t-0"
          >
            <div class="flex min-w-0 flex-col">
              <span class="text-sm">{{ row.human }}</span>
              <span class="font-mono text-xs break-all text-muted-foreground">{{ row.iso }}</span>
            </div>
            <div class="flex shrink-0 items-center gap-1">
              <span class="text-xs text-muted-foreground tabular-nums">{{ row.relative }}</span>
              <CopyButton :text="row.iso" :aria-label="`Copy the run at ${row.human}`" />
            </div>
          </li>
        </ol>
      </div>
    </template>
  </div>
</template>

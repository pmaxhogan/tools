<script setup lang="ts">
/**
 * Bespoke panel for the pressure altitude calculator. Each reading is a number
 * paired with its own unit switch, and switching the unit CONVERTS the number
 * (1013.25 hPa becomes 29.921 inHg) instead of relabeling it, which is what
 * the generic options grid could not do.
 *
 * All math is `run()` and `convertUnit` in src/tools/pressure-altitude/index.ts.
 * The fragment keeps the generic shell's option ids, so old links load.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ToolError, type ToolMeta } from "@/tools/types";
import { convertExact, convertUnit, run, type QuantityKind } from "@/tools/pressure-altitude/index";
import { coerceOpts, readFragment, writeFragment } from "@/lib/fragment";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import ErrorBanner from "../ErrorBanner.vue";
import KeyValueGrid from "../KeyValueGrid.vue";

const props = defineProps<{ meta: ToolMeta }>();

interface State {
  mode: string;
  stationPressure: number | null;
  elevation: number | null;
  temperature: number | null;
  altitude: number | null;
  pressureUnit: string;
  altitudeUnit: string;
  temperatureUnit: string;
}

const DEFAULTS: State = {
  mode: "forward",
  stationPressure: 1013.25,
  elevation: 0,
  temperature: 15,
  altitude: 0,
  pressureUnit: "hPa",
  altitudeUnit: "m",
  temperatureUnit: "C",
};

const state = ref<State>({ ...DEFAULTS });
let mounted = false;
let timer: ReturnType<typeof setTimeout> | undefined;

const modeOptions = [
  { value: "forward", label: "From station pressure" },
  { value: "reverse", label: "From altitude" },
];
const pressureUnits = [
  { value: "hPa", label: "hPa" },
  { value: "inHg", label: "inHg" },
  { value: "mmHg", label: "mmHg" },
];
const lengthUnits = [
  { value: "m", label: "m" },
  { value: "ft", label: "ft" },
];
const temperatureUnits = [
  { value: "C", label: "C" },
  { value: "F", label: "F" },
];

type NumberKey = "stationPressure" | "elevation" | "temperature" | "altitude";
type UnitKey = "pressureUnit" | "altitudeUnit" | "temperatureUnit";

/** Which unit and canonical unit (hPa, m, C) each number is kept in. */
const FIELDS: Record<NumberKey, { kind: QuantityKind; unitKey: UnitKey; base: string }> = {
  stationPressure: { kind: "pressure", unitKey: "pressureUnit", base: "hPa" },
  elevation: { kind: "length", unitKey: "altitudeUnit", base: "m" },
  altitude: { kind: "length", unitKey: "altitudeUnit", base: "m" },
  temperature: { kind: "temperature", unitKey: "temperatureUnit", base: "C" },
};
const NUMBER_KEYS = Object.keys(FIELDS) as NumberKey[];

/**
 * Each reading in its canonical unit, unrounded. The boxes show a rounded
 * view of it, so switching units back and forth never drifts the number and
 * the result is always computed from the canonical value.
 */
const canonical = ref<Record<NumberKey, number | null>>(toCanonical(DEFAULTS));

function toCanonical(s: State): Record<NumberKey, number | null> {
  const out = {} as Record<NumberKey, number | null>;
  for (const key of NUMBER_KEYS) {
    const { kind, unitKey, base } = FIELDS[key];
    const value = s[key];
    out[key] = value === null ? null : convertExact(kind, value, s[unitKey], base);
  }
  return out;
}

/** Switch a unit and re-show every number that uses it, from its canonical value. */
function setUnit(unitKey: UnitKey, kind: QuantityKind, fields: NumberKey[], next: string): void {
  if (state.value[unitKey] === next) return;
  for (const field of fields) {
    const value = canonical.value[field];
    state.value[field] = value === null ? null : convertUnit(kind, value, FIELDS[field].base, next);
  }
  state.value[unitKey] = next;
}

function setNumber(field: NumberKey, event: Event): void {
  const raw = (event.target as HTMLInputElement).value.trim();
  const parsed = raw === "" ? null : Number(raw);
  const value = parsed !== null && Number.isFinite(parsed) ? parsed : null;
  state.value[field] = value;
  const { kind, unitKey, base } = FIELDS[field];
  canonical.value[field] =
    value === null ? null : convertExact(kind, value, state.value[unitKey], base);
}

const missing = computed(() => {
  const s = state.value;
  if (s.mode === "reverse") return s.altitude === null ? "an altitude" : "";
  if (s.stationPressure === null) return "the station pressure";
  if (s.elevation === null) return "the field elevation";
  if (s.temperature === null) return "the outside air temperature";
  return "";
});

const result = computed<{
  rows: Record<string, string> | null;
  error: { message: string; hint?: string } | null;
}>(() => {
  if (missing.value) return { rows: null, error: null };
  const s = state.value;
  const c = canonical.value;
  try {
    return {
      rows: run("", {
        mode: s.mode,
        pressureUnit: "hPa",
        altitudeUnit: "m",
        temperatureUnit: "C",
        stationPressure: c.stationPressure ?? undefined,
        elevation: c.elevation ?? undefined,
        temperature: c.temperature ?? undefined,
        altitude: c.altitude ?? undefined,
      }),
      error: null,
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return {
      rows: null,
      error: e instanceof ToolError ? { message, hint: e.fix } : { message },
    };
  }
});

const PRIMARY_FORWARD = ["Pressure altitude", "Density altitude"];
const PRIMARY_REVERSE = ["Standard pressure", "Standard temperature"];
const headline = computed(() => {
  const rows = result.value.rows;
  if (!rows) return [];
  const keys = state.value.mode === "reverse" ? PRIMARY_REVERSE : PRIMARY_FORWARD;
  return keys.filter((key) => rows[key]).map((key) => ({ label: key, value: rows[key] }));
});
const detail = computed(() => {
  const rows = result.value.rows;
  if (!rows) return {};
  const skip = new Set(headline.value.map((item) => item.label));
  return Object.fromEntries(Object.entries(rows).filter(([key]) => !skip.has(key)));
});

function applyOpts(raw: Record<string, string>): void {
  const coerced = coerceOpts(props.meta.options, raw) as Partial<State>;
  const next: State = { ...DEFAULTS, ...coerced };
  for (const key of ["stationPressure", "elevation", "temperature", "altitude"] as const) {
    const value = next[key];
    next[key] = typeof value === "number" && Number.isFinite(value) ? value : DEFAULTS[key];
  }
  state.value = next;
  canonical.value = toCanonical(next);
}

const examples = computed(() => (props.meta.examples ?? []).filter((example) => example.opts));

watch(
  state,
  () => {
    if (!mounted) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const s = state.value;
      const opts: Record<string, string> = {};
      for (const [key, value] of Object.entries(s)) {
        if (value !== null && value !== DEFAULTS[key as keyof State]) opts[key] = String(value);
      }
      writeFragment({ opts });
    }, 200);
  },
  { deep: true },
);

onMounted(() => {
  const frag = readFragment();
  if (Object.keys(frag.opts).length) applyOpts(frag.opts);
  mounted = true;
});

onBeforeUnmount(() => {
  mounted = false;
  clearTimeout(timer);
});

const inputClass =
  "h-8 w-full min-w-0 rounded-[10px] border border-input bg-transparent px-2.5 font-mono text-sm tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <Segmented v-model="state.mode" :options="modeOptions" label="Direction" wrap />
      <div v-if="examples.length" class="flex flex-wrap gap-1.5">
        <Button
          v-for="example in examples"
          :key="example.label"
          variant="outline"
          size="sm"
          @click="applyOpts(example.opts ?? {})"
        >
          {{ example.label }}
        </Button>
      </div>
    </div>

    <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <template v-if="state.mode === 'forward'">
        <div class="flex min-w-0 flex-col gap-1.5">
          <label for="pa-pressure" class="text-sm font-medium">Station pressure</label>
          <div class="flex items-center gap-2">
            <input
              id="pa-pressure"
              type="number"
              inputmode="decimal"
              step="any"
              :value="state.stationPressure ?? ''"
              :class="inputClass"
              aria-describedby="pa-pressure-hint"
              @input="setNumber('stationPressure', $event)"
            />
            <Segmented
              :model-value="state.pressureUnit"
              :options="pressureUnits"
              :wrap="false"
              class="shrink-0"
              label="Pressure unit"
              @update:model-value="setUnit('pressureUnit', 'pressure', ['stationPressure'], $event)"
            />
          </div>
          <p id="pa-pressure-hint" class="text-xs text-muted-foreground">
            What the barometer reads at the field, not the sea level figure from a forecast.
          </p>
        </div>

        <div class="flex min-w-0 flex-col gap-1.5">
          <label for="pa-elevation" class="text-sm font-medium">Field elevation</label>
          <div class="flex items-center gap-2">
            <input
              id="pa-elevation"
              type="number"
              inputmode="decimal"
              step="any"
              :value="state.elevation ?? ''"
              :class="inputClass"
              aria-describedby="pa-elevation-hint"
              @input="setNumber('elevation', $event)"
            />
            <Segmented
              :model-value="state.altitudeUnit"
              :options="lengthUnits"
              :wrap="false"
              class="shrink-0"
              label="Elevation unit"
              @update:model-value="
                setUnit('altitudeUnit', 'length', ['elevation', 'altitude'], $event)
              "
            />
          </div>
          <p id="pa-elevation-hint" class="text-xs text-muted-foreground">
            Used only for the estimated altimeter setting.
          </p>
        </div>

        <div class="flex min-w-0 flex-col gap-1.5">
          <label for="pa-temperature" class="text-sm font-medium">Outside air temperature</label>
          <div class="flex items-center gap-2">
            <input
              id="pa-temperature"
              type="number"
              inputmode="decimal"
              step="any"
              :value="state.temperature ?? ''"
              :class="inputClass"
              aria-describedby="pa-temperature-hint"
              @input="setNumber('temperature', $event)"
            />
            <Segmented
              :model-value="state.temperatureUnit"
              :options="temperatureUnits"
              :wrap="false"
              class="shrink-0"
              label="Temperature unit"
              @update:model-value="
                setUnit('temperatureUnit', 'temperature', ['temperature'], $event)
              "
            />
          </div>
          <p id="pa-temperature-hint" class="text-xs text-muted-foreground">
            Drives density altitude: hot air is thin air.
          </p>
        </div>
      </template>

      <div v-else class="flex min-w-0 flex-col gap-1.5">
        <label for="pa-altitude" class="text-sm font-medium">Altitude</label>
        <div class="flex items-center gap-2">
          <input
            id="pa-altitude"
            type="number"
            inputmode="decimal"
            step="any"
            :value="state.altitude ?? ''"
            :class="inputClass"
            aria-describedby="pa-altitude-hint"
            @input="setNumber('altitude', $event)"
          />
          <Segmented
            :model-value="state.altitudeUnit"
            :options="lengthUnits"
            :wrap="false"
            class="shrink-0"
            label="Altitude unit"
            @update:model-value="
              setUnit('altitudeUnit', 'length', ['elevation', 'altitude'], $event)
            "
          />
        </div>
        <p id="pa-altitude-hint" class="text-xs text-muted-foreground">
          0 to 20,000 m (65,617 ft) in the standard atmosphere.
        </p>
      </div>
    </div>

    <p class="text-xs text-muted-foreground">
      Switching a unit converts the number beside it, so the reading stays the same.
    </p>

    <ErrorBanner v-if="result.error" :message="result.error.message" :hint="result.error.hint" />
    <p
      v-else-if="missing"
      class="rounded-lg border bg-secondary/60 px-3 py-2 text-sm font-medium text-muted-foreground"
      role="status"
    >
      Enter {{ missing }} to see the result.
    </p>

    <template v-else>
      <div class="grid gap-3 sm:grid-cols-2" role="status" aria-live="polite">
        <div
          v-for="item in headline"
          :key="item.label"
          class="rounded-[14px] border bg-[image:var(--grad-brand-soft)] p-4"
        >
          <p class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
            {{ item.label }}
          </p>
          <p class="mt-1 font-mono text-xl font-semibold tabular-nums">{{ item.value }}</p>
        </div>
      </div>
      <div class="rounded-[10px] bg-secondary shadow-[var(--sh-inset)]">
        <KeyValueGrid :record="detail" />
      </div>
    </template>
  </div>
</template>

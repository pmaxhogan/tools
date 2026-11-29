<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { ArrowDown, ArrowUp, Download, Plus, RefreshCw, Trash2 } from "lucide-vue-next";
import { ToolError, type SelectOptionSpec, type ToolMeta } from "@/tools/types";
import {
  EXPORT_FORMATS,
  FIELD_TYPES,
  LOCALES,
  MAX_FIELDS,
  MAX_ROWS,
  PRESETS,
  createGenerator,
  decodeSchema,
  encodeSchema,
  exportInChunks,
  fieldTypeGroups,
  type Cell,
  type ExportFormat,
  type Row,
  type SchemaField,
  type SqlDialect,
} from "@/tools/fake-data-generator/schema";
import { readFragment, writeFragment } from "@/lib/fragment";
import { downloadText } from "@/lib/download";
import { formatBytes } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Segmented } from "@/components/ui/segmented";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";
import ProgressBar from "../ProgressBar.vue";

/**
 * Bespoke panel for the fake data generator: a schema builder, a live preview
 * table, and exports. Every decision about fields, generation and
 * serialization lives in src/tools/fake-data-generator/schema.ts; this file
 * holds the schema in state, pulls rows in chunks so a large count never
 * freezes the tab, and renders.
 *
 * Only the schema and settings reach the URL fragment. Generated rows never do.
 */
defineProps<{ meta: ToolMeta }>();

const PREVIEW_ROWS = 8;
/** Up to this many rows the output regenerates live; beyond it, on a button. */
const LIVE_LIMIT = 2000;
const CHUNK = 2000;
/** How much of a large export the on-page view shows. */
const VIEW_LINES = 200;

/** Older links carried one of the fixed data types instead of a schema. */
const LEGACY_TYPES: Record<string, SchemaField[]> = {
  people: [
    { name: "name", type: "fullName" },
    { name: "email", type: "email" },
    { name: "phone", type: "phone" },
  ],
  addresses: [
    { name: "street", type: "street" },
    { name: "city", type: "city" },
    { name: "state", type: "state" },
    { name: "zip", type: "zip" },
    { name: "country", type: "country" },
  ],
  companies: [
    { name: "company", type: "companyName" },
    { name: "department", type: "department" },
    { name: "tagline", type: "catchPhrase" },
  ],
  "users-json": PRESETS[0]!.fields,
  "credit-cards": [
    { name: "card_number", type: "creditCard" },
    { name: "currency", type: "currencyCode" },
  ],
  lorem: [{ name: "text", type: "paragraph" }],
};

const DIALECTS = [
  { value: "postgres", label: "PostgreSQL" },
  { value: "mysql", label: "MySQL" },
  { value: "sqlite", label: "SQLite" },
  { value: "mssql", label: "SQL Server" },
];

const typeSpec: SelectOptionSpec = {
  kind: "select",
  id: "fake-field-type",
  label: "Type",
  default: "fullName",
  groups: fieldTypeGroups(),
};

const localeSpec: SelectOptionSpec = {
  kind: "select",
  id: "fake-locale",
  label: "Locale",
  default: "en",
  options: Object.entries(LOCALES).map(([value, { label }]) => ({
    value,
    label,
    synonyms: [value],
  })),
};

interface FieldRow extends SchemaField {
  /** Stable key for v-for, so reordering keeps focus and input state. */
  key: number;
}

let nextKey = 1;
function withKeys(fields: SchemaField[]): FieldRow[] {
  return fields.map((field) => ({ ...field, key: nextKey++ }));
}

const fields = ref<FieldRow[]>(withKeys(PRESETS[0]!.fields));
const count = ref(100);
const locale = ref("en");
const seed = ref("");
const format = ref<ExportFormat>("json");
const table = ref(PRESETS[0]!.table);
const dialect = ref<SqlDialect>("postgres");

/** Stands in for a blank seed so the preview and the export agree. */
const autoSeed = ref("");
function rollAutoSeed(): void {
  const a = new Uint32Array(2);
  crypto.getRandomValues(a);
  autoSeed.value = `auto-${a[0]!.toString(36)}${a[1]!.toString(36)}`;
}
const effectiveSeed = computed(() => seed.value.trim() || autoSeed.value);

const ready = ref(false);
const error = ref<{ message: string; fix?: string } | null>(null);
const preview = shallowRef<Row[]>([]);
const output = shallowRef("");
/** Row count the current `output` holds; 0 when it is stale or empty. */
const outputRows = ref(0);
const busy = ref(false);
const progress = ref(0);
const busyLabel = ref("Generating rows");
let runId = 0;
let debounce: ReturnType<typeof setTimeout> | undefined;

const cleanFields = computed<SchemaField[]>(() =>
  fields.value.map(({ name, type, a, b, nullPct }) => {
    const field: SchemaField = { name, type };
    const def = FIELD_TYPES[type];
    if (def?.params?.[0] && a) field.a = a;
    if (def?.params?.[1] && b) field.b = b;
    if (nullPct) field.nullPct = nullPct;
    return field;
  }),
);

const clampedCount = computed(() => {
  const n = Math.floor(Number(count.value));
  if (!Number.isFinite(n)) return 1;
  return Math.min(MAX_ROWS, Math.max(1, n));
});

const isLive = computed(() => clampedCount.value <= LIVE_LIMIT);
const columns = computed(() => cleanFields.value.map((field) => field.name.trim()));
const formatInfo = computed(() => EXPORT_FORMATS.find((f) => f.value === format.value)!);

function fail(e: unknown): void {
  error.value =
    e instanceof ToolError
      ? { message: e.message, fix: e.fix }
      : { message: e instanceof Error ? e.message : "Could not generate data." };
}

function options() {
  return { seed: effectiveSeed.value, locale: locale.value };
}

/** Lets the browser paint and take input between two pieces of work. */
function breathe(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * The rows of the last full generation, kept so a change of format, table
 * name or dialect only re-serializes instead of generating everything again.
 * Deliberately not reactive: 100,000 rows have no business in a proxy.
 */
let allRows: Row[] = [];

/** Serializes `allRows` a piece at a time; false when a newer run took over. */
async function serializeAll(id: number): Promise<boolean> {
  const pieces: string[] = [];
  const large = allRows.length > CHUNK;
  if (large) {
    busy.value = true;
    busyLabel.value = "Building the export";
    progress.value = 0;
  }
  let done = 0;
  for (const piece of exportInChunks(allRows, format.value, {
    table: table.value,
    dialect: dialect.value,
    fields: cleanFields.value,
  })) {
    pieces.push(piece);
    if (large) {
      done += 1;
      progress.value = Math.min(99, (done / (allRows.length / 5000 + 2)) * 100);
      await breathe();
      if (id !== runId) return false;
    }
  }
  output.value = pieces.join("");
  outputRows.value = allRows.length;
  return true;
}

/** Pulls every row in chunks, yielding between them, then serializes in pieces. */
async function generateAll(): Promise<void> {
  const id = ++runId;
  const total = clampedCount.value;
  try {
    const generator = createGenerator(cleanFields.value, options());
    error.value = null;
    const rows: Row[] = [];
    busy.value = total > CHUNK;
    busyLabel.value = "Generating rows";
    progress.value = 0;
    while (rows.length < total) {
      const part = generator.next(Math.min(CHUNK, total - rows.length));
      for (const row of part) rows.push(row);
      if (rows.length < total) {
        progress.value = (rows.length / total) * 100;
        await breathe();
        if (id !== runId) return;
      }
    }
    preview.value = rows.slice(0, PREVIEW_ROWS);
    allRows = rows;
    await serializeAll(id);
  } catch (e) {
    if (id !== runId) return;
    // The last good preview and output stay on screen (dimmed, with copy and
    // download off) so fixing a field name does not collapse the page.
    fail(e);
  } finally {
    if (id === runId) busy.value = false;
  }
}

/** Preview only: cheap enough to run on every edit at any row count. */
function refreshPreview(): void {
  runId++;
  busy.value = false;
  try {
    preview.value = createGenerator(cleanFields.value, options()).next(
      Math.min(PREVIEW_ROWS, clampedCount.value),
    );
    error.value = null;
    // Only a valid new schema retires the old export.
    allRows = [];
    output.value = "";
    outputRows.value = 0;
  } catch (e) {
    fail(e);
  }
}

function refresh(): void {
  if (isLive.value) void generateAll();
  else refreshPreview();
}

/** Format, table name or dialect changed: reuse the rows when there are any. */
async function reserialize(): Promise<void> {
  if (allRows.length === 0 || error.value) return;
  const id = ++runId;
  try {
    await serializeAll(id);
  } finally {
    if (id === runId) busy.value = false;
  }
}

function regenerate(): void {
  rollAutoSeed();
}

function cancel(): void {
  runId++;
  busy.value = false;
}

function syncFragment(): void {
  const opts: Record<string, string> = { s: encodeSchema(cleanFields.value) };
  if (clampedCount.value !== 100) opts.n = String(clampedCount.value);
  if (locale.value !== "en") opts.loc = locale.value;
  if (format.value !== "json") opts.fmt = format.value;
  if (table.value !== PRESETS[0]!.table) opts.tbl = table.value;
  if (dialect.value !== "postgres") opts.dia = dialect.value;
  if (seed.value.trim()) opts.seed = seed.value.trim();
  writeFragment({ opts });
}

function loadFragment(): void {
  const raw = readFragment().opts;
  if (raw.s) {
    const decoded = decodeSchema(raw.s);
    if (decoded.length) fields.value = withKeys(decoded);
  } else if (raw.type && LEGACY_TYPES[raw.type]) {
    fields.value = withKeys(LEGACY_TYPES[raw.type]!);
  }
  const n = Number(raw.n ?? raw.count);
  if (Number.isFinite(n) && n >= 1) count.value = Math.min(MAX_ROWS, Math.floor(n));
  if (raw.loc && LOCALES[raw.loc]) locale.value = raw.loc;
  if (raw.fmt && EXPORT_FORMATS.some((f) => f.value === raw.fmt))
    format.value = raw.fmt as ExportFormat;
  if (raw.tbl !== undefined) table.value = raw.tbl;
  if (raw.dia && DIALECTS.some((d) => d.value === raw.dia)) dialect.value = raw.dia as SqlDialect;
  if (raw.seed) seed.value = raw.seed;
}

/** False until the first result is on screen; see the reserved height below. */
const settled = ref(false);

onMounted(() => {
  rollAutoSeed();
  loadFragment();
  refresh();
  settled.value = true;
  // After the watchers queued by the lines above have run, so a first visit
  // neither generates twice nor writes the default schema into the address bar.
  void nextTick(() => {
    ready.value = true;
  });
});

let serializeDebounce: ReturnType<typeof setTimeout> | undefined;

watch(
  [fields, count, locale, seed, autoSeed],
  () => {
    if (!ready.value) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      refresh();
      syncFragment();
    }, 200);
  },
  { deep: true },
);

watch([format, table, dialect], () => {
  if (!ready.value) return;
  clearTimeout(serializeDebounce);
  serializeDebounce = setTimeout(() => {
    void reserialize();
    syncFragment();
  }, 200);
});

onBeforeUnmount(() => {
  clearTimeout(debounce);
  clearTimeout(serializeDebounce);
  runId++;
  allRows = [];
});

/* ---------------------------------------------------------------- */
/* schema editing                                                    */
/* ---------------------------------------------------------------- */

function applyPreset(id: string): void {
  const preset = PRESETS.find((p) => p.id === id);
  if (!preset) return;
  fields.value = withKeys(preset.fields);
  table.value = preset.table;
}

function addField(): void {
  if (fields.value.length >= MAX_FIELDS) return;
  const taken = new Set(fields.value.map((f) => f.name.trim()));
  let n = fields.value.length + 1;
  while (taken.has(`field_${n}`)) n++;
  fields.value.push({ key: nextKey++, name: `field_${n}`, type: "word" });
}

function removeField(index: number): void {
  fields.value.splice(index, 1);
}

function moveField(index: number, delta: number): void {
  const to = index + delta;
  if (to < 0 || to >= fields.value.length) return;
  const [row] = fields.value.splice(index, 1);
  fields.value.splice(to, 0, row!);
}

function setType(row: FieldRow, type: string): void {
  row.type = type;
  // Parameters mean different things per type, so they do not carry over.
  row.a = undefined;
  row.b = undefined;
}

function setNullPct(row: FieldRow, event: Event): void {
  const el = event.target as HTMLInputElement;
  const n = Math.min(100, Math.max(0, Math.round(Number(el.value) || 0)));
  row.nullPct = n || undefined;
  el.value = n ? String(n) : "";
}

function commitCount(event: Event): void {
  const el = event.target as HTMLInputElement;
  count.value = Math.min(MAX_ROWS, Math.max(1, Math.floor(Number(el.value) || 1)));
  el.value = String(count.value);
}

function paramLabel(row: FieldRow, which: 0 | 1): string | undefined {
  return FIELD_TYPES[row.type]?.params?.[which];
}

function paramPlaceholder(row: FieldRow, which: 0 | 1): string {
  return FIELD_TYPES[row.type]?.defaults?.[which] ?? "";
}

/* ---------------------------------------------------------------- */
/* output                                                            */
/* ---------------------------------------------------------------- */

function cellText(value: Cell | undefined): string {
  if (value === null || value === undefined) return "null";
  return String(value);
}

const outputView = computed(() => {
  const text = output.value;
  if (!text) return { text: "", clipped: false };
  let end = 0;
  for (let line = 0; line < VIEW_LINES; line++) {
    const next = text.indexOf("\n", end);
    if (next === -1) return { text, clipped: false };
    end = next + 1;
  }
  return { text: text.slice(0, end - 1), clipped: end < text.length };
});

/** Real bytes, not string length: a non-English locale is not one byte per character. */
const outputSize = computed(() => (output.value ? formatBytes(new Blob([output.value]).size) : ""));

function download(): void {
  const base = table.value.trim().replace(/[^A-Za-z0-9_-]+/g, "-") || "fake-data";
  downloadText(output.value, `${base}.${formatInfo.value.ext}`, formatInfo.value.mime);
}

const formatOptions = EXPORT_FORMATS.map(({ value, label }) => ({ value, label }));
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <!-- presets -->
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
        >Start from</span
      >
      <Button
        v-for="preset in PRESETS"
        :key="preset.id"
        variant="outline"
        size="sm"
        @click="applyPreset(preset.id)"
      >
        {{ preset.label }}
      </Button>
    </div>

    <!-- schema -->
    <section
      class="flex flex-col gap-3 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)] sm:p-4"
      aria-label="Schema"
    >
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
          Fields
        </h3>
        <span class="text-xs text-muted-foreground tabular-nums"
          >{{ fields.length }} of {{ MAX_FIELDS }}</span
        >
      </div>

      <ul class="flex flex-col gap-2">
        <li
          v-for="(row, index) in fields"
          :key="row.key"
          class="grid grid-cols-[1fr_auto] items-end gap-2 rounded-[8px] border bg-card p-2 shadow-[var(--sh-sm)] sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.6fr)_5rem_auto]"
        >
          <div class="flex min-w-0 flex-col gap-1">
            <Label :for="`fake-name-${row.key}`" class="text-xs text-muted-foreground">Name</Label>
            <Input
              :id="`fake-name-${row.key}`"
              v-model="row.name"
              class="font-mono"
              spellcheck="false"
              autocomplete="off"
            />
          </div>

          <div class="col-span-2 flex min-w-0 flex-col gap-1 sm:col-span-1">
            <Label :for="`fake-type-${row.key}`" class="text-xs text-muted-foreground">Type</Label>
            <SearchableSelect
              :id="`fake-type-${row.key}`"
              :spec="typeSpec"
              :model-value="row.type"
              :aria-label="`Type of ${row.name || 'field'}`"
              @update:model-value="(value: string) => setType(row, value)"
            />
          </div>

          <div class="col-span-2 flex min-w-0 gap-2 sm:col-span-1">
            <div v-if="paramLabel(row, 0)" class="flex min-w-0 flex-1 flex-col gap-1">
              <Label :for="`fake-a-${row.key}`" class="truncate text-xs text-muted-foreground">{{
                paramLabel(row, 0)
              }}</Label>
              <Input
                :id="`fake-a-${row.key}`"
                v-model="row.a"
                class="font-mono"
                spellcheck="false"
                autocomplete="off"
                :placeholder="paramPlaceholder(row, 0)"
              />
            </div>
            <div v-if="paramLabel(row, 1)" class="flex min-w-0 flex-1 flex-col gap-1">
              <Label :for="`fake-b-${row.key}`" class="truncate text-xs text-muted-foreground">{{
                paramLabel(row, 1)
              }}</Label>
              <Input
                :id="`fake-b-${row.key}`"
                v-model="row.b"
                class="font-mono"
                spellcheck="false"
                autocomplete="off"
                :placeholder="paramPlaceholder(row, 1)"
              />
            </div>
          </div>

          <div class="flex min-w-0 flex-col gap-1">
            <Label :for="`fake-null-${row.key}`" class="text-xs text-muted-foreground"
              >Null %</Label
            >
            <Input
              :id="`fake-null-${row.key}`"
              type="number"
              inputmode="numeric"
              min="0"
              max="100"
              :value="row.nullPct ?? ''"
              placeholder="0"
              class="font-mono tabular-nums"
              @change="(e: Event) => setNullPct(row, e)"
            />
          </div>

          <div class="col-start-2 row-start-1 flex items-center gap-0.5 sm:col-start-auto">
            <Button
              variant="ghost"
              size="icon-sm"
              :disabled="index === 0"
              :aria-label="`Move ${row.name || 'field'} up`"
              @click="moveField(index, -1)"
            >
              <ArrowUp class="size-4" aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              :disabled="index === fields.length - 1"
              :aria-label="`Move ${row.name || 'field'} down`"
              @click="moveField(index, 1)"
            >
              <ArrowDown class="size-4" aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              :aria-label="`Remove ${row.name || 'field'}`"
              @click="removeField(index)"
            >
              <Trash2 class="size-4" aria-hidden="true" />
            </Button>
          </div>
        </li>
      </ul>

      <Button
        variant="outline"
        size="sm"
        class="self-start"
        :disabled="fields.length >= MAX_FIELDS"
        @click="addField"
      >
        <Plus class="size-4" aria-hidden="true" />
        Add field
      </Button>
    </section>

    <!-- settings -->
    <div class="grid grid-cols-2 items-end gap-3 sm:grid-cols-4">
      <div class="flex flex-col gap-1.5">
        <Label for="fake-count" class="text-xs text-muted-foreground">Rows</Label>
        <Input
          id="fake-count"
          type="number"
          inputmode="numeric"
          min="1"
          :max="MAX_ROWS"
          :value="count"
          class="font-mono tabular-nums"
          @change="commitCount"
        />
      </div>
      <div class="flex flex-col gap-1.5">
        <Label for="fake-locale" class="text-xs text-muted-foreground">Locale</Label>
        <SearchableSelect id="fake-locale" v-model="locale" :spec="localeSpec" />
      </div>
      <div class="col-span-2 flex flex-col gap-1.5">
        <Label for="fake-seed" class="text-xs text-muted-foreground">Seed</Label>
        <div class="flex gap-2">
          <Input
            id="fake-seed"
            v-model="seed"
            class="min-w-0 flex-1 font-mono"
            spellcheck="false"
            autocomplete="off"
            placeholder="Blank for new data each time"
          />
          <Button variant="outline" :disabled="seed.trim() !== ''" @click="regenerate">
            <RefreshCw class="size-4" aria-hidden="true" />
            Regenerate
          </Button>
        </div>
      </div>
    </div>

    <ErrorBanner v-if="error" :message="error.message" :hint="error.fix" />

    <!-- preview -->
    <!-- Until the first rows exist the space they will take is held open, so
         the page copy below does not jump when the panel hydrates. -->
    <div v-if="!settled" class="min-h-[44rem]" aria-hidden="true" />

    <section
      v-if="preview.length"
      class="flex flex-col gap-2 transition-opacity duration-[120ms] motion-reduce:transition-none"
      :class="error ? 'opacity-60' : ''"
      aria-label="Preview"
    >
      <h3 class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
        Preview, first {{ preview.length }} of {{ clampedCount.toLocaleString("en-US") }} rows
      </h3>
      <div
        class="overflow-x-auto rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
        tabindex="0"
        role="region"
        aria-label="Preview table, scrolls sideways"
      >
        <table class="w-full border-collapse text-left font-mono text-xs">
          <thead>
            <tr>
              <th
                v-for="col in columns"
                :key="col"
                scope="col"
                class="border-b px-3 py-2 font-semibold whitespace-nowrap"
              >
                {{ col }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, r) in preview" :key="r" class="border-b last:border-b-0">
              <td
                v-for="col in columns"
                :key="col"
                class="max-w-64 truncate px-3 py-1.5 whitespace-nowrap"
                :class="row[col] === null ? 'text-muted-foreground italic' : ''"
                :title="cellText(row[col])"
              >
                {{ cellText(row[col]) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- export -->
    <section class="flex flex-col gap-3" aria-label="Export">
      <div class="flex flex-wrap items-end gap-3">
        <div class="flex flex-col gap-1.5">
          <span id="fake-format-label" class="text-xs text-muted-foreground">Format</span>
          <Segmented
            :model-value="format"
            :options="formatOptions"
            aria-labelledby="fake-format-label"
            wrap
            @update:model-value="(value: string) => (format = value as ExportFormat)"
          />
        </div>
        <div v-if="format === 'sql' || format === 'ts'" class="flex flex-col gap-1.5">
          <Label for="fake-table" class="text-xs text-muted-foreground">{{
            format === "sql" ? "Table name" : "Variable name"
          }}</Label>
          <Input
            id="fake-table"
            v-model="table"
            class="w-40 font-mono"
            spellcheck="false"
            autocomplete="off"
          />
        </div>
        <div v-if="format === 'sql'" class="flex flex-col gap-1.5">
          <span id="fake-dialect-label" class="text-xs text-muted-foreground">Dialect</span>
          <Segmented
            :model-value="dialect"
            :options="DIALECTS"
            aria-labelledby="fake-dialect-label"
            wrap
            @update:model-value="(value: string) => (dialect = value as SqlDialect)"
          />
        </div>
      </div>

      <div v-if="busy" class="flex items-center gap-3">
        <ProgressBar
          class="min-w-0 flex-1"
          :value="progress"
          :label="busyLabel"
          :detail="`${Math.round(progress)}%`"
        />
        <Button variant="outline" size="sm" @click="cancel">Cancel</Button>
      </div>

      <div
        v-else-if="!output"
        class="flex flex-wrap items-center gap-3 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]"
      >
        <Button :disabled="error !== null" @click="generateAll">
          Generate {{ clampedCount.toLocaleString("en-US") }} rows
        </Button>
        <p class="text-sm text-muted-foreground">
          Above {{ LIVE_LIMIT.toLocaleString("en-US") }} rows the full export is built when you ask
          for it. The preview above always updates live.
        </p>
      </div>

      <div
        v-else-if="output"
        class="rounded-[10px] bg-secondary shadow-[var(--sh-inset)] transition-opacity duration-[120ms] motion-reduce:transition-none"
        :class="error ? 'opacity-60' : ''"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
          <span class="text-xs text-muted-foreground tabular-nums">
            <span class="font-semibold tracking-[0.04em] uppercase">Output</span>
            {{ outputRows.toLocaleString("en-US") }} rows, {{ outputSize }}
          </span>
          <div class="flex items-center gap-1">
            <CopyButton
              :text="output"
              label="Copy"
              toast-title="Data copied"
              :disabled="error !== null"
            />
            <Button variant="ghost" size="sm" :disabled="error !== null" @click="download">
              <Download class="size-4" aria-hidden="true" />
              Download .{{ formatInfo.ext }}
            </Button>
          </div>
        </div>
        <pre
          class="max-h-96 overflow-auto px-3 py-2 font-mono text-xs whitespace-pre"
          tabindex="0"
          >{{ outputView.text }}</pre>
        <p v-if="outputView.clipped" class="border-t px-3 py-2 text-xs text-muted-foreground">
          Showing the first {{ VIEW_LINES }} lines. Copy and Download carry everything.
        </p>
      </div>
    </section>
  </div>
</template>

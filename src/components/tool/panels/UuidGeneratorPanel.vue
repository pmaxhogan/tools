<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { Download, RefreshCw, ScanSearch } from "lucide-vue-next";
import { ToolError, type SelectOptionSpec, type ToolMeta } from "@/tools/types";
import { NIL, formatUuid, generate, inspect, type UuidOpts } from "@/tools/uuid/index";
import { readFragment, writeFragment } from "@/lib/fragment";
import { downloadText } from "@/lib/download";
import { recordToRows } from "@/lib/key-value";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Switch } from "@/components/ui/switch";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";
import KeyValueGrid from "../KeyValueGrid.vue";

/**
 * Bespoke panel for the UUID generator. Generation, formatting, and decoding
 * are the pure functions in src/tools/uuid/index.ts; this file keeps the
 * control state, regenerates on every change, and renders the rows.
 *
 * The canonical UUIDs are held separately from their formatting, so flipping
 * uppercase or braces restyles the same batch instead of minting a new one.
 */
const props = defineProps<{ meta: ToolMeta }>();

interface State {
  version: string;
  count: number;
  uppercase: boolean;
  hyphens: boolean;
  braces: boolean;
  urn: boolean;
  namespace: string;
  customNamespace: string;
  name: string;
}

const DEFAULTS: State = {
  version: "v4",
  count: 5,
  uppercase: false,
  hyphens: true,
  braces: false,
  urn: false,
  namespace: "dns",
  customNamespace: "",
  name: "",
};

const MAX_COUNT = 1000;

function specFor(id: string, fallbackLabel: string): SelectOptionSpec {
  const found = props.meta.options?.find((o) => o.id === id);
  if (found && found.kind === "select") return found;
  return { kind: "select", id, label: fallbackLabel, default: "", options: [] };
}

const versionSpec = specFor("version", "Version");
const namespaceSpec = specFor("namespace", "Namespace");

const state = ref<State>({ ...DEFAULTS });
/** Canonical lowercase UUIDs of the current batch. */
const batch = ref<string[]>([]);
const error = ref<{ message: string; fix?: string } | null>(null);
const ready = ref(false);

const isNameBased = computed(() => state.value.version === "v3" || state.value.version === "v5");
const isSentinel = computed(() => state.value.version === "nil" || state.value.version === "max");

function toError(e: unknown): { message: string; fix?: string } {
  return e instanceof ToolError
    ? { message: e.message, fix: e.fix }
    : { message: e instanceof Error ? e.message : "Something went wrong." };
}

function regenerate(): void {
  const s = state.value;
  try {
    batch.value = generate({ ...s } as UuidOpts);
    error.value = null;
  } catch (e) {
    batch.value = [];
    error.value = toError(e);
  }
}

/**
 * True in the server rendered page and until the first batch exists. UUIDs
 * cannot be generated at build time (every visitor would get the same ones),
 * so the list is drawn invisibly with stand-in rows of the default count:
 * the card already has its final height and nothing below it jumps when the
 * real batch arrives.
 */
const pending = computed(() => !ready.value);
const PLACEHOLDER_ROWS = Array.from({ length: DEFAULTS.count }, () => NIL);

const rows = computed(() =>
  pending.value ? PLACEHOLDER_ROWS : batch.value.map((u) => formatUuid(u, state.value)),
);
const allText = computed(() => rows.value.join("\n"));

function syncFragment(): void {
  const opts: Record<string, string> = {};
  const s = state.value as unknown as Record<string, unknown>;
  const d = DEFAULTS as unknown as Record<string, unknown>;
  for (const key of Object.keys(d)) {
    if (s[key] !== d[key]) opts[key] = String(s[key]);
  }
  writeFragment({ opts });
}

function clampCount(value: number): number {
  if (!Number.isFinite(value)) return state.value.count;
  return Math.min(MAX_COUNT, Math.max(1, Math.round(value)));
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
  s.count = Number.isFinite(s.count) ? Math.min(MAX_COUNT, Math.max(1, Math.round(s.count))) : 5;
  state.value = s;
}

onMounted(() => {
  loadFragment();
  ready.value = true;
  regenerate();
});

/** What changes the UUIDs themselves, as opposed to how they are written. */
const generationKey = computed(() => {
  const s = state.value;
  return JSON.stringify([s.version, s.count, s.namespace, s.customNamespace, s.name]);
});

watch(generationKey, () => {
  if (ready.value) regenerate();
});
watch(
  state,
  () => {
    if (ready.value) syncFragment();
  },
  { deep: true },
);

/** Applies a typed count as soon as it is valid; clamping waits for blur or Enter. */
function typeCount(event: Event): void {
  const text = (event.target as HTMLInputElement).value;
  const value = Number(text);
  if (text.trim() !== "" && Number.isInteger(value) && value >= 1 && value <= MAX_COUNT)
    state.value.count = value;
}

function commitCount(event: Event): void {
  const el = event.target as HTMLInputElement;
  state.value.count = clampCount(Number(el.value));
  el.value = String(state.value.count);
}

function download(): void {
  downloadText(`${allText.value}\n`, `uuids-${state.value.version}.txt`);
}

const FORMATS: { key: "uppercase" | "hyphens" | "braces" | "urn"; label: string }[] = [
  { key: "uppercase", label: "Uppercase" },
  { key: "hyphens", label: "Hyphens" },
  { key: "braces", label: "Braces" },
  { key: "urn", label: "urn:uuid:" },
];

/* ------------------------------------------------------------------ *
 * inspector
 * ------------------------------------------------------------------ */

const probe = ref("");

const inspected = computed(() => {
  const text = probe.value.trim();
  if (!text) return null;
  try {
    return { rows: recordToRows(inspect(text)), error: null };
  } catch (e) {
    return { rows: [], error: toError(e) };
  }
});

function inspectRow(index: number): void {
  probe.value = rows.value[index] ?? "";
}
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <!-- controls -->
    <div class="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
      <div class="flex min-w-0 flex-col gap-1.5">
        <Label id="uuid-version-label" class="text-xs text-muted-foreground">Version</Label>
        <SearchableSelect
          v-model="state.version"
          :spec="versionSpec"
          aria-labelledby="uuid-version-label"
        />
      </div>
      <div class="flex flex-col gap-1.5">
        <Label for="uuid-count" class="text-xs text-muted-foreground">How many</Label>
        <Input
          id="uuid-count"
          type="number"
          inputmode="numeric"
          min="1"
          :max="MAX_COUNT"
          :value="state.count"
          :disabled="isNameBased"
          class="w-24 font-mono tabular-nums"
          @input="typeCount"
          @change="commitCount"
        />
      </div>
      <Button :disabled="isNameBased || isSentinel" @click="regenerate">
        <RefreshCw class="size-4" aria-hidden="true" />
        Regenerate
      </Button>
    </div>

    <div v-if="isNameBased" class="grid gap-3 sm:grid-cols-2">
      <div class="flex min-w-0 flex-col gap-1.5">
        <Label id="uuid-namespace-label" class="text-xs text-muted-foreground">Namespace</Label>
        <SearchableSelect
          v-model="state.namespace"
          :spec="namespaceSpec"
          aria-labelledby="uuid-namespace-label"
        />
      </div>
      <div class="flex min-w-0 flex-col gap-1.5">
        <Label for="uuid-name" class="text-xs text-muted-foreground">Name</Label>
        <Input
          id="uuid-name"
          v-model="state.name"
          class="font-mono"
          spellcheck="false"
          autocomplete="off"
          :placeholder="state.namespace === 'url' ? 'https://example.com/page' : 'example.com'"
        />
      </div>
      <div v-if="state.namespace === 'custom'" class="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
        <Label for="uuid-custom-ns" class="text-xs text-muted-foreground"
          >Custom namespace UUID</Label
        >
        <Input
          id="uuid-custom-ns"
          v-model="state.customNamespace"
          class="font-mono"
          spellcheck="false"
          autocomplete="off"
          placeholder="6ba7b810-9dad-11d1-80b4-00c04fd430c8"
        />
      </div>
      <p class="text-xs text-muted-foreground sm:col-span-2">
        A name-based UUID is a hash of the namespace and the name, so the same pair always gives the
        same single UUID.
      </p>
    </div>

    <fieldset>
      <legend class="mb-2 text-xs text-muted-foreground">Format</legend>
      <div class="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <div v-for="f in FORMATS" :key="f.key" class="flex items-center gap-2">
          <Switch :id="`uuid-${f.key}`" v-model="state[f.key]" />
          <Label :for="`uuid-${f.key}`" class="cursor-pointer text-sm">{{ f.label }}</Label>
        </div>
      </div>
    </fieldset>

    <ErrorBanner v-if="error" :message="error.message" :hint="error.fix" />

    <!-- results -->
    <div
      v-if="rows.length"
      class="flex flex-col rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
      :class="pending ? 'invisible' : ''"
      :aria-hidden="pending ? 'true' : undefined"
    >
      <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
        <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">{{
          rows.length === 1 ? "1 UUID" : `${rows.length.toLocaleString("en-US")} UUIDs`
        }}</span>
        <div class="flex items-center gap-1">
          <CopyButton
            :text="allText"
            :label="rows.length === 1 ? 'Copy' : 'Copy all'"
            :toast-title="rows.length === 1 ? 'UUID copied' : 'All UUIDs copied'"
          />
          <Button variant="ghost" size="sm" @click="download">
            <Download class="size-4" aria-hidden="true" />
            Download .txt
          </Button>
        </div>
      </div>
      <ol
        class="max-h-[28rem] overflow-y-auto px-1 py-2"
        :tabindex="pending ? -1 : 0"
        aria-label="Generated UUIDs"
        :data-testid="pending ? undefined : 'uuid-list'"
      >
        <!--
          On a phone the UUID takes a full line of its own (36 characters fit
          at this size, so it never wraps mid group) and the row number and
          the actions sit on the line under it. From sm up it is one row.
        -->
        <li
          v-for="(row, i) in rows"
          :key="i"
          class="flex flex-wrap items-center gap-x-2 rounded-[8px] px-2 py-0.5 hover:bg-card sm:flex-nowrap"
        >
          <span
            data-uuid
            class="min-w-0 basis-full font-mono break-all sm:flex-1 sm:basis-0"
            :class="rows.length === 1 ? 'py-2 text-xs sm:text-xl' : 'text-xs sm:text-sm'"
            >{{ row }}</span
          >
          <span
            v-if="rows.length > 1"
            class="text-xs text-muted-foreground tabular-nums sm:order-first sm:w-9 sm:shrink-0 sm:text-right"
            >{{ i + 1 }}</span
          >
          <span class="ml-auto flex shrink-0 items-center">
            <Button
              variant="ghost"
              size="sm"
              class="text-muted-foreground"
              :disabled="pending"
              :aria-label="`Inspect UUID ${i + 1}`"
              @click="inspectRow(i)"
            >
              <ScanSearch class="size-4 sm:hidden" aria-hidden="true" />
              <span class="hidden sm:inline">Inspect</span>
            </Button>
            <CopyButton
              :text="row"
              :disabled="pending"
              :aria-label="`Copy UUID ${i + 1}`"
              toast-title="UUID copied"
            />
          </span>
        </li>
      </ol>
    </div>
    <!-- inspector -->
    <div class="flex flex-col gap-3 border-t pt-4">
      <div class="flex flex-col gap-1.5">
        <Label for="uuid-probe" class="text-xs text-muted-foreground">Inspect a UUID</Label>
        <Input
          id="uuid-probe"
          v-model="probe"
          class="font-mono"
          spellcheck="false"
          autocomplete="off"
          placeholder="Paste any UUID to decode its version, variant, and timestamp"
        />
      </div>
      <ErrorBanner
        v-if="inspected?.error"
        :message="inspected.error.message"
        :hint="inspected.error.fix"
      />
      <KeyValueGrid v-else-if="inspected" :rows="inspected.rows" />
    </div>
  </div>
</template>

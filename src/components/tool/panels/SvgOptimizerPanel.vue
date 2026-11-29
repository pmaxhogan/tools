<script setup lang="ts">
/**
 * Bespoke panel for the SVG optimizer: one or several SVG files in, a visual
 * before and after next to the byte counts, every SVGO switch as a labeled
 * toggle, and the optimized markup with "copy as" exports.
 *
 * All optimizing, preset logic and export formatting lives in
 * src/tools/svg-optimizer/optimize.ts; this file holds state and layout only.
 * Previews render through <img> with a data URL, so a script inside an SVG can
 * never run on this page.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { X } from "@lucide/vue";
import type { OptionSpec, ToolMeta } from "@/tools/types";
import {
  SVG_PRESETS,
  SVG_TOGGLES,
  activeRisks,
  decodeToggles,
  describeSaving,
  encodeToggles,
  matchingPreset,
  optimizeSvg,
  optimizedFileName,
  presetConfig,
  svgToCssBackground,
  svgToDataUri,
  svgToJsx,
  utf8Length,
  type SvgOutcome,
  type SvgPanelConfig,
  type SvgPresetId,
} from "@/tools/svg-optimizer/optimize";
import { readFragment, writeFragment } from "@/lib/fragment";
import { downloadText } from "@/lib/download";
import { formatBytes } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import CodePane from "../CodePane.vue";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";
import FileDrop from "../FileDrop.vue";
import OptionControl from "../OptionControl.vue";

const props = defineProps<{ meta: ToolMeta }>();

interface Item {
  id: number;
  name: string;
  source: string;
  outcome: SvgOutcome;
  gzipBefore: number | null;
  gzipAfter: number | null;
}

let nextId = 1;
const items = ref<Item[]>([]);
const selectedId = ref(0);
const config = ref<SvgPanelConfig>(presetConfig("balanced"));
const exampleActive = ref(false);
const background = ref("checker");
const zoom = ref(100);
const showAll = ref(false);
let mounted = false;
let settingsReady = false;
let settingsEdited = false;
let timer: ReturnType<typeof setTimeout> | undefined;

const selected = computed(() => items.value.find((item) => item.id === selectedId.value) ?? null);
const source = computed({
  get: () => selected.value?.source ?? "",
  set: (value: string) => {
    const item = selected.value;
    if (item) {
      item.source = value;
    } else if (value) {
      addItem("pasted.svg", value);
    }
  },
});

/* ---------------------------------------------------------------- */
/* optimizing                                                        */
/* ---------------------------------------------------------------- */

async function gzipSize(text: string): Promise<number | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
    return (await new Response(stream).arrayBuffer()).byteLength;
  } catch {
    return null;
  }
}

function emptyOutcome(text: string): SvgOutcome {
  return { ok: false, svg: "", beforeBytes: utf8Length(text), afterBytes: 0 };
}

function optimizeItem(item: Item): void {
  item.outcome = item.source.trim()
    ? optimizeSvg(item.source, config.value)
    : emptyOutcome(item.source);
  item.gzipBefore = null;
  item.gzipAfter = null;
  const { source: before } = item;
  const after = item.outcome.svg;
  if (!item.outcome.ok) return;
  void Promise.all([gzipSize(before), gzipSize(after)]).then(([a, b]) => {
    // Ignore a result that arrived after the text or the settings moved on.
    if (item.source !== before || item.outcome.svg !== after) return;
    item.gzipBefore = a;
    item.gzipAfter = b;
  });
}

function optimizeAll(): void {
  for (const item of items.value) optimizeItem(item);
}

function addItem(name: string, text: string): void {
  const item: Item = {
    id: nextId++,
    name,
    source: text,
    outcome: emptyOutcome(text),
    gzipBefore: null,
    gzipAfter: null,
  };
  items.value.push(item);
  selectedId.value = item.id;
  optimizeItem(items.value[items.value.length - 1]);
}

function removeItem(id: number): void {
  items.value = items.value.filter((item) => item.id !== id);
  if (selectedId.value === id) selectedId.value = items.value[0]?.id ?? 0;
  if (exampleActive.value) exampleActive.value = false;
}

function clearExample(): void {
  exampleActive.value = false;
  items.value = [];
  selectedId.value = 0;
}

async function onFiles(files: File[]): Promise<void> {
  if (exampleActive.value) clearExample();
  for (const file of files) addItem(file.name || "image.svg", await file.text());
}

function onFileLoaded(name: string): void {
  if (selected.value) selected.value.name = name;
}

/* ---------------------------------------------------------------- */
/* settings                                                          */
/* ---------------------------------------------------------------- */

const presetOptions = [
  ...(Object.keys(SVG_PRESETS) as SvgPresetId[]).map((id) => ({
    value: id as string,
    label: SVG_PRESETS[id].label,
  })),
];
const preset = computed(() => matchingPreset(config.value));
const presetValue = computed(() => preset.value ?? "custom");
const presetHint = computed(() =>
  preset.value
    ? SVG_PRESETS[preset.value].hint
    : "Custom mix. Pick a preset to go back to a known set.",
);

function choosePreset(id: string): void {
  if (!(id in SVG_PRESETS)) return;
  const next = presetConfig(id as SvgPresetId);
  config.value = { ...next, multipass: config.value.multipass, pretty: config.value.pretty };
}

const precisionSpec: OptionSpec = {
  kind: "slider",
  id: "svg-precision",
  label: "Decimal precision",
  default: 3,
  min: 0,
  max: 8,
  step: 1,
  hint: "Digits kept after the decimal point. Lower is smaller; too low distorts fine detail.",
};
const multipassSpec: OptionSpec = {
  kind: "boolean",
  id: "svg-multipass",
  label: "Multipass",
  default: true,
  hint: "Repeat until nothing shrinks further.",
};
const prettySpec: OptionSpec = {
  kind: "boolean",
  id: "svg-pretty",
  label: "Pretty print",
  default: false,
  hint: "Indent the output for reading. Larger file.",
};
const zoomSpec: OptionSpec = {
  kind: "slider",
  id: "svg-zoom",
  label: "Preview zoom",
  default: 100,
  min: 25,
  max: 400,
  step: 25,
  unit: "%",
};

const groups = computed(() => {
  const order = ["Cleanup", "Structure", "Shapes and paths", "Risky"] as const;
  return order.map((name) => ({
    name,
    toggles: SVG_TOGGLES.filter((toggle) => toggle.group === name),
  }));
});

function toggleSpec(toggle: (typeof SVG_TOGGLES)[number]): OptionSpec {
  return {
    kind: "boolean",
    id: `svg-toggle-${toggle.id}`,
    label: toggle.label,
    default: false,
    hint: toggle.hint,
  };
}

function isOn(id: string): boolean {
  return config.value.on.includes(id);
}

function setToggle(id: string, value: unknown): void {
  const on = config.value.on.filter((entry) => entry !== id);
  if (value === true) on.push(id);
  config.value = { ...config.value, on };
}

const risks = computed(() => activeRisks(config.value));

/* ---------------------------------------------------------------- */
/* fragment                                                          */
/* ---------------------------------------------------------------- */

function sync(): void {
  if (!mounted) return;
  // While the example shows, the settings still belong in the link (so a stale
  // fragment never lingers), but only once someone has actually changed one,
  // and the example text itself never does.
  if (exampleActive.value && !settingsEdited) return;
  const only = !exampleActive.value && items.value.length === 1 ? items.value[0] : null;
  const opts: Record<string, string> = {
    p: String(config.value.precision),
    mp: String(config.value.multipass),
    pretty: String(config.value.pretty),
  };
  if (preset.value) opts.preset = preset.value;
  else opts.t = encodeToggles(config.value.on);
  // writeFragment drops an input past its own size limit.
  writeFragment({ input: only?.source ?? "", opts });
}

function schedule(): void {
  clearTimeout(timer);
  timer = setTimeout(() => {
    optimizeAll();
    sync();
  }, 150);
}

watch(
  config,
  () => {
    if (settingsReady) settingsEdited = true;
    schedule();
  },
  { deep: true },
);
watch(source, (value) => {
  if (exampleActive.value && value !== exampleText) exampleActive.value = false;
  const item = selected.value;
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (item) optimizeItem(item);
    sync();
  }, 150);
});

const exampleText = (props.meta.examples ?? []).find((e) => e.input !== undefined)?.input ?? "";

function loadExample(): void {
  if (!exampleText) return;
  items.value = [];
  exampleActive.value = true;
  addItem("star.svg", exampleText);
}

// The example is optimized during setup so the server render already holds
// the previews and the wells; filling them after hydration shifted the page.
loadExample();

onMounted(() => {
  const frag = readFragment();
  const o = frag.opts;
  const next = presetConfig(
    o.preset && o.preset in SVG_PRESETS ? (o.preset as SvgPresetId) : "balanced",
  );
  if (o.t !== undefined) next.on = decodeToggles(o.t);
  // Links from before this panel carried the generic shell's five options.
  const legacyPrecision = o.precision ?? o.p;
  if (legacyPrecision !== undefined && Number.isFinite(Number(legacyPrecision))) {
    next.precision = Math.min(8, Math.max(0, Math.round(Number(legacyPrecision))));
  }
  const multipass = o.mp ?? o.multipass;
  if (multipass !== undefined) next.multipass = multipass === "true";
  if (o.pretty !== undefined) next.pretty = o.pretty === "true";
  if (o.keepViewBox === "false" && !next.on.includes("removeViewBox"))
    next.on.push("removeViewBox");
  if (o.removeIds === "true" && !next.on.includes("cleanupIds")) next.on.push("cleanupIds");
  config.value = next;

  if (frag.input) {
    exampleActive.value = false;
    items.value = [];
    addItem("shared.svg", frag.input);
  }
  mounted = true;
  // The restore above is not an edit: only later setting changes count.
  void nextTick(() => {
    settingsReady = true;
  });
});

onBeforeUnmount(() => {
  mounted = false;
  clearTimeout(timer);
});

/* ---------------------------------------------------------------- */
/* preview and output                                                */
/* ---------------------------------------------------------------- */

function previewUrl(svg: string): string {
  return svg.trim() ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}` : "";
}

const beforeUrl = computed(() => previewUrl(selected.value?.source ?? ""));
const afterUrl = computed(() => previewUrl(selected.value?.outcome.svg ?? ""));

const backgroundOptions = [
  { value: "checker", label: "Checker" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];
const backgroundClass = computed(() =>
  background.value === "light"
    ? "bg-white"
    : background.value === "dark"
      ? "bg-neutral-900"
      : "svg-checker",
);

const optimized = computed(() => selected.value?.outcome.svg ?? "");
const done = computed(() => items.value.filter((item) => item.outcome.ok));
const totals = computed(() => {
  const before = done.value.reduce((sum, item) => sum + item.outcome.beforeBytes, 0);
  const after = done.value.reduce((sum, item) => sum + item.outcome.afterBytes, 0);
  return { before, after };
});

function saving(item: Item): string {
  return item.outcome.ok
    ? describeSaving(item.outcome.beforeBytes, item.outcome.afterBytes)
    : "not optimized";
}

function downloadAll(): void {
  for (const item of done.value) {
    downloadText(item.outcome.svg, optimizedFileName(item.name), "image/svg+xml");
  }
}
</script>

<template>
  <div class="flex flex-col gap-4 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <FileDrop
      multiple
      compact
      accept=".svg,image/svg+xml"
      label="Drop SVG files here or click to choose"
      hint="Several at once is fine. Or paste markup into the Source box below."
      :paste="false"
      @files="onFiles"
    >
      <template #actions>
        <Button
          v-if="exampleText && !exampleActive"
          variant="outline"
          size="sm"
          @click="loadExample"
        >
          Load example
        </Button>
      </template>
    </FileDrop>

    <ul v-if="items.length > 1" class="flex flex-wrap gap-2" aria-label="Loaded files">
      <li
        v-for="item in items"
        :key="item.id"
        class="inline-flex max-w-full items-center gap-1 rounded-[8px] border p-1 text-xs shadow-[var(--sh-sm)]"
        :class="item.id === selectedId ? 'border-primary bg-[var(--accent-soft)]' : 'bg-card'"
      >
        <button
          type="button"
          class="min-w-0 truncate rounded-[6px] px-1.5 py-0.5 text-left font-medium outline-none hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50"
          :aria-pressed="item.id === selectedId"
          @click="selectedId = item.id"
        >
          {{ item.name }}
          <span class="font-normal text-muted-foreground">{{ saving(item) }}</span>
        </button>
        <button
          type="button"
          :aria-label="`Remove ${item.name}`"
          class="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          @click="removeItem(item.id)"
        >
          <X class="size-3.5" aria-hidden="true" />
        </button>
      </li>
    </ul>

    <!-- settings -->
    <section class="flex flex-col gap-3" aria-label="Optimization settings">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Segmented
          :model-value="presetValue"
          :options="presetOptions"
          label="Preset"
          wrap
          @update:model-value="choosePreset"
        />
        <p class="min-w-0 flex-1 basis-56 text-xs text-muted-foreground">{{ presetHint }}</p>
      </div>
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <OptionControl v-model="config.precision" :spec="precisionSpec" />
        <OptionControl v-model="config.multipass" :spec="multipassSpec" />
        <OptionControl v-model="config.pretty" :spec="prettySpec" />
      </div>
      <div>
        <Button
          variant="ghost"
          size="sm"
          class="-ml-2.5 text-muted-foreground"
          :aria-expanded="showAll"
          aria-controls="svg-all-toggles"
          @click="showAll = !showAll"
        >
          {{ showAll ? "Hide" : "Show" }} all {{ SVG_TOGGLES.length }} optimizations
        </Button>
        <div v-show="showAll" id="svg-all-toggles" class="mt-2 flex flex-col gap-4">
          <fieldset v-for="group in groups" :key="group.name" class="min-w-0">
            <legend
              class="mb-2 text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
            >
              {{ group.name }}
            </legend>
            <div class="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
              <OptionControl
                v-for="toggle in group.toggles"
                :key="toggle.id"
                :model-value="isOn(toggle.id)"
                :spec="toggleSpec(toggle)"
                @update:model-value="setToggle(toggle.id, $event)"
              />
            </div>
          </fieldset>
        </div>
      </div>
      <ErrorBanner
        v-if="risks.length"
        variant="warning"
        title="These settings can change how the image renders"
        :message="risks.map((r) => `${r.label}: ${r.risk}`).join(' ')"
        hint="Compare the two previews below before you use the result."
      />
    </section>

    <!-- preview -->
    <section v-if="selected" class="flex flex-col gap-3" aria-label="Before and after preview">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <Segmented v-model="background" :options="backgroundOptions" label="Preview background" />
        <div class="w-full sm:w-64"><OptionControl v-model="zoom" :spec="zoomSpec" /></div>
      </div>
      <div class="grid gap-3 sm:grid-cols-2">
        <figure
          v-for="side in [
            {
              key: 'before',
              title: 'Original',
              url: beforeUrl,
              bytes: selected.outcome.beforeBytes,
              gzip: selected.gzipBefore,
            },
            {
              key: 'after',
              title: 'Optimized',
              url: afterUrl,
              bytes: selected.outcome.afterBytes,
              gzip: selected.gzipAfter,
            },
          ]"
          :key="side.key"
          class="min-w-0 rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
        >
          <figcaption class="flex flex-wrap items-baseline justify-between gap-2 px-3 pt-2">
            <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">{{
              side.title
            }}</span>
            <span v-if="side.url" class="font-mono text-xs tabular-nums text-muted-foreground">
              {{ formatBytes(side.bytes) }}
              <template v-if="side.gzip !== null"> ({{ formatBytes(side.gzip) }} gzipped)</template>
            </span>
          </figcaption>
          <div class="m-3 h-56 overflow-auto rounded-[8px] border" :class="backgroundClass">
            <div class="grid min-h-full min-w-full place-items-center p-3">
              <img
                v-if="side.url"
                :src="side.url"
                :alt="`${side.title} rendering of ${selected.name}`"
                class="max-w-none"
                :style="{ width: `${zoom * 1.6}px`, height: 'auto' }"
              />
              <span v-else class="text-xs text-muted-foreground">Nothing to show yet.</span>
            </div>
          </div>
        </figure>
      </div>
      <p v-if="selected.outcome.ok" class="text-sm" role="status" aria-live="polite">
        <span class="font-semibold tabular-nums">{{
          describeSaving(selected.outcome.beforeBytes, selected.outcome.afterBytes)
        }}</span>
        <span class="text-muted-foreground">
          : {{ formatBytes(selected.outcome.beforeBytes) }} to
          {{ formatBytes(selected.outcome.afterBytes)
          }}<template v-if="done.length > 1"
            >. All {{ done.length }} files: {{ formatBytes(totals.before) }} to
            {{ formatBytes(totals.after) }} ({{
              describeSaving(totals.before, totals.after)
            }})</template
          >.
        </span>
      </p>
    </section>

    <ErrorBanner
      v-if="selected && selected.source.trim() && !selected.outcome.ok && selected.outcome.error"
      :message="selected.outcome.error"
      hint="Check for unclosed tags or a missing xmlns attribute, and make sure the text starts with an <svg> tag."
    />

    <!-- code -->
    <div class="grid gap-4 lg:grid-cols-2">
      <CodePane
        v-model="source"
        label="Source"
        placeholder="Paste SVG markup here, or drop an .svg file..."
        accept=".svg,image/svg+xml"
        :example-active="exampleActive"
        @clear-example="clearExample"
        @file-loaded="onFileLoaded"
      />
      <CodePane
        :model-value="optimized"
        label="Optimized SVG"
        readonly
        wrap-default
        placeholder="The optimized markup appears here."
        :filename="optimizedFileName(selected?.name ?? '')"
        mime="image/svg+xml"
      />
    </div>

    <div v-if="optimized" class="flex flex-wrap items-center gap-2">
      <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
        >Copy as</span
      >
      <CopyButton
        variant="outline"
        label="Data URI"
        :get-text="() => svgToDataUri(optimized)"
        toast-title="Data URI copied"
      />
      <CopyButton
        variant="outline"
        label="CSS background"
        :get-text="() => svgToCssBackground(optimized)"
        toast-title="CSS copied"
      />
      <CopyButton
        variant="outline"
        label="JSX"
        :get-text="() => svgToJsx(optimized)"
        toast-title="JSX copied"
      />
      <Button v-if="done.length > 1" variant="outline" size="sm" @click="downloadAll">
        Download all {{ done.length }} files
      </Button>
    </div>
  </div>
</template>

<style scoped>
/* A neutral checkerboard so transparent areas of the image are visible. */
.svg-checker {
  background-color: #fff;
  background-image:
    linear-gradient(45deg, #d9d9d9 25%, transparent 25%, transparent 75%, #d9d9d9 75%),
    linear-gradient(45deg, #d9d9d9 25%, transparent 25%, transparent 75%, #d9d9d9 75%);
  background-position:
    0 0,
    8px 8px;
  background-size: 16px 16px;
}
</style>

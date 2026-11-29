<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { Download, ImageIcon, Link2, Lock, LockOpen } from "lucide-vue-next";
import { ToolError, type ToolMeta } from "@/tools/types";
import {
  SIZE_PRESETS,
  apiQuery,
  autoFontSize,
  fitFontSize,
  lockedHeight,
  lockedWidth,
  normalizeHex,
  run,
  type PlaceholderOpts,
} from "@/tools/placeholder-image/index";
import { readFragment, writeFragment } from "@/lib/fragment";
import { downloadBlob, downloadText } from "@/lib/download";
import { formatBytes } from "@/lib/format";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";

/**
 * Bespoke panel for the placeholder image generator: the image itself, live,
 * with size presets, color pickers, and every way to take it away (file,
 * clipboard image, data URI, img tag, CSS, API URL).
 *
 * The SVG and every derived string come from run() in
 * src/tools/placeholder-image/index.ts. The only work done here is rasterizing
 * that SVG onto a canvas for PNG, JPEG and WebP, which needs the DOM.
 */
defineProps<{ meta: ToolMeta }>();

type Format = "png" | "jpeg" | "webp" | "svg";

const FORMATS: { value: Format; label: string }[] = [
  { value: "png", label: "PNG" },
  { value: "jpeg", label: "JPEG" },
  { value: "webp", label: "WebP" },
  { value: "svg", label: "SVG" },
];

const MIME: Record<Format, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
};

const DEFAULTS = {
  width: 600,
  height: 400,
  background: "#e2e8f0",
  foreground: "#64748b",
  label: "",
  /** 0 means fit the label to the image automatically. */
  fontSize: 0,
};

const width = ref(DEFAULTS.width);
const height = ref(DEFAULTS.height);
const background = ref(DEFAULTS.background);
const foreground = ref(DEFAULTS.foreground);
const label = ref(DEFAULTS.label);
const autoFit = ref(true);
const fontSize = ref(40);
const format = ref<Format>("png");
const locked = ref(false);
let ratio = DEFAULTS.width / DEFAULTS.height;

const ready = ref(false);
const origin = ref("");

function clampSize(n: number, fallback: number): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.min(4000, Math.max(1, Math.round(n)));
}

/** The text actually drawn, so auto-fit can measure it. */
const shownLabel = computed(() => label.value.trim() || `${width.value}x${height.value}`);

const effectiveFontSize = computed(() =>
  autoFit.value
    ? fitFontSize(width.value, height.value, shownLabel.value)
    : Math.min(1000, Math.max(1, Math.round(fontSize.value) || 1)),
);

const opts = computed<PlaceholderOpts>(() => ({
  width: width.value,
  height: height.value,
  background: background.value,
  foreground: foreground.value,
  label: label.value,
  // Leave the size out while it equals the plain automatic one, so the API
  // URL stays short for the common case.
  fontSize:
    effectiveFontSize.value === autoFontSize(width.value, height.value)
      ? 0
      : effectiveFontSize.value,
}));

const result = computed(() => {
  try {
    return { out: run(undefined, opts.value), error: null };
  } catch (e) {
    return {
      out: null,
      error:
        e instanceof ToolError
          ? { message: e.message, fix: e.fix }
          : { message: e instanceof Error ? e.message : "Could not build the image." },
    };
  }
});

/**
 * The last image that built. A hex color passes through invalid states while
 * it is being typed ("#e", "#e2"), and swapping the preview for an error on
 * each keystroke would jump the page, so the preview and the copy rows keep
 * showing this until the settings are valid again.
 */
const lastOut = shallowRef<Record<string, string> | null>(null);
watch(
  result,
  (r) => {
    if (r.out) lastOut.value = r.out;
  },
  { immediate: true },
);

const svg = computed(() => lastOut.value?.["SVG markup"] ?? "");
const dataUri = computed(() => lastOut.value?.["Data URI"] ?? "");
const imgTag = computed(() => lastOut.value?.["HTML img tag"] ?? "");
const cssBackground = computed(() => lastOut.value?.["CSS background"] ?? "");
const apiUrl = computed(() => `${origin.value}${apiQuery(opts.value)}`);

/** Native color inputs only accept 6 digit hex; anything else shows black. */
const backgroundPicker = computed(() => normalizeHex(background.value) ?? "#000000");
const foregroundPicker = computed(() => normalizeHex(foreground.value) ?? "#000000");

const activePreset = computed(
  () => SIZE_PRESETS.find((p) => p.width === width.value && p.height === height.value)?.label,
);

/* ---------------------------------------------------------------- */
/* size                                                              */
/* ---------------------------------------------------------------- */

function setWidth(event: Event): void {
  const el = event.target as HTMLInputElement;
  width.value = clampSize(Number(el.value), width.value);
  if (locked.value) height.value = lockedHeight(width.value, ratio);
  el.value = String(width.value);
}

/**
 * Follows typing while the box holds a usable size, without rewriting the box
 * (that is left to the change handlers above and below, on blur or Enter).
 */
function liveSize(which: "width" | "height", event: Event): void {
  const n = Number((event.target as HTMLInputElement).value);
  if (!Number.isInteger(n) || n < 1 || n > 4000) return;
  if (which === "width") {
    width.value = n;
    if (locked.value) height.value = lockedHeight(n, ratio);
  } else {
    height.value = n;
    if (locked.value) width.value = lockedWidth(n, ratio);
  }
}

function setHeight(event: Event): void {
  const el = event.target as HTMLInputElement;
  height.value = clampSize(Number(el.value), height.value);
  if (locked.value) width.value = lockedWidth(height.value, ratio);
  el.value = String(height.value);
}

function toggleLock(): void {
  locked.value = !locked.value;
  if (locked.value) ratio = width.value / height.value;
}

function applyPreset(preset: { width: number; height: number }): void {
  width.value = preset.width;
  height.value = preset.height;
  ratio = preset.width / preset.height;
}

function swapSize(): void {
  const w = width.value;
  width.value = height.value;
  height.value = w;
  ratio = width.value / height.value;
}

function swapColors(): void {
  const bg = background.value;
  background.value = foreground.value;
  foreground.value = bg;
}

function setFontSize(value: number[] | undefined): void {
  const first = value?.[0];
  if (first !== undefined) fontSize.value = first;
}

watch(autoFit, (on) => {
  // Start manual sizing from what auto-fit was showing, not from a stale value.
  // Not while a link is being restored: that would overwrite the size it carries.
  if (!on && ready.value) fontSize.value = fitFontSize(width.value, height.value, shownLabel.value);
});

/* ---------------------------------------------------------------- */
/* raster export                                                     */
/* ---------------------------------------------------------------- */

const rasterSize = ref("");
let sizeRun = 0;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The browser could not render the image."));
    img.src = src;
  });
}

async function rasterize(type: Exclude<Format, "svg">): Promise<Blob> {
  const img = await loadImage(dataUri.value);
  const canvas = document.createElement("canvas");
  canvas.width = width.value;
  canvas.height = height.value;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser could not create a canvas of that size.");
  ctx.drawImage(img, 0, 0, width.value, height.value);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("The image could not be encoded."))),
      MIME[type],
      0.92,
    );
  });
}

async function toBlob(type: Format): Promise<Blob> {
  if (type === "svg") return new Blob([svg.value], { type: MIME.svg });
  return rasterize(type);
}

const filename = computed(
  () =>
    `placeholder-${width.value}x${height.value}.${format.value === "jpeg" ? "jpg" : format.value}`,
);

async function download(): Promise<void> {
  if (!svg.value) return;
  try {
    if (format.value === "svg") downloadText(svg.value, filename.value, MIME.svg);
    else downloadBlob(await rasterize(format.value), filename.value);
  } catch (e) {
    toast({
      title: "Download failed",
      description: `${e instanceof Error ? e.message : "The image could not be made."} Try a smaller size or the SVG format.`,
      variant: "error",
    });
  }
}

const canCopyImage = ref(false);

async function copyImage(): Promise<void> {
  if (!svg.value) return;
  try {
    // The clipboard only reliably takes PNG, whatever format is selected.
    const blob = rasterize("png");
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    toast({ title: "Image copied", description: "Copied as a PNG." });
  } catch {
    toast({
      title: "Copy failed",
      description: "This browser blocked copying an image. Use Download instead.",
      variant: "error",
    });
  }
}

const MEASURE_MAX_PIXELS = 2_100_000;

/** Reports the encoded file size for the chosen format, debounced with the rest. */
async function measure(): Promise<void> {
  const id = ++sizeRun;
  // Encoding a very large canvas just to print its byte size janks the page
  // on every slider step, so big raster sizes go unmeasured.
  const tooBig = format.value !== "svg" && width.value * height.value > MEASURE_MAX_PIXELS;
  if (!svg.value || tooBig) {
    rasterSize.value = "";
    return;
  }
  try {
    const blob = await toBlob(format.value);
    if (id === sizeRun) rasterSize.value = formatBytes(blob.size);
  } catch {
    if (id === sizeRun) rasterSize.value = "";
  }
}

/* ---------------------------------------------------------------- */
/* fragment                                                          */
/* ---------------------------------------------------------------- */

function syncFragment(): void {
  const o: Record<string, string> = {};
  if (width.value !== DEFAULTS.width) o.width = String(width.value);
  if (height.value !== DEFAULTS.height) o.height = String(height.value);
  if (background.value !== DEFAULTS.background) o.background = background.value;
  if (foreground.value !== DEFAULTS.foreground) o.foreground = foreground.value;
  if (label.value) o.label = label.value;
  if (!autoFit.value) o.fontSize = String(effectiveFontSize.value);
  if (format.value !== "png") o.format = format.value;
  writeFragment({ opts: o });
}

function loadFragment(): void {
  const raw = readFragment().opts;
  if (raw.width !== undefined) width.value = clampSize(Number(raw.width), DEFAULTS.width);
  if (raw.height !== undefined) height.value = clampSize(Number(raw.height), DEFAULTS.height);
  if (raw.background) background.value = raw.background;
  if (raw.foreground) foreground.value = raw.foreground;
  if (raw.label) label.value = raw.label;
  const size = Number(raw.fontSize);
  if (Number.isFinite(size) && size > 0) {
    autoFit.value = false;
    fontSize.value = Math.min(1000, Math.round(size));
  }
  if (raw.format && FORMATS.some((f) => f.value === raw.format))
    format.value = raw.format as Format;
  ratio = width.value / height.value;
}

let debounce: ReturnType<typeof setTimeout> | undefined;

onMounted(() => {
  origin.value = window.location.origin;
  canCopyImage.value =
    typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";
  loadFragment();
  // After the watchers queued by loadFragment have run, so restoring a link
  // neither rewrites the address bar nor trips the auto-fit watcher.
  void nextTick(() => {
    ready.value = true;
    void measure();
  });
});

watch([width, height, background, foreground, label, autoFit, fontSize, format], () => {
  if (!ready.value) return;
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    syncFragment();
    void measure();
  }, 200);
});

onBeforeUnmount(() => {
  clearTimeout(debounce);
  sizeRun++;
});

const outputs = computed(() => [
  { label: "Data URI", value: dataUri.value },
  { label: "HTML img tag", value: imgTag.value },
  { label: "CSS background", value: cssBackground.value },
  { label: "SVG markup", value: svg.value },
]);
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <div class="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <!-- controls -->
      <div class="flex min-w-0 flex-col gap-4">
        <fieldset class="flex flex-col gap-2">
          <legend class="mb-2 text-xs text-muted-foreground">Size in pixels</legend>
          <div class="flex items-end gap-2">
            <div class="flex min-w-0 flex-1 flex-col gap-1.5">
              <Label for="ph-width" class="text-xs text-muted-foreground">Width</Label>
              <Input
                id="ph-width"
                type="number"
                inputmode="numeric"
                min="1"
                max="4000"
                :value="width"
                class="font-mono tabular-nums"
                @input="(e: Event) => liveSize('width', e)"
                @change="setWidth"
              />
            </div>
            <Button
              variant="outline"
              size="icon"
              :aria-pressed="locked"
              :aria-label="locked ? 'Unlock aspect ratio' : 'Lock aspect ratio'"
              :title="locked ? 'Aspect ratio locked' : 'Lock aspect ratio'"
              @click="toggleLock"
            >
              <Lock v-if="locked" class="size-4 text-primary" aria-hidden="true" />
              <LockOpen v-else class="size-4" aria-hidden="true" />
            </Button>
            <div class="flex min-w-0 flex-1 flex-col gap-1.5">
              <Label for="ph-height" class="text-xs text-muted-foreground">Height</Label>
              <Input
                id="ph-height"
                type="number"
                inputmode="numeric"
                min="1"
                max="4000"
                :value="height"
                class="font-mono tabular-nums"
                @input="(e: Event) => liveSize('height', e)"
                @change="setHeight"
              />
            </div>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <Button
              v-for="preset in SIZE_PRESETS"
              :key="preset.label"
              :variant="activePreset === preset.label ? 'secondary' : 'outline'"
              size="sm"
              :aria-pressed="activePreset === preset.label"
              :title="`${preset.width} by ${preset.height}`"
              @click="applyPreset(preset)"
            >
              {{ preset.label }}
            </Button>
            <Button variant="ghost" size="sm" @click="swapSize">Swap</Button>
          </div>
        </fieldset>

        <fieldset class="flex flex-col gap-2">
          <legend class="mb-2 text-xs text-muted-foreground">Colors</legend>
          <div class="grid grid-cols-2 gap-3">
            <div class="flex min-w-0 flex-col gap-1.5">
              <Label for="ph-bg" class="text-xs text-muted-foreground">Background</Label>
              <div class="flex gap-2">
                <input
                  type="color"
                  :value="backgroundPicker"
                  aria-label="Pick background color"
                  class="h-9 w-10 shrink-0 cursor-pointer rounded-[8px] border bg-transparent p-0.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  @input="(e: Event) => (background = (e.target as HTMLInputElement).value)"
                />
                <Input
                  id="ph-bg"
                  v-model="background"
                  class="min-w-0 font-mono"
                  spellcheck="false"
                  autocomplete="off"
                  placeholder="#e2e8f0"
                />
              </div>
            </div>
            <div class="flex min-w-0 flex-col gap-1.5">
              <Label for="ph-fg" class="text-xs text-muted-foreground">Text color</Label>
              <div class="flex gap-2">
                <input
                  type="color"
                  :value="foregroundPicker"
                  aria-label="Pick text color"
                  class="h-9 w-10 shrink-0 cursor-pointer rounded-[8px] border bg-transparent p-0.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  @input="(e: Event) => (foreground = (e.target as HTMLInputElement).value)"
                />
                <Input
                  id="ph-fg"
                  v-model="foreground"
                  class="min-w-0 font-mono"
                  spellcheck="false"
                  autocomplete="off"
                  placeholder="#64748b"
                />
              </div>
            </div>
          </div>
          <Button variant="ghost" size="sm" class="self-start" @click="swapColors">
            Swap colors
          </Button>
        </fieldset>

        <div class="flex flex-col gap-1.5">
          <Label for="ph-label" class="text-xs text-muted-foreground">Label</Label>
          <Input
            id="ph-label"
            v-model="label"
            autocomplete="off"
            :placeholder="`Blank shows ${width} by ${height}`"
          />
        </div>

        <div class="flex flex-col gap-2">
          <div class="flex items-center gap-2">
            <Switch id="ph-autofit" v-model="autoFit" />
            <Label for="ph-autofit" class="cursor-pointer text-sm"
              >Fit the text size to the image</Label
            >
          </div>
          <div v-if="!autoFit" class="flex items-center gap-3">
            <Slider
              :model-value="[fontSize]"
              :min="6"
              :max="Math.max(48, Math.min(1000, Math.round(Math.min(width, height) * 0.8)))"
              :step="1"
              aria-label="Text size in pixels"
              class="min-w-0 flex-1"
              @update:model-value="setFontSize"
            />
            <span class="w-14 shrink-0 text-right font-mono text-sm tabular-nums"
              >{{ effectiveFontSize }}px</span
            >
          </div>
        </div>
      </div>

      <!-- preview and export -->
      <div class="flex min-w-0 flex-col gap-3">
        <ErrorBanner v-if="result.error" :message="result.error.message" :hint="result.error.fix" />
        <div
          v-if="svg"
          class="grid min-h-48 place-items-center overflow-hidden rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]"
        >
          <img
            :src="dataUri"
            :width="width"
            :height="height"
            :alt="`Placeholder preview: ${shownLabel}`"
            class="h-auto max-h-80 w-auto max-w-full rounded-[4px] shadow-[var(--sh-sm)]"
            data-testid="placeholder-preview"
          />
        </div>

        <div class="flex flex-wrap items-end gap-3">
          <div class="flex flex-col gap-1.5">
            <span id="ph-format-label" class="text-xs text-muted-foreground">File format</span>
            <Segmented
              :model-value="format"
              :options="FORMATS"
              aria-labelledby="ph-format-label"
              @update:model-value="(value: string) => (format = value as Format)"
            />
          </div>
          <span v-if="rasterSize" class="pb-1.5 text-xs text-muted-foreground tabular-nums">
            {{ width }} x {{ height }}, {{ rasterSize }}
          </span>
        </div>

        <div class="flex flex-wrap gap-2">
          <Button :disabled="!svg" @click="download">
            <Download class="size-4" aria-hidden="true" />
            Download {{ FORMATS.find((f) => f.value === format)?.label }}
          </Button>
          <Button v-if="canCopyImage" variant="outline" :disabled="!svg" @click="copyImage">
            <ImageIcon class="size-4" aria-hidden="true" />
            Copy image
          </Button>
        </div>
      </div>
    </div>

    <!-- text outputs -->
    <div v-if="svg" class="flex flex-col gap-2">
      <div
        v-for="row in outputs"
        :key="row.label"
        class="flex items-center gap-3 rounded-[10px] bg-secondary px-3 py-2 shadow-[var(--sh-inset)]"
      >
        <span class="w-28 shrink-0 text-xs font-medium text-muted-foreground">{{ row.label }}</span>
        <code class="min-w-0 flex-1 truncate font-mono text-xs">{{ row.value }}</code>
        <CopyButton :text="row.value" :aria-label="`Copy ${row.label}`" />
      </div>
      <div
        class="flex items-center gap-3 rounded-[10px] bg-secondary px-3 py-2 shadow-[var(--sh-inset)]"
      >
        <span
          class="flex w-28 shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground"
        >
          <Link2 class="size-3.5" aria-hidden="true" />
          API URL
        </span>
        <code class="min-w-0 flex-1 truncate font-mono text-xs">{{ apiUrl }}</code>
        <CopyButton :text="apiUrl" aria-label="Copy API URL" />
      </div>
      <p class="text-xs text-muted-foreground">
        The API URL returns the same SVG, data URI, img tag and CSS as JSON, for scripts and curl.
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Bespoke panel for the GIF Toolbox.
 *
 * All the shared machinery (drop zone, the one time media engine download,
 * progress, cancel, log tail, output previews and downloads) belongs to
 * MediaShell. This panel only does two things: show the controls for the
 * chosen operation, and turn those controls into an ffmpeg command through the
 * pure planners in `src/tools/gif-editor`.
 *
 * `buildArgs` is a pure function of the build context, so the option values it
 * reads come from `ctx.opts` rather than from this component's closure. That
 * keeps the panel honest about the MediaShell contract.
 *
 * Crop is the one operation with a preview of the source. MediaShell's `files`
 * event carries the File, so the panel shows the GIF and lays a rectangle with
 * eight handles over it. The rectangle lives in `opts` in source pixels; the
 * pointer and keyboard handlers only measure a distance and hand it to the pure
 * `dragCrop` in the logic layer, which does all the clamping.
 *
 * One limitation worth knowing, and it is deliberate:
 *
 *  - Captioning is off. drawtext needs a TrueType or OpenType font inside the
 *    ffmpeg filesystem, this site ships only woff2 fonts, and MediaShell writes
 *    the selected files and nothing else. The planner refuses with that reason
 *    rather than sending a command that would fail in the worker.
 */
import { computed, onUnmounted, reactive, ref } from "vue";
import type { SelectOptionSpec, ToolMeta } from "@/tools/types";
import { getLogTail, type MediaBuildContext, type MediaBuildResult } from "@/lib/ffmpeg";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import MediaShell from "../MediaShell.vue";
import {
  buildCaption,
  buildCrop,
  buildOptimize,
  buildResize,
  buildReverse,
  buildSpeed,
  buildSplit,
  CROP_HANDLES,
  defaultCrop,
  dragCrop,
  fitCrop,
  parseGifInfo,
  type CropHandle,
  type CropRect,
  type GifOperation,
  type GifOptions,
} from "@/tools/gif-editor/index";

defineProps<{ meta: ToolMeta }>();

/* ---------------------------------------------------------------- */
/* options                                                           */
/* ---------------------------------------------------------------- */

const opts = reactive<GifOptions>({
  operation: "resize",
  width: 480,
  cropX: 0,
  cropY: 0,
  cropW: 320,
  cropH: 240,
  fps: 15,
  colors: 128,
  factor: 2,
  speedFps: 0,
  text: "",
  position: "bottom",
  fontSize: 32,
  everyNth: 1,
  frames: 8,
});

/** What the last successful run reported about the file it read. */
const sourceInfo = ref<string | null>(null);

const operationSpec: SelectOptionSpec = {
  kind: "select",
  id: "gif-operation",
  label: "Operation",
  default: "resize",
  options: [
    {
      value: "resize",
      label: "Resize",
      synonyms: ["shrink", "scale", "dimensions", "width", "make smaller"],
    },
    { value: "crop", label: "Crop", synonyms: ["trim", "cut", "rectangle", "clip", "cut edges"] },
    {
      value: "optimize",
      label: "Optimize",
      synonyms: ["compress", "smaller", "reduce size", "optimise", "shrink file"],
    },
    {
      value: "reverse",
      label: "Reverse",
      synonyms: ["backwards", "play backwards", "flip time", "rewind"],
    },
    {
      value: "speed",
      label: "Change speed",
      synonyms: ["faster", "slower", "playback rate", "timing", "speed up", "slow down"],
    },
    {
      value: "caption",
      label: "Caption",
      synonyms: ["text", "label", "add text", "subtitle", "meme text"],
    },
    {
      value: "split",
      label: "Split into frames",
      synonyms: ["frames", "extract", "export frames", "png frames", "individual frames"],
    },
  ],
};

const RUN_LABELS: Record<GifOperation, string> = {
  resize: "Resize GIF",
  crop: "Crop GIF",
  optimize: "Optimize GIF",
  reverse: "Reverse GIF",
  speed: "Change speed",
  caption: "Add caption",
  split: "Export frames",
};

const operation = computed<GifOperation>(() => opts.operation ?? "resize");
const runLabel = computed(() => RUN_LABELS[operation.value] ?? "Run");
/**
 * Captioning is off pending a font (see the module doc). The run button is the
 * single source of truth for that: it goes disabled the moment caption mode is
 * picked, so buildArgs (and buildCaption's own refusal) never runs and never
 * gets a chance to complain about the disabled text field instead.
 */
const captionUnavailable = computed(() => operation.value === "caption");

/* ---------------------------------------------------------------- */
/* visual crop                                                       */
/* ---------------------------------------------------------------- */

/** Object URL of the selected GIF, shown under the crop rectangle. */
const sourceUrl = ref<string | null>(null);
/** Pixel size of the selected GIF, known once the preview has decoded it. */
const frame = ref<{ w: number; h: number } | null>(null);
/** Set when the browser could not decode the selected file as an image. */
const previewFailed = ref(false);
const cropSurface = ref<HTMLElement>();

const cropRect = computed<CropRect | null>(() => {
  const f = frame.value;
  if (!f) return null;
  return fitCrop(
    { x: Number(opts.cropX), y: Number(opts.cropY), w: Number(opts.cropW), h: Number(opts.cropH) },
    f.w,
    f.h,
  );
});

/** The rectangle as percentages of the frame, which is how the overlay is placed. */
const cropStyle = computed(() => {
  const f = frame.value;
  const r = cropRect.value;
  if (!f || !r) return {};
  return {
    left: `${(r.x / f.w) * 100}%`,
    top: `${(r.y / f.h) * 100}%`,
    width: `${(r.w / f.w) * 100}%`,
    height: `${(r.h / f.h) * 100}%`,
  };
});

/**
 * Crop cannot run until the frame size is known: the rectangle in `opts` is
 * only a placeholder before that, and could be larger than the GIF.
 */
const cropNotReady = computed(() => operation.value === "crop" && !frame.value);

function setCrop(rect: CropRect) {
  opts.cropX = rect.x;
  opts.cropY = rect.y;
  opts.cropW = rect.w;
  opts.cropH = rect.h;
}

function resetCrop() {
  const f = frame.value;
  if (f) setCrop(defaultCrop(f.w, f.h));
}

function onPreviewLoad(e: Event) {
  // The preview is unmounted when another operation is picked and mounted again
  // on the way back. The size is kept across that, so a rectangle the visitor
  // already placed is not thrown away by the second load.
  if (frame.value) return;
  const img = e.target as HTMLImageElement;
  if (!img.naturalWidth || !img.naturalHeight) return;
  frame.value = { w: img.naturalWidth, h: img.naturalHeight };
  resetCrop();
}

function onPreviewError() {
  frame.value = null;
  previewFailed.value = true;
}

interface CropDrag {
  handle: CropHandle;
  pointerId: number;
  start: CropRect;
  clientX: number;
  clientY: number;
  /** Source pixels per CSS pixel, per axis, at the moment the drag began. */
  scaleX: number;
  scaleY: number;
}
let cropDrag: CropDrag | null = null;

function onCropPointerDown(e: PointerEvent, handle: CropHandle) {
  const f = frame.value;
  const r = cropRect.value;
  const surface = cropSurface.value;
  if (!f || !r || !surface || e.button !== 0) return;
  const box = surface.getBoundingClientRect();
  if (!box.width || !box.height) return;
  e.preventDefault();
  const target = e.currentTarget as HTMLElement;
  target.setPointerCapture(e.pointerId);
  target.focus({ preventScroll: true });
  cropDrag = {
    handle,
    pointerId: e.pointerId,
    start: r,
    clientX: e.clientX,
    clientY: e.clientY,
    scaleX: f.w / box.width,
    scaleY: f.h / box.height,
  };
}

function onCropPointerMove(e: PointerEvent) {
  const d = cropDrag;
  const f = frame.value;
  if (!d || !f || e.pointerId !== d.pointerId) return;
  setCrop(
    dragCrop(
      d.start,
      d.handle,
      (e.clientX - d.clientX) * d.scaleX,
      (e.clientY - d.clientY) * d.scaleY,
      f.w,
      f.h,
    ),
  );
}

function onCropPointerUp(e: PointerEvent) {
  if (cropDrag && e.pointerId === cropDrag.pointerId) cropDrag = null;
}

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Arrow keys nudge the focused handle by one pixel, or ten with Shift held. */
function onCropKeydown(e: KeyboardEvent, handle: CropHandle) {
  const dir = ARROWS[e.key];
  const f = frame.value;
  const r = cropRect.value;
  if (!dir || !f || !r) return;
  e.preventDefault();
  const step = e.shiftKey ? 10 : 1;
  setCrop(dragCrop(r, handle, dir[0] * step, dir[1] * step, f.w, f.h));
}

const HANDLE_LABELS: Record<(typeof CROP_HANDLES)[number], string> = {
  nw: "Top left corner",
  n: "Top edge",
  ne: "Top right corner",
  e: "Right edge",
  se: "Bottom right corner",
  s: "Bottom edge",
  sw: "Bottom left corner",
  w: "Left edge",
};

/** Where each handle sits on the rectangle, and the cursor it shows. */
const HANDLE_CLASSES: Record<(typeof CROP_HANDLES)[number], string> = {
  nw: "left-0 top-0 cursor-nwse-resize",
  n: "left-1/2 top-0 cursor-ns-resize",
  ne: "left-full top-0 cursor-nesw-resize",
  e: "left-full top-1/2 cursor-ew-resize",
  se: "left-full top-full cursor-nwse-resize",
  s: "left-1/2 top-full cursor-ns-resize",
  sw: "left-0 top-full cursor-nesw-resize",
  w: "left-0 top-1/2 cursor-ew-resize",
};

function releaseSource() {
  if (sourceUrl.value) URL.revokeObjectURL(sourceUrl.value);
  sourceUrl.value = null;
  frame.value = null;
  previewFailed.value = false;
  cropDrag = null;
}

onUnmounted(releaseSource);

/** Number inputs hand back strings, and an empty field should not become NaN. */
function setNumber(key: keyof GifOptions, value: unknown, fallback: number) {
  const n = Number(typeof value === "string" ? value.trim() : value);
  const fields = opts as Record<string, unknown>;
  fields[key] = Number.isFinite(n) ? n : fallback;
}

/* ---------------------------------------------------------------- */
/* planning                                                          */
/* ---------------------------------------------------------------- */

function buildArgs(ctx: MediaBuildContext): MediaBuildResult {
  const o = ctx.opts as GifOptions;
  const inputName = ctx.inputName;

  switch (o.operation ?? "resize") {
    case "resize":
      return buildResize({ inputName, width: Number(o.width) });
    case "crop":
      return buildCrop({
        inputName,
        x: Number(o.cropX),
        y: Number(o.cropY),
        w: Number(o.cropW),
        h: Number(o.cropH),
      });
    case "optimize":
      return buildOptimize({ inputName, fps: Number(o.fps), colors: Number(o.colors) });
    case "reverse":
      return buildReverse({ inputName });
    case "speed":
      return buildSpeed({
        inputName,
        factor: Number(o.factor),
        fps: Number(o.speedFps) > 0 ? Number(o.speedFps) : undefined,
      });
    case "caption":
      // No font file is passed, so this always refuses with the reason.
      return buildCaption({
        inputName,
        text: String(o.text ?? ""),
        position: o.position ?? "bottom",
        fontSize: Number(o.fontSize),
      });
    case "split":
      return buildSplit({
        inputName,
        everyNth: Number(o.everyNth),
        frames: Number(o.frames),
      });
    default:
      return {
        error: "Pick an operation first.",
        fix: "Choose resize, crop, optimize, reverse, speed or split.",
      };
  }
}

/**
 * ffmpeg prints what it read in its log, so a finished run is the one moment
 * this panel can tell the visitor how big the GIF is and how many frames it
 * has. That frame count is exactly what the split control needs.
 */
function onComplete() {
  const info = parseGifInfo(getLogTail(200).join("\n"));
  if (!info) {
    sourceInfo.value = null;
    return;
  }
  const parts = [`${info.width} x ${info.height} px`];
  if (info.fps !== null) parts.push(`${info.fps} fps`);
  if (info.frames !== null) {
    parts.push(`${info.frames} ${info.frames === 1 ? "frame" : "frames"} written`);
    // One frame means the source was a still image (or a one frame GIF), which
    // is worth saying: the result is a GIF that does not move.
    if (info.frames === 1) parts.push("the input was a still image, so the result has one frame");
  }
  sourceInfo.value = parts.join(", ");
}

function onFiles(files: { name: string; size: number; file: File }[]) {
  sourceInfo.value = null;
  releaseSource();
  const first = files[0];
  if (first) sourceUrl.value = URL.createObjectURL(first.file);
}
</script>

<template>
  <MediaShell
    :meta="meta"
    accept="image/gif"
    :opts="opts"
    :build-args="buildArgs"
    :run-label="runLabel"
    :run-disabled="captionUnavailable || cropNotReady"
    input-label="GIF"
    hint="Drop a .gif here or pick one to get started. Everything runs in this tab: your files and inputs never leave your device."
    @complete="onComplete"
    @files="onFiles"
  >
    <template #options>
      <div class="flex flex-col gap-3 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]">
        <div class="flex w-56 max-w-full flex-col gap-1.5">
          <Label for="gif-operation" class="text-xs text-muted-foreground">Operation</Label>
          <SearchableSelect
            id="gif-operation"
            :spec="operationSpec"
            :model-value="operation"
            @update:model-value="(v) => (opts.operation = String(v) as GifOperation)"
          />
        </div>

        <!-- Resize -->
        <div v-if="operation === 'resize'" class="flex w-32 flex-col gap-1.5">
          <Label for="gif-width" class="text-xs text-muted-foreground">Width in pixels</Label>
          <Input
            id="gif-width"
            type="number"
            min="16"
            max="4000"
            :model-value="opts.width"
            class="h-9 bg-card"
            @update:model-value="(v) => setNumber('width', v, 480)"
          />
        </div>

        <!-- Crop -->
        <div v-else-if="operation === 'crop'" class="flex flex-col items-start gap-2">
          <p v-if="!sourceUrl" class="text-xs text-muted-foreground">
            Pick a GIF above and it appears here with a crop rectangle to drag.
          </p>
          <p v-else-if="previewFailed" class="text-xs text-muted-foreground">
            This browser could not show that file as an image, so there is nothing to draw the crop
            rectangle on. Check that it is a GIF and pick it again.
          </p>
          <template v-else>
            <!-- The wrapper hugs the image exactly, so percentages of it are
                 percentages of the frame. -->
            <div
              ref="cropSurface"
              class="relative inline-block max-w-full"
              data-testid="gif-crop-surface"
              @pointermove="onCropPointerMove"
              @pointerup="onCropPointerUp"
              @pointercancel="onCropPointerUp"
            >
              <img
                :src="sourceUrl"
                alt="The selected GIF, with the crop rectangle drawn over it"
                draggable="false"
                class="block h-auto max-h-[420px] min-h-[160px] w-auto max-w-full rounded-[8px] bg-card select-none"
                @load="onPreviewLoad"
                @error="onPreviewError"
                @dragstart.prevent
              />
              <template v-if="cropRect">
                <!-- One oversized shadow dims everything outside the rectangle.
                     It sits in its own clipped layer so the handles, which hang
                     over the edge of the image, are not clipped with it. -->
                <div
                  class="pointer-events-none absolute inset-0 overflow-hidden rounded-[8px]"
                  aria-hidden="true"
                >
                  <div class="absolute shadow-[0_0_0_9999px_rgb(0_0_0/0.55)]" :style="cropStyle" />
                </div>
                <div class="absolute" :style="cropStyle">
                  <button
                    type="button"
                    aria-label="Crop area. Arrow keys move it, Shift moves it ten pixels."
                    class="absolute inset-0 cursor-move touch-none border border-white outline-none ring-1 ring-black/60 focus-visible:ring-3 focus-visible:ring-ring"
                    @pointerdown="(e) => onCropPointerDown(e, 'move')"
                    @keydown="(e) => onCropKeydown(e, 'move')"
                  />
                  <button
                    v-for="handle in CROP_HANDLES"
                    :key="handle"
                    type="button"
                    :aria-label="`${HANDLE_LABELS[handle]}. Arrow keys move it, Shift moves it ten pixels.`"
                    :data-handle="handle"
                    class="group absolute grid size-6 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center outline-none"
                    :class="HANDLE_CLASSES[handle]"
                    @pointerdown="(e) => onCropPointerDown(e, handle)"
                    @keydown="(e) => onCropKeydown(e, handle)"
                  >
                    <span
                      class="block size-3 rounded-[3px] border border-black/60 bg-white shadow-[var(--sh-sm)] group-focus-visible:ring-3 group-focus-visible:ring-ring"
                    />
                  </button>
                </div>
              </template>
            </div>

            <div v-if="cropRect && frame" class="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span
                class="font-mono text-xs text-muted-foreground tabular-nums"
                data-testid="gif-crop-readout"
              >
                Keeping {{ cropRect.w }} x {{ cropRect.h }} of {{ frame.w }} x {{ frame.h }} px,
                {{ cropRect.x }} from the left, {{ cropRect.y }} from the top
              </span>
              <Button variant="ghost" size="sm" @click="resetCrop">Reset</Button>
            </div>
          </template>
        </div>

        <!-- Optimize -->
        <div v-else-if="operation === 'optimize'" class="flex flex-wrap items-end gap-3">
          <div class="flex w-32 flex-col gap-1.5">
            <Label for="gif-fps" class="text-xs text-muted-foreground">Frames per second</Label>
            <Input
              id="gif-fps"
              type="number"
              min="1"
              max="50"
              :model-value="opts.fps"
              class="h-9 bg-card"
              @update:model-value="(v) => setNumber('fps', v, 15)"
            />
          </div>
          <div class="flex w-32 flex-col gap-1.5">
            <Label for="gif-colors" class="text-xs text-muted-foreground">Colors</Label>
            <Input
              id="gif-colors"
              type="number"
              min="4"
              max="256"
              :model-value="opts.colors"
              class="h-9 bg-card"
              @update:model-value="(v) => setNumber('colors', v, 128)"
            />
          </div>
        </div>

        <!-- Speed -->
        <div v-else-if="operation === 'speed'" class="flex flex-wrap items-end gap-3">
          <div class="flex w-32 flex-col gap-1.5">
            <Label for="gif-factor" class="text-xs text-muted-foreground">Speed multiplier</Label>
            <Input
              id="gif-factor"
              type="number"
              min="0.25"
              max="4"
              step="0.25"
              :model-value="opts.factor"
              class="h-9 bg-card"
              @update:model-value="(v) => setNumber('factor', v, 2)"
            />
          </div>
          <div class="flex w-44 flex-col gap-1.5">
            <Label for="gif-speed-fps" class="text-xs text-muted-foreground"
              >Resample to fps (0 keeps the original)</Label
            >
            <Input
              id="gif-speed-fps"
              type="number"
              min="0"
              max="50"
              :model-value="opts.speedFps"
              class="h-9 bg-card"
              @update:model-value="(v) => setNumber('speedFps', v, 0)"
            />
          </div>
        </div>

        <!-- Caption -->
        <div v-else-if="operation === 'caption'" class="flex flex-col gap-3">
          <div class="flex flex-wrap items-end gap-3">
            <div class="flex min-w-56 flex-1 flex-col gap-1.5">
              <Label for="gif-text" class="text-xs text-muted-foreground">Caption text</Label>
              <Input
                id="gif-text"
                type="text"
                disabled
                placeholder="Captioning is unavailable"
                :model-value="opts.text"
                class="h-9 bg-card"
                @update:model-value="(v) => (opts.text = String(v))"
              />
            </div>
            <div class="flex w-28 flex-col gap-1.5">
              <Label for="gif-font-size" class="text-xs text-muted-foreground">Font size</Label>
              <Input
                id="gif-font-size"
                type="number"
                min="8"
                max="200"
                disabled
                :model-value="opts.fontSize"
                class="h-9 bg-card"
                @update:model-value="(v) => setNumber('fontSize', v, 32)"
              />
            </div>
          </div>
          <p class="text-xs text-muted-foreground">
            Captioning is turned off, and the Add caption button stays disabled while this operation
            is selected, rather than failing after you press it. Burning text into frames needs the
            drawtext filter, which wants a TrueType or OpenType font file loaded into the media
            engine and a build of ffmpeg compiled with FreeType. This site ships web fonts in woff2
            only, which drawtext cannot read. Add the text in an image editor first, then resize or
            optimize the result here.
          </p>
        </div>

        <!-- Split -->
        <div v-else-if="operation === 'split'" class="flex flex-wrap items-end gap-3">
          <div class="flex w-32 flex-col gap-1.5">
            <Label for="gif-frames" class="text-xs text-muted-foreground">Frames to export</Label>
            <Input
              id="gif-frames"
              type="number"
              min="1"
              max="50"
              :model-value="opts.frames"
              class="h-9 bg-card"
              @update:model-value="(v) => setNumber('frames', v, 8)"
            />
          </div>
          <div class="flex w-32 flex-col gap-1.5">
            <Label for="gif-every" class="text-xs text-muted-foreground">Keep every nth</Label>
            <Input
              id="gif-every"
              type="number"
              min="1"
              max="20"
              :model-value="opts.everyNth"
              class="h-9 bg-card"
              @update:model-value="(v) => setNumber('everyNth', v, 1)"
            />
          </div>
        </div>

        <p v-else-if="operation === 'reverse'" class="text-xs text-muted-foreground">
          Reverse has nothing to set. Every frame is buffered so they can be written back to front,
          so a very long GIF can run the browser out of memory.
        </p>
      </div>
    </template>

    <template #notes>
      <p v-if="sourceInfo" class="font-mono text-xs text-muted-foreground tabular-nums">
        Last run read: {{ sourceInfo }}
      </p>

      <p class="text-xs text-muted-foreground">
        <template v-if="operation === 'resize'">
          The height follows the width so the shape is kept. Frames are scaled with lanczos and
          given a new color palette, which is what stops a resized GIF from banding.
        </template>
        <template v-else-if="operation === 'crop'">
          Drag the rectangle to move it, or drag a corner or an edge to resize it. Everything inside
          it is kept and the dimmed border is cut away from every frame. For a pixel exact crop,
          focus a handle and use the arrow keys.
        </template>
        <template v-else-if="operation === 'optimize'">
          Fewer frames per second and a smaller palette are the two levers ffmpeg has. There is no
          gifsicle style lossy mode here, so the honest way to a smaller file is 10 to 12 frames per
          second and 64 to 128 colors.
        </template>
        <template v-else-if="operation === 'speed'">
          Speed is a rewrite of the frame timings. GIF delays are stored in hundredths of a second
          and browsers treat anything under two of those as ten, so a very fast result stops getting
          faster. Resampling to a frame rate drops frames instead, which keeps the timing honest.
        </template>
        <template v-else-if="operation === 'split'">
          Frames come out as PNG files. The run has to declare its file names before it starts, so
          it asks for exactly this many. If the GIF has fewer frames than that, the run stops early
          and reports a missing frame file: lower the count and run again. The frame count from the
          last run is shown above.
        </template>
        <template v-else-if="operation === 'reverse'">
          The reversed GIF is re-palettized from its own frames, so the colors match the original.
        </template>
        <template v-else>
          Captioning is unavailable in this build. Every other operation runs entirely in this tab.
        </template>
      </p>
    </template>
  </MediaShell>
</template>

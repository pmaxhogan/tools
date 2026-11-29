<script lang="ts">
/**
 * Set once the visitor clears the worked example. Module scope on purpose: the
 * island remounts on every view transition, and refilling a box someone just
 * emptied is the most annoying thing an example could do. Nothing is stored.
 */
let exampleDismissed = false;
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { ArrowLeftRight, Download, FileIcon, Sparkles, X } from "lucide-vue-next";
import { ToolError, type SelectOptionSpec, type ToolMeta } from "@/tools/types";
import {
  decodeText,
  decodeToBytes,
  encodeBytes,
  encodeText,
  hasBase64Variants,
  isByteFormat,
  isUrlFormat,
  locateDecodeError,
  sniffBytes,
  type DecodeErrorLocation,
  type SniffedBytes,
  type Variants,
} from "@/tools/escape-unescape/convert";
import { readFragment, writeFragment } from "@/lib/fragment";
import { readText } from "@/lib/clipboard";
import { downloadBlob, downloadText } from "@/lib/download";
import { formatBytes } from "@/lib/format";
import { flattenSelectOptions } from "@/lib/select-options";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";
import FileDrop from "../FileDrop.vue";

/**
 * Bespoke panel for Escape / Unescape: plain text on the left, its encoded
 * form on the right, and both sides editable. Typing on the left encodes,
 * typing on the right decodes, so there is no direction switch to get wrong.
 * A dropped file is encoded as raw bytes (base64 or hex), and encoded bytes
 * that are not text come back as a downloadable file with a preview.
 *
 * Every conversion is pure code in src/tools/escape-unescape (convert.ts over
 * the same run() the curl endpoint calls); this file renders and wires only.
 */
const props = defineProps<{ meta: ToolMeta }>();

const EXAMPLE = "Hello, world! Encoding makes this safe to send.";
/** A fresh visit opens on base64; a link from the old generic page defaulted to JSON. */
const FRESH_FORMAT = "base64";
const LEGACY_DEFAULT_FORMAT = "json";
/** Past this many characters the encoded box shows a preview instead of everything. */
const DISPLAY_LIMIT = 400_000;
const PREVIEW_CHARS = 100_000;
/** Byte counts walk the whole string, so they stop being live past this size. */
const COUNT_LIMIT = 2_000_000;

const formatSpec = computed<SelectOptionSpec>(() => {
  const spec = (props.meta.options ?? []).find((o) => o.id === "format");
  if (spec && spec.kind === "select") return { ...spec, label: "Encoding" };
  return { kind: "select", id: "format", label: "Encoding", default: FRESH_FORMAT, options: [] };
});
const knownFormats = computed(
  () => new Set(flattenSelectOptions(formatSpec.value).map((o) => o.value)),
);
const formatLabel = computed(
  () =>
    flattenSelectOptions(formatSpec.value).find((o) => o.value === format.value)?.label ??
    format.value,
);

const QUICK = [
  { id: "base64", label: "Base64", formats: ["base64", "base64url"] },
  { id: "url", label: "URL", formats: ["url", "url-full", "url-form", "url-bytes"] },
  { id: "html", label: "HTML", formats: ["html"] },
  { id: "json", label: "JSON string", formats: ["json"] },
  { id: "hex", label: "Hex", formats: ["hex"] },
  { id: "java", label: "Unicode \\u", formats: ["java"] },
];

const BASE64_KINDS = [
  { value: "base64", label: "Standard" },
  { value: "base64url", label: "URL-safe" },
];
const URL_KINDS = [
  { value: "url", label: "Component" },
  { value: "url-full", label: "Whole URL" },
  { value: "url-form", label: "Form (+ for space)" },
  { value: "url-bytes", label: "Every byte" },
];
const WRAP_OPTIONS = [
  { value: "0", label: "One line" },
  { value: "64", label: "64" },
  { value: "76", label: "76" },
];

type Side = "plain" | "encoded";
interface PaneError {
  message: string;
  fix?: string;
}
interface LoadedFile {
  name: string;
  size: number;
  type: string;
  bytes: Uint8Array;
}

const format = ref(FRESH_FORMAT);
/*
 * The refs start out holding the worked example rather than empty, so the
 * server rendered HTML already has the example chip and its results. An empty
 * first render made the page jump once the example landed in onMounted.
 * onMounted then swaps in a shared link's state, or empties the box if the
 * example was dismissed earlier in this session.
 */
const plain = ref(EXAMPLE);
const encoded = ref("");
/** The side the visitor typed in last; the other side is derived from it. */
const source = ref<Side>("plain");
const pad = ref<Variants["pad"]>("default");
const wrap = ref(0);
const dataUrl = ref(false);
const file = shallowRef<LoadedFile | null>(null);
const plainError = ref<PaneError | null>(null);
const encodedError = ref<PaneError | null>(null);
const errorLocation = ref<DecodeErrorLocation | null>(null);
/** Bytes the encoded side decodes to when they are a file rather than text. */
const decodedFile = shallowRef<{ bytes: Uint8Array; kind: SniffedBytes } | null>(null);
const previewUrl = ref<string | null>(null);
const exampleActive = ref(true);
const mounted = ref(false);
const plainEl = ref<HTMLTextAreaElement | null>(null);
const encodedEl = ref<HTMLTextAreaElement | null>(null);
let debounce: ReturnType<typeof setTimeout> | undefined;

const variants = computed<Variants>(() => ({ pad: pad.value, wrap: wrap.value }));
const showBase64Variants = computed(() => hasBase64Variants(format.value));
const showUrlVariants = computed(() => isUrlFormat(format.value));
const paddingOn = computed(() =>
  pad.value === "default" ? format.value === "base64" : pad.value === "on",
);

const encodedTruncated = computed(() => encoded.value.length > DISPLAY_LIMIT);
const encodedDisplay = computed(() =>
  encodedTruncated.value ? encoded.value.slice(0, PREVIEW_CHARS) : encoded.value,
);

function toPaneError(e: unknown): PaneError {
  if (e instanceof ToolError) return { message: e.message, fix: e.fix };
  return { message: e instanceof Error ? e.message : String(e) };
}

function clearDecodedFile(): void {
  decodedFile.value = null;
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
  previewUrl.value = null;
}

/** Derives the other side from whichever side is the source. */
function convert(): void {
  plainError.value = null;
  encodedError.value = null;
  errorLocation.value = null;
  clearDecodedFile();

  const loaded = file.value;
  if (loaded) {
    const byteFormat = isByteFormat(format.value) ? format.value : "base64";
    const body = encodeBytes(byteFormat, loaded.bytes, variants.value);
    encoded.value =
      dataUrl.value && byteFormat === "base64" && wrap.value === 0
        ? `data:${loaded.type || sniffBytes(loaded.bytes).mime};base64,${body}`
        : body;
    return;
  }

  if (source.value === "plain") {
    try {
      encoded.value = encodeText(format.value, plain.value, variants.value);
    } catch (e) {
      encoded.value = "";
      plainError.value = toPaneError(e);
    }
    return;
  }

  // Decoding. For the byte formats, look at the bytes first: an image or a
  // zip is a file to hand back, not text to show.
  if (isByteFormat(format.value) && encoded.value.trim() !== "") {
    try {
      const bytes = decodeToBytes(format.value, encoded.value);
      const kind = sniffBytes(bytes);
      if (!kind.isText || kind.isImage) {
        decodedFile.value = { bytes, kind };
        if (kind.isImage) {
          previewUrl.value = URL.createObjectURL(
            new Blob([bytes.slice().buffer as ArrayBuffer], { type: kind.mime }),
          );
        }
        if (!kind.isText) {
          plain.value = "";
          return;
        }
      }
    } catch {
      // Malformed input: fall through so decodeText raises the explained error.
    }
  }
  try {
    plain.value = decodeText(format.value, encoded.value);
  } catch (e) {
    plain.value = "";
    encodedError.value = toPaneError(e);
    errorLocation.value = locateDecodeError(format.value, encoded.value);
  }
}

function syncFragment(): void {
  if (!mounted.value || exampleActive.value) return;
  const opts: Record<string, string> = {
    format: format.value,
    direction: source.value === "plain" ? "escape" : "unescape",
  };
  if (pad.value !== "default") opts.pad = pad.value;
  if (wrap.value !== 0) opts.wrap = String(wrap.value);
  // A file's bytes are never shareable state; the link then carries settings only.
  const text = file.value ? "" : source.value === "plain" ? plain.value : encoded.value;
  writeFragment({ input: text || undefined, opts });
}

function scheduleSync(): void {
  clearTimeout(debounce);
  debounce = setTimeout(syncFragment, 200);
}

/* ------------------------------------------------------------------ */
/* editing                                                             */
/* ------------------------------------------------------------------ */

function onPlainInput(event: Event): void {
  const value = (event.target as HTMLTextAreaElement).value;
  setPlain(value);
}

function setPlain(value: string): void {
  if (exampleActive.value && value !== EXAMPLE) exampleActive.value = false;
  file.value = null;
  plain.value = value;
  source.value = "plain";
  convert();
  scheduleSync();
}

function onEncodedInput(event: Event): void {
  setEncoded((event.target as HTMLTextAreaElement).value);
}

function setEncoded(value: string): void {
  exampleActive.value = false;
  file.value = null;
  encoded.value = value;
  source.value = "encoded";
  convert();
  scheduleSync();
}

function setFormat(value: string): void {
  if (!knownFormats.value.has(value)) return;
  format.value = value;
  if (file.value && !isByteFormat(value)) file.value = null;
  // An example stays an example across encodings: it is still the panel's text.
  convert();
  scheduleSync();
}

function pickQuick(id: string): void {
  const quick = QUICK.find((q) => q.id === id);
  if (!quick || quick.formats.includes(format.value)) return;
  setFormat(quick.formats[0]!);
}

function setPadding(on: boolean): void {
  const formatDefault = format.value === "base64";
  pad.value = on === formatDefault ? "default" : on ? "on" : "off";
}

watch([pad, wrap, dataUrl], () => {
  // Variants only shape encoder output; decoded text never depends on them.
  if (file.value || source.value === "plain") convert();
  scheduleSync();
});

/**
 * Applies the conversion again: what was the result becomes the new source on
 * the same side the visitor was working from. Encode twice, or peel a second
 * layer of encoding off.
 */
function swap(): void {
  exampleActive.value = false;
  file.value = null;
  if (source.value === "plain") plain.value = encoded.value;
  else encoded.value = plain.value;
  convert();
  scheduleSync();
}

function clearAll(): void {
  if (exampleActive.value) exampleDismissed = true;
  exampleActive.value = false;
  file.value = null;
  plain.value = "";
  encoded.value = "";
  source.value = "plain";
  convert();
  scheduleSync();
  plainEl.value?.focus();
}

async function pasteInto(side: Side): Promise<void> {
  const pasted = await readText();
  if (pasted === null) return;
  if (side === "plain") setPlain(pasted);
  else setEncoded(pasted);
}

async function onFiles(files: File[]): Promise<void> {
  const picked = files[0];
  if (!picked) return;
  const bytes = new Uint8Array(await picked.arrayBuffer());
  exampleActive.value = false;
  if (!isByteFormat(format.value)) format.value = "base64";
  file.value = { name: picked.name, size: picked.size, type: picked.type, bytes };
  plain.value = "";
  source.value = "plain";
  convert();
  scheduleSync();
}

function removeFile(): void {
  file.value = null;
  encoded.value = "";
  convert();
  scheduleSync();
}

/** Selects the offending characters in the encoded box. */
async function showError(): Promise<void> {
  const loc = errorLocation.value;
  const el = encodedEl.value;
  if (!loc || !el) return;
  await nextTick();
  el.focus();
  el.setSelectionRange(loc.index, loc.index + Math.max(1, loc.length));
}

function downloadEncoded(): void {
  const base = file.value ? file.value.name : "encoded";
  downloadText(encoded.value, `${base}.${format.value === "hex" ? "hex" : "txt"}`);
}

function downloadDecoded(): void {
  const decoded = decodedFile.value;
  if (!decoded) return;
  downloadBlob(
    new Blob([decoded.bytes.slice().buffer as ArrayBuffer], { type: decoded.kind.mime }),
    `decoded.${decoded.kind.ext}`,
  );
}

/* ------------------------------------------------------------------ */
/* readouts                                                            */
/* ------------------------------------------------------------------ */

const encoder = new TextEncoder();

function describe(text: string): string {
  if (text === "") return "Empty";
  const chars = `${text.length.toLocaleString("en-US")} ${text.length === 1 ? "character" : "characters"}`;
  if (text.length > COUNT_LIMIT) return chars;
  return `${chars}, ${formatBytes(encoder.encode(text).length)}`;
}

const plainReadout = computed(() =>
  file.value ? `${formatBytes(file.value.size)} file` : describe(plain.value),
);
const encodedReadout = computed(() => {
  const base = describe(encoded.value);
  if (!file.value || encoded.value === "") return base;
  const growth = Math.round((encoded.value.length / Math.max(1, file.value.size)) * 100);
  return `${base}, ${growth}% of the original size`;
});

onMounted(() => {
  const frag = readFragment();
  const shared = frag.input !== undefined || Object.keys(frag.opts).length > 0;
  if (shared || exampleDismissed) {
    exampleActive.value = false;
    plain.value = "";
  }
  if (shared) {
    const wanted = frag.opts.format ?? LEGACY_DEFAULT_FORMAT;
    format.value = knownFormats.value.has(wanted) ? wanted : LEGACY_DEFAULT_FORMAT;
    if (frag.opts.pad === "on" || frag.opts.pad === "off") pad.value = frag.opts.pad;
    const wrapped = Number(frag.opts.wrap);
    if (wrapped === 64 || wrapped === 76) wrap.value = wrapped;
    if (frag.opts.direction === "unescape") {
      source.value = "encoded";
      encoded.value = frag.input ?? "";
    } else {
      plain.value = frag.input ?? "";
    }
  }
  convert();
  mounted.value = true;
});

// Run once during setup as well, so the server HTML carries the encoded example.
convert();

onBeforeUnmount(() => {
  clearTimeout(debounce);
  clearDecodedFile();
});
</script>

<template>
  <div class="flex flex-col gap-4 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <!-- Encoding: quick chips for the common ones, the full searchable list beside them. -->
    <div class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Common encodings">
        <button
          v-for="quick in QUICK"
          :key="quick.id"
          type="button"
          class="h-8 rounded-[8px] border px-3 text-sm font-medium transition-colors duration-[120ms] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          :class="
            quick.formats.includes(format)
              ? 'border-transparent bg-[image:var(--grad-brand)] text-primary-foreground'
              : 'bg-secondary hover:bg-accent'
          "
          :aria-pressed="quick.formats.includes(format)"
          @click="pickQuick(quick.id)"
        >
          {{ quick.label }}
        </button>
        <div
          class="flex min-w-0 basis-full items-center gap-2 sm:flex-1 sm:basis-auto sm:justify-end"
        >
          <span id="escape-format-label" class="shrink-0 text-xs text-muted-foreground"
            >All {{ knownFormats.size }} encodings</span
          >
          <SearchableSelect
            class="min-w-0 flex-1 sm:w-72 sm:flex-none"
            :spec="formatSpec"
            :model-value="format"
            aria-labelledby="escape-format-label"
            @update:model-value="(v) => setFormat(String(v))"
          />
        </div>
      </div>

      <!-- Variants, shown only for the encodings that have them. -->
      <div
        v-if="showBase64Variants || showUrlVariants"
        class="flex flex-wrap items-center gap-x-5 gap-y-2"
      >
        <template v-if="showBase64Variants">
          <Segmented
            :model-value="format"
            :options="BASE64_KINDS"
            label="Base64 alphabet"
            @update:model-value="(v) => setFormat(v)"
          />
          <div class="flex min-h-8 items-center gap-2.5">
            <Switch
              id="escape-pad"
              :model-value="paddingOn"
              @update:model-value="(v) => setPadding(Boolean(v))"
            />
            <Label for="escape-pad" class="cursor-pointer py-1.5 text-sm font-normal"
              >Padding (=)</Label
            >
          </div>
          <div class="flex items-center gap-2">
            <span id="escape-wrap-label" class="text-sm text-muted-foreground">Line wrap</span>
            <Segmented
              :model-value="String(wrap)"
              :options="WRAP_OPTIONS"
              aria-labelledby="escape-wrap-label"
              @update:model-value="(v) => (wrap = Number(v))"
            />
          </div>
          <div v-if="file && format === 'base64'" class="flex min-h-8 items-center gap-2.5">
            <Switch
              id="escape-data-url"
              :model-value="dataUrl"
              @update:model-value="(v) => (dataUrl = Boolean(v))"
            />
            <Label for="escape-data-url" class="cursor-pointer py-1.5 text-sm font-normal"
              >Data URL prefix</Label
            >
          </div>
        </template>
        <Segmented
          v-else
          :model-value="format"
          :options="URL_KINDS"
          label="URL encoding kind"
          @update:model-value="(v) => setFormat(v)"
        />
      </div>
    </div>

    <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-start">
      <!-- Plain side. Also the drop target for a file to encode. -->
      <div class="flex min-w-0 flex-col gap-2">
        <FileDrop
          bare
          :interactive="false"
          class="rounded-[10px] focus-within:ring-3 focus-within:ring-ring/50"
          @files="onFiles"
        >
          <template #default="{ open }">
            <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2" @click.stop>
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <label
                  for="escape-plain"
                  class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
                  >Plain text</label
                >
                <span
                  v-if="exampleActive"
                  class="inline-flex max-w-full items-center gap-1.5 rounded-[8px] border bg-card py-1 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
                >
                  <Sparkles class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span class="truncate font-medium">Example input</span>
                  <button
                    type="button"
                    aria-label="Clear example"
                    class="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                    @click="clearAll"
                  >
                    <X class="size-3.5" aria-hidden="true" />
                  </button>
                </span>
              </div>
              <div class="flex items-center gap-1">
                <Button variant="ghost" size="sm" @click="pasteInto('plain')">Paste</Button>
                <Button variant="ghost" size="sm" @click="open">Open file</Button>
                <CopyButton :text="plain" :disabled="plain === ''" aria-label="Copy plain text" />
              </div>
            </div>

            <div
              v-if="file"
              class="mx-3 my-2 flex min-h-40 flex-col items-start justify-center gap-2"
              @click.stop
            >
              <span
                class="inline-flex max-w-full items-center gap-2 rounded-full border bg-card py-1 pr-1 pl-3 text-xs shadow-[var(--sh-sm)]"
              >
                <FileIcon class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span class="truncate font-medium">{{ file.name }}</span>
                <span class="shrink-0 text-muted-foreground">{{ formatBytes(file.size) }}</span>
                <button
                  type="button"
                  aria-label="Remove file"
                  class="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                  @click="removeFile"
                >
                  <X class="size-3.5" aria-hidden="true" />
                </button>
              </span>
              <p class="text-xs text-muted-foreground">
                The file's bytes are encoded as {{ formatLabel }}. Remove the file to go back to
                text.
              </p>
            </div>
            <textarea
              v-else
              id="escape-plain"
              ref="plainEl"
              :value="plain"
              spellcheck="false"
              autocapitalize="off"
              autocomplete="off"
              placeholder="Type or paste text to encode, or drop a file"
              class="block h-56 w-full resize-y bg-transparent px-3 py-2 font-mono text-sm outline-none placeholder:text-muted-foreground"
              @input="onPlainInput"
            />
            <p
              class="px-3 pb-2 text-xs text-muted-foreground tabular-nums"
              aria-live="polite"
              @click.stop
            >
              {{ plainReadout }}
            </p>
          </template>
        </FileDrop>
        <ErrorBanner v-if="plainError" :message="plainError.message" :hint="plainError.fix" />
        <ErrorBanner
          v-else-if="decodedFile && !decodedFile.kind.isText"
          variant="info"
          message="The encoded side decodes to a file rather than text."
          hint="Download it from the card under the encoded box."
        />
      </div>

      <div class="flex justify-center lg:pt-24">
        <Button
          variant="outline"
          size="sm"
          :disabled="(source === 'plain' ? encoded : plain) === ''"
          :title="
            source === 'plain'
              ? 'Encode the result again'
              : 'Decode the result again, to peel off another layer'
          "
          @click="swap"
        >
          <ArrowLeftRight class="size-4" aria-hidden="true" />
          Swap
        </Button>
      </div>

      <!-- Encoded side. -->
      <div class="flex min-w-0 flex-col gap-2">
        <div
          class="rounded-[10px] bg-secondary shadow-[var(--sh-inset)] focus-within:ring-3 focus-within:ring-ring/50"
        >
          <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
            <label
              for="escape-encoded"
              class="min-w-0 truncate text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
              >Encoded: {{ formatLabel }}</label
            >
            <div class="flex items-center gap-1">
              <Button variant="ghost" size="sm" @click="pasteInto('encoded')">Paste</Button>
              <Button
                variant="ghost"
                size="sm"
                aria-label="Download the encoded text"
                :disabled="encoded === ''"
                @click="downloadEncoded"
              >
                <Download class="size-4" aria-hidden="true" />
              </Button>
              <CopyButton
                :text="encoded"
                :disabled="encoded === ''"
                aria-label="Copy encoded text"
              />
            </div>
          </div>
          <textarea
            id="escape-encoded"
            ref="encodedEl"
            :value="encodedDisplay"
            :readonly="encodedTruncated"
            :aria-invalid="encodedError ? 'true' : undefined"
            spellcheck="false"
            autocapitalize="off"
            autocomplete="off"
            placeholder="Or paste encoded text here to decode it"
            class="block h-56 w-full resize-y bg-transparent px-3 py-2 font-mono text-sm break-all outline-none placeholder:text-muted-foreground"
            @input="onEncodedInput"
          />
          <p class="px-3 pb-2 text-xs text-muted-foreground tabular-nums" aria-live="polite">
            {{ encodedReadout }}
          </p>
          <p v-if="encodedTruncated" class="px-3 pb-2 text-xs text-muted-foreground">
            Showing the first {{ PREVIEW_CHARS.toLocaleString("en-US") }} characters. Copy and
            Download carry all of it.
          </p>
        </div>

        <ErrorBanner v-if="encodedError" :message="encodedError.message" :hint="encodedError.fix">
          <div v-if="errorLocation" class="flex flex-wrap items-center gap-2 text-sm">
            <span>
              Line {{ errorLocation.line }}, column {{ errorLocation.column }}:
              {{ errorLocation.reason }}
            </span>
            <Button variant="outline" size="sm" @click="showError">Select it</Button>
          </div>
        </ErrorBanner>

        <!-- Encoded bytes that are a file: say what it is and hand it back. -->
        <div
          v-if="decodedFile"
          class="flex flex-wrap items-center gap-3 rounded-[10px] border bg-card p-3 shadow-[var(--sh-sm)]"
        >
          <img
            v-if="previewUrl"
            :src="previewUrl"
            alt="Preview of the decoded image"
            class="max-h-32 max-w-40 rounded-[8px] border bg-secondary object-contain"
          />
          <div class="min-w-0 flex-1">
            <p class="text-sm font-medium">Decoded file: {{ decodedFile.kind.label }}</p>
            <p class="text-xs text-muted-foreground tabular-nums">
              {{ formatBytes(decodedFile.bytes.length) }}, {{ decodedFile.kind.mime }}
            </p>
          </div>
          <Button variant="outline" size="sm" @click="downloadDecoded">
            <Download class="size-4" aria-hidden="true" />
            Download .{{ decodedFile.kind.ext }}
          </Button>
        </div>
      </div>
    </div>

    <div class="flex justify-end">
      <Button
        variant="ghost"
        size="sm"
        class="text-muted-foreground"
        :disabled="plain === '' && encoded === '' && !file"
        @click="clearAll"
      >
        Clear both sides
      </Button>
    </div>
  </div>
</template>

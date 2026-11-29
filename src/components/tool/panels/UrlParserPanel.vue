<script lang="ts">
/**
 * Set once the visitor clears the worked example. Module scope on purpose: the
 * island remounts on every view transition, and refilling a box someone just
 * emptied is the most annoying thing an example could do.
 */
let exampleDismissed = false;
</script>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import {
  ArrowDown,
  ArrowUp,
  CornerDownRight,
  ExternalLink,
  Plus,
  Sparkles,
  Undo2,
  X,
} from "@lucide/vue";
import type { ToolMeta } from "@/tools/types";
import {
  TRACKING_PARAMS,
  batchToCsv,
  buildQuery,
  defaultPort,
  detectNested,
  encodeParam,
  encodeUserinfo,
  findProblems,
  isTrackingParam,
  joinUrl,
  moveParam,
  newParam,
  parseBatch,
  parseQuery,
  pathSegments,
  readHostInput,
  safeDecode,
  sanitizePath,
  sanitizeScheme,
  setPathSegment,
  sortParams,
  splitUrl,
  stripTracking,
  toCurl,
  toJavaScript,
  toJson,
  type UrlParam,
  type UrlParts,
} from "@/tools/url-parser/editor";
import { readFragment, writeFragment } from "@/lib/fragment";
import { downloadText } from "@/lib/download";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Segmented } from "@/components/ui/segmented";
import CopyButton from "../CopyButton.vue";
import EmptyState from "../EmptyState.vue";
import ErrorBanner from "../ErrorBanner.vue";

/**
 * Bespoke panel for the URL parser: a two way editor. The full URL sits in one
 * box and every part of it sits in its own field below; editing either side
 * rewrites the other. All the splitting, joining, query table work, and
 * snippet printing is the pure code in src/tools/url-parser/editor.ts. This
 * component holds one string (the URL) and derives everything else from it,
 * so the two views can never disagree.
 */
const props = defineProps<{ meta: ToolMeta }>();

const MODES = [
  { value: "single", label: "One URL" },
  { value: "batch", label: "Batch" },
];
const FORMATS = [
  { value: "url", label: "URL" },
  { value: "curl", label: "curl" },
  { value: "js", label: "JavaScript" },
  { value: "json", label: "JSON" },
];

const mode = ref("single");
const format = ref("url");
/** The one piece of state in single mode. Everything below derives from it. */
const url = ref("");
const batchText = ref("");
/** URLs the visitor stepped out of with "Open this value as its own URL". */
const stack = ref<string[]>([]);
const draftKey = ref("");
const draftValue = ref("");

const exampleText = props.meta.examples?.[0]?.input ?? "";
const exampleActive = ref(false);
const mounted = ref(false);
let debounce: ReturnType<typeof setTimeout> | undefined;

/* ---------------------------------------------------------------- */
/* derived                                                           */
/* ---------------------------------------------------------------- */

const split = computed(() => splitUrl(url.value));
const parts = computed<UrlParts | null>(() => split.value?.parts ?? null);
const params = computed<UrlParam[]>(() => (parts.value ? parseQuery(parts.value.query) : []));
const segments = computed(() => (parts.value ? pathSegments(parts.value.path) : []));
const problems = computed(() => (parts.value ? findProblems(parts.value) : []));
const trackingCount = computed(() => params.value.filter((p) => isTrackingParam(p.key)).length);
const rebuilt = computed(() => (parts.value ? joinUrl(parts.value) : ""));
const canOpen = computed(() => /^https?$/i.test(parts.value?.scheme ?? "") && !!parts.value?.host);

/** Each row with what the page shows beside it: the wire form and any nested value. */
const rows = computed(() =>
  params.value.map((param) => {
    const encoded = encodeParam(param);
    const plain = param.hasEquals || param.value ? `${param.key}=${param.value}` : param.key;
    return {
      param,
      encoded: encoded === plain ? "" : encoded,
      nested: detectNested(param.value),
      tracking: isTrackingParam(param.key),
    };
  }),
);

const outputText = computed(() => {
  if (!parts.value) return "";
  if (format.value === "curl") return toCurl(rebuilt.value);
  if (format.value === "js") return toJavaScript(parts.value, params.value);
  if (format.value === "json") return toJson(parts.value, params.value);
  return rebuilt.value;
});

const batchRows = computed(() => parseBatch(batchText.value));
const batchClean = computed(() =>
  batchRows.value
    .filter((row) => row.ok)
    .map((row) => row.clean)
    .join("\n"),
);

/* ---------------------------------------------------------------- */
/* edits                                                             */
/* ---------------------------------------------------------------- */

function setPart<K extends keyof UrlParts>(key: K, value: UrlParts[K]): void {
  if (!parts.value) return;
  const next: UrlParts = { ...parts.value, [key]: value };
  // Typing into an empty query or fragment field has to bring its marker back.
  if (key === "query") next.hasQuery = value !== "";
  if (key === "fragment") next.hasFragment = value !== "";
  url.value = joinUrl(next);
}

/**
 * The host field. A colon typed here means a port is coming, so it moves the
 * caret to the Port box instead of landing in the host, and a pasted
 * "host:8080" fills both.
 */
function setHost(text: string): void {
  if (!parts.value) return;
  const read = readHostInput(text);
  url.value = joinUrl({ ...parts.value, host: read.host, port: read.port ?? parts.value.port });
  if (read.wantsPort || read.port !== undefined) document.getElementById("url-port")?.focus();
}

/**
 * keepEmpty is for an edit in place: a row emptied on the way to retyping it
 * stays (as a bare "=") rather than vanishing under the caret.
 */
function setParams(next: UrlParam[], keepEmpty = false): void {
  if (!parts.value) return;
  const query = buildQuery(next, keepEmpty);
  url.value = joinUrl({ ...parts.value, query, hasQuery: query !== "" });
}

function editParam(index: number, side: "key" | "value", text: string): void {
  setParams(
    params.value.map((p, i) => (i === index ? { ...p, [side]: text, hasEquals: true } : p)),
    true,
  );
}

function removeParam(index: number): void {
  setParams(params.value.filter((_, i) => i !== index));
}

function move(index: number, delta: number): void {
  setParams(moveParam(params.value, index, index + delta));
}

function addParam(): void {
  if (!draftKey.value && !draftValue.value) return;
  setParams([...params.value, newParam(draftKey.value, draftValue.value)]);
  draftKey.value = "";
  draftValue.value = "";
  // Back to the key box, so several can be added in a row from the keyboard.
  document.getElementById("url-new-key")?.focus();
}

function sortRows(): void {
  setParams(sortParams(params.value));
}

function removeTracking(): void {
  const { kept, removed } = stripTracking(params.value);
  if (removed.length === 0) return;
  setParams(kept);
  toast({
    title: `Removed ${removed.length} tracking ${removed.length === 1 ? "parameter" : "parameters"}`,
    description: removed.map((p) => p.key).join(", "),
  });
}

function editSegment(index: number, text: string): void {
  if (!parts.value) return;
  setPart("path", setPathSegment(parts.value.path, index, text));
}

function openNested(value: string): void {
  stack.value = [...stack.value, url.value];
  url.value = value.trim();
}

function goBack(): void {
  const previous = stack.value[stack.value.length - 1];
  if (previous === undefined) return;
  stack.value = stack.value.slice(0, -1);
  url.value = previous;
}

function loadExample(): void {
  mode.value = "single";
  exampleActive.value = true;
  url.value = exampleText;
}

function clearExample(): void {
  exampleDismissed = true;
  exampleActive.value = false;
  url.value = "";
}

function downloadBatch(): void {
  downloadText(batchToCsv(batchRows.value), "urls.csv", "text/csv");
}

/* ---------------------------------------------------------------- */
/* fragment                                                          */
/* ---------------------------------------------------------------- */

watch(url, (value) => {
  if (exampleActive.value && value !== exampleText) exampleActive.value = false;
});

/*
 * Switching to Batch or typing there is the visitor's own state too, so it
 * ends the example (or the fragment writer below would keep skipping). Sync,
 * so the restore in onMounted (which runs before `mounted` is set) does not
 * count as an edit.
 */
watch(
  [batchText, mode],
  () => {
    if (mounted.value) exampleActive.value = false;
  },
  { flush: "sync" },
);

watch([url, batchText, mode], () => {
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    // An untouched example is a suggestion, not the visitor's state, so a
    // link copied from a fresh page stays clean.
    if (!mounted.value || exampleActive.value) return;
    const batch = mode.value === "batch";
    writeFragment({
      input: (batch ? batchText.value : url.value) || undefined,
      opts: batch ? { mode: "batch" } : {},
    });
  }, 150);
});

/*
 * The example is seeded here in setup, not in onMounted, so the server render
 * already holds the parts, the query table and the output. Filling it after
 * hydration grew the island by over a thousand pixels and shoved the page
 * down (CLS). The server cannot see the fragment, so it always renders the
 * example; onMounted then swaps in a shared link, or empties the box when the
 * visitor already dismissed the example this session.
 */
if (exampleText) loadExample();

onMounted(() => {
  const frag = readFragment();
  if (frag.opts.mode === "batch") {
    exampleActive.value = false;
    url.value = "";
    mode.value = "batch";
    batchText.value = frag.input ?? "";
  } else if (frag.input) {
    url.value = frag.input;
  } else if (exampleDismissed) {
    clearExample();
  }
  mounted.value = true;
});

onUnmounted(() => clearTimeout(debounce));

const LABEL = "text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase";
const FIELD = "h-9 bg-card font-mono text-sm";
const ICON_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-[8px] text-muted-foreground transition-colors duration-[120ms] outline-none hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40";
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <Segmented v-model="mode" :options="MODES" label="Mode" />

    <!-- ============================ single ============================ -->
    <template v-if="mode === 'single'">
      <div class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <label for="url-full" :class="LABEL">URL</label>
            <span
              v-if="exampleActive"
              class="inline-flex items-center gap-1.5 rounded-[8px] border bg-card py-1 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
            >
              <Sparkles class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="font-medium">Example input</span>
              <button
                type="button"
                aria-label="Clear example"
                class="grid size-6 place-items-center rounded-full text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                @click="clearExample"
              >
                <X class="size-3.5" aria-hidden="true" />
              </button>
            </span>
          </div>
          <div class="flex items-center gap-1">
            <Button v-if="stack.length" variant="outline" size="sm" @click="goBack">
              <Undo2 class="size-4" aria-hidden="true" />
              Back to parent URL
            </Button>
            <Button v-if="url" variant="ghost" size="sm" @click="url = ''">Clear</Button>
          </div>
        </div>
        <Textarea
          id="url-full"
          v-model="url"
          rows="2"
          spellcheck="false"
          autocapitalize="off"
          autocomplete="off"
          placeholder="https://example.com/path?query=value#section"
          class="min-h-16 rounded-[10px] border-0 bg-secondary px-3 py-2.5 font-mono text-sm break-all shadow-[var(--sh-inset)] dark:bg-secondary"
        />
        <p v-if="split?.assumedScheme" class="text-xs text-muted-foreground">
          No scheme in the input, so https:// is assumed.
        </p>
      </div>

      <EmptyState
        v-if="!url.trim()"
        icon="Link"
        title="Paste a URL to take it apart"
        hint="Every part becomes an editable field, and editing any of them rebuilds the URL."
      >
        <template v-if="exampleText" #actions>
          <Button variant="outline" size="sm" @click="loadExample">
            <Sparkles class="size-4" aria-hidden="true" />
            Load example
          </Button>
        </template>
      </EmptyState>

      <ErrorBanner
        v-else-if="!parts"
        message="Could not read that as a URL."
        hint="Check for typos or stray spaces, and include a scheme like https://."
      />

      <template v-else>
        <div v-if="problems.length" class="flex flex-col gap-2">
          <ErrorBanner
            v-for="problem in problems"
            :key="problem.message"
            :variant="problem.level"
            :message="problem.message"
          />
        </div>

        <!-- parts -->
        <div
          class="grid grid-cols-1 gap-3 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)] sm:grid-cols-6"
        >
          <div class="flex flex-col gap-1 sm:col-span-1">
            <label for="url-scheme" :class="LABEL">Scheme</label>
            <Input
              id="url-scheme"
              :model-value="parts.scheme"
              :class="FIELD"
              spellcheck="false"
              @update:model-value="(v) => setPart('scheme', sanitizeScheme(String(v)))"
            />
          </div>
          <div class="flex flex-col gap-1 sm:col-span-4">
            <label for="url-host" :class="LABEL">Host</label>
            <Input
              id="url-host"
              :model-value="parts.host"
              :class="FIELD"
              spellcheck="false"
              :disabled="!parts.hasAuthority"
              @update:model-value="(v) => setHost(String(v))"
            />
          </div>
          <div class="flex flex-col gap-1 sm:col-span-1">
            <label for="url-port" :class="LABEL">Port</label>
            <Input
              id="url-port"
              :model-value="parts.port"
              :class="FIELD"
              inputmode="numeric"
              :placeholder="defaultPort(parts.scheme) || 'none'"
              :disabled="!parts.hasAuthority"
              :aria-describedby="defaultPort(parts.scheme) ? 'url-port-hint' : undefined"
              @update:model-value="(v) => setPart('port', String(v).replace(/[^0-9]/g, ''))"
            />
          </div>
          <p
            v-if="defaultPort(parts.scheme) && !parts.port"
            id="url-port-hint"
            class="-mt-1 text-xs text-muted-foreground sm:col-span-6"
          >
            No port in the URL, so {{ parts.scheme }} uses its default,
            {{ defaultPort(parts.scheme) }}.
          </p>
          <div v-if="parts.hasAuthority" class="flex flex-col gap-1 sm:col-span-3">
            <label for="url-user" :class="LABEL">Username</label>
            <Input
              id="url-user"
              :model-value="safeDecode(parts.username)"
              :class="FIELD"
              spellcheck="false"
              autocomplete="off"
              placeholder="none"
              @update:model-value="(v) => setPart('username', encodeUserinfo(String(v)))"
            />
          </div>
          <div v-if="parts.hasAuthority" class="flex flex-col gap-1 sm:col-span-3">
            <label for="url-pass" :class="LABEL">Password</label>
            <Input
              id="url-pass"
              :model-value="safeDecode(parts.password)"
              :class="FIELD"
              spellcheck="false"
              autocomplete="off"
              placeholder="none"
              @update:model-value="(v) => setPart('password', encodeUserinfo(String(v)))"
            />
          </div>
          <div class="flex flex-col gap-1 sm:col-span-6">
            <label for="url-path" :class="LABEL">Path</label>
            <Input
              id="url-path"
              :model-value="parts.path"
              :class="FIELD"
              spellcheck="false"
              placeholder="/"
              @update:model-value="(v) => setPart('path', sanitizePath(String(v)))"
            />
          </div>
          <div v-if="segments.length > 1" class="flex flex-col gap-1 sm:col-span-6">
            <span :class="LABEL">Path segments, decoded</span>
            <div class="flex flex-wrap items-center gap-1.5">
              <template v-for="(segment, index) in segments" :key="index">
                <span class="font-mono text-sm text-muted-foreground" aria-hidden="true">/</span>
                <Input
                  :model-value="segment"
                  :aria-label="`Path segment ${index + 1}`"
                  :class="FIELD"
                  class="w-auto max-w-full"
                  :style="{ width: `${Math.max(4, segment.length + 3)}ch` }"
                  spellcheck="false"
                  @update:model-value="(v) => editSegment(index, String(v))"
                />
              </template>
            </div>
          </div>
          <div class="flex flex-col gap-1 sm:col-span-6">
            <label for="url-fragment" :class="LABEL">Fragment</label>
            <Input
              id="url-fragment"
              :model-value="parts.fragment"
              :class="FIELD"
              spellcheck="false"
              placeholder="none"
              @update:model-value="(v) => setPart('fragment', String(v))"
            />
            <p
              v-if="parts.fragment && safeDecode(parts.fragment) !== parts.fragment"
              class="font-mono text-xs break-all text-muted-foreground"
            >
              decoded: {{ safeDecode(parts.fragment) }}
            </p>
          </div>
        </div>

        <!-- query table -->
        <div class="flex flex-col gap-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span :class="LABEL">
              Query parameters
              <span class="font-mono tabular-nums">({{ params.length }})</span>
            </span>
            <div class="flex flex-wrap items-center gap-1">
              <Button variant="outline" size="sm" :disabled="params.length < 2" @click="sortRows"
                >Sort by key</Button
              >
              <Button
                variant="outline"
                size="sm"
                :disabled="trackingCount === 0"
                @click="removeTracking"
              >
                Remove tracking{{ trackingCount ? ` (${trackingCount})` : "" }}
              </Button>
            </div>
          </div>

          <div class="rounded-[10px] bg-secondary p-2 shadow-[var(--sh-inset)]">
            <ul class="flex flex-col gap-2 sm:gap-1.5">
              <li v-for="(row, index) in rows" :key="index" class="flex flex-col gap-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <Input
                    :model-value="row.param.key"
                    :aria-label="`Parameter ${index + 1} key`"
                    :class="FIELD"
                    class="w-full sm:w-2/5"
                    spellcheck="false"
                    placeholder="key"
                    @update:model-value="(v) => editParam(index, 'key', String(v))"
                  />
                  <Input
                    :model-value="row.param.value"
                    :aria-label="`Parameter ${index + 1} value`"
                    :class="FIELD"
                    class="min-w-0 flex-1"
                    spellcheck="false"
                    placeholder="value"
                    @update:model-value="(v) => editParam(index, 'value', String(v))"
                  />
                  <button
                    type="button"
                    :class="ICON_BUTTON"
                    :disabled="index === 0"
                    :aria-label="`Move parameter ${index + 1} up`"
                    @click="move(index, -1)"
                  >
                    <ArrowUp class="size-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    :class="ICON_BUTTON"
                    :disabled="index === rows.length - 1"
                    :aria-label="`Move parameter ${index + 1} down`"
                    @click="move(index, 1)"
                  >
                    <ArrowDown class="size-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    :class="ICON_BUTTON"
                    :aria-label="`Remove parameter ${index + 1}`"
                    @click="removeParam(index)"
                  >
                    <X class="size-4" aria-hidden="true" />
                  </button>
                </div>
                <p
                  v-if="row.encoded || row.tracking"
                  class="flex flex-wrap items-center gap-x-2 pl-1 font-mono text-xs break-all text-muted-foreground"
                >
                  <span
                    v-if="row.tracking"
                    class="rounded-[6px] border bg-card px-1.5 py-0.5 font-sans font-medium"
                    >tracking</span
                  >
                  <span v-if="row.encoded">encoded: {{ row.encoded }}</span>
                </p>
                <div
                  v-if="row.nested"
                  class="ml-1 flex flex-col gap-1.5 rounded-[8px] border bg-card p-2"
                >
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="inline-flex items-center gap-1.5 text-xs font-medium">
                      <CornerDownRight class="size-3.5 text-muted-foreground" aria-hidden="true" />
                      {{
                        row.nested.kind === "url"
                          ? "This value is a URL"
                          : row.nested.kind === "json"
                            ? "This value is JSON"
                            : "This value is base64 text"
                      }}
                    </span>
                    <span class="flex items-center gap-1">
                      <Button
                        v-if="row.nested.kind === 'url'"
                        variant="outline"
                        size="sm"
                        @click="openNested(row.nested.text)"
                      >
                        Open this value as its own URL
                      </Button>
                      <CopyButton :text="row.nested.text" label="Copy" />
                    </span>
                  </div>
                  <pre
                    v-if="row.nested.kind !== 'url'"
                    class="max-h-40 overflow-auto font-mono text-xs whitespace-pre-wrap break-all"
                    >{{ row.nested.text }}</pre>
                </div>
              </li>
              <li class="flex flex-wrap items-center gap-1.5">
                <Input
                  id="url-new-key"
                  v-model="draftKey"
                  aria-label="New parameter key"
                  :class="FIELD"
                  class="w-full sm:w-2/5"
                  spellcheck="false"
                  placeholder="new key"
                  @keydown.enter="addParam"
                />
                <Input
                  v-model="draftValue"
                  aria-label="New parameter value"
                  :class="FIELD"
                  class="min-w-0 flex-1"
                  spellcheck="false"
                  placeholder="new value"
                  @keydown.enter="addParam"
                />
                <Button
                  variant="outline"
                  size="sm"
                  class="shrink-0"
                  :disabled="!draftKey && !draftValue"
                  @click="addParam"
                >
                  <Plus class="size-4" aria-hidden="true" />
                  Add
                </Button>
              </li>
            </ul>
          </div>

          <details class="text-xs text-muted-foreground">
            <summary
              class="cursor-pointer rounded-[6px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              What counts as a tracking parameter
            </summary>
            <p class="mt-1 font-mono break-words">
              utm_* (any key starting with utm_), {{ TRACKING_PARAMS.join(", ") }}
            </p>
          </details>
        </div>

        <!-- output -->
        <div class="rounded-[10px] bg-secondary shadow-[var(--sh-inset)]">
          <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
            <Segmented v-model="format" :options="FORMATS" label="Output format" size="sm" />
            <div class="flex items-center gap-1">
              <Button
                v-if="canOpen"
                as="a"
                variant="ghost"
                size="sm"
                :href="rebuilt"
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink class="size-4" aria-hidden="true" />
                Open
              </Button>
              <CopyButton :text="outputText" label="Copy" />
            </div>
          </div>
          <pre
            class="max-h-80 overflow-auto px-3 py-2 font-mono text-sm whitespace-pre-wrap break-all"
            tabindex="0"
            aria-label="Output"
            >{{ outputText }}</pre>
        </div>
      </template>
    </template>

    <!-- ============================ batch ============================ -->
    <template v-else>
      <div class="flex flex-col gap-2">
        <label for="url-batch" :class="LABEL">URLs, one per line</label>
        <Textarea
          id="url-batch"
          v-model="batchText"
          spellcheck="false"
          autocapitalize="off"
          placeholder="https://example.com/a?utm_source=news&#10;https://example.org/b?id=7"
          class="max-h-80 min-h-32 rounded-[10px] border-0 bg-secondary px-3 py-2.5 font-mono text-sm shadow-[var(--sh-inset)] dark:bg-secondary"
        />
      </div>

      <EmptyState
        v-if="batchRows.length === 0"
        icon="Link"
        title="Paste a list of URLs"
        hint="Each line becomes a row, with its host, path, parameter count, and a copy with tracking parameters removed."
      />

      <div v-else class="rounded-[10px] bg-secondary shadow-[var(--sh-inset)]">
        <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
          <span :class="LABEL"
            >{{ batchRows.length }} {{ batchRows.length === 1 ? "URL" : "URLs" }}</span
          >
          <div class="flex items-center gap-1">
            <CopyButton :text="batchClean" label="Copy clean URLs" />
            <Button variant="ghost" size="sm" @click="downloadBatch">Download CSV</Button>
          </div>
        </div>
        <div
          class="max-h-[28rem] overflow-auto px-3 py-2"
          tabindex="0"
          role="region"
          aria-label="Parsed URLs"
        >
          <table class="w-full min-w-[640px] border-collapse text-left font-mono text-xs">
            <thead class="font-sans text-muted-foreground">
              <tr>
                <th class="py-1 pr-3 font-semibold">Host</th>
                <th class="py-1 pr-3 font-semibold">Port</th>
                <th class="py-1 pr-3 font-semibold">Path</th>
                <th class="py-1 pr-3 text-right font-semibold">Params</th>
                <th class="py-1 pr-3 text-right font-semibold">Tracking</th>
                <th class="py-1 font-semibold">Without tracking</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, index) in batchRows" :key="index" class="border-t align-top">
                <template v-if="row.ok">
                  <td class="py-1.5 pr-3 break-all">{{ row.host }}</td>
                  <td class="py-1.5 pr-3 tabular-nums">
                    <template v-if="row.port">{{ row.port }}</template>
                    <span v-else-if="defaultPort(row.scheme)" class="text-muted-foreground"
                      >{{ defaultPort(row.scheme) }} (default)</span
                    >
                  </td>
                  <td class="py-1.5 pr-3 break-all">{{ row.path }}</td>
                  <td class="py-1.5 pr-3 text-right tabular-nums">{{ row.params }}</td>
                  <td class="py-1.5 pr-3 text-right tabular-nums">{{ row.tracking }}</td>
                  <td class="py-1.5 break-all">{{ row.clean }}</td>
                </template>
                <td v-else colspan="6" class="py-1.5 text-destructive">
                  Not a URL: {{ row.input }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>
  </div>
</template>

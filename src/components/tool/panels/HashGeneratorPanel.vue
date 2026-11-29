<script lang="ts">
/**
 * Set once the visitor clears the worked example. Module scope on purpose: the
 * island remounts on every view transition, and refilling a box someone just
 * emptied is the most annoying thing an example could do. Session lifetime
 * only, nothing is written to storage.
 */
let exampleDismissed = false;
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from "vue";
import { Check, Download, FileText, Sparkles, TriangleAlert, X } from "lucide-vue-next";
import type { SelectOptionSpec, ToolMeta } from "@/tools/types";
import {
  ALGORITHMS,
  DEFAULT_ALGORITHM_IDS,
  algorithmLabel,
  decodeSelection,
  encodeSelection,
  getAlgorithm,
  normalizeSelection,
} from "@/tools/hash-generator/algorithms";
import {
  DIGEST_ENCODINGS,
  checksumFileName,
  compareExpected,
  formatChecksumList,
  formatDigest,
  verifyCommand,
  type ComputedDigest,
  type DigestEncoding,
} from "@/tools/hash-generator/digest";
import {
  HashCanceled,
  createHashers,
  hashBytes,
  hashSource,
  type ChunkSource,
  type StreamHasher,
} from "@/tools/hash-generator/engine";
import { readFragment, writeFragment } from "@/lib/fragment";
import { formatBytes } from "@/lib/format";
import { downloadText } from "@/lib/download";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Segmented } from "@/components/ui/segmented";
import { SearchableSelect } from "@/components/ui/searchable-select";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";
import FileDrop from "../FileDrop.vue";
import ProgressBar from "../ProgressBar.vue";

/**
 * Bespoke panel for the hash tool. Text is hashed live as it is typed; files
 * are hashed in 4 MiB slices through the streaming engine, so a multi gigabyte
 * image never sits in memory. Every selected algorithm is computed in the same
 * pass. All digest formatting, the expected-hash comparison and the checksum
 * list come from the pure modules in src/tools/hash-generator; this file only
 * holds state and wires events.
 */
defineProps<{ meta: ToolMeta }>();

const EXAMPLE_TEXT = "The quick brown fox jumps over the lazy dog";
const EXAMPLE_EXPECTED = "d7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592";

const ENCODING_OPTIONS = [
  { value: "hex", label: "hex" },
  { value: "HEX", label: "HEX" },
  { value: "base64", label: "Base64" },
];

/* ---------------------------------------------------------------- */
/* state                                                             */
/* ---------------------------------------------------------------- */

const text = ref("");
const expected = ref("");
const selected = ref<string[]>([...DEFAULT_ALGORITHM_IDS]);
const encoding = ref<DigestEncoding>("hex");
const exampleActive = ref(false);
const mounted = ref(false);
const engineError = ref<string | null>(null);

type JobStatus = "queued" | "hashing" | "done" | "canceled" | "error";

interface FileJob {
  id: number;
  file: File;
  name: string;
  size: number;
  status: JobStatus;
  /** Bytes hashed so far in the current pass. */
  done: number;
  digests: Record<string, Uint8Array>;
  error: string | null;
  /** Flipped to stop the pass that is running for this job. */
  signal: { aborted: boolean } | null;
}

/**
 * Shallow on purpose: a job holds a File and raw digest bytes, which must not
 * be deep proxied. Each job is a shallowReactive, so its top level fields
 * (status, done, digests) still drive the view.
 */
const jobs = shallowRef<FileJob[]>([]);
let nextJobId = 1;

const fileMode = computed(() => jobs.value.length > 0);

/** Digests of the text box, keyed by algorithm id. */
const textDigests = ref<Record<string, Uint8Array>>({});

/* ---------------------------------------------------------------- */
/* algorithm picker                                                  */
/* ---------------------------------------------------------------- */

function toggleAlgorithm(id: string): void {
  const set = new Set(selected.value);
  if (set.has(id)) {
    if (set.size === 1) return;
    set.delete(id);
  } else {
    set.add(id);
  }
  selected.value = normalizeSelection([...set]);
}

function enableAlgorithm(id: string): void {
  if (!selected.value.includes(id)) selected.value = normalizeSelection([...selected.value, id]);
}

function selectDefaults(): void {
  selected.value = [...DEFAULT_ALGORITHM_IDS];
}

function selectAll(): void {
  selected.value = ALGORITHMS.map((algorithm) => algorithm.id);
}

const isDefaultSelection = computed(() => encodeSelection(selected.value) === "");
const allSelected = computed(() => selected.value.length === ALGORITHMS.length);

/* ---------------------------------------------------------------- */
/* text hashing                                                      */
/* ---------------------------------------------------------------- */

/**
 * Hashers for the text box, created once per algorithm and reused. Kept apart
 * from the ones file jobs use: a file pass awaits between chunks, and sharing
 * an instance would let a keystroke reset a hash that is half way through a
 * file.
 */
const textHashers: Record<string, StreamHasher> = {};
let textRun = 0;
let textTimer: ReturnType<typeof setTimeout> | undefined;
const encoder = new TextEncoder();

async function hashText(): Promise<void> {
  const run = ++textRun;
  const ids = [...selected.value];
  try {
    const missing = ids.filter((id) => !textHashers[id]);
    if (missing.length > 0) Object.assign(textHashers, await createHashers(missing));
    if (run !== textRun) return;
    const subset = Object.fromEntries(ids.map((id) => [id, textHashers[id]!]));
    textDigests.value = hashBytes(encoder.encode(text.value), subset);
    engineError.value = null;
  } catch (e) {
    if (run !== textRun) return;
    engineError.value = e instanceof Error ? e.message : String(e);
  }
}

function scheduleTextHash(): void {
  clearTimeout(textTimer);
  textTimer = setTimeout(() => void hashText(), 120);
}

/* ---------------------------------------------------------------- */
/* file hashing                                                      */
/* ---------------------------------------------------------------- */

function fileSource(file: File): ChunkSource {
  return {
    size: file.size,
    read: async (offset, length) =>
      new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
  };
}

function missingFor(job: FileJob): string[] {
  return selected.value.filter((id) => !job.digests[id]);
}

let pumping = false;
let disposed = false;

/** One file at a time, in order; picks up algorithms ticked after a file finished. */
async function pump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      if (disposed) return;
      const job = jobs.value.find(
        (j) => j.status === "queued" || (j.status === "done" && missingFor(j).length > 0),
      );
      if (!job) return;
      await runJob(job);
    }
  } finally {
    pumping = false;
  }
}

async function runJob(job: FileJob): Promise<void> {
  const ids = missingFor(job);
  if (ids.length === 0) {
    job.status = "done";
    return;
  }
  const signal = { aborted: false };
  job.signal = signal;
  job.status = "hashing";
  job.done = 0;
  job.error = null;
  try {
    const hashers = await createHashers(ids);
    const digests = await hashSource(fileSource(job.file), hashers, {
      signal,
      onProgress: (done) => {
        job.done = done;
      },
    });
    job.digests = { ...job.digests, ...digests };
    job.status = "done";
  } catch (e) {
    if (e instanceof HashCanceled) {
      job.status = "canceled";
    } else {
      job.status = "error";
      job.error =
        e instanceof Error && e.name === "ToolError"
          ? e.message
          : "This file could not be read. It may have been moved, or the browser may not have permission to open it.";
    }
  } finally {
    job.signal = null;
  }
}

/** Identity of a picked file, as far as the browser lets a page tell. */
function fileKey(file: File): string {
  return [file.webkitRelativePath || file.name, file.size, file.lastModified].join("|");
}

function onFiles(files: File[]): void {
  if (files.length === 0) return;
  if (exampleActive.value) clearExample();
  // The same file picked or dropped twice is one file, not two rows.
  const seen = new Set(jobs.value.map((job) => fileKey(job.file)));
  const fresh = files.filter((file) => {
    const key = fileKey(file);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (fresh.length === 0) return;
  const added = fresh.map((file) =>
    shallowReactive<FileJob>({
      id: nextJobId++,
      file,
      // A folder drop carries the path inside the folder, which is what a checksum list wants.
      name: file.webkitRelativePath || file.name,
      size: file.size,
      status: "queued",
      done: 0,
      digests: {},
      error: null,
      signal: null,
    }),
  );
  jobs.value = [...jobs.value, ...added];
  void pump();
}

function cancelJob(job: FileJob): void {
  if (job.signal) job.signal.aborted = true;
  else if (job.status === "queued") job.status = "canceled";
}

function retryJob(job: FileJob): void {
  job.status = "queued";
  job.error = null;
  void pump();
}

function removeJob(job: FileJob): void {
  if (job.signal) job.signal.aborted = true;
  jobs.value = jobs.value.filter((j) => j.id !== job.id);
}

function clearFiles(): void {
  for (const job of jobs.value) if (job.signal) job.signal.aborted = true;
  jobs.value = [];
}

const busy = computed(() =>
  jobs.value.some((j) => j.status === "queued" || j.status === "hashing"),
);

function cancelAll(): void {
  for (const job of jobs.value) cancelJob(job);
}

function jobPercent(job: FileJob): number {
  return job.size === 0 ? 100 : (job.done / job.size) * 100;
}

function jobDetail(job: FileJob): string {
  return `${formatBytes(job.done)} of ${formatBytes(job.size)}`;
}

/* ---------------------------------------------------------------- */
/* results                                                           */
/* ---------------------------------------------------------------- */

interface ResultRow {
  id: string;
  label: string;
  insecure: boolean;
  /** Formatted digest, or null while it has not been computed yet. */
  value: string | null;
  matched: boolean;
}

/** Everything computed so far for the selected algorithms, for the comparison. */
const computedDigests = computed<ComputedDigest[]>(() => {
  const out: ComputedDigest[] = [];
  if (fileMode.value) {
    for (const job of jobs.value) {
      for (const id of selected.value) {
        const bytes = job.digests[id];
        if (bytes) out.push({ algorithm: id, bytes, source: job.name });
      }
    }
  } else {
    for (const id of selected.value) {
      const bytes = textDigests.value[id];
      if (bytes) out.push({ algorithm: id, bytes });
    }
  }
  return out;
});

const comparison = computed(() => compareExpected(expected.value, computedDigests.value));

function matchKey(algorithm: string, source: string | undefined): string {
  return `${algorithm}\n${source ?? ""}`;
}

const matchedKeys = computed(() => {
  const result = comparison.value;
  if (result.status !== "match") return new Set<string>();
  return new Set(result.matches.map((m) => matchKey(m.algorithm, m.source)));
});

function rowsFor(digests: Record<string, Uint8Array>, source: string | undefined): ResultRow[] {
  return selected.value.map((id) => {
    const bytes = digests[id];
    return {
      id,
      label: algorithmLabel(id),
      insecure: getAlgorithm(id)?.insecure ?? false,
      value: bytes ? formatDigest(bytes, encoding.value) : null,
      matched: matchedKeys.value.has(matchKey(id, source)),
    };
  });
}

/**
 * Stands in for a digest that is not computed yet (the server render, and the
 * first moment after mount) with invisible text of the same length, so the
 * card does not grow when the real value lands.
 */
function placeholderFor(id: string): string {
  const bytes = getAlgorithm(id)?.bytes ?? 32;
  return "0".repeat(encoding.value === "base64" ? Math.ceil(bytes / 3) * 4 : bytes * 2);
}

const textRows = computed(() => rowsFor(textDigests.value, undefined));

function rowsText(rows: ResultRow[]): string {
  return rows
    .filter((row) => row.value !== null)
    .map((row) => `${row.label}: ${row.value}`)
    .join("\n");
}

/** The headline of the comparison badge. */
const matchSummary = computed(() => {
  const result = comparison.value;
  if (result.status !== "match") return "";
  const names = result.matches.map((m) =>
    m.source && jobs.value.length > 1
      ? `${algorithmLabel(m.algorithm)} of ${m.source}`
      : algorithmLabel(m.algorithm),
  );
  return `Match: ${names.join(", ")}`;
});

/** "A", "A or B", "A, B, or C". */
function listWords(items: string[], joiner: "or" | "and"): string {
  if (items.length <= 2) return items.join(` ${joiner} `);
  return `${items.slice(0, -1).join(", ")}, ${joiner} ${items.at(-1)}`;
}

const mismatchText = computed(() => {
  const result = comparison.value;
  if (result.status !== "mismatch") return "";
  if (result.likely.length === 0) {
    return "No match. The length of this value does not fit any algorithm offered here.";
  }
  const likely = listWords(
    result.likely.map((a) => a.label),
    "or",
  );
  if (result.compared.length === 0) {
    const verb = result.likely.length === 1 ? "is" : "are";
    return `Not compared yet. By its length this looks like ${likely}, which ${verb} not turned on.`;
  }
  if (result.compared.length === 1) {
    return `No match. By its length this looks like ${likely}, and the ${result.compared[0]!.label} computed here is different.`;
  }
  const compared = listWords(
    result.compared.map((a) => a.label),
    "and",
  );
  return `No match. By its length this looks like ${likely}, and the ${compared} digests computed here are all different.`;
});

/** Algorithms a miss could still match, offered as one click buttons. */
const suggestAlgorithms = computed(() => {
  const result = comparison.value;
  return result.status === "mismatch" ? result.notComputed : [];
});

/* ---------------------------------------------------------------- */
/* checksum list                                                     */
/* ---------------------------------------------------------------- */

const listAlgorithm = ref("sha256");

watch(
  selected,
  (ids) => {
    if (!ids.includes(listAlgorithm.value)) {
      listAlgorithm.value = ids.includes("sha256") ? "sha256" : ids[0]!;
    }
  },
  { immediate: true },
);

const listSpec = computed<SelectOptionSpec>(() => ({
  kind: "select",
  id: "hash-list-algorithm",
  label: "Checksum list algorithm",
  default: listAlgorithm.value,
  options: selected.value.map((id) => ({ value: id, label: algorithmLabel(id), synonyms: [id] })),
}));

const checksumList = computed(() =>
  formatChecksumList(
    jobs.value
      .filter((job) => job.digests[listAlgorithm.value])
      .map((job) => ({ name: job.name, bytes: job.digests[listAlgorithm.value]! })),
  ),
);

const listCommand = computed(() => verifyCommand(listAlgorithm.value));

function downloadList(): void {
  downloadText(checksumList.value, checksumFileName(listAlgorithm.value));
}

/* ---------------------------------------------------------------- */
/* example                                                           */
/* ---------------------------------------------------------------- */

function applyExample(): void {
  exampleActive.value = true;
  text.value = EXAMPLE_TEXT;
  expected.value = EXAMPLE_EXPECTED;
}

function clearExample(): void {
  exampleDismissed = true;
  exampleActive.value = false;
  text.value = "";
  expected.value = "";
}

/* ---------------------------------------------------------------- */
/* fragment                                                          */
/* ---------------------------------------------------------------- */

let fragmentTimer: ReturnType<typeof setTimeout> | undefined;

function syncFragment(): void {
  if (!mounted.value) return;
  // An untouched example is a suggestion, not the visitor's state.
  if (exampleActive.value) return;
  const opts: Record<string, string> = {};
  const algorithms = encodeSelection(selected.value);
  if (algorithms) opts.a = algorithms;
  if (encoding.value !== "hex") opts.e = encoding.value;
  if (expected.value.trim()) opts.v = expected.value.trim();
  // The text is deliberately not written. People paste passwords and API keys
  // into a hasher, and the address bar is browser history. Settings and the
  // (public) expected hash still round trip, and a link that carries `i` is
  // still read on load.
  writeFragment({ opts });
}

function scheduleFragment(): void {
  clearTimeout(fragmentTimer);
  fragmentTimer = setTimeout(syncFragment, 200);
}

watch(text, (value) => {
  if (exampleActive.value && value !== EXAMPLE_TEXT) {
    exampleActive.value = false;
    // The example's compare value belongs to the example text. Left behind, it
    // would greet the visitor's own text with a red "No match". exampleActive
    // is only still true here when the compare box was never touched.
    if (expected.value === EXAMPLE_EXPECTED) expected.value = "";
  }
  scheduleTextHash();
  scheduleFragment();
});
watch(expected, (value) => {
  if (exampleActive.value && value !== EXAMPLE_EXPECTED) exampleActive.value = false;
  scheduleFragment();
});
watch(selected, () => {
  void hashText();
  void pump();
  scheduleFragment();
});
watch(encoding, scheduleFragment);

onMounted(() => {
  const frag = readFragment();
  const hasInput = frag.input !== undefined && frag.input !== "";
  if (hasInput) text.value = frag.input!;
  selected.value = decodeSelection(frag.opts.a);
  const wanted = frag.opts.e as DigestEncoding | undefined;
  if (wanted && DIGEST_ENCODINGS.includes(wanted)) encoding.value = wanted;
  // `verify` is the option id links carried before this panel existed.
  const sharedExpected = frag.opts.v ?? frag.opts.verify;
  if (sharedExpected) expected.value = sharedExpected;

  const sharedLink = hasInput || Boolean(sharedExpected);
  if (!sharedLink && !exampleDismissed) applyExample();

  mounted.value = true;
  void hashText();
});

onBeforeUnmount(() => {
  disposed = true;
  clearTimeout(textTimer);
  clearTimeout(fragmentTimer);
  for (const job of jobs.value) if (job.signal) job.signal.aborted = true;
});

const textStats = computed(() => {
  const bytes = encoder.encode(text.value).length;
  return `${text.value.length.toLocaleString("en-US")} characters, ${formatBytes(bytes)} as UTF-8`;
});
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <!-- input -->
    <FileDrop
      bare
      multiple
      :interactive="false"
      class="rounded-[10px] focus-within:ring-3 focus-within:ring-ring/50"
      @files="onFiles"
    >
      <template #default="{ open }">
        <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2" @click.stop>
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <label
              v-if="!fileMode"
              for="hash-text-input"
              class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
              >Text</label
            >
            <span
              v-else
              class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
              >{{ jobs.length === 1 ? "1 file" : `${jobs.length} files` }}</span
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
                @click="clearExample"
              >
                <X class="size-3.5" aria-hidden="true" />
              </button>
            </span>
          </div>
          <div class="flex flex-wrap items-center gap-1">
            <Button v-if="busy" variant="ghost" size="sm" @click="cancelAll">Cancel</Button>
            <Button v-if="fileMode" variant="ghost" size="sm" @click="clearFiles">
              Hash text instead
            </Button>
            <Button variant="outline" size="sm" @click="open">
              {{ fileMode ? "Add files" : "Hash files" }}
            </Button>
          </div>
        </div>

        <template v-if="!fileMode">
          <Textarea
            id="hash-text-input"
            v-model="text"
            placeholder="Type or paste text, or drop files anywhere in this box"
            spellcheck="false"
            autocapitalize="off"
            autocomplete="off"
            class="max-h-80 min-h-28 overflow-y-auto border-0 bg-transparent font-mono text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <p class="px-3 pb-2 text-xs text-muted-foreground tabular-nums" @click.stop>
            {{ textStats }}
            <span v-if="text !== ''">(kept out of the address bar and share link)</span>
          </p>
        </template>
        <p v-else class="px-3 pt-1 pb-3 text-xs text-muted-foreground" @click.stop>
          Files are read in small slices on this device, so size is limited only by patience. Drop
          more files here to add them.
        </p>
      </template>
    </FileDrop>

    <!-- algorithms -->
    <div class="flex flex-col gap-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span
          id="hash-algorithms-label"
          class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >Algorithms</span
        >
        <div class="flex items-center gap-1">
          <Button variant="ghost" size="sm" :disabled="isDefaultSelection" @click="selectDefaults">
            Defaults
          </Button>
          <Button variant="ghost" size="sm" :disabled="allSelected" @click="selectAll">
            All
          </Button>
        </div>
      </div>
      <div role="group" aria-labelledby="hash-algorithms-label" class="flex flex-wrap gap-1.5">
        <button
          v-for="algorithm in ALGORITHMS"
          :key="algorithm.id"
          type="button"
          :aria-pressed="selected.includes(algorithm.id)"
          class="inline-flex h-8 items-center gap-1 rounded-[8px] border px-2.5 text-xs font-medium transition-colors duration-[120ms] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          :class="
            selected.includes(algorithm.id)
              ? 'border-transparent bg-[image:var(--grad-brand)] text-primary-foreground'
              : 'bg-card text-muted-foreground hover:bg-accent hover:text-foreground'
          "
          @click="toggleAlgorithm(algorithm.id)"
        >
          <Check v-if="selected.includes(algorithm.id)" class="size-3.5" aria-hidden="true" />
          {{ algorithm.label }}
        </button>
      </div>
    </div>

    <!-- encoding + compare -->
    <div class="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-end">
      <div class="flex flex-col gap-2">
        <span
          id="hash-encoding-label"
          class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >Output</span
        >
        <Segmented
          :model-value="encoding"
          :options="ENCODING_OPTIONS"
          aria-labelledby="hash-encoding-label"
          @update:model-value="(v: string) => (encoding = v as DigestEncoding)"
        />
      </div>
      <div class="flex min-w-0 flex-col gap-2">
        <label
          for="hash-expected"
          class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >Compare with</label
        >
        <Input
          id="hash-expected"
          :model-value="expected"
          type="text"
          spellcheck="false"
          autocapitalize="off"
          autocomplete="off"
          placeholder="Paste the hash you were given"
          class="font-mono text-sm"
          aria-describedby="hash-compare-status"
          @update:model-value="(v) => (expected = String(v))"
        />
      </div>
    </div>

    <div id="hash-compare-status" aria-live="polite">
      <div
        v-if="comparison.status === 'empty'"
        class="rounded-[10px] border border-transparent bg-secondary/60 px-3 py-2 text-sm text-muted-foreground"
      >
        Paste a published hash above to check it against every digest below.
      </div>
      <div
        v-else-if="comparison.status === 'match'"
        class="flex items-center gap-2 rounded-[10px] border border-[color:var(--positive)]/40 bg-[color:var(--positive)]/10 px-3 py-2 text-sm font-medium text-[color:var(--positive)]"
      >
        <Check class="size-4 shrink-0" aria-hidden="true" />
        <span class="min-w-0 break-words">{{ matchSummary }}</span>
      </div>
      <div
        v-else-if="comparison.status === 'mismatch' && busy"
        class="rounded-[10px] bg-secondary/60 px-3 py-2 text-sm text-muted-foreground"
      >
        No match so far. Still hashing.
      </div>
      <div
        v-else-if="comparison.status === 'mismatch'"
        class="flex flex-col gap-2 rounded-[10px] border px-3 py-2 text-sm"
        :class="
          comparison.compared.length === 0 && suggestAlgorithms.length > 0
            ? 'bg-secondary/60 text-muted-foreground'
            : 'border-destructive/50 bg-destructive/5 text-destructive'
        "
      >
        <div class="flex items-start gap-2 font-medium">
          <TriangleAlert class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span class="min-w-0 break-words">{{ mismatchText }}</span>
        </div>
        <div v-if="suggestAlgorithms.length > 0" class="flex flex-wrap items-center gap-1.5">
          <span class="text-xs text-muted-foreground">Also try:</span>
          <Button
            v-for="algorithm in suggestAlgorithms"
            :key="algorithm.id"
            variant="outline"
            size="sm"
            @click="enableAlgorithm(algorithm.id)"
          >
            Turn on {{ algorithm.label }}
          </Button>
        </div>
      </div>
      <div
        v-else-if="comparison.status === 'invalid'"
        class="rounded-[10px] bg-secondary/60 px-3 py-2 text-sm text-muted-foreground"
      >
        That does not look like a hash yet. Paste the hex or Base64 value, a line from a checksum
        file, or an SRI string.
      </div>
    </div>

    <ErrorBanner
      v-if="engineError"
      :message="engineError"
      hint="Reload the page and try again. The hashing engine could not start."
    />

    <!-- text results -->
    <section
      v-if="!fileMode"
      aria-label="Digests"
      class="rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
    >
      <div class="flex items-center justify-between px-3 pt-2">
        <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
          {{ text === "" ? "Digests of empty input" : "Digests" }}
        </span>
        <CopyButton :text="rowsText(textRows)" label="Copy all" />
      </div>
      <ul class="flex flex-col px-3 pb-2">
        <li
          v-for="row in textRows"
          :key="row.id"
          class="flex flex-col gap-0.5 border-b border-border/60 py-2 last:border-b-0 sm:grid sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-start sm:gap-3"
        >
          <span class="flex items-center gap-1.5 pt-0.5 text-xs font-medium text-muted-foreground">
            {{ row.label }}
            <span
              v-if="row.matched"
              class="rounded-full bg-[color:var(--positive)]/15 px-1.5 py-0.5 text-[11px] font-semibold text-[color:var(--positive)]"
              >Match</span
            >
          </span>
          <code
            class="min-w-0 font-mono text-sm break-all select-all"
            :class="row.matched ? 'text-[color:var(--positive)]' : ''"
            ><span v-if="row.value === null" class="invisible" aria-hidden="true">{{
              placeholderFor(row.id)
            }}</span
            ><template v-else>{{ row.value }}</template></code
          >
          <!-- Always rendered so the row keeps its height before the digest lands. -->
          <CopyButton
            class="self-end sm:self-start"
            :class="row.value === null ? 'invisible' : ''"
            :disabled="row.value === null"
            :text="row.value ?? ''"
            :aria-label="`Copy ${row.label}`"
          />
        </li>
      </ul>
    </section>

    <!-- file results -->
    <template v-else>
      <section
        v-for="job in jobs"
        :key="job.id"
        :aria-label="job.name"
        class="rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
      >
        <div class="flex items-start justify-between gap-2 px-3 pt-2">
          <div class="flex min-w-0 items-center gap-2">
            <FileText class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="min-w-0 text-sm font-medium break-all">{{ job.name }}</span>
            <span class="shrink-0 text-xs text-muted-foreground tabular-nums">{{
              formatBytes(job.size)
            }}</span>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <Button
              v-if="job.status === 'hashing' || job.status === 'queued'"
              variant="ghost"
              size="sm"
              @click="cancelJob(job)"
            >
              Cancel
            </Button>
            <Button
              v-if="job.status === 'canceled' || job.status === 'error'"
              variant="ghost"
              size="sm"
              @click="retryJob(job)"
            >
              Retry
            </Button>
            <CopyButton
              v-if="job.status === 'done'"
              :text="rowsText(rowsFor(job.digests, job.name))"
              label="Copy all"
              :aria-label="`Copy all digests of ${job.name}`"
            />
            <button
              type="button"
              :aria-label="`Remove ${job.name}`"
              class="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-[120ms] outline-none hover:bg-card hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              @click="removeJob(job)"
            >
              <X class="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div v-if="job.status === 'hashing'" class="px-3 pt-2">
          <ProgressBar
            :value="jobPercent(job)"
            label="Hashing"
            :detail="jobDetail(job)"
            size="sm"
            track="card"
          />
        </div>
        <p v-else-if="job.status === 'queued'" class="px-3 pt-2 text-xs text-muted-foreground">
          Waiting for the file before it.
        </p>
        <p v-else-if="job.status === 'canceled'" class="px-3 pt-2 text-xs text-muted-foreground">
          Canceled. Retry to hash it from the start.
        </p>
        <div v-else-if="job.status === 'error'" class="px-3 pt-2">
          <ErrorBanner :message="job.error ?? 'This file could not be hashed.'" />
        </div>

        <ul class="flex flex-col px-3 pb-2">
          <li
            v-for="row in rowsFor(job.digests, job.name)"
            :key="row.id"
            class="flex flex-col gap-0.5 border-b border-border/60 py-2 last:border-b-0 sm:grid sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-start sm:gap-3"
          >
            <span
              class="flex items-center gap-1.5 pt-0.5 text-xs font-medium text-muted-foreground"
            >
              {{ row.label }}
              <span
                v-if="row.matched"
                class="rounded-full bg-[color:var(--positive)]/15 px-1.5 py-0.5 text-[11px] font-semibold text-[color:var(--positive)]"
                >Match</span
              >
            </span>
            <code
              class="min-w-0 font-mono text-sm break-all"
              :class="[
                row.value === null ? 'text-muted-foreground' : 'select-all',
                row.matched ? 'text-[color:var(--positive)]' : '',
              ]"
              >{{ row.value ?? (job.status === "hashing" ? "hashing" : "not computed") }}</code
            >
            <CopyButton
              v-if="row.value !== null"
              class="self-end sm:self-start"
              :text="row.value"
              :aria-label="`Copy ${row.label} of ${job.name}`"
            />
          </li>
        </ul>
      </section>

      <!-- checksum list -->
      <section
        v-if="checksumList"
        aria-label="Checksum list"
        class="rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <span
              id="hash-list-label"
              class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
              >Checksum list</span
            >
            <SearchableSelect
              v-if="selected.length > 1"
              class="w-40"
              :spec="listSpec"
              :model-value="listAlgorithm"
              aria-labelledby="hash-list-label"
              @update:model-value="(v: string) => (listAlgorithm = v)"
            />
          </div>
          <div class="flex items-center gap-1">
            <CopyButton :text="checksumList" label="Copy" />
            <Button variant="ghost" size="sm" @click="downloadList">
              <Download class="size-4" aria-hidden="true" />
              Download
            </Button>
          </div>
        </div>
        <pre
          tabindex="0"
          class="max-h-60 overflow-auto px-3 py-2 font-mono text-sm whitespace-pre outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >{{ checksumList }}</pre>
        <p v-if="listCommand" class="px-3 pb-2 text-xs text-muted-foreground">
          Save it next to the files and check them later with
          <code class="font-mono">{{ listCommand }}</code>
        </p>
      </section>
    </template>
  </div>
</template>

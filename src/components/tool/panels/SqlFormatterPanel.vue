<script setup lang="ts">
/**
 * Bespoke panel for the SQL formatter: query on the left, formatted (or
 * minified) result on the right, live.
 *
 * `run()` in src/tools/sql-formatter/index.ts does all the work, including the
 * minify mode; `errorPosition` reads the line and column out of a parse error
 * so the offending row can be marked. State uses the generic shell's fragment
 * format, so older shared links load unchanged.
 *
 * A large script is formatted in a module worker (src/lib/sql-format-worker.ts)
 * a statement batch at a time, so the tab never locks: the panel shows
 * progress and elapsed time, and Cancel terminates the worker. Where workers
 * are unavailable the same pure function runs inline.
 */
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { ToolError, type OptionSpec, type ToolMeta } from "@/tools/types";
import {
  errorPosition,
  run,
  type SqlErrorPosition,
  type SqlFormatOpts,
} from "@/tools/sql-formatter/index";
import { Button } from "@/components/ui/button";
import CodePane from "../CodePane.vue";
import ErrorBanner from "../ErrorBanner.vue";
import ProgressBar from "../ProgressBar.vue";
import OptionControl from "../OptionControl.vue";
import { useTransformState } from "../useTransformState";

const props = defineProps<{ meta: ToolMeta }>();

const output = ref("");
const error = ref<{ message: string; hint?: string } | null>(null);
const position = ref<SqlErrorPosition | null>(null);
const sourcePane = ref<InstanceType<typeof CodePane> | null>(null);

/** Inputs at least this long are formatted off the main thread. */
const WORKER_MIN = 50_000;

/* worker job state */
const busy = ref(false);
const canceled = ref(false);
const progress = ref<{ done: number; total: number } | null>(null);
const elapsed = ref(0);
let worker: Worker | null = null;
let workerBroken = false;
let jobId = 0;
let startedAt = 0;
let ticker: ReturnType<typeof setInterval> | undefined;

// After the job state above: the composable runs `format` once during setup
// (so the example renders on the server), and that needs these initialized.
const { input, opts, exampleActive, clearExample, paused, convertNow } = useTransformState(
  props.meta,
  format,
);

function stopWorker(): void {
  worker?.terminate();
  worker = null;
  busy.value = false;
  progress.value = null;
  clearInterval(ticker);
}

function showResult(result: string): void {
  output.value = result;
  error.value = null;
  position.value = null;
}

function showError(message: string, fix?: string): void {
  output.value = "";
  error.value = { message, hint: fix };
  position.value = errorPosition(message);
}

function formatInline(text: string, options: SqlFormatOpts): void {
  try {
    showResult(run(text, options));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    showError(message, e instanceof ToolError ? e.fix : undefined);
  }
}

function startWorker(): Worker | null {
  if (workerBroken || typeof Worker === "undefined") return null;
  try {
    return new Worker(new URL("../../../lib/sql-format-worker.ts", import.meta.url), {
      type: "module",
    });
  } catch {
    workerBroken = true;
    return null;
  }
}

function formatInWorker(text: string, options: SqlFormatOpts): boolean {
  stopWorker();
  const created = startWorker();
  if (!created) return false;
  worker = created;
  const id = ++jobId;
  busy.value = true;
  canceled.value = false;
  progress.value = null;
  startedAt = Date.now();
  elapsed.value = 0;
  ticker = setInterval(() => {
    elapsed.value = Math.floor((Date.now() - startedAt) / 1000);
  }, 500);
  created.onmessage = (event: MessageEvent) => {
    const data = event.data as {
      id: number;
      progress?: { done: number; total: number };
      result?: string;
      error?: { message: string; fix?: string };
    };
    if (data.id !== id) return;
    if (data.progress) {
      progress.value = data.progress;
      return;
    }
    stopWorker();
    if (data.error) showError(data.error.message, data.error.fix);
    else showResult(data.result ?? "");
  };
  created.onerror = () => {
    // The worker script failed to load or crashed: say so rather than lock
    // the tab with an inline run of a script this size.
    workerBroken = true;
    stopWorker();
    showError(
      "The formatter stopped before it finished.",
      "Try again, or format a smaller part of the script.",
    );
  };
  // Plain data only: a reactive proxy cannot be cloned into the worker.
  created.postMessage({ id, text, opts: { ...options } });
  return true;
}

function format(text: string, raw: Record<string, unknown>): void {
  const options = { ...raw } as SqlFormatOpts;
  if (!text.trim()) {
    stopWorker();
    showResult("");
    return;
  }
  if (text.length >= WORKER_MIN && formatInWorker(text, options)) return;
  stopWorker();
  formatInline(text, options);
}

function cancel(): void {
  stopWorker();
  canceled.value = true;
}

// A new edit makes a canceled run irrelevant; the next run replaces it.
// A run still going on the old text is wasted work too, so it stops.
watch(input, () => {
  canceled.value = false;
  if (busy.value) stopWorker();
});

onBeforeUnmount(stopWorker);

/** The result on screen does not match the input right now. */
const stale = computed(() => paused.value || busy.value || canceled.value);

const PAUSED_MESSAGE =
  "Live formatting is paused for an input this large so typing stays responsive. Formatting runs in the background and can be canceled.";
const CANCELED_MESSAGE =
  "The result shown is from the earlier input. Format again whenever you are ready.";

const progressValue = computed(() =>
  progress.value ? Math.round((progress.value.done / progress.value.total) * 100) : undefined,
);
const progressDetail = computed(() => {
  const parts: string[] = [];
  if (progress.value && progress.value.total > 1) {
    parts.push(`${progress.value.done} of ${progress.value.total} batches`);
  }
  parts.push(`${elapsed.value} s`);
  return parts.join(", ");
});

const minifying = computed(() => String(opts.value.mode) === "minify");

/**
 * Minify ignores the formatting knobs. They stay in place, disabled, so the
 * row does not reflow when the mode flips; the dialect stays live because it
 * decides whether "#" starts a comment.
 */
const FORMAT_ONLY = new Set(["keywordCase", "tabWidth", "linesBetweenQueries", "expressionWidth"]);
function idle(spec: OptionSpec): boolean {
  return minifying.value && FORMAT_ONLY.has(spec.id);
}
/** Mode first: it decides which of the other controls apply. */
const visibleOptions = computed(() => {
  const all = props.meta.options ?? [];
  return [...all.filter((s) => s.id === "mode"), ...all.filter((s) => s.id !== "mode")];
});

function goToError(): void {
  const at = position.value;
  if (at) void sourcePane.value?.jumpTo(at.line, at.column);
}
</script>

<template>
  <div class="flex flex-col gap-4 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <div class="flex flex-wrap items-end gap-3">
      <fieldset
        v-for="spec in visibleOptions"
        :key="spec.id"
        :disabled="idle(spec)"
        class="min-w-0 transition-opacity duration-[120ms]"
        :class="[
          spec.kind === 'number' ? 'w-36' : spec.id === 'dialect' ? 'min-w-52' : '',
          idle(spec) ? 'opacity-50' : '',
        ]"
      >
        <OptionControl v-model="opts[spec.id]" :spec="spec" />
      </fieldset>
    </div>
    <p v-if="minifying" class="-mt-2 text-xs text-muted-foreground">
      Minify removes every comment and collapses whitespace. Text inside quotes is left exactly as
      written.
    </p>

    <ErrorBanner
      v-if="(paused || canceled) && !busy"
      variant="info"
      :title="canceled ? 'Formatting canceled' : 'Large input'"
      :message="canceled ? CANCELED_MESSAGE : PAUSED_MESSAGE"
    >
      <Button size="sm" @click="convertNow">{{ canceled ? "Format again" : "Convert now" }}</Button>
    </ErrorBanner>

    <div
      v-if="busy"
      class="flex flex-wrap items-center gap-3 rounded-[10px] bg-secondary px-3 py-2 shadow-[var(--sh-inset)]"
      data-testid="sql-busy"
    >
      <ProgressBar
        class="min-w-48 flex-1"
        track="card"
        label="Formatting"
        :value="progressValue"
        :detail="progressDetail"
      />
      <Button variant="outline" size="sm" @click="cancel">Cancel</Button>
    </div>

    <div class="grid gap-4 lg:grid-cols-2">
      <CodePane
        ref="sourcePane"
        v-model="input"
        label="SQL"
        placeholder="Paste a query or a batch of statements here, or drop a .sql file..."
        accept=".sql,.txt,text/*"
        :error-line="position?.line ?? null"
        :example-active="exampleActive"
        @clear-example="clearExample"
      />
      <CodePane
        :model-value="output"
        :label="minifying ? 'Minified' : 'Formatted'"
        readonly
        :stale="stale"
        :stale-note="busy ? 'Formatting. This result is from the earlier input.' : undefined"
        :wrap-default="minifying"
        placeholder="The result appears here."
        :filename="minifying ? 'query.min.sql' : 'query.sql'"
        mime="application/sql"
      />
    </div>

    <ErrorBanner v-if="error" :message="error.message" :hint="error.hint">
      <div v-if="position" class="flex flex-wrap items-center gap-2">
        <span class="font-mono text-xs"
          >Line {{ position.line }}, column {{ position.column }}</span
        >
        <Button variant="outline" size="sm" @click="goToError">Go to line</Button>
      </div>
    </ErrorBanner>
  </div>
</template>

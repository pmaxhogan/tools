<script setup lang="ts">
/**
 * Bespoke panel for the data format converter: source on the left, result on
 * the right, converting live.
 *
 * Everything that decides anything lives in the pure layer
 * (src/tools/data-format-converter/index.ts): `convertDocument` is `run()` plus
 * the detected source format and the loss notes, and `errorPosition` finds the
 * line a failed parse stopped on. This file only renders and wires events.
 * State uses the generic shell's fragment format, so older shared links load.
 */
import { computed, ref } from "vue";
import { ArrowLeftRight } from "@lucide/vue";
import { ToolError, type OptionSpec, type ToolMeta } from "@/tools/types";
import {
  convertDocument,
  errorPosition,
  type ConvertOpts,
  type DataFormat,
  type ErrorPosition,
} from "@/tools/data-format-converter/index";
import { Button } from "@/components/ui/button";
import CodePane from "../CodePane.vue";
import ErrorBanner from "../ErrorBanner.vue";
import OptionControl from "../OptionControl.vue";
import { useTransformState } from "../useTransformState";

const props = defineProps<{ meta: ToolMeta }>();

const FORMAT_LABEL: Record<DataFormat, string> = {
  csv: "CSV",
  json: "JSON",
  yaml: "YAML",
  toml: "TOML",
};
const MIME: Record<DataFormat, string> = {
  csv: "text/csv",
  json: "application/json",
  yaml: "application/yaml",
  toml: "application/toml",
};

const output = ref("");
const detected = ref<DataFormat | null>(null);
const notes = ref<string[]>([]);
const error = ref<{ message: string; hint?: string } | null>(null);
const position = ref<ErrorPosition | null>(null);
const sourcePane = ref<InstanceType<typeof CodePane> | null>(null);

const { input, opts, exampleActive, clearExample, flush, paused, convertNow } = useTransformState(
  props.meta,
  convert,
);

function convert(text: string, raw: Record<string, unknown>): void {
  if (!text.trim()) {
    output.value = "";
    detected.value = null;
    notes.value = [];
    error.value = null;
    position.value = null;
    return;
  }
  const options = raw as ConvertOpts;
  try {
    const result = convertDocument(text, options);
    output.value = result.output;
    detected.value = result.from;
    notes.value = result.notes;
    error.value = null;
    position.value = null;
  } catch (e) {
    output.value = "";
    notes.value = [];
    detected.value = null;
    error.value =
      e instanceof ToolError
        ? { message: e.message, hint: e.fix }
        : { message: e instanceof Error ? e.message : String(e) };
    // An explicit source format has one parser to ask for a position. Under
    // auto detect, text that opens with a brace or bracket was almost surely
    // meant as JSON, so the JSON parser's complaint is the useful one.
    const guess: DataFormat | null =
      options.from !== "auto" ? options.from : /^\s*[{[]/.test(text) ? "json" : null;
    position.value = guess ? errorPosition(text, guess, options.csvHeader) : null;
  }
}

const from = computed(() => String(opts.value.from));
const to = computed(() => String(opts.value.to) as DataFormat);
/** The format the source actually is: the explicit pick, or what detection chose. */
const sourceFormat = computed<DataFormat | null>(() =>
  from.value === "auto" ? detected.value : (from.value as DataFormat),
);

/** An option only shows when it changes something for the formats in play. */
function relevant(spec: OptionSpec): boolean {
  if (spec.id === "indent") return to.value === "json" || to.value === "yaml";
  if (spec.id === "csvHeader") return from.value === "auto" || from.value === "csv";
  return true;
}
const visibleOptions = computed(() => (props.meta.options ?? []).filter(relevant));

const detectedLabel = computed(() =>
  from.value === "auto" && detected.value ? `Detected ${FORMAT_LABEL[detected.value]}` : "",
);

const positionLabel = computed(() => {
  const at = position.value;
  if (!at) return "";
  return at.column ? `Line ${at.line}, column ${at.column}` : `Line ${at.line}`;
});

function goToError(): void {
  const at = position.value;
  if (at) void sourcePane.value?.jumpTo(at.line, at.column ?? 1);
}

/**
 * Makes the result the new source, converting back the other way: the old
 * target becomes the explicit source format and the old source the target.
 */
function swap(): void {
  if (!output.value) return;
  const previousSource = sourceFormat.value;
  const previousTarget = to.value;
  input.value = output.value;
  opts.value.from = previousTarget;
  if (previousSource) opts.value.to = previousSource;
  flush();
}
</script>

<template>
  <div class="flex flex-col gap-4 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <div class="flex flex-wrap items-end gap-3">
      <div
        v-for="spec in visibleOptions"
        :key="spec.id"
        :class="spec.kind === 'number' ? 'w-24' : spec.kind === 'select' ? 'min-w-40' : ''"
      >
        <OptionControl v-model="opts[spec.id]" :spec="spec" />
      </div>
      <Button variant="outline" size="sm" :disabled="!output" @click="swap">
        <ArrowLeftRight class="size-4" aria-hidden="true" />
        Swap
      </Button>
      <span v-if="detectedLabel" class="pb-1.5 text-xs text-muted-foreground" role="status">
        {{ detectedLabel }}
      </span>
    </div>

    <ErrorBanner
      v-if="paused"
      variant="info"
      title="Large input"
      message="Live conversion is paused for an input this large so typing stays responsive. Converting it can take a few seconds, and the page may not respond until it finishes. The result shown is from the earlier input."
    >
      <Button size="sm" @click="convertNow">Convert now</Button>
    </ErrorBanner>

    <div class="grid gap-4 lg:grid-cols-2">
      <CodePane
        ref="sourcePane"
        v-model="input"
        :label="sourceFormat ? `Source (${FORMAT_LABEL[sourceFormat]})` : 'Source'"
        placeholder="Paste CSV, JSON, YAML, or TOML here, or drop a file..."
        accept=".json,.yaml,.yml,.toml,.csv,.tsv,.txt,text/*,application/json"
        :error-line="position?.line ?? null"
        :example-active="exampleActive"
        @clear-example="clearExample"
      />
      <CodePane
        :model-value="output"
        :label="`Result (${FORMAT_LABEL[to]})`"
        readonly
        :stale="paused"
        placeholder="The converted document appears here."
        :filename="`converted.${to === 'yaml' ? 'yaml' : to}`"
        :mime="MIME[to]"
      />
    </div>

    <ErrorBanner v-if="error" :message="error.message" :hint="error.hint">
      <div v-if="position" class="flex flex-wrap items-center gap-2">
        <span class="font-mono text-xs">{{ positionLabel }}</span>
        <Button variant="outline" size="sm" @click="goToError">Go to line</Button>
      </div>
    </ErrorBanner>

    <ErrorBanner
      v-if="!error && notes.length"
      variant="info"
      title="Not everything carries across"
      :message="notes.join(' ')"
    />
  </div>
</template>

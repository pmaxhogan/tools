<script setup lang="ts">
/**
 * Bespoke panel for JSON to Types: sample JSON on the left, generated code on
 * the right, live.
 *
 * `run()` in src/tools/json-to-typescript/index.ts generates every target;
 * `jsonErrorPosition` finds where a sample stops being valid JSON so the line
 * can be marked. State uses the generic shell's fragment format, so older
 * shared links load unchanged.
 */
import { computed, ref } from "vue";
import { ToolError, type OptionSpec, type ToolMeta } from "@/tools/types";
import {
  jsonErrorPosition,
  run,
  type JsonErrorPosition,
  type JsonToTypesOpts,
} from "@/tools/json-to-typescript/index";
import { Button } from "@/components/ui/button";
import CodePane from "../CodePane.vue";
import ErrorBanner from "../ErrorBanner.vue";
import OptionControl from "../OptionControl.vue";
import { useTransformState } from "../useTransformState";

const props = defineProps<{ meta: ToolMeta }>();

const TARGETS: Record<string, { label: string; ext: string; mime: string }> = {
  typescript: { label: "TypeScript", ext: "ts", mime: "text/plain" },
  zod: { label: "Zod", ext: "ts", mime: "text/plain" },
  kotlin: { label: "Kotlin", ext: "kt", mime: "text/plain" },
  "json-schema": { label: "JSON Schema", ext: "schema.json", mime: "application/json" },
};

const output = ref("");
const error = ref<{ message: string; hint?: string } | null>(null);
const position = ref<JsonErrorPosition | null>(null);
const sourcePane = ref<InstanceType<typeof CodePane> | null>(null);

const { input, opts, exampleActive, clearExample, paused, convertNow } = useTransformState(
  props.meta,
  generate,
);

function generate(text: string, raw: Record<string, unknown>): void {
  if (!text.trim()) {
    output.value = "";
    error.value = null;
    position.value = null;
    return;
  }
  try {
    output.value = run(text, raw as JsonToTypesOpts);
    error.value = null;
    position.value = null;
  } catch (e) {
    output.value = "";
    const message = e instanceof Error ? e.message : String(e);
    error.value = e instanceof ToolError ? { message, hint: e.fix } : { message };
    position.value =
      e instanceof ToolError && e.code === "invalid-json" ? jsonErrorPosition(text) : null;
  }
}

const target = computed(() => TARGETS[String(opts.value.target)] ?? TARGETS.typescript!);

/** The declaration knobs only mean something for the TypeScript target. */
const TS_ONLY = new Set(["declaration", "readonlyProps", "exportTypes"]);
function relevant(spec: OptionSpec): boolean {
  return !(TS_ONLY.has(spec.id) && String(opts.value.target) !== "typescript");
}
const visibleOptions = computed(() => (props.meta.options ?? []).filter(relevant));

const filename = computed(() => {
  const root = String(opts.value.rootName ?? "").trim() || "Root";
  const safe = root.replace(/[^A-Za-z0-9_-]+/g, "") || "Root";
  return `${safe}.${target.value.ext}`;
});

function goToError(): void {
  const at = position.value;
  if (at) void sourcePane.value?.jumpTo(at.line, at.column);
}
</script>

<template>
  <div class="flex flex-col gap-4 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <div class="flex flex-wrap items-end gap-3">
      <div
        v-for="spec in visibleOptions"
        :key="spec.id"
        :class="spec.kind === 'text' ? 'w-40' : spec.id === 'target' ? 'min-w-52' : ''"
      >
        <OptionControl v-model="opts[spec.id]" :spec="spec" />
      </div>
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
        label="Sample JSON"
        placeholder="Paste a JSON document here, or drop a .json file..."
        accept=".json,.txt,application/json,text/*"
        :error-line="position?.line ?? null"
        :example-active="exampleActive"
        @clear-example="clearExample"
      />
      <CodePane
        :model-value="output"
        :label="target.label"
        readonly
        :stale="paused"
        placeholder="The generated code appears here."
        :filename="filename"
        :mime="target.mime"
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

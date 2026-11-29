<script setup lang="ts">
/**
 * Bespoke panel for the SQL formatter: query on the left, formatted (or
 * minified) result on the right, live.
 *
 * `run()` in src/tools/sql-formatter/index.ts does all the work, including the
 * minify mode; `errorPosition` reads the line and column out of a parse error
 * so the offending row can be marked. State uses the generic shell's fragment
 * format, so older shared links load unchanged.
 */
import { computed, ref } from "vue";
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
import OptionControl from "../OptionControl.vue";
import { useTransformState } from "../useTransformState";

const props = defineProps<{ meta: ToolMeta }>();

const output = ref("");
const error = ref<{ message: string; hint?: string } | null>(null);
const position = ref<SqlErrorPosition | null>(null);
const sourcePane = ref<InstanceType<typeof CodePane> | null>(null);

const { input, opts, exampleActive, clearExample } = useTransformState(props.meta, format);

function format(): void {
  const text = input.value;
  if (!text.trim()) {
    output.value = "";
    error.value = null;
    position.value = null;
    return;
  }
  try {
    output.value = run(text, opts.value as SqlFormatOpts);
    error.value = null;
    position.value = null;
  } catch (e) {
    output.value = "";
    const message = e instanceof Error ? e.message : String(e);
    error.value = e instanceof ToolError ? { message, hint: e.fix } : { message };
    position.value = errorPosition(message);
  }
}

const minifying = computed(() => String(opts.value.mode) === "minify");

/** Minify ignores every formatting knob, so those controls step aside. */
const FORMAT_ONLY = new Set([
  "dialect",
  "keywordCase",
  "tabWidth",
  "linesBetweenQueries",
  "expressionWidth",
]);
function relevant(spec: OptionSpec): boolean {
  return !(minifying.value && FORMAT_ONLY.has(spec.id));
}
/** Mode first: it decides which of the other controls exist. */
const visibleOptions = computed(() => {
  const all = props.meta.options ?? [];
  return [...all.filter((s) => s.id === "mode"), ...all.filter((s) => s.id !== "mode")].filter(
    relevant,
  );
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
        :class="spec.kind === 'number' ? 'w-36' : spec.id === 'dialect' ? 'min-w-52' : ''"
      >
        <OptionControl v-model="opts[spec.id]" :spec="spec" />
      </div>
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

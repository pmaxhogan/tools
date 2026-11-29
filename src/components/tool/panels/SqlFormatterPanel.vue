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

const { input, opts, exampleActive, clearExample, paused, convertNow } = useTransformState(
  props.meta,
  format,
);

function format(text: string, raw: Record<string, unknown>): void {
  if (!text.trim()) {
    output.value = "";
    error.value = null;
    position.value = null;
    return;
  }
  try {
    output.value = run(text, raw as SqlFormatOpts);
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
      v-if="paused"
      variant="info"
      title="Large input"
      message="Live conversion is paused for an input this large so typing stays responsive. Converting it can take a while, and the page may not respond until it finishes."
    >
      <Button size="sm" @click="convertNow">Convert now</Button>
    </ErrorBanner>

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

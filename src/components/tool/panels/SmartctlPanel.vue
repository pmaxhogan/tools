<script setup lang="ts">
/**
 * Bespoke panel for the smartctl analyzer: pasted `smartctl -a` output in, then
 * a verdict card, the readings that matter as stat tiles, the findings in plain
 * words, what to do next, and the full attribute table with worrying rows
 * marked.
 *
 * Parsing and the verdict live in src/tools/smartctl-analyzer/index.ts and the
 * tile arrangement in tiles.ts; `run()` still produces the text report for
 * Copy and the API. State uses the generic shell's fragment format.
 */
import { computed, ref } from "vue";
import { ToolError, type ToolMeta } from "@/tools/types";
import { run } from "@/tools/smartctl-analyzer/index";
import { summarizeSmart, type SmartSummary, type Tone } from "@/tools/smartctl-analyzer/tiles";
import CodePane from "../CodePane.vue";
import CopyButton from "../CopyButton.vue";
import EmptyState from "../EmptyState.vue";
import ErrorBanner from "../ErrorBanner.vue";
import { useTransformState } from "../useTransformState";

const props = defineProps<{ meta: ToolMeta }>();

const summary = ref<SmartSummary | null>(null);
const error = ref<{ message: string; hint?: string } | null>(null);
const onlyFlagged = ref(false);

const { input, exampleActive, clearExample } = useTransformState(props.meta, analyze);

function analyze(text: string): void {
  if (!text.trim()) {
    summary.value = null;
    error.value = null;
    return;
  }
  try {
    summary.value = summarizeSmart(text);
    error.value = null;
  } catch (e) {
    summary.value = null;
    const message = e instanceof Error ? e.message : String(e);
    error.value = e instanceof ToolError ? { message, hint: e.fix } : { message };
  }
}

function textReport(): string {
  try {
    return run(input.value, { detail: "full" });
  } catch {
    return "";
  }
}

const VERDICT = {
  HEALTHY: {
    title: "Healthy",
    card: "border-[color:var(--positive)]/40 bg-[color:var(--positive)]/10",
    word: "text-[color:var(--positive)]",
  },
  WATCH: {
    title: "Worth watching",
    card: "border-amber-500/40 bg-amber-500/10",
    word: "text-amber-700 dark:text-amber-400",
  },
  FAILING: {
    title: "Failing",
    card: "border-destructive/50 bg-destructive/10",
    word: "text-destructive",
  },
} as const;

const TONE_BORDER: Record<Tone, string> = {
  ok: "border-border",
  info: "border-border",
  warn: "border-amber-500/50",
  critical: "border-destructive/60",
};
const TONE_TEXT: Record<Tone, string> = {
  ok: "text-[color:var(--positive)]",
  info: "text-muted-foreground",
  warn: "text-amber-700 dark:text-amber-400",
  critical: "text-destructive",
};
const TONE_WORD: Record<Tone, string> = {
  ok: "OK",
  info: "Info",
  warn: "Watch",
  critical: "Critical",
};

const flaggedCount = computed(
  () => (summary.value?.rows ?? []).filter((row) => row.tone !== "ok").length,
);
const rows = computed(() => {
  const all = summary.value?.rows ?? [];
  return onlyFlagged.value ? all.filter((row) => row.tone !== "ok") : all;
});
const isAta = computed(() => summary.value?.report.kind === "ata");
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <CodePane
      v-model="input"
      label="smartctl output"
      placeholder="Run smartctl -a /dev/sda (or /dev/nvme0) as root, then paste the whole output here or drop the saved file..."
      accept=".txt,.log,text/*"
      :example-active="exampleActive"
      @clear-example="clearExample"
    />

    <ErrorBanner v-if="error" :message="error.message" :hint="error.hint" />

    <EmptyState
      v-else-if="!summary"
      title="Paste smartctl output to read a drive's health"
      hint="Works with SATA and NVMe drives. Use smartctl -a so the attribute table is included."
      icon="HardDrive"
    />

    <template v-else>
      <!-- verdict -->
      <section
        class="rounded-[14px] border p-4 sm:p-5"
        :class="VERDICT[summary.verdict].card"
        role="status"
        aria-live="polite"
      >
        <p class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
          Verdict
        </p>
        <p class="mt-1 text-2xl font-semibold" :class="VERDICT[summary.verdict].word">
          {{ VERDICT[summary.verdict].title }}
        </p>
        <p class="mt-2 max-w-[72ch] text-sm">{{ summary.headline }}</p>
        <dl v-if="summary.drive.length" class="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs">
          <div v-for="item in summary.drive" :key="item.label" class="flex min-w-0 gap-1.5">
            <dt class="text-muted-foreground">{{ item.label }}</dt>
            <dd class="min-w-0 font-mono break-all">{{ item.value }}</dd>
          </div>
        </dl>
      </section>

      <!-- tiles -->
      <section v-if="summary.tiles.length" aria-labelledby="sm-tiles">
        <h3 id="sm-tiles" class="mb-2 text-sm font-semibold">The readings that matter</h3>
        <ul class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <li
            v-for="tile in summary.tiles"
            :key="tile.id"
            class="flex min-w-0 flex-col gap-1 rounded-[14px] border p-4"
            :class="TONE_BORDER[tile.tone]"
          >
            <div class="flex items-baseline justify-between gap-2">
              <span
                class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
                >{{ tile.label }}</span
              >
              <span class="text-xs font-semibold" :class="TONE_TEXT[tile.tone]">{{
                TONE_WORD[tile.tone]
              }}</span>
            </div>
            <span class="font-mono text-xl font-semibold tabular-nums">{{ tile.value }}</span>
            <p class="text-xs text-muted-foreground">{{ tile.note }}</p>
          </li>
        </ul>
      </section>

      <!-- findings and next steps -->
      <div class="grid gap-5 lg:grid-cols-2">
        <section aria-labelledby="sm-findings">
          <h3 id="sm-findings" class="mb-2 text-sm font-semibold">
            Findings
            <span class="font-normal text-muted-foreground">({{ summary.findings.length }})</span>
          </h3>
          <p v-if="!summary.findings.length" class="text-sm text-muted-foreground">
            Nothing in this report is off its healthy reading.
          </p>
          <ul v-else class="flex flex-col gap-2">
            <li
              v-for="finding in summary.findings"
              :key="finding.line"
              class="rounded-[10px] border p-3 text-sm"
              :class="finding.severity === 'fail' ? TONE_BORDER.critical : TONE_BORDER.warn"
            >
              <span
                class="mr-1.5 text-xs font-semibold"
                :class="finding.severity === 'fail' ? TONE_TEXT.critical : TONE_TEXT.warn"
                >{{ finding.severity === "fail" ? "Critical" : "Watch" }}</span
              >
              {{ finding.line }}
            </li>
          </ul>
        </section>
        <section aria-labelledby="sm-next">
          <h3 id="sm-next" class="mb-2 text-sm font-semibold">What to do next</h3>
          <ol class="flex list-decimal flex-col gap-1.5 pl-5 text-sm">
            <li v-for="step in summary.nextSteps" :key="step">{{ step }}</li>
          </ol>
          <p class="mt-3 max-w-[72ch] text-xs text-muted-foreground">
            This is a heuristic read of one snapshot, not a prediction. Many drives die with every
            counter at zero, and plenty with a few reallocated sectors run for years. Keep backups
            either way.
          </p>
        </section>
      </div>

      <!-- table -->
      <section aria-labelledby="sm-table" class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 id="sm-table" class="text-sm font-semibold">
            {{ isAta ? "All attributes" : "All health fields" }}
            <span class="font-normal text-muted-foreground"
              >({{ rows.length }} shown, {{ flaggedCount }} flagged)</span
            >
          </h3>
          <div class="flex flex-wrap items-center gap-3">
            <label class="inline-flex items-center gap-2 text-sm">
              <input
                v-model="onlyFlagged"
                type="checkbox"
                class="size-4 accent-[color:var(--primary)]"
                :disabled="flaggedCount === 0"
              />
              Flagged only
            </label>
            <CopyButton variant="outline" label="Copy text report" :get-text="textReport" />
          </div>
        </div>
        <div
          class="max-h-[28rem] overflow-auto rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
          tabindex="0"
          role="region"
          :aria-label="isAta ? 'All attributes' : 'All health fields'"
        >
          <table class="w-full border-collapse text-left text-sm">
            <thead class="sticky top-0 bg-secondary text-xs text-muted-foreground">
              <tr class="border-b">
                <th v-if="isAta" scope="col" class="px-3 py-2 font-semibold">ID</th>
                <th scope="col" class="px-3 py-2 font-semibold">Name</th>
                <template v-if="isAta">
                  <th scope="col" class="px-3 py-2 text-right font-semibold">Value</th>
                  <th scope="col" class="px-3 py-2 text-right font-semibold">Worst</th>
                  <th scope="col" class="px-3 py-2 text-right font-semibold">Thresh</th>
                </template>
                <th scope="col" class="px-3 py-2 font-semibold">{{ isAta ? "Raw" : "Reading" }}</th>
                <th scope="col" class="px-3 py-2 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in rows"
                :key="row.id + row.name"
                class="border-b align-top last:border-0"
                :class="
                  row.tone === 'critical'
                    ? 'bg-destructive/10'
                    : row.tone === 'warn'
                      ? 'bg-amber-500/10'
                      : ''
                "
              >
                <td v-if="isAta" class="px-3 py-1.5 font-mono tabular-nums">{{ row.id }}</td>
                <td class="px-3 py-1.5">
                  <span class="font-mono text-xs">{{ row.name }}</span>
                  <p
                    v-if="row.meaning && row.tone !== 'ok'"
                    class="mt-0.5 max-w-[60ch] text-xs text-muted-foreground"
                  >
                    {{ row.meaning }}
                  </p>
                </td>
                <template v-if="isAta">
                  <td class="px-3 py-1.5 text-right font-mono tabular-nums">{{ row.value }}</td>
                  <td class="px-3 py-1.5 text-right font-mono tabular-nums">{{ row.worst }}</td>
                  <td class="px-3 py-1.5 text-right font-mono tabular-nums">{{ row.threshold }}</td>
                </template>
                <td class="px-3 py-1.5 font-mono text-xs break-all">{{ row.raw }}</td>
                <td
                  class="px-3 py-1.5 text-xs font-semibold whitespace-nowrap"
                  :class="TONE_TEXT[row.tone]"
                >
                  {{ TONE_WORD[row.tone] }}
                </td>
              </tr>
              <tr v-if="!rows.length">
                <td class="px-3 py-3 text-muted-foreground" colspan="7">No rows to show.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </div>
</template>

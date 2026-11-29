<script setup lang="ts">
/**
 * Bespoke panel for the email header analyzer: raw headers in, then the
 * recorded SPF / DKIM / DMARC / ARC verdicts as badges, flags worth a second
 * look, the Received path as a timeline with per-hop delay, and a searchable
 * table of every header.
 *
 * `analyzeHeaders` in src/tools/email-header-analyzer/index.ts does all the
 * parsing; `run()` still produces the plain text report for Copy and the API.
 * State uses the generic shell's fragment format, so old links load.
 */
import { computed, onMounted, ref } from "vue";
import { ToolError, type ToolMeta } from "@/tools/types";
import {
  analyzeHeaders,
  run,
  type AuthTone,
  type HeaderAnalysis,
} from "@/tools/email-header-analyzer/index";
import CodePane from "../CodePane.vue";
import CopyButton from "../CopyButton.vue";
import EmptyState from "../EmptyState.vue";
import ErrorBanner from "../ErrorBanner.vue";
import { useTransformState } from "../useTransformState";

const props = defineProps<{ meta: ToolMeta }>();

const analysis = ref<HeaderAnalysis | null>(null);
const error = ref<{ message: string; hint?: string } | null>(null);
const filter = ref("");

const { input, exampleActive, clearExample } = useTransformState(props.meta, analyze);

function analyze(text: string): void {
  if (!text.trim()) {
    analysis.value = null;
    error.value = null;
    return;
  }
  try {
    analysis.value = analyzeHeaders(text);
    error.value = null;
  } catch (e) {
    analysis.value = null;
    const message = e instanceof Error ? e.message : String(e);
    error.value = e instanceof ToolError ? { message, hint: e.fix } : { message };
  }
}

/** The classic text report, for people who want to paste it into a ticket. */
function textReport(): string {
  try {
    return run(input.value, { showRaw: false, section: "all" });
  } catch {
    return "";
  }
}

const TONE_CLASS: Record<AuthTone, string> = {
  pass: "border-[color:var(--positive)]/40 bg-[color:var(--positive)]/10 text-[color:var(--positive)]",
  fail: "border-destructive/50 bg-destructive/10 text-destructive",
  neutral: "border-border bg-secondary text-muted-foreground",
};
const TONE_WORD: Record<AuthTone, string> = {
  pass: "Passed",
  fail: "Failed",
  neutral: "Inconclusive",
};

const METHOD_LABEL: Record<string, string> = {
  spf: "SPF",
  dkim: "DKIM",
  dmarc: "DMARC",
  arc: "ARC",
};

const filtered = computed(() => {
  const all = analysis.value?.headers ?? [];
  const query = filter.value.trim().toLowerCase();
  if (!query) return all;
  return all.filter(
    (h) => h.name.toLowerCase().includes(query) || h.value.toLowerCase().includes(query),
  );
});

/*
 * Hop times are shown in the visitor's own zone, which the server render
 * cannot know. Until the island has mounted they render as a fixed UTC string,
 * so the server HTML and the first client render match (no hydration
 * mismatch), and the local form replaces it right after.
 */
const mounted = ref(false);
onMounted(() => {
  mounted.value = true;
});

function localTime(iso: string | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  if (!mounted.value) return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  // Explicit fields, not dateStyle/timeStyle: those cannot be combined with
  // timeZoneName and the constructor throws if they are.
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  });
}
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <CodePane
      v-model="input"
      label="Raw headers"
      placeholder="Paste the full header block here (Gmail: Show original; Outlook: Properties, Internet headers), or drop an .eml file..."
      accept=".eml,.txt,.msg,text/*,message/rfc822"
      wrap-default
      :example-active="exampleActive"
      @clear-example="clearExample"
    />

    <ErrorBanner v-if="error" :message="error.message" :hint="error.hint" />

    <EmptyState
      v-else-if="!analysis"
      title="Paste a message's headers to trace it"
      hint="The header block is the part above the message body. A whole .eml file works too."
      icon="MailSearch"
    />

    <template v-else>
      <!-- flags -->
      <div v-if="analysis.flags.length" class="flex flex-col gap-2">
        <ErrorBanner
          v-for="flag in analysis.flags"
          :key="flag.text"
          :variant="flag.tone === 'warning' ? 'warning' : 'info'"
          :message="flag.text"
        />
      </div>

      <!-- authentication -->
      <section aria-labelledby="eh-auth" class="flex flex-col gap-3">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="eh-auth" class="text-sm font-semibold">Authentication</h3>
          <span v-if="analysis.authServers.length" class="text-xs text-muted-foreground">
            Recorded by {{ analysis.authServers.join(", ") }}
          </span>
        </div>
        <p v-if="!analysis.auth.length" class="text-sm text-muted-foreground">
          {{
            analysis.hasAuthResults
              ? "An Authentication-Results header is present, but it holds no SPF, DKIM or DMARC verdict this tool could read."
              : "No Authentication-Results header is present, so the receiving server wrote down no SPF, DKIM or DMARC verdict. That says nothing about whether the message would pass."
          }}
        </p>
        <ul v-else class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <li
            v-for="(entry, index) in analysis.auth"
            :key="`${entry.method}-${index}`"
            class="flex min-w-0 flex-col gap-2 rounded-[14px] border p-4"
          >
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm font-semibold">{{
                METHOD_LABEL[entry.method] ?? entry.method.toUpperCase()
              }}</span>
              <span
                class="rounded-[8px] border px-2 py-0.5 text-xs font-semibold"
                :class="TONE_CLASS[entry.tone]"
              >
                {{ TONE_WORD[entry.tone] }}
                <span class="font-mono font-normal">({{ entry.result }})</span>
              </span>
              <span v-if="entry.fromArc" class="text-xs text-muted-foreground">from ARC copy</span>
            </div>
            <p v-if="entry.domain" class="font-mono text-sm break-all">
              {{ entry.domain }}
              <span
                v-if="entry.aligned !== null"
                class="font-sans text-xs"
                :class="entry.aligned ? 'text-muted-foreground' : 'font-medium text-destructive'"
              >
                {{ entry.aligned ? "matches From" : "differs from From" }}
              </span>
            </p>
            <p class="text-sm text-muted-foreground">{{ entry.explanation }}</p>
            <p v-if="entry.detail" class="font-mono text-xs break-all text-muted-foreground">
              {{ entry.detail }}
            </p>
          </li>
        </ul>
        <p class="max-w-[72ch] text-xs text-muted-foreground">
          {{ analysis.authNote }} "Matches From" compares the last two labels of each domain, which
          is a close stand-in for DMARC's relaxed alignment but not the exact rule.
        </p>
      </section>

      <!-- key fields -->
      <section v-if="analysis.fields.length" aria-labelledby="eh-fields">
        <h3 id="eh-fields" class="mb-2 text-sm font-semibold">Message</h3>
        <dl
          class="grid gap-x-4 gap-y-2 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)] sm:grid-cols-[max-content_1fr]"
        >
          <template v-for="field in analysis.fields" :key="field.label">
            <dt
              class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase sm:pt-0.5"
            >
              {{ field.label }}
            </dt>
            <dd class="min-w-0 font-mono text-sm break-words">{{ field.value }}</dd>
          </template>
          <template v-if="analysis.originIp">
            <dt
              class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase sm:pt-0.5"
            >
              Origin IP
            </dt>
            <dd class="min-w-0 font-mono text-sm break-words">
              {{ analysis.originIp }}
              <span v-if="analysis.originHost" class="text-muted-foreground"
                >({{ analysis.originHost }})</span
              >
            </dd>
          </template>
          <template v-for="extra in analysis.extras" :key="extra.label">
            <dt
              class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase sm:pt-0.5"
            >
              {{ extra.label }}
            </dt>
            <dd class="min-w-0 font-mono text-sm break-words">{{ extra.value }}</dd>
          </template>
        </dl>
      </section>

      <!-- hops -->
      <section aria-labelledby="eh-hops" class="flex flex-col gap-3">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="eh-hops" class="text-sm font-semibold">
            Delivery path
            <span class="font-normal text-muted-foreground">
              ({{ analysis.hops.length }} {{ analysis.hops.length === 1 ? "hop" : "hops" }}, oldest
              first)
            </span>
          </h3>
          <span v-if="analysis.totalTransitText" class="text-sm tabular-nums">
            Total transit <span class="font-semibold">{{ analysis.totalTransitText }}</span>
          </span>
        </div>
        <p v-if="!analysis.hops.length" class="text-sm text-muted-foreground">
          No Received header is present, so there is no delivery path to trace.
        </p>
        <ol v-else class="flex flex-col">
          <li
            v-for="hop in analysis.hops"
            :key="hop.index"
            class="relative grid grid-cols-[2rem_1fr] gap-x-3 pb-4 last:pb-0"
          >
            <span
              class="z-10 grid size-8 place-items-center rounded-full border bg-card text-xs font-semibold tabular-nums"
              :class="hop.slowest ? 'border-destructive/60 text-destructive' : ''"
              >{{ hop.index }}</span
            >
            <span
              aria-hidden="true"
              class="absolute top-8 bottom-0 left-4 w-px bg-border"
              :class="hop.index === analysis.hops.length ? 'hidden' : ''"
            />
            <div class="min-w-0">
              <div class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <span class="min-w-0 font-mono text-sm break-all">{{
                  hop.by || hop.from || "(host not recorded)"
                }}</span>
                <span
                  class="text-xs font-semibold tabular-nums"
                  :class="hop.slowest ? 'text-destructive' : 'text-muted-foreground'"
                >
                  {{ hop.delayMs === undefined ? hop.delayText : `+${hop.delayText}` }}
                  <template v-if="hop.slowest"> (slowest hop)</template>
                </span>
              </div>
              <div
                v-if="hop.share > 0"
                class="mt-1 h-1.5 max-w-64 overflow-hidden rounded-full bg-secondary"
                aria-hidden="true"
              >
                <div
                  class="h-full rounded-full"
                  :class="hop.slowest ? 'bg-destructive/70' : 'bg-[image:var(--grad-brand)]'"
                  :style="{ width: `${Math.max(4, hop.share * 100)}%` }"
                />
              </div>
              <p class="mt-1 text-xs break-words text-muted-foreground">
                <template v-if="hop.from"
                  >from <span class="font-mono">{{ hop.from }}</span><template
                    v-if="hop.fromComment"
                  >
                    ({{ hop.fromComment }})</template
                  >
                </template>
                <template v-if="hop.protocol"> with {{ hop.protocol }}</template>
                <template v-if="hop.iso">
                  at <time :datetime="hop.iso">{{ localTime(hop.iso) }}</time></template
                >
              </p>
              <p v-if="hop.backwardsMs > 0" class="mt-0.5 text-xs text-muted-foreground">
                Clock skew: this server's clock was behind the previous one, so the delay is shown
                as 0.
              </p>
              <p v-if="!hop.iso" class="mt-0.5 font-mono text-xs break-all text-muted-foreground">
                {{ hop.raw }}
              </p>
            </div>
          </li>
        </ol>
        <p v-if="analysis.hops.length" class="max-w-[72ch] text-xs text-muted-foreground">
          Each delay is the gap between one server's timestamp and the next, so it includes clock
          differences between machines. Only the newest hops, written by servers you trust, are
          reliable; a sender can forge the older ones.
        </p>
      </section>

      <!-- all headers -->
      <section aria-labelledby="eh-all" class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 id="eh-all" class="text-sm font-semibold">
            All headers
            <span class="font-normal text-muted-foreground"
              >({{ filtered.length }} of {{ analysis.headers.length }})</span
            >
          </h3>
          <div class="flex flex-wrap items-center gap-2">
            <label class="sr-only" for="eh-filter">Filter headers</label>
            <input
              id="eh-filter"
              v-model="filter"
              type="search"
              placeholder="Filter by name or value"
              class="h-8 w-56 max-w-full rounded-[10px] border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
            <CopyButton variant="outline" label="Copy text report" :get-text="textReport" />
          </div>
        </div>
        <div
          class="max-h-96 overflow-auto rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
          tabindex="0"
          role="region"
          aria-label="All headers"
        >
          <table class="w-full border-collapse text-left text-sm">
            <tbody>
              <tr v-for="(header, index) in filtered" :key="index" class="border-b last:border-0">
                <th scope="row" class="w-px px-3 py-1.5 align-top font-medium whitespace-nowrap">
                  {{ header.name }}
                </th>
                <td class="px-3 py-1.5 font-mono text-xs break-all">{{ header.value }}</td>
              </tr>
              <tr v-if="!filtered.length">
                <td class="px-3 py-3 text-muted-foreground">No header matches that filter.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </div>
</template>

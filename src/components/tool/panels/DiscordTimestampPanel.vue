<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import type { ToolMeta } from "@/tools/types";
import {
  STYLES,
  decode,
  previewStyle,
  tagFor,
  toLocalInput,
  type Decoded,
} from "@/tools/discord-timestamp/preview";
import { readFragment, writeFragment } from "@/lib/fragment";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";

/**
 * Bespoke panel for Discord timestamps: pick a moment, read every tag with a
 * preview of what Discord will show, copy the one you want. A second box
 * goes the other way and reads a pasted tag, snowflake id, or unix time.
 *
 * The tag text, the previews and the decoding are pure functions in
 * src/tools/discord-timestamp/preview.ts; this file holds the chosen instant
 * and a one second clock for the relative preview.
 */
defineProps<{ meta: ToolMeta }>();

/** The chosen instant, in unix milliseconds. */
const ms = ref(0);
/** Wall clock, ticking once a second so "in 2 hours" stays true. */
const now = ref(0);
const ready = ref(false);
const paste = ref("");
const timeZone = ref("");
let timer: ReturnType<typeof setInterval> | null = null;

/** Minutes east of UTC for the visitor at the chosen instant. */
function localOffset(at: number): number {
  return -new Date(at).getTimezoneOffset();
}

const pickerValue = computed(() =>
  ready.value ? toLocalInput(ms.value, localOffset(ms.value)) : "",
);

/**
 * Set by every control, so the link is only written once the visitor has
 * chosen a time: a fresh page stays on "now" when it is reloaded or bookmarked.
 */
let userChanged = false;

function choose(next: number): void {
  if (!Number.isFinite(next) || Math.abs(next) > 8.64e15) return;
  userChanged = true;
  ms.value = next;
}

function onPicker(value: string | number): void {
  choose(new Date(String(value)).getTime());
}

function setNow(): void {
  choose(Math.floor(Date.now() / 1000) * 1000);
}

/**
 * Hour steps are exact. Day and week steps keep the local clock time, so
 * "same time tomorrow" stays at the same hour across a daylight saving change.
 */
function nudge(minutes: number): void {
  if (Math.abs(minutes) % 1440 !== 0) {
    choose(ms.value + minutes * 60_000);
    return;
  }
  const local = new Date(ms.value);
  local.setDate(local.getDate() + minutes / 1440);
  choose(local.getTime());
}

const NUDGES = [
  { label: "-1 day", minutes: -1440 },
  { label: "-1 hour", minutes: -60 },
  { label: "+1 hour", minutes: 60 },
  { label: "+1 day", minutes: 1440 },
  { label: "+1 week", minutes: 10080 },
];

const seconds = computed(() => Math.floor(ms.value / 1000));

const zoneLabel = computed(() => {
  if (!ready.value) return "";
  const offset = localOffset(ms.value);
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  const text = `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  return timeZone.value ? `${timeZone.value} (${text})` : text;
});

const rows = computed(() =>
  STYLES.map((style) => ({
    ...style,
    // Before mount there is no clock or locale to read, so the rows are drawn
    // with placeholders of the right size and only their text changes.
    tag: ready.value ? tagFor(ms.value, style.code) : `<t:0000000000:${style.code}>`,
    preview: ready.value ? previewStyle(style.code, ms.value, now.value) : "...",
  })),
);

/* ------------------------------------------------------------------ */
/* reverse: read a pasted tag                                           */
/* ------------------------------------------------------------------ */

const decoded = computed<Decoded | null>(() => decode(paste.value));
const pasteFailed = computed(() => paste.value.trim() !== "" && decoded.value === null);

const decodedRows = computed(() => {
  const d = decoded.value;
  if (!d) return [];
  return [
    { label: "Local time", value: previewStyle("F", d.ms, now.value) },
    { label: "Relative", value: previewStyle("R", d.ms, now.value) },
    { label: "ISO 8601 (UTC)", value: new Date(d.ms).toISOString() },
    { label: "Unix seconds", value: String(Math.floor(d.ms / 1000)) },
  ];
});

function useDecoded(): void {
  if (decoded.value) choose(decoded.value.ms);
}

/* ------------------------------------------------------------------ */
/* fragment                                                             */
/* ------------------------------------------------------------------ */

watch(ms, () => {
  if (!ready.value || !userChanged) return;
  // Unix seconds, the same form the older single box understood.
  writeFragment({ input: String(seconds.value), opts: {} });
});

onMounted(() => {
  now.value = Date.now();
  try {
    timeZone.value = new Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  } catch {
    timeZone.value = "";
  }

  const frag = readFragment();
  const shared = frag.input ? decode(frag.input) : null;
  ms.value = shared ? shared.ms : Math.floor(Date.now() / 60_000) * 60_000;
  ready.value = true;

  timer = setInterval(() => {
    now.value = Date.now();
  }, 1000);
});

onUnmounted(() => {
  if (timer !== null) clearInterval(timer);
  timer = null;
});
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <!-- the moment -->
    <div class="flex flex-col gap-2">
      <div class="flex flex-wrap items-end gap-3">
        <div class="flex min-w-0 flex-1 basis-full flex-col gap-1.5 sm:basis-auto">
          <Label for="discord-when" class="text-xs text-muted-foreground">Date and time</Label>
          <Input
            id="discord-when"
            type="datetime-local"
            step="1"
            class="tabular-nums sm:max-w-xs"
            :model-value="pickerValue"
            @update:model-value="onPicker"
          />
        </div>
        <Button variant="outline" @click="setNow">Now</Button>
      </div>
      <div class="flex flex-wrap gap-1.5">
        <Button
          v-for="step in NUDGES"
          :key="step.label"
          variant="ghost"
          size="sm"
          class="text-muted-foreground"
          @click="nudge(step.minutes)"
        >
          {{ step.label }}
        </Button>
      </div>
      <p class="min-h-4 text-xs text-muted-foreground" :class="ready ? undefined : 'invisible'">
        Your time zone: {{ zoneLabel }}. Unix seconds:
        <span class="font-mono tabular-nums">{{ seconds }}</span>
      </p>
    </div>

    <!-- every style -->
    <div class="flex flex-col rounded-[10px] bg-secondary p-2 shadow-[var(--sh-inset)]">
      <div class="flex items-center justify-between px-2 pt-1 pb-2">
        <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >Tags</span
        >
        <span class="text-xs text-muted-foreground">Previews use your locale and time zone</span>
      </div>
      <ul class="flex flex-col gap-1.5">
        <li
          v-for="row in rows"
          :key="row.code"
          class="grid items-center gap-x-3 gap-y-1 rounded-[8px] border bg-card px-3 py-2 sm:grid-cols-[11rem_1fr_auto]"
        >
          <div class="flex flex-col">
            <span class="text-sm font-medium">{{ row.name }}</span>
            <span class="text-xs text-muted-foreground">{{ row.note }}</span>
          </div>
          <div class="flex min-w-0 flex-col gap-1">
            <span class="discord-chip self-start text-sm tabular-nums">{{ row.preview }}</span>
            <code class="font-mono text-xs break-all text-muted-foreground">{{ row.tag }}</code>
          </div>
          <CopyButton
            :text="row.tag"
            :disabled="!ready"
            label="Copy"
            variant="outline"
            :toast-title="`Copied the ${row.name.toLowerCase()} tag`"
          />
        </li>
      </ul>
    </div>

    <!-- reverse -->
    <div class="flex flex-col gap-2">
      <Label for="discord-paste" class="text-xs text-muted-foreground"
        >Read a tag, a snowflake id, or a unix time</Label
      >
      <Input
        id="discord-paste"
        v-model="paste"
        type="text"
        class="font-mono"
        spellcheck="false"
        autocomplete="off"
        placeholder="<t:1754521200:R> or 175928847299117063"
      />
      <ErrorBanner
        v-if="pasteFailed"
        variant="warning"
        message="That is not a timestamp tag, a snowflake id, or a date this tool can read."
        hint="Paste a tag like <t:1754521200:R>, a 17 to 20 digit Discord id, unix seconds, or an ISO date such as 2026-08-06T21:00:00Z."
      />
      <div
        v-if="decoded"
        class="flex flex-col gap-2 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]"
      >
        <p class="text-sm">{{ decoded.detail }}</p>
        <dl class="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[9rem_1fr]">
          <template v-for="row in decodedRows" :key="row.label">
            <dt class="text-xs text-muted-foreground sm:pt-0.5">{{ row.label }}</dt>
            <dd class="flex min-w-0 items-center gap-1">
              <span class="min-w-0 font-mono break-words tabular-nums">{{ row.value }}</span>
              <CopyButton :text="row.value" />
            </dd>
          </template>
        </dl>
        <Button variant="outline" size="sm" class="self-start" @click="useDecoded">
          Make tags for this time
        </Button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* A nod to how Discord draws a timestamp: a soft filled chip inside the text. */
.discord-chip {
  padding: 0.1rem 0.4rem;
  border-radius: 6px;
  background: color-mix(in oklab, var(--foreground) 9%, transparent);
}
</style>

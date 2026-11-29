<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { ArrowDown, ArrowUp, X } from "lucide-vue-next";
import type { ToolMeta } from "@/tools/types";
import { fieldsIn, offsetLabel, offsetOf, type Zone } from "@/tools/timezone-planner/index";
import {
  anchorInstant,
  bestOverlaps,
  buildZoneSpec,
  cityOf,
  dstWarning,
  formatClock,
  formatPlanDate,
  hourCells,
  isoInZone,
  localDateLabel,
  meetingBand,
  parsePlanDate,
  planFromFragment,
  planToFragment,
  startOfDay,
  summaryBlock,
  summaryLine,
  todayIn,
  zoneFromId,
  zoneId,
  type Band,
} from "@/tools/timezone-planner/planner";
import { readFragment, writeFragment } from "@/lib/fragment";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Segmented } from "@/components/ui/segmented";
import CopyButton from "../CopyButton.vue";
import EmptyState from "../EmptyState.vue";
import ErrorBanner from "../ErrorBanner.vue";

/**
 * Bespoke panel for the timezone planner: a meeting planner rather than a
 * text box. Every place is a row over one shared strip of hours, so a column
 * is the same instant everywhere; a cursor picks the meeting and the summary
 * below spells it out in each place's own clock. All of the zone maths lives
 * in src/tools/timezone-planner (index.ts and planner.ts); this file only
 * holds the plan and draws it.
 */
defineProps<{ meta: ToolMeta }>();

const STRIP_HOURS = 48;
const CELL_PX = 30;
const SNAP_MIN = 15;
const MAX_ZONES = 12;

const zoneIds = ref<string[]>([]);
const dateText = ref("");
const startMin = ref(9 * 60);
const durationMin = ref(60);
const dayStart = ref(9);
const dayEnd = ref(17);
const hour12 = ref(true);
const ready = ref(false);
/** Sampled once on mount; the plan is about a chosen date, not a live clock. */
const now = ref(0);
const localZone = ref("UTC");
const supported = ref<string[]>([]);

const scroller = ref<HTMLElement | null>(null);
const labelProbe = ref<HTMLElement | null>(null);

interface PlannerZone extends Zone {
  id: string;
}

const zones = computed<PlannerZone[]>(() => {
  const out: PlannerZone[] = [];
  for (const id of zoneIds.value) {
    const zone = zoneFromId(id);
    if (!zone) continue;
    out.push({ ...zone, id, label: zone.iana ? cityOf(zone.iana) : zone.label });
  }
  return out;
});

const reference = computed(() => zones.value[0] ?? null);

const planDate = computed(() => {
  const parsed = parsePlanDate(dateText.value);
  if (parsed) return parsed;
  return reference.value ? todayIn(reference.value, now.value) : null;
});

/** Midnight on the planning date in the first place: column zero. */
const stripStart = computed(() =>
  reference.value && planDate.value ? startOfDay(reference.value, planDate.value) : 0,
);

const meetingMs = computed(() => stripStart.value + startMin.value * 60_000);

const rows = computed(() =>
  zones.value.map((zone) => {
    const at = fieldsIn(zone, meetingMs.value);
    const end = fieldsIn(zone, meetingMs.value + durationMin.value * 60_000);
    const band = meetingBand(
      zone,
      meetingMs.value,
      durationMin.value,
      dayStart.value,
      dayEnd.value,
    );
    return {
      zone,
      cells: hourCells(zone, stripStart.value, STRIP_HOURS, dayStart.value, dayEnd.value),
      offset: offsetLabel(offsetOf(zone, meetingMs.value)),
      date: localDateLabel(zone, meetingMs.value),
      from: formatClock(at.hour, at.minute, hour12.value),
      to: formatClock(end.hour, end.minute, hour12.value),
      band,
      iso: isoInZone(zone, meetingMs.value),
      warning: dstWarning(zone, meetingMs.value),
    };
  }),
);

const warnings = computed(() =>
  rows.value.map((row) => row.warning).filter((w): w is string => w !== null),
);

const suggestions = computed(() =>
  bestOverlaps(
    zones.value,
    stripStart.value,
    STRIP_HOURS,
    durationMin.value,
    dayStart.value,
    dayEnd.value,
    4,
  ).map((slot) => {
    const f = reference.value ? fieldsIn(reference.value, slot.ms) : null;
    return {
      ...slot,
      minutes: Math.round((slot.ms - stripStart.value) / 60_000),
      label:
        reference.value && f
          ? `${localDateLabel(reference.value, slot.ms)}, ${formatClock(f.hour, f.minute, hour12.value)}`
          : "",
    };
  }),
);

const oneLine = computed(() => summaryLine(zones.value, meetingMs.value, hour12.value));
const block = computed(() =>
  summaryBlock(zones.value, meetingMs.value, durationMin.value, hour12.value),
);

const BAND_LABEL: Record<Band, string> = {
  work: "Working hours",
  edge: "Early or late",
  night: "Night",
};

/* ------------------------------------------------------------------ */
/* controls                                                             */
/* ------------------------------------------------------------------ */

const zoneSpec = computed(() => buildZoneSpec(supported.value, localZone.value));

const DURATIONS = [
  { value: "30", label: "30m" },
  { value: "45", label: "45m" },
  { value: "60", label: "1h" },
  { value: "90", label: "1h 30m" },
  { value: "120", label: "2h" },
];

const CLOCKS = [
  { value: "12", label: "12 hour" },
  { value: "24", label: "24 hour" },
];

const maxStart = computed(() => STRIP_HOURS * 60 - durationMin.value);

function setStart(minutes: number): void {
  const snapped = Math.round(minutes / SNAP_MIN) * SNAP_MIN;
  startMin.value = Math.min(maxStart.value, Math.max(0, snapped));
}

function addZone(id: string): void {
  if (!id) return;
  const zone = zoneFromId(id);
  if (!zone) return;
  const key = zoneId(zone);
  if (zoneIds.value.includes(key) || zoneIds.value.length >= MAX_ZONES) return;
  setZones([...zoneIds.value, key]);
}

const rootEl = ref<HTMLElement | null>(null);

/**
 * Replaces the row list while keeping the selected instant. The first row
 * owns the date and the strip, so when a different place ends up on top the
 * same moment has to be written again on that place's calendar: Tokyo's
 * Wednesday 02:00 is Chicago's Tuesday noon, a different date.
 */
function setZones(next: string[]): void {
  const instant = meetingMs.value;
  const hadReference = reference.value !== null;
  const firstChanged = next[0] !== zoneIds.value[0];
  zoneIds.value = next;
  if (!hadReference || !firstChanged) return;
  const first = next[0] ? zoneFromId(next[0]) : null;
  if (!first) return;
  const anchored = anchorInstant(first, instant);
  dateText.value = anchored.date;
  setStart(anchored.startMin);
}

function removeZone(index: number): void {
  setZones(zoneIds.value.filter((_, i) => i !== index));
  // The button that had focus is gone; hand focus to its neighbor, or to the
  // picker when the list is empty, so Tab does not restart from the page top.
  void nextTick(() => {
    const buttons = rootEl.value?.querySelectorAll<HTMLElement>("[data-tz-remove]") ?? [];
    const target =
      buttons[Math.min(index, buttons.length - 1)] ??
      rootEl.value?.querySelector<HTMLElement>("[data-tz-add] button");
    target?.focus();
  });
}

function moveZone(index: number, delta: number): void {
  const target = index + delta;
  if (target < 0 || target >= zoneIds.value.length) return;
  const next = [...zoneIds.value];
  [next[index], next[target]] = [next[target], next[index]];
  setZones(next);
  void nextTick(revealCursor);
}

/*
 * The two hour boxes hold what is being typed and only commit on change
 * (blur or Enter). Committing per keystroke clamped "20" to "16" halfway
 * through typing it.
 */
const startDraft = ref("9");
const endDraft = ref("17");
const hoursNote = ref("");

watch(
  [dayStart, dayEnd],
  () => {
    startDraft.value = String(dayStart.value);
    endDraft.value = String(dayEnd.value);
  },
  { immediate: true },
);

function commitHours(): void {
  const start = Number(startDraft.value);
  const end = Number(endDraft.value);
  const whole = (n: number, raw: string) => raw.trim() !== "" && Number.isInteger(n);
  if (!whole(start, startDraft.value) || !whole(end, endDraft.value)) {
    hoursNote.value = "Working hours are whole hours, such as 9 and 17.";
  } else if (start < 0 || start > 23 || end < 1 || end > 24) {
    hoursNote.value = "The day starts between 0 and 23 and ends between 1 and 24.";
  } else if (start >= end) {
    hoursNote.value =
      "The working day has to start before it ends. Overnight shifts are not supported yet.";
  } else {
    hoursNote.value = "";
    dayStart.value = start;
    dayEnd.value = end;
    return;
  }
  // Put the boxes back to the hours still in effect.
  startDraft.value = String(dayStart.value);
  endDraft.value = String(dayEnd.value);
}

function setToday(): void {
  dateText.value = "";
}

/* ------------------------------------------------------------------ */
/* the cursor                                                           */
/* ------------------------------------------------------------------ */

const cursorStyle = computed(() => ({
  left: `${(startMin.value / 60) * CELL_PX}px`,
  width: `${(durationMin.value / 60) * CELL_PX}px`,
}));

const cursorText = computed(() => {
  if (!zones.value.length) return "";
  return `${oneLine.value}, ${durationMin.value} minutes`;
});

function onCursorKey(e: KeyboardEvent): void {
  const big = e.shiftKey ? 60 : SNAP_MIN;
  let next: number | null = null;
  if (e.key === "ArrowRight" || e.key === "ArrowUp") next = startMin.value + big;
  else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = startMin.value - big;
  else if (e.key === "PageUp") next = startMin.value + 60;
  else if (e.key === "PageDown") next = startMin.value - 60;
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = maxStart.value;
  if (next === null) return;
  e.preventDefault();
  setStart(next);
  void nextTick(revealCursor);
}

function minutesAt(e: MouseEvent | PointerEvent, el: HTMLElement): number {
  const rect = el.getBoundingClientRect();
  return ((e.clientX - rect.left) / CELL_PX) * 60;
}

let dragging = false;
let dragGrab = 0;

function onTrackDown(e: PointerEvent): void {
  if (e.button !== 0) return;
  const el = e.currentTarget as HTMLElement;
  const at = minutesAt(e, el);
  const inside = at >= startMin.value && at <= startMin.value + durationMin.value;
  // Grabbing the cursor keeps the grab point; clicking elsewhere centers it.
  dragGrab = inside ? at - startMin.value : durationMin.value / 2;
  setStart(at - dragGrab);
  // Touch keeps its horizontal scroll: a tap places the meeting, a drag pans.
  if (e.pointerType === "touch") return;
  dragging = true;
  el.setPointerCapture(e.pointerId);
}

function onTrackMove(e: PointerEvent): void {
  if (!dragging) return;
  setStart(minutesAt(e, e.currentTarget as HTMLElement) - dragGrab);
}

function onTrackUp(e: PointerEvent): void {
  if (!dragging) return;
  dragging = false;
  (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
}

/** Scrolls the strip so the meeting is in view. */
function revealCursor(): void {
  const el = scroller.value;
  if (!el) return;
  const labelWidth = labelProbe.value?.offsetWidth ?? 0;
  const left = (startMin.value / 60) * CELL_PX;
  const right = left + (durationMin.value / 60) * CELL_PX;
  const viewLeft = el.scrollLeft;
  const viewRight = viewLeft + el.clientWidth - labelWidth;
  if (left < viewLeft + CELL_PX || right > viewRight - CELL_PX) {
    el.scrollLeft = Math.max(0, left - 3 * CELL_PX);
  }
}

function pick(minutes: number): void {
  setStart(minutes);
  void nextTick(revealCursor);
}

function cellText(hour: number): string {
  if (!hour12.value) return String(hour);
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}${hour < 12 ? "a" : "p"}`;
}

/* ------------------------------------------------------------------ */
/* fragment                                                             */
/* ------------------------------------------------------------------ */

function syncFragment(): void {
  if (!ready.value) return;
  writeFragment({
    opts: planToFragment({
      zones: zoneIds.value,
      date: dateText.value,
      startMin: startMin.value,
      durationMin: durationMin.value,
      dayStart: dayStart.value,
      dayEnd: dayEnd.value,
      hour12: hour12.value,
    }),
  });
}

watch([zoneIds, dateText, startMin, durationMin, dayStart, dayEnd, hour12], syncFragment);
watch(durationMin, () => setStart(startMin.value));

onMounted(() => {
  now.value = Date.now();
  try {
    localZone.value = new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    localZone.value = "UTC";
  }
  try {
    supported.value = Intl.supportedValuesOf("timeZone");
  } catch {
    supported.value = [];
  }
  // Locales that write times as 15:00 start on the 24 hour clock.
  try {
    hour12.value = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions()
      .hour12 as boolean;
  } catch {
    hour12.value = true;
  }

  const frag = readFragment();
  const plan = planFromFragment(frag.input, frag.opts);
  // An explicit empty list is a shared plan too: it opens empty, not on the
  // starter rows.
  const shared = plan.zones !== undefined;

  if (plan.zones !== undefined) {
    zoneIds.value = plan.zones;
  } else {
    // A first visit shows a working plan instead of an empty table: here,
    // plus two places far enough away to make the strips interesting.
    const starter = [localZone.value, "Europe/London", "Asia/Tokyo", "America/New_York"];
    const ids: string[] = [];
    for (const id of starter) {
      const zone = zoneFromId(id);
      if (!zone) continue;
      const key = zoneId(zone);
      if (!ids.includes(key) && ids.length < 3) ids.push(key);
    }
    zoneIds.value = ids;
  }
  if (plan.date) dateText.value = plan.date;
  if (plan.durationMin !== undefined) durationMin.value = plan.durationMin;
  if (plan.dayStart !== undefined) dayStart.value = plan.dayStart;
  if (plan.dayEnd !== undefined) dayEnd.value = plan.dayEnd;
  if (plan.hour12 !== undefined) hour12.value = plan.hour12;

  if (plan.startMin !== undefined) {
    setStart(plan.startMin);
  } else {
    // Open on the best shared slot rather than an arbitrary hour.
    const best = suggestions.value[0];
    setStart(best ? best.minutes : dayStart.value * 60);
  }

  ready.value = true;
  // A shared link keeps its exact fragment until something changes.
  if (!shared) syncFragment();
  void nextTick(revealCursor);
});
</script>

<template>
  <!-- The min height is the mounted size of the default three place plan,
       held from the first paint so the page below does not jump. -->
  <div
    ref="rootEl"
    class="flex min-h-[860px] flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:min-h-[790px] sm:p-6"
  >
    <!-- controls -->
    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div class="flex flex-col gap-1.5 sm:col-span-2" data-tz-add>
        <Label id="tz-add-label" class="text-xs text-muted-foreground">Add a place</Label>
        <SearchableSelect
          :spec="zoneSpec"
          model-value=""
          aria-labelledby="tz-add-label"
          placeholder="Search a city or time zone"
          :disabled="zoneIds.length >= MAX_ZONES"
          @update:model-value="addZone"
        />
      </div>
      <div class="flex flex-col gap-1.5">
        <Label for="tz-date" class="text-xs text-muted-foreground"
          >Date{{ reference ? ` in ${reference.label}` : "" }}</Label
        >
        <div class="flex gap-2">
          <Input
            id="tz-date"
            type="date"
            class="h-8"
            :model-value="planDate ? formatPlanDate(planDate) : ''"
            @update:model-value="dateText = String($event)"
          />
          <Button variant="outline" size="sm" :disabled="dateText === ''" @click="setToday">
            Today
          </Button>
        </div>
      </div>
      <div class="flex flex-col gap-1.5">
        <span id="tz-hours-label" class="text-xs text-muted-foreground"
          >Working hours (local, 0 to 24)</span
        >
        <div class="flex items-center gap-2" role="group" aria-labelledby="tz-hours-label">
          <Input
            type="number"
            class="h-8 tabular-nums"
            aria-label="Working day starts at hour"
            min="0"
            max="23"
            step="1"
            inputmode="numeric"
            :model-value="startDraft"
            @update:model-value="startDraft = String($event)"
            @change="commitHours"
          />
          <span class="text-xs text-muted-foreground">to</span>
          <Input
            type="number"
            class="h-8 tabular-nums"
            aria-label="Working day ends at hour"
            min="1"
            max="24"
            step="1"
            inputmode="numeric"
            :model-value="endDraft"
            @update:model-value="endDraft = String($event)"
            @change="commitHours"
          />
        </div>
        <p v-if="hoursNote" class="text-xs text-destructive" role="alert">{{ hoursNote }}</p>
      </div>
    </div>

    <div class="flex flex-wrap items-end gap-x-5 gap-y-3">
      <div class="flex flex-col gap-1.5">
        <span id="tz-dur-label" class="text-xs text-muted-foreground">Meeting length</span>
        <Segmented
          :model-value="String(durationMin)"
          :options="DURATIONS"
          aria-labelledby="tz-dur-label"
          @update:model-value="durationMin = Number($event)"
        />
      </div>
      <div class="flex flex-col gap-1.5">
        <span id="tz-clock-label" class="text-xs text-muted-foreground">Clock</span>
        <Segmented
          :model-value="hour12 ? '12' : '24'"
          :options="CLOCKS"
          aria-labelledby="tz-clock-label"
          @update:model-value="hour12 = $event === '12'"
        />
      </div>
    </div>

    <EmptyState
      v-if="ready && zones.length === 0"
      title="No places yet"
      hint="Add a city or time zone above to start a plan."
      icon="Clock3"
    />

    <!-- the strips -->
    <div v-else-if="ready" class="flex flex-col gap-2">
      <div
        ref="scroller"
        class="tz-scroll overflow-x-auto rounded-[10px] bg-secondary shadow-[var(--sh-inset)]"
        tabindex="-1"
      >
        <div class="relative w-max min-w-full py-2">
          <div v-for="(row, index) in rows" :key="row.zone.id" class="flex items-stretch">
            <div
              :ref="index === 0 ? (el) => (labelProbe = el as HTMLElement | null) : undefined"
              class="tz-label sticky left-0 z-20 flex shrink-0 items-center gap-1 bg-secondary py-1 pr-2 pl-3"
            >
              <div class="flex min-w-0 flex-1 flex-col">
                <span class="truncate text-sm font-medium" :title="row.zone.id">{{
                  row.zone.label
                }}</span>
                <span class="truncate text-xs text-muted-foreground tabular-nums">{{
                  row.offset
                }}</span>
              </div>
              <div class="tz-label-actions">
                <button
                  type="button"
                  class="tz-icon"
                  :aria-label="`Move ${row.zone.label} up`"
                  :disabled="index === 0"
                  @click="moveZone(index, -1)"
                >
                  <ArrowUp class="size-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="tz-icon"
                  :aria-label="`Move ${row.zone.label} down`"
                  :disabled="index === rows.length - 1"
                  @click="moveZone(index, 1)"
                >
                  <ArrowDown class="size-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="tz-icon"
                  data-tz-remove
                  :aria-label="`Remove ${row.zone.label}`"
                  @click="removeZone(index)"
                >
                  <X class="size-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div class="flex py-1" aria-hidden="true">
              <div
                v-for="cell in row.cells"
                :key="cell.ms"
                class="tz-cell"
                :class="[`tz-${cell.band}`, cell.newDay ? 'tz-newday' : '']"
                :style="{ width: `${CELL_PX}px` }"
                :title="`${formatClock(cell.hour, cell.minute, hour12)} in ${row.zone.label}`"
              >
                <span v-if="cell.dayLabel" class="tz-day">{{ cell.dayLabel }}</span>
                <span class="tabular-nums">{{ cellText(cell.hour) }}</span>
              </div>
            </div>
          </div>

          <!-- One overlay across every row carries the cursor, so a column
               is visibly the same instant in every place. -->
          <div
            class="tz-track absolute top-0 bottom-0 z-10"
            :style="{ width: `${STRIP_HOURS * CELL_PX}px` }"
            @pointerdown="onTrackDown"
            @pointermove="onTrackMove"
            @pointerup="onTrackUp"
            @pointercancel="onTrackUp"
          >
            <div
              class="tz-cursor absolute top-1 bottom-1 rounded-[8px] outline-none"
              :style="cursorStyle"
              role="slider"
              tabindex="0"
              aria-label="Meeting start time"
              aria-orientation="horizontal"
              :aria-valuemin="0"
              :aria-valuemax="maxStart"
              :aria-valuenow="startMin"
              :aria-valuetext="cursorText"
              @keydown="onCursorKey"
            />
          </div>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span class="inline-flex items-center gap-1.5"
          ><span class="tz-swatch tz-work" aria-hidden="true" />Working hours</span
        >
        <span class="inline-flex items-center gap-1.5"
          ><span class="tz-swatch tz-edge" aria-hidden="true" />Early or late</span
        >
        <span class="inline-flex items-center gap-1.5"
          ><span class="tz-swatch tz-night" aria-hidden="true" />Night</span
        >
        <span>Click or drag the strip, or focus the marker and use the arrow keys.</span>
      </div>
    </div>

    <!-- suggestions -->
    <div v-if="ready && zones.length > 1 && suggestions.length" class="flex flex-col gap-2">
      <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
        >Best overlap</span
      >
      <div class="flex flex-wrap gap-2">
        <Button
          v-for="slot in suggestions"
          :key="slot.ms"
          variant="outline"
          size="sm"
          class="h-auto py-1.5"
          :aria-pressed="slot.minutes === startMin"
          @click="pick(slot.minutes)"
        >
          <span class="flex flex-col items-start text-left">
            <span class="tabular-nums">{{ slot.label }}</span>
            <span class="text-xs font-normal text-muted-foreground"
              >{{ slot.working }} of {{ slot.total }} in working hours</span
            >
          </span>
        </Button>
      </div>
    </div>

    <ErrorBanner v-for="warning in warnings" :key="warning" variant="warning" :message="warning" />

    <!-- the chosen meeting -->
    <div
      v-if="ready && zones.length"
      class="flex flex-col gap-3 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >Meeting</span
        >
        <div class="flex flex-wrap gap-1">
          <CopyButton :text="oneLine" label="Copy summary" />
          <CopyButton :text="block" label="Copy details" />
        </div>
      </div>
      <p class="font-mono text-sm break-words" role="status" aria-live="polite">{{ oneLine }}</p>

      <ul class="flex flex-col gap-2">
        <li
          v-for="row in rows"
          :key="row.zone.id"
          class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[8px] border bg-card px-3 py-2"
        >
          <span class="min-w-24 text-sm font-medium">{{ row.zone.label }}</span>
          <span class="text-sm tabular-nums">{{ row.date }}, {{ row.from }} to {{ row.to }}</span>
          <span class="tz-badge" :class="`tz-${row.band}`">{{ BAND_LABEL[row.band] }}</span>
          <span class="ml-auto flex min-w-0 items-center gap-1">
            <code class="truncate font-mono text-xs text-muted-foreground">{{ row.iso }}</code>
            <CopyButton :text="row.iso" :toast-title="`Copied the ${row.zone.label} time`" />
          </span>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.tz-label {
  width: 6.5rem;
  flex-direction: column;
  align-items: stretch;
}
.tz-label-actions {
  display: flex;
  align-items: center;
  gap: 0.125rem;
}
@media (min-width: 640px) {
  .tz-label {
    flex-direction: row;
    align-items: center;
  }
  .tz-label-actions {
    flex-shrink: 0;
  }
}
@media (min-width: 640px) {
  .tz-label {
    width: 12rem;
  }
}
.tz-track {
  left: 6.5rem;
  touch-action: pan-x pan-y;
  cursor: pointer;
}
@media (min-width: 640px) {
  .tz-track {
    left: 12rem;
  }
}
.tz-cell {
  position: relative;
  display: flex;
  flex-shrink: 0;
  align-items: flex-end;
  justify-content: center;
  min-height: 2.75rem;
  padding-bottom: 0.3rem;
  font-size: 11px;
  line-height: 1;
  border-left: 1px solid color-mix(in oklab, var(--border) 60%, transparent);
}
.tz-work {
  background: color-mix(in oklab, var(--positive) 24%, var(--card));
  color: var(--foreground);
}
.tz-edge {
  background: color-mix(in oklab, var(--positive) 8%, var(--card));
  color: var(--foreground);
}
.tz-night {
  background: color-mix(in oklab, var(--foreground) 7%, var(--secondary));
  color: var(--muted-foreground);
}
.tz-newday {
  border-left: 1px solid var(--foreground);
}
.tz-day {
  position: absolute;
  top: 0.2rem;
  left: 0.25rem;
  z-index: 11;
  pointer-events: none;
  font-size: 10px;
  font-weight: 600;
  white-space: nowrap;
  color: var(--foreground);
}
.tz-cursor {
  border: 1px solid var(--primary);
  background: color-mix(in oklab, var(--primary) 18%, transparent);
  box-shadow: 0 0 0 1px color-mix(in oklab, var(--primary) 30%, transparent);
  cursor: grab;
  transition: background-color 120ms ease-out;
}
.tz-cursor:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}
.tz-icon {
  display: grid;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  border-radius: 6px;
  color: var(--muted-foreground);
  outline: none;
  transition:
    color 120ms ease-out,
    background-color 120ms ease-out;
}
.tz-icon:hover:not(:disabled) {
  background: var(--accent);
  color: var(--foreground);
}
.tz-icon:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}
.tz-icon:disabled {
  opacity: 0.35;
}
.tz-swatch {
  display: inline-block;
  width: 0.875rem;
  height: 0.875rem;
  border-radius: 4px;
  border: 1px solid var(--border);
}
.tz-badge {
  padding: 0.15rem 0.5rem;
  border-radius: 999px;
  font-size: 12px;
  border: 1px solid var(--border);
}
@media (prefers-reduced-motion: reduce) {
  .tz-cursor,
  .tz-icon {
    transition: none;
  }
}
</style>

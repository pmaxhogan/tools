<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Shuffle, Trash2 } from "lucide-vue-next";
import { ToolError, type ToolMeta } from "@/tools/types";
import { getRng, parseDiceNotation, rollDice, shuffle } from "@/tools/random-picker/index";
import {
  countDuplicates,
  drawSeed,
  parseItems,
  parseWeighted,
  pickDistinct,
  pickNumbers,
  pickWeighted,
  pickWithReplacement,
  splitBySize,
  splitIntoGroups,
  weightShares,
} from "@/tools/random-picker/draw";
import { readFragment, writeFragment } from "@/lib/fragment";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";
import FileDrop from "../FileDrop.vue";

/**
 * Bespoke panel for the random picker: a list on one side, a draw on the
 * other. Every draw is computed in src/tools/random-picker (index.ts and
 * draw.ts); this file holds the controls, asks for a random source, and
 * renders the result and this visit's history.
 *
 * A draw only happens on an explicit press, never on a keystroke, so a result
 * on screen is always the one the visitor asked for. History lives in memory
 * and is gone on reload.
 */
defineProps<{ meta: ToolMeta }>();

type Mode = "pick" | "shuffle" | "teams" | "dice" | "coin" | "number";

const MODES: { value: Mode; label: string }[] = [
  { value: "pick", label: "Pick" },
  { value: "shuffle", label: "Shuffle" },
  { value: "teams", label: "Teams" },
  { value: "dice", label: "Dice" },
  { value: "coin", label: "Coin" },
  { value: "number", label: "Number" },
];

const TEAM_BY = [
  { value: "count", label: "Number of teams" },
  { value: "size", label: "People per team" },
];

const DICE_PRESETS = ["d4", "d6", "d8", "d10", "d12", "d20", "d100", "2d6", "4d6"];

const SAMPLE_LIST = "Ada\nGrace\nAlan\nKatherine\nLinus\nBarbara\nDennis";

const mode = ref<Mode>("pick");
const list = ref("");
/**
 * One count per mode: "2 teams" must not become "pick 2", and Teams starts at
 * 2 because a single team of everyone is never what was asked for.
 */
const COUNT_DEFAULTS: Record<Mode, number> = {
  pick: 1,
  shuffle: 1,
  teams: 2,
  dice: 1,
  coin: 1,
  number: 1,
};
const counts = ref<Record<Mode, number>>({ ...COUNT_DEFAULTS });
const count = computed({
  get: () => counts.value[mode.value],
  set: (value: number) => {
    counts.value[mode.value] = value;
  },
});
const replacement = ref(false);
const weighted = ref(false);
const dedupe = ref(false);
const teamBy = ref("count");
const dice = ref("d20");
const numMin = ref(1);
const numMax = ref(100);
const seed = ref("");

const ready = ref(false);
const usesList = computed(
  () => mode.value === "pick" || mode.value === "shuffle" || mode.value === "teams",
);
const usesCount = computed(() => mode.value !== "shuffle" && mode.value !== "dice");

const items = computed(() => parseItems(list.value, dedupe.value));
const duplicates = computed(() => countDuplicates(list.value));
const weightedEntries = computed(() =>
  weighted.value && mode.value === "pick" ? parseWeighted(list.value) : [],
);
const shares = computed(() => weightShares(weightedEntries.value).slice(0, 12));
const itemCount = computed(() =>
  weighted.value && mode.value === "pick" ? weightedEntries.value.length : items.value.length,
);

const countLabel = computed(() => {
  switch (mode.value) {
    case "pick":
      return "How many to pick";
    case "teams":
      return teamBy.value === "size" ? "People per team" : "Number of teams";
    case "coin":
      return "Flips";
    default:
      return "How many numbers";
  }
});

/* ---------------------------------------------------------------- */
/* results                                                           */
/* ---------------------------------------------------------------- */

interface Group {
  label: string;
  items: string[];
}

interface Draw {
  id: number;
  mode: Mode;
  /** Short line over the result, e.g. "Picked 2 of 7". */
  title: string;
  /** The values, in draw order; shown large when there are few. */
  values: string[];
  /** Teams, when the draw produced groups. */
  groups?: Group[];
  /** A secondary line: a dice total, a heads and tails tally. */
  detail?: string;
  /** Plain text for the copy button. */
  text: string;
  /** How the randomness was sourced, shown with the result. */
  source: string;
}

const current = ref<Draw | null>(null);
const history = ref<Draw[]>([]);
const error = ref<{ message: string; fix?: string } | null>(null);
/** Counts draws under the current seed so each press is a new, repeatable draw. */
const drawNumber = ref(0);
/** Bumped on every draw to restart the reveal animation. */
const revealKey = ref(0);
let nextId = 1;

function sourceNote(usedSeed: string): string {
  if (!usedSeed) return "Cryptographic randomness, not repeatable";
  return drawNumber.value <= 1
    ? `Seed "${seed.value.trim()}", draw 1`
    : `Seed "${seed.value.trim()}", draw ${drawNumber.value}`;
}

function compute(next: () => number): Omit<Draw, "id" | "source" | "mode"> {
  const n = Math.floor(Number(count.value));
  switch (mode.value) {
    case "pick": {
      const values = weighted.value
        ? pickWeighted(weightedEntries.value, n, replacement.value, next)
        : replacement.value
          ? pickWithReplacement(items.value, n, next)
          : pickDistinct(items.value, n, next);
      return {
        title: `Picked ${values.length} of ${itemCount.value}`,
        values,
        text: values.join("\n"),
      };
    }
    case "shuffle": {
      if (items.value.length === 0)
        throw new ToolError(
          "empty-input",
          "The list is empty.",
          "Type or paste at least one item, one per line.",
        );
      const values = shuffle(items.value, next);
      return {
        title: `Shuffled ${values.length} ${values.length === 1 ? "item" : "items"}`,
        values,
        text: values.join("\n"),
      };
    }
    case "teams": {
      const teams =
        teamBy.value === "size"
          ? splitBySize(items.value, n, next)
          : splitIntoGroups(items.value, n, next);
      const groups = teams.map((members, i) => ({ label: `Team ${i + 1}`, items: members }));
      return {
        title: `${items.value.length} ${items.value.length === 1 ? "name" : "names"} in ${groups.length} ${groups.length === 1 ? "team" : "teams"}`,
        values: [],
        groups,
        text: groups.map((g) => `${g.label}: ${g.items.join(", ")}`).join("\n"),
      };
    }
    case "dice": {
      const notation = parseDiceNotation(dice.value);
      const result = rollDice(notation, next);
      const mod =
        result.modifier === 0
          ? ""
          : ` ${result.modifier > 0 ? "+" : "-"} ${Math.abs(result.modifier)}`;
      const many = result.rolls.length > 1 || result.modifier !== 0;
      return {
        title: `Rolled ${dice.value.trim()}`,
        values: [String(result.total)],
        detail: many ? `${result.rolls.join(" + ")}${mod} = ${result.total}` : undefined,
        text: many ? `${result.rolls.join(" + ")}${mod} = ${result.total}` : String(result.total),
      };
    }
    case "coin": {
      const flips = pickWithReplacement(["Heads", "Tails"], n, next);
      const heads = flips.filter((f) => f === "Heads").length;
      return {
        title: flips.length === 1 ? "Coin flip" : `${flips.length} coin flips`,
        values: flips,
        detail: flips.length > 1 ? `${heads} heads, ${flips.length - heads} tails` : undefined,
        text: flips.join(", "),
      };
    }
    case "number": {
      const lo = Math.min(Number(numMin.value), Number(numMax.value));
      const hi = Math.max(Number(numMin.value), Number(numMax.value));
      const values = pickNumbers(lo, hi, n, !replacement.value, next).map(String);
      return {
        title: `From ${lo} to ${hi}`,
        values,
        text: values.join(", "),
      };
    }
  }
}

function draw(): void {
  drawNumber.value += 1;
  const usedSeed = drawSeed(seed.value, drawNumber.value);
  try {
    const result = compute(getRng(usedSeed));
    const entry: Draw = { ...result, id: nextId++, mode: mode.value, source: sourceNote(usedSeed) };
    current.value = entry;
    history.value = [entry, ...history.value].slice(0, 30);
    error.value = null;
    revealKey.value += 1;
  } catch (e) {
    drawNumber.value -= 1;
    current.value = null;
    error.value =
      e instanceof ToolError
        ? { message: e.message, fix: e.fix }
        : { message: e instanceof Error ? e.message : "Could not draw." };
  }
}

function clearHistory(): void {
  history.value = [];
}

const drawLabel = computed(() => {
  switch (mode.value) {
    case "pick":
      return current.value?.mode === "pick" ? "Pick again" : "Pick";
    case "shuffle":
      return "Shuffle";
    case "teams":
      return "Make teams";
    case "dice":
      return "Roll";
    case "coin":
      return "Flip";
    default:
      return "Draw";
  }
});

/** Few short values read as a headline; many read as a list. */
const bigValues = computed(() => {
  const c = current.value;
  return c !== null && c.values.length > 0 && c.values.length <= 6;
});

/* ---------------------------------------------------------------- */
/* input                                                             */
/* ---------------------------------------------------------------- */

async function onFiles(files: File[]): Promise<void> {
  const file = files[0];
  if (file) list.value = await file.text();
}

function loadSample(): void {
  list.value = SAMPLE_LIST;
}

function commitInt(target: "count" | "numMin" | "numMax", event: Event): void {
  const el = event.target as HTMLInputElement;
  const n = Math.round(Number(el.value));
  const refs = { count, numMin, numMax };
  const fallback = refs[target].value;
  let value = Number.isFinite(n) && el.value.trim() !== "" ? n : fallback;
  if (target === "count") value = Math.max(1, value);
  refs[target].value = value;
  el.value = String(value);
}

/* ---------------------------------------------------------------- */
/* fragment                                                          */
/* ---------------------------------------------------------------- */

function syncFragment(): void {
  const opts: Record<string, string> = {};
  if (mode.value !== "pick") opts.mode = mode.value;
  if (count.value !== COUNT_DEFAULTS[mode.value]) opts.count = String(count.value);
  if (replacement.value) opts.rep = "true";
  if (weighted.value) opts.w = "true";
  if (dedupe.value) opts.dd = "true";
  if (teamBy.value !== "count") opts.by = teamBy.value;
  if (dice.value !== "d20") opts.d = dice.value;
  if (numMin.value !== 1) opts.min = String(numMin.value);
  if (numMax.value !== 100) opts.max = String(numMax.value);
  if (seed.value.trim()) opts.seed = seed.value.trim();
  // The untouched sample is the panel's suggestion, not the visitor's list, so
  // it stays out of the link; a link with no list loads the sample again.
  const shared = list.value && list.value !== SAMPLE_LIST ? list.value : undefined;
  writeFragment({ input: shared, opts });
}

/** Returns true when the link carried a list of its own. */
function loadFragment(): boolean {
  const frag = readFragment();
  const raw = frag.opts;
  let hadList = false;
  if (raw.mode && MODES.some((m) => m.value === raw.mode)) mode.value = raw.mode as Mode;
  // Links from the generic shell kept dice notation in the main input.
  if (mode.value === "dice" && frag.input && !raw.d) dice.value = frag.input;
  else if (frag.input !== undefined) {
    list.value = frag.input;
    hadList = true;
  }
  if (raw.d) dice.value = raw.d;
  const n = Number(raw.count);
  if (Number.isFinite(n) && n >= 1) count.value = Math.floor(n);
  replacement.value = raw.rep === "true";
  weighted.value = raw.w === "true";
  dedupe.value = raw.dd === "true";
  if (raw.by === "size") teamBy.value = "size";
  if (raw.min !== undefined && Number.isFinite(Number(raw.min))) numMin.value = Number(raw.min);
  if (raw.max !== undefined && Number.isFinite(Number(raw.max))) numMax.value = Number(raw.max);
  if (raw.seed) seed.value = raw.seed;
  return hadList;
}

onMounted(() => {
  const hadList = loadFragment();
  // No list in the link means a list to play with; a shared list is left as sent.
  if (!hadList) list.value = SAMPLE_LIST;
  // After the watchers queued by the lines above have run, so restoring state
  // on load never rewrites the address bar by itself.
  void nextTick(() => {
    ready.value = true;
  });
});

let debounce: ReturnType<typeof setTimeout> | undefined;
watch(
  [mode, list, count, replacement, weighted, dedupe, teamBy, dice, numMin, numMax, seed],
  () => {
    if (!ready.value) return;
    clearTimeout(debounce);
    debounce = setTimeout(syncFragment, 200);
  },
);

// A new seed, list or mode starts the repeatable sequence over.
watch(
  [seed, mode, list, dedupe, weighted, replacement, teamBy, dice, numMin, numMax, count],
  () => {
    drawNumber.value = 0;
  },
  // Sync, because a preset chip changes the notation and draws in the same
  // handler: the sequence must restart before that draw, not after it.
  { flush: "sync" },
);

watch(mode, () => {
  error.value = null;
});

onBeforeUnmount(() => clearTimeout(debounce));

function onKey(event: KeyboardEvent): void {
  // A box that already handled Enter itself has drawn; do not draw again.
  if (event.defaultPrevented) return;
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    draw();
  }
}
</script>

<template>
  <div
    class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6"
    @keydown="onKey"
  >
    <Segmented
      :model-value="mode"
      :options="MODES"
      label="What to do"
      wrap
      class="self-start"
      @update:model-value="(value: string) => (mode = value as Mode)"
    />

    <div class="grid gap-5 lg:grid-cols-2">
      <!-- left: input and controls -->
      <div class="flex min-w-0 flex-col gap-4">
        <div v-if="usesList" class="flex flex-col gap-2">
          <FileDrop
            bare
            :interactive="false"
            accept="text/*,.txt,.csv"
            class="rounded-[10px] focus-within:ring-3 focus-within:ring-ring/50"
            @files="onFiles"
          >
            <template #default="{ open }">
              <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
                <Label
                  for="picker-list"
                  class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
                  >{{ mode === "teams" ? "Names" : "Items" }}, one per line</Label
                >
                <div class="flex items-center gap-1">
                  <Button v-if="!list" variant="ghost" size="sm" @click="loadSample">
                    Load sample
                  </Button>
                  <Button v-else variant="ghost" size="sm" @click="list = ''">Clear</Button>
                  <Button variant="ghost" size="sm" @click="open">Open file</Button>
                </div>
              </div>
              <Textarea
                id="picker-list"
                v-model="list"
                :placeholder="
                  weighted && mode === 'pick' ? 'Ada, 3\nGrace, 1\nAlan, 1' : 'Ada\nGrace\nAlan'
                "
                class="max-h-80 min-h-40 overflow-y-auto border-0 bg-transparent font-mono text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
                spellcheck="false"
              />
            </template>
          </FileDrop>
          <p class="text-xs text-muted-foreground tabular-nums" aria-live="polite">
            {{ itemCount.toLocaleString("en-US") }} {{ itemCount === 1 ? "item" : "items" }}
            <template v-if="duplicates > 0 && !(weighted && mode === 'pick')">
              ({{ duplicates }} {{ duplicates === 1 ? "repeat" : "repeats" }}
              {{ dedupe ? "removed" : "kept" }})
            </template>
          </p>
        </div>

        <div v-if="mode === 'dice'" class="flex flex-col gap-2">
          <Label for="picker-dice" class="text-xs text-muted-foreground"
            >Dice notation, like 3d6+2</Label
          >
          <Input
            id="picker-dice"
            v-model="dice"
            class="font-mono sm:max-w-xs"
            spellcheck="false"
            autocomplete="off"
            placeholder="d20"
            @keydown.enter.prevent="draw"
          />
          <div class="flex flex-wrap gap-1.5">
            <Button
              v-for="preset in DICE_PRESETS"
              :key="preset"
              variant="outline"
              size="sm"
              class="font-mono"
              :aria-pressed="dice.trim().toLowerCase() === preset"
              @click="
                dice = preset;
                draw();
              "
            >
              {{ preset }}
            </Button>
          </div>
        </div>

        <div v-if="mode === 'number'" class="grid grid-cols-2 gap-3 sm:max-w-xs">
          <div class="flex flex-col gap-1.5">
            <Label for="picker-min" class="text-xs text-muted-foreground">From</Label>
            <Input
              id="picker-min"
              type="number"
              inputmode="numeric"
              :value="numMin"
              class="font-mono tabular-nums"
              @change="(e: Event) => commitInt('numMin', e)"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label for="picker-max" class="text-xs text-muted-foreground">To</Label>
            <Input
              id="picker-max"
              type="number"
              inputmode="numeric"
              :value="numMax"
              class="font-mono tabular-nums"
              @change="(e: Event) => commitInt('numMax', e)"
            />
          </div>
        </div>

        <div v-if="mode === 'teams'" class="flex flex-col gap-1.5">
          <span id="picker-by-label" class="text-xs text-muted-foreground">Split by</span>
          <Segmented
            v-model="teamBy"
            :options="TEAM_BY"
            aria-labelledby="picker-by-label"
            wrap
            class="self-start"
          />
        </div>

        <div v-if="usesCount" class="flex flex-col gap-1.5">
          <Label for="picker-count" class="text-xs text-muted-foreground">{{ countLabel }}</Label>
          <Input
            id="picker-count"
            type="number"
            inputmode="numeric"
            min="1"
            :value="count"
            class="w-28 font-mono tabular-nums"
            @change="(e: Event) => commitInt('count', e)"
            @keydown.enter="
              (e: Event) => {
                e.preventDefault();
                commitInt('count', e);
                draw();
              }
            "
          />
        </div>

        <div class="flex flex-col gap-3">
          <div v-if="mode === 'pick' || mode === 'number'" class="flex items-center gap-2">
            <Switch id="picker-rep" v-model="replacement" />
            <Label for="picker-rep" class="cursor-pointer text-sm"
              >Allow the same {{ mode === "number" ? "number" : "item" }} more than once</Label
            >
          </div>
          <div v-if="mode === 'pick'" class="flex items-center gap-2">
            <Switch id="picker-weighted" v-model="weighted" />
            <Label for="picker-weighted" class="cursor-pointer text-sm"
              >Weighted: write each line as
              <span class="font-mono text-muted-foreground">item, weight</span></Label
            >
          </div>
          <div v-if="usesList && !(weighted && mode === 'pick')" class="flex items-center gap-2">
            <Switch id="picker-dedupe" v-model="dedupe" />
            <Label for="picker-dedupe" class="cursor-pointer text-sm">Remove repeated lines</Label>
          </div>
        </div>

        <ul
          v-if="shares.length"
          class="flex flex-col gap-1 text-xs text-muted-foreground"
          aria-label="Chance per pick"
        >
          <li v-for="entry in shares" :key="entry.item" class="flex items-center gap-2">
            <span class="w-12 shrink-0 text-right font-mono tabular-nums"
              >{{ (entry.share * 100).toFixed(1) }}%</span
            >
            <span
              class="h-1.5 shrink-0 rounded-full bg-[image:var(--grad-brand)]"
              :style="{ width: `${Math.max(2, entry.share * 96)}px` }"
              aria-hidden="true"
            />
            <span class="truncate">{{ entry.item }}</span>
          </li>
          <li v-if="weightedEntries.length > shares.length">
            and {{ weightedEntries.length - shares.length }} more
          </li>
        </ul>

        <div class="flex flex-col gap-1.5 sm:max-w-xs">
          <Label for="picker-seed" class="text-xs text-muted-foreground"
            >Seed, for a draw you can repeat</Label
          >
          <Input
            id="picker-seed"
            v-model="seed"
            class="font-mono"
            spellcheck="false"
            autocomplete="off"
            placeholder="Blank for true randomness"
          />
        </div>
      </div>

      <!-- right: the draw -->
      <div class="flex min-w-0 flex-col gap-4">
        <div
          class="flex min-h-56 flex-col gap-4 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)] sm:p-6"
        >
          <div class="flex flex-wrap items-center gap-2">
            <Button size="lg" @click="draw">
              <Shuffle class="size-4" aria-hidden="true" />
              {{ drawLabel }}
            </Button>
            <CopyButton
              v-if="current"
              :text="current.text"
              label="Copy result"
              variant="outline"
              size="lg"
              toast-title="Result copied"
            />
          </div>

          <ErrorBanner v-if="error" :message="error.message" :hint="error.fix" />

          <!-- The live region stays mounted; only its content is replaced, so
               a screen reader announces each new draw. -->
          <div role="status" aria-live="polite">
            <div v-if="current" :key="revealKey" class="reveal flex flex-col gap-3">
              <p class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
                {{ current.title }}
              </p>

              <div v-if="bigValues" class="flex flex-wrap gap-x-5 gap-y-2">
                <span
                  v-for="(value, i) in current.values"
                  :key="i"
                  class="font-semibold tracking-[-0.014em] break-words tabular-nums"
                  :class="
                    current.values.length === 1 ? 'text-4xl sm:text-5xl' : 'text-2xl sm:text-3xl'
                  "
                  >{{ value }}</span
                >
              </div>

              <ol
                v-else-if="current.values.length"
                class="max-h-80 list-decimal overflow-y-auto pl-8 font-mono text-sm leading-relaxed marker:text-muted-foreground"
                tabindex="0"
                aria-label="Results, scrollable"
              >
                <li v-for="(value, i) in current.values" :key="i" class="break-words">
                  {{ value }}
                </li>
              </ol>

              <div v-if="current.groups" class="grid gap-3 sm:grid-cols-2">
                <div
                  v-for="group in current.groups"
                  :key="group.label"
                  class="rounded-[8px] border bg-card p-3 shadow-[var(--sh-sm)]"
                >
                  <div class="mb-1 flex items-center justify-between gap-2">
                    <span class="text-sm font-semibold"
                      >{{ group.label }}
                      <span class="font-normal text-muted-foreground tabular-nums"
                        >({{ group.items.length }})</span
                      ></span
                    >
                    <CopyButton
                      :text="group.items.join('\n')"
                      :aria-label="`Copy ${group.label}`"
                    />
                  </div>
                  <ul class="text-sm leading-relaxed">
                    <li v-for="(member, m) in group.items" :key="m" class="break-words">
                      {{ member }}
                    </li>
                  </ul>
                </div>
              </div>

              <p v-if="current.detail" class="font-mono text-sm tabular-nums">
                {{ current.detail }}
              </p>
              <p class="text-xs text-muted-foreground">{{ current.source }}</p>
            </div>
          </div>

          <p v-if="!current && !error" class="text-sm text-muted-foreground">
            Press {{ drawLabel }} to draw. Nothing is picked until you ask.
          </p>
        </div>

        <section v-if="history.length > 1" class="flex flex-col gap-2" aria-label="Earlier draws">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
              Earlier draws this visit
            </h3>
            <Button variant="ghost" size="sm" @click="clearHistory">
              <Trash2 class="size-4" aria-hidden="true" />
              Clear
            </Button>
          </div>
          <ul
            class="flex max-h-56 flex-col gap-1 overflow-y-auto text-sm"
            tabindex="0"
            aria-label="Earlier draws, scrollable"
          >
            <li
              v-for="entry in history.slice(1)"
              :key="entry.id"
              class="flex items-baseline gap-2 rounded-[8px] px-2 py-1 odd:bg-secondary/60"
            >
              <span class="shrink-0 text-xs text-muted-foreground">{{ entry.title }}</span>
              <span class="min-w-0 truncate font-mono">{{ entry.text.replace(/\n/g, ", ") }}</span>
            </li>
          </ul>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.reveal {
  animation: reveal 160ms cubic-bezier(0.2, 0.7, 0.3, 1);
}
@keyframes reveal {
  from {
    opacity: 0;
    transform: translateY(4px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .reveal {
    animation: none;
  }
}
</style>

<script setup lang="ts">
import type { OptionSpec } from "@/tools/types";
import { computed, ref, watch } from "vue";
import { Eye, EyeOff } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Segmented } from "@/components/ui/segmented";
import { flattenSelectOptions, shouldRenderSegmented } from "@/lib/select-options";

const props = defineProps<{ spec: OptionSpec; modelValue: unknown }>();
const emit = defineEmits<{ "update:modelValue": [value: unknown] }>();

/**
 * A short, flat select becomes a segmented button group; everything else stays
 * the searchable dropdown. `shouldRenderSegmented` owns the rule so the worker
 * and the tests can ask the same question.
 */
const segmented = computed(() => props.spec.kind === "select" && shouldRenderSegmented(props.spec));

/** The flat leaf options a segmented group renders. Empty for other kinds. */
const segmentedOptions = computed(() =>
  props.spec.kind === "select" ? flattenSelectOptions(props.spec) : [],
);

/* ---------------------------------------------------------------- */
/* secrets                                                           */
/* ---------------------------------------------------------------- */

/**
 * A `sensitive` text option holds a password, a shared secret, or a signing
 * key. Two shapes, because a textarea has no masked form:
 *
 *   - one line: a real `<input type="password">` with a show and hide toggle.
 *   - multiline: once it holds a value it collapses to a one line summary
 *     with a Reveal button, so a PEM block is not left open on screen.
 *
 * Nothing here decides whether the value is shareable. ToolShell keeps a
 * sensitive value out of the URL fragment in both directions; this component
 * only decides what is on screen.
 */
const sensitive = computed(() => props.spec.kind === "text" && props.spec.sensitive === true);
const multiline = computed(() => props.spec.kind === "text" && props.spec.multiline === true);

/** Toggled by the show and hide button. Always starts hidden. */
const revealed = ref(false);

const text = computed(() => String(props.modelValue ?? ""));

/** True while a sensitive multiline value is folded into its summary line. */
const collapsed = computed(
  () => sensitive.value && multiline.value && !revealed.value && text.value !== "",
);

/** The summary that stands in for a hidden PEM block or other long secret. */
const summary = computed(() => `Key set (${text.value.length.toLocaleString("en-US")} characters)`);

/* ---------------------------------------------------------------- */
/* help text and units                                               */
/* ---------------------------------------------------------------- */

/** Optional one line of help under the control, tied to it for screen readers. */
const hint = computed(() => props.spec.hint ?? "");
const hintId = computed(() => (hint.value ? `${props.spec.id}-hint` : undefined));

/** Unit suffix for number and slider options ("ms", "px", "%"). */
const unit = computed(() =>
  props.spec.kind === "number" || props.spec.kind === "slider" ? (props.spec.unit ?? "") : "",
);

/* ---------------------------------------------------------------- */
/* numbers                                                           */
/* ---------------------------------------------------------------- */

/**
 * What the number box shows. It is not simply the model, for two reasons:
 *
 *   - An empty box must stay empty while someone retypes a value. Emitting
 *     `Number("")` used to push 0 (or NaN from a half typed "1e") into the
 *     tool on every select-all-and-type. Now an empty or unparseable box emits
 *     nothing and the tool keeps its last good value; leaving the box restores
 *     that value on screen.
 *   - A value outside min and max is clamped in what is emitted, but the box
 *     keeps what was typed until blur, because "1" on the way to "15" must not
 *     be rewritten to the minimum under the cursor.
 *
 * It is a number (never a numeric string) whenever it holds a value: the
 * underlying v-model compares the element's parsed value to this strictly, and
 * a string would make it rewrite the box mid keystroke and eat a trailing ".".
 */
const numberDraft = ref<number | "">(toDraft(props.modelValue));
/** The last value this control emitted, so its own echo does not reset the box. */
let lastEmitted: number | undefined;

function toDraft(value: unknown): number | "" {
  if (value === "" || value === null || value === undefined) return "";
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : "";
}

function clampNumber(raw: number): number {
  if (props.spec.kind !== "number") return raw;
  const { min, max, step } = props.spec;
  // A whole number step promises a whole number to run(): "12.5" characters
  // would otherwise be truncated somewhere inside the tool with nothing on
  // screen saying which value was used. Blur writes the rounded value back.
  const n = step !== undefined && Number.isInteger(step) ? Math.round(raw) : raw;
  if (min !== undefined && n < min) return min;
  if (max !== undefined && n > max) return max;
  return n;
}

function onNumberInput(raw: string | number) {
  const n = typeof raw === "number" ? raw : raw.trim() === "" ? NaN : Number(raw);
  if (!Number.isFinite(n)) {
    numberDraft.value = "";
    return;
  }
  numberDraft.value = n;
  const next = clampNumber(n);
  lastEmitted = next;
  set(next);
}

/**
 * Set while the box holds a number outside min and max. The tool is already
 * running on the clamped value, so this is a note under the field rather than
 * an error: it says why the result did not follow what was typed.
 */
const rangeNote = computed(() => {
  if (props.spec.kind !== "number" || numberDraft.value === "") return "";
  const { min, max } = props.spec;
  const n = numberDraft.value;
  if (min !== undefined && n < min) return `The lowest allowed value is ${min}.`;
  if (max !== undefined && n > max) return `The highest allowed value is ${max}.`;
  return "";
});
const rangeNoteId = computed(() => (rangeNote.value ? `${props.spec.id}-range` : undefined));
/** Every id that describes the number box, for aria-describedby. */
const numberDescribedBy = computed(
  () => [hintId.value, rangeNoteId.value].filter(Boolean).join(" ") || undefined,
);

/** What a screen reader says for a slider value: the number with its unit. */
function sliderValueText(value: number): string {
  return unit.value ? `${value} ${unit.value}` : String(value);
}

/** Leaving the box: show the value the tool actually has (clamped, restored). */
function onNumberBlur() {
  numberDraft.value = toDraft(props.modelValue);
}

watch(
  () => props.modelValue,
  (value) => {
    if (props.spec.kind !== "number") return;
    // Our own emission coming back: the box already shows what was typed.
    if (typeof value === "number" && value === lastEmitted) return;
    lastEmitted = undefined;
    numberDraft.value = toDraft(value);
  },
);

/**
 * The soft keyboard to ask for. A digits only pad has no minus key on iOS, so a
 * range that admits negatives gets no hint and keeps the full keyboard.
 */
const numberInputMode = computed(() => {
  if (props.spec.kind !== "number") return undefined;
  const { min, step } = props.spec;
  if (min === undefined || min < 0) return undefined;
  // Only an explicit whole step promises integers; anything else may need a ".".
  return step !== undefined && Number.isInteger(step) ? "numeric" : "decimal";
});

/** Room on the right of the box for the unit suffix, sized to its length. */
const unitPadding = computed(() =>
  unit.value ? { paddingRight: `${(unit.value.length * 0.55 + 1.25).toFixed(2)}rem` } : undefined,
);

/** Nothing to point a label at while the control is a summary line. */
const labelFor = computed(() => (segmented.value || collapsed.value ? undefined : props.spec.id));

function set(v: unknown) {
  emit("update:modelValue", v);
}
</script>

<template>
  <!--
    A boolean is one row (switch, then its label) rather than a label stacked
    over a control. `justify-end` drops that row to the bottom of the grid cell
    so it lines up with the input row of its labeled neighbors.
  -->
  <div
    class="flex min-w-0 flex-col gap-1.5"
    :class="spec.kind === 'boolean' ? 'justify-end' : undefined"
  >
    <!-- A segmented group is a div, which `for` cannot target, so that branch
         drops the attribute and names the group with aria-label instead. -->
    <Label v-if="spec.kind !== 'boolean'" :for="labelFor" class="text-xs text-muted-foreground">{{
      spec.label
    }}</Label>

    <Segmented
      v-if="spec.kind === 'select' && segmented"
      :id="spec.id"
      :options="segmentedOptions"
      :label="spec.label"
      :aria-describedby="hintId"
      :model-value="String(modelValue)"
      @update:model-value="set($event)"
    />

    <SearchableSelect
      v-else-if="spec.kind === 'select'"
      :id="spec.id"
      :spec="spec"
      :aria-describedby="hintId"
      :model-value="String(modelValue)"
      @update:model-value="set($event)"
    />

    <!-- A sensitive value that wraps: the folded summary, or the box plus Hide. -->
    <div v-else-if="spec.kind === 'text' && sensitive && multiline" class="flex flex-col gap-1.5">
      <div v-if="collapsed" class="flex min-w-0 items-center gap-2">
        <span class="min-w-0 flex-1 truncate text-sm text-muted-foreground">{{ summary }}</span>
        <Button
          variant="outline"
          size="xs"
          :aria-pressed="false"
          :aria-label="`Show ${spec.label}`"
          @click="revealed = true"
        >
          <Eye />
          Reveal
        </Button>
      </div>
      <template v-else>
        <Textarea
          :id="spec.id"
          :aria-describedby="hintId"
          :model-value="text"
          :placeholder="spec.placeholder"
          autocomplete="off"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
          class="max-h-48 min-h-20 overflow-y-auto font-mono text-xs"
          @update:model-value="set(String($event))"
        />
        <Button
          v-if="text !== ''"
          variant="outline"
          size="xs"
          class="self-start"
          :aria-pressed="true"
          :aria-label="`Show ${spec.label}`"
          @click="revealed = false"
        >
          <EyeOff />
          Hide
        </Button>
      </template>
    </div>

    <!-- A one line secret: masked, with a show and hide toggle beside it. -->
    <div v-else-if="spec.kind === 'text' && sensitive" class="flex min-w-0 items-center gap-1">
      <Input
        :id="spec.id"
        :aria-describedby="hintId"
        :type="revealed ? 'text' : 'password'"
        :model-value="text"
        :placeholder="spec.placeholder"
        autocomplete="off"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
        class="h-8 min-w-0 flex-1"
        @update:model-value="set(String($event))"
      />
      <Button
        variant="ghost"
        size="icon-sm"
        :aria-pressed="revealed"
        :aria-label="`Show ${spec.label}`"
        @click="revealed = !revealed"
      >
        <component :is="revealed ? EyeOff : Eye" />
      </Button>
    </div>

    <Textarea
      v-else-if="spec.kind === 'text' && multiline"
      :id="spec.id"
      :aria-describedby="hintId"
      :model-value="text"
      :placeholder="spec.placeholder"
      class="max-h-48 min-h-20 overflow-y-auto font-mono text-xs"
      @update:model-value="set(String($event))"
    />

    <Input
      v-else-if="spec.kind === 'text'"
      :id="spec.id"
      :aria-describedby="hintId"
      :model-value="text"
      :placeholder="spec.placeholder"
      class="h-8"
      @update:model-value="set(String($event))"
    />

    <div v-else-if="spec.kind === 'number'" class="relative min-w-0">
      <!-- The native spinner would sit under the unit, so it goes when a unit shows. -->
      <Input
        :id="spec.id"
        type="number"
        :model-value="numberDraft"
        :min="spec.min"
        :max="spec.max"
        :step="spec.step ?? 'any'"
        :inputmode="numberInputMode"
        :aria-describedby="numberDescribedBy"
        :aria-invalid="rangeNote ? true : undefined"
        class="h-8 tabular-nums"
        :class="
          unit
            ? '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none'
            : undefined
        "
        :style="unitPadding"
        @update:model-value="onNumberInput"
        @blur="onNumberBlur"
      />
      <span
        v-if="unit"
        data-unit
        aria-hidden="true"
        class="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-muted-foreground"
        >{{ unit }}</span
      >
    </div>

    <div v-else-if="spec.kind === 'slider'" class="flex items-center gap-3">
      <Slider
        :id="spec.id"
        :model-value="[Number(modelValue)]"
        :min="spec.min"
        :max="spec.max"
        :step="spec.step ?? 1"
        :aria-label="spec.label"
        :value-text="sliderValueText"
        :aria-describedby="hintId"
        class="min-w-0 flex-1"
        @update:model-value="set(Number($event?.[0] ?? modelValue))"
      />
      <span
        class="min-w-10 shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground"
      >
        {{ Number(modelValue) }}{{ unit ? ` ${unit}` : "" }}
      </span>
    </div>

    <div v-else-if="spec.kind === 'boolean'" class="flex min-h-8 items-center gap-2.5">
      <Switch
        :id="spec.id"
        :aria-describedby="hintId"
        :model-value="Boolean(modelValue)"
        @update:model-value="set(Boolean($event))"
      />
      <Label :for="spec.id" class="cursor-pointer py-1.5 text-sm leading-snug font-normal">{{
        spec.label
      }}</Label>
    </div>

    <p
      v-if="rangeNote"
      :id="rangeNoteId"
      data-range-note
      role="status"
      class="text-xs leading-snug text-muted-foreground"
    >
      {{ rangeNote }}
    </p>

    <p v-if="hint" :id="hintId" data-hint class="text-xs leading-snug text-muted-foreground">
      {{ hint }}
    </p>
  </div>
</template>

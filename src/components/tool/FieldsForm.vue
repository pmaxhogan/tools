<script setup lang="ts">
/**
 * The labeled form behind `ToolMeta.fields`: one box per value a shorthand
 * tool understands, so nobody has to remember that the supply voltage is
 * spelled "vin". It is a second view of the tool's one input string, not a
 * separate state: `modelValue` is that string, and every edit emits the
 * string recomposed by src/lib/fields.ts.
 *
 * The boxes hold local drafts rather than reading the parsed string back on
 * every keystroke. Composing normalizes a value (a trailing space is not part
 * of "2 M" yet), so a box bound straight to the parse would eat the space the
 * visitor just typed. Drafts are replaced only when the string changes from
 * the outside: an example, a shared link, or typing in the raw text box.
 */
import { computed, ref, watch } from "vue";
import type { ToolFieldSpec, ToolFieldsFormat } from "@/tools/types";
import { composeFields, parseFields, visibleFields } from "@/lib/fields";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const props = defineProps<{
  fields: ToolFieldSpec[];
  format?: ToolFieldsFormat;
  /** The tool's input string. */
  modelValue: string;
  /** The tool's current option values, for fields with a `visibleWhen`. */
  opts?: Record<string, unknown>;
  /** Prefix for element ids, so two forms on a page cannot collide. */
  idPrefix: string;
}>();

const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const drafts = ref<Record<string, string>>({});
/** Tokens in the string that belong to no field. Written back untouched. */
let extras: string[] = [];
/** The last string this form produced, to tell its own echo from an outside edit. */
let lastEmitted: string | null = null;

watch(
  () => props.modelValue,
  (text) => {
    if (text === lastEmitted) return;
    const parsed = parseFields(text, props.fields, props.format);
    drafts.value = { ...parsed.values };
    extras = parsed.extras;
    lastEmitted = null;
  },
  { immediate: true },
);

/** Boxes for the current mode, plus any box that holds a value. */
const shown = computed(() => visibleFields(props.fields, props.opts, drafts.value));

function onField(key: string, value: string | number): void {
  drafts.value = { ...drafts.value, [key]: String(value) };
  lastEmitted = composeFields(drafts.value, props.fields, props.format, extras);
  emit("update:modelValue", lastEmitted);
}

function fieldId(field: ToolFieldSpec): string {
  return `${props.idPrefix}-field-${field.key}`;
}
</script>

<template>
  <div class="grid grid-cols-1 gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="fields">
    <div v-for="field in shown" :key="field.key" class="flex min-w-0 flex-col gap-1.5">
      <Label :for="fieldId(field)" class="text-xs font-medium text-muted-foreground">
        {{ field.label }}
        <span v-if="field.unit" class="sr-only">in {{ field.unit }}</span>
      </Label>
      <div class="relative">
        <Input
          :id="fieldId(field)"
          :model-value="drafts[field.key] ?? ''"
          :placeholder="field.placeholder ? `e.g. ${field.placeholder}` : undefined"
          :list="field.options?.length ? `${fieldId(field)}-options` : undefined"
          :aria-describedby="field.hint ? `${fieldId(field)}-hint` : undefined"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          class="bg-card font-mono text-sm placeholder:font-sans placeholder:text-muted-foreground/70 placeholder:italic dark:bg-card"
          :class="field.unit ? 'pr-14' : ''"
          @update:model-value="onField(field.key, $event)"
        />
        <span
          v-if="field.unit"
          class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground"
          aria-hidden="true"
          >{{ field.unit }}</span
        >
        <datalist v-if="field.options?.length" :id="`${fieldId(field)}-options`">
          <option v-for="option in field.options" :key="option" :value="option" />
        </datalist>
      </div>
      <p v-if="field.hint" :id="`${fieldId(field)}-hint`" class="text-xs text-muted-foreground">
        {{ field.hint }}
      </p>
    </div>
  </div>
</template>

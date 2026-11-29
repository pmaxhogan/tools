<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { computed, useAttrs } from "vue";
import { useVModel } from "@vueuse/core";
import { cn } from "@/lib/utils";

defineOptions({ inheritAttrs: false });

const props = defineProps<{
  defaultValue?: string | number;
  modelValue?: string | number;
  class?: HTMLAttributes["class"];
}>();

const emits = defineEmits<{
  (e: "update:modelValue", payload: string | number): void;
}>();

const modelValue = useVModel(props, "modelValue", emits, {
  passive: true,
  defaultValue: props.defaultValue,
});

/*
 * Two ways to drive this input. `v-model` (or `:model-value`) goes through the
 * passive model above. A caller that instead binds the native `:value` and
 * listens to `@input` / `@change` itself must not also get the inner v-model:
 * it starts empty, so it would blank the caller's value on mount and reset it
 * on every re-render, which made such boxes impossible to type into. When a
 * native `value` is passed and no model is, the input is rendered as a plain
 * controlled element and the caller's listeners do the work.
 */
const attrs = useAttrs();
const nativeValue = computed(() => props.modelValue === undefined && "value" in attrs);

const classes = computed(() =>
  cn(
    "dark:bg-input/30 border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 h-9 rounded-md border bg-transparent px-2.5 py-1 text-base shadow-xs transition-[color,box-shadow] file:h-7 file:text-sm file:font-medium focus-visible:ring-3 aria-invalid:ring-3 md:text-sm w-full min-w-0 outline-none file:inline-flex file:border-0 file:bg-transparent file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
    props.class,
  ),
);
</script>

<template>
  <input v-if="nativeValue" v-bind="attrs" data-slot="input" :class="classes" />
  <input v-else v-model="modelValue" v-bind="attrs" data-slot="input" :class="classes" />
</template>

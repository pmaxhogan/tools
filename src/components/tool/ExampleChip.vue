<script setup lang="ts">
/**
 * The chip the generic shell shows while an input still holds a worked
 * example: a plain "Example input" label when the tool ships one example, a
 * picker over their labels when it ships several, and an x that clears it
 * either way. Split out of ToolShell so the single box and the multi pane
 * layout render the same chip.
 */
import type { SelectOptionSpec } from "@/tools/types";
import { Sparkles, X } from "lucide-vue-next";
import { SearchableSelect } from "@/components/ui/searchable-select";

defineProps<{
  /** The picker spec, one option per example. A single option renders the plain chip. */
  spec: SelectOptionSpec;
  /** Index of the example currently applied. */
  index: number;
}>();

const emit = defineEmits<{ select: [value: string]; clear: [] }>();
</script>

<template>
  <!-- One example: a chip saying what the box holds, cleared in one click. -->
  <span
    v-if="(spec.options?.length ?? 0) < 2"
    class="inline-flex max-w-full items-center gap-1.5 rounded-[8px] border bg-card py-1 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
  >
    <Sparkles class="size-3.5 shrink-0 text-muted-foreground" />
    <span class="truncate font-medium">Example input</span>
    <button
      type="button"
      aria-label="Clear example"
      class="relative grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none after:absolute after:-inset-2 after:content-[''] hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      @click="emit('clear')"
    >
      <X class="size-3.5" />
    </button>
  </span>

  <!-- Several examples: the chip becomes a picker over their labels. -->
  <span v-else class="inline-flex min-w-0 items-center gap-1.5">
    <Sparkles class="size-3.5 shrink-0 text-muted-foreground" />
    <SearchableSelect
      class="w-48"
      :spec="spec"
      :model-value="String(index)"
      @update:model-value="emit('select', String($event))"
    />
    <button
      type="button"
      aria-label="Clear example"
      class="relative grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none after:absolute after:-inset-2 after:content-[''] hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      @click="emit('clear')"
    >
      <X class="size-3.5" />
    </button>
  </span>
</template>

<script setup lang="ts">
/**
 * One pane of a multi input tool (`ToolMeta.inputs`): a labeled textarea that
 * also takes a dropped, picked, or pasted text file, with its own clear
 * button. ToolShell renders one of these per declared pane.
 *
 * Like the shell's single input well, the pane is a FileDrop in `bare`,
 * non interactive mode: the textarea is the real control, so the zone carries
 * no role or tab stop of its own, and the focus ring sits on the wrapper
 * (DESIGN.md: composite controls move the ring to the wrapper). FileDrop keeps
 * one document paste listener for the whole page and hands a pasted file to
 * the zone focus is inside, else the first one mounted, so several panes never
 * all load the same paste.
 */
import { computed } from "vue";
import type { ToolInputSpec } from "@/tools/types";
import { X } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import FileDrop from "./FileDrop.vue";

const props = defineProps<{ spec: ToolInputSpec; modelValue: string }>();
const emit = defineEmits<{
  "update:modelValue": [value: string];
  /**
   * The pane's own Clear button. The shell empties the pane, offers Undo, and
   * puts focus back in the box (the button removes itself once the pane is
   * empty, which would otherwise drop focus on the page body).
   */
  clear: [];
}>();

const controlId = computed(() => `tool-input-${props.spec.id}`);

const text = computed({
  get: () => props.modelValue,
  set: (value: string) => emit("update:modelValue", value),
});

async function onFiles(files: File[]): Promise<void> {
  const file = files[0];
  if (file) emit("update:modelValue", await file.text());
}
</script>

<template>
  <FileDrop
    bare
    :interactive="false"
    :accept="spec.accept ?? 'text/*,.json,.csv,.txt'"
    class="min-w-0 rounded-[10px] focus-within:ring-3 focus-within:ring-ring/50"
    :data-pane="spec.id"
    @files="onFiles"
  >
    <template #default="{ open }">
      <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2" @click.stop>
        <label
          :for="controlId"
          class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >{{ spec.label }}</label
        >
        <div class="flex items-center gap-1">
          <Button
            v-if="modelValue"
            variant="ghost"
            size="sm"
            :aria-label="`Clear ${spec.label}`"
            @click="emit('clear')"
          >
            <X class="size-4" aria-hidden="true" />
            Clear
          </Button>
          <Button
            variant="ghost"
            size="sm"
            :aria-label="`Open a file into ${spec.label}`"
            @click="open"
          >
            Open file…
          </Button>
        </div>
      </div>
      <Textarea
        :id="controlId"
        v-model="text"
        :placeholder="spec.placeholder ?? `Paste or drop ${spec.label.toLowerCase()} here…`"
        class="max-h-80 min-h-40 overflow-y-auto border-0 bg-transparent font-mono text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
      />
    </template>
  </FileDrop>
</template>

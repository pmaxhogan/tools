<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import {
  ComboboxAnchor,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxPortal,
  ComboboxRoot,
  ComboboxTrigger,
  ComboboxViewport,
} from "reka-ui";
import { CheckIcon, ChevronDownIcon, SearchIcon } from "@lucide/vue";
import type { SelectOptionSpec } from "@/tools/types";
import {
  filterSelectTree,
  flattenSelectOptions,
  shouldShowSearch,
  typeaheadMatch,
} from "@/lib/select-options";
import SearchableSelectGroup from "./SearchableSelectGroup.vue";
import { ITEM_CLASS, itemPadding } from "./styles";

/**
 * The shared searchable dropdown. One component behind every select on the
 * site: it renders a Select-styled trigger, a portalled listbox, hierarchical
 * category groups when the spec provides them, and, once the flat leaf-option
 * count passes the threshold, a search field that filters on option labels,
 * option synonyms, group labels, and group synonyms (see src/lib/select-options).
 *
 * Contract matches the old Select usage: `modelValue` is the selected value
 * string, and choosing an option emits `update:modelValue`.
 *
 * Keyboard: the trigger is a normal tab stop. Enter, Space, ArrowDown and
 * ArrowUp open the list; typing while it is closed picks the option whose
 * label starts with what was typed, the way a native select does; Escape
 * closes and hands focus back to the trigger.
 */
const props = defineProps<{
  spec: SelectOptionSpec;
  modelValue: string;
  /** Forwarded to the trigger so an external <label for> associates with it. */
  id?: string;
  /**
   * Accessible name for the control. Defaults to `spec.label`. The selected
   * value is appended, so a screen reader hears "Mode: Lines".
   */
  ariaLabel?: string;
  /**
   * Id of a visible element that names the control. When set it wins over
   * `ariaLabel`, and the selected value is still announced after it.
   */
  ariaLabelledby?: string;
  /** Shown in a muted tone while the value is blank and matches no option. */
  placeholder?: string;
  /** Takes the control out of the tab order and ignores every input. */
  disabled?: boolean;
}>();

const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const open = ref(false);
const search = ref("");

/** The host element travels with the panel into a Document PiP window, so its
 * ownerDocument is the right teleport target. Resolved each time the panel
 * opens (a template ref does not re-fire when the node is moved between
 * documents), and left undefined until then so SSR renders nothing. */
const hostEl = ref<HTMLElement | null>(null);
const teleportTarget = ref<HTMLElement | undefined>(undefined);

const flat = computed(() => flattenSelectOptions(props.spec));
const showSearch = computed(() => shouldShowSearch(props.spec));
const selectedOption = computed(() => flat.value.find((o) => o.value === props.modelValue));
/** True when the trigger shows the placeholder instead of a value. */
const showingPlaceholder = computed(
  () => !selectedOption.value && props.modelValue === "" && Boolean(props.placeholder),
);
const selectedLabel = computed(() =>
  showingPlaceholder.value
    ? (props.placeholder ?? "")
    : (selectedOption.value?.label ?? props.modelValue),
);

/**
 * reka's ComboboxTrigger hard-codes `tabindex="-1"` and
 * `aria-label="Show popup"`, which took every select on the site out of the
 * tab order and gave all of them the same meaningless name. Attributes passed
 * from here fall through after reka's own and win, so the trigger gets a real
 * tab stop and a name built from the control's label plus its current value.
 */
const valueId = useId();
const controlName = computed(() => props.ariaLabel ?? props.spec.label);
const triggerLabel = computed(() => {
  if (props.ariaLabelledby) return undefined;
  const value = showingPlaceholder.value ? "none selected" : selectedLabel.value;
  return controlName.value ? `${controlName.value}: ${value}` : value;
});
const triggerLabelledby = computed(() =>
  props.ariaLabelledby ? `${props.ariaLabelledby} ${valueId}` : undefined,
);

/** Exposes reka's highlightItem so typeahead can move the active row. */
const comboRef = ref<{ highlightItem?: (value: string) => void } | null>(null);

/* ---------------------------------------------------------------- */
/* typeahead                                                         */
/* ---------------------------------------------------------------- */

const TYPEAHEAD_RESET_MS = 600;
let typeBuffer = "";
let typeTimer: ReturnType<typeof setTimeout> | undefined;

function pushTypeahead(char: string): string {
  typeBuffer += char;
  clearTimeout(typeTimer);
  typeTimer = setTimeout(() => {
    typeBuffer = "";
  }, TYPEAHEAD_RESET_MS);
  return typeBuffer;
}

onBeforeUnmount(() => {
  clearTimeout(typeTimer);
  clearTimeout(hiddenSearchTimer);
});

/**
 * Keys on the closed trigger. Enter and Space are the button's own click.
 * Arrow keys open the list, and a printable character selects by prefix
 * without opening, which is what a native select does.
 */
function onTriggerKeydown(event: KeyboardEvent) {
  if (props.disabled || open.value) return;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    onOpenChange(true);
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key.length !== 1 || (event.key === " " && typeBuffer === "")) return;
  event.preventDefault();
  const match = typeaheadMatch(flat.value, pushTypeahead(event.key), props.modelValue);
  if (match && match.value !== props.modelValue) emit("update:modelValue", match.value);
}

/**
 * A short list has no visible search field, but its input still holds focus
 * while the list is open (that is what makes the arrow keys work). Keystrokes
 * used to vanish into it. They now move the highlight to the option whose
 * label starts with what was typed, and the buffer clears after a pause.
 */
let hiddenSearchTimer: ReturnType<typeof setTimeout> | undefined;
watch(search, (value) => {
  if (showSearch.value || !open.value || value === "") return;
  const match = typeaheadMatch(flat.value, value, "");
  // reka re-highlights the first row on its own nextTick after every input
  // event, so this has to land one tick later or it is overwritten.
  if (match) void nextTick(() => comboRef.value?.highlightItem?.(match.value));
  clearTimeout(hiddenSearchTimer);
  hiddenSearchTimer = setTimeout(() => {
    search.value = "";
  }, TYPEAHEAD_RESET_MS);
});
const filtered = computed(() => filterSelectTree(props.spec, showSearch.value ? search.value : ""));

function onOpenChange(next: boolean) {
  if (next && props.disabled) return;
  open.value = next;
  if (next) {
    search.value = "";
    teleportTarget.value = hostEl.value?.ownerDocument.body ?? undefined;
  }
}

/**
 * Belt and braces with :display-value below: if anything still seeds the
 * auto-focused input (reka resyncs on open in some paths), select it so the
 * first keystroke replaces it instead of concatenating.
 */
function onSearchFocus(e: FocusEvent) {
  (e.target as HTMLInputElement | null)?.select?.();
}

/**
 * reka's ComboboxInput renders the SELECTED item into the input when the
 * panel opens, and without a display-value it stringifies the option's CODE
 * value (not its label), so an open dropdown started life pre-searched for
 * e.g. "blocks/diamond_ore" and showed no matches. The input is a pure
 * search field here (the trigger shows the selection), so display nothing.
 */
const emptyDisplayValue = () => "";

function onSelect(value: string) {
  emit("update:modelValue", value);
  // Single-select always collapses once a value is chosen.
  open.value = false;
}
</script>

<template>
  <div ref="hostEl" class="min-w-0">
    <ComboboxRoot
      ref="comboRef"
      :model-value="modelValue"
      :open="open"
      :disabled="disabled"
      :ignore-filter="true"
      :reset-search-term-on-blur="true"
      @update:model-value="(v) => onSelect(String(v))"
      @update:open="onOpenChange"
    >
      <ComboboxAnchor as-child>
        <ComboboxTrigger
          :id="id"
          :tabindex="disabled ? -1 : 0"
          :aria-label="triggerLabel"
          :aria-labelledby="triggerLabelledby"
          :title="selectedLabel"
          @keydown="onTriggerKeydown"
          :class="[
            'border-input dark:bg-input/30 dark:hover:bg-input/50 data-[state=open]:border-[color:var(--brand-hairline)] data-[state=open]:ring-3 data-[state=open]:ring-ring/40 focus-visible:border-ring focus-visible:ring-ring/50 flex h-8 w-full min-w-0 items-center justify-between gap-1.5 rounded-md border bg-transparent py-2 pr-2 pl-2.5 text-sm shadow-xs transition-[color,box-shadow] duration-100 outline-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none',
          ]"
        >
          <span
            :id="valueId"
            class="block truncate"
            :class="showingPlaceholder ? 'text-muted-foreground' : undefined"
            >{{ selectedLabel }}</span
          >
          <ChevronDownIcon class="text-muted-foreground pointer-events-none size-4 shrink-0" />
        </ComboboxTrigger>
      </ComboboxAnchor>

      <ComboboxPortal :to="teleportTarget">
        <ComboboxContent
          position="popper"
          :side-offset="4"
          :class="[
            'bg-popover text-popover-foreground ring-foreground/10 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 relative z-50 max-h-(--reka-combobox-content-available-height) min-w-(--reka-combobox-trigger-width) origin-(--reka-combobox-content-transform-origin) overflow-hidden rounded-md shadow-md ring-1 duration-100 motion-reduce:animate-none',
          ]"
        >
          <!-- Search field: shown only past the threshold. When hidden it stays
               mounted (sr-only) so it still holds focus for arrow-key navigation. -->
          <div
            :class="
              showSearch
                ? 'border-border bg-popover flex items-center gap-2 border-b px-2.5'
                : 'sr-only'
            "
          >
            <SearchIcon v-if="showSearch" class="text-muted-foreground size-4 shrink-0" />
            <ComboboxInput
              v-model="search"
              auto-focus
              :display-value="emptyDisplayValue"
              :aria-label="showSearch ? `Filter ${controlName} options` : controlName"
              :placeholder="showSearch ? 'Search options' : undefined"
              @focus="onSearchFocus"
              :class="
                showSearch
                  ? 'placeholder:text-muted-foreground h-9 w-full bg-transparent text-sm outline-hidden'
                  : ''
              "
            />
          </div>

          <ComboboxViewport class="max-h-72 overflow-x-hidden overflow-y-auto p-1">
            <!-- Hierarchical category groups. -->
            <SearchableSelectGroup
              v-for="group in filtered.groups"
              :key="group.label"
              :group="group"
              :depth="0"
            />

            <!-- Ungrouped flat options (from `options` or legacy `choices`). -->
            <ComboboxItem
              v-for="option in filtered.options"
              :key="option.value"
              :value="option.value"
              :text-value="option.label"
              :class="ITEM_CLASS"
              :style="{ paddingLeft: itemPadding(-1) }"
            >
              <span class="truncate">{{ option.label }}</span>
              <ComboboxItemIndicator class="ml-auto flex items-center">
                <CheckIcon class="text-primary size-4 shrink-0" />
              </ComboboxItemIndicator>
            </ComboboxItem>

            <div v-if="filtered.count === 0" class="text-muted-foreground py-6 text-center text-sm">
              No matches
            </div>
          </ComboboxViewport>
        </ComboboxContent>
      </ComboboxPortal>
    </ComboboxRoot>
  </div>
</template>

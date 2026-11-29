<script setup lang="ts">
import type { SliderRootEmits, SliderRootProps } from "reka-ui";
import type { HTMLAttributes } from "vue";
import { reactiveOmit } from "@vueuse/core";
import { SliderRange, SliderRoot, SliderThumb, SliderTrack, useForwardPropsEmits } from "reka-ui";
import { cn } from "@/lib/utils";

/**
 * The naming props exist because the element a screen reader lands on is the
 * thumb (`role="slider"`), not the root. An `aria-label` written on
 * `<Slider>` used to fall through to the root span, which has no role, so
 * the thumb was announced as an unnamed slider. They are declared here and
 * handed to every thumb instead.
 */
const props = defineProps<
  SliderRootProps & {
    class?: HTMLAttributes["class"];
    /** Accessible name for the thumb. */
    ariaLabel?: string;
    /** Id of a visible element that names the thumb. Wins over `ariaLabel`. */
    ariaLabelledby?: string;
    /** Spoken value, for when the bare number needs a unit ("40 percent"). */
    valueText?: (value: number) => string;
  }
>();
const emits = defineEmits<SliderRootEmits>();

const delegatedProps = reactiveOmit(props, "class", "ariaLabel", "ariaLabelledby", "valueText");

const forwarded = useForwardPropsEmits(delegatedProps, emits);
</script>

<template>
  <SliderRoot
    v-slot="{ modelValue }"
    data-slot="slider"
    :data-vertical="props.orientation === 'vertical' ? '' : undefined"
    :class="
      cn(
        'data-vertical:min-h-40 relative flex w-full touch-none items-center select-none data-disabled:opacity-50 data-vertical:h-full data-vertical:w-auto data-vertical:flex-col',
        props.class,
      )
    "
    v-bind="forwarded"
  >
    <!-- The full track is drawn as a carved, brand-tinted well with a violet
         hairline ring so the maximum possible extent is obvious end to end.
         The filled portion is a solid violet gradient; the rounded end caps and
         the ring make the start and the max unmistakable. -->
    <SliderTrack
      data-slot="slider-track"
      :data-horizontal="props.orientation !== 'vertical' ? '' : undefined"
      :data-vertical="props.orientation === 'vertical' ? '' : undefined"
      class="bg-[var(--accent-soft)] shadow-[var(--sh-inset)] ring-1 ring-[color:var(--brand-hairline)] rounded-full data-horizontal:h-2 data-vertical:w-2 relative grow overflow-hidden data-horizontal:w-full data-vertical:h-full"
    >
      <SliderRange
        data-slot="slider-range"
        :data-horizontal="props.orientation !== 'vertical' ? '' : undefined"
        :data-vertical="props.orientation === 'vertical' ? '' : undefined"
        class="bg-primary bg-[image:var(--grad-brand)] absolute select-none data-horizontal:h-full data-vertical:w-full"
      />
    </SliderTrack>

    <SliderThumb
      v-for="(thumbValue, key) in modelValue"
      :key="key"
      data-slot="slider-thumb"
      :aria-label="props.ariaLabelledby ? undefined : props.ariaLabel"
      :aria-labelledby="props.ariaLabelledby"
      :aria-valuetext="props.valueText ? props.valueText(Number(thumbValue)) : undefined"
      :data-vertical="props.orientation === 'vertical' ? '' : undefined"
      class="border-primary ring-ring/50 size-4 rounded-full border bg-background shadow-[var(--sh-sm)] transition-[color,box-shadow] hover:ring-4 focus-visible:ring-4 focus-visible:outline-hidden relative block shrink-0 select-none after:absolute after:-inset-2.5 disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none"
    />
  </SliderRoot>
</template>

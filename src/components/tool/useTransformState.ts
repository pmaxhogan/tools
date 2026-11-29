/**
 * State shared by the two-pane code transform panels (the ones built on
 * CodePane): one text input, the tool's schema-driven options, a worked
 * example on first visit, and the URL fragment round trip.
 *
 * The fragment format is exactly the generic shell's (`#i=<input>&<id>=<value>`
 * through src/lib/fragment.ts), so a link shared before a tool got its own
 * panel still loads, and the size guard in `writeFragment` keeps a huge paste
 * out of the address bar.
 */
import { onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";
import type { ToolMeta } from "@/tools/types";
import { coerceOpts, readFragment, writeFragment } from "@/lib/fragment";

/**
 * Slugs whose example the visitor cleared. Module scope: the island remounts
 * on every view transition, and refilling a box someone just emptied is the
 * most annoying thing an example could do. Session lifetime, never stored.
 */
const dismissedExamples = new Set<string>();

export interface TransformState {
  input: Ref<string>;
  opts: Ref<Record<string, unknown>>;
  /** True while the box still holds exactly the example the panel put there. */
  exampleActive: Ref<boolean>;
  /** The x on the example chip: empty the box and do not offer it again. */
  clearExample: () => void;
  /** Runs `onChange` now instead of after the debounce. */
  flush: () => void;
}

export function useTransformState(meta: ToolMeta, onChange: () => void): TransformState {
  const defaults = (): Record<string, unknown> =>
    Object.fromEntries((meta.options ?? []).map((spec) => [spec.id, spec.default]));

  const input = ref("");
  const opts = ref<Record<string, unknown>>(defaults());
  const exampleActive = ref(false);
  let exampleInput = "";
  /** The options as the example left them, serialized for a cheap comparison. */
  let exampleOpts = "";
  let optsBeforeExample: Record<string, unknown> | null = null;
  let mounted = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function sync(): void {
    // An untouched example is the panel's suggestion, not the visitor's state,
    // so it stays out of the URL.
    if (exampleActive.value) return;
    writeFragment({
      input: input.value,
      opts: Object.fromEntries(Object.entries(opts.value).map(([k, v]) => [k, String(v)])),
    });
  }

  function flush(): void {
    clearTimeout(timer);
    onChange();
    if (mounted) sync();
  }

  function schedule(): void {
    clearTimeout(timer);
    timer = setTimeout(flush, 150);
  }

  watch(input, (value) => {
    if (exampleActive.value && value !== exampleInput) exampleActive.value = false;
    schedule();
  });
  watch(
    opts,
    (value) => {
      // Changing an option makes the page the visitor's own, same as typing.
      if (exampleActive.value && JSON.stringify(value) !== exampleOpts) {
        exampleActive.value = false;
      }
      schedule();
    },
    { deep: true },
  );

  function clearExample(): void {
    dismissedExamples.add(meta.slug);
    exampleActive.value = false;
    if (optsBeforeExample) opts.value = { ...optsBeforeExample };
    optsBeforeExample = null;
    input.value = "";
  }

  onMounted(() => {
    const frag = readFragment();
    Object.assign(opts.value, coerceOpts(meta.options, frag.opts));
    const shared = frag.input !== undefined && frag.input !== "";
    if (shared) {
      input.value = frag.input ?? "";
    } else if (!dismissedExamples.has(meta.slug)) {
      const example = (meta.examples ?? []).find((e) => e.input !== undefined);
      if (example) {
        optsBeforeExample = { ...opts.value };
        // A shared link's own options win over the example's.
        const fromExample = coerceOpts(meta.options, example.opts ?? {});
        for (const [key, value] of Object.entries(fromExample)) {
          if (!(key in frag.opts)) opts.value[key] = value;
        }
        exampleInput = example.input ?? "";
        exampleOpts = JSON.stringify(opts.value);
        exampleActive.value = true;
        input.value = exampleInput;
      }
    }
    mounted = true;
    clearTimeout(timer);
    onChange();
  });

  onBeforeUnmount(() => {
    mounted = false;
    clearTimeout(timer);
  });

  return { input, opts, exampleActive, clearExample, flush };
}

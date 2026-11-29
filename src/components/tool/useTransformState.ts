/**
 * State shared by the two-pane code transform panels (the ones built on
 * CodePane): one text input, the tool's schema-driven options, a worked
 * example on first visit, and the URL fragment round trip.
 *
 * The fragment format is exactly the generic shell's (`#i=<input>&<id>=<value>`
 * through src/lib/fragment.ts), so a link shared before a tool got its own
 * panel still loads, and the size guard in `writeFragment` keeps a huge paste
 * out of the address bar.
 *
 * Two things here exist for the page's stability rather than its features:
 *
 * - The example is seeded during setup, not in `onMounted`, and the transform
 *   runs once right there. The server render therefore already holds the
 *   example and its result, so the pane does not change height when the
 *   island hydrates. A shared link or a dismissed example replaces it on mount.
 * - Past `LIVE_LIMIT` characters the transform stops running on every edit.
 *   These transforms are synchronous, and a multi megabyte paste would freeze
 *   the tab on each keystroke, so the panel shows a Convert button instead
 *   (`paused` is true until `convertNow` is called for the current text).
 */
import { computed, onBeforeUnmount, onMounted, ref, watch, type ComputedRef, type Ref } from "vue";
import type { ToolMeta } from "@/tools/types";
import { coerceOpts, readFragment, writeFragment } from "@/lib/fragment";

/**
 * Slugs whose example the visitor cleared. Module scope: the island remounts
 * on every view transition, and refilling a box someone just emptied is the
 * most annoying thing an example could do. Session lifetime, never stored.
 */
const dismissedExamples = new Set<string>();

/** Inputs longer than this convert only on demand. */
export const LIVE_LIMIT = 200_000;

/** Debounce by size: a keystroke in a long document should not reconvert it at once. */
export function debounceFor(length: number): number {
  if (length > 50_000) return 600;
  if (length > 10_000) return 300;
  return 150;
}

export type TransformFn = (text: string, opts: Record<string, unknown>) => void;

export interface TransformState {
  input: Ref<string>;
  opts: Ref<Record<string, unknown>>;
  /** True while the box still holds exactly the example the panel put there. */
  exampleActive: Ref<boolean>;
  /** The x on the example chip: empty the box and do not offer it again. */
  clearExample: () => void;
  /** Runs the transform now instead of after the debounce. */
  flush: () => void;
  /** The input is past LIVE_LIMIT and the result on screen is not for the current text. */
  paused: ComputedRef<boolean>;
  /** Runs the transform for a large input the visitor asked to convert. */
  convertNow: () => void;
}

export function useTransformState(meta: ToolMeta, onChange: TransformFn): TransformState {
  const defaults = (): Record<string, unknown> =>
    Object.fromEntries((meta.options ?? []).map((spec) => [spec.id, spec.default]));

  const input = ref("");
  const opts = ref<Record<string, unknown>>(defaults());
  const exampleActive = ref(false);
  /** Bumped on every edit; `convertedAt` records the edit a manual run covered. */
  const edit = ref(0);
  const convertedAt = ref(-1);
  let exampleInput = "";
  /** The options as the example left them, serialized for a cheap comparison. */
  let exampleOpts = "";
  let optsBeforeExample: Record<string, unknown> | null = null;
  let mounted = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const large = computed(() => input.value.length > LIVE_LIMIT);
  const paused = computed(() => large.value && convertedAt.value !== edit.value);

  function sync(): void {
    // An untouched example is the panel's suggestion, not the visitor's state,
    // so it stays out of the URL.
    if (!mounted || exampleActive.value) return;
    writeFragment({
      input: input.value,
      opts: Object.fromEntries(Object.entries(opts.value).map(([k, v]) => [k, String(v)])),
    });
  }

  function runTransform(): void {
    convertedAt.value = edit.value;
    onChange(input.value, opts.value);
  }

  function flush(): void {
    clearTimeout(timer);
    if (!large.value) runTransform();
    sync();
  }

  function convertNow(): void {
    clearTimeout(timer);
    runTransform();
    sync();
  }

  function schedule(): void {
    edit.value += 1;
    clearTimeout(timer);
    timer = setTimeout(flush, debounceFor(input.value.length));
  }

  // Seed the example before the first render (server and client alike).
  const example = (meta.examples ?? []).find((e) => e.input !== undefined);
  if (example) {
    optsBeforeExample = { ...opts.value };
    Object.assign(opts.value, coerceOpts(meta.options, example.opts ?? {}));
    exampleInput = example.input ?? "";
    exampleOpts = JSON.stringify(opts.value);
    input.value = exampleInput;
    exampleActive.value = true;
  }
  runTransform();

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

  function dropExample(): void {
    exampleActive.value = false;
    if (optsBeforeExample) opts.value = { ...optsBeforeExample };
    optsBeforeExample = null;
    input.value = "";
  }

  function clearExample(): void {
    dismissedExamples.add(meta.slug);
    dropExample();
  }

  onMounted(() => {
    const frag = readFragment();
    const shared = frag.input !== undefined && frag.input !== "";
    const fragOpts = coerceOpts(meta.options, frag.opts);
    if (shared) {
      // A shared link wins outright: its text, and its options over the defaults.
      exampleActive.value = false;
      opts.value = { ...(optsBeforeExample ?? opts.value), ...fragOpts };
      optsBeforeExample = null;
      input.value = frag.input ?? "";
    } else if (dismissedExamples.has(meta.slug)) {
      dropExample();
      Object.assign(opts.value, fragOpts);
    } else if (Object.keys(fragOpts).length > 0) {
      Object.assign(opts.value, fragOpts);
      exampleOpts = JSON.stringify(opts.value);
    }
    mounted = true;
    clearTimeout(timer);
    edit.value += 1;
    if (!large.value) runTransform();
  });

  onBeforeUnmount(() => {
    mounted = false;
    clearTimeout(timer);
  });

  return { input, opts, exampleActive, clearExample, flush, paused, convertNow };
}

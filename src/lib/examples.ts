/**
 * Helpers behind `ToolMeta.examples` and `ToolMeta.inputOptional`, the two
 * first-visit affordances of the generic panel: a worked example so an empty
 * tool page still shows the tool doing something, and a collapsed quick-entry
 * box for tools whose text input is a shorthand rather than the main event.
 *
 * Pure by design. The panel owns every decision that needs the DOM (fetching a
 * sample file, writing the textarea); these functions only answer questions
 * about the metadata, so they are unit tested without a browser.
 */
import type { OptionSpec, ToolExample, ToolMeta, TypeSpec } from "../tools/types";
import { coerceOpts } from "./fragment";

/**
 * Input types the shell holds as text in its textarea. Everything else (File,
 * image bytes, audio, video) arrives as bytes, so an example for those tools
 * has to come from a sample file rather than a pre-filled string.
 */
const TEXT_LIKE: readonly TypeSpec[] = [
  "text/plain",
  "application/json",
  "text/csv",
  "text/html",
  "image/svg+xml",
];

export function isTextLike(type: TypeSpec): boolean {
  return TEXT_LIKE.includes(type);
}

/** The slice of a tool's metadata these helpers read. */
export type ExampleMeta = Pick<ToolMeta, "input" | "examples" | "sensitiveInput" | "inputs">;

/**
 * Whether an example carries text the shell can put on screen. A tool with
 * several input panes reads `inputs` (one text per pane); every other tool
 * reads the single `input`.
 */
export function hasExampleText(meta: Pick<ToolMeta, "inputs">, example: ToolExample): boolean {
  return meta.inputs ? example.inputs !== undefined : example.input !== undefined;
}

/**
 * The texts an example puts in a multi pane tool, padded or trimmed to exactly
 * one per declared pane so the shell never indexes past either list.
 */
export function examplePaneTexts(meta: Pick<ToolMeta, "inputs">, example: ToolExample): string[] {
  return (meta.inputs ?? []).map((_, index) => example.inputs?.[index] ?? "");
}

/**
 * The example to pre-fill on first paint, or null to leave the input empty.
 *
 * Two things veto a pre-fill: a shared link (its fragment input is the
 * visitor's own state and always wins) and a file the visitor has already
 * loaded. Tools whose input is bytes get a sample file button instead, so
 * they return null here too.
 *
 * A `sensitiveInput` tool is pre-filled like any other. Its example is the
 * author's obviously fake sample, not a credential, and an untouched example
 * is never written to the URL fragment or the cross tool carry store; once the
 * visitor types over it, the shell's own sensitive handling keeps what they
 * typed out of both, exactly as before. Opening on an empty box only hid what
 * the tool does.
 */
export function pickExample(
  meta: ExampleMeta,
  hasFragmentInput: boolean,
  hasFile: boolean,
): ToolExample | null {
  if (hasFragmentInput || hasFile) return null;
  if (!isTextLike(meta.input)) return null;
  return meta.examples?.find((example) => hasExampleText(meta, example)) ?? null;
}

/**
 * The option state an example asks for, coerced out of its string form the
 * same way a fragment is. Options the example does not mention are absent, so
 * callers spread this over the defaults rather than replacing them.
 */
export function exampleOptsToState(
  example: ToolExample,
  options: OptionSpec[] | undefined,
): Record<string, unknown> {
  return coerceOpts(options, example.opts ?? {});
}

/**
 * The placeholder for a quick-entry box. The hint is a sentence explaining
 * what the box accepts, which reads badly inside the box itself, so the first
 * quoted fragment of that sentence (the worked example) becomes the
 * placeholder. Hints with no quoted example fall back to the whole sentence.
 */
export function quickEntryPlaceholder(hint: string): string {
  return hint.match(/"([^"]+)"/)?.[1] ?? hint;
}

/**
 * What the main text box says while it is empty. A tool's own
 * `inputPlaceholder` wins; otherwise the sentence is chosen by input type, in
 * words a visitor would use. It never shows a MIME string.
 */
const TYPE_PLACEHOLDERS: Partial<Record<TypeSpec, string>> = {
  "text/plain": "Paste or type text here, or drop a file",
  "application/json": "Paste JSON here, or drop a .json file",
  "text/csv": "Paste CSV here, or drop a .csv file",
  "text/html": "Paste HTML here, or drop an .html file",
  "image/svg+xml": "Paste SVG markup here, or drop an .svg file",
};

export function inputPlaceholderFor(
  meta: Pick<ToolMeta, "input" | "inputPlaceholder" | "inputStyle">,
): string {
  if (meta.inputPlaceholder) return meta.inputPlaceholder;
  if (meta.inputStyle === "line" && meta.input === "text/plain") return "Type or paste a value";
  return TYPE_PLACEHOLDERS[meta.input] ?? "Drop or pick a file, or paste text here";
}

/** Every option's declared default, keyed by option id. */
function optionDefaults(options: OptionSpec[] | undefined): Record<string, unknown> {
  const defaults: Record<string, unknown> = {};
  for (const option of options ?? []) {
    if ("default" in option) defaults[option.id] = option.default;
  }
  return defaults;
}

/**
 * The options an example runs under once the ones it does not mention fall
 * back to their defaults. An example for the default mode usually leaves the
 * mode out, and it still belongs to that mode.
 */
export function resolvedExampleOpts(
  example: ToolExample,
  options: OptionSpec[] | undefined,
): Record<string, unknown> {
  return { ...optionDefaults(options), ...exampleOptsToState(example, options) };
}

/**
 * Option ids that at least one example names: the options the examples vary
 * on, such as a mode. A change to any other option (a decimals box, say) is
 * never a reason to swap the example.
 */
function namedOptionKeys(
  examples: readonly ToolExample[],
  options: OptionSpec[] | undefined,
): Set<string> {
  const keys = new Set<string>();
  for (const example of examples) {
    for (const key of Object.keys(exampleOptsToState(example, options))) keys.add(key);
  }
  return keys;
}

/**
 * The example that belongs to the options as they now stand, for when the
 * visitor flips a mode while the box still holds an untouched example: the
 * text that demonstrated the old mode is wrong for the new one, and painting
 * an error over a suggestion the shell made itself helps nobody.
 *
 * First choice: another example that names one of the options that just
 * changed (`changed`) and whose every named option already matches `opts`.
 * Requiring a changed key keeps an unrelated edit (a decimals box, a time
 * unit) from swapping the example out from under the visitor.
 *
 * Second choice, only when a mode changed (one of `modeKeys`, the options that
 * decide which boxes show): an example whose options, resolved over the
 * defaults, agree on that mode. Switching back to the default mode then finds
 * the example that leaves the mode out, and an example that also pins a
 * preset still qualifies; the caller applies its other options. Returns -1
 * when neither finds one.
 */
export function exampleIndexForOpts(
  examples: readonly ToolExample[],
  options: OptionSpec[] | undefined,
  opts: Record<string, unknown>,
  currentIndex: number,
  changed: readonly string[],
  modeKeys: ReadonlySet<string> = new Set(),
): number {
  const strict = examples.findIndex((example, index) => {
    if (index === currentIndex) return false;
    const wanted = Object.entries(exampleOptsToState(example, options));
    if (!wanted.some(([key]) => changed.includes(key))) return false;
    return wanted.every(([key, value]) => opts[key] === value);
  });
  if (strict >= 0) return strict;
  const modes = changed.filter((key) => modeKeys.has(key));
  if (modes.length === 0) return -1;
  return examples.findIndex((example, index) => {
    if (index === currentIndex) return false;
    const resolved = resolvedExampleOpts(example, options);
    return modes.every((key) => resolved[key] === opts[key]);
  });
}

/**
 * The options that act as a mode: those a field's `visibleWhen` reads (they
 * decide which boxes show), plus one named "mode". A preset that only reveals
 * further options (a buffer's ionization step) is not one.
 */
export function modeOptionKeys(meta: Pick<ToolMeta, "fields" | "options">): Set<string> {
  const keys = new Set<string>();
  for (const rule of (meta.fields ?? []).map((field) => field.visibleWhen)) {
    if (rule === undefined) continue;
    for (const condition of Array.isArray(rule) ? rule : [rule]) keys.add(condition.option);
  }
  if ((meta.options ?? []).some((option) => option.id === "mode")) keys.add("mode");
  return keys;
}

/**
 * The example to open a link on when its fragment carries options but no
 * input (a hand written "#mode=serial"). The fragment's options are the
 * visitor's and always win, so only an example that agrees with every one of
 * them that the examples vary on qualifies; options no example names are
 * simply kept. Returns -1 when no example fits, and the page then opens empty
 * rather than on a demonstration of some other mode.
 */
export function exampleIndexForFragment(
  examples: readonly ToolExample[],
  options: OptionSpec[] | undefined,
  fragmentOpts: Record<string, unknown>,
): number {
  const named = namedOptionKeys(examples, options);
  const keys = Object.keys(fragmentOpts).filter((key) => named.has(key));
  return examples.findIndex((example) => {
    const resolved = resolvedExampleOpts(example, options);
    return keys.every((key) => resolved[key] === fragmentOpts[key]);
  });
}

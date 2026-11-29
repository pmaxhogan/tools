/**
 * The tool contract (PROJECT.md §3, rule 27).
 *
 * Every tool is a pure transform function with declared input and output
 * types, kept separate from its UI. The function is the tool; the page is
 * one surface on it. Logic files must not import Vue, touch the DOM, or
 * make network requests.
 */

/** MIME-ish type tags. Drive pipeline connectivity and the curl API. */
export type TypeSpec =
  | "text/plain"
  | "application/json"
  | "text/csv"
  | "text/html"
  | "image/*"
  | "image/png"
  | "image/svg+xml"
  | "audio/*"
  | "video/*"
  | "application/octet-stream"
  | "File"
  | "none";

export type Capability =
  | "webgpu"
  | "webcodecs"
  | "serial"
  | "hid"
  | "bluetooth"
  | "fs-access"
  | "clipboard-read"
  | "camera"
  | "desktop"
  | "chromium"
  | "nfc";

/**
 * One selectable value in a dropdown.
 *
 * `synonyms` are extra search aliases that the shared searchable-select filters
 * on in addition to the visible `label` (for example ["hex", "base16"] on a
 * "Hexadecimal" option). They are never rendered. Every option must carry them,
 * even on a select too small to show the search field today.
 */
export interface SelectOption {
  value: string;
  label: string;
  /** Search aliases (required). Never rendered; only the searchable-select reads them. */
  synonyms: string[];
}

/**
 * One condition on another option of the same tool, for `visibleWhen`.
 *
 * The other option's current value is compared as a string (the way the URL
 * fragment stores it), so `equals: "true"` matches a boolean switch that is on
 * and `equals: "8"` matches a number option holding 8. `equals` and
 * `notEquals` each take one value or a list; a list means "any of these".
 */
export interface OptionCondition {
  /** The `id` of the option this condition reads. */
  option: string;
  equals?: string | number | boolean | Array<string | number | boolean>;
  notEquals?: string | number | boolean | Array<string | number | boolean>;
}

/**
 * When the generic panel shows an option. One condition, or a list that must
 * ALL hold. A hidden option keeps its value and is still passed to `run()`, so
 * hiding is purely presentation. Evaluated by `isOptionVisible` in
 * `src/lib/option-visibility.ts`.
 */
export type OptionVisibility = OptionCondition | OptionCondition[];

/**
 * A hierarchical category of options for a dropdown. Groups nest recursively:
 * a group may hold leaf `options`, child `groups`, or both. A group carries its
 * own `synonyms`, and the searchable-select matches on the group label and its
 * synonyms too, so matching a category surfaces every option beneath it.
 */
export interface SelectGroup {
  label: string;
  /** Search aliases for the category (required). */
  synonyms: string[];
  options?: SelectOption[];
  groups?: SelectGroup[];
}

/**
 * The dropdown option. Two ways to supply the options, checked in this order by
 * `flattenSelectOptions`:
 *
 * - `groups` — hierarchical categories (the preferred model for larger selects).
 * - `options` — a flat list of {value,label,synonyms} (the preferred model for
 *   small selects with no useful grouping).
 *
 * Every option and group carries search `synonyms`. The shared searchable-select
 * shows a search field automatically once the flat leaf-option count is greater
 * than 6, and filters on option labels, option synonyms, group labels, and group
 * synonyms.
 */
export interface SelectOptionSpec {
  kind: "select";
  id: string;
  label: string;
  default: string;
  /** Flat option list. Every option carries search synonyms. */
  options?: SelectOption[];
  /** Hierarchical category groups, recursively nestable. */
  groups?: SelectGroup[];
  /**
   * Rendering override. The generic panel renders a select with 4 or fewer
   * leaf options as a segmented button group and anything larger as the
   * searchable dropdown; set "select" to force the dropdown on a small list
   * (long labels, a placeholder-like default) or "segmented" to force buttons
   * on a larger one that still reads well as a row.
   */
  ui?: "segmented" | "select";
  /** One short line of help text under the control (see OptionControl). */
  hint?: string;
  /** Show this option only while the condition holds (see OptionVisibility). */
  visibleWhen?: OptionVisibility;
}

/**
 * A free text option.
 *
 * `sensitive` marks the value a secret (a password, a signing key, a shared
 * secret). The generic panel then renders it masked with a show and hide
 * toggle, never writes it to the URL fragment, and never pre-fills it from
 * one, so a secret cannot land in browser history or in a link someone pastes
 * into chat. A worked example may still carry one, and it is applied to the
 * control; it is simply not written back out.
 *
 * `multiline` renders the control as a textarea rather than a one line input,
 * for values that genuinely wrap (a PEM block). A textarea cannot be masked
 * the way a password input can, so a sensitive multiline option collapses to a
 * one line summary with a Reveal button once it holds a value.
 */
export interface TextOptionSpec {
  kind: "text";
  id: string;
  label: string;
  default: string;
  placeholder?: string;
  /** The value is a secret: masked in the UI and never written to the URL. */
  sensitive?: boolean;
  /** Render a textarea instead of a single line input. */
  multiline?: boolean;
  /** One short line of help text under the control (see OptionControl). */
  hint?: string;
  /** Show this option only while the condition holds (see OptionVisibility). */
  visibleWhen?: OptionVisibility;
}

/** Schema-driven options — the generic tool panel renders these controls. */
export type OptionSpec =
  | SelectOptionSpec
  | TextOptionSpec
  | {
      kind: "number";
      id: string;
      label: string;
      default: number;
      min?: number;
      max?: number;
      step?: number;
      /** Unit shown as a suffix inside the box, e.g. "ms" or "px". */
      unit?: string;
      /** One short line of help text under the control. */
      hint?: string;
      /** Show this option only while the condition holds. */
      visibleWhen?: OptionVisibility;
    }
  | {
      kind: "boolean";
      id: string;
      label: string;
      default: boolean;
      hint?: string;
      /** Show this option only while the condition holds. */
      visibleWhen?: OptionVisibility;
    }
  | {
      kind: "slider";
      id: string;
      label: string;
      default: number;
      min: number;
      max: number;
      step?: number;
      /** Unit appended to the live readout, e.g. "%" or "px". */
      unit?: string;
      /** One short line of help text under the control. */
      hint?: string;
      /** Show this option only while the condition holds. */
      visibleWhen?: OptionVisibility;
    };

export interface FaqEntry {
  q: string;
  a: string;
}

/**
 * A worked example the generic panel can load so a first visit shows the tool
 * doing something. Text tools pre-fill `input` (flagged with a dismissable
 * "Example input" chip) when the URL fragment is empty; file tools show a
 * "Try a sample" button that fetches `file` from /samples/. `opts` presets
 * options alongside. An example never overrides a shared link's fragment.
 */
export interface ToolExample {
  label: string;
  /** Text to place in the main input (text/JSON/CSV/HTML tools). */
  input?: string;
  /**
   * One text per pane, in `ToolMeta.inputs` order, for a tool that declares
   * several input panes. Such a tool's examples use this instead of `input`.
   */
  inputs?: string[];
  /** Path under public/samples/ for File, image, audio and video tools. */
  file?: string;
  /** Option values to apply with the example (stringified like the fragment). */
  opts?: Record<string, string>;
}

/**
 * One pane of a tool that takes several separate texts (an original and a
 * patch, a schema and a document, two revisions of a file). See
 * `ToolMeta.inputs`.
 */
export interface ToolInputSpec {
  /** Stable id, unique within the tool. Used for element ids and test hooks. */
  id: string;
  /** Visible heading of the pane, e.g. "Original" or "Schema". */
  label: string;
  placeholder?: string;
  /** HTML accept filter for this pane's file picker, e.g. ".json" or ".c,.txt". */
  accept?: string;
}

/**
 * One labeled field of the form the generic panel shows in place of a
 * shorthand text box. See `ToolMeta.fields`.
 */
export interface ToolFieldSpec {
  /** The key written into the composed input, e.g. "vin" in "vin=12". */
  key: string;
  /** Visible label, e.g. "Supply voltage". */
  label: string;
  placeholder?: string;
  /** Short unit shown beside the box, e.g. "V" or "ohm". Display only. */
  unit?: string;
  /** One short line under the field, e.g. "Leave blank to solve for it". */
  hint?: string;
  /** Suggested values, offered as a completion list. Free typing still works. */
  options?: string[];
  /**
   * Other keys the tool's own parser accepts for this value (case is ignored),
   * so text someone typed with "vs=12" still lands in the "vin" field.
   */
  aliases?: string[];
  /**
   * The value is written with no key, ahead of every keyed one (the formula in
   * "NaCl, C=0.5 M"). At most one field per tool.
   */
  bare?: boolean;
  /**
   * Show this box only while the condition on the tool's OPTIONS holds (same
   * shape as an option's `visibleWhen`), so a form shows the boxes for the
   * current mode. A box that already holds a value is always shown, whatever
   * the condition says, so nothing the visitor typed is ever hidden.
   */
  visibleWhen?: OptionVisibility;
}

/**
 * How a fields form is written out as the tool's one input string. Defaults
 * match the most common shorthand, "vin=12 r1=1k r2=2k".
 */
export interface ToolFieldsFormat {
  /** What sits between a key and its value. Default "=". */
  assign?: "=" | ":";
  /**
   * What sits between two pairs. "space" (the default) means values cannot
   * hold whitespace, so any typed into a field is removed. "comma" and "line"
   * keep spaces inside a value ("C1=2 M, V2=100 mL").
   */
  separator?: "space" | "comma" | "line";
}

/**
 * Static, cheap metadata for a tool. Lives in `src/tools/<slug>/meta.ts` and
 * is imported eagerly by the registry (homepage grid, palette, sitemap, SEO).
 * Must stay tiny: no logic imports, no heavy strings beyond page copy.
 */
export interface ToolMeta {
  /** URL segment, keyword-shaped for SEO (rule 22), e.g. "epoch-converter". */
  slug: string;
  /** Slug used in tool-matrix.csv when it differs from the URL slug. */
  matrixSlug?: string;
  name: string;
  /** One-liner: tool cards, meta description seed. */
  description: string;
  category: string;
  keywords: string[];
  /**
   * Hidden synonyms and aliases for in-app search only. Never rendered and not
   * part of SEO; exists so a search for "regex", "color", "gif to mp4", etc.
   * finds the right tool even when those words are not in the name or copy.
   */
  searchTerms?: string[];
  /**
   * Name of the lucide-vue-next icon for this tool (e.g. "QrCode", "Clock").
   * Rendered on tool cards, the sidebar, and the tool page header. Resolved
   * through the curated map in src/lib/tool-icons.ts so only used icons ship.
   */
  icon?: string;
  input: TypeSpec;
  output: TypeSpec;
  options?: OptionSpec[];
  /**
   * Worked examples for the generic panel (see ToolExample). The first one is
   * the default. Omit on tools whose input is "none" or that have no sensible
   * sample.
   */
  examples?: ToolExample[];
  /**
   * The main input is a secondary shorthand (a one-line "6x4TB raidz2", a
   * pasted slicer summary) and the options alone are a complete UI. The
   * generic panel collapses the input box under a "Quick entry" toggle with
   * `label` on the toggle and `hint` explaining what the box accepts.
   */
  inputOptional?: { label: string; hint: string };
  /**
   * Two or more separate text panes instead of the one input box, for a tool
   * that works on several documents at once. The generic panel renders one
   * labeled pane per entry and calls `run()` with a `string[]` in this order.
   *
   * The tool's `run()` must keep accepting a single string too (the curl API,
   * pipelines and links shared before the panes existed all send one), and its
   * logic module exports `splitInput` so the panel can turn such a string back
   * into panes. Not combinable with `inputOptional`, `fields`, or a byte input.
   */
  inputs?: ToolInputSpec[];
  /** Show a Swap button between the panes. Only for exactly two like panes. */
  swapInputs?: boolean;
  /**
   * The text input is a `key=value` shorthand, so the generic panel shows a
   * labeled form instead of asking the visitor to remember the keys. The form
   * composes the same string someone would have typed (see
   * `src/lib/fields.ts`), so `run()`, the curl API, the URL fragment and the
   * examples are all unchanged. A "Type it instead" toggle keeps the raw box.
   */
  fields?: ToolFieldSpec[];
  /** How `fields` are written out. Omit for "key=value key=value". */
  fieldsFormat?: ToolFieldsFormat;
  /**
   * Placeholder for the generic panel's main text box, saying what to type:
   * "10.0.0.0/24 or 192.168.1.5 255.255.255.0", "0 9 * * 1-5". Without it the
   * panel falls back to a sentence chosen by `input` type ("Paste JSON here").
   */
  inputPlaceholder?: string;
  /**
   * "line" renders the main text box as a single line with no file button,
   * for a tool whose input is one short token (a number, a date, a CIDR, a
   * UUID). It grows back into the full box by itself if someone pastes several
   * lines. Default "block". Ignored with `inputs`, `fields`, or a byte input.
   */
  inputStyle?: "line" | "block";
  /**
   * For a tool with no input (`input: "none"`), what the panel's button does.
   * Unset or `true`: a Regenerate button that runs the tool again (right for
   * anything random). `false`: no button, because the output is fully
   * determined by the options and already follows them live. `"manual"`: the
   * output is random AND expensive or precious (a key pair), so editing an
   * option does not replace it; only the Regenerate button does.
   */
  regenerate?: boolean | "manual";
  /**
   * How the generic panel lays out a string output. "preformatted": the rows
   * are column aligned (a table drawn with spaces), so the block starts with
   * wrapping off and scrolls sideways instead of breaking the alignment on a
   * phone. "art": the same, plus a tight line height so block characters meet
   * (ASCII art, a QR code drawn in half blocks). Without it the panel still
   * turns wrapping off when the text plainly looks aligned.
   */
  outputStyle?: "preformatted" | "art";
  /**
   * Labels of the Record output rows that are the answer the visitor came for
   * (the command, the converted value, the hash). The generic panel moves them
   * to the top and gives each the full width, instead of leaving the layout to
   * a length heuristic. Labels that are not in the output are ignored.
   */
  primaryOutput?: string[];
  /** Exposed as a stateless curl endpoint. Cheap, pure runs only. */
  http?: { method: "GET" | "POST"; contentType: string };
  /** Gates the UI with an honest message instead of breaking (rule 15). */
  requires?: Capability[];
  /**
   * The input is a secret (a password, a signing key). The generic shell then
   * keeps it out of the URL fragment, so it never lands in browser history or
   * a shared link; options still sync as usual.
   */
  sensitiveInput?: boolean;
  /**
   * Replaces the footer's default privacy sentence ("Your files and inputs
   * never leave your device") on the rare tool where that exact claim would be
   * false, such as one that hands files to another device on purpose. Must
   * still be honest and specific; never used to soften the default.
   */
  privacyNote?: string;
  /** Page copy (rule 23): real, thin, collapsed. */
  copy: {
    /** "What it does" — 2-4 sentences. */
    what: string;
    /** "How to use" — 2-4 sentences. */
    how: string;
    /** "Why this one" — what beats the incumbent. */
    why: string;
    faq: FaqEntry[];
  };
}

/**
 * A tool's runnable logic. Lives in `src/tools/<slug>/index.ts`, loaded
 * lazily per page (rule 14) — never imported by the registry.
 *
 * `run` must be pure and deterministic where the domain allows; randomness
 * takes a seed via opts. No DOM, no `window`, no fetch. Throws `ToolError`
 * with actionable messages.
 */
export interface ToolLogic<In = unknown, Out = unknown, Opts = Record<string, unknown>> {
  run(input: In, opts: Opts): Promise<Out> | Out;
  /**
   * Only for a tool whose meta declares `inputs`: turns the legacy single
   * string (the curl API form, an old shared link) into one text per pane.
   * Must not throw; when the string cannot be split, return it as the first
   * pane and leave the rest empty.
   */
  splitInput?(input: string): string[];
}

/** Typed, actionable errors (PROJECT.md §3): what went wrong and how to fix it. */
export class ToolError extends Error {
  /** Short machine-readable code, e.g. "invalid-json". */
  code: string;
  /** Human suggestion: how to fix the input. */
  fix?: string;

  constructor(code: string, message: string, fix?: string) {
    super(message);
    this.name = "ToolError";
    this.code = code;
    this.fix = fix;
  }
}

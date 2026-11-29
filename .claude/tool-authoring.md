# Tool authoring spec — src/tools/<slug>/

The contract for implementing one tool's **pure logic layer**. The UI is a separate
surface and is NOT part of this task unless explicitly stated.

## Files to create (exactly these, nothing else)

```
src/tools/<url-slug>/index.ts       # the logic: run() + helpers
src/tools/<url-slug>/index.test.ts  # vitest suite
src/tools/<url-slug>/meta.ts        # ToolMeta object (metadata + page copy)
```

Do NOT edit `src/tools/registry.ts` (the orchestrator wires it — parallel agents
would conflict). Do NOT run `npm install` (deps are preinstalled; if you believe
one is missing, note it in your final report instead). Do NOT create Vue/Astro
files.

## Reference implementations — read these first

- `src/tools/types.ts` — the `ToolMeta`, `ToolLogic`, `OptionSpec`, `ToolError` types.
- `src/tools/epoch-converter/` — text-input tool, `Record<string,string>` output.
- `src/tools/uuid/` — no-input generator, string output, options incl. number + boolean.

## Rules for index.ts (from PROJECT.md §3, rule 27)

1. **Pure.** No DOM, no `window`/`document`/`navigator`/`localStorage`, no `fetch`,
   no Vue/Astro imports. Tests run in Node — `globalThis.crypto` is fine.
2. **Deterministic where the domain allows.** Randomness takes an optional
   `seed` option: when a non-empty seed is provided, use a small deterministic PRNG
   (e.g. xorshift128 seeded from a string hash) so tests can assert exact output;
   otherwise use `crypto.getRandomValues`.
3. Export `run(input, opts)` (may be async) and `export default { run } satisfies ToolLogic<...>`.
4. **Output type must be `string` or `Record<string, string>`** — the generic UI
   shell renders both (mono block vs labeled copyable rows). If the tool truly
   needs a richer UI (canvas, live events, tables), still return the best
   text/record representation and flag "needs custom panel" in your report.
5. Throw `ToolError(code, message, fix?)` for bad input — message says what's
   wrong, `fix` says how to fix it. Never throw raw strings; never return error
   text as output.
6. Handle the empty string / missing input gracefully: either a sensible default
   (like epoch-converter using "now") or a clear `ToolError('empty-input', ...)`.

## Rules for index.test.ts

- `import { describe, expect, it } from 'vitest'` — style-match the reference tests.
- Minimum: happy path + two edge cases + every `ToolError` branch you wrote.
- Tests must be deterministic (use the seed option for random tools; never
  depend on wall-clock time without injecting it).
- Verify with: `npx vitest run src/tools/<url-slug>` - must be green before you finish.
  That is the whole local requirement for a single tool. If you touched anything
  outside the tool's directory, run `npm run test:changed` instead; it runs every
  test affected by what differs from `origin/main`. The full suite is CI's job.
- If a test reads a file with `readFileSync` (a binary sample, a vector file),
  keep that file under `public/samples/` or `mc-pipeline/`. `test:changed`
  follows imports only, and those two directories are already listed in
  `forceRerunTriggers` in `vitest.config.ts`, so a change there reruns
  everything. A file read from anywhere else needs a new entry in that list.
  Do not edit `vitest.config.ts` yourself: name the path in your final report
  and the orchestrator adds it.

## Rules for meta.ts

Export `export const meta: ToolMeta = {...}` matching `src/tools/types.ts`:

- `slug`: the URL slug you were given (keyword-shaped, rule 22).
- `matrixSlug`: the tool-matrix.csv slug you were given (omit if identical).
- `name`, `description`: from the matrix row, polished. Description is one
  sentence, no trailing period inconsistency (end with a period).
- `category`, `keywords` (5-8 search phrases real users type).
- `input`/`output` TypeSpecs; `options: OptionSpec[]` for every user-tunable
  behavior — the generic panel renders these. Sensible defaults; selects for
  enums, boolean for toggles, number with min/max.

### The dropdown contract (every `kind: "select"`)

Every select renders through the shared searchable-select component, so authoring
one has a fixed contract:

- **Use `options`, not `choices`.** `choices` is the legacy `{value,label}[]` and
  is kept only so unmigrated tools still compile. New selects use
  `options: SelectOption[]` where each option is `{ value, label, synonyms }`.
- **Every option carries `synonyms`.** These are extra search aliases, never
  rendered, that the search field filters on alongside the visible label (for
  example `synonyms: ["hex", "base16"]` on a "Hexadecimal" option). Write the
  words a user would actually type, including abbreviations and alternate names.
  Synonyms are currently typed optional so the codebase stays green during the
  migration; treat them as required. An empty `synonyms: []` is only acceptable
  when no real alias exists.
- **Group large selects into hierarchical categories.** When a select has enough
  options to benefit (roughly eight or more, or whenever the options fall into
  obvious families), use `groups: SelectGroup[]` instead of a flat `options`
  list. A group is `{ label, synonyms, options?, groups? }` and nests
  recursively. Categories carry their own synonyms, and the search matches on
  category label and synonyms too: matching a category surfaces every option
  beneath it. See `src/tools/escape-unescape/meta.ts` for a grouped example and
  its flat `direction` select for the small-select example.
- **The search field is automatic.** The component shows a search input once the
  flat leaf-option count (from `flattenSelectOptions`, counted once per spec) is
  greater than 6. You never wire the search field yourself; just supply good
  synonyms and, for large lists, good groups.
- **No em or en dashes** in option labels, group labels, or synonyms (DESIGN.md).

### Sensitive and multiline text options (`kind: "text"`)

A `TextOptionSpec` (`src/tools/types.ts`) carries two extra flags for a
password, a shared secret, or a signing key:

- **`sensitive?: boolean`** marks the value a secret. `OptionControl.vue`
  renders it as a masked `<input type="password">` with a show/hide toggle
  (`aria-pressed`, `autocomplete="off"`), and `ToolShell.vue` never writes it
  to the URL fragment and never pre-fills it from one, so a hand-crafted link
  cannot leak or seed a password. A worked `example` in meta.ts may still set
  the value (it is applied to the control on load), it is simply never
  written back out. Set the tool's `sensitiveInput: true` too when the main
  input box still accepts an older `"--- then the secret"` fallback form, so
  the box itself stays out of the fragment as well.
- **`multiline?: boolean`** renders a `Textarea` instead of a single line
  input, for a value that genuinely wraps (a PEM block). A textarea cannot be
  masked the way a password input can, so `sensitive: true` combined with
  `multiline: true` collapses to a one line summary ("Key set (N
  characters)") with a Reveal button once it holds a value, and folds back
  once revealed and then hidden again. Only add `multiline` when the value
  needs it (a PEM private key); a short secret should stay a single line
  masked input.

See `src/tools/hmac-generator/meta.ts` (`sensitive` only, single line) and
`src/tools/jwt-generator/meta.ts` (`sensitive` + `multiline`, for the PEM
signing key) for worked examples, including the `sensitiveInput` /
`"---"`-fallback pairing.

- `http`: include `{ method: 'GET', contentType: 'text/plain' | 'application/json' }`
  ONLY for cheap pure text transforms/generators. Omit for anything heavy.
- `copy`: REAL page copy (rule 23 — thin pages don't rank, fake copy is worse):
  - `what`: 2-4 sentences, concrete, mentions the actual capabilities.
  - `how`: 2-4 sentences of actual usage steps.
  - `why`: honest comparison against the incumbent sites (ads, upsells, limits,
    privacy) — never overstate; the claim is "your inputs never leave your
    device", not "zero network requests".
  - `faq`: exactly 3 Q&As real searchers would ask, answered specifically.

## Heavy dependencies (rule 14)

Preinstalled and allowed: `qrcode`, `figlet`, `@faker-js/faker`, `ua-parser-js`,
`cronstrue`, `croner`, `svgo` (import from `svgo/browser`), `papaparse`, `yaml`,
`smol-toml`, `diff`, `sql-formatter`, `@cfworker/json-schema`, `turndown`,
`gpt-tokenizer`, `file-type` (main entry is portable), `exifr`, `mathjs`,
`@noble/hashes` (subpaths carry the `.js` suffix: `@noble/hashes/hmac.js`,
`@noble/hashes/sha2.js`, `@noble/hashes/legacy.js`), `urlpattern-polyfill`
(side-effect import installs the global only where absent), `@js-temporal/polyfill`,
`cbor-x` (import { decode } from "cbor-x"), `@msgpack/msgpack`, `@peculiar/x509`
(requires `import "reflect-metadata";` as the FIRST import of any module that
imports it, in tests too), `hash-wasm` (bcrypt, argon2id, and fast hashes; async, wasm inline).
`hyparquet` (parquet reader, pure JS, async), `mammoth` (DOCX to HTML; `import mammoth from "mammoth"`, use `convertToHtml({ arrayBuffer })`), `marked` (Markdown to HTML; `import { marked } from "marked"`).
`opentype.js` (font parse/subset/write: `import opentype from "opentype.js"`), `wawoff2` (woff2 compress/decompress, wasm, async: `import { compress, decompress } from "wawoff2"`), `jsqr` (QR decode from RGBA).
Import them
normally — the registry lazy-loads your whole module per page, so the dependency
never touches the shell bundle. Everything else: standard library only.

## Binary input tools

Tools whose `meta.input` is `'File'`, `'image/*'`, or `'application/octet-stream'`
receive `Uint8Array | string` as their `run()` input: `Uint8Array` when the user
drops or picks a file, `string` when they typed or pasted text (UTF-8 encode it
yourself if the logic needs bytes). Never assume a filename exists. The generic
shell handles the file reading; the logic layer stays pure bytes-in, text-out.
Output stays `string` or `Record<string, string>`; if the natural output is a
binary file (an image, an ico), return the best text representation (base64 data
URL in a labeled record row is acceptable) and flag "needs custom panel".

## Definition of done for this task

- [ ] `npx vitest run src/tools/<slug>` green
- [ ] All three files present, contract-conformant
- [ ] No edits outside `src/tools/<slug>/`
- [ ] Final report: one line status, output shape chosen, whether a custom
      panel is needed, any missing dep or follow-up

## Shared components (bespoke panels)

This section is the exception to "the UI is not part of this task": it governs
`src/components/tool/panels/*.vue`, not the pure logic layer.

**Rule: a panel MUST use these four components. Never hand roll a drop zone, an
error banner, a progress bar, or an empty state.** They were extracted because
120 panels had drifted into 43 drop zones, 95 error blocks, and 35 progress bars
that disagreed on radius, tone, focus, and wording. A new variant is a
regression, not a preference. If one of them cannot express what your panel
needs, extend the component (and its spec) rather than forking the markup.

All four live in `src/components/tool/` and are imported by path, e.g.
`import FileDrop from "@/components/tool/FileDrop.vue"`. Each ships a
`<Name>.spec.ts` next to it that runs in the `components` vitest project
(`npx vitest run --project components`, or `npm run test:changed` to run only
the specs your edit can reach).

### FileDrop.vue

The single input surface for files: drop, click, keyboard, clipboard paste, and
the cross tool carry chip.

| Prop          | Type      | Default                                 | Notes                                                    |
| ------------- | --------- | --------------------------------------- | -------------------------------------------------------- |
| `accept`      | `string`  | none                                    | HTML accept syntax; also filters the carry chip          |
| `multiple`    | `boolean` | `false`                                 | otherwise only the first file is emitted                 |
| `label`       | `string`  | `"Drop a file here or click to choose"` | headline inside the zone                                 |
| `hint`        | `string`  | none                                    | second line, e.g. "PNG, JPEG or WebP up to 50 MB"        |
| `disabled`    | `boolean` | `false`                                 | removes it from the tab order and ignores every input    |
| `paste`       | `boolean` | `true`                                  | listens for document paste events carrying files         |
| `compact`     | `boolean` | `false`                                 | single line variant for a "replace this file" affordance |
| `directory`   | `boolean` | `false`                                 | webkitdirectory; implies `multiple`                      |
| `bare`        | `boolean` | `false`                                 | drops the zone's own padding for a custom body           |
| `interactive` | `boolean` | `true`                                  | `false` strips the zone's role/tab stop/click-to-open    |

- Emits: `files` with a `File[]`, from drop, picker, paste, and the carry chip.
- Slots: default (replaces the whole inner body), `actions` (extra buttons such
  as "Load sample" or "Use camera"). The `actions` outlet renders in both cases:
  inside the built in body, or below a custom one.
- Opening the picker from your own button: the default slot receives `open`
  (`<template #default="{ open }">`), and a button outside the zone reaches it
  through a template ref (`dropRef.value?.open()`). Both are needed because a
  click that starts on a button never reaches the zone's own handler.
- The zone is a focusable `role="button"` with Enter and Space activation and
  the standard focus ring. Clicks that start on a slotted button belong to that
  button, so `actions` content works normally.
- `interactive: false` turns the zone into a plain drop/paste surface: no
  `role`, no tab stop, no `aria-label`, and no click-to-open. Use it when the
  body you slot in already holds a real control, the way `ToolShell.vue`'s
  input well wraps a `Textarea` (a `role="button"` with its own tab stop
  around a textarea is a mess for assistive technology). Drop, paste, the
  carried-file chip, and the scoped `open()` from the default slot all keep
  working; a plain button in the slot (e.g. "Open file...") stays the
  keyboard and click path to the picker. The built in label/hint body only
  renders when `interactive` is true; a non interactive zone renders whatever
  the caller's slot supplies, or nothing.
- Paste is one document listener for the whole page, however many zones are
  mounted: a Ctrl+V goes to the zone focus is inside, and otherwise to the
  first one mounted. Never add your own document paste listener beside it.
- Carry: on every emission it stores the first file in `src/lib/carry-input.ts`
  under the `toolSlug` and `toolName` that PanelHost provides, and it offers a
  matching file from another tool as a "Use <name> from <tool>" chip with a
  dismiss x. The store is in memory only, so nothing is persisted.

### ErrorBanner.vue

| Prop          | Type                             | Default   | Notes                           |
| ------------- | -------------------------------- | --------- | ------------------------------- |
| `message`     | `string` (required)              |           | what went wrong, one sentence   |
| `title`       | `string`                         | none      | headline above the message      |
| `hint`        | `string`                         | none      | how to fix it                   |
| `variant`     | `"error" \| "warning" \| "info"` | `"error"` | tone                            |
| `dismissible` | `boolean`                        | `false`   | renders the dismiss x           |
| `mono`        | `boolean`                        | `false`   | mono face for an engine message |

- Emits: `dismiss`.
- Slot: default, appended below the message (a retry button, a details block).
  The wrapper only renders when the slot actually draws something, so a retry
  button behind a `v-if` leaves no empty gap under the message while it is
  hidden. Pass the `v-if` normally; do not guard the slot from the outside.
- `role="alert"` for error, `role="status"` for warning and info, `aria-live`
  polite throughout.
- A `ToolError` maps straight onto it: `:message="error.message"`
  `:hint="error.fix"`.

### ProgressBar.vue

| Prop        | Type                                                 | Default       | Notes                                                      |
| ----------- | ---------------------------------------------------- | ------------- | ---------------------------------------------------------- |
| `value`     | `number`                                             | none          | 0 to 100, clamped; omit for indeterminate                  |
| `label`     | `string`                                             | none          | caption on the left, also the aria-label                   |
| `detail`    | `string`                                             | none          | caption on the right, e.g. "3 of 12"                       |
| `size`      | `"sm" \| "md"`                                       | `"md"`        | 6px or 8px track                                           |
| `track`     | `"secondary" \| "card"`                              | `"secondary"` | use `card` inside a `bg-secondary` inset well              |
| `tone`      | `"brand" \| "success" \| "warning" \| "destructive"` | `"brand"`     | fill color; brand gradient unless it reports an outcome    |
| `ariaLabel` | `string`                                             | none          | accessible name with no visible caption; wins over `label` |

- No emits, no slots.
- `role="progressbar"` with `aria-valuemin`, `aria-valuemax`, and
  `aria-valuenow` (omitted while indeterminate). Brand gradient fill unless
  `tone` says otherwise.
- The indeterminate stripe is authored to look deliberate when frozen, because
  global.css disables every animation under `prefers-reduced-motion`.

### EmptyState.vue

| Prop    | Type                | Default | Notes                                   |
| ------- | ------------------- | ------- | --------------------------------------- |
| `title` | `string` (required) |         | one short line saying what is missing   |
| `hint`  | `string`            | none    | how to fill it                          |
| `icon`  | `string`            | none    | lucide export name, e.g. `"FileSearch"` |

- No emits. Slot: `actions`, for a chip such as "Load example".
- `icon` resolves through `src/lib/tool-icons.ts`, which is a curated map: a
  name it does not carry silently falls back to the wrench, so add the icon
  there first if it is missing.

## Copying to the clipboard

Never call `navigator.clipboard.writeText` from a panel. Every copy affordance
goes through one of two shared pieces so the success and failure toasts read
the same everywhere.

### `<CopyButton>` (the default)

| Prop         | Type                              | Default    |
| ------------ | --------------------------------- | ---------- |
| `text`       | `string`                          | none       |
| `getText`    | `() => string \| Promise<string>` | none       |
| `label`      | `string`                          | icon only  |
| `variant`    | Button variant                    | `"ghost"`  |
| `size`       | Button size                       | `"sm"`     |
| `disabled`   | `boolean`                         | `false`    |
| `icon`       | a lucide component                | `Copy`     |
| `toastTitle` | `string`                          | `"Copied"` |

Emits `copied` and `failed`. Supply `text` for a value already in state:

    <CopyButton :text="jsonText" label="Copy JSON" />

Supply `getText` when the value has to be produced at click time (serializing
a canvas, flushing the debounced URL fragment before reading the address bar).
`getText` may be async and takes precedence over `text`. If it throws, the user
gets an error toast and the button emits `failed`; nothing is written.

### `copyText()` for copy affordances that are not buttons

A swatch, a table cell, or a grid cell cannot become a `<CopyButton>` without
restyling it. Those call the shared helper directly:

    import { copyText } from "@/lib/clipboard";

It never throws, returns `true` when the write landed (so the panel can still
run its own inline "Copied" flourish), and raises the same toasts CopyButton
does. Like `download.ts` it touches the DOM, so only components may import it.

### `readText()` for a Paste button

The mirror of `copyText`, from the same module, for a control that fills the
input from the clipboard without the visitor focusing the box first:

    import { readText } from "@/lib/clipboard";

    const pasted = await readText();
    if (pasted !== null) input.value = pasted;

It returns the clipboard text, or `null` when the browser blocked or does not
support reading, and it never throws. On `null` it has already raised the error
toast, which tells the visitor to press Ctrl+V instead, so the panel just keeps
whatever input it had: never toast on top of it, and never treat `null` as an
empty clipboard.

Reading is far more restricted than writing, so `null` is an ordinary outcome
rather than a bug. Firefox exposes no `readText` to page scripts at all, Safari
gates it behind its own paste confirmation, and every browser refuses when the
permission is denied or the document is not focused. A Paste button is
therefore always an extra convenience beside the textarea, never the only way
to get data into a tool.

### Toasts

`toast({ title, description?, variant?, durationMs? })` from `@/lib/toast`
queues a message; the single `<Toaster>` in BaseLayout renders it. The store is
one shared module instance across every island, so a panel can toast into the
layout. Stack is capped at 3, default 2500 ms, pauses on hover. Titles and
descriptions are user-facing prose: no em or en dashes, and an error gets a fix
hint, not just a failure.

## Favorites, recents, share

`PanelHost` renders `<FavoriteButton :slug>`, `<ShareLinkButton />` and
`<PopoutButton />` above every tool and records the slug in the recent list on
mount. Panels never do any of this themselves. Both lists are slug lists in
localStorage (`favorite-tools`, `recent-tools`), which rule 7 allows because a
list of slugs is a preference; content never goes there. `src/lib/prefs.ts`
owns the read/write/subscribe helpers and fires `prefs-change` so the home
grid, sidebar, and buttons stay in sync in the same tab.

## Generic shell: several input panes (`meta.inputs`)

For a tool that works on two or more separate texts (an original and a patch,
a schema and a document, two revisions). Never make a visitor paste both into
one box around a separator line. `ToolShell.vue` renders one labeled
`InputPane` per entry, side by side at `lg` and stacked below it, each with its
own textarea, Open file button, drop target and Clear button.

Worked examples: `src/tools/unified-diff-patch-applier/`,
`src/tools/oryx-layout-diff/`, `src/tools/json-schema-validator/`.

Recipe:

1. **meta.ts**: add `inputs: ToolInputSpec[]` (`{ id, label, placeholder?,
accept? }`, two or more). Add `swapInputs: true` only when there are exactly
   two interchangeable panes (old/new, A/B). Keep `input: "text/plain"` (or the
   existing text type); panes are text only.
2. **meta.ts examples**: replace `input: "..."` with `inputs: ["first",
"second"]`, one text per pane in declaration order. An example with only
   `input` is ignored on a multi pane tool.
3. **index.ts `run`**: accept `string | string[]`. An array is the panes, in
   order, used as they are. A string is the legacy single form (separator line,
   wrapper object) and keeps working exactly as before, because `/api/<slug>`,
   the pipelines tool and old shared links still send it. Do not join the
   panes with the separator and re-split: a document containing the separator
   line would be cut in the wrong place, which is the bug the panes remove.
4. **index.ts `splitInput`**: export `splitInput(input: string): string[]`
   that turns the legacy string into one text per pane and NEVER throws (no
   separator: return `[input, ""]`). Put it on the default export:
   `export default { run, splitInput } satisfies ToolLogic<string | string[], Out, Opts>`.
   The shell calls it to restore a link shared before the panes existed.
5. **Errors**: reword `ToolError` messages and fixes that told people to paste
   a separator so they name the boxes instead. The message for the string form
   (missing separator) stays, for API callers.
6. **Copy**: `copy.how` and any FAQ answer describe the boxes. The curl form
   may still be mentioned, accurately, as the API shape.
7. **Tests**: `run([a, b])` equals the legacy string form; a pane containing
   the separator line is not split; `splitInput` round trip and no-throw; the
   example's `inputs` run cleanly.

What the shell does for you: the fragment carries `i.0`, `i.1`, ... (see
`src/lib/fragment.ts`), all panes or none; an untouched example stays out of
the URL; Esc and the example chip clear every pane; a pasted file goes to the
pane focus is in, else the first; the empty-state message renders as a neutral
hint while every pane is empty. Text carry between tools is off for multi pane
tools in both directions, because a carried text has no obvious pane. Not
combinable with `inputOptional`, `fields`, or a byte input (`File`, `image/*`).

## Generic shell: labeled fields over a shorthand (`meta.fields`)

For a calculator whose input box takes `key=value` shorthand ("vin=12 r1=1k
r2=2k"). The shell shows a labeled form instead of asking the visitor to
remember key names. The form is only a second view of the same string:
`src/lib/fields.ts` composes it, so **`run()`, the tests, the curl API, the
fragment (`#i=...`) and `examples[].input` do not change at all**. A "Type it
instead" button reveals the raw box, and both stay in sync.

Worked example: `src/tools/voltage-divider/meta.ts`.

Recipe (meta.ts only, plus copy):

1. Read the tool's parser in `index.ts` first. Find the key table (usually
   `KEY_MAP`) and how it splits tokens. That decides `fieldsFormat`:
   - splits on `/[\s,]+/`, values have no spaces ("r1=1k"): omit
     `fieldsFormat` (the default, `separator: "space"`, `assign: "="`).
   - splits on commas, values keep spaces ("C1=2 M, V2=100 mL"):
     `fieldsFormat: { separator: "comma" }`.
   - one pair per line, often `key: value`:
     `fieldsFormat: { separator: "line", assign: ":" }`.
2. Add `fields: ToolFieldSpec[]`, one per canonical key, in the order a person
   would fill them in:
   `{ key, label, placeholder?, unit?, hint?, options?, aliases?, bare? }`.
   - `key` is the spelling the form WRITES; it must be one the parser accepts
     (prefer the spelling the existing examples use, case included).
   - `aliases`: every other key the parser maps to the same value, so typed or
     shared text using them still lands in the box. Only list aliases that mean
     exactly the same thing (do not alias `pka` to `ka` when the parser treats
     them as different quantities).
   - `unit` is display only (shown inside the box, read out with the label);
     the visitor may still type a suffix such as "10k" or "100 mL".
   - `hint`: one short line, e.g. "Leave blank to solve for it".
   - `options`: suggested values offered as a completion list; free typing
     still works.
   - `bare: true` (at most one field): the value is written first with no key,
     for shorthands like "NaCl, C=0.5 M". Typing it with its key
     ("formula=NaCl") lands in the same box.
   - `visibleWhen`: the same shape as an option's `visibleWhen`, judged against
     the tool's OPTIONS, e.g. `{ option: "mode", equals: "astable" }`. Use it so
     a mode-switching tool shows only the boxes for the current mode (see
     `ohms-law-calculator`, `555-timer-calculator`). A box that holds a value is
     always shown whatever the condition says, so nothing typed is ever hidden;
     drop "(X mode only)" hints once a box is conditional.
   - `placeholder` is shown as "e.g. <placeholder>" in a lighter italic face so
     it cannot be mistaken for a filled-in value; write just the sample ("12").
3. Check every `examples[].input` parses fully into fields: any token no field
   claims (a positional value, an unlisted key) is kept, but it forces the raw
   box open with a note. Rewrite such examples into keyed form if the parser
   accepts it, or do not migrate the tool.
4. Do not migrate a tool whose main input is positional ("5.8GHz 10km"),
   free text, or a single value; fields are for keyed shorthands only. Do not
   combine with `inputOptional` (that tool already reads options first).
5. Update `copy.what` / `copy.how`: describe filling in the labeled boxes and
   leaving the unknown blank, and mention the typed shorthand as the
   alternative (it is still what the curl API takes). Remove wording such as
   "not a form".
6. Gate: `npx vitest run src/tools/<slug> src/lib/fields.test.ts`, eslint and
   prettier on the meta. Optionally add a case to the tool's test asserting
   `parseFields(example.input, meta.fields, meta.fieldsFormat).extras` is empty
   for every example.

Behavior worth knowing: empty boxes are simply left out of the string (which
is what makes "solve for the missing one" work); a value is cleaned of whatever
would end its pair early (spaces in the space dialect, commas in the comma
dialect); the first real edit ends the "example" state like any other input.

## Generic shell: presentation hints a meta can set

All optional, all additive. None of them changes `run()`, the curl API, or the
URL fragment. They only tell `ToolShell.vue` how to lay the tool out.

### `visibleWhen` on any option: hide controls that do not apply

An option that only matters in one mode must not sit on screen in the others
with its condition written in parentheses in the label. Give it a rule:

    { kind: "number", id: "words", label: "Word count", default: 4,
      visibleWhen: { option: "mode", equals: "passphrase" } }

- Shape: `{ option, equals?, notEquals? }`, or an array of those that must ALL
  hold. `equals` / `notEquals` take one value or a list ("any of these").
- Values are compared as strings, so `equals: true` and `equals: "true"` both
  match a switch that is on, and `equals: 8` matches a number option holding 8.
- A hidden option keeps its value and is still passed to `run()`. Hiding is
  presentation only, so logic must not rely on a hidden option being reset.
- An option hidden behind another hidden option is hidden too.
- Once a label no longer needs its "(X mode)" suffix, remove the suffix.
- The evaluator is `src/lib/option-visibility.ts` (`isOptionVisible`,
  `visibleOptions`), pure and tested.

### `inputPlaceholder`: say what to type

The empty box falls back to a sentence chosen by `input` type ("Paste JSON
here, or drop a .json file"). Set `inputPlaceholder` when a concrete sample is
clearer: `"10.0.0.0/24 or 192.168.1.5 255.255.255.0"`, `"*/5 * * * *"`.

### `inputStyle: "line"`: one short token

For a tool whose input is a number, a date, a UUID, a CIDR, a dice expression.
The box is one line tall with no "Open file" button, and Enter runs the tool
instead of inserting a line break. If someone pastes several lines it grows
back into the full box by itself, so nothing is hidden. Ignored together with
`inputs`, `fields`, `inputOptional`, or a byte input.

### `regenerate`: the button under a no-input tool

Only read when `input` is `"none"`.

- unset or `true`: a "Regenerate" button that runs the tool again. Right for
  anything random.
- `false`: no button. Set this when the output is fully determined by the
  options (a calculator), because it already follows them live and a button
  that changes nothing reads as broken.
- `"manual"`: the output is random and precious or expensive (a key pair). An
  option edit does not replace it; the panel says "Options changed. Regenerate
  to apply them." and waits for the button.

### `outputStyle`: column aligned or drawn text

For a string output only. `"preformatted"` starts the block with wrapping off
so a table drawn with spaces scrolls sideways on a phone instead of losing its
alignment. `"art"` does the same and tightens the line height so block
characters meet (ASCII art, a QR code in half blocks). The shell also turns
wrapping off by itself when the text plainly looks aligned (`looksAligned` in
`src/lib/output-text.ts`), so the flag is for the cases that heuristic cannot
see. Prefer returning a `Record` over drawing a table with spaces.

### `primaryOutput`: the row the visitor came for

For a `Record` output. List the labels of the rows that are the answer (the
command, the converted value, the hash): `primaryOutput: ["Command"]`. They
move to the top and take the full width. Do not echo the visitor's own input
or options back as rows; output only derived values.

### Behavior the shell now guarantees (no meta needed)

- A quick-entry box (`inputOptional`) is never pre-filled with an example: the
  options above it are the live controls on first load. The open box offers
  "Load example", and says so while its text is overriding the options.
- When a mode option changes while the box still holds an untouched example,
  the shell switches to the example whose `opts` name the new mode, if the
  tool ships one. So give every mode of a mode-switching tool its own example
  with that mode in `opts`.
- Esc never wipes typed text on the first press inside a text field (it only
  steps focus out). Clearing is the visible Clear button or a second Esc, and
  either one shows "Input cleared." with Undo.
- A rejected run keeps the last good output on screen, dimmed, under the
  error. An exception that is not a `ToolError` is shown as "This input could
  not be processed." with the raw text in a small mono line, so catch library
  errors in `run()` and rethrow a `ToolError` with a real message and fix.
- A number option clamps what it passes to `run()` to `min` / `max` and says
  "The highest allowed value is N." under the box, so `run()` does not need to
  throw for a range the option spec already declares.

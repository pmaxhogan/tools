# CLAUDE.md — working on tools.maxhogan.dev

Read `PROJECT.md` first: it is the source of truth for rules, scope, and build
order. `DESIGN.md` governs all visual and copy decisions. `tool-matrix.csv` is
the plan for all 168 tools.

## The three binding documents

| Doc                         | Governs                                                                                                   |
| --------------------------- | --------------------------------------------------------------------------------------------------------- |
| `PROJECT.md`                | rules (server policy, data handling, SEO, architecture rule 27), phases, definition of done               |
| `DESIGN.md`                 | tokens, spacing, focus/motion, and the copy rules (NO em/en dashes in prose, exact privacy claim wording) |
| `.claude/tool-authoring.md` | the contract for a tool's logic layer (files, purity, tests, meta shape)                                  |

## Architecture

- `src/tools/<url-slug>/` — pure logic (`index.ts`), tests, `meta.ts`. Never
  imports Vue, never touches DOM/fetch/localStorage (eslint enforces this).
- `src/tools/registry.ts` — hand-maintained: eager meta imports, one per tool.
  `src/tools/loaders.ts` holds the lazy logic loaders keyed by URL slug, apart
  from the registry on purpose: client code that only needs to load one tool
  imports `loaders` from there, so the full meta list (page copy included)
  stays out of its chunk. A new tool is wired in both files plus, for a
  bespoke panel, `PanelHost.vue`. Only the orchestrator edits them in parallel
  work.
- `src/pages/[slug].astro` — one dynamic route renders every tool page from the
  registry. `src/layouts/ToolPage.astro` carries SEO metadata, JSON-LD, copy.
- `src/components/tool/ToolShell.vue` — the generic island: paste/drop/picker
  input, schema-driven options, output with copy buttons, URL-fragment state.
  Tools flagged "needs custom panel" get a bespoke island later; string and
  Record<string,string> outputs render generically. The shell is driven by
  optional meta fields documented at the end of `.claude/tool-authoring.md`:
  `inputs` (several named input panes, never a separator line in one box),
  `fields` (a labeled form over a `key=value` shorthand), `visibleWhen` on
  options and fields, `inputStyle`, `regenerate`, `outputStyle`,
  `primaryOutput`, `inputPlaceholder`. Reach for those before a bespoke panel.
- `worker/index.ts` — Cloudflare Worker: serves static assets plus the
  stateless `/api/<slug>` endpoints for tools whose meta declares `http`.
- Media tools (Phase 3): `src/lib/ffmpeg.ts` loads the self-hosted single
  thread ffmpeg.wasm core, which ships as two chunks under `public/ffmpeg/`
  (generated from node_modules by `scripts/prepare-ffmpeg.mjs`, gitignored,
  the Workers asset cap is 25 MiB per file). `MediaShell.vue` is the shared
  media panel; tool logic layers export pure ffmpeg arg builders that are
  unit tested, panels execute them via `runJob`. The engine downloads on
  first visit unless the connection is metered or Save-Data is on
  (`src/lib/connection.ts`).
- Service worker (`scripts/generate-sw.mjs`): precaches only the shell (about
  2 MB), then caches each page and chunk as it is visited, so offline means
  "what you have opened". Page navigations are network first. It never
  precaches everything: that was a 280 MB download for a first-time visitor.
- URL slugs are keyword-shaped for SEO (`qr-code-generator`); `matrixSlug`
  maps back to `tool-matrix.csv` when they differ.
- `training/qr-detector/` — the PyTorch pipeline (synthetic data, training,
  ONNX export, eval harness) behind the QR scanner's deep scan. Python via uv,
  not part of the site build; only its README, sources, and the committed
  `export/qr-detector.onnx` ship in git. `prepare-models.mjs` stages that ONNX
  to `/models/qr-detector/` (a `source: "file"` entry), zxing-wasm's reader
  wasm to `/models/zxing/`, and the scan cascade lives in `src/lib/qr-scan.ts`
  over the pure geometry in `src/tools/qr-code-scanner/detector.ts`.

## Commands

- `npm run test:changed` - the local test command. Runs only the tests that
  the import graph connects to a file differing from `origin/main`: unpushed
  commits, staged, unstaged, and untracked files all count. Arguments pass
  through (`npm run test:changed -- --project components`). "No test files
  found" with exit 0 means nothing you changed reaches a test, not a broken
  config. Working out what is affected takes about 5 seconds on its own, so
  the saving over the whole suite is mostly CPU (about a fifth), not
  wall-clock time. When the change is confined to one tool,
  `npx vitest run src/tools/<slug>` skips that step and finishes in under a
  second.
- `npm test` - the whole suite. CI runs it on every pull request and on main,
  so there is no need to run it locally before a commit or a push.
- `test:changed` cannot see a file a test reads from disk instead of importing
  (a fixture, a vector file, source scanned as text). Those paths are listed in
  `forceRerunTriggers` in `vitest.config.ts`, and a change to any of them runs
  the whole suite. See hard rule 8.
- `npm run build` — runs `scripts/build.mjs`: every `prepare-*.mjs` stager in
  parallel (disjoint public/ subtrees), then astro build, then
  `scripts/generate-sw.mjs` (service worker)
- `npm run lint` - `lint:eslint` (including the purity rules for `src/tools`),
  `lint:format` (`prettier --check .`), `lint:spelling` and `lint:prose`, one
  after another. A formatting failure is fixed with `npm run format`. eslint
  and Prettier both cache per file under `node_modules/.cache`, so a second
  run only looks at what changed.
- `npm run typecheck` - `typecheck:astro` (`astro check`) then `typecheck:vue`
  (`vue-tsc`). Both are needed: astro check covers `.astro` and `.ts` and
  silently skips `.vue`, which is most of the UI. Neither runs during
  `npm run build`, so this is the only thing that reads `tsconfig.json`'s
  strict settings.
- `npm run check` - what CI runs: every part of `lint` and `typecheck`, plus
  `test` and `build`, all at the same time (`scripts/check.mjs`). About 30
  seconds locally. CI sets `SKIP_NETWORK_PREPARE=1` for it; without that, the
  build step fetches the models and pyodide the first time, which is slow on
  a cold `.model-cache`. It reads the steps out of the `lint` and `typecheck`
  scripts, so a step added to either one is in CI with no second edit. A
  check that is not reachable from `lint`, `typecheck`, `test` or `build`
  does not run in CI.
- CI (`.github/workflows/ci.yml`) runs `npm run check` on every pull request
  and on main, in one job. It is what Dependabot's auto-merge waits on, and
  the place to read a failure. It does not hold the deploy back: Workers
  Builds starts on the same push and never waits for it.
- Deploy: push to main; the git-connected Cloudflare Worker "tools" builds and
  deploys automatically (`wrangler.jsonc` is the config). The gate is inside
  that build. Workers Builds runs `npm run build`, and when `scripts/build.mjs`
  sees `WORKERS_CI=1` it runs the whole of `npm run check` first, so a commit
  with a failing check fails the build and is never deployed. The live site
  stays on the last good commit. A red "Workers Builds: tools" check on a
  commit means exactly that; the log is in the Cloudflare dashboard.
- **Node 26.** `.nvmrc` pins it for local work, CI and Workers Builds, and
  `engines` says the same. astro 7.4.10 refuses anything older than 22.23.4,
  which is why the project moved off 22. Node 26 ships npm 11, so change
  dependencies with the project's own `npm`: there is no longer a separate
  npm version to regenerate the lockfile with. (The old rule was to use npm
  10.9.2 because the Node 22 build image needed `@emnapi/*` entries that an
  early npm 11 left out. The lockfile now installs cleanly under both.)

## Project skills

- `/new-tool <slug>` — implement one tool end to end from the matrix
- `/tool-batch <slugs...>` — parallel subagent fan-out for many tools, with the
  model-tiering policy (sonnet for simple, opus for tricky, orchestrator wires
  registry and reviews)
- `/tool-done [slug|all]` — audit against the definition of done
- `/tool-page-copy [slug|all]` — SEO copy rewrite under the DESIGN.md rules

## Hard rules most likely to be violated by accident

1. No em dashes or en dashes in any user-facing prose (DESIGN.md).
2. Never add a runtime third-party request (fonts, CDNs, analytics beacons).
3. Tool logic never goes inside a component (rule 27).
4. Shareable state goes in the URL fragment, never the query string;
   localStorage holds preferences only, never content.
5. Parallel tool agents never edit `registry.ts`, `loaders.ts`, `PanelHost.vue`
   or `package.json`.
6. The privacy claim is exactly "your files and inputs never leave your
   device"; never claim "zero network requests".
7. Do not hand-roll a byte formatter or a download. `src/lib/format.ts` and
   `src/lib/download.ts` own those. Both started as one panel's local helper
   and ended up copy-pasted into 22 and 23 files respectively, in variants
   that disagreed, so the same file reported a different size depending on
   which tool you opened. `format.ts` is pure, so tool logic may import it
   too; `download.ts` touches the DOM, so only components may.
8. A test that reads a file from disk (`readFileSync` on a fixture or vector
   file, or scanning a source file as text) is invisible to
   `npm run test:changed` unless that path matches `forceRerunTriggers` in
   `vitest.config.ts`. Put fixtures under `public/samples/` or `mc-pipeline/`,
   which are already listed, and nothing needs editing. Any other location
   needs a new entry in the same change, or the test is never selected when
   the file changes and the break only shows up in CI. Parallel tool agents do
   not edit `vitest.config.ts`: they report the path and the orchestrator adds
   it, the same as `registry.ts`.

<!-- stack:begin (managed by the stack plugin; edit via /stack:remember or by hand, keep the markers) -->

## Stack

- mode: deps.dependabot-mechanism=workflow-run
- exception: auth.web - tools.maxhogan.dev is not behind Cloudflare Access. Reason: it is a public site built for search traffic, with a public stateless curl API under /api. (2026-11-14)
- exception: style.ascii-only - No scripts/check-ascii.mjs. Reason: the tools here handle Unicode, so 411 tracked text files legitimately contain non-ASCII (test vectors, emoji, public/data); scripts/check-prose.mjs is the dash gate and runs in npm run lint. (2026-11-14)
- exception: test.coverage-ratchet - No coverage reporters and no ratchet. Reason: the repo ships by direct push so only Dependabot PRs could be gated, and CI is kept fast because it is the only gate before deploy. (2026-11-14)

<!-- stack:end -->

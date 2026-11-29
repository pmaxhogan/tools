/**
 * Generates dist/sw.js after `astro build`.
 *
 * Precaches the site SHELL only: the home page, the fonts, the icons, and the
 * JavaScript and CSS that the home page and every tool page load before any
 * tool specific code. Everything else is cached at runtime, the first time a
 * visitor actually opens it, so a tool works offline once it has been used.
 *
 * It used to precache every built page and every chunk under 2 MB. With ~290
 * pages that was a 280 MB download (932 URLs) fired at every first time
 * visitor from whichever page they landed on, which is the opposite of what
 * the site promises. Offline is now "what you have opened", not "everything".
 *
 * Runtime strategy:
 *  - HTML (real navigations AND the fetches Astro's ClientRouter makes for a
 *    view transition): network-first with cache fallback. The router's fetches
 *    are not `mode: navigate`, and they used to fall through to cache-first,
 *    which served the previous deploy's pages for as long as the old cache
 *    lived.
 *  - /_astro/* and /fonts/* are content-hashed or immutable: cache-first
 *  - other small same-origin files: stale-while-revalidate
 *  - engines, models, datasets, samples: never touched here (their own tool
 *    pages manage them), and /api/* is never cached (stateless server calls)
 *  - a "warm" message from a page that loaded before this worker controlled
 *    it, listing what that page already fetched, so the first visit is
 *    available offline too.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative, sep } from "node:path";

// SW_DIST points the generator at a build somewhere else (a scratch build used
// to test the worker without touching the real dist). Unset in the real build.
const dist =
  process.env.SW_DIST ??
  new URL("../dist/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const distRoot = join(dist, ".");

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** A shell chunk larger than this is a bundling mistake, not something to push at every visitor. */
const SHELL_CHUNK_MAX_BYTES = 400 * 1024;

/** Path prefixes whose files are large, on-demand payloads owned by their tool pages. */
const HEAVY_PREFIXES = [
  "/models/",
  "/tesseract/",
  "/pyodide/",
  "/ffmpeg/",
  "/wawoff2/",
  "/samples/",
  "/data/",
  "/og/",
];

/**
 * The /_astro/ files a page needs before any tool specific code: everything
 * its HTML names (stylesheets, scripts, island component and renderer URLs),
 * plus whatever those modules import STATICALLY. Dynamic imports are the lazy
 * boundary (a tool's logic, a bespoke panel), so they are not followed.
 */
function shellAssets(htmlFile) {
  const seen = new Set();
  if (!existsSync(htmlFile)) return seen;
  const queue = [...readFileSync(htmlFile, "utf8").matchAll(/\/_astro\/[A-Za-z0-9._@-]+/g)].map(
    (m) => m[0],
  );
  while (queue.length) {
    const url = queue.pop();
    if (seen.has(url)) continue;
    const file = join(dist, url);
    if (!existsSync(file) || statSync(file).size > SHELL_CHUNK_MAX_BYTES) continue;
    seen.add(url);
    if (!/\.m?js$/.test(url)) continue;
    const code = readFileSync(file, "utf8");
    // `import x from"./a.js"`, `import"./a.js"`, `export*from"./a.js"`.
    // `import("./a.js")` has a paren before the quote and is skipped on purpose.
    for (const m of code.matchAll(/(?:\bfrom|\bimport)\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      queue.push(posix.join(posix.dirname(url), m[1]));
    }
  }
  return seen;
}

const allFiles = walk(dist);
const toUrl = (f) => "/" + relative(dist, f).split(sep).join("/");

// One generic tool page stands in for all of them: they share one layout and
// one island host, and its tool specific chunks sit behind dynamic imports.
const shell = new Set([
  ...shellAssets(join(dist, "index.html")),
  ...shellAssets(join(dist, "json-formatter", "index.html")),
]);

/** Small root level files: icons, manifest, logo. Never HTML, never the worker itself. */
const rootStatics = allFiles
  .filter((f) => dirname(f) === distRoot)
  .map(toUrl)
  .filter((u) => /\.(png|svg|ico|webmanifest)$/.test(u));

const fonts = allFiles.map(toUrl).filter((u) => u.startsWith("/fonts/"));

const files = [...new Set(["/", ...shell, ...fonts, ...rootStatics])].toSorted();
const precacheBytes = files.reduce((sum, u) => {
  const f = u === "/" ? join(dist, "index.html") : join(dist, u);
  return sum + (existsSync(f) ? statSync(f).size : 0);
}, 0);

/** Every /_astro/ file in this build, so the worker can tell a dead chunk from a live one. */
const liveAssets = allFiles.map(toUrl).filter((u) => u.startsWith("/_astro/"));

const hash = createHash("sha256");
for (const f of files.toSorted()) hash.update(f);
// Content-derived version so unchanged deploys do not churn caches.
for (const f of allFiles.toSorted()) hash.update(readFileSync(f));
const version = hash.digest("hex").slice(0, 12);

const sw = `/* generated by scripts/generate-sw.mjs */
const VERSION = 'v-${version}';
const PRECACHE = ${JSON.stringify(files, null, 0)};

// Everything a visitor opens beyond the shell lands here. It outlives a
// deploy on purpose: a tool opened last week still works offline today, with
// the page and chunks it was opened with, until it is next opened online.
const RUNTIME = 'runtime-v1';
// Past this many entries, chunks no current page can reference are dropped.
const RUNTIME_PRUNE_AT = 600;
const LIVE_ASSETS = new Set(${JSON.stringify(liveAssets, null, 0)});
const HEAVY_PREFIXES = ${JSON.stringify(HEAVY_PREFIXES, null, 0)};

// Web Share Target (POST) parks the shared payload here for one read by the
// /share page. It is a temporary hand-off slot, never a persistent store, and
// it must survive activation, so it is kept out of the version-cache cleanup.
const SHARE_CACHE = 'share-target-inbox';
const SHARE_META_KEY = '/__share/meta';

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSION).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

async function pruneRuntime() {
  const cache = await caches.open(RUNTIME);
  const keys = await cache.keys();
  if (keys.length <= RUNTIME_PRUNE_AT) return;
  await Promise.all(
    keys
      .filter((req) => {
        const path = new URL(req.url).pathname;
        return path.startsWith('/_astro/') && !LIVE_ASSETS.has(path);
      })
      .map((req) => cache.delete(req))
  );
}

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== VERSION && k !== RUNTIME && k !== SHARE_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(pruneRuntime)
      .then(() => self.clients.claim())
  );
});

// Receive a share: stash the form data, then 303-redirect to /share so the
// page can read it back with a plain GET navigation. Bytes stay on the device;
// this cache is same-origin Cache Storage, never a network call.
async function handleShare(request) {
  try {
    const form = await request.formData();
    const cache = await caches.open(SHARE_CACHE);
    // Clear any stale payload from a previous, unread share.
    for (const key of await cache.keys()) await cache.delete(key);

    const files = form.getAll('files').filter((f) => typeof f !== 'string' && f);
    const fileMeta = [];
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      const key = '/__share/file-' + i;
      const type = file.type || 'application/octet-stream';
      await cache.put(
        new Request(key),
        new Response(file, { headers: { 'Content-Type': type } })
      );
      fileMeta.push({ key, name: file.name || 'shared-file', type, size: file.size });
    }

    const meta = {
      title: form.get('title') || '',
      text: form.get('text') || '',
      url: form.get('url') || '',
      files: fileMeta,
    };
    await cache.put(
      new Request(SHARE_META_KEY),
      new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } })
    );
  } catch (err) {
    // Even if stashing failed, still land the user on /share (empty state).
  }
  return Response.redirect('/share', 303);
}

function isHeavy(path) {
  return path.endsWith('.wasm') || HEAVY_PREFIXES.some((p) => path.startsWith(p));
}

function isHtml(request, url) {
  if (request.mode === 'navigate') return true;
  // Astro's ClientRouter fetches the next page with a plain fetch(): not a
  // navigation as far as the browser is concerned, and with no Accept header
  // to go by. Every page on this site is an extensionless path (/, /slug,
  // /category/slug) and every other file has an extension, so the path says it.
  if (request.destination !== '') return false;
  const last = url.pathname.split('/').pop();
  return !last.includes('.');
}

// Stores a response under the given key. The host answers /slug with a redirect to
// /slug/, and a response that followed a redirect cannot be replayed to a real
// navigation (the browser refuses it), so those are rebuilt as plain responses
// and filed under the final URL as well as the one that was asked for.
async function store(cache, key, response) {
  if (!response.redirected) return cache.put(key, response);
  const body = await response.blob();
  const init = { status: 200, headers: response.headers };
  await cache.put(key, new Response(body, init));
  await cache.put(response.url, new Response(body, init));
}

function put(request, response) {
  // Only whole, successful, same-origin answers: never a 404 page, a partial
  // range, or an opaque redirect.
  if (!response || response.status !== 200 || response.type !== 'basic') return;
  const copy = response.clone();
  caches.open(RUNTIME).then((c) => store(c, request, copy)).catch(() => {});
}

// A page may have been stored as /slug and asked for as /slug/, or the other
// way round, depending on whether a link or the address bar got there first.
async function cachedPage(request) {
  const path = new URL(request.url).pathname;
  const alt = path.endsWith('/') ? path.slice(0, -1) : path + '/';
  return (
    (await caches.match(request, { ignoreSearch: true })) ||
    (alt && (await caches.match(alt))) ||
    caches.match('/')
  );
}

function networkFirst(request) {
  return fetch(request)
    .then((res) => {
      put(request, res);
      return res;
    })
    .catch(() => cachedPage(request));
}

function cacheFirst(request) {
  return caches.match(request).then(
    (hit) =>
      hit ||
      fetch(request).then((res) => {
        put(request, res);
        return res;
      })
  );
}

function staleWhileRevalidate(request) {
  return caches.match(request).then((hit) => {
    const fresh = fetch(request).then((res) => {
      put(request, res);
      return res;
    });
    if (!hit) return fresh;
    fresh.catch(() => {});
    return hit;
  });
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname === '/share') {
    e.respondWith(handleShare(e.request));
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return;
  // Engines, models and datasets: their tool pages fetch and store them on
  // their own terms. A range request cannot be answered from a whole entry.
  if (isHeavy(url.pathname) || e.request.headers.has('range')) return;

  if (isHtml(e.request, url)) {
    e.respondWith(networkFirst(e.request));
    return;
  }
  if (url.pathname.startsWith('/_astro/') || url.pathname.startsWith('/fonts/')) {
    e.respondWith(cacheFirst(e.request));
    return;
  }
  e.respondWith(staleWhileRevalidate(e.request));
});

// A page that loaded before this worker took control fetched everything
// without it, so none of that is in a cache yet. The page sends the list of
// what it loaded and the worker stores it (mostly from the HTTP cache, so this
// is rarely a second download). Same-origin GETs only, heavy payloads skipped.
self.addEventListener('message', (e) => {
  const data = e.data;
  if (!data || data.type !== 'warm' || !Array.isArray(data.urls)) return;
  e.waitUntil(
    (async () => {
      const cache = await caches.open(RUNTIME);
      for (const raw of data.urls.slice(0, 200)) {
        let url;
        try {
          url = new URL(raw, location.origin);
        } catch (err) {
          continue;
        }
        if (url.origin !== location.origin) continue;
        if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js') continue;
        if (isHeavy(url.pathname)) continue;
        url.hash = '';
        if (await caches.match(url.href)) continue;
        try {
          const res = await fetch(url.href);
          if (res.status === 200 && res.type === 'basic') await store(cache, url.href, res);
        } catch (err) {
          // Offline or blocked: nothing to warm, and nothing to report.
        }
      }
    })()
  );
});
`;

writeFileSync(join(dist, "sw.js"), sw);
console.log(
  `sw.js generated: ${files.length} precached URLs (${(precacheBytes / 1024).toFixed(0)} KiB), version v-${version}`,
);

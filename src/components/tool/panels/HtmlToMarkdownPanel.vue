<script setup lang="ts">
/**
 * Bespoke panel for HTML to Markdown: HTML (or rich text pasted from a page)
 * on the left, Markdown on the right, live, with a rendered preview.
 *
 * `run()` in src/tools/html-to-markdown/index.ts does the conversion. Two
 * things here need the DOM and so live in the panel rather than the pure
 * layer: reading the `text/html` flavor off the clipboard on paste (the real
 * use case is "copy from a web page, get Markdown"), and sanitizing the
 * preview. The preview is rebuilt node by node from an allowlist, never
 * injected as parsed: scripts, event handlers, styles, and anything not on the
 * list are dropped, links keep only http, https, and mailto targets, and an
 * image becomes a text placeholder so the page never requests a third-party
 * URL on the visitor's behalf.
 */
import { computed, ref, watch } from "vue";
import { marked } from "marked";
import { ToolError, type ToolMeta } from "@/tools/types";
import { run, type ToMarkdownOpts } from "@/tools/html-to-markdown/index";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import CodePane from "../CodePane.vue";
import ErrorBanner from "../ErrorBanner.vue";
import OptionControl from "../OptionControl.vue";
import { useTransformState } from "../useTransformState";

const props = defineProps<{ meta: ToolMeta }>();

const output = ref("");
const error = ref<{ message: string; hint?: string } | null>(null);
const view = ref("markdown");
/** Set when the last paste was captured as rich HTML, so the page can say so. */
const richPasted = ref(false);
let pastedText = "";

const VIEWS = [
  { value: "markdown", label: "Markdown" },
  { value: "preview", label: "Preview" },
];

const { input, opts, exampleActive, clearExample, paused, convertNow } = useTransformState(
  props.meta,
  convert,
);

function convert(text: string, raw: Record<string, unknown>): void {
  if (!text.trim()) {
    output.value = "";
    error.value = null;
    return;
  }
  try {
    output.value = run(text, raw as ToMarkdownOpts);
    error.value = null;
  } catch (e) {
    output.value = "";
    const message = e instanceof Error ? e.message : String(e);
    error.value = e instanceof ToolError ? { message, hint: e.fix } : { message };
  }
}

/**
 * A paste that carries a rich flavor inserts that HTML instead of the flat
 * text the browser would put in a textarea. Pasting HTML source is left alone:
 * there the plain flavor already is the markup the visitor wants.
 */
function onPaste(event: ClipboardEvent): void {
  const data = event.clipboardData;
  if (!data) return;
  const html = data.getData("text/html");
  if (!html.trim()) return;
  const plain = data.getData("text/plain");
  if (/^\s*<[a-zA-Z!/]/.test(plain)) return;
  const el = event.target as HTMLTextAreaElement | null;
  if (!el) return;
  event.preventDefault();
  const start = el.selectionStart ?? input.value.length;
  const end = el.selectionEnd ?? start;
  input.value = input.value.slice(0, start) + html + input.value.slice(end);
  richPasted.value = true;
  pastedText = input.value;
}

// The note describes the text a rich paste left in the box, so it goes away
// as soon as the box holds anything else (typing, clearing, a loaded file).
watch(input, (value) => {
  if (richPasted.value && value !== pastedText) richPasted.value = false;
});

/* ---------------------------------------------------------------- */
/* preview                                                          */
/* ---------------------------------------------------------------- */

const ALLOWED = new Set([
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "UL",
  "OL",
  "LI",
  "BLOCKQUOTE",
  "PRE",
  "CODE",
  "EM",
  "STRONG",
  "DEL",
  "S",
  "A",
  "HR",
  "BR",
  "TABLE",
  "THEAD",
  "TBODY",
  "TR",
  "TH",
  "TD",
]);
/** Dropped with everything inside them, rather than unwrapped. */
const DROPPED = new Set([
  "SCRIPT",
  "STYLE",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "LINK",
  "META",
  "TEMPLATE",
  "NOSCRIPT",
  "SVG",
  "MATH",
  "FORM",
  "VIDEO",
  "AUDIO",
  "SOURCE",
]);
const SAFE_HREF = /^(https?:|mailto:|#)/i;

function copyNodes(from: Node, to: HTMLElement): void {
  for (const child of Array.from(from.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      to.appendChild(document.createTextNode(child.textContent ?? ""));
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as Element;
    const tag = el.tagName.toUpperCase();
    if (DROPPED.has(tag)) continue;
    if (tag === "IMG") {
      const span = document.createElement("span");
      span.className = "md-image";
      const alt = el.getAttribute("alt")?.trim();
      span.textContent = alt ? `[image: ${alt}]` : "[image]";
      to.appendChild(span);
      continue;
    }
    if (tag === "INPUT") {
      // A GFM task list checkbox, shown as text so it stays inert.
      to.appendChild(document.createTextNode(el.hasAttribute("checked") ? "[x] " : "[ ] "));
      continue;
    }
    if (!ALLOWED.has(tag)) {
      copyNodes(el, to);
      continue;
    }
    const clean = document.createElement(tag.toLowerCase());
    if (tag === "A") {
      const href = el.getAttribute("href") ?? "";
      if (SAFE_HREF.test(href.trim())) {
        clean.setAttribute("href", href.trim());
        clean.setAttribute("target", "_blank");
        clean.setAttribute("rel", "noopener noreferrer nofollow");
      }
    }
    copyNodes(el, clean);
    to.appendChild(clean);
  }
}

const previewHtml = computed(() => {
  if (view.value !== "preview" || !output.value) return "";
  const raw = marked.parse(output.value, { async: false, gfm: true });
  const parsed = new DOMParser().parseFromString(raw, "text/html");
  const holder = document.createElement("div");
  copyNodes(parsed.body, holder);
  return holder.innerHTML;
});
</script>

<template>
  <div class="flex flex-col gap-4 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <div v-if="meta.options?.length" class="flex flex-wrap items-end gap-x-5 gap-y-3">
      <div v-for="spec in meta.options" :key="spec.id">
        <OptionControl v-model="opts[spec.id]" :spec="spec" />
      </div>
    </div>

    <ErrorBanner
      v-if="paused"
      variant="info"
      title="Large input"
      message="Live conversion is paused for an input this large so typing stays responsive. Converting it can take a few seconds, and the page may not respond until it finishes. The result shown is from the earlier input."
    >
      <Button size="sm" @click="convertNow">Convert now</Button>
    </ErrorBanner>

    <div class="grid gap-4 lg:grid-cols-2">
      <div class="flex min-w-0 flex-col gap-1.5">
        <CodePane
          v-model="input"
          label="HTML or rich text"
          placeholder="Paste formatted text copied from a web page, Google Docs, or Word, paste HTML source, or drop an .html file..."
          accept=".html,.htm,.txt,text/html,text/*"
          wrap-default
          :example-active="exampleActive"
          @clear-example="clearExample"
          @paste="onPaste"
        />
        <p v-if="richPasted" class="text-xs text-muted-foreground" role="status">
          Rich text was pasted as its HTML, so headings, links, and tables carry across.
        </p>
      </div>

      <CodePane
        :model-value="output"
        label="Markdown"
        body-label="Markdown preview"
        readonly
        :stale="paused"
        wrap-default
        placeholder="The Markdown appears here."
        filename="converted.md"
        mime="text/markdown"
      >
        <template #actions>
          <Segmented v-model="view" :options="VIEWS" label="Result view" size="sm" />
        </template>
        <template v-if="view === 'preview'" #default>
          <!-- Built from an allowlist in copyNodes above, never raw marked output. -->
          <!-- eslint-disable-next-line vue/no-v-html -->
          <div v-if="previewHtml" class="md-preview" v-html="previewHtml" />
          <p v-else class="text-sm text-muted-foreground">Nothing to preview yet.</p>
        </template>
      </CodePane>
    </div>

    <ErrorBanner v-if="error" :message="error.message" :hint="error.hint" />
  </div>
</template>

<style scoped>
.md-preview {
  font-size: 15px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.md-preview :deep(h1),
.md-preview :deep(h2),
.md-preview :deep(h3),
.md-preview :deep(h4),
.md-preview :deep(h5),
.md-preview :deep(h6) {
  margin: 1em 0 0.4em;
  font-weight: 600;
  line-height: 1.3;
}
.md-preview :deep(h1) {
  font-size: 1.5em;
}
.md-preview :deep(h2) {
  font-size: 1.3em;
}
.md-preview :deep(h3) {
  font-size: 1.15em;
}
.md-preview :deep(:first-child) {
  margin-top: 0;
}
.md-preview :deep(p),
.md-preview :deep(ul),
.md-preview :deep(ol),
.md-preview :deep(blockquote),
.md-preview :deep(pre),
.md-preview :deep(table) {
  margin: 0 0 0.8em;
}
.md-preview :deep(ul) {
  list-style: disc;
  padding-left: 1.4em;
}
.md-preview :deep(ol) {
  list-style: decimal;
  padding-left: 1.4em;
}
.md-preview :deep(a) {
  color: var(--primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.md-preview :deep(blockquote) {
  border-left: 1px solid var(--input);
  padding-left: 0.9em;
  color: var(--muted-foreground);
}
.md-preview :deep(code) {
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.92em;
}
.md-preview :deep(pre) {
  overflow-x: auto;
  border-radius: 8px;
  background: var(--card);
  padding: 0.6em 0.8em;
}
.md-preview :deep(table) {
  display: block;
  max-width: 100%;
  overflow-x: auto;
  border-collapse: collapse;
}
.md-preview :deep(th),
.md-preview :deep(td) {
  border: 1px solid var(--border);
  padding: 0.3em 0.6em;
  text-align: left;
}
.md-preview :deep(hr) {
  margin: 1em 0;
  border: 0;
  border-top: 1px solid var(--border);
}
.md-preview :deep(.md-image) {
  color: var(--muted-foreground);
  font-style: italic;
}
</style>

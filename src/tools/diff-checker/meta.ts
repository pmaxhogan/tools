import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "diff-checker",
  icon: "GitCompare",
  matrixSlug: "diff",
  name: "Diff Checker",
  description:
    "Compare two texts side by side with highlighted changes, or as words, characters, and semantic JSON or YAML.",
  category: "Data",
  keywords: [
    "diff checker",
    "text compare",
    "compare two files online",
    "json diff",
    "yaml diff",
    "line diff tool",
    "word diff online",
    "compare text differences",
    "side by side diff",
    "online diff tool",
  ],
  searchTerms: [
    "text compare tool",
    "file compare online",
    "compare two strings",
    "patch viewer",
    "side by side diff",
    "inline diff",
    "merge conflict viewer",
    "string diff",
    "compare json objects",
    "compare yaml files",
    "diff tool",
    "compare text",
    "compare files",
    "unified diff generator",
    "create patch file",
    "diffchecker",
    "text difference",
    "whats changed",
    "git diff viewer",
  ],
  input: "text/plain",
  output: "text/plain",
  options: [
    {
      kind: "select",
      id: "mode",
      label: "Mode",
      default: "lines",
      options: [
        { value: "lines", label: "Lines", synonyms: ["line diff", "line by line"] },
        { value: "words", label: "Words", synonyms: ["word diff", "word by word"] },
        { value: "chars", label: "Characters", synonyms: ["character diff", "char diff"] },
        {
          value: "json",
          label: "JSON (semantic)",
          synonyms: ["json diff", "compare json objects", "structural json compare"],
        },
        {
          value: "yaml",
          label: "YAML (semantic)",
          synonyms: ["yaml diff", "compare yaml files", "structural yaml compare"],
        },
      ],
    },
    {
      kind: "boolean",
      id: "ignoreWhitespace",
      label: "Ignore whitespace (lines mode)",
      default: false,
    },
    {
      kind: "boolean",
      id: "ignoreBlankLines",
      label: "Ignore blank lines (lines mode)",
      default: false,
    },
    {
      kind: "boolean",
      id: "ignoreCase",
      label: "Ignore case",
      default: false,
    },
    {
      kind: "number",
      id: "context",
      label: "Context lines (lines mode)",
      default: 3,
      min: 0,
      max: 10,
    },
    {
      kind: "select",
      id: "format",
      label: "Output format (lines mode)",
      default: "text",
      options: [
        { value: "text", label: "Marked lines", synonyms: ["plain", "summary", "plus minus"] },
        {
          value: "unified",
          label: "Unified patch",
          synonyms: ["patch", "unified diff", "git diff", "diff -u"],
        },
      ],
    },
  ],
  examples: [
    {
      label: "Config file diff",
      input: `server_name api.example.com;
listen 443 ssl;
ssl_certificate /etc/ssl/certs/api.crt;
worker_processes 4;
keepalive_timeout 65;
=====
server_name api.example.com;
listen 443 ssl;
ssl_certificate /etc/ssl/certs/api-2024.crt;
worker_processes 8;
keepalive_timeout 65;
gzip on;`,
    },
    {
      label: "JSON semantic diff",
      input: `{"user":{"name":"Maria Alvarez","role":"editor","active":true},"lastLogin":"2024-01-10"}
=====
{"user":{"name":"Maria Alvarez","role":"admin","active":true},"lastLogin":"2024-03-02"}`,
      opts: { mode: "json" },
    },
  ],
  http: { method: "POST", contentType: "text/plain" },
  copy: {
    what: "Compares two pieces of text and shows exactly what changed. The original and the changed text each get their own box, and the result is a real diff: side by side or unified, with line numbers, tinted added and removed lines, highlights on the words or characters that changed inside a line, and long unchanged stretches folded away. Word and character modes mark insertions and deletions in flowing prose, and JSON or YAML mode parses both sides and reports differences by path instead of raw text noise.",
    how: "Paste, type, or drop a file into the Original box and the Changed box; the comparison updates as you type. Pick what to compare by, switch between the side by side and unified layouts, and use the ignore switches for whitespace, case, and blank lines. Step through changes with the arrow buttons or Alt plus Down and Up, then copy the result as a standard unified patch or download it as a .patch file.",
    why: "Most online diff tools upload both documents to a server, cap how much text you can paste, and put the useful views behind an account. This one runs entirely in your browser: your files and inputs never leave your device, there is no size cap beyond what your browser can hold, and the patch it produces is byte exact, so patch and git apply accept it.",
    faq: [
      {
        q: "Can I use the patch with git apply or patch?",
        a: "Yes. Copy patch and Download .patch produce a standard unified diff with the usual header lines, hunk headers, and the marker for a missing final newline. The patch is always exact: it records every changed line, including whitespace, case, and line ending changes, even when the ignore switches are hiding those in the view.",
      },
      {
        q: "What does semantic JSON or YAML mode mean?",
        a: "Instead of diffing raw text, it parses both sides and compares the resulting values by path. A key that just moved position or a value reformatted with different spacing is not reported as a change, only values that actually differ are.",
      },
      {
        q: "Is my text uploaded anywhere?",
        a: "No. Your files and inputs never leave your device. The comparison runs locally in your browser. A share link keeps short texts in the part of the address after the # sign, which browsers do not send to any server, and long texts are left out of the link entirely.",
      },
    ],
  },
};

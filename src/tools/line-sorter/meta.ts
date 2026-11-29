import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "line-sorter",
  icon: "ArrowDownAZ",
  matrixSlug: "lines",
  name: "Line Tools",
  description:
    "Sort, dedupe, filter, trim, number, shuffle, split and join lines of text, with every step combined on one page.",
  category: "Text",
  keywords: [
    "line sorter",
    "sort lines",
    "dedupe lines",
    "remove duplicate lines",
    "shuffle lines",
    "reverse lines",
    "natural sort",
    "alphabetize text",
  ],
  searchTerms: [
    "sort text lines",
    "unique lines",
    "remove blank lines",
    "randomize list order",
    "text list sorter",
    "sort by length",
    "de-duplicate list",
    "shuffle a list online",
    "sort words alphabetically",
    "remove duplicate lines online",
    "randomize order",
    "filter lines by regex",
    "number lines",
    "add prefix to each line",
    "lines to comma separated list",
    "find duplicate lines",
    "join lines",
    "split by comma",
  ],
  input: "text/plain",
  output: "text/plain",
  options: [
    {
      kind: "select",
      id: "operation",
      label: "Operation",
      default: "sort-az",
      options: [
        {
          value: "sort-az",
          label: "Sort A to Z",
          synonyms: ["alphabetize", "ascending", "alphabetical order", "a to z"],
        },
        {
          value: "sort-za",
          label: "Sort Z to A",
          synonyms: ["descending", "reverse alphabetical", "z to a"],
        },
        {
          value: "sort-natural",
          label: "Sort naturally (item2 before item10)",
          synonyms: ["natural sort", "numeric sort", "human sort", "version sort"],
        },
        {
          value: "sort-length",
          label: "Sort by length",
          synonyms: ["shortest to longest", "sort by size", "character count"],
        },
        {
          value: "dedupe",
          label: "Deduplicate (keep first)",
          synonyms: ["unique", "remove duplicates", "distinct lines", "de-duplicate"],
        },
        {
          value: "reverse",
          label: "Reverse order",
          synonyms: ["flip order", "invert lines", "bottom to top"],
        },
        {
          value: "shuffle",
          label: "Shuffle",
          synonyms: ["randomize", "random order", "mix up", "scramble"],
        },
      ],
    },
    { kind: "boolean", id: "caseInsensitive", label: "Case-insensitive", default: false },
    { kind: "boolean", id: "trim", label: "Trim each line", default: false },
    { kind: "boolean", id: "removeEmpty", label: "Remove empty lines", default: false },
    {
      kind: "text",
      id: "seed",
      label: "Shuffle seed (optional)",
      default: "",
      placeholder: "Leave blank for random",
    },
  ],
  examples: [
    {
      label: "Sort hostnames",
      input: "web-03.prod\napi-01.prod\ndb-02.prod\ncache-01.prod\napi-02.prod",
      opts: { operation: "sort-az" },
    },
    {
      label: "Dedupe a list",
      input: "banana\nApple\ncherry\napple\nBanana\ndate",
      opts: { operation: "dedupe", caseInsensitive: "true" },
    },
  ],
  http: { method: "POST", contentType: "text/plain" },
  copy: {
    what: "A workbench for lists of lines. Sort alphabetically, naturally (item2 before item10), by length, or shuffle; remove duplicates keeping the first or last copy, or show only the duplicated or only the unique lines; trim spaces, drop empty lines, filter by text or regular expression, add a prefix or suffix to every line, number the lines, and split or join on any delimiter. The steps combine, and they always apply in the same order shown on the page.",
    how: "Paste a list or drop a text file into the input box and the result appears beside it as you go. Turn on the steps you need: they are numbered in the order they run, and the active ones are highlighted. The line under the result reports how many lines went in and came out and how many each step removed. Copy or download the result, or send it back to the input to run another pass. For a repeatable shuffle, set a seed.",
    why: "Most line sorting sites do one operation per visit, so trimming, deduplicating and sorting a list means three round trips, often past ads. This one chains every step on a single page, adds natural sort, seeded shuffling, regex filtering and duplicate reports that others skip, and tells you what each step removed. It runs entirely in your browser: your files and inputs never leave your device.",
    faq: [
      {
        q: "What is natural sort and why does it matter?",
        a: 'Natural sort treats embedded numbers as numbers rather than characters, so "item2" sorts before "item10". Plain alphabetical order compares character by character and puts "item10" first. Use natural sort for file names, version numbers, and anything else with numbers inside the text.',
      },
      {
        q: "How do I remove duplicate lines but keep the original order?",
        a: "Set the Sort step to Keep order and the Duplicates step to Keep first. Each line then appears once, in the position of its first occurrence. Turn on Ignore case to treat Apple and apple as the same line, and Trim spaces so stray spaces do not hide a duplicate. The summary under the result shows how many duplicates were removed.",
      },
      {
        q: "Can I turn a column of lines into a comma separated list?",
        a: "Yes. Type a comma and a space into the Join with step and the result becomes a single line. To go the other way, type a comma into the Split on step and each item lands on its own line. Combine both with a prefix and suffix of a quote character to build a quoted list for SQL or code.",
      },
    ],
  },
};

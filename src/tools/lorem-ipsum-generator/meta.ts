import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "lorem-ipsum-generator",
  icon: "FileText",
  name: "Lorem Ipsum Generator",
  description:
    "Generate placeholder paragraphs, sentences, or words in classic Latin or plain English filler, as plain text, HTML, or Markdown.",
  category: "Text",
  keywords: [
    "lorem ipsum generator",
    "placeholder text generator",
    "dummy text generator",
    "filler text generator",
    "lorem ipsum paragraphs",
    "sample text generator",
    "fake text generator",
    "greeking text generator",
  ],
  searchTerms: [
    "lorem ipsum dolor sit amet",
    "placeholder paragraph generator",
    "html placeholder text",
    "markdown placeholder text",
    "english lorem ipsum alternative",
    "design mockup text",
    "wireframe filler text",
    "random word generator",
  ],
  input: "none",
  output: "text/plain",
  inputOptional: {
    label: "Seed (optional)",
    hint: "Leave blank for a fresh random result each time, or enter any text to make the output reproducible: sharing the link will regenerate the exact same text.",
  },
  options: [
    {
      kind: "select",
      id: "units",
      label: "Units",
      default: "paragraphs",
      ui: "segmented",
      options: [
        { value: "paragraphs", label: "Paragraphs", synonyms: ["paras"] },
        { value: "sentences", label: "Sentences", synonyms: [] },
        { value: "words", label: "Words", synonyms: [] },
        { value: "characters", label: "Characters", synonyms: ["chars", "letters", "length"] },
      ],
    },
    { kind: "number", id: "count", label: "Count", default: 5, min: 1, max: 100000, step: 1 },
    {
      kind: "select",
      id: "variant",
      label: "Variant",
      default: "classic",
      ui: "segmented",
      options: [
        { value: "classic", label: "Classic Latin", synonyms: ["traditional", "lorem ipsum"] },
        { value: "english", label: "Plain English", synonyms: ["business filler", "no latin"] },
      ],
    },
    {
      kind: "boolean",
      id: "startWithLorem",
      visibleWhen: { option: "variant", equals: "classic" },
      label: 'Start with "Lorem ipsum dolor sit amet"',
      default: true,
    },
    {
      kind: "select",
      id: "format",
      label: "Output format",
      default: "plain",
      options: [
        { value: "plain", label: "Plain text", synonyms: ["txt"] },
        { value: "html", label: "HTML (<p> tags)", synonyms: ["html paragraphs"] },
        { value: "html-list", label: "HTML list", synonyms: ["ul li", "bullets", "list items"] },
        {
          value: "html-headings",
          label: "HTML with headings",
          synonyms: ["h2", "sections", "article"],
        },
        { value: "markdown", label: "Markdown", synonyms: ["md"] },
      ],
    },
  ],
  examples: [
    { label: "Five classic paragraphs", opts: { units: "paragraphs", count: "5" } },
    {
      label: "Reproducible seeded text",
      input: "my-design-mockup",
      opts: { units: "paragraphs", count: "3" },
    },
  ],
  http: { method: "GET", contentType: "text/plain" },
  copy: {
    what: 'Generates placeholder text by the paragraph, sentence, word, or exact character count, in either the classic Latin Lorem Ipsum word bank or a plain English business-filler alternative for when Latin looks out of place. Output can start with the traditional "Lorem ipsum dolor sit amet" opener, and comes as plain text, Markdown, HTML paragraphs, an HTML list, or HTML sections with headings.',
    how: "Choose a unit and a count, pick a variant and an output format, and the text appears at once with its word and character counts. Press Regenerate for a different draw, then copy the text or download it. Type anything into the seed box to make the output reproducible: sharing the link regenerates the exact same text for anyone who opens it.",
    why: "Most lorem ipsum generators only do Latin, only output plain text, and give you a different result every time you reload, which breaks a shared link. This one adds a plain English variant, an exact character count for fields with a length limit, HTML and Markdown output, and an optional seed for reproducible results, with no ads: your files and inputs never leave your device.",
    faq: [
      {
        q: "How does the optional seed make the output reproducible?",
        a: "Typing text into the seed box feeds a deterministic pseudo-random generator, so the exact same seed with the exact same options always produces the exact same placeholder text. That means a shared link with a seed in it regenerates identically for everyone who opens it, unlike most generators that reroll randomly on every page load.",
      },
      {
        q: "Why offer a plain English variant instead of only Latin?",
        a: "Classic Lorem Ipsum reads as obvious gibberish to Latin speakers and can look unfinished in a client-facing mockup. The plain English variant uses generic business and product words instead of Latin, so a design review reads as plausible sample copy rather than an obviously fake placeholder.",
      },
      {
        q: "How exact is the character count?",
        a: "Exact. The Characters unit builds whole sentences until the length is covered and then cuts the text at the count you asked for, so 160 gives you 160 characters or one fewer when the cut lands on a space. That makes it useful for testing a meta description, a text message, or a database column with a hard limit.",
      },
    ],
  },
};

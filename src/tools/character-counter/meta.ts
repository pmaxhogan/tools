import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "character-counter",
  icon: "WholeWord",
  matrixSlug: "count",
  name: "Character Counter",
  description:
    "Live character, word, sentence, byte, and LLM token counts, with limit meters for SMS, posts, and meta tags and a most used words table.",
  category: "Text",
  keywords: [
    "character counter",
    "word counter",
    "token counter",
    "gpt token counter",
    "grapheme counter",
    "utf-8 byte counter",
    "sentence counter",
    "letter count",
    "sms character counter",
    "reading time calculator",
  ],
  searchTerms: [
    "word count tool",
    "letter counter",
    "text length checker",
    "essay word counter",
    "twitter character limit",
    "sms character count",
    "unicode grapheme counter",
    "string length checker",
    "paragraph counter",
    "line counter",
    "text statistics",
    "sms segment calculator",
    "gsm 7 character check",
    "meta description length checker",
    "title tag length",
    "word frequency counter",
    "keyword density",
    "speaking time calculator",
    "count selected text",
  ],
  input: "text/plain",
  output: "application/json",
  options: [
    {
      kind: "select",
      id: "encoding",
      label: "Token encoding",
      default: "o200k_base",
      options: [
        {
          value: "o200k_base",
          label: "GPT-4o / GPT-4.1 / o-series",
          synonyms: ["gpt-4o", "gpt-4.1", "o1", "o3", "newest tokenizer"],
        },
        {
          value: "cl100k_base",
          label: "GPT-3.5 / GPT-4",
          synonyms: ["gpt-3.5", "gpt-4", "chatgpt", "older tokenizer"],
        },
      ],
    },
  ],
  examples: [
    {
      label: "Paragraph with emoji",
      input:
        "Please review the attached invoice before Friday's call. The whole team, including the new hires, will be on the line: 👨‍👩‍👧‍👦",
      opts: { encoding: "o200k_base" },
    },
  ],
  copy: {
    what: "Counts characters, words, sentences, paragraphs, lines, bytes, and LLM tokens as you type, and shows reading and speaking time. Limit meters track a meta title, a meta description, a 280 character post, an SMS (with GSM-7 or UCS-2 detection and the number of message parts), and any limit of your own. A character type breakdown and a most used words table sit underneath.",
    how: "Type or paste text into the editor, or open a text file. Every count updates as you type; select part of the text and the counts switch to just the selection. Set your own limit in characters or words, and when a limit is exceeded use the link under its meter to see exactly where the text gets cut. Switch the token encoding to match the model you are budgeting for.",
    why: "Most character counters only report JavaScript string length, which splits emoji and accented text into the wrong number of characters, guesses at SMS length, and cannot tell you the token count a model will actually see. This one counts grapheme clusters correctly, works out real SMS segments, and runs the real GPT tokenizer locally, with no ads and no length cap, and your files and inputs never leave your device.",
    faq: [
      {
        q: "Why does an emoji count as one character here but more elsewhere?",
        a: "This tool counts grapheme clusters (what a person sees as one character) using Intl.Segmenter, so a family emoji or a flag built from multiple code points counts as one character. Tools that use plain string length count each underlying UTF-16 code unit instead, which can report five or more for a single emoji. The code point, UTF-16, and UTF-8 figures are all shown too, for the cases where a system limits those instead.",
      },
      {
        q: "How many characters fit in one SMS?",
        a: "160 when every character is in the GSM-7 alphabet, and 153 per part once the message is split. A few characters such as the euro sign and square brackets cost two. One character outside that alphabet, most often an emoji or a curly quote, switches the whole message to UCS-2, which holds 70 characters, or 67 per part. The SMS meter names the characters that forced the switch.",
      },
      {
        q: "What is a token, and why is the count different from the word count?",
        a: "A token is the unit an LLM actually processes, roughly three to four characters of English text on average, and it rarely lines up with word boundaries. The token count here uses the real GPT tokenizer (o200k_base or cl100k_base, matching the model you pick) so it matches what the model bills and limits, not an approximation. It is computed locally in your browser.",
      },
    ],
  },
};

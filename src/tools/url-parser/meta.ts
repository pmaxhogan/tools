import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "url-parser",
  icon: "Link",
  matrixSlug: "url",
  name: "URL Parser",
  description:
    "Split a URL into editable parts, edit the query string as a table, strip tracking parameters, and copy the rebuilt URL, curl, or JSON.",
  category: "Network",
  keywords: [
    "url parser",
    "parse url",
    "query string parser",
    "url breakdown",
    "query params",
    "url decoder",
    "url editor",
    "remove utm parameters",
  ],
  searchTerms: [
    "split url into parts",
    "url component breakdown",
    "query string decoder",
    "url query editor",
    "percent encoding decoder",
    "url fragment parser",
    "inspect url",
    "url structure analyzer",
    "phishing url detector",
    "decode url parameters",
    "url breakdown tool",
    "what does this link do",
    "utm parameter reader",
    "strip tracking parameters",
    "remove fbclid",
    "clean url",
    "query string editor",
    "url builder",
    "url to curl",
    "punycode host",
    "batch url parser",
  ],
  input: "text/plain",
  output: "application/json",
  examples: [
    {
      label: "Ecommerce search URL",
      input:
        "https://shop.example.com/products/search?q=running+shoes&size=10&size=11&ref=newsletter#reviews",
    },
  ],
  http: { method: "GET", contentType: "application/json" },
  copy: {
    what: "A two-way URL editor. Paste a URL and it is split into scheme, username and password, host, port, path segments, every query parameter, and fragment, each in its own editable field, with percent-encoding decoded for reading. Change any field and the full URL is rebuilt as you type. It also flags problems such as broken percent escapes, raw spaces, double encoding, punycode hosts, and credentials hidden before the host.",
    how: "Paste a URL into the top box, or a bare domain and https:// is assumed. Edit any part below it, or work on the query as a table: change keys and values, add, remove, reorder, sort, and strip tracking parameters such as utm_source, fbclid, and gclid in one click. A value that is itself a URL, JSON, or base64 text is decoded in place. Copy the result as a plain URL, a curl command, a JavaScript snippet, or JSON, or switch to Batch to parse a list of URLs into a table.",
    why: "Most URL parser sites only print the pieces, are cluttered with ads, or send what you paste to a server. This one lets you edit the pieces and get a working URL back, keeps untouched parts byte for byte so nothing is silently re-encoded, shows exactly which tracking parameters it removes, and runs entirely in your browser, so your files and inputs never leave your device.",
    faq: [
      {
        q: "How do I remove tracking parameters like utm_source and fbclid from a URL?",
        a: "Paste the URL and press Remove tracking above the query table. It drops every key that starts with utm_ plus a fixed list of click identifiers such as fbclid, gclid, msclkid, and mc_eid, and tells you which ones it removed. The full list is shown under the table, and Batch mode cleans a whole list of URLs at once.",
      },
      {
        q: "Does editing a query parameter change how the rest of the URL is encoded?",
        a: "No. Only the key or value you edit is re-encoded. Every part you leave alone is written back exactly as you pasted it, including plus signs for spaces and lowercase or uppercase percent escapes, and repeated keys stay in their original order.",
      },
      {
        q: "Why does it warn about some URLs?",
        a: "A user:pass@host pattern before the host is a common phishing trick to disguise the real destination, so the tool names the actual host. It also flags a percent sign that is not a valid escape, raw spaces, double encoded values, and internationalized hosts, showing both the punycode and the readable form.",
      },
    ],
  },
};

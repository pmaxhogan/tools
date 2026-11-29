import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "json-formatter",
  icon: "Braces",
  matrixSlug: "json-tools",
  name: "JSON Formatter and Validator",
  description:
    "Format, minify, validate and repair JSON with exact error positions, a searchable tree view and key sorting. Also decodes JWTs, base64 and URL encoding.",
  category: "Data",
  keywords: [
    "json formatter",
    "json beautifier",
    "json validator",
    "minify json",
    "json viewer",
    "json repair",
    "jwt decoder",
    "base64 decode",
  ],
  searchTerms: [
    "json pretty print",
    "json prettify",
    "json linter",
    "json syntax checker",
    "json lint",
    "fix broken json",
    "json tree viewer",
    "json explorer",
    "sort json keys",
    "json escape unescape",
    "stringify json",
    "trailing comma json",
    "single quotes to json",
    "python dict to json",
    "json5 to json",
    "jsonc to json",
    "json with comments",
    "jwt.io alternative",
    "decode jwt token",
    "base64 to text",
    "text to base64",
    "base64 encode",
    "url encode decode",
    "urlencode urldecode",
    "bearer token decoder",
  ],
  input: "text/plain",
  output: "text/plain",
  options: [
    {
      kind: "select",
      id: "mode",
      label: "Mode",
      default: "format",
      groups: [
        {
          label: "JSON",
          synonyms: ["json", "javascript object notation"],
          options: [
            {
              value: "format",
              label: "Format JSON",
              synonyms: ["pretty print", "beautify", "indent json"],
            },
            {
              value: "minify",
              label: "Minify JSON",
              synonyms: ["compact", "strip whitespace", "shrink"],
            },
            {
              value: "validate",
              label: "Validate JSON",
              synonyms: ["check syntax", "lint", "is valid json"],
            },
            {
              value: "repair",
              label: "Repair JSON",
              synonyms: ["fix json", "json5", "trailing comma", "single quotes", "python dict"],
            },
            {
              value: "json-escape",
              label: "Escape as JSON string",
              synonyms: ["stringify", "escape quotes", "json string literal"],
            },
            {
              value: "json-unescape",
              label: "Unescape JSON string",
              synonyms: ["unstringify", "unescape quotes", "remove backslashes"],
            },
          ],
        },
        {
          label: "JWT",
          synonyms: ["json web token", "bearer token", "jwt.io"],
          options: [
            {
              value: "jwt-decode",
              label: "Decode JWT",
              synonyms: ["jwt decoder", "parse token", "read claims"],
            },
          ],
        },
        {
          label: "Base64",
          synonyms: ["base 64", "b64"],
          options: [
            {
              value: "base64-encode",
              label: "Base64 encode",
              synonyms: ["text to base64", "encode base64"],
            },
            {
              value: "base64-decode",
              label: "Base64 decode",
              synonyms: ["base64 to text", "decode base64"],
            },
          ],
        },
        {
          label: "URL",
          synonyms: ["percent encoding", "uri", "query string"],
          options: [
            {
              value: "url-encode",
              label: "URL encode",
              synonyms: ["urlencode", "percent encode", "escape url"],
            },
            {
              value: "url-decode",
              label: "URL decode",
              synonyms: ["urldecode", "percent decode", "unescape url"],
            },
          ],
        },
      ],
    },
    {
      kind: "select",
      id: "indent",
      label: "Indent",
      default: "2",
      options: [
        { value: "2", label: "2 spaces", synonyms: ["two spaces", "narrow indent"] },
        { value: "4", label: "4 spaces", synonyms: ["four spaces", "wide indent"] },
        { value: "tab", label: "Tab", synonyms: ["tab character", "tabs"] },
      ],
    },
    { kind: "boolean", id: "sortKeys", label: "Sort keys", default: false },
  ],
  examples: [
    {
      label: "Minified invoice JSON",
      input:
        '{"invoice":"INV-2024-0417","customer":{"name":"Riverbend Coffee Roasters","email":"accounts@riverbendroasters.example"},"items":[{"sku":"GRN-ETH-5K","qty":4,"unitPrice":91.5}],"total":1246.23,"paid":false}',
      opts: { mode: "format", indent: "2" },
    },
    {
      label: "Base64 to decode",
      input: "SGVsbG8gZnJvbSB0aGUgY2xpcGJvYXJkLg==",
      opts: { mode: "base64-decode" },
    },
  ],
  http: { method: "POST", contentType: "text/plain" },
  copy: {
    what: "A JSON workbench: paste or drop a document and it is formatted, minified or validated as you type, with the result shown as highlighted code or as a collapsible tree you can search. When the JSON is broken, the error names the exact line and column, shows the offending line with a caret under the problem, and says what is wrong in plain words (a trailing comma, single quotes, an unquoted key, a bracket that was never closed) instead of an engine message. Repair fixes the common kinds of almost-JSON in one click, including comments, Python True and None, curly quotes and truncated documents, and lists every change it made. The same box also decodes a JWT, converts base64 and URL encoding, and escapes or unescapes a JSON string.",
    how: "Paste JSON into the input, drop a file on it, or use Open file. Pick Format or Minify, choose 2 spaces, 4 spaces or tabs, and turn on Sort keys if you want every object in alphabetical order. Switch the output to Tree to collapse and expand nodes, search keys and values, and copy any value or its JSONPath. If the document has an error, press Go to error to jump to it in the input, or Repair to fix it. Copy the result or download it as a .json file; press Ctrl+Enter to replace the input with the formatted output.",
    why: 'Most JSON formatter sites report "Unexpected token" with no position, choke on a large file, and wrap the page in ads; several send what you paste to a server. A JSON payload or a JWT often holds live credentials, so that is a real leak. Here everything runs in your browser and your files and inputs never leave your device. There is no size cap, a multi megabyte document stays responsive because only the rows on screen are drawn, and the page keeps working offline after the first load.',
    faq: [
      {
        q: "How do I find the error in invalid JSON?",
        a: "Paste it in. The error panel shows the line and column, the offending line with a caret under the exact character, and a plain explanation such as a trailing comma before a closing brace or a missing comma between two values. Go to error selects that character in the input. If the problem is one of the common ones, Repair fixes it and tells you what it changed.",
      },
      {
        q: "What can Repair fix, and is it safe?",
        a: "It handles trailing, doubled and missing commas, single quoted or curly quoted strings, unquoted keys, comments, Python and JavaScript literals such as True, None, undefined and NaN, numbers like .5 or 0x1F, raw line breaks inside strings, Markdown code fences, several documents in a row, and brackets left unclosed by a cut off copy. It reads the text into a value and writes that value back out, so the result is always valid JSON, and it lists every change with a count and offers Undo. It is a best guess at what you meant, so check the list before you rely on the result.",
      },
      {
        q: "Is it safe to paste a real JWT or API response here?",
        a: "The formatting and decoding happen entirely in your browser and nothing is uploaded, so it is far safer than a server side tool. A JWT is still a live credential, so treat the screen you paste it on with the same care as a password. JWT mode decodes the header and payload and labels the signature as unverified: checking a signature needs the secret or public key, which should not be pasted into a web page.",
      },
    ],
  },
};

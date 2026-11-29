import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "case-converter",
  icon: "CaseSensitive",
  matrixSlug: "case",
  name: "Case Converter",
  description:
    "Convert text into camelCase, snake_case, kebab-case, Title Case, UPPERCASE and a dozen more cases at once, with a copy button on each.",
  category: "Text",
  keywords: [
    "case converter",
    "camel case converter",
    "snake case converter",
    "kebab case converter",
    "title case converter",
    "text to slug",
    "url slug generator",
    "string case converter",
  ],
  searchTerms: [
    "camelcase converter",
    "pascalcase converter",
    "snake_case converter",
    "kebab-case converter",
    "screaming snake case",
    "slugify",
    "identifier case converter",
    "variable name converter",
    "string case changer",
    "sentence case converter",
    "toggle case",
    "train case",
    "dot case",
    "constant case",
    "capitalize each word",
    "alternating case",
    "inverse case",
    "uppercase to lowercase",
  ],
  input: "text/plain",
  output: "application/json",
  examples: [{ label: "Acronym heavy identifier", input: "parseHTMLDocumentFromXMLString" }],
  http: { method: "GET", contentType: "application/json" },
  copy: {
    what: "Converts text into every common case at once, live as you type. Identifier cases rebuild the text from its words: camelCase, PascalCase, snake_case, SCREAMING_SNAKE_CASE, kebab-case, Train-Case, COBOL-CASE, dot.case, path/case, flatcase and a URL slug. Text cases keep your punctuation and spacing: Title Case with real small-word rules, Sentence case, Capitalized Words, lowercase, UPPERCASE, alternating and inverse. It splits words on spaces, underscores, hyphens and camelCase boundaries, including acronym runs such as parseHTMLDocument, and shows you the words it found.",
    how: "Type or paste a phrase, an identifier, or a list with one name per line. Every case appears below with its own copy button, and the arrow on a row sends that result back up as the new input so you can chain conversions. Choose whether acronyms stay capitalized in camelCase and PascalCase (parseHTTPResponse) or follow the usual style guide form (parseHttpResponse), whether numbers split from letters, and whether each line converts on its own.",
    why: "Most case converters handle one format at a time, flatten punctuation when all you wanted was Title Case, and quietly mangle acronyms. This one shows eighteen cases side by side, keeps prose intact in the text cases, lets you decide how acronyms and digits are treated instead of guessing, and folds accented letters to plain ASCII in the URL slug. It has no ads and no limits, and your files and inputs never leave your device.",
    faq: [
      {
        q: "How does it handle acronyms like HTTP or XML?",
        a: 'An acronym run is detected as one word, so "parseHTTPResponse" splits into parse, HTTP and Response rather than single letters. By default camelCase and PascalCase then write it as Http, which is what most style guides ask for. Switch the acronym option to HTTP to keep it capitalized. The words the tool found are listed under the input, so the split is never a surprise.',
      },
      {
        q: "Does Title Case capitalize every word?",
        a: 'No. Small words such as "a", "the", "of", "in", "and" and "to" stay lowercase unless they are the first or last word, matching standard title style. A word already written in capitals inside mixed case text, such as NASA, is left alone. If you do want every word capitalized, use the Capitalized Words row instead.',
      },
      {
        q: "Can I convert a whole list of names at once?",
        a: "Yes. Put one name per line and each line converts independently, so the results stay lined up with the input and can be copied as a block. Turn off the per line option to treat the whole input as a single phrase, which joins every line into one identifier.",
      },
    ],
  },
};

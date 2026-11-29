import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "data-format-converter",
  icon: "ArrowRightLeft",
  matrixSlug: "data-convert",
  name: "Data Format Converter",
  description:
    "Convert data between CSV, JSON, YAML, and TOML in any direction, auto detecting the source format from what you paste.",
  category: "Data",
  keywords: [
    "csv to json",
    "json to yaml",
    "yaml to toml",
    "toml to json",
    "json to csv",
    "convert csv to yaml online",
    "data format converter",
  ],
  searchTerms: [
    "json to yaml converter",
    "yaml to json converter",
    "toml to yaml",
    "csv to yaml",
    "json to toml",
    "yaml to csv",
    "config format converter",
    "serialization format converter",
    "structured data converter",
    "yml to json",
    "json to yml",
    "toml to json",
    "csv to json",
  ],
  input: "text/plain",
  output: "text/plain",
  options: [
    {
      kind: "select",
      id: "from",
      label: "From",
      default: "auto",
      options: [
        {
          value: "auto",
          label: "Auto detect",
          synonyms: ["automatic", "guess format", "detect format"],
        },
        { value: "csv", label: "CSV", synonyms: ["comma separated values", "spreadsheet"] },
        {
          value: "json",
          label: "JSON",
          synonyms: ["javascript object notation", "json object"],
        },
        { value: "yaml", label: "YAML", synonyms: ["yml", "yaml ain't markup language"] },
        {
          value: "toml",
          label: "TOML",
          synonyms: ["toml config", "tom's obvious minimal language"],
        },
      ],
    },
    {
      kind: "select",
      id: "to",
      label: "To",
      default: "json",
      options: [
        {
          value: "json",
          label: "JSON",
          synonyms: ["javascript object notation", "json object"],
        },
        { value: "csv", label: "CSV", synonyms: ["comma separated values", "spreadsheet"] },
        { value: "yaml", label: "YAML", synonyms: ["yml", "yaml ain't markup language"] },
        {
          value: "toml",
          label: "TOML",
          synonyms: ["toml config", "tom's obvious minimal language"],
        },
      ],
    },
    {
      kind: "number",
      id: "indent",
      label: "Indent",
      default: 2,
      min: 0,
      max: 8,
      step: 1,
    },
    {
      kind: "boolean",
      id: "csvHeader",
      label: "First CSV row is a header",
      default: true,
    },
    {
      kind: "boolean",
      id: "sortKeys",
      label: "Sort keys",
      default: false,
    },
  ],
  examples: [
    {
      label: "CSV to JSON",
      input: `id,name,department,salary,active
1,Grace Hopper,Engineering,98000,true
2,Ada Lovelace,Research,105000,true
3,Alan Turing,Engineering,102500,false`,
    },
    {
      label: "YAML to TOML",
      input: `service: api-gateway
port: 8080
replicas: 3
env:
  region: us-east-1
  debug: false`,
      opts: { to: "toml" },
    },
  ],
  http: { method: "POST", contentType: "text/plain" },
  copy: {
    what: "Converts data between CSV, JSON, YAML and TOML in all twelve directions, live, with the source on the left and the result on the right. Paste any of the four and it works out which one you gave it, or pick the source format yourself. CSV parsing types its values, so 30 becomes a number and true becomes a boolean instead of a quoted string, and the delimiter is sniffed so tab separated and semicolon separated files work too. When the source does not parse, the offending line is marked, and anything a conversion cannot carry across (comments, TOML dates, nulls, nested CSV cells) is listed under the result.",
    how: 'Paste your data into the left pane or drop a file on it, leave "From" on auto detect, and choose the target format. The detected format is shown next to the picker. Set the indent to control the width of pretty printed JSON and YAML, or set it to 0 to minify JSON, and turn on Sort keys for a stable key order. Turn off the CSV header switch when your file starts straight in on the data, and the columns are named col1, col2 and so on instead. Swap makes the result the new source so you can convert it back or onward, and Download saves it with the right extension.',
    why: "Most converters online handle exactly one pair, which means bookmarking four sites, and they pay for themselves by pushing your file through an upload box surrounded by ads. This one does every direction on one page, and it is honest about the lossy corners: nested data going to CSV is flattened rather than quietly mangled, keys that TOML cannot hold are listed in a comment rather than silently dropped, and a note under the result says what did not survive the trip. Your files and inputs never leave your device.",
    faq: [
      {
        q: "How does auto detect decide which format I pasted?",
        a: "It tries them in order of strictness. Strict JSON first, since every valid JSON document is also valid YAML. Then TOML, but only if the text has a key = value line or a [section] header, because a TOML parser will otherwise accept fragments you meant as something else. Then YAML, rejecting the result if it came back as one plain string, which is what happens when you feed a YAML parser ordinary prose. Then CSV, which needs a consistent delimiter on every line. If none of that fits, you get an error asking you to pick the source format instead of a wrong guess.",
      },
      {
        q: "What happens to nested JSON when I convert it to CSV?",
        a: 'CSV is flat, so one level of nesting is flattened into dotted column names: an object at "user" holding "name" becomes the column "user.name". Anything deeper than that, and any array value, is written into the cell as inline JSON so nothing is lost, even though it is no longer split across columns. Arrays of scalars or mixed values have no table shape at all, so those raise an error suggesting JSON or YAML instead of producing a misleading file.',
      },
      {
        q: "Is my data uploaded anywhere?",
        a: "No. The conversion runs entirely in your browser, so your files and inputs never leave your device, and the page keeps working with no connection at all after the first load.",
      },
    ],
  },
};

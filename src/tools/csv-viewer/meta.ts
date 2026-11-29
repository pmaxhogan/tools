import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "csv-viewer",
  icon: "Table2",
  matrixSlug: "csv",
  name: "CSV Viewer",
  description:
    "Open CSV and TSV files as a sortable, filterable table with column stats and clean exports.",
  category: "Data",
  keywords: [
    "csv viewer online",
    "open csv without excel",
    "tsv viewer",
    "sort csv online",
    "filter csv",
    "csv to json",
    "view large csv file",
    "csv to markdown table",
  ],
  searchTerms: [
    "excel alternative online",
    "spreadsheet viewer",
    "tsv opener",
    "csv to table",
    "csv reader online",
    "view csv without excel",
    "tabular data viewer",
    "delimited file viewer",
    "csv grid",
    "csv column statistics",
    "semicolon csv",
    "pipe delimited file",
    "csv to tsv",
    "big csv file opener",
    "search csv",
  ],
  input: "text/csv",
  output: "text/plain",
  options: [
    { kind: "boolean", id: "header", label: "First row is a header", default: true },
    {
      kind: "text",
      id: "sort",
      label: "Sort by",
      default: "",
      placeholder: "column name or -column for descending",
    },
    {
      kind: "text",
      id: "filter",
      label: "Filter",
      default: "",
      placeholder: "e.g. status=active or price>100",
    },
    {
      kind: "select",
      id: "view",
      label: "View",
      default: "table",
      options: [
        { value: "table", label: "Table", synonyms: ["grid view", "spreadsheet view"] },
        {
          value: "stats",
          label: "Column stats",
          synonyms: ["statistics", "summary", "column summary"],
        },
        { value: "json", label: "JSON", synonyms: ["json array", "convert to json"] },
        { value: "csv", label: "CSV", synonyms: ["comma separated", "raw csv", "cleaned csv"] },
      ],
    },
    { kind: "number", id: "limit", label: "Row limit", default: 100, min: 1, max: 1000 },
  ],
  examples: [
    {
      label: "Wholesale orders",
      input: `order_id,date,customer,region,product,quantity,unit_price,status
1001,2024-03-04,Riverbend Roasters,Southeast,Ethiopia Guji,4,91.50,shipped
1002,2024-03-05,Nine Mile Coffee,Northeast,Colombia Huila,6,78.25,shipped
1003,2024-03-07,Harborlight Cafe,Northeast,Kenya Nyeri,2,104.00,pending
1004,2024-03-11,Sunset Provisions,West,Brazil Cerrado,12,61.75,shipped
1005,2024-03-12,Riverbend Roasters,Southeast,Kraft bags 12 oz,2,64.00,shipped
1006,2024-03-15,Cedar Street Bakery,Midwest,Guatemala Antigua,3,86.40,canceled
1007,2024-03-18,Nine Mile Coffee,Northeast,Ethiopia Guji,5,91.50,pending
1008,2024-03-21,Trailhead Outfitters,West,Sumatra Mandheling,8,72.10,shipped`,
      opts: { header: "true", view: "table", limit: "100" },
    },
  ],
  http: { method: "POST", contentType: "text/plain" },
  copy: {
    what: "Opens CSV and TSV data as a real table in the browser: a scrolling grid with a sticky header and row numbers that stays smooth on files with hundreds of thousands of rows. The delimiter, quote character, header row and byte order mark are detected for you, with one-click overrides when the guess is wrong. Sort by any column, search every cell, filter column by column, hide columns you do not need, check per-column statistics, and export exactly what you see as CSV, TSV, JSON or a Markdown table.",
    how: "Paste your data or drop a .csv or .tsv file onto the input. Click a column heading to sort it, again to reverse, and a third time to return to the file order. Use the search box to highlight matching cells, or open Filters and type into the box under a heading: plain text matches cells that contain it, and =paid, !=paid, >100 or <=2024-06-30 match exactly or by order. Click any cell to copy its full value, then pick an export format and copy or download the rows and columns currently shown.",
    why: "Spreadsheet apps mangle leading zeros and rewrite dates the moment you open a file, and the CSV sites that promise a quick preview upload your file to a server first, then cap the row count. This one parses locally in chunks, keeps every value exactly as written, flags rows with the wrong number of fields instead of silently shifting them, and has no size tier: your files and inputs never leave your device.",
    faq: [
      {
        q: "How big a file can it open?",
        a: "Files of 50 MB and half a million rows work on an ordinary laptop. The file is read in 1 MB slices with a progress bar, and only the rows on screen are drawn, so scrolling stays smooth. The practical ceiling is your browser tab memory, not a limit set by this page.",
      },
      {
        q: "Why does it say some rows have a different field count?",
        a: "Every row in a CSV file should have the same number of fields as the first row. When one has fewer or more, usually from a stray delimiter or a missing quote, the viewer lists the row numbers so you can fix the source. Short rows are shown with empty cells and long rows get extra columns, so nothing is dropped.",
      },
      {
        q: "Is my file uploaded anywhere?",
        a: "No. Parsing, sorting, filtering and exporting all happen in the browser tab: your files and inputs never leave your device. The sort, filters and hidden columns are kept in the part of the link after the # sign, which browsers do not send to a server, and the data itself is only included there when it is small pasted text.",
      },
    ],
  },
};

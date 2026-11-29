import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "json-schema-validator",
  icon: "FileCheck",
  matrixSlug: "json-schema",
  name: "JSON Schema Validator",
  description:
    "Validate a JSON document against a JSON Schema with readable, path-specific errors.",
  category: "Data",
  keywords: [
    "json schema validator",
    "validate json against schema",
    "json schema tester online",
    "json schema draft 2020-12 validator",
    "json schema error checker",
    "validate json document",
    "json schema draft 7 validator",
  ],
  searchTerms: [
    "ajv online",
    "jsonschema.net alternative",
    "validate api payload",
    "schema conformance checker",
    "openapi schema checker",
    "check json against spec",
    "json schema linter",
    "schema error path",
    "ajv validator online",
    "json schema tester",
    "validate json schema online",
    "schema validation errors",
  ],
  input: "application/json",
  output: "application/json",
  inputs: [
    {
      id: "schema",
      label: "Schema",
      placeholder: 'Paste or drop a JSON Schema, like {"type": "object", "required": ["name"]}…',
      accept: ".json,application/json,text/*",
    },
    {
      id: "document",
      label: "Document",
      placeholder: 'Paste or drop the JSON to check, like {"name": "Ada"}…',
      accept: ".json,application/json,text/*",
    },
  ],
  options: [
    {
      kind: "select",
      id: "draft",
      label: "Draft",
      default: "2020-12",
      options: [
        {
          value: "2020-12",
          label: "2020-12",
          synonyms: ["latest", "draft 2020-12", "newest draft"],
        },
        { value: "2019-09", label: "2019-09", synonyms: ["draft 2019-09"] },
        { value: "7", label: "Draft 7", synonyms: ["draft-07", "draft7"] },
        { value: "4", label: "Draft 4", synonyms: ["draft-04", "draft4"] },
      ],
    },
    {
      kind: "boolean",
      id: "shortCircuit",
      label: "Stop at first error",
      default: false,
    },
  ],
  examples: [
    {
      label: "Order with two errors",
      inputs: [
        `{
  "type": "object",
  "required": ["customerName", "email", "total"],
  "properties": {
    "customerName": { "type": "string" },
    "email": { "type": "string", "pattern": "^[^@\\\\s]+@[^@\\\\s]+\\\\.[^@\\\\s]+$" },
    "total": { "type": "number", "minimum": 0 }
  }
}`,
        `{
  "customerName": "Dana Whitfield",
  "email": "dana.whitfield",
  "total": -5
}`,
      ],
      opts: { draft: "2020-12" },
    },
  ],
  http: { method: "POST", contentType: "application/json" },
  copy: {
    what: "Validates a JSON document against a JSON Schema and reports every failure with the exact path in your data, the failing keyword, and the schema location that rejected it. Supports drafts 2020-12, 2019-09, 7, and 4, and filters out the nested wrapper noise that raw validator output usually buries the real error inside.",
    how: "Paste or drop your JSON Schema into the Schema box and the JSON to check into the Document box; each box has its own Open file button. Pick the draft your schema was written for, and optionally stop at the first error instead of collecting all of them. Each result row is keyed by the instance path that failed, like #/name or #/items/2.",
    why: "Most online JSON Schema validators upload your document to a server and dump raw validator output full of internal jargon (allOf, anyOf branch numbers, duplicated wrapper errors). This one validates locally, so your files and inputs never leave your device, and it collapses the output down to the specific failing paths instead of the schema internals that produced them.",
    faq: [
      {
        q: "Which JSON Schema drafts are supported?",
        a: "Draft 2020-12, draft 2019-09, draft 7, and draft 4. Pick the draft that matches the $schema your document targets, since keyword behavior (like exclusiveMinimum or $ref alongside sibling keywords) differs between them.",
      },
      {
        q: "How do I provide the schema and the data to check?",
        a: 'On this page they go in two separate boxes: the schema on the left and the document to check on the right. The curl API takes one JSON object instead, with exactly two keys: "schema" holds your JSON Schema and "data" holds the document, like {"schema": {...}, "data": {...}}.',
      },
      {
        q: "Is my data uploaded anywhere?",
        a: "No. Your files and inputs never leave your device: validation runs entirely in your browser using a local JSON Schema engine.",
      },
    ],
  },
};

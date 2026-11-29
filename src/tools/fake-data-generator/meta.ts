import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "fake-data-generator",
  icon: "Dices",
  matrixSlug: "fake-data",
  name: "Fake Data Generator",
  description:
    "Design a schema and generate fake rows as JSON, CSV, SQL, or TypeScript, with a seed for repeatable output.",
  category: "Data",
  keywords: [
    "fake data generator",
    "dummy data",
    "test data generator",
    "random name generator",
    "fake address generator",
    "sample json data",
    "mock user data",
    "faker online",
    "mock data generator",
    "sql insert generator",
  ],
  searchTerms: [
    "faker.js",
    "placeholder data",
    "seed data generator",
    "fixture generator",
    "random person generator",
    "fake email generator",
    "fake phone number generator",
    "fake credit card number",
    "lorem ipsum generator",
    "database seeding",
    "synthetic data",
    "mockaroo alternative",
    "json seed data",
    "csv test data",
    "ndjson generator",
    "schema based fake data",
    "generate sql inserts",
    "typescript mock array",
    "random rows generator",
  ],
  input: "none",
  output: "text/plain",
  options: [
    {
      kind: "select",
      id: "type",
      label: "Data type",
      default: "people",
      options: [
        {
          value: "people",
          label: "People: name, email, phone",
          synonyms: ["person", "contact info", "names and emails", "fake person"],
        },
        {
          value: "addresses",
          label: "Addresses",
          synonyms: ["street address", "mailing address", "location data"],
        },
        {
          value: "companies",
          label: "Companies",
          synonyms: ["business names", "company names", "organizations"],
        },
        {
          value: "users-json",
          label: "Users (JSON fixture)",
          synonyms: ["json users", "user fixture", "seed data", "database fixture"],
        },
        {
          value: "credit-cards",
          label: "Credit cards: fake numbers",
          synonyms: ["fake card numbers", "test card numbers", "luhn valid numbers"],
        },
        {
          value: "lorem",
          label: "Lorem ipsum paragraphs",
          synonyms: ["placeholder text", "dummy text", "filler text"],
        },
      ],
    },
    { kind: "number", id: "count", label: "Count", default: 5, min: 1, max: 100 },
    {
      kind: "text",
      id: "seed",
      label: "Seed",
      default: "",
      placeholder: "Leave blank for random",
    },
  ],
  copy: {
    what: "Builds realistic test data from a schema you design. Add fields, name them, and give each a type: names, emails, addresses, companies, prices, dates, UUIDs, sequences, numbers in a range, values from your own list, and more, each with an optional share of nulls. A preview table updates as you edit, and the result exports as JSON, NDJSON, CSV, SQL INSERT statements, or a typed TypeScript array, up to 100,000 rows. Every value is invented: no real person, address, or card is ever produced.",
    how: "Start from a preset such as Users or Orders, or build your own list of fields. Pick a type for each field from the searchable list, fill in a range or a list of values where the type takes one, and reorder or remove fields with the buttons on each row. Set the row count and the format, then copy the output or download it as a file. Type a seed to get exactly the same rows every time; leave it blank and press Regenerate for a fresh set.",
    why: "The usual mock-data sites gate schemas behind a signup, cap free rows, or sell an API. This one has no account and no paywall, and it generates everything in your browser, so your files and inputs never leave your device. The seed makes output reproducible, which is what test fixtures and stable screenshots need, and the schema lives in the page link so a teammate can open the same setup.",
    faq: [
      {
        q: "Do the fake credit card numbers work?",
        a: "No, and that is the point. They pass the Luhn checksum and carry a plausible issuer prefix, so they exercise your validation code, but no bank will authorize them. Use them for form testing only.",
      },
      {
        q: "How do I get the same data twice?",
        a: "Type anything into the seed box. The seed is hashed to a number and fed to the generator, so the same seed, schema, and locale always produce the identical rows, on any machine and in any browser. Sharing the page link shares the schema and the seed, never the rows.",
      },
      {
        q: "Are these real names, emails, or addresses?",
        a: "No. Names, street names, cities, and email domains are assembled from generic word lists, so a result can coincidentally resemble a real person or address, but nothing is drawn from any real dataset. Do not mail anything to a generated address.",
      },
    ],
  },
};

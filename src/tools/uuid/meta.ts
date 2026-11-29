import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "uuid-generator",
  matrixSlug: "uuid",
  icon: "FingerprintPattern",
  name: "UUID Generator",
  description:
    "Generate RFC 9562 UUIDs on your own device: v4 random, v7 or v6 time-ordered, v1, name-based v5 and v3, in bulk and in any format, plus a UUID decoder.",
  category: "Dev",
  keywords: [
    "uuid generator",
    "guid generator",
    "uuid v4",
    "uuid v7",
    "uuid v5 generator",
    "uuid decoder",
    "bulk uuid generator",
  ],
  searchTerms: [
    "generate unique id",
    "random guid generator",
    "ulid alternative",
    "nanoid alternative",
    "primary key generator",
    "bulk uuid generator",
    "v4 uuid online",
    "v7 uuid online",
    "rfc 9562 uuid",
    "unique identifier generator",
    "database id generator",
    "uuid online generator",
    "batch uuid generator",
    "guid maker",
    "uuid v1",
    "uuid v3",
    "uuid v6",
    "name based uuid",
    "namespace uuid",
    "nil uuid",
    "uuid timestamp extractor",
    "uuid version checker",
    "guid without dashes",
    "uuid with braces",
  ],
  input: "none",
  output: "text/plain",
  options: [
    {
      kind: "select",
      id: "version",
      label: "Version",
      default: "v4",
      groups: [
        {
          label: "Random",
          synonyms: ["unpredictable"],
          options: [
            {
              value: "v4",
              label: "v4 (random)",
              synonyms: ["random uuid", "version 4", "uuidv4"],
            },
          ],
        },
        {
          label: "Time-based",
          synonyms: ["timestamp", "sortable", "ordered"],
          options: [
            {
              value: "v7",
              label: "v7 (Unix time, sortable)",
              synonyms: ["time ordered", "version 7", "uuidv7", "sortable uuid"],
            },
            {
              value: "v6",
              label: "v6 (reordered v1, sortable)",
              synonyms: ["version 6", "uuidv6", "gregorian sortable"],
            },
            {
              value: "v1",
              label: "v1 (Gregorian time and node)",
              synonyms: ["version 1", "uuidv1", "mac address uuid", "timestamp uuid"],
            },
          ],
        },
        {
          label: "Name-based",
          synonyms: ["deterministic", "hash", "namespace"],
          options: [
            {
              value: "v5",
              label: "v5 (SHA-1 of namespace and name)",
              synonyms: ["version 5", "uuidv5", "sha1 uuid", "deterministic uuid"],
            },
            {
              value: "v3",
              label: "v3 (MD5 of namespace and name)",
              synonyms: ["version 3", "uuidv3", "md5 uuid"],
            },
          ],
        },
        {
          label: "Special",
          synonyms: ["sentinel", "placeholder"],
          options: [
            {
              value: "nil",
              label: "Nil (all zeros)",
              synonyms: ["empty uuid", "zero uuid", "null guid"],
            },
            { value: "max", label: "Max (all ones)", synonyms: ["omni uuid", "ffffffff"] },
          ],
        },
      ],
    },
    { kind: "number", id: "count", label: "Count", default: 1, min: 1, max: 1000 },
    { kind: "boolean", id: "uppercase", label: "Uppercase", default: false },
    { kind: "boolean", id: "hyphens", label: "Hyphens", default: true },
    { kind: "boolean", id: "braces", label: "Braces", default: false },
    { kind: "boolean", id: "urn", label: "urn:uuid: prefix", default: false },
    {
      kind: "select",
      id: "namespace",
      label: "Namespace (v3 and v5)",
      default: "dns",
      ui: "select",
      options: [
        { value: "dns", label: "DNS", synonyms: ["domain name", "hostname"] },
        { value: "url", label: "URL", synonyms: ["link", "web address"] },
        { value: "oid", label: "OID", synonyms: ["object identifier", "iso oid"] },
        { value: "x500", label: "X.500 DN", synonyms: ["distinguished name", "ldap"] },
        { value: "custom", label: "Custom UUID", synonyms: ["own namespace", "other"] },
      ],
    },
    {
      kind: "text",
      id: "customNamespace",
      label: "Custom namespace UUID",
      default: "",
      placeholder: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
    },
    {
      kind: "text",
      id: "name",
      label: "Name (v3 and v5)",
      default: "",
      placeholder: "example.com",
    },
  ],
  http: { method: "GET", contentType: "text/plain" },
  copy: {
    what: "Generates RFC 9562 UUIDs with the cryptographically secure random source built into the browser: v4 (random), v7 and v6 (time-ordered, sortable), v1 (Gregorian time), name-based v5 and v3 from a namespace and a name, and the nil and max sentinels. A built-in inspector decodes any UUID you paste, showing its version, variant, and the timestamp embedded in v1, v6, and v7.",
    how: "Pick a version and a count; new UUIDs appear at once, and Regenerate makes a fresh batch of up to 1000. Toggle uppercase, hyphens, braces, or the urn:uuid: prefix, then copy one row, copy all, or download a text file. For v5 or v3, choose a namespace and type a name. To decode an existing UUID, paste it into the Inspect box.",
    why: "Many UUID sites offer only v4, cap the batch size, or bury the result between ads. This one covers every version in the current RFC, formats the output the way your code or database expects, and decodes timestamps without sending the ID anywhere: your files and inputs never leave your device.",
    faq: [
      {
        q: "When should I use v7 instead of v4?",
        a: "Use v7 when IDs will be database keys or need to sort by creation time: the Unix millisecond prefix keeps new rows together in an index. Use v4 when the ID should reveal nothing, since a v7 UUID exposes when it was made.",
      },
      {
        q: "What are v5 and v3 name-based UUIDs for?",
        a: "They hash a namespace UUID together with a name, so the same inputs always produce the same UUID on any machine. That suits stable IDs derived from a URL, a domain, or a record key. Prefer v5 (SHA-1) for new work; v3 (MD5) exists for compatibility.",
      },
      {
        q: "Does a v1 UUID from this page contain my MAC address?",
        a: "No. The node field is filled with random bits and its multicast bit is set, which is what RFC 9562 prescribes when no hardware address is used. Randomness for every version comes from crypto.getRandomValues.",
      },
    ],
  },
};

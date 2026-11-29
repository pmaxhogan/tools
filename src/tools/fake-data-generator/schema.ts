/**
 * The schema builder behind the Fake Data Generator panel: a list of named,
 * typed fields, a generator that turns them into rows, and the exporters that
 * serialize those rows. Pure, like everything else in this folder. The panel
 * holds the schema in state and calls in here for every decision.
 *
 * `run()` in index.ts keeps the older fixed data types for the API. This file
 * is the richer surface the page uses.
 */
import { Faker, base, de, en, es, fr, it, ja, pt_BR } from "@faker-js/faker";
import type { LocaleDefinition } from "@faker-js/faker";
import { ToolError, type SelectGroup } from "../types";
import { hashSeed } from "./index";

export type Cell = string | number | boolean | null;
export type Row = Record<string, Cell>;

export interface SchemaField {
  /** Column name in every export. */
  name: string;
  /** A FIELD_TYPES key. */
  type: string;
  /** First parameter: min, enum list, sequence start, constant value. */
  a?: string;
  /** Second parameter: max, sequence step. */
  b?: string;
  /** Percentage of rows (0 to 100) where this field is null. */
  nullPct?: number;
}

interface TypeDef {
  label: string;
  group: string;
  synonyms: string[];
  /** Labels for the `a` and `b` parameter boxes, when the type takes any. */
  params?: [string, string?];
  /** Placeholder defaults shown in the parameter boxes. */
  defaults?: [string, string?];
  gen: (f: Faker, field: SchemaField, index: number) => Cell;
}

function num(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function range(field: SchemaField, lo: number, hi: number): [number, number] {
  const min = num(field.a, lo);
  const max = num(field.b, hi);
  return min <= max ? [min, max] : [max, min];
}

/** Splits an enum list on commas, trimming and dropping empties. */
export function parseEnumList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

const GROUP_ORDER = [
  "Person",
  "Internet",
  "Address",
  "Company",
  "Finance",
  "Dates",
  "IDs",
  "Text",
  "Numbers",
  "Custom",
];

const GROUP_SYNONYMS: Record<string, string[]> = {
  Person: ["people", "name", "contact"],
  Internet: ["web", "network", "online"],
  Address: ["location", "geo", "place"],
  Company: ["business", "commerce", "product"],
  Finance: ["money", "bank", "payment"],
  Dates: ["time", "timestamp", "calendar"],
  IDs: ["identifier", "key", "uuid"],
  Text: ["lorem", "words", "prose"],
  Numbers: ["numeric", "integer", "float", "boolean"],
  Custom: ["enum", "constant", "sequence", "fixed"],
};

export const FIELD_TYPES: Record<string, TypeDef> = {
  fullName: {
    label: "Full name",
    group: "Person",
    synonyms: ["name", "person"],
    gen: (f) => f.person.fullName(),
  },
  firstName: {
    label: "First name",
    group: "Person",
    synonyms: ["given name", "forename"],
    gen: (f) => f.person.firstName(),
  },
  lastName: {
    label: "Last name",
    group: "Person",
    synonyms: ["surname", "family name"],
    gen: (f) => f.person.lastName(),
  },
  jobTitle: {
    label: "Job title",
    group: "Person",
    synonyms: ["role", "occupation", "position"],
    gen: (f) => f.person.jobTitle(),
  },
  phone: {
    label: "Phone number",
    group: "Person",
    synonyms: ["telephone", "mobile", "cell"],
    gen: (f) => f.phone.number(),
  },
  birthdate: {
    label: "Birth date",
    group: "Person",
    synonyms: ["dob", "date of birth", "birthday"],
    gen: (f) => f.date.birthdate().toISOString().slice(0, 10),
  },
  email: {
    label: "Email",
    group: "Internet",
    synonyms: ["e-mail", "mail address"],
    gen: (f) => f.internet.email().toLowerCase(),
  },
  username: {
    label: "Username",
    group: "Internet",
    synonyms: ["login", "handle", "user name"],
    gen: (f) => f.internet.username(),
  },
  url: {
    label: "URL",
    group: "Internet",
    synonyms: ["link", "website", "web address"],
    gen: (f) => f.internet.url(),
  },
  domain: {
    label: "Domain name",
    group: "Internet",
    synonyms: ["hostname", "host"],
    gen: (f) => f.internet.domainName(),
  },
  ipv4: {
    label: "IPv4 address",
    group: "Internet",
    synonyms: ["ip", "ip address"],
    gen: (f) => f.internet.ipv4(),
  },
  ipv6: {
    label: "IPv6 address",
    group: "Internet",
    synonyms: ["ip", "ip address"],
    gen: (f) => f.internet.ipv6(),
  },
  userAgent: {
    label: "User agent",
    group: "Internet",
    synonyms: ["browser string", "ua"],
    gen: (f) => f.internet.userAgent(),
  },
  httpMethod: {
    label: "HTTP method",
    group: "Internet",
    synonyms: ["verb", "get post"],
    gen: (f) => f.internet.httpMethod(),
  },
  httpStatus: {
    label: "HTTP status code",
    group: "Internet",
    synonyms: ["status", "response code", "404"],
    gen: (f) => f.internet.httpStatusCode(),
  },
  street: {
    label: "Street address",
    group: "Address",
    synonyms: ["address line", "street"],
    gen: (f) => f.location.streetAddress(),
  },
  city: {
    label: "City",
    group: "Address",
    synonyms: ["town"],
    gen: (f) => f.location.city(),
  },
  state: {
    label: "State",
    group: "Address",
    synonyms: ["province", "region"],
    gen: (f) => f.location.state(),
  },
  zip: {
    label: "ZIP or postal code",
    group: "Address",
    synonyms: ["postcode", "postal code", "zip code"],
    gen: (f) => f.location.zipCode(),
  },
  country: {
    label: "Country",
    group: "Address",
    synonyms: ["nation"],
    gen: (f) => f.location.country(),
  },
  countryCode: {
    label: "Country code",
    group: "Address",
    synonyms: ["iso 3166", "alpha-2"],
    gen: (f) => f.location.countryCode(),
  },
  latitude: {
    label: "Latitude",
    group: "Address",
    synonyms: ["lat", "coordinate", "gps"],
    gen: (f) => f.location.latitude(),
  },
  longitude: {
    label: "Longitude",
    group: "Address",
    synonyms: ["lng", "lon", "coordinate", "gps"],
    gen: (f) => f.location.longitude(),
  },
  companyName: {
    label: "Company name",
    group: "Company",
    synonyms: ["business", "organization", "employer"],
    gen: (f) => f.company.name(),
  },
  department: {
    label: "Department",
    group: "Company",
    synonyms: ["category", "division"],
    gen: (f) => f.commerce.department(),
  },
  productName: {
    label: "Product name",
    group: "Company",
    synonyms: ["item", "sku name", "commerce"],
    gen: (f) => f.commerce.productName(),
  },
  catchPhrase: {
    label: "Catch phrase",
    group: "Company",
    synonyms: ["slogan", "tagline", "buzzword"],
    gen: (f) => f.company.catchPhrase(),
  },
  price: {
    label: "Price",
    group: "Finance",
    synonyms: ["amount", "cost", "money"],
    params: ["Min", "Max"],
    defaults: ["1", "1000"],
    gen: (f, field) => {
      const [min, max] = range(field, 1, 1000);
      return Number(f.commerce.price({ min, max }));
    },
  },
  currencyCode: {
    label: "Currency code",
    group: "Finance",
    synonyms: ["usd eur", "iso 4217"],
    gen: (f) => f.finance.currencyCode(),
  },
  creditCard: {
    label: "Credit card number (fake)",
    group: "Finance",
    synonyms: ["card number", "test card", "luhn"],
    gen: (f) => f.finance.creditCardNumber(),
  },
  iban: {
    label: "IBAN (fake)",
    group: "Finance",
    synonyms: ["bank account", "account number"],
    gen: (f) => f.finance.iban(),
  },
  dateRecent: {
    label: "Recent date and time",
    group: "Dates",
    synonyms: ["timestamp", "created at", "datetime", "iso 8601"],
    gen: (f) => f.date.recent({ days: 30 }).toISOString(),
  },
  datePast: {
    label: "Past date",
    group: "Dates",
    synonyms: ["date", "history", "yyyy-mm-dd"],
    gen: (f) => f.date.past({ years: 5 }).toISOString().slice(0, 10),
  },
  dateFuture: {
    label: "Future date",
    group: "Dates",
    synonyms: ["due date", "expiry", "yyyy-mm-dd"],
    gen: (f) => f.date.future({ years: 2 }).toISOString().slice(0, 10),
  },
  unixTime: {
    label: "Unix timestamp",
    group: "Dates",
    synonyms: ["epoch", "seconds since 1970"],
    gen: (f) => Math.floor(f.date.recent({ days: 365 }).getTime() / 1000),
  },
  uuid: {
    label: "UUID",
    group: "IDs",
    synonyms: ["guid", "unique id"],
    gen: (f) => f.string.uuid(),
  },
  nanoid: {
    label: "Nano ID",
    group: "IDs",
    synonyms: ["short id", "random id"],
    gen: (f) => f.string.nanoid(),
  },
  sequence: {
    label: "Sequence (1, 2, 3...)",
    group: "IDs",
    synonyms: ["auto increment", "row number", "serial", "counter"],
    params: ["Start", "Step"],
    defaults: ["1", "1"],
    gen: (_f, field, index) => num(field.a, 1) + index * num(field.b, 1),
  },
  word: {
    label: "Word",
    group: "Text",
    synonyms: ["lorem word", "token"],
    gen: (f) => f.lorem.word(),
  },
  sentence: {
    label: "Sentence",
    group: "Text",
    synonyms: ["lorem sentence", "title", "message"],
    gen: (f) => f.lorem.sentence(),
  },
  paragraph: {
    label: "Paragraph",
    group: "Text",
    synonyms: ["lorem ipsum", "body", "description"],
    gen: (f) => f.lorem.paragraph(),
  },
  slug: {
    label: "Slug",
    group: "Text",
    synonyms: ["url slug", "kebab"],
    gen: (f) => f.lorem.slug(),
  },
  integer: {
    label: "Integer",
    group: "Numbers",
    synonyms: ["int", "whole number", "count", "quantity"],
    params: ["Min", "Max"],
    defaults: ["0", "100"],
    gen: (f, field) => {
      const [min, max] = range(field, 0, 100);
      return f.number.int({ min: Math.ceil(min), max: Math.floor(Math.max(min, max)) });
    },
  },
  decimal: {
    label: "Decimal",
    group: "Numbers",
    synonyms: ["float", "double", "fraction"],
    params: ["Min", "Max"],
    defaults: ["0", "1"],
    gen: (f, field) => {
      const [min, max] = range(field, 0, 1);
      return f.number.float({ min, max, fractionDigits: 2 });
    },
  },
  boolean: {
    label: "Boolean",
    group: "Numbers",
    synonyms: ["true false", "flag", "bool"],
    gen: (f) => f.datatype.boolean(),
  },
  enum: {
    label: "One of a list",
    group: "Custom",
    synonyms: ["enum", "choice", "category", "status", "pick from list"],
    params: ["Values, comma separated"],
    defaults: ["active, pending, closed"],
    gen: (f, field) => {
      const values = parseEnumList(field.a);
      return values.length ? f.helpers.arrayElement(values) : null;
    },
  },
  constant: {
    label: "Constant",
    group: "Custom",
    synonyms: ["fixed value", "literal", "same every row"],
    params: ["Value"],
    defaults: [""],
    gen: (_f, field) => field.a ?? "",
  },
};

/** The grouped option tree the panel's type picker renders. */
export function fieldTypeGroups(): SelectGroup[] {
  return GROUP_ORDER.map((group) => ({
    label: group,
    synonyms: GROUP_SYNONYMS[group] ?? [],
    options: Object.entries(FIELD_TYPES)
      .filter(([, def]) => def.group === group)
      .map(([value, def]) => ({ value, label: def.label, synonyms: def.synonyms })),
  }));
}

export const LOCALES: Record<string, { label: string; def: LocaleDefinition }> = {
  en: { label: "English", def: en },
  de: { label: "German", def: de },
  es: { label: "Spanish", def: es },
  fr: { label: "French", def: fr },
  it: { label: "Italian", def: it },
  ja: { label: "Japanese", def: ja },
  pt_BR: { label: "Portuguese (Brazil)", def: pt_BR },
};

export interface Preset {
  id: string;
  label: string;
  table: string;
  fields: SchemaField[];
}

export const PRESETS: Preset[] = [
  {
    id: "users",
    label: "Users",
    table: "users",
    fields: [
      { name: "id", type: "sequence" },
      { name: "name", type: "fullName" },
      { name: "email", type: "email" },
      { name: "city", type: "city" },
      { name: "signed_up", type: "datePast" },
      { name: "active", type: "boolean" },
    ],
  },
  {
    id: "orders",
    label: "Orders",
    table: "orders",
    fields: [
      { name: "order_id", type: "uuid" },
      { name: "customer_id", type: "integer", a: "1", b: "500" },
      { name: "total", type: "price", a: "5", b: "400" },
      { name: "currency", type: "constant", a: "USD" },
      { name: "status", type: "enum", a: "pending, paid, shipped, refunded" },
      { name: "placed_at", type: "dateRecent" },
    ],
  },
  {
    id: "products",
    label: "Products",
    table: "products",
    fields: [
      { name: "sku", type: "sequence", a: "1000", b: "1" },
      { name: "name", type: "productName" },
      { name: "department", type: "department" },
      { name: "price", type: "price", a: "1", b: "250" },
      { name: "stock", type: "integer", a: "0", b: "300" },
      { name: "description", type: "sentence", nullPct: 20 },
    ],
  },
  {
    id: "logs",
    label: "Log lines",
    table: "access_log",
    fields: [
      { name: "time", type: "dateRecent" },
      { name: "ip", type: "ipv4" },
      { name: "method", type: "httpMethod" },
      { name: "path", type: "slug" },
      { name: "status", type: "httpStatus" },
      { name: "ms", type: "integer", a: "2", b: "1800" },
    ],
  },
];

export const MAX_ROWS = 100_000;
export const MAX_FIELDS = 40;

/** Throws a ToolError naming the first thing wrong with a schema. */
export function validateSchema(fields: SchemaField[]): void {
  if (fields.length === 0)
    throw new ToolError(
      "empty-schema",
      "The schema has no fields.",
      "Add a field, or pick one of the presets.",
    );
  if (fields.length > MAX_FIELDS)
    throw new ToolError(
      "too-many-fields",
      `A schema can hold at most ${MAX_FIELDS} fields.`,
      "Remove some fields.",
    );
  const seen = new Set<string>();
  for (const field of fields) {
    const name = field.name.trim();
    if (!name)
      throw new ToolError("blank-name", "A field has no name.", "Give every field a column name.");
    if (seen.has(name))
      throw new ToolError(
        "duplicate-name",
        `Two fields are both named "${name}".`,
        "Rename one of them so every column is unique.",
      );
    seen.add(name);
    if (!FIELD_TYPES[field.type])
      throw new ToolError(
        "bad-type",
        `Unknown field type "${field.type}" on "${name}".`,
        "Pick a type from the list.",
      );
    if (field.type === "enum" && parseEnumList(field.a).length === 0)
      throw new ToolError(
        "empty-enum",
        `The list for "${name}" is empty.`,
        "Type the allowed values separated by commas.",
      );
  }
}

export interface RowGenerator {
  /** Produces the next `n` rows, continuing where the last call stopped. */
  next(n: number): Row[];
}

/**
 * A stateful row source, so the panel can pull a large count in chunks and
 * yield to the browser between them. One Faker instance per generator: the
 * same seed, schema and locale always produce the same rows, however the
 * count is chunked.
 */
export function createGenerator(
  fields: SchemaField[],
  options: { seed?: string; locale?: string } = {},
): RowGenerator {
  validateSchema(fields);
  const locale = LOCALES[options.locale ?? "en"]?.def ?? en;
  const f = new Faker({ locale: locale === en ? [en, base] : [locale, en, base] });
  const seed = (options.seed ?? "").trim();
  if (seed) {
    f.seed(hashSeed(seed));
    // Dates are drawn relative to a reference point; pin it so a seed means
    // the same rows tomorrow as today.
    f.setDefaultRefDate("2026-01-01T00:00:00.000Z");
  } else {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    f.seed(a[0]!);
  }
  const defs = fields.map((field) => ({
    field,
    name: field.name.trim(),
    def: FIELD_TYPES[field.type]!,
    nullPct: Math.min(100, Math.max(0, Number(field.nullPct) || 0)),
  }));
  let index = 0;
  return {
    next(n: number): Row[] {
      const rows: Row[] = [];
      for (let i = 0; i < n; i++) {
        const row: Row = {};
        for (const { field, name, def, nullPct } of defs) {
          // Draw the null roll only when the field can be null, so adding a
          // nullable field does not shift every other column's values.
          if (nullPct > 0 && f.number.float({ min: 0, max: 100 }) < nullPct) {
            row[name] = null;
            continue;
          }
          row[name] = def.gen(f, field, index);
        }
        rows.push(row);
        index++;
      }
      return rows;
    },
  };
}

/** Convenience for tests and small counts: all rows in one call. */
export function generateRows(
  fields: SchemaField[],
  count: number,
  options: { seed?: string; locale?: string } = {},
): Row[] {
  const n = Math.floor(Number(count));
  if (!Number.isFinite(n) || n < 1 || n > MAX_ROWS)
    throw new ToolError(
      "bad-count",
      `Rows must be between 1 and ${MAX_ROWS.toLocaleString("en-US")}.`,
      "Lower the row count.",
    );
  return createGenerator(fields, options).next(n);
}

/* ------------------------------------------------------------------ */
/* exporters                                                           */
/* ------------------------------------------------------------------ */

export type ExportFormat = "json" | "ndjson" | "csv" | "sql" | "ts";
export type SqlDialect = "postgres" | "mysql" | "sqlite" | "mssql";

export const EXPORT_FORMATS: { value: ExportFormat; label: string; ext: string; mime: string }[] = [
  { value: "json", label: "JSON", ext: "json", mime: "application/json" },
  { value: "ndjson", label: "NDJSON", ext: "ndjson", mime: "application/x-ndjson" },
  { value: "csv", label: "CSV", ext: "csv", mime: "text/csv" },
  { value: "sql", label: "SQL", ext: "sql", mime: "application/sql" },
  { value: "ts", label: "TypeScript", ext: "ts", mime: "text/plain" },
];

function columns(rows: Row[], fields?: SchemaField[]): string[] {
  if (fields) return fields.map((field) => field.name.trim());
  return rows.length ? Object.keys(rows[0]!) : [];
}

export function toJson(rows: Row[]): string {
  return JSON.stringify(rows, null, 2);
}

export function toNdjson(rows: Row[]): string {
  return rows.map((row) => JSON.stringify(row)).join("\n");
}

function csvCell(value: Cell): string {
  if (value === null) return "";
  const s = String(value);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Row[], fields?: SchemaField[]): string {
  const cols = columns(rows, fields);
  const lines = [cols.map(csvCell).join(",")];
  for (const row of rows) lines.push(cols.map((col) => csvCell(row[col] ?? null)).join(","));
  return lines.join("\n");
}

function quoteIdent(name: string, dialect: SqlDialect): string {
  if (dialect === "mysql") return `\`${name.replace(/`/g, "``")}\``;
  if (dialect === "mssql") return `[${name.replace(/]/g, "]]")}]`;
  return `"${name.replace(/"/g, '""')}"`;
}

function sqlValue(value: Cell, dialect: SqlDialect): string {
  if (value === null) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "boolean") {
    if (dialect === "postgres") return value ? "TRUE" : "FALSE";
    return value ? "1" : "0";
  }
  let s = value.replace(/'/g, "''");
  // MySQL treats a backslash as an escape inside a string literal by default.
  if (dialect === "mysql") s = s.replace(/\\/g, "\\\\");
  return `'${s}'`;
}

/** Multi-row INSERT statements, batched so no single statement is enormous. */
export function toSql(
  rows: Row[],
  options: { table?: string; dialect?: SqlDialect; fields?: SchemaField[]; batch?: number } = {},
): string {
  const dialect = options.dialect ?? "postgres";
  const table = (options.table ?? "").trim() || "fake_data";
  const cols = columns(rows, options.fields);
  if (cols.length === 0 || rows.length === 0) return "";
  const batch = Math.max(1, options.batch ?? 500);
  const head = `INSERT INTO ${quoteIdent(table, dialect)} (${cols
    .map((col) => quoteIdent(col, dialect))
    .join(", ")}) VALUES`;
  const out: string[] = [];
  for (let start = 0; start < rows.length; start += batch) {
    const values = rows
      .slice(start, start + batch)
      .map((row) => `  (${cols.map((col) => sqlValue(row[col] ?? null, dialect)).join(", ")})`);
    out.push(`${head}\n${values.join(",\n")};`);
  }
  return out.join("\n\n");
}

/** A valid TypeScript identifier from a table name: "access log" to "accessLog". */
export function toIdentifier(raw: string, fallback = "rows"): string {
  const words = raw.match(/[A-Za-z0-9]+/g) ?? [];
  const joined = words
    .map((word, index) =>
      index === 0
        ? word.charAt(0).toLowerCase() + word.slice(1)
        : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join("");
  if (!joined) return fallback;
  return /^[0-9]/.test(joined) ? `_${joined}` : joined;
}

function tsType(rows: Row[], col: string): string {
  const kinds = new Set<string>();
  let nullable = false;
  for (const row of rows) {
    const value = row[col] ?? null;
    if (value === null) nullable = true;
    else kinds.add(typeof value);
  }
  const base = kinds.size ? [...kinds].sort().join(" | ") : "null";
  return nullable && kinds.size ? `${base} | null` : base;
}

function tsKey(name: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : JSON.stringify(name);
}

/** A typed `export const` array with an interface inferred from the rows. */
export function toTypescript(
  rows: Row[],
  options: { name?: string; fields?: SchemaField[] } = {},
): string {
  const name = toIdentifier(options.name ?? "", "rows");
  const typeName = `${name.charAt(0).toUpperCase()}${name.slice(1)}Row`;
  const cols = columns(rows, options.fields);
  const iface = [
    `export interface ${typeName} {`,
    ...cols.map((col) => `  ${tsKey(col)}: ${tsType(rows, col)};`),
    "}",
  ].join("\n");
  const body = rows
    .map(
      (row) =>
        `  { ${cols.map((col) => `${tsKey(col)}: ${JSON.stringify(row[col] ?? null)}`).join(", ")} },`,
    )
    .join("\n");
  return `${iface}\n\nexport const ${name}: ${typeName}[] = [\n${body}\n];\n`;
}

export function exportRows(
  rows: Row[],
  format: ExportFormat,
  options: { table?: string; dialect?: SqlDialect; fields?: SchemaField[] } = {},
): string {
  switch (format) {
    case "json":
      return toJson(rows);
    case "ndjson":
      return toNdjson(rows);
    case "csv":
      return toCsv(rows, options.fields);
    case "sql":
      return toSql(rows, options);
    case "ts":
      return toTypescript(rows, { name: options.table, fields: options.fields });
  }
}

/** Rows per piece in exportInChunks. A multiple of the SQL batch size. */
export const EXPORT_CHUNK = 5000;

/**
 * The same text as exportRows, produced a piece at a time so a caller can
 * yield to the browser between pieces: joining every yielded string gives
 * exactly `exportRows(rows, format, options)`. Serializing 100,000 rows in
 * one call would otherwise freeze the page at the end of the progress bar.
 */
export function* exportInChunks(
  rows: Row[],
  format: ExportFormat,
  options: { table?: string; dialect?: SqlDialect; fields?: SchemaField[] } = {},
): Generator<string> {
  if (rows.length <= EXPORT_CHUNK) {
    yield exportRows(rows, format, options);
    return;
  }
  const cols = columns(rows, options.fields);
  let head = "";
  let tail = "";
  let between = "\n";
  if (format === "json") {
    head = "[\n";
    tail = "\n]";
    between = ",\n";
  } else if (format === "csv") {
    head = `${cols.map(csvCell).join(",")}\n`;
  } else if (format === "sql") {
    between = "\n\n";
  } else if (format === "ts") {
    const name = toIdentifier(options.table ?? "", "rows");
    const typeName = `${name.charAt(0).toUpperCase()}${name.slice(1)}Row`;
    const iface = [
      `export interface ${typeName} {`,
      ...cols.map((col) => `  ${tsKey(col)}: ${tsType(rows, col)};`),
      "}",
    ].join("\n");
    head = `${iface}\n\nexport const ${name}: ${typeName}[] = [\n`;
    tail = "\n];\n";
  }
  if (head) yield head;
  for (let start = 0; start < rows.length; start += EXPORT_CHUNK) {
    const part = rows.slice(start, start + EXPORT_CHUNK);
    let text: string;
    if (format === "json") {
      // Drop the "[\n" and "\n]" each piece is wrapped in.
      text = JSON.stringify(part, null, 2).slice(2, -2);
    } else if (format === "ndjson") {
      text = toNdjson(part);
    } else if (format === "csv") {
      text = part.map((row) => cols.map((col) => csvCell(row[col] ?? null)).join(",")).join("\n");
    } else if (format === "sql") {
      text = toSql(part, options);
    } else {
      text = part
        .map(
          (row) =>
            `  { ${cols.map((col) => `${tsKey(col)}: ${JSON.stringify(row[col] ?? null)}`).join(", ")} },`,
        )
        .join("\n");
    }
    yield start === 0 ? text : between + text;
  }
  if (tail) yield tail;
}

/* ------------------------------------------------------------------ */
/* schema <-> URL fragment                                             */
/* ------------------------------------------------------------------ */

/**
 * One compact string for the whole schema, so a shared link rebuilds it:
 * fields joined by ";", parts joined by ":", each part percent-encoded.
 * Trailing empty parts are dropped. Only the schema travels, never rows.
 */
export function encodeSchema(fields: SchemaField[]): string {
  return fields
    .map((field) => {
      const parts = [
        field.name,
        field.type,
        field.a ?? "",
        field.b ?? "",
        field.nullPct ? String(field.nullPct) : "",
      ];
      while (parts.length > 2 && parts[parts.length - 1] === "") parts.pop();
      return parts.map((part) => encodeURIComponent(part)).join(":");
    })
    .join(";");
}

function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** The inverse of encodeSchema. Unknown types and blank names are skipped. */
export function decodeSchema(raw: string): SchemaField[] {
  const fields: SchemaField[] = [];
  for (const chunk of raw.split(";")) {
    if (!chunk) continue;
    const [name = "", type = "", a = "", b = "", nullPct = ""] = chunk.split(":").map(safeDecode);
    if (!name.trim() || !FIELD_TYPES[type]) continue;
    const field: SchemaField = { name, type };
    if (a) field.a = a;
    if (b) field.b = b;
    const pct = Number(nullPct);
    if (Number.isFinite(pct) && pct > 0) field.nullPct = Math.min(100, pct);
    fields.push(field);
    if (fields.length >= MAX_FIELDS) break;
  }
  return fields;
}

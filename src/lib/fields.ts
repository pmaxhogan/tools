/**
 * The composer and parser behind `ToolMeta.fields`.
 *
 * A fields form is a second view of the same one string a shorthand tool has
 * always taken ("vin=12 r1=1k r2=2k"). Nothing about the tool changes: the
 * form writes that string, and typed text is read back into the form. These
 * two functions are that translation, kept pure so they are unit tested
 * without a browser and so tool logic could import them too.
 *
 * Three dialects are in use across the calculators, chosen per tool through
 * `ToolFieldsFormat`:
 *
 *   space  "vin=12 r1=1k r2=2k"            values cannot hold whitespace
 *   comma  "C1=2 M, C2=0.1 M, V2=100 mL"   values keep their inner spaces
 *   line   "apparent: -1.46\naperture: 8 in"  one pair per line
 *
 * A token the form does not know (a key from an older link, a bare word) is
 * never dropped: `parseFields` hands it back as `extras`, and `composeFields`
 * writes those back out after the known pairs.
 */
import type { ToolFieldSpec, ToolFieldsFormat } from "../tools/types";
import { visibilityHolds } from "./option-visibility";

export interface ParsedFields {
  /** Value per field key. Fields with no value are absent. */
  values: Record<string, string>;
  /** Tokens that matched no field, in the order they appeared. */
  extras: string[];
}

type Separator = NonNullable<ToolFieldsFormat["separator"]>;

function separatorOf(format: ToolFieldsFormat | undefined): Separator {
  return format?.separator ?? "space";
}

function assignOf(format: ToolFieldsFormat | undefined): "=" | ":" {
  return format?.assign ?? "=";
}

/** Splits the raw text into pair tokens the way the tools' own parsers do. */
function tokenize(text: string, separator: Separator): string[] {
  const pattern = separator === "space" ? /[\s,]+/ : separator === "comma" ? /[,\n]/ : /\n/;
  return text
    .split(pattern)
    .map((token) => token.trim())
    .filter(Boolean);
}

/** Lowercased key and alias lookup for a tool's fields. */
function keyIndex(fields: ToolFieldSpec[]): Map<string, ToolFieldSpec> {
  const index = new Map<string, ToolFieldSpec>();
  for (const field of fields) {
    // A bare field is indexed too: someone who types "formula=NaCl" means the
    // formula box, and composing writes it back in its bare form.
    index.set(field.key.toLowerCase(), field);
    for (const alias of field.aliases ?? []) {
      if (!index.has(alias.toLowerCase())) index.set(alias.toLowerCase(), field);
    }
  }
  return index;
}

/**
 * Makes one field value safe to sit inside the composed string: whatever would
 * end the pair early is removed. In the space dialect that is any whitespace
 * or comma ("10 k" becomes "10k"); in the comma dialect, commas and line
 * breaks; in the line dialect, line breaks.
 */
export function cleanFieldValue(value: string, format?: ToolFieldsFormat): string {
  const separator = separatorOf(format);
  if (separator === "space") return value.replace(/[\s,]+/g, "");
  if (separator === "comma") return value.replace(/[,\n\r]+/g, " ").trim();
  return value.replace(/[\n\r]+/g, " ").trim();
}

/**
 * Reads typed text back into field values.
 *
 * Keys match without regard to case, and through `aliases`. When the same
 * field appears twice the last one wins, the way every tool parser here
 * resolves a repeated key. A token with no assignment goes to the `bare` field
 * if the tool has one and it is still empty, and otherwise to `extras`.
 */
export function parseFields(
  text: string,
  fields: ToolFieldSpec[],
  format?: ToolFieldsFormat,
): ParsedFields {
  const assign = assignOf(format);
  const index = keyIndex(fields);
  const bare = fields.find((field) => field.bare);
  const values: Record<string, string> = {};
  const extras: string[] = [];

  for (const token of tokenize(text ?? "", separatorOf(format))) {
    const at = token.indexOf(assign);
    if (at > 0) {
      const field = index.get(token.slice(0, at).trim().toLowerCase());
      const value = token.slice(at + 1).trim();
      if (field) {
        if (value) values[field.key] = value;
        else delete values[field.key];
        continue;
      }
    } else if (at === -1 && bare && values[bare.key] === undefined) {
      values[bare.key] = token;
      continue;
    }
    extras.push(token);
  }
  return { values, extras };
}

/**
 * Writes field values out as the tool's input string: the bare value first,
 * then every filled field in declaration order, then any `extras` untouched.
 * Empty fields are simply left out, which is what lets a "solve for the
 * missing one" tool work from a form.
 */
/**
 * The fields a form shows right now: those whose `visibleWhen` holds against
 * the tool's current options, plus any that already hold a value (a filled
 * box is never hidden, so no typed value is out of sight).
 */
export function visibleFields(
  fields: ToolFieldSpec[],
  opts: Record<string, unknown> | undefined,
  values: Record<string, string>,
): ToolFieldSpec[] {
  return fields.filter(
    (field) =>
      field.visibleWhen === undefined ||
      (values[field.key] ?? "") !== "" ||
      visibilityHolds(field.visibleWhen, opts ?? {}),
  );
}

export function composeFields(
  values: Record<string, string>,
  fields: ToolFieldSpec[],
  format?: ToolFieldsFormat,
  extras: string[] = [],
): string {
  const separator = separatorOf(format);
  const assign = assignOf(format);
  const glue = assign === ":" ? ": " : "=";
  const parts: string[] = [];

  const ordered = [...fields.filter((f) => f.bare), ...fields.filter((f) => !f.bare)];
  for (const field of ordered) {
    const value = cleanFieldValue(values[field.key] ?? "", format);
    if (!value) continue;
    parts.push(field.bare ? value : `${field.key}${glue}${value}`);
  }
  parts.push(...extras);

  const joiner = separator === "space" ? " " : separator === "comma" ? ", " : "\n";
  return parts.join(joiner);
}

/**
 * The input string after one field changes. Everything else in the text (other
 * fields, unknown tokens) is carried over, so editing a field never eats
 * something the visitor typed by hand.
 */
export function setFieldValue(
  text: string,
  key: string,
  value: string,
  fields: ToolFieldSpec[],
  format?: ToolFieldsFormat,
): string {
  const parsed = parseFields(text, fields, format);
  return composeFields({ ...parsed.values, [key]: value }, fields, format, parsed.extras);
}

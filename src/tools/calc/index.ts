import { all, create } from "mathjs";
import { ToolError, type ToolLogic } from "../types";
import { FX_BASE, FX_DATE, FX_RATES } from "./rates";

export interface CalcOpts {
  /** Significant digits in the formatted result (1-15). */
  precision?: number;
  [key: string]: unknown;
}

export interface CalcResult {
  [label: string]: string;
}

/** Demo expressions the panel can render as one-click chips. */
export const EXAMPLES: string[] = [
  "20 miles to km",
  "3 ft + 4 in to cm",
  "100 USD to EUR",
  "5 GBP + 3 EUR in USD",
  "sin(45 deg)",
  "2^16 bytes to MB",
  "3 kg * 9.81 m/s^2 to N",
  "(120 km/h) * 45 minutes to miles",
];

/**
 * A scoped mathjs instance. Created once per module load (the registry lazy
 * loads this file per page), so the library's global config is never touched
 * and the currency units only exist inside this calculator.
 *
 * Number type is the mathjs default "number", not BigNumber: BigNumber breaks
 * expressions that mix in plain floats (random(), several statistics helpers)
 * with "cannot implicitly convert a number with >15 significant digits", while
 * unit arithmetic works identically under both.
 */
const math = create(all, {});

/** Register FX_BASE plus one unit per snapshot currency. Runs once. */
function registerCurrencies(): void {
  try {
    math.createUnit(FX_BASE);
  } catch {
    // Already defined (double module evaluation) or colliding with a built-in.
  }
  for (const [code, perBase] of Object.entries(FX_RATES)) {
    if (code === FX_BASE) continue;
    if (!Number.isFinite(perBase) || perBase <= 0) continue;
    try {
      // FX_RATES holds units of `code` per 1 FX_BASE, so 1 code = 1/rate base.
      math.createUnit(code, { definition: `${1 / perBase} ${FX_BASE}` });
    } catch {
      // A code that collides with an existing mathjs unit stays unregistered
      // rather than breaking every other currency.
    }
  }
}

registerCurrencies();

const CURRENCY_CODES = Object.keys(FX_RATES);
const CURRENCY_RE = new RegExp(`\\b(?:${CURRENCY_CODES.join("|")})\\b`, "i");

/** True when the expression names any currency from the snapshot. */
export function mentionsCurrency(input: string): boolean {
  return CURRENCY_RE.test(input);
}

const TEMPERATURE_UNITS: Record<string, string> = {
  f: "degF",
  c: "degC",
  k: "K",
  fahrenheit: "degF",
  celsius: "degC",
  centigrade: "degC",
  kelvin: "K",
};

/** A number, then a temperature letter, then "to" or "in" and another letter. */
const TEMPERATURE_RE =
  /^\s*(-?\d[\d,]*(?:\.\d+)?|-?\.\d+)\s*(?:°|deg(?:rees?)?\s+)?\s*(f|c|k|fahrenheit|celsius|centigrade|kelvin)\s+(?:to|in|as)\s+(?:°|deg(?:rees?)?\s+)?\s*(f|c|k|fahrenheit|celsius|centigrade|kelvin)\s*$/i;

/**
 * Rewrite the way people actually type a temperature conversion ("72 f to c",
 * "100 C in F", "20 degrees celsius to fahrenheit") into the degF / degC / K
 * units mathjs understands. Only a whole expression of that exact shape is
 * touched: on their own F and C mean farad and coulomb, and those stay usable
 * everywhere else. A bare degree sign before F or C is always a temperature.
 */
export function normalizeTemperature(input: string): string {
  const whole = TEMPERATURE_RE.exec(input);
  if (whole) {
    const from = TEMPERATURE_UNITS[whole[2].toLowerCase()];
    const to = TEMPERATURE_UNITS[whole[3].toLowerCase()];
    return `${whole[1].replace(/,/g, "")} ${from} to ${to}`;
  }
  return input.replace(/\u00b0\s*([FfCc])\b/g, (_, letter: string) =>
    letter.toLowerCase() === "f" ? " degF" : " degC",
  );
}

const NUM = String.raw`(\d+(?:\.\d+)?|\.\d+)`;
const FEET_INCHES_RE = new RegExp(
  String.raw`${NUM}\s*(?:feet|foot|ft|')\s*(?:and\s+)?${NUM}\s*(?:inches|inch|in\b|")`,
  "gi",
);
const POUNDS_OUNCES_RE = new RegExp(
  String.raw`${NUM}\s*(?:pounds?|lbs?)\s*(?:and\s+)?${NUM}\s*(?:ounces?|oz)\b`,
  "gi",
);
const PERCENT_OF_RE = new RegExp(String.raw`${NUM}\s*%\s*of\s+`, "gi");
/** 1,000 or 12,345,678.9: groups of exactly three digits after the first. */
const THOUSANDS_RE = /\b\d{1,3}(?:,\d{3})+(?!\d)/g;

/**
 * Rewrite a few everyday phrasings into what the engine parses:
 *
 *  - "1,000 * 2": thousands separators are dropped. Skipped when the
 *    expression has parentheses, where a comma separates function arguments.
 *  - "20% of 150" becomes (20 / 100) * 150.
 *  - "5 feet 10 inches" and "2 lb 3 oz" become a sum. Without this the two
 *    adjacent quantities are multiplied, giving an area.
 *  - "mph" and "kph" become mi/h and km/h.
 */
export function normalizeEveryday(input: string): string {
  let out = input;
  if (!/[()]/.test(out)) out = out.replace(THOUSANDS_RE, (m) => m.replace(/,/g, ""));
  out = out.replace(PERCENT_OF_RE, "($1 / 100) * ");
  out = out.replace(FEET_INCHES_RE, "($1 ft + $2 in)");
  out = out.replace(POUNDS_OUNCES_RE, "($1 lb + $2 oz)");
  out = out.replace(/\bmph\b/gi, "(mi/h)").replace(/\b(?:kph|kmh|kmph)\b/gi, "(km/h)");
  return out;
}

function resolvePrecision(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw) : raw;
  if (typeof n !== "number" || !Number.isFinite(n)) return 6;
  return Math.min(15, Math.max(1, Math.round(n)));
}

export function run(input: string, opts: CalcOpts = {}): CalcResult {
  const expr = (input ?? "").trim();
  if (!expr) {
    throw new ToolError(
      "empty-input",
      "Enter something to calculate.",
      'Try "20 miles to km" or "sin(45 deg)".',
    );
  }

  const precision = resolvePrecision(opts.precision);

  let value: unknown;
  try {
    value = math.evaluate(normalizeEveryday(normalizeTemperature(expr)));
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).trim();
    if (/^Undefined symbol [fc]$/i.test(message)) {
      throw new ToolError(
        "bad-expression",
        message,
        'For a temperature, write it as "72 degF to degC" or "72 f to c".',
      );
    }
    throw new ToolError(
      "bad-expression",
      message || "That expression could not be evaluated.",
      'Check the units and syntax. Example: "3 ft + 4 in to cm".',
    );
  }

  if (value === undefined) {
    throw new ToolError(
      "bad-expression",
      "That expression did not produce a result.",
      'Check the units and syntax. Example: "3 ft + 4 in to cm".',
    );
  }

  const formatted = math.format(value, { precision });
  const out: CalcResult = { Result: formatted };

  if (math.isUnit(value)) {
    const units = value.formatUnits();
    const suffix = ` ${units}`;
    if (units && formatted.endsWith(suffix)) {
      out.Value = formatted.slice(0, formatted.length - suffix.length);
      out.Unit = units;
    }
  }

  if (typeof value === "number" && !Number.isFinite(value)) {
    out.Note = Number.isNaN(value)
      ? "This expression has no defined numeric value."
      : "Not a finite number: this usually means a division by zero.";
  }

  if (mentionsCurrency(expr)) out["Rates as of"] = FX_DATE;

  return out;
}

export default { run } satisfies ToolLogic<string, CalcResult, CalcOpts>;

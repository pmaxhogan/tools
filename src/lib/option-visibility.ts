/**
 * Evaluates `OptionSpec.visibleWhen`: whether the generic panel shows an
 * option given the current value of the tool's other options.
 *
 * Pure, so the shell, the tests, and anything else that needs to know which
 * controls are live ask the same question. Values are compared as strings,
 * the form the URL fragment stores them in, so a condition written against a
 * boolean (`equals: true` or `equals: "true"`) or a number reads the same
 * either way.
 */
import type { OptionCondition, OptionSpec, OptionVisibility } from "../tools/types";

type Scalar = string | number | boolean;

function toList(value: Scalar | Scalar[] | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  return (Array.isArray(value) ? value : [value]).map((entry) => String(entry));
}

/** Whether one condition holds. A condition on an unknown option never holds. */
export function conditionHolds(condition: OptionCondition, opts: Record<string, unknown>): boolean {
  if (!(condition.option in opts)) return false;
  const current = String(opts[condition.option]);
  const equals = toList(condition.equals);
  const notEquals = toList(condition.notEquals);
  if (equals && !equals.includes(current)) return false;
  if (notEquals && notEquals.includes(current)) return false;
  return true;
}

/** Whether a `visibleWhen` rule holds. No rule means always visible. */
export function visibilityHolds(
  rule: OptionVisibility | undefined,
  opts: Record<string, unknown>,
): boolean {
  if (rule === undefined) return true;
  const conditions = Array.isArray(rule) ? rule : [rule];
  return conditions.every((condition) => conditionHolds(condition, opts));
}

/**
 * Whether the panel shows `spec`. An option hidden behind another hidden
 * option is hidden too, so a chain (B shows when A is on, C shows when B is
 * "x") collapses from the top. `specs` is the tool's full option list; a cycle
 * in it is treated as visible rather than looping.
 */
export function isOptionVisible(
  spec: OptionSpec,
  opts: Record<string, unknown>,
  specs: readonly OptionSpec[] = [],
  seen: ReadonlySet<string> = new Set(),
): boolean {
  if (!visibilityHolds(spec.visibleWhen, opts)) return false;
  if (spec.visibleWhen === undefined || seen.has(spec.id)) return true;
  const conditions = Array.isArray(spec.visibleWhen) ? spec.visibleWhen : [spec.visibleWhen];
  const nextSeen = new Set(seen).add(spec.id);
  for (const condition of conditions) {
    const parent = specs.find((other) => other.id === condition.option);
    if (parent && !isOptionVisible(parent, opts, specs, nextSeen)) return false;
  }
  return true;
}

/** The options the panel shows right now, in declaration order. */
export function visibleOptions(
  specs: readonly OptionSpec[] | undefined,
  opts: Record<string, unknown>,
): OptionSpec[] {
  return (specs ?? []).filter((spec) => isOptionVisible(spec, opts, specs ?? []));
}

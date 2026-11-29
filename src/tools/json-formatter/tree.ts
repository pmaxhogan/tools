/**
 * The data behind the tree view: flattening a parsed document into the rows
 * that are currently visible, searching it, naming a node's path, and counting
 * what is in it.
 *
 * Everything walks with an explicit stack, never recursion, so a pathological
 * document (an array nested ten thousand deep) cannot overflow the call stack.
 * Only expanded containers are ever walked by `buildRows`, which is what keeps
 * a 100,000 node document cheap: a collapsed subtree costs one row.
 *
 * Pure: no DOM, no globals.
 */

export type JsonType = "object" | "array" | "string" | "number" | "boolean" | "null";
export type PathSegment = string | number;

export function typeOfJson(value: unknown): JsonType {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return "array";
  const t = typeof value;
  if (t === "object") return "object";
  if (t === "string") return "string";
  if (t === "number") return "number";
  if (t === "boolean") return "boolean";
  return "null";
}

/* ------------------------------------------------------------------ *
 * paths
 * ------------------------------------------------------------------ */

function pointerSegment(segment: PathSegment): string {
  return String(segment).replace(/~/g, "~0").replace(/\//g, "~1");
}

/** RFC 6901 JSON Pointer for a path. The root is the empty string. Doubles as the node id. */
export function toPointer(path: readonly PathSegment[]): string {
  let out = "";
  for (const segment of path) out += "/" + pointerSegment(segment);
  return out;
}

const SIMPLE_KEY = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** JSONPath for a path: `$.items[0]["odd key"]`. */
export function toJsonPath(path: readonly PathSegment[]): string {
  let out = "$";
  for (const segment of path) {
    if (typeof segment === "number") out += `[${segment}]`;
    else if (SIMPLE_KEY.test(segment)) out += `.${segment}`;
    else out += `[${JSON.stringify(segment)}]`;
  }
  return out;
}

/** Ids of every ancestor container of a path, root first. Excludes the node itself. */
export function ancestorIds(path: readonly PathSegment[]): string[] {
  const out: string[] = [""];
  let id = "";
  for (let i = 0; i < path.length - 1; i++) {
    id += "/" + pointerSegment(path[i]);
    out.push(id);
  }
  return path.length === 0 ? [] : out;
}

/* ------------------------------------------------------------------ *
 * rows
 * ------------------------------------------------------------------ */

export interface TreeRow {
  /** JSON Pointer of the node; unique within a document. */
  id: string;
  path: PathSegment[];
  depth: number;
  /** Object key or array index; null for the root. */
  key: PathSegment | null;
  type: JsonType;
  /** True for a non-empty object or array. */
  expandable: boolean;
  expanded: boolean;
  /** Key count or item count for containers, 0 otherwise. */
  size: number;
  /** The value as JSON text for primitives (clipped), empty for containers. */
  preview: string;
  value: unknown;
}

/** Longest primitive preview a row carries. The full value is still on `value`. */
export const PREVIEW_LIMIT = 240;

function previewOf(value: unknown, type: JsonType): string {
  if (type === "object" || type === "array") return "";
  if (type === "string") {
    const s = value as string;
    if (s.length > PREVIEW_LIMIT)
      return JSON.stringify(s.slice(0, PREVIEW_LIMIT)).slice(0, -1) + '..."';
    return JSON.stringify(s);
  }
  return type === "null" ? "null" : String(value);
}

function sizeOf(value: unknown, type: JsonType): number {
  if (type === "array") return (value as unknown[]).length;
  if (type === "object") return Object.keys(value as object).length;
  return 0;
}

function makeRow(
  value: unknown,
  path: PathSegment[],
  id: string,
  key: PathSegment | null,
  expanded: ReadonlySet<string>,
): TreeRow {
  const type = typeOfJson(value);
  const size = sizeOf(value, type);
  const expandable = size > 0;
  return {
    id,
    path,
    depth: path.length,
    key,
    type,
    expandable,
    expanded: expandable && expanded.has(id),
    size,
    preview: previewOf(value, type),
    value,
  };
}

/**
 * The rows visible given the set of expanded node ids, in document order.
 * `limit` caps the result so a runaway "expand all" cannot build millions of
 * rows; the second return value says whether the cap was hit.
 */
export function buildRows(
  root: unknown,
  expanded: ReadonlySet<string>,
  limit = 500_000,
): { rows: TreeRow[]; truncated: boolean } {
  const rows: TreeRow[] = [];
  // Each frame is a container whose children are being emitted.
  interface Frame {
    value: unknown;
    path: PathSegment[];
    id: string;
    keys: string[] | null;
    index: number;
    length: number;
  }
  const stack: Frame[] = [];

  const open = (row: TreeRow) => {
    const keys = row.type === "object" ? Object.keys(row.value as object) : null;
    stack.push({
      value: row.value,
      path: row.path,
      id: row.id,
      keys,
      index: 0,
      length: keys ? keys.length : (row.value as unknown[]).length,
    });
  };

  const rootRow = makeRow(root, [], "", null, expanded);
  rows.push(rootRow);
  if (rootRow.expanded) open(rootRow);

  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.index >= frame.length) {
      stack.pop();
      continue;
    }
    if (rows.length >= limit) return { rows, truncated: true };
    const key: PathSegment = frame.keys ? frame.keys[frame.index] : frame.index;
    const child = frame.keys
      ? (frame.value as Record<string, unknown>)[key as string]
      : (frame.value as unknown[])[key as number];
    frame.index++;
    const row = makeRow(
      child,
      [...frame.path, key],
      frame.id + "/" + pointerSegment(key),
      key,
      expanded,
    );
    rows.push(row);
    if (row.expanded) open(row);
  }
  return { rows, truncated: false };
}

/**
 * Ids of every non-empty container shallower than `maxDepth` (the root is
 * depth 0), for "expand to level N" and "expand all" (pass Infinity).
 * Stops collecting at `cap` ids and reports it.
 */
export function collectExpandable(
  root: unknown,
  maxDepth: number,
  cap = 200_000,
): { ids: Set<string>; capped: boolean } {
  const ids = new Set<string>();
  const stack: { value: unknown; id: string; depth: number }[] = [
    { value: root, id: "", depth: 0 },
  ];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.depth >= maxDepth) continue;
    const type = typeOfJson(node.value);
    if (type !== "object" && type !== "array") continue;
    if (sizeOf(node.value, type) === 0) continue;
    if (ids.size >= cap) return { ids, capped: true };
    ids.add(node.id);
    if (type === "array") {
      const arr = node.value as unknown[];
      for (let i = arr.length - 1; i >= 0; i--) {
        const child = arr[i];
        if (child !== null && typeof child === "object") {
          stack.push({ value: child, id: `${node.id}/${i}`, depth: node.depth + 1 });
        }
      }
    } else {
      const obj = node.value as Record<string, unknown>;
      const keys = Object.keys(obj);
      for (let i = keys.length - 1; i >= 0; i--) {
        const child = obj[keys[i]];
        if (child !== null && typeof child === "object") {
          stack.push({
            value: child,
            id: node.id + "/" + pointerSegment(keys[i]),
            depth: node.depth + 1,
          });
        }
      }
    }
  }
  return { ids, capped: false };
}

/* ------------------------------------------------------------------ *
 * search
 * ------------------------------------------------------------------ */

export interface TreeMatch {
  id: string;
  path: PathSegment[];
  /** Whether the key, the value, or both matched. */
  where: "key" | "value" | "both";
}

/**
 * Case insensitive substring search over object keys and primitive values, in
 * document order. Stops at `cap` matches and reports it.
 */
export function searchTree(
  root: unknown,
  query: string,
  cap = 5000,
): { matches: TreeMatch[]; capped: boolean } {
  const needle = query.trim().toLowerCase();
  const matches: TreeMatch[] = [];
  if (needle === "") return { matches, capped: false };

  interface Node {
    value: unknown;
    path: PathSegment[];
    key: PathSegment | null;
  }
  const stack: Node[] = [{ value: root, path: [], key: null }];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const type = typeOfJson(node.value);
    const keyHit = typeof node.key === "string" && node.key.toLowerCase().includes(needle);
    let valueHit = false;
    if (type !== "object" && type !== "array") {
      const text = type === "string" ? (node.value as string) : String(node.value);
      valueHit = text.toLowerCase().includes(needle);
    }
    if (keyHit || valueHit) {
      if (matches.length >= cap) return { matches, capped: true };
      matches.push({
        id: toPointer(node.path),
        path: node.path,
        where: keyHit && valueHit ? "both" : keyHit ? "key" : "value",
      });
    }
    if (type === "array") {
      const arr = node.value as unknown[];
      for (let i = arr.length - 1; i >= 0; i--) {
        stack.push({ value: arr[i], path: [...node.path, i], key: i });
      }
    } else if (type === "object") {
      const obj = node.value as Record<string, unknown>;
      const keys = Object.keys(obj);
      for (let i = keys.length - 1; i >= 0; i--) {
        stack.push({ value: obj[keys[i]], path: [...node.path, keys[i]], key: keys[i] });
      }
    }
  }
  return { matches, capped: false };
}

/* ------------------------------------------------------------------ *
 * stats and transforms
 * ------------------------------------------------------------------ */

export interface JsonStats {
  /** Every value, containers included. */
  nodes: number;
  objects: number;
  arrays: number;
  strings: number;
  numbers: number;
  booleans: number;
  nulls: number;
  /** Total object keys across the document. */
  keys: number;
  /** Nesting depth: a bare primitive is 0, `{}` or `[]` is 1. */
  maxDepth: number;
}

export function jsonStats(root: unknown): JsonStats {
  const stats: JsonStats = {
    nodes: 0,
    objects: 0,
    arrays: 0,
    strings: 0,
    numbers: 0,
    booleans: 0,
    nulls: 0,
    keys: 0,
    maxDepth: 0,
  };
  const stack: { value: unknown; depth: number }[] = [{ value: root, depth: 0 }];
  while (stack.length > 0) {
    const { value, depth } = stack.pop()!;
    stats.nodes++;
    const type = typeOfJson(value);
    switch (type) {
      case "object": {
        stats.objects++;
        if (depth + 1 > stats.maxDepth) stats.maxDepth = depth + 1;
        const obj = value as Record<string, unknown>;
        for (const key of Object.keys(obj)) {
          stats.keys++;
          stack.push({ value: obj[key], depth: depth + 1 });
        }
        break;
      }
      case "array": {
        stats.arrays++;
        if (depth + 1 > stats.maxDepth) stats.maxDepth = depth + 1;
        const arr = value as unknown[];
        for (let i = 0; i < arr.length; i++) stack.push({ value: arr[i], depth: depth + 1 });
        break;
      }
      case "string":
        stats.strings++;
        break;
      case "number":
        stats.numbers++;
        break;
      case "boolean":
        stats.booleans++;
        break;
      default:
        stats.nulls++;
    }
  }
  return stats;
}

/**
 * A copy of the document with every object's keys in ascending order (plain
 * code unit comparison, so the result is the same on every machine). Arrays
 * keep their order: reordering items would change the data.
 */
export function sortKeysDeep(root: unknown): unknown {
  // Post-order with an explicit stack: build each container after its children.
  interface Frame {
    source: unknown;
    target: Record<string, unknown> | unknown[];
    keys: string[] | null;
    index: number;
  }
  const make = (value: unknown): Frame | null => {
    if (Array.isArray(value)) return { source: value, target: [], keys: null, index: 0 };
    if (value !== null && typeof value === "object") {
      const keys = Object.keys(value as object).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return { source: value, target: {}, keys, index: 0 };
    }
    return null;
  };
  const rootFrame = make(root);
  if (!rootFrame) return root;
  const stack: Frame[] = [rootFrame];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    const length = frame.keys ? frame.keys.length : (frame.source as unknown[]).length;
    if (frame.index >= length) {
      stack.pop();
      continue;
    }
    const key = frame.keys ? frame.keys[frame.index] : frame.index;
    const child = frame.keys
      ? (frame.source as Record<string, unknown>)[key as string]
      : (frame.source as unknown[])[key as number];
    frame.index++;
    const childFrame = make(child);
    const value = childFrame ? childFrame.target : child;
    if (frame.keys) {
      // defineProperty so a key named __proto__ stays an own data property.
      Object.defineProperty(frame.target, key as string, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } else {
      (frame.target as unknown[]).push(value);
    }
    if (childFrame) stack.push(childFrame);
  }
  return rootFrame.target;
}

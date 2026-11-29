/**
 * The panel's side of the SVG optimizer: a named set of SVGO switches, three
 * presets over them, and the "copy as" exporters. `run()` in index.ts keeps the
 * small five-option contract for the API; this module is the same engine with
 * every switch exposed.
 */
import { optimize, type Config } from "svgo/browser";
import { describeParseError } from "./index";

/** One switch the panel can flip. `on` means the optimization is applied. */
export interface SvgToggle {
  id: string;
  label: string;
  group: "Cleanup" | "Structure" | "Shapes and paths" | "Risky";
  /** One line on what it does. */
  hint: string;
  /** Set when turning it ON can change how or where the image renders. */
  risk?: string;
  /** SVGO plugin name. */
  plugin: string;
  /** True when the plugin is part of preset-default (so OFF is an override). */
  inPreset: boolean;
}

export const SVG_TOGGLES: SvgToggle[] = [
  {
    id: "comments",
    label: "Remove comments",
    group: "Cleanup",
    hint: "Drops <!-- --> comments, including editor banners.",
    plugin: "removeComments",
    inPreset: true,
  },
  {
    id: "metadata",
    label: "Remove metadata",
    group: "Cleanup",
    hint: "Drops <metadata> blocks (RDF, license and author records).",
    plugin: "removeMetadata",
    inPreset: true,
  },
  {
    id: "editorData",
    label: "Remove editor data",
    group: "Cleanup",
    hint: "Drops Inkscape, Illustrator and Sketch namespaces and their attributes.",
    plugin: "removeEditorsNSData",
    inPreset: true,
  },
  {
    id: "desc",
    label: "Remove <desc>",
    group: "Cleanup",
    hint: "Drops descriptions that only hold editor boilerplate.",
    plugin: "removeDesc",
    inPreset: true,
  },
  {
    id: "defaults",
    label: "Remove default values",
    group: "Cleanup",
    hint: "Drops attributes that only restate the SVG default.",
    plugin: "removeUnknownsAndDefaults",
    inPreset: true,
  },
  {
    id: "sortAttrs",
    label: "Sort attributes",
    group: "Cleanup",
    hint: "Orders attributes consistently, which helps gzip a little.",
    plugin: "sortAttrs",
    inPreset: true,
  },
  {
    id: "collapseGroups",
    label: "Collapse groups",
    group: "Structure",
    hint: "Removes <g> wrappers that add nothing.",
    plugin: "collapseGroups",
    inPreset: true,
  },
  {
    id: "emptyContainers",
    label: "Remove empty containers",
    group: "Structure",
    hint: "Drops empty <g>, <defs> and similar elements.",
    plugin: "removeEmptyContainers",
    inPreset: true,
  },
  {
    id: "inlineStyles",
    label: "Inline <style> rules",
    group: "Structure",
    hint: "Moves single-use CSS rules onto the elements they style.",
    plugin: "inlineStyles",
    inPreset: true,
  },
  {
    id: "minifyStyles",
    label: "Minify CSS",
    group: "Structure",
    hint: "Minifies whatever stays inside <style>.",
    plugin: "minifyStyles",
    inPreset: true,
  },
  {
    id: "convertColors",
    label: "Shorten colors",
    group: "Shapes and paths",
    hint: "Rewrites rgb() and long hex colors to their shortest form.",
    plugin: "convertColors",
    inPreset: true,
  },
  {
    id: "convertPathData",
    label: "Optimize path data",
    group: "Shapes and paths",
    hint: "Rounds and rewrites path commands. The biggest saving on most files.",
    plugin: "convertPathData",
    inPreset: true,
  },
  {
    id: "convertTransform",
    label: "Simplify transforms",
    group: "Shapes and paths",
    hint: "Collapses chained transforms into one.",
    plugin: "convertTransform",
    inPreset: true,
  },
  {
    id: "convertShapeToPath",
    label: "Shapes to paths",
    group: "Shapes and paths",
    hint: "Rewrites rect, line and polygon as shorter path data.",
    plugin: "convertShapeToPath",
    inPreset: true,
  },
  {
    id: "mergePaths",
    label: "Merge paths",
    group: "Shapes and paths",
    hint: "Joins neighboring paths that share the same styling.",
    plugin: "mergePaths",
    inPreset: true,
  },
  {
    id: "cleanupIds",
    label: "Minify and remove ids",
    group: "Risky",
    hint: "Shortens ids and drops unused ones.",
    risk: "Breaks CSS, scripts, ARIA references and <use> links from outside the file that point at an id.",
    plugin: "cleanupIds",
    inPreset: true,
  },
  {
    id: "hiddenElems",
    label: "Remove hidden elements",
    group: "Structure",
    hint: "Drops elements with display:none or zero size. Turn it off if a script reveals them later.",
    plugin: "removeHiddenElems",
    inPreset: true,
  },
  {
    id: "removeViewBox",
    label: "Remove viewBox",
    group: "Risky",
    hint: "Drops viewBox when it matches width and height.",
    risk: "The image stops scaling to its container, so it can be cropped when resized with CSS.",
    plugin: "removeViewBox",
    inPreset: false,
  },
  {
    id: "removeDimensions",
    label: "Remove width and height",
    group: "Risky",
    hint: "Drops width and height (keeping viewBox) so the image fills its container.",
    risk: "The image has no intrinsic size any more: it renders at the size CSS gives it, or 300 by 150 with none.",
    plugin: "removeDimensions",
    inPreset: false,
  },
  {
    id: "removeTitle",
    label: "Remove <title>",
    group: "Risky",
    hint: "Drops title elements.",
    risk: "Removes the accessible name and the hover tooltip of the image.",
    plugin: "removeTitle",
    inPreset: false,
  },
  {
    id: "removeScripts",
    label: "Remove scripts",
    group: "Risky",
    hint: "Drops <script> elements, event handler attributes and javascript: links.",
    risk: "An interactive or animated-by-script SVG stops working.",
    plugin: "removeScripts",
    inPreset: false,
  },
  {
    id: "removeRasterImages",
    label: "Remove raster images",
    group: "Risky",
    hint: "Drops embedded PNG and JPEG <image> elements.",
    risk: "Any embedded photo or texture disappears from the picture.",
    plugin: "removeRasterImages",
    inPreset: false,
  },
  {
    id: "removeXMLNS",
    label: "Remove xmlns",
    group: "Risky",
    hint: "Drops the xmlns attribute, for SVG pasted inline into HTML.",
    risk: "The result no longer opens as a standalone .svg file or in an <img> tag.",
    plugin: "removeXMLNS",
    inPreset: false,
  },
];

export type SvgPresetId = "safe" | "balanced" | "aggressive";

/** Toggle ids that are ON in each preset. */
const SAFE_ON = ["comments", "metadata", "editorData", "desc", "defaults", "emptyContainers"];
const BALANCED_ON = SVG_TOGGLES.filter((t) => t.inPreset && t.id !== "cleanupIds").map((t) => t.id);
const AGGRESSIVE_ON = [...BALANCED_ON, "cleanupIds", "removeDimensions"];

export const SVG_PRESETS: Record<
  SvgPresetId,
  { label: string; hint: string; on: string[]; precision: number }
> = {
  safe: {
    label: "Safe",
    hint: "Strips editor cruft only. Geometry and structure are left alone.",
    on: SAFE_ON,
    precision: 5,
  },
  balanced: {
    label: "Balanced",
    hint: "SVGO defaults with ids kept. Right for almost every icon and illustration.",
    on: BALANCED_ON,
    precision: 3,
  },
  aggressive: {
    label: "Aggressive",
    hint: "Everything in Balanced plus id minification, fixed size removal and lower precision.",
    on: AGGRESSIVE_ON,
    precision: 2,
  },
};

export interface SvgPanelConfig {
  /** Ids of the toggles that are switched on. */
  on: string[];
  /** Decimal places kept in numbers, 0 to 8. */
  precision: number;
  multipass: boolean;
  pretty: boolean;
}

export function presetConfig(id: SvgPresetId): SvgPanelConfig {
  const preset = SVG_PRESETS[id];
  return { on: [...preset.on], precision: preset.precision, multipass: true, pretty: false };
}

/** Which preset a config matches exactly, or null for a custom mix. */
export function matchingPreset(config: SvgPanelConfig): SvgPresetId | null {
  const mine = [...config.on].sort().join(",");
  for (const id of Object.keys(SVG_PRESETS) as SvgPresetId[]) {
    const preset = SVG_PRESETS[id];
    if (preset.precision === config.precision && [...preset.on].sort().join(",") === mine) {
      return id;
    }
  }
  return null;
}

/** The risk notes of every risky toggle that is currently on. */
export function activeRisks(config: SvgPanelConfig): { label: string; risk: string }[] {
  const on = new Set(config.on);
  return SVG_TOGGLES.filter((t) => t.risk && on.has(t.id)).map((t) => ({
    label: t.label,
    risk: t.risk as string,
  }));
}

/** Compact share form of the toggle set: the ids joined with dots. */
export function encodeToggles(on: string[]): string {
  const known = new Set(SVG_TOGGLES.map((t) => t.id));
  return on.filter((id) => known.has(id)).join(".");
}

export function decodeToggles(raw: string): string[] {
  const known = new Set(SVG_TOGGLES.map((t) => t.id));
  return raw.split(".").filter((id) => known.has(id));
}

export function buildPanelConfig(config: SvgPanelConfig): Config {
  const on = new Set(config.on);
  const overrides: Record<string, false> = {};
  const extra: string[] = [];
  for (const toggle of SVG_TOGGLES) {
    if (toggle.inPreset) {
      if (!on.has(toggle.id)) overrides[toggle.plugin] = false;
    } else if (on.has(toggle.id)) {
      extra.push(toggle.plugin);
    }
  }
  const precision = Math.min(8, Math.max(0, Math.round(config.precision)));
  return {
    multipass: config.multipass,
    floatPrecision: precision,
    plugins: [{ name: "preset-default", params: { overrides } }, ...extra] as Config["plugins"],
    js2svg: config.pretty ? { pretty: true, indent: 2 } : undefined,
  };
}

export interface SvgOutcome {
  ok: boolean;
  /** Optimized markup; empty when `ok` is false. */
  svg: string;
  /** Plain-words parse error when `ok` is false. */
  error?: string;
  beforeBytes: number;
  afterBytes: number;
}

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Runs SVGO with the panel's switches. Never throws. */
export function optimizeSvg(source: string, config: SvgPanelConfig): SvgOutcome {
  const input = (source ?? "").trim();
  // Measured on the text as given, trailing newline included, so the figure
  // matches the Source pane header and the size of the file on disk.
  const beforeBytes = utf8Length(source ?? "");
  const fail = (error: string): SvgOutcome => ({
    ok: false,
    svg: "",
    error,
    beforeBytes,
    afterBytes: 0,
  });
  if (!input) return fail("There is no SVG markup here.");
  if (!/<svg[\s>]/i.test(input)) return fail("This does not look like SVG markup.");
  try {
    const result = optimize(input, buildPanelConfig(config)) as { data?: string; error?: string };
    if (result.error != null) return fail(describeParseError(String(result.error)));
    const svg = result.data ?? "";
    return { ok: true, svg, beforeBytes, afterBytes: utf8Length(svg) };
  } catch (e) {
    return fail(describeParseError(e instanceof Error ? e.message : String(e)));
  }
}

/** "62.4% smaller", "3.1% larger" or "same size". */
export function describeSaving(before: number, after: number): string {
  if (before <= 0 || before === after) return "same size";
  const percent = (Math.abs(before - after) / before) * 100;
  return `${percent.toFixed(1)}% ${after < before ? "smaller" : "larger"}`;
}

/**
 * A compact `data:image/svg+xml,` URI. Only the characters that are unsafe in
 * a URL or inside a double-quoted CSS url() are escaped, which is far shorter
 * than base64 and still gzips well.
 */
export function svgToDataUri(svg: string): string {
  const body = svg
    .trim()
    .replace(/\s+/g, " ")
    .replace(/"/g, "'")
    .replace(/%/g, "%25")
    .replace(/#/g, "%23")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E")
    .replace(/\{/g, "%7B")
    .replace(/\}/g, "%7D");
  return `data:image/svg+xml,${body}`;
}

export function svgToCssBackground(svg: string): string {
  return `background-image: url("${svgToDataUri(svg)}");`;
}

const JSX_RENAMES: Record<string, string> = {
  class: "className",
  for: "htmlFor",
  tabindex: "tabIndex",
  "xlink:href": "xlinkHref",
  "xml:space": "xmlSpace",
  "xml:lang": "xmlLang",
  "xmlns:xlink": "xmlnsXlink",
};

function camel(name: string): string {
  return name.replace(/[-:]([a-z])/g, (_, c: string) => c.toUpperCase());
}

function styleToJsx(css: string): string {
  const pairs = css
    .split(";")
    .map((decl) => decl.trim())
    .filter(Boolean)
    .map((decl) => {
      const colon = decl.indexOf(":");
      if (colon < 0) return null;
      const prop = decl.slice(0, colon).trim();
      const value = decl.slice(colon + 1).trim();
      const key = prop.startsWith("--") ? `"${prop}"` : camel(prop);
      return `${key}: ${JSON.stringify(value)}`;
    })
    .filter((pair): pair is string => pair !== null);
  return `{{ ${pairs.join(", ")} }}`;
}

/**
 * Rewrites SVG markup so it can be pasted into a React component: attribute
 * names become their JSX spellings, `style` strings become objects, comments
 * and the XML prolog are dropped. `data-` and `aria-` attributes are kept as
 * they are, which is what JSX expects.
 */
export function svgToJsx(svg: string): string {
  const body = svg
    .replace(/<\?xml[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();
  // Text with braces (CSS in a surviving <style>, mostly) would parse as a JSX
  // expression, so it goes in as a template literal instead. A <style> body is
  // set aside whole first (CDATA wrappers dropped, since they are XML only),
  // because CSS may hold ">" or "<" that a text scan would split on. The
  // placeholder uses NUL, which cannot occur in SVG text.
  const literal = (text: string): string =>
    `{\`${text.replace(/[\\`]/g, "\\$&").replace(/\$\{/g, "\\${")}\`}`;
  const nul = String.fromCharCode(0);
  const styles: string[] = [];
  const parked = body.replace(
    /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
    (_m, open: string, css: string, close: string) => {
      const plain = css.replace(/<!\[CDATA\[|\]\]>/g, "");
      if (!plain.trim()) return `${open}${close}`;
      styles.push(literal(plain));
      return `${open}${nul}${styles.length - 1}${nul}${close}`;
    },
  );
  // Plain text first, then CDATA text: the other order would wrap twice.
  const braced = parked.replace(
    /(^|>)([^<>]*[{}][^<>]*)(?=<)/g,
    (_m, lead: string, text: string) => `${lead}${literal(text)}`,
  );
  const texts = braced.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_m, text: string) => literal(text));
  const tagged = texts.replace(
    /<([A-Za-z][\w:.-]*)((?:\s+[^<>]*?)?)(\/?)>/g,
    (_tag, name, attrs, close) => {
      const rewritten = String(attrs).replace(
        /([A-Za-z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g,
        (_attr, rawName: string, _quoted: string, dq?: string, sq?: string) => {
          const value = dq ?? sq ?? "";
          if (rawName === "style") return `style=${styleToJsx(value)}`;
          if (/^(data|aria)-/.test(rawName)) return `${rawName}="${value}"`;
          const jsxName = JSX_RENAMES[rawName] ?? camel(rawName);
          return /[{}]/.test(value)
            ? `${jsxName}={${JSON.stringify(value)}}`
            : `${jsxName}="${value.replace(/"/g, "&quot;")}"`;
        },
      );
      return `<${name}${rewritten}${close ? " /" : ""}>`;
    },
  );
  return tagged.replace(
    new RegExp(`${nul}(\\d+)${nul}`, "g"),
    (_m, index: string) => styles[Number(index)] ?? "",
  );
}

/** "logo.svg" becomes "logo.min.svg"; a name with no extension gains one. */
export function optimizedFileName(name: string): string {
  const base = (name || "image.svg").replace(/\.svgz?$/i, "").replace(/\.min$/i, "");
  return `${base || "image"}.min.svg`;
}

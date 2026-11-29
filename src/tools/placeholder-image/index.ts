import { ToolError, type ToolLogic } from "../types";

export interface PlaceholderOpts {
  width: number;
  height: number;
  background: string;
  foreground: string;
  label: string;
  /** Label size in pixels. 0 or missing keeps the automatic size. */
  fontSize?: number;
  [key: string]: unknown;
}

export type PlaceholderResult = Record<string, string>;

const MIN_SIZE = 1;
const MAX_SIZE = 4000;
const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Validate & normalize a hex color option, naming the bad value on failure. */
function validateHexColor(value: string, fieldLabel: string): string {
  const v = (value ?? "").trim();
  if (!HEX_COLOR_RE.test(v))
    throw new ToolError(
      "invalid-color",
      `"${value}" is not a valid hex color for ${fieldLabel}.`,
      "Use a hex color like #e2e8f0 (6-digit) or #fff (3-digit).",
    );
  return v;
}

/** Validate a size option is an integer within [MIN_SIZE, MAX_SIZE]. */
function validateSize(value: number, fieldLabel: string): number {
  const n = Math.floor(value);
  if (!Number.isFinite(n) || n < MIN_SIZE || n > MAX_SIZE)
    throw new ToolError(
      "invalid-size",
      `${fieldLabel} must be a whole number between ${MIN_SIZE} and ${MAX_SIZE}, got ${value}.`,
      `Choose a ${fieldLabel.toLowerCase()} between ${MIN_SIZE} and ${MAX_SIZE}.`,
    );
  return n;
}

/** Escape text for safe placement inside SVG element content. */
function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** The size the label gets when none is asked for: a tenth of the short side. */
export function autoFontSize(width: number, height: number): number {
  return Math.max(12, Math.round(Math.min(width, height) * 0.1));
}

/**
 * A label size that keeps the text inside the image. Starts from the
 * automatic size and shrinks until the label, estimated at 0.6 em per
 * character, fits within 90% of the width. Never below 6px.
 */
export function fitFontSize(width: number, height: number, label: string): number {
  const base = autoFontSize(width, height);
  const chars = Math.max(1, [...label].length);
  const fit = Math.floor((width * 0.9) / (chars * 0.6));
  return Math.max(6, Math.min(base, fit, Math.floor(height * 0.9)));
}

/** "#abc" to "#aabbcc", lower case; null when the value is not a hex color. */
export function normalizeHex(value: string): string | null {
  const v = (value ?? "").trim().toLowerCase();
  if (!HEX_COLOR_RE.test(v)) return null;
  if (v.length === 7) return v;
  return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
}

/** The label a blank label box stands for. */
export function defaultLabel(width: number, height: number): string {
  return `${width}×${height}`;
}

export interface SizePreset {
  label: string;
  width: number;
  height: number;
}

export const SIZE_PRESETS: SizePreset[] = [
  { label: "Square", width: 512, height: 512 },
  { label: "Avatar", width: 128, height: 128 },
  { label: "Thumbnail", width: 320, height: 180 },
  { label: "4:3", width: 800, height: 600 },
  { label: "HD 720p", width: 1280, height: 720 },
  { label: "Full HD", width: 1920, height: 1080 },
  { label: "Open Graph", width: 1200, height: 630 },
  { label: "Phone", width: 390, height: 844 },
  { label: "Banner", width: 1500, height: 500 },
];

/** Height that keeps `ratio` (width / height) for a new width, and the reverse. */
export function lockedHeight(width: number, ratio: number): number {
  return Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(width / ratio)));
}
export function lockedWidth(height: number, ratio: number): number {
  return Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(height * ratio)));
}

/**
 * The curl-able URL for the same image settings: the query string the
 * /api/placeholder-image endpoint reads. Defaults are left out.
 */
export function apiQuery(opts: PlaceholderOpts): string {
  const params = new URLSearchParams();
  if (opts.width !== 600) params.set("width", String(opts.width));
  if (opts.height !== 400) params.set("height", String(opts.height));
  if (opts.background && opts.background !== "#e2e8f0") params.set("background", opts.background);
  if (opts.foreground && opts.foreground !== "#64748b") params.set("foreground", opts.foreground);
  if (opts.label) params.set("label", opts.label);
  if (opts.fontSize) params.set("fontSize", String(opts.fontSize));
  const query = params.toString();
  return query ? `/api/placeholder-image?${query}` : "/api/placeholder-image";
}

/** Build the SVG markup for the placeholder image. */
function buildSvg(
  width: number,
  height: number,
  background: string,
  foreground: string,
  label: string,
  size = 0,
): string {
  const fontSize = size > 0 ? size : autoFontSize(width, height);
  const safeLabel = escapeXml(label);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${safeLabel}">
  <rect width="100%" height="100%" fill="${background}"/>
  <text x="50%" y="50%" fill="${foreground}" font-family="system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif" font-size="${fontSize}" text-anchor="middle" dominant-baseline="middle">${safeLabel}</text>
</svg>`;
}

/**
 * Percent-encode an SVG string for use in a `data:image/svg+xml,` URI.
 * Encodes only what's necessary (%, #, <, >, ", and whitespace runs) so the
 * payload stays compact and readable, per the common data-URI-SVG technique.
 */
export function encodeSvgForDataUri(svg: string): string {
  const collapsed = svg.trim().replace(/\s+/g, " ");
  return collapsed
    .replace(/%/g, "%25")
    .replace(/#/g, "%23")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E")
    .replace(/"/g, "%22")
    .replace(/ /g, "%20");
}

export function run(_input: undefined, opts: PlaceholderOpts): PlaceholderResult {
  const width = validateSize(opts.width ?? 600, "Width");
  const height = validateSize(opts.height ?? 400, "Height");
  const background = validateHexColor(opts.background || "#e2e8f0", "background");
  const foreground = validateHexColor(opts.foreground || "#64748b", "foreground");
  const label = (opts.label ?? "").trim() || `${width}×${height}`;

  const rawSize = Math.floor(Number(opts.fontSize ?? 0));
  if (!Number.isFinite(rawSize) || rawSize < 0 || rawSize > 1000)
    throw new ToolError(
      "invalid-size",
      `Text size must be a whole number between 0 and 1000, got ${opts.fontSize}.`,
      "Use 0 for the automatic size, or a pixel size up to 1000.",
    );

  const svg = buildSvg(width, height, background, foreground, label, rawSize);
  const dataUri = `data:image/svg+xml,${encodeSvgForDataUri(svg)}`;
  const htmlImg = `<img src="${dataUri}" width="${width}" height="${height}" alt="${escapeXml(label)}" />`;
  const cssBackground = `background-image: url("${dataUri}");`;

  return {
    "SVG markup": svg,
    "Data URI": dataUri,
    "HTML img tag": htmlImg,
    "CSS background": cssBackground,
  };
}

export default { run } satisfies ToolLogic<undefined, PlaceholderResult, PlaceholderOpts>;

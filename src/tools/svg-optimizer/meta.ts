import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "svg-optimizer",
  icon: "Feather",
  matrixSlug: "svg-optimize",
  name: "SVG Optimizer",
  description:
    "Run SVGO in your browser to shrink SVG files, with a side by side preview and before and after sizes.",
  category: "Images",
  keywords: [
    "svg optimizer",
    "svgo online",
    "compress svg",
    "minify svg",
    "svg cleaner",
    "reduce svg file size",
    "optimize svg online",
    "svg file size reducer",
  ],
  searchTerms: [
    "shrink svg",
    "svg minifier",
    "clean up svg code",
    "remove svg metadata",
    "svgomg alternative",
    "svg file compressor",
    "reduce svg size",
    "strip inkscape metadata",
    "illustrator svg cleanup",
    "svg path optimizer",
    "svgomg online",
    "figma svg export cleanup",
    "svg comment remover",
  ],
  input: "image/svg+xml",
  output: "application/json",
  inputPlaceholder: "Paste SVG markup or drop an .svg file",
  options: [
    {
      kind: "boolean",
      id: "multipass",
      label: "Multipass (repeat until no smaller)",
      default: true,
    },
    {
      kind: "number",
      id: "precision",
      label: "Decimal precision",
      default: 3,
      min: 0,
      max: 8,
    },
    {
      kind: "boolean",
      id: "keepViewBox",
      label: "Keep viewBox (preserves responsive scaling)",
      default: true,
    },
    { kind: "boolean", id: "pretty", label: "Pretty print output", default: false },
    { kind: "boolean", id: "removeIds", label: "Remove unused ids", default: false },
  ],
  examples: [
    {
      label: "Inkscape star icon",
      input:
        '<?xml version="1.0" encoding="UTF-8"?>\n<!-- Created with Inkscape (http://www.inkscape.org/) -->\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="64" height="64" viewBox="0 0 64 64" version="1.1" id="svg1" inkscape:version="1.1.2">\n  <defs id="defs1" />\n  <path inkscape:connector-curvature="0" id="path1" d="M 32.000004,4.0000041 39.021925,25.75621 61.87593,25.755847 43.42631,38.98779 50.445167,60.744831 32.000004,47.51103 13.554841,60.744831 20.573738,38.98779 2.1241175,25.755847 24.978083,25.75621 Z" style="fill:#ffcc00;stroke:#000000;stroke-width:1" />\n</svg>\n',
      opts: {
        multipass: "true",
        precision: "3",
        keepViewBox: "true",
        pretty: "false",
        removeIds: "false",
      },
    },
  ],
  copy: {
    what: "Runs the real SVGO optimizer engine on your SVG, right in your browser, and shows byte level before and after stats. Comments, editor metadata (Inkscape and Illustrator cruft), and redundant precision get stripped, paths get merged and shortened, and the result is a smaller file that still renders identically. A side by side preview shows the original next to the result on a checkerboard, light, or dark background, with the raw and gzipped sizes of each. Three presets (Safe, Balanced, Aggressive) cover most files, and every one of the 23 optimizations can be switched on its own.",
    how: "Drop one or several SVG files, or paste markup into the Source box. Pick a preset, then adjust decimal precision or open the full list of optimizations if you want a different tradeoff (higher precision for detailed illustrations, keep ids for scripts and ARIA references). Compare the two previews, then copy or download the optimized file, or copy it as a data URI, a CSS background, or JSX. A warning appears whenever a setting that can change rendering, such as removing viewBox, is switched on.",
    why: "The popular SVGO web frontends make you upload your artwork to a server, and many of them lag behind the actual SVGO releases with outdated defaults. This tool runs the current SVGO engine locally: your files and inputs never leave your device. The preview draws both versions through an image element, so a script inside an SVG cannot run on the page.",
    faq: [
      {
        q: "Is this the real SVGO, or a reimplementation?",
        a: "It is the actual SVGO engine, the same one that popular web based SVG optimizers wrap around a server upload.",
      },
      {
        q: "Why does it keep the viewBox attribute by default?",
        a: 'Removing viewBox breaks an SVG\'s ability to scale responsively with CSS, so it stays unless you switch on "Remove viewBox" in the Risky group, and the page shows a warning while it is on.',
      },
      {
        q: "Is my SVG file uploaded anywhere?",
        a: "No. Optimization runs entirely in your browser: your files and inputs never leave your device.",
      },
    ],
  },
};

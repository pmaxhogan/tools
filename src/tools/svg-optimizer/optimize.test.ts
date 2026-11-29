import { describe, expect, it } from "vitest";
import {
  SVG_TOGGLES,
  activeRisks,
  decodeToggles,
  describeSaving,
  encodeToggles,
  matchingPreset,
  optimizeSvg,
  optimizedFileName,
  presetConfig,
  svgToCssBackground,
  svgToDataUri,
  svgToJsx,
} from "./optimize";

const SVG = `<?xml version="1.0"?>
<!-- made by hand -->
<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <title>Star</title>
  <g id="layer1"><rect id="box" x="1.123456" y="2.000001" width="10" height="10" style="fill:#ff0000;stroke-width:2"/></g>
  <script>alert(1)</script>
</svg>`;

describe("svg-optimizer panel engine", () => {
  it("shrinks with every preset and keeps the file an svg", () => {
    for (const id of ["safe", "balanced", "aggressive"] as const) {
      const out = optimizeSvg(SVG, presetConfig(id));
      expect(out.ok).toBe(true);
      expect(out.svg).toMatch(/^<svg/);
      expect(out.afterBytes).toBeLessThan(out.beforeBytes);
      expect(out.svg).not.toContain("made by hand");
    }
  });

  it("safe keeps geometry, balanced rewrites it", () => {
    expect(optimizeSvg(SVG, presetConfig("safe")).svg).toContain("<rect");
    expect(optimizeSvg(SVG, presetConfig("balanced")).svg).toContain("<path");
  });

  it("keeps viewBox and title unless the risky switches are on", () => {
    const balanced = optimizeSvg(SVG, presetConfig("balanced")).svg;
    expect(balanced).toContain("viewBox");
    expect(balanced).toContain("<title>");
    expect(balanced).toContain("<script>");
    const risky = presetConfig("balanced");
    risky.on.push("removeViewBox", "removeTitle", "removeScripts");
    const out = optimizeSvg(SVG, risky).svg;
    expect(out).not.toContain("viewBox");
    expect(out).not.toContain("<title>");
    expect(out).not.toContain("<script>");
  });

  it("removes width and height only when asked", () => {
    const config = presetConfig("balanced");
    expect(optimizeSvg(SVG, config).svg).toContain('width="64"');
    config.on.push("removeDimensions");
    const out = optimizeSvg(SVG, config).svg;
    expect(out).not.toContain('width="64"');
    expect(out).toContain("viewBox");
  });

  it("honors precision and pretty printing", () => {
    const config = presetConfig("safe");
    config.precision = 1;
    config.on.push("convertPathData", "convertShapeToPath", "defaults");
    expect(optimizeSvg(SVG, config).svg).not.toContain("1.123456");
    config.pretty = true;
    expect(optimizeSvg(SVG, config).svg).toContain("\n  ");
  });

  it("reports bad input without throwing", () => {
    expect(optimizeSvg("", presetConfig("safe")).ok).toBe(false);
    expect(optimizeSvg("hello", presetConfig("safe")).error).toMatch(/does not look like SVG/);
    const broken = optimizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><g></svg>',
      presetConfig("safe"),
    );
    expect(broken.ok).toBe(false);
    expect(broken.error).toMatch(/line 1/);
  });

  it("names the preset a config matches and lists active risks", () => {
    expect(matchingPreset(presetConfig("balanced"))).toBe("balanced");
    const custom = presetConfig("balanced");
    custom.on.push("removeViewBox");
    expect(matchingPreset(custom)).toBeNull();
    expect(activeRisks(custom).map((r) => r.label)).toEqual(["Remove viewBox"]);
    expect(activeRisks(presetConfig("safe"))).toEqual([]);
    expect(activeRisks(presetConfig("aggressive")).length).toBe(2);
  });

  it("round trips the toggle set through its share form", () => {
    const on = presetConfig("aggressive").on;
    expect(decodeToggles(encodeToggles(on))).toEqual(on);
    expect(decodeToggles("comments.nope.metadata")).toEqual(["comments", "metadata"]);
    expect(new Set(SVG_TOGGLES.map((t) => t.id)).size).toBe(SVG_TOGGLES.length);
  });

  it("describes the saving", () => {
    expect(describeSaving(1000, 376)).toBe("62.4% smaller");
    expect(describeSaving(1000, 1031)).toBe("3.1% larger");
    expect(describeSaving(10, 10)).toBe("same size");
  });

  it("builds a data URI and a CSS background", () => {
    const uri = svgToDataUri(
      '<svg xmlns="http://www.w3.org/2000/svg" fill="#f00"><path d="M0 0"/></svg>',
    );
    expect(uri).toBe(
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='%23f00'%3E%3Cpath d='M0 0'/%3E%3C/svg%3E",
    );
    expect(svgToCssBackground("<svg/>")).toBe(
      'background-image: url("data:image/svg+xml,%3Csvg/%3E");',
    );
  });

  it("rewrites markup for JSX", () => {
    const jsx = svgToJsx(
      '<?xml version="1.0"?><!-- c --><svg xmlns:xlink="http://www.w3.org/1999/xlink" class="icon" aria-hidden="true"><path stroke-width="2" fill-rule="evenodd" style="fill:red;stroke-width:2" d="M0 0"/><use xlink:href="#a"/></svg>',
    );
    expect(jsx).toContain('className="icon"');
    expect(jsx).toContain('aria-hidden="true"');
    expect(jsx).toContain('strokeWidth="2"');
    expect(jsx).toContain('fillRule="evenodd"');
    expect(jsx).toContain('style={{ fill: "red", strokeWidth: "2" }}');
    expect(jsx).toContain('xlinkHref="#a" />');
    expect(jsx).toContain("xmlnsXlink=");
    expect(jsx).not.toContain("<?xml");
    expect(jsx).not.toContain("<!--");
  });

  it("names the optimized file", () => {
    expect(optimizedFileName("logo.svg")).toBe("logo.min.svg");
    expect(optimizedFileName("logo.min.svg")).toBe("logo.min.svg");
    expect(optimizedFileName("")).toBe("image.min.svg");
  });
});

describe("round 2 fixes", () => {
  it("wraps surviving <style> CSS so the JSX stays valid", () => {
    const jsx = svgToJsx(
      '<svg xmlns="http://www.w3.org/2000/svg"><defs><style>.a{fill:#ff0000;}</style></defs><path class="a" d="M0 0h1"/></svg>',
    );
    expect(jsx).toContain("<style>{`.a{fill:#ff0000;}`}</style>");
    expect(jsx).toContain('className="a"');
    const cdata = svgToJsx("<svg><style><![CDATA[.b{stroke:red}]]></style></svg>");
    expect(cdata).toContain("<style>{`.b{stroke:red}`}</style>");
    const child = svgToJsx("<svg><style><![CDATA[.a>.b{fill:red}]]></style></svg>");
    expect(child).toBe("<svg><style>{`.a>.b{fill:red}`}</style></svg>");
    expect(svgToJsx("<svg><text>{x}</text></svg>")).toBe("<svg><text>{`{x}`}</text></svg>");
    expect(svgToJsx("<svg><text><![CDATA[a{b}]]></text></svg>")).toBe(
      "<svg><text>{`a{b}`}</text></svg>",
    );
    expect(svgToJsx("<svg><style>.c{content:`${x}`}</style></svg>")).toContain(
      "{`.c{content:\\`\\${x}\\`}`}",
    );
  });

  it("counts the source bytes exactly as given, trailing newline included", () => {
    const text = `${SVG}\n`;
    const out = optimizeSvg(text, presetConfig("balanced"));
    expect(out.beforeBytes).toBe(new TextEncoder().encode(text).length);
  });
});

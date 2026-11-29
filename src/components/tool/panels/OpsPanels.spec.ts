/**
 * Smoke tests for the four ops and inspection panels: SVG optimizer, systemd
 * unit builder, email header analyzer and smartctl analyzer. Each loads its
 * first-visit state, shows a result, and honors a shared link's fragment.
 * Runs in the "components" vitest project:
 *
 *   npx vitest run --project components src/components/tool/panels/OpsPanels.spec.ts
 */
import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, h, type Component } from "vue";
import { renderToString } from "vue/server-renderer";
import type { ToolMeta } from "@/tools/types";
import { meta as emailMeta } from "@/tools/email-header-analyzer/meta";
import { meta as pressureMeta } from "@/tools/pressure-altitude/meta";
import { meta as smartMeta } from "@/tools/smartctl-analyzer/meta";
import { meta as svgMeta } from "@/tools/svg-optimizer/meta";
import { meta as systemdMeta } from "@/tools/systemd-unit-builder/meta";
import EmailHeaderPanel from "./EmailHeaderPanel.vue";
import PressureAltitudePanel from "./PressureAltitudePanel.vue";
import SmartctlPanel from "./SmartctlPanel.vue";
import SvgOptimizerPanel from "./SvgOptimizerPanel.vue";
import SystemdUnitPanel from "./SystemdUnitPanel.vue";

let wrapper: VueWrapper | null = null;

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(400);
}

async function open(panel: Component, meta: ToolMeta, hash = ""): Promise<VueWrapper> {
  history.replaceState(null, "", hash ? `#${hash}` : window.location.pathname);
  wrapper = mount(panel, {
    props: { meta },
    attachTo: document.body,
    global: { provide: { toolSlug: meta.slug, toolName: meta.name } },
  });
  await settle();
  return wrapper;
}

function areas(w: VueWrapper): HTMLTextAreaElement[] {
  return w.findAll("textarea").map((a) => a.element as HTMLTextAreaElement);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.useRealTimers();
  history.replaceState(null, "", window.location.pathname);
});

describe("SvgOptimizerPanel", () => {
  it("loads the example, optimizes it, and previews both sides through img", async () => {
    const w = await open(SvgOptimizerPanel, svgMeta);
    const [source, result] = areas(w);
    expect(source!.value).toContain("inkscape");
    expect(result!.value.startsWith("<svg")).toBe(true);
    expect(result!.value).not.toContain("inkscape");
    expect(w.text()).toMatch(/\d+(\.\d)?% smaller/);
    const images = w.findAll("img");
    expect(images).toHaveLength(2);
    expect(images[0]!.attributes("src")).toMatch(/^data:image\/svg\+xml/);
    // An untouched example stays out of the address bar.
    expect(window.location.hash).toBe("");
  });

  it("warns when a risky switch is on and reads it back from a shared link", async () => {
    const w = await open(
      SvgOptimizerPanel,
      svgMeta,
      `i=${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" width="8" height="8"><rect width="8" height="8"/></svg>')}&keepViewBox=false`,
    );
    expect(w.text()).toContain("These settings can change how the image renders");
    expect(w.text()).toContain("Remove viewBox");
    expect(areas(w)[1]!.value).not.toContain("viewBox");
  });

  it("writes settings changed over the example, but never the example itself", async () => {
    const w = await open(SvgOptimizerPanel, svgMeta, "p=1&mp=false&pretty=true");
    expect(window.location.hash).toBe("#p=1&mp=false&pretty=true");
    const aggressive = w.findAll('[role="radio"]').find((b) => b.text() === "Aggressive");
    await aggressive!.trigger("click");
    await settle();
    expect(window.location.hash).toContain("preset=aggressive");
    expect(window.location.hash).not.toContain("i=");
  });

  it("reports one byte count for the source in the preview and the pane header", async () => {
    const w = await open(SvgOptimizerPanel, svgMeta);
    const source = areas(w)[0]!.value;
    const bytes = new TextEncoder().encode(source).length;
    const text = w.text();
    expect(text).toContain(`, ${bytes} B`);
    expect(text).toContain(`${bytes} B to`);
  });

  it("renders the optimized example on the server, so hydration does not move the page", async () => {
    const app = createSSRApp({ render: () => h(SvgOptimizerPanel, { meta: svgMeta }) });
    app.provide("toolSlug", svgMeta.slug);
    app.provide("toolName", svgMeta.name);
    const html = await renderToString(app);
    expect(html.match(/src="data:image\/svg\+xml/g)?.length).toBe(2);
    expect(html).toMatch(/\d+(\.\d)?% smaller/);
  });

  it("reports markup that does not parse", async () => {
    const w = await open(SvgOptimizerPanel, svgMeta, `i=${encodeURIComponent("<svg><g></svg>")}`);
    expect(w.find('[role="alert"]').exists()).toBe(true);
    expect(areas(w)[1]!.value).toBe("");
  });
});

describe("SystemdUnitPanel", () => {
  it("opens on a preset with a complete unit and install commands", async () => {
    const w = await open(SystemdUnitPanel, systemdMeta);
    const text = areas(w).map((a) => a.value);
    expect(text.some((t) => t.includes("ExecStart=/usr/bin/node /srv/app/server.js"))).toBe(true);
    expect(text.some((t) => t.includes("sudo systemctl enable --now node-app.service"))).toBe(true);
    expect(w.text()).toContain("node-app.service");
    // A plain visit leaves the address bar alone until something is edited.
    expect(window.location.hash).toBe("");
  });

  it("never writes RestartSec=0 when the RestartSec box is emptied", async () => {
    const w = await open(SystemdUnitPanel, systemdMeta);
    const box = w.find("#sd-restartSec");
    expect(box.exists()).toBe(true);
    await box.setValue("");
    await box.trigger("blur");
    await settle();
    const unit =
      areas(w)
        .map((a) => a.value)
        .find((t) => t.includes("[Service]")) ?? "";
    expect(unit).not.toContain("RestartSec=0");
  });

  it("splits a timer job into two files", async () => {
    const w = await open(SystemdUnitPanel, systemdMeta);
    const timerButton = w.findAll("button").find((b) => b.text() === "Timer job");
    await timerButton!.trigger("click");
    await settle();
    const text = areas(w).map((a) => a.value);
    expect(text.some((t) => t.includes("[Timer]") && t.includes("OnCalendar=*-*-* 03:00:00"))).toBe(
      true,
    );
    expect(text.some((t) => t.includes("enable --now backup.timer"))).toBe(true);
    expect(w.text()).toContain("backup.timer");
  });

  it("loads an old generic-shell link and flags a relative ExecStart beside the field", async () => {
    const w = await open(
      SystemdUnitPanel,
      systemdMeta,
      "exec=node+server.js&description=My+app&hardening=false",
    );
    expect(w.text()).toContain("systemd needs an absolute path");
    const unit =
      areas(w)
        .map((a) => a.value)
        .find((t) => t.includes("[Service]")) ?? "";
    expect(unit).toContain("Description=My app");
    expect(unit).not.toContain("NoNewPrivileges");
  });
});

describe("EmailHeaderPanel", () => {
  it("shows verdict badges and the delivery path for the example", async () => {
    const w = await open(EmailHeaderPanel, emailMeta);
    expect(w.text()).toContain("SPF");
    expect(w.text()).toContain("DKIM");
    expect(w.text()).toContain("DMARC");
    expect(w.text()).toContain("Passed");
    expect(w.text()).toContain("Delivery path");
    expect(w.text()).toContain("Total transit");
  });

  it("filters the header table", async () => {
    const w = await open(
      EmailHeaderPanel,
      emailMeta,
      `i=${encodeURIComponent("Subject: hello\nFrom: a@example.com\nX-Thing: 42")}`,
    );
    expect(w.findAll("tbody tr")).toHaveLength(3);
    await w.find("#eh-filter").setValue("x-thing");
    expect(w.findAll("tbody tr")).toHaveLength(1);
    expect(w.text()).toContain("No Received header is present");
  });

  it("shows the tool's own error for text with no headers", async () => {
    const w = await open(EmailHeaderPanel, emailMeta, `i=${encodeURIComponent("just words")}`);
    expect(w.text()).toContain("No email headers were found");
  });
});

describe("SmartctlPanel", () => {
  it("shows a verdict, tiles and the attribute table for the example", async () => {
    const w = await open(SmartctlPanel, smartMeta);
    expect(w.text()).toContain("Verdict");
    expect(w.text()).toContain("Worth watching");
    expect(w.text()).toContain("The readings that matter");
    expect(w.text()).toContain("What to do next");
    expect(w.findAll("tbody tr").length).toBeGreaterThan(3);
  });

  it("narrows the table to flagged rows", async () => {
    const w = await open(SmartctlPanel, smartMeta);
    const all = w.findAll("tbody tr").length;
    await w.find('input[type="checkbox"]').setValue(true);
    const flagged = w.findAll("tbody tr").length;
    expect(flagged).toBeGreaterThan(0);
    expect(flagged).toBeLessThan(all);
  });

  it("rejects text that is not smartctl output", async () => {
    const w = await open(SmartctlPanel, smartMeta, `i=${encodeURIComponent("hello there")}`);
    expect(w.text()).toContain("does not look like smartctl output");
  });
});

describe("PressureAltitudePanel", () => {
  it("shows the standard day by default", async () => {
    const w = await open(PressureAltitudePanel, pressureMeta);
    expect(w.text()).toContain("Pressure altitude");
    expect(w.text()).toContain("Density altitude");
    expect((w.find("#pa-pressure").element as HTMLInputElement).value).toBe("1013.25");
  });

  it("converts the number when its unit is switched", async () => {
    const w = await open(PressureAltitudePanel, pressureMeta);
    // A standard day sits at a pressure altitude of zero.
    expect(w.text()).toContain("0 m (0 ft)");
    const inHg = w.findAll('[role="radio"]').find((b) => b.text() === "inHg");
    await inHg!.trigger("click");
    await settle();
    expect((w.find("#pa-pressure").element as HTMLInputElement).value).toBe("29.921");
    // Same air, same answer: relabeling 1013.25 as inHg would be far off zero.
    expect(w.text()).not.toContain("is outside");
    expect(w.find('[role="alert"]').exists()).toBe(false);
    expect(window.location.hash).toContain("pressureUnit=inHg");
  });

  it("switches units without drift and keeps the result fixed", async () => {
    const w = await open(PressureAltitudePanel, pressureMeta);
    await w.find("#pa-pressure").setValue("850");
    await settle();
    const before = w.text().match(/Pressure altitude\s*([^A-Z]+m \([^)]+ft\))/)?.[1];
    const radio = (label: string) => w.findAll('[role="radio"]').find((b) => b.text() === label)!;
    for (const unit of ["inHg", "mmHg", "hPa"]) {
      await radio(unit).trigger("click");
      await settle();
    }
    expect((w.find("#pa-pressure").element as HTMLInputElement).value).toBe("850");
    expect(w.text().match(/Pressure altitude\s*([^A-Z]+m \([^)]+ft\))/)?.[1]).toBe(before);
  });

  it("rejects a station pressure far outside the real range", async () => {
    const w = await open(PressureAltitudePanel, pressureMeta);
    await w.find("#pa-pressure").setValue("1000000000");
    await settle();
    expect(w.text()).toContain("outside what this calculator covers");
  });

  it("loads an old generic-shell link and asks for a missing value", async () => {
    const w = await open(
      PressureAltitudePanel,
      pressureMeta,
      "mode=reverse&altitudeUnit=ft&altitude=36089",
    );
    expect((w.find("#pa-altitude").element as HTMLInputElement).value).toBe("36089");
    expect(w.text()).toContain("Standard pressure");
    await w.find("#pa-altitude").setValue("");
    await settle();
    expect(w.text()).toContain("Enter an altitude to see the result.");
  });
});

/**
 * Mount tests for the epoch converter and cron parser panels: the worked
 * example on a plain visit, a shared link winning over it, old fragment keys,
 * and the main interactions reaching the pure logic.
 *
 * Needs a DOM, so it is a `.spec.ts` (the happy-dom "components" project):
 *
 *   npx vitest run --project components src/components/tool/panels/EpochCronPanels.spec.ts
 */
import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import CronParserPanel from "./CronParserPanel.vue";
import EpochConverterPanel from "./EpochConverterPanel.vue";
import { meta as cronMeta } from "@/tools/cron-parser/meta";
import { meta as epochMeta } from "@/tools/epoch-converter/meta";

const NOW = new Date("2026-11-28T12:00:00Z");
let wrapper: VueWrapper | undefined;

function setHash(hash: string): void {
  history.replaceState(null, "", hash ? `#${hash}` : window.location.pathname);
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await nextTick();
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  });
  vi.setSystemTime(NOW);
  setHash("");
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.useRealTimers();
  setHash("");
});

describe("EpochConverterPanel", () => {
  it("shows the worked example on a plain visit and keeps it out of the URL", async () => {
    wrapper = mount(EpochConverterPanel, { props: { meta: epochMeta } });
    await settle();
    const input = wrapper.find<HTMLInputElement>("#epoch-input");
    expect(input.element.value).toBe("1754521200");
    expect(wrapper.text()).toContain("Example input");
    expect(wrapper.text()).toContain("2025-08-06T23:00:00Z");
    expect(wrapper.text()).toContain("Read as Unix seconds");
    vi.advanceTimersByTime(500);
    expect(window.location.hash).not.toContain("1754521200");
  });

  it("ticks the live clock", async () => {
    wrapper = mount(EpochConverterPanel, { props: { meta: epochMeta } });
    await settle();
    const seconds = Math.floor(NOW.getTime() / 1000);
    expect(wrapper.text()).toContain(String(seconds));
    vi.advanceTimersByTime(3000);
    await settle();
    expect(wrapper.text()).toContain(String(seconds + 3));
  });

  it("loads an old shared link: input plus tz", async () => {
    setHash("i=2026-12-25T09%3A00%3A00Z&tz=America%2FChicago");
    wrapper = mount(EpochConverterPanel, { props: { meta: epochMeta } });
    await settle();
    expect(wrapper.find<HTMLInputElement>("#epoch-input").element.value).toBe(
      "2026-12-25T09:00:00Z",
    );
    expect(wrapper.text()).not.toContain("Example input");
    expect(wrapper.text()).toContain("2026-12-25T03:00:00-06:00");
    expect(wrapper.text()).toContain("Read as an ISO 8601 date");
  });

  it("converts what is typed and writes it to the fragment", async () => {
    wrapper = mount(EpochConverterPanel, { props: { meta: epochMeta } });
    await settle();
    await wrapper.find("#epoch-input").setValue("1754521200000");
    await settle();
    expect(wrapper.text()).toContain("Read as Unix milliseconds");
    expect(wrapper.text()).toContain("2025-08-06T23:00:00Z");
    vi.advanceTimersByTime(500);
    expect(window.location.hash).toContain("i=1754521200000");
  });

  it("reports an unreadable input with a fix", async () => {
    wrapper = mount(EpochConverterPanel, { props: { meta: epochMeta } });
    await settle();
    await wrapper.find("#epoch-input").setValue("not a date");
    await settle();
    expect(wrapper.find('[role="alert"]').text()).toContain("Could not read");
  });

  it("shows the current time for an empty box instead of an error", async () => {
    setHash("tz=UTC");
    wrapper = mount(EpochConverterPanel, { props: { meta: epochMeta } });
    await settle();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("Showing the current time");
    expect(wrapper.text()).toContain("2026-11-28T12:00:00Z");
  });

  it("steps the time with the adjust buttons, keeping the unit", async () => {
    wrapper = mount(EpochConverterPanel, { props: { meta: epochMeta } });
    await settle();
    await wrapper.find('button[aria-label="Forward one hour"]').trigger("click");
    await settle();
    expect(wrapper.find<HTMLInputElement>("#epoch-input").element.value).toBe("1754524800");
  });

  it("extracts a batch from log text", async () => {
    setHash("m=batch&tz=UTC&b=" + encodeURIComponent("[1754521200] start\n1754521260"));
    wrapper = mount(EpochConverterPanel, { props: { meta: epochMeta } });
    await settle();
    expect(wrapper.text()).toContain("2 timestamps");
    expect(wrapper.text()).toContain("2025-08-06T23:01:00Z");
  });
});

describe("CronParserPanel", () => {
  it("shows the worked example on a plain visit", async () => {
    wrapper = mount(CronParserPanel, { props: { meta: cronMeta } });
    await settle();
    expect(wrapper.find<HTMLInputElement>("#cron-expression").element.value).toBe(
      "*/15 9-17 * * 1-5",
    );
    expect(wrapper.text()).toContain("Example input");
    expect(wrapper.text()).toContain("Every 15 minutes");
    expect(wrapper.find<HTMLInputElement>("#cron-field-minute").element.value).toBe("*/15");
    expect(wrapper.text()).toContain("Monday through Friday");
    // Saturday noon UTC: the next run is Monday 09:00.
    expect(wrapper.text()).toContain("2026-11-30T09:00:00+00:00");
    vi.advanceTimersByTime(500);
    expect(window.location.hash).not.toContain("i=");
  });

  it("loads an old shared link with the seconds toggle", async () => {
    setHash("i=0+*%2F15+9-17+*+*+1-5&tz=America%2FChicago&seconds=true");
    wrapper = mount(CronParserPanel, { props: { meta: cronMeta } });
    await settle();
    expect(wrapper.find<HTMLInputElement>("#cron-field-second").element.value).toBe("0");
    expect(wrapper.text()).not.toContain("Example input");
    expect(wrapper.text()).toContain("2026-11-30T09:00:00-06:00");
  });

  it("keeps the line and the field boxes in sync", async () => {
    wrapper = mount(CronParserPanel, { props: { meta: cronMeta } });
    await settle();
    await wrapper.find("#cron-field-hour").setValue("6");
    await settle();
    expect(wrapper.find<HTMLInputElement>("#cron-expression").element.value).toBe("*/15 6 * * 1-5");
    await wrapper.find("#cron-expression").setValue("0 0 1 * *");
    await settle();
    expect(wrapper.find<HTMLInputElement>("#cron-field-dom").element.value).toBe("1");
    expect(wrapper.text()).toContain("on day 1");
    vi.advanceTimersByTime(500);
    expect(window.location.hash).toContain("i=0+0+1+*+*");
  });

  it("pins a bad value on its own field", async () => {
    wrapper = mount(CronParserPanel, { props: { meta: cronMeta } });
    await settle();
    await wrapper.find("#cron-field-minute").setValue("61");
    await settle();
    expect(wrapper.find("#cron-field-minute").attributes("aria-invalid")).toBe("true");
    expect(wrapper.find("#cron-field-minute-note").text()).toContain("out of range");
    expect(wrapper.find('[role="alert"]').text()).toContain("Minute:");
  });

  it("follows a pasted expression into its dialect", async () => {
    wrapper = mount(CronParserPanel, { props: { meta: cronMeta } });
    await settle();
    await wrapper.find("#cron-expression").setValue("0 0 12 ? * MON-FRI");
    await settle();
    expect(wrapper.find("#cron-field-second").exists()).toBe(true);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("At 12:00 PM, Monday through Friday");
    vi.advanceTimersByTime(500);
    expect(window.location.hash).toContain("d=quartz");
  });

  it("applies a preset in the current dialect", async () => {
    setHash("d=quartz&tz=UTC");
    wrapper = mount(CronParserPanel, { props: { meta: cronMeta } });
    await settle();
    const preset = wrapper.findAll("button").find((b) => b.text() === "Weekdays at 9:00");
    await preset?.trigger("click");
    await settle();
    expect(wrapper.find<HTMLInputElement>("#cron-expression").element.value).toBe("0 0 9 ? * 2-6");
    expect(preset?.attributes("aria-pressed")).toBe("true");
  });

  it("asks for an expression when the box is empty, without an error", async () => {
    setHash("tz=UTC");
    wrapper = mount(CronParserPanel, { props: { meta: cronMeta } });
    await settle();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("Type a cron expression");
  });
});

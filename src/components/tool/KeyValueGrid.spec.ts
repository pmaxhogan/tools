import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import KeyValueGrid from "./KeyValueGrid.vue";

describe("KeyValueGrid", () => {
  it("renders one row per record entry, in insertion order, with copy off", () => {
    const wrapper = mount(KeyValueGrid, {
      props: {
        record: { Name: "Ada Lovelace", Born: "1815" },
        copy: false,
      },
    });

    const keys = wrapper.findAll("dt").map((dt) => dt.text());
    const values = wrapper.findAll("dd").map((dd) => dd.text());

    expect(keys).toEqual(["Name", "Born"]);
    expect(values).toEqual(["Ada Lovelace", "1815"]);
    // copy: false must suppress the CopyButton entirely, not just hide it.
    expect(wrapper.findComponent({ name: "CopyButton" }).exists()).toBe(false);
  });

  it("renders nothing when the record is empty", () => {
    const wrapper = mount(KeyValueGrid, { props: { record: {} } });

    expect(wrapper.findAll("dt")).toHaveLength(0);
  });

  it("links a value that is a web address and keeps its text intact", () => {
    const wrapper = mount(KeyValueGrid, {
      props: { record: { Homepage: "https://example.com/docs" }, copy: false },
    });
    const link = wrapper.get("a");

    expect(link.attributes("href")).toBe("https://example.com/docs");
    expect(link.attributes("rel")).toContain("noopener");
    expect(link.attributes("target")).toBe("_blank");
    expect(wrapper.get("dd").text()).toBe("https://example.com/docs");
  });

  it("shows a swatch beside a color value", () => {
    const wrapper = mount(KeyValueGrid, {
      props: { record: { Brand: "#5B4BD6", Name: "violet" }, copy: false },
    });

    expect(wrapper.findAll("[data-swatch]")).toHaveLength(1);
    expect(wrapper.findAll("dd").map((dd) => dd.text())).toEqual(["#5B4BD6", "violet"]);
  });

  it("scrolls an aligned multi line value instead of wrapping it", () => {
    const wrapper = mount(KeyValueGrid, {
      props: { record: { Table: "Vin   Vout\n3.3   2.2\n5     3.3" }, copy: false },
    });

    expect(wrapper.get('[role="group"]').classes()).toContain("whitespace-pre");
  });

  it("renders plain text for everything when rich is off", () => {
    const wrapper = mount(KeyValueGrid, {
      props: {
        record: { Homepage: "https://example.com", Brand: "#fff" },
        copy: false,
        rich: false,
      },
    });

    expect(wrapper.find("a").exists()).toBe(false);
    expect(wrapper.find("[data-swatch]").exists()).toBe(false);
  });
});

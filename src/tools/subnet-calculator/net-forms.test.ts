import { describe, expect, it } from "vitest";
import { ToolError } from "../types";
import { run } from "./index";
import { checkMembership, formatCidr, parseAddress, parseNetwork } from "./net";

function failure(fn: () => unknown): ToolError {
  try {
    fn();
  } catch (e) {
    if (e instanceof ToolError) return e;
    throw e;
  }
  throw new Error("expected a ToolError");
}

describe("input forms (live QA regressions)", () => {
  it("accepts an IPv4-mapped IPv6 address", () => {
    expect(formatCidr(parseNetwork("::ffff:192.168.1.1/120"))).toBe("::ffff:c0a8:100/120");
    expect(parseAddress("::ffff:10.0.0.1").value).toBe(0xffff0a000001n);
    expect(parseAddress("64:ff9b::192.0.2.33").version).toBe(6);
    expect(() => parseNetwork("::ffff:300.1.1.1")).toThrow(ToolError);
    expect(run("::ffff:192.168.1.1/120", { split: 0 })["Network address"]).toBe("::ffff:c0a8:100");
  });

  it("accepts spaces around the slash", () => {
    expect(formatCidr(parseNetwork(" 10.0.0.1 / 24 "))).toBe("10.0.0.0/24");
    expect(formatCidr(parseNetwork("10.0.0.1 /24"))).toBe("10.0.0.0/24");
  });

  it("ignores an IPv6 zone id", () => {
    expect(formatCidr(parseNetwork("fe80::1%eth0/64"))).toBe("fe80::/64");
    expect(parseAddress("fe80::1%12").version).toBe(6);
  });

  it("explains a wildcard mask instead of calling it invalid", () => {
    const spaced = failure(() => parseNetwork("10.0.0.0 0.0.0.255"));
    expect(spaced.message).toMatch(/wildcard mask/);
    expect(spaced.fix).toContain("255.255.255.0");
    expect(failure(() => parseNetwork("10.0.0.0/0.0.3.255")).fix).toContain("255.255.252.0");
    expect(failure(() => parseNetwork("10.0.0.0 255.0.255.0")).message).toMatch(/contiguous/);
  });

  it("rejects an octet with a leading zero rather than guessing octal or decimal", () => {
    expect(failure(() => parseNetwork("010.001.001.001/24")).message).toMatch(/leading zero/);
    expect(formatCidr(parseNetwork("10.0.0.0/8"))).toBe("10.0.0.0/8");
  });

  it("checks membership for an address pasted with a prefix", () => {
    const net = parseNetwork("10.20.4.0/22");
    expect(checkMembership(net, "10.20.5.77/24").inside).toBe(true);
    expect(checkMembership(net, " 10.20.9.1 / 24 ").inside).toBe(false);
  });

  it("prints small IPv6 blocks as plain counts", () => {
    expect(run("2001:db8::/127", { split: 0 })["Total addresses"]).toBe("2");
    expect(run("2001:db8::1/128", { split: 0 })["Total addresses"]).toBe("1");
    expect(run("2001:db8::/112", { split: 0 })["Total addresses"]).toBe("65,536");
    expect(run("2001:db8::/48", { split: 0 })["Total addresses"]).toBe("2^80");
  });
});

import { describe, expect, it } from "vitest";
import { ToolError } from "../types";
import {
  addressBits,
  adjacent,
  aggregate,
  checkMembership,
  formatCidr,
  formatCount,
  parentNetwork,
  parseHostList,
  parseNetwork,
  prefixForHosts,
  rangeToCidrs,
  rowsToCsv,
  splitEqual,
  splitToPrefix,
  subnetRow,
  usableHosts,
  vlsm,
} from "./net";

describe("parseNetwork", () => {
  it("reads a CIDR and masks the host bits", () => {
    const net = parseNetwork("192.168.1.37/24");
    expect(formatCidr(net)).toBe("192.168.1.0/24");
    expect(net.address).not.toBe(net.network);
  });

  it("reads address plus dotted mask, with a space or a slash", () => {
    expect(formatCidr(parseNetwork("10.1.2.3 255.255.252.0"))).toBe("10.1.0.0/22");
    expect(formatCidr(parseNetwork("10.1.2.3/255.255.252.0"))).toBe("10.1.0.0/22");
    expect(formatCidr(parseNetwork("10.1.2.3 /22"))).toBe("10.1.0.0/22");
  });

  it("treats a bare address as a single host, v4 and v6", () => {
    expect(parseNetwork("10.0.0.5").prefix).toBe(32);
    expect(formatCidr(parseNetwork("2001:db8::1"))).toBe("2001:db8::1/128");
  });

  it("reads IPv6 CIDRs", () => {
    expect(formatCidr(parseNetwork("2001:db8:abcd:12::1/48"))).toBe("2001:db8:abcd::/48");
  });

  it("rejects a non contiguous mask and empty input", () => {
    expect(() => parseNetwork("10.0.0.0 255.0.255.0")).toThrow(ToolError);
    expect(() => parseNetwork("")).toThrow(ToolError);
    expect(() => parseNetwork("1.2.3.4/40")).toThrow(ToolError);
  });
});

describe("sizing", () => {
  it("counts usable hosts", () => {
    expect(usableHosts(4, 24)).toBe(254n);
    expect(usableHosts(4, 31)).toBe(2n);
    expect(usableHosts(4, 32)).toBe(1n);
    expect(usableHosts(6, 64)).toBe(1n << 64n);
  });

  it("picks the smallest block for a host count", () => {
    expect(prefixForHosts(4, 1n)).toBe(30);
    expect(prefixForHosts(4, 2n)).toBe(30);
    expect(prefixForHosts(4, 3n)).toBe(29);
    expect(prefixForHosts(4, 254n)).toBe(24);
    expect(prefixForHosts(4, 255n)).toBe(23);
    expect(prefixForHosts(4, 5_000_000_000n)).toBe(-1);
    expect(prefixForHosts(6, 256n)).toBe(120);
  });

  it("formats counts", () => {
    expect(formatCount(1022n)).toBe("1,022");
    expect(formatCount(1n << 64n)).toBe("2^64");
  });
});

describe("subnetRow", () => {
  it("describes an IPv4 block", () => {
    expect(subnetRow(4, parseNetwork("10.20.4.0/22").network, 22)).toMatchObject({
      cidr: "10.20.4.0/22",
      first: "10.20.4.1",
      last: "10.20.7.254",
      broadcast: "10.20.7.255",
      usable: "1,022",
    });
  });

  it("has no broadcast on /31 or IPv6", () => {
    expect(subnetRow(4, parseNetwork("10.0.0.0/31").network, 31)).toMatchObject({
      first: "10.0.0.0",
      last: "10.0.0.1",
      broadcast: "",
      usable: "2",
    });
    expect(subnetRow(6, parseNetwork("2001:db8::/64").network, 64)).toMatchObject({
      first: "2001:db8::",
      last: "2001:db8::ffff:ffff:ffff:ffff",
      broadcast: "",
    });
  });
});

describe("splitting", () => {
  it("splits into equal subnets, rounding up to a power of two", () => {
    const out = splitEqual(parseNetwork("192.168.0.0/24"), 3);
    expect(out.newPrefix).toBe(26);
    expect(out.rows.map((r) => r.cidr)).toEqual([
      "192.168.0.0/26",
      "192.168.0.64/26",
      "192.168.0.128/26",
      "192.168.0.192/26",
    ]);
  });

  it("truncates a huge split but reports the real total", () => {
    const out = splitToPrefix(parseNetwork("10.0.0.0/8"), 24, 16);
    expect(out.total).toBe(65536n);
    expect(out.rows).toHaveLength(16);
    expect(out.truncated).toBe(true);
  });

  it("splits IPv6", () => {
    const out = splitEqual(parseNetwork("2001:db8::/48"), 2);
    expect(out.rows.map((r) => r.cidr)).toEqual(["2001:db8::/49", "2001:db8:0:8000::/49"]);
  });

  it("refuses an impossible split", () => {
    expect(() => splitEqual(parseNetwork("10.0.0.0/30"), 16)).toThrow(ToolError);
    expect(() => splitToPrefix(parseNetwork("10.0.0.0/24"), 16)).toThrow(ToolError);
    expect(() => splitEqual(parseNetwork("10.0.0.0/24"), 0)).toThrow(ToolError);
  });
});

describe("vlsm", () => {
  it("reads a host list with and without names", () => {
    expect(parseHostList("Sales 50\nEng: 120\n\n10\nGuest wifi, 1,000")).toEqual([
      { name: "Sales", hosts: 50 },
      { name: "Eng", hosts: 120 },
      { name: "Subnet 3", hosts: 10 },
      { name: "Guest wifi", hosts: 1000 },
    ]);
    expect(() => parseHostList("lots")).toThrow(ToolError);
  });

  it("allocates largest first and reports what is free", () => {
    const out = vlsm(parseNetwork("192.168.1.0/24"), [
      { name: "A", hosts: 10 },
      { name: "B", hosts: 100 },
      { name: "C", hosts: 50 },
      { name: "Link", hosts: 2 },
    ]);
    expect(out.rows.map((r) => `${r.name} ${r.cidr}`)).toEqual([
      "B 192.168.1.0/25",
      "C 192.168.1.128/26",
      "A 192.168.1.192/28",
      "Link 192.168.1.208/30",
    ]);
    expect(out.free).toEqual(["192.168.1.212/30", "192.168.1.216/29", "192.168.1.224/27"]);
  });

  it("fails clearly when the requests do not fit", () => {
    const net = parseNetwork("192.168.1.0/24");
    expect(() => vlsm(net, [{ name: "Big", hosts: 500 }])).toThrow(/does not fit/);
    expect(() =>
      vlsm(net, [
        { name: "A", hosts: 100 },
        { name: "B", hosts: 100 },
        { name: "C", hosts: 100 },
      ]),
    ).toThrow(/runs out of space/);
  });
});

describe("ranges and aggregation", () => {
  it("covers a range with the fewest blocks", () => {
    expect(
      rangeToCidrs(4, parseNetwork("10.0.0.1").network, parseNetwork("10.0.0.6").network),
    ).toEqual(["10.0.0.1/32", "10.0.0.2/31", "10.0.0.4/31", "10.0.0.6/32"]);
    expect(rangeToCidrs(4, 0n, (1n << 32n) - 1n)).toEqual(["0.0.0.0/0"]);
  });

  it("merges adjacent, contained, and overlapping networks", () => {
    const out = aggregate("10.0.1.0/24, 10.0.0.0/24\n10.0.2.0/23 10.0.2.128/25 192.168.0.0/24");
    expect(out.inputs).toBe(5);
    expect(out.cidrs).toEqual(["10.0.0.0/22", "192.168.0.0/24"]);
  });

  it("keeps IPv4 and IPv6 apart and does not merge misaligned neighbors", () => {
    expect(aggregate("10.0.1.0/24 10.0.2.0/24 2001:db8::/33 2001:db8:8000::/33").cidrs).toEqual([
      "10.0.1.0/24",
      "10.0.2.0/24",
      "2001:db8::/32",
    ]);
  });
});

describe("membership and neighbors", () => {
  const net = parseNetwork("192.168.1.0/24");

  it("checks membership with roles", () => {
    expect(checkMembership(net, "192.168.1.77").inside).toBe(true);
    expect(checkMembership(net, "192.168.1.255").detail).toMatch(/broadcast/);
    expect(checkMembership(net, "192.168.1.0").detail).toMatch(/network address/);
    expect(checkMembership(net, "192.168.2.1")).toMatchObject({ inside: false });
    expect(checkMembership(net, "2001:db8::1").inside).toBe(false);
    expect(() => checkMembership(net, "nope")).toThrow(ToolError);
  });

  it("finds adjacent blocks and stops at the edges", () => {
    const near = adjacent(net);
    expect(near.previous?.cidr).toBe("192.168.0.0/24");
    expect(near.next?.cidr).toBe("192.168.2.0/24");
    expect(adjacent(parseNetwork("0.0.0.0/8")).previous).toBeNull();
    expect(adjacent(parseNetwork("255.0.0.0/8")).next).toBeNull();
  });

  it("finds the parent network", () => {
    expect(formatCidr(parentNetwork(parseNetwork("192.168.1.0/24"))!)).toBe("192.168.0.0/23");
    expect(parentNetwork(parseNetwork("0.0.0.0/0"))).toBeNull();
  });
});

describe("addressBits", () => {
  it("tags network bits per octet", () => {
    const groups = addressBits(4, parseNetwork("192.168.1.37").address, 20);
    expect(groups.map((g) => g.label)).toEqual(["192", "168", "1", "37"]);
    expect(groups[0].bits.map((b) => b.bit).join("")).toBe("11000000");
    expect(groups.flatMap((g) => g.bits).filter((b) => b.network)).toHaveLength(20);
    expect(groups[2].bits.map((b) => b.network)).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
  });

  it("uses hextets for IPv6", () => {
    const groups = addressBits(6, parseNetwork("2001:db8::1").address, 48);
    expect(groups).toHaveLength(8);
    expect(groups[1].label).toBe("db8");
    expect(groups[7].bits).toHaveLength(16);
  });
});

describe("rowsToCsv", () => {
  it("writes plain and named tables", () => {
    const plain = rowsToCsv(splitEqual(parseNetwork("10.0.0.0/23"), 2).rows);
    expect(plain.split("\n")).toEqual([
      "cidr,network,first_host,last_host,broadcast,usable_hosts",
      "10.0.0.0/24,10.0.0.0,10.0.0.1,10.0.0.254,10.0.0.255,254",
      "10.0.1.0/24,10.0.1.0,10.0.1.1,10.0.1.254,10.0.1.255,254",
    ]);
    const named = rowsToCsv(
      vlsm(parseNetwork("10.0.0.0/16"), [{ name: "A, core", hosts: 2000 }]).rows,
    );
    expect(named.split("\n")[1]).toBe(
      '"A, core",2000,10.0.0.0/21,10.0.0.0,10.0.0.1,10.0.7.254,10.0.7.255,2046',
    );
  });
});

import { describe, expect, it } from "vitest";
import { analyzeHeaders, decodeEncodedWords, run, stripQuotedAndComments } from "./index";
import { meta } from "./meta";
import { ToolError } from "../types";

const SAMPLE = `Received: from mx.dest.example (mx.dest.example [203.0.113.44])
  by mbox.dest.example (Postfix) with ESMTPS id 5E5E5E
  for <bob@example.net>; Tue, 5 Aug 2025 12:01:06 +0000
Received: from mail.origin.example (mail.origin.example [198.51.100.9])
  by mx.dest.example (Postfix) with ESMTPS id 2B2B2B; Tue, 5 Aug 2025 12:00:02 +0000
Authentication-Results: mx.dest.example;
  spf=pass smtp.mailfrom=bounce@lists.example.org;
  dkim=pass header.d=mail.example.com header.s=selector1;
  dmarc=pass header.from=example.com
DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=mail.example.com; s=selector1; bh=abc; b=def
From: Alice <alice@example.com>
Reply-To: help@other.example
Return-Path: <bounce@lists.example.org>
To: bob@example.net
Subject: Hello
Date: Tue, 5 Aug 2025 12:00:00 +0000
Message-ID: <1@example.com>
X-Mailer: TestMailer 1.0`;

describe("analyzeHeaders", () => {
  it("lists the key fields in reading order", () => {
    const a = analyzeHeaders(SAMPLE);
    expect(a.fields.map((f) => f.label)).toEqual([
      "From",
      "To",
      "Subject",
      "Date",
      "Message-ID",
      "Reply-To",
      "Return-Path",
    ]);
    expect(a.fromDomain).toBe("example.com");
    expect(a.extras).toEqual([{ label: "X-Mailer", value: "TestMailer 1.0" }]);
    expect(a.headers.length).toBe(12);
  });

  it("flags a Reply-To swap as a warning and a Return-Path mismatch as info", () => {
    const flags = analyzeHeaders(SAMPLE).flags;
    expect(flags.find((f) => f.text.startsWith("Reply-To"))?.tone).toBe("warning");
    expect(flags.find((f) => f.text.startsWith("Return-Path"))?.tone).toBe("info");
  });

  it("reads recorded verdicts with domains and alignment", () => {
    const a = analyzeHeaders(SAMPLE);
    expect(a.authServers).toEqual(["mx.dest.example"]);
    expect(a.auth.map((v) => `${v.method}=${v.result}`)).toEqual([
      "spf=pass",
      "dkim=pass",
      "dmarc=pass",
    ]);
    const [spf, dkim, dmarc] = a.auth;
    expect(spf.domain).toBe("lists.example.org");
    expect(spf.aligned).toBe(false);
    expect(spf.explanation).toMatch(/does not vouch/);
    expect(dkim.domain).toBe("mail.example.com");
    expect(dkim.aligned).toBe(true);
    expect(dmarc.tone).toBe("pass");
    expect(dmarc.aligned).toBeNull();
    expect(a.dkimSignatures).toEqual([
      { domain: "mail.example.com", selector: "selector1", algorithm: "rsa-sha256" },
    ]);
    expect(a.authNote).toMatch(/never re-verifies/);
  });

  it("maps failing and inconclusive results to tones and adds a DMARC flag", () => {
    const a = analyzeHeaders(
      `From: a@example.com\nAuthentication-Results: mx; spf=softfail smtp.mailfrom=x@evil.test; dkim=none; dmarc=fail header.from=example.com`,
    );
    expect(a.auth.map((v) => v.tone)).toEqual(["fail", "neutral", "fail"]);
    expect(a.flags[0].text).toMatch(/DMARC failed/);
  });

  it("orders hops oldest first with delays, the slowest marked, and a total", () => {
    const a = analyzeHeaders(SAMPLE);
    expect(a.hops.length).toBe(2);
    expect(a.hops[0].by).toBe("mx.dest.example");
    expect(a.hops[0].delayText).toBe("start");
    expect(a.hops[0].protocol).toBe("ESMTPS");
    expect(a.hops[1].delayMs).toBe(64000);
    expect(a.hops[1].delayText).toBe("1m 4s");
    expect(a.hops[1].slowest).toBe(true);
    expect(a.hops[1].share).toBe(1);
    expect(a.totalTransitText).toBe("1m 4s");
    expect(a.originHost).toBe("mail.origin.example");
    expect(a.originIp).toBe("198.51.100.9");
  });

  it("copes with no Received and no Authentication-Results", () => {
    const a = analyzeHeaders("Subject: hi\nFrom: a@b.example");
    expect(a.hops).toEqual([]);
    expect(a.totalTransitMs).toBeNull();
    expect(a.hasAuthResults).toBe(false);
    expect(a.auth).toEqual([]);
  });

  it("falls back to ARC results when the live header is missing", () => {
    const a = analyzeHeaders(
      "From: a@example.com\nARC-Authentication-Results: i=1; mx.example; spf=pass smtp.mailfrom=a@example.com",
    );
    expect(a.auth.length).toBe(1);
    expect(a.auth[0].fromArc).toBe(true);
    expect(a.auth[0].aligned).toBe(true);
  });

  it("rejects empty and header-less input like run()", () => {
    expect(() => analyzeHeaders("  ")).toThrow(ToolError);
    expect(() => analyzeHeaders("just some words")).toThrow(/No email headers/);
  });

  it("analyzes the shipped example", () => {
    const example = meta.examples?.[0]?.input ?? "";
    const a = analyzeHeaders(example);
    expect(a.hops.length).toBeGreaterThan(0);
    expect(a.auth.length).toBeGreaterThan(0);
  });
});

describe("round 2 fixes", () => {
  it("decodes RFC 2047 encoded words in subjects and names", () => {
    expect(decodeEncodedWords("=?UTF-8?B?VXJnZW50OiB2ZXJpZnkgeW91ciBhY2NvdW50?=")).toBe(
      "Urgent: verify your account",
    );
    expect(decodeEncodedWords("=?iso-8859-1?Q?Caf=E9_au_lait?=")).toBe(
      "Caf" + String.fromCharCode(0xe9) + " au lait",
    );
    expect(decodeEncodedWords("=?UTF-8?Q?a?= =?UTF-8?Q?b?= c")).toBe("ab c");
    expect(decodeEncodedWords("plain =? text")).toBe("plain =? text");
    const a = analyzeHeaders(
      "Subject: =?UTF-8?B?VXJnZW50OiB2ZXJpZnkgeW91ciBhY2NvdW50?=\nFrom: =?UTF-8?Q?Bank_Team?= <x@evil.test>",
    );
    expect(a.fields.find((f) => f.label === "Subject")?.value).toBe("Urgent: verify your account");
    expect(a.fields.find((f) => f.label === "From")?.value).toBe("Bank Team <x@evil.test>");
  });

  it("does not let a decoded display name supply the From address", () => {
    // "Pay <a@bank.example>" encoded as a display name, then the real address.
    const name = "=?UTF-8?B?UGF5IDxhQGJhbmsuZXhhbXBsZT4=?=";
    const a = analyzeHeaders(
      `From: ${name} <x@evil.test>\nAuthentication-Results: mx.example; dmarc=pass header.from=evil.test`,
    );
    expect(a.fromDomain).toBe("evil.test");
    const report = run(
      `From: ${name} <x@evil.test>\nAuthentication-Results: mx.example; spf=pass smtp.mailfrom=x@evil.test`,
      { showRaw: false, section: "auth" },
    );
    expect(report).not.toMatch(/From domain:?\s*bank\.example/i);
  });

  it("reads the From address from the undecoded header, not the decoded text", () => {
    // The encoded word decodes to "<ceo@bank.example>" and the header has no
    // angle address of its own, so in decoded text the bank address would be
    // the last <...> group. An encoded word can never form an addr-spec, so the
    // sender is the plain address that follows it.
    const name = "=?UTF-8?B?PGNlb0BiYW5rLmV4YW1wbGU+?=";
    const a = analyzeHeaders(
      `From: ${name} attacker@evil.test\nReply-To: ${name} attacker@evil.test\nAuthentication-Results: mx.example; dmarc=pass header.from=evil.test`,
    );
    expect(a.fromDomain).toBe("evil.test");
    expect(JSON.stringify(a)).not.toMatch(/"fromDomain":"bank\.example"/);
  });

  it("ignores addresses inside quoted display names and comments", () => {
    const domainOf = (from: string) => analyzeHeaders(`From: ${from}`).fromDomain;
    expect(domainOf('"Pay <ceo@bank.example>" attacker@evil.test')).toBe("evil.test");
    expect(domainOf('"Pay <ceo@bank.example>" <attacker@evil.test>')).toBe("evil.test");
    expect(domainOf("(ceo@bank.example) attacker@evil.test")).toBe("evil.test");
    expect(domainOf("attacker@evil.test (<ceo@bank.example>)")).toBe("evil.test");
    expect(domainOf('"a \\" <ceo@bank.example>" <attacker@evil.test>')).toBe("evil.test");
    expect(domainOf("Alice <alice@Example.COM>")).toBe("example.com");
    // More than one mailbox in the field: refuse to guess.
    expect(domainOf("<ceo@bank.example> <attacker@evil.test>")).toBeUndefined();
    expect(domainOf("attacker@evil.test, ceo@bank.example")).toBeUndefined();
    expect(domainOf("ceo@bank.example, attacker@evil.test")).toBeUndefined();
    expect(domainOf("ceo@bank.example <attacker@evil.test>")).toBeUndefined();
    expect(domainOf("team: ceo@bank.example;")).toBeUndefined();
    // A comma or a second @ inside a quoted name is fine.
    expect(domainOf('"Doe, Jane (ceo@bank.example)" <jane@example.com>')).toBe("example.com");
  });

  it("strips quoted strings and nested comments with escapes", () => {
    expect(stripQuotedAndComments('a "b \\" c" d (e (f) \\) g) h').replace(/\s+/g, " ")).toBe(
      "a d h",
    );
  });

  it("matches header.i=@domain to the signature's d= tag", () => {
    const raw = [
      "From: a@mailer.evil-sender.example",
      "Authentication-Results: mx.example; dkim=pass header.i=@mailer.evil-sender.example header.s=s1",
      "DKIM-Signature: v=1; a=rsa-sha256; d=mailer.evil-sender.example; s=s1; bh=x; b=y",
    ].join("\n");
    const a = analyzeHeaders(raw);
    expect(a.auth[0].domain).toBe("mailer.evil-sender.example");
    expect(a.auth[0].aligned).toBe(true);
    const report = run(raw, { showRaw: false, section: "auth" });
    expect(report).not.toContain("not recorded for this signature");
    expect(report).not.toContain("no DKIM-Signature header for it");
    expect(report).toContain("recorded result: pass");
  });
});

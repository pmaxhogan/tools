import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  fingerprint,
  fingerprintMd5,
  generateBundle,
  generateKeypair,
  keyFileName,
  publicKeyBlob,
  run,
} from "./index";

const SEED = "fixture-1";

describe("fingerprintMd5", () => {
  it("matches node's MD5 over the public key blob, colon separated", () => {
    for (const algorithm of ["ed25519", "ecdsa-p256"] as const) {
      const key = generateKeypair(algorithm, SEED);
      const hex = createHash("md5").update(publicKeyBlob(key)).digest("hex");
      const expected = `MD5:${hex.match(/../g)!.join(":")}`;
      expect(fingerprintMd5(key)).toBe(expected);
      expect(fingerprintMd5(key)).toMatch(/^MD5:([0-9a-f]{2}:){15}[0-9a-f]{2}$/);
    }
  });
});

describe("keyFileName", () => {
  it("uses the names ssh looks for", () => {
    expect(keyFileName("ed25519")).toBe("id_ed25519");
    expect(keyFileName("ecdsa-p256")).toBe("id_ecdsa");
  });
});

describe("generateBundle", () => {
  it("returns the same key material run() does for the same seed", () => {
    const bundle = generateBundle({ algorithm: "ed25519", comment: "me@box", seed: SEED });
    const record = run(undefined, { algorithm: "ed25519", comment: "me@box", seed: SEED });
    expect(bundle.publicLine).toBe(record["Public key (OpenSSH)"]);
    expect(bundle.privateOpenSsh).toBe(record["Private key (OpenSSH)"]);
    expect(bundle.privatePkcs8).toBe(record["Private key (PKCS#8 PEM)"]);
    expect(bundle.publicPem).toBe(record["Public key (PEM)"]);
    expect(bundle.fingerprintSha256).toBe(record["Fingerprint (SHA256)"]);
    expect(bundle.fingerprintSha256).toBe(fingerprint(generateKeypair("ed25519", SEED)));
    expect(bundle.publicLine.endsWith(" me@box")).toBe(true);
  });

  it("writes commands against the conventional path for the key type", () => {
    const ed = generateBundle({ algorithm: "ed25519", seed: SEED });
    expect(ed.fileName).toBe("id_ed25519");
    expect(ed.commands.map((c) => c.command)).toEqual([
      "chmod 600 ~/.ssh/id_ed25519",
      "ssh-keygen -p -f ~/.ssh/id_ed25519",
      "ssh-copy-id -i ~/.ssh/id_ed25519.pub user@host",
      "ssh -i ~/.ssh/id_ed25519 user@host",
      "ssh-keygen -lf ~/.ssh/id_ed25519.pub",
    ]);
    const ec = generateBundle({ algorithm: "ecdsa-p256", seed: SEED });
    expect(ec.fileName).toBe("id_ecdsa");
    expect(ec.commands[0]!.command).toBe("chmod 600 ~/.ssh/id_ecdsa");
    expect(ec.publicLine.startsWith("ecdsa-sha2-nistp256 ")).toBe(true);
  });

  it("draws a different key each time without a seed", () => {
    const a = generateBundle({});
    const b = generateBundle({});
    expect(a.publicLine).not.toBe(b.publicLine);
    expect(a.algorithm).toBe("ed25519");
  });

  it("rejects a comment with a line break and an unknown key type", () => {
    expect(() => generateBundle({ comment: "a\nb" })).toThrow(/line break/);
    expect(() => generateBundle({ algorithm: "rsa" })).toThrow(/does not recognize/);
  });
});

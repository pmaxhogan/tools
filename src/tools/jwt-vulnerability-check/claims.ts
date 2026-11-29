/**
 * Registered JWT claims (RFC 7519 section 4.1) in plain words, plus the small
 * pure helpers the panel's claim buttons use. Kept in this tool's folder on
 * purpose: jwt-vulnerability-check carries its own copy so either tool can be
 * deleted without touching the other.
 */

export interface ClaimInfo {
  label: string;
  meaning: string;
  /** True when the value is a unix time in seconds. */
  time?: boolean;
}

export const CLAIM_INFO: Record<string, ClaimInfo> = {
  iss: { label: "Issuer", meaning: "Who created and signed the token." },
  sub: { label: "Subject", meaning: "Who the token is about, usually a user id." },
  aud: {
    label: "Audience",
    meaning: "Who the token is meant for. A verifier should reject one addressed to someone else.",
  },
  exp: {
    label: "Expires",
    meaning: "The token must be rejected at or after this time.",
    time: true,
  },
  nbf: { label: "Not before", meaning: "The token must be rejected before this time.", time: true },
  iat: { label: "Issued at", meaning: "When the token was created.", time: true },
  jti: { label: "Token id", meaning: "A unique id, used to stop the same token being replayed." },
};

export interface ExplainedClaim {
  name: string;
  label: string;
  value: string;
  meaning: string;
  /** Set for time claims: the instant in words, relative to `now`. */
  when?: string;
  /** "ok" | "warn" | "bad" for exp and nbf against `now`; absent otherwise. */
  status?: "ok" | "warn" | "bad";
}

function valueText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** "in 2 hours", "3 days ago", "now". Largest unit only, rounded down. */
export function relativeTime(target: number, now: number): string {
  const delta = Math.round(target - now);
  const abs = Math.abs(delta);
  if (abs < 5) return "now";
  const units: [number, string][] = [
    [31_557_600, "year"],
    [86_400, "day"],
    [3600, "hour"],
    [60, "minute"],
    [1, "second"],
  ];
  for (const [size, name] of units) {
    if (abs >= size) {
      const n = Math.floor(abs / size);
      const text = `${n} ${name}${n === 1 ? "" : "s"}`;
      return delta > 0 ? `in ${text}` : `${text} ago`;
    }
  }
  return "now";
}

function isoTime(seconds: number): string {
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return "not a valid time";
  return date.toISOString().replace(".000Z", "Z");
}

/**
 * Every claim in the payload, registered ones first in their usual order and
 * the rest in the order written, each with what it means. `now` is unix
 * seconds and is injected so the result is deterministic.
 */
export function explainClaims(payload: Record<string, unknown>, now: number): ExplainedClaim[] {
  const order = ["iss", "sub", "aud", "iat", "nbf", "exp", "jti"];
  const names = [
    ...order.filter((name) => name in payload),
    ...Object.keys(payload).filter((name) => !order.includes(name)),
  ];
  return names.map((name) => {
    const info = CLAIM_INFO[name];
    const raw = payload[name];
    const claim: ExplainedClaim = {
      name,
      label: info?.label ?? "Custom claim",
      value: valueText(raw),
      meaning: info?.meaning ?? "Not a registered claim; its meaning is up to the application.",
    };
    if (info?.time) {
      if (typeof raw === "number" && Number.isFinite(raw)) {
        claim.when = `${isoTime(raw)}, ${relativeTime(raw, now)}`;
        if (name === "exp") claim.status = raw <= now ? "bad" : "ok";
        if (name === "nbf") claim.status = raw > now ? "warn" : "ok";
        if (name === "iat" && raw > now + 60) claim.status = "warn";
      } else {
        claim.when = "should be a number of seconds since 1970";
        claim.status = "warn";
      }
    }
    return claim;
  });
}

/**
 * Sets or removes one claim in a payload written as JSON text and returns the
 * new text, two space indented. Returns null when the text is not a JSON
 * object, so the caller leaves the editor alone and lets validation speak.
 */
export function setClaim(payloadText: string, name: string, value: unknown): string | null {
  let parsed: unknown;
  try {
    parsed = payloadText.trim() === "" ? {} : JSON.parse(payloadText);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const next = { ...(parsed as Record<string, unknown>) };
  if (value === undefined) delete next[name];
  else next[name] = value;
  return JSON.stringify(next, null, 2);
}

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Check, Eye, EyeOff, ShieldAlert, ShieldCheck, Sparkles, X } from "@lucide/vue";
import { ToolError, type ToolMeta } from "@/tools/types";
import { decodeJwt, run as runCheck, type JwtResult } from "@/tools/jwt-vulnerability-check/index";
import { explainClaims, type ExplainedClaim } from "@/tools/jwt-vulnerability-check/claims";
import {
  SEVERITY_LABEL,
  looksLikePem,
  parseFindings,
  verifyWithPublicKey,
  type Finding,
  type PublicKeyVerdict,
  type Severity,
} from "@/tools/jwt-vulnerability-check/report";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import CopyButton from "../CopyButton.vue";
import EmptyState from "../EmptyState.vue";
import ErrorBanner from "../ErrorBanner.vue";

/**
 * Bespoke panel for the JWT vulnerability check: paste a token, read it, and
 * see what is wrong with it.
 *
 * The decoded header and payload, the claim explanations, the signature
 * status and the findings all come from src/tools/jwt-vulnerability-check
 * (run() for the checks, report.ts for ranking and public key verification).
 * This file only holds what is typed and renders the result.
 *
 * Nothing here is written to the URL fragment or storage: a token is a
 * credential, and so is the secret it was signed with.
 */
defineProps<{ meta: ToolMeta }>();

/** HS256, signed with the dictionary word "secret", so the weak secret check fires. */
const EXAMPLE_TOKEN =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTQyIiwicm9sZSI6ImFkbWluIiwiaWF0IjoxNzg1NjAwMDAwLCJleHAiOjE3ODU2ODY0MDB9.I2ntAuGdozxHD7lnk6bkN6Qwcg9dlAQV9xEotLLN68c";

const token = ref("");
const keyText = ref("");
const wordlist = ref("");
const showKey = ref(false);
const showWordlist = ref(false);
const exampleActive = ref(false);

const result = ref<JwtResult | null>(null);
const error = ref<{ message: string; fix?: string } | null>(null);
const publicVerdict = ref<PublicKeyVerdict | null>(null);

const now = ref(Math.floor(Date.now() / 1000));
let clock: ReturnType<typeof setInterval> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let runId = 0;

const keyIsPem = computed(() => looksLikePem(keyText.value));

async function check(): Promise<void> {
  const id = ++runId;
  const text = token.value.trim();
  if (text === "") {
    result.value = null;
    error.value = null;
    publicVerdict.value = null;
    return;
  }
  try {
    // A PEM block is a public key, not an HMAC secret: keep it out of the
    // HMAC check (where it would only ever fail) and verify it separately.
    const out = runCheck(text, {
      secret: keyIsPem.value ? "" : keyText.value,
      wordlist: wordlist.value,
      now: now.value,
      // Only a flag: run() words its asymmetric finding by whether a key came.
      publicKeyGiven: keyIsPem.value,
    });
    let verdict: PublicKeyVerdict | null = null;
    if (keyIsPem.value) {
      verdict = await verifyWithPublicKey(text, out.Algorithm ?? "", keyText.value);
    }
    if (id !== runId) return;
    result.value = out;
    publicVerdict.value = verdict;
    error.value = null;
  } catch (e) {
    if (id !== runId) return;
    result.value = null;
    publicVerdict.value = null;
    error.value =
      e instanceof ToolError
        ? { message: e.message, fix: e.fix }
        : { message: e instanceof Error ? e.message : "This token could not be read." };
  }
}

function schedule(): void {
  clearTimeout(timer);
  timer = setTimeout(() => void check(), 150);
}

const parts = computed(() => token.value.trim().split("."));
const findings = computed<Finding[]>(() => (result.value ? parseFindings(result.value) : []));

const claims = computed<ExplainedClaim[]>(() => {
  if (!result.value) return [];
  try {
    return explainClaims(decodeJwt(token.value).payload, now.value);
  } catch {
    return [];
  }
});

interface SignatureState {
  tone: "ok" | "bad" | "neutral";
  title: string;
  detail: string;
}

const signature = computed<SignatureState | null>(() => {
  const r = result.value;
  if (!r) return null;
  const v = publicVerdict.value;
  if (v) {
    if (v.status === "valid")
      return {
        tone: "ok",
        title: "Signature valid",
        detail: "Verified with the public key you provided.",
      };
    if (v.status === "invalid")
      return {
        tone: "bad",
        title: "Signature invalid",
        detail: "It does not match the public key you provided, or the token was altered.",
      };
    return { tone: "neutral", title: "Signature not checked", detail: v.reason };
  }
  const text = r["Signature valid"] ?? "";
  if (text.startsWith("true")) {
    return {
      tone: "ok",
      title: "Signature valid",
      detail: text.includes("guessed")
        ? "Verified with a secret this tool guessed, which is the problem: see the findings."
        : "Verified with the secret you provided.",
    };
  }
  if (text.startsWith("false")) {
    return {
      tone: keyText.value.trim() !== "" && !keyIsPem.value ? "bad" : "neutral",
      title:
        keyText.value.trim() !== "" && !keyIsPem.value
          ? "Signature invalid"
          : "Signature not verified",
      detail:
        keyText.value.trim() !== "" && !keyIsPem.value
          ? "The secret you provided does not produce this signature."
          : "It is not signed with a common weak secret. Add the real signing secret to verify it.",
    };
  }
  if (text.startsWith("n/a")) {
    return { tone: "bad", title: "Unsigned token", detail: "There is no signature to verify." };
  }
  return {
    tone: "neutral",
    title: "Signature not checked",
    detail: text.includes("asymmetric")
      ? "Paste the issuer's public key (BEGIN PUBLIC KEY) in the key box to verify it."
      : "This algorithm is not one this tool can verify.",
  };
});

const expiry = computed(() => result.value?.Expired ?? "");
const expired = computed(() => expiry.value.startsWith("yes"));
/** The nbf row run() writes says "not valid yet" while nbf is in the future. */
const notYet = computed(() => (result.value?.["Not before (nbf)"] ?? "").includes("not valid yet"));
const notYetText = computed(() => {
  const row = result.value?.["Not before (nbf)"] ?? "";
  const at = row.indexOf("starts in ");
  return at >= 0 ? `Not valid yet: it ${row.slice(at)}.` : "Not valid yet.";
});

/**
 * A password input drops line breaks, so a PEM block pasted into it would
 * arrive as one broken line. Catch the paste and keep the text whole; the box
 * then switches to a textarea because the text now looks like PEM.
 */
function onKeyPaste(event: ClipboardEvent): void {
  const text = event.clipboardData?.getData("text/plain") ?? "";
  if (!looksLikePem(text)) return;
  event.preventDefault();
  keyText.value = text;
}

function clearAll(): void {
  exampleActive.value = false;
  token.value = "";
  keyText.value = "";
  wordlist.value = "";
}

onMounted(() => {
  token.value = EXAMPLE_TOKEN;
  exampleActive.value = true;
  void check();
  clock = setInterval(() => {
    now.value = Math.floor(Date.now() / 1000);
  }, 30_000);
});

onBeforeUnmount(() => {
  clearTimeout(timer);
  if (clock !== undefined) clearInterval(clock);
});

watch(token, (value) => {
  if (exampleActive.value && value !== EXAMPLE_TOKEN) exampleActive.value = false;
});
watch([token, keyText, wordlist], schedule);

const SEVERITY_CLASS: Record<Severity, string> = {
  critical: "bg-destructive text-white",
  high: "bg-destructive/15 text-destructive",
  medium: "bg-foreground/10 text-foreground",
  low: "bg-foreground/10 text-foreground",
  info: "bg-card text-muted-foreground",
};

const TONE_CLASS: Record<string, string> = {
  ok: "bg-[color:var(--positive)]/15 text-[color:var(--positive)]",
  bad: "bg-destructive/10 text-destructive",
  neutral: "bg-card text-muted-foreground",
};
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <!-- inputs -->
    <div class="flex flex-col gap-4 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]">
      <div class="flex flex-col gap-1.5">
        <div class="flex min-h-8 flex-wrap items-center gap-2">
          <Label for="jwt-inspect-token" class="text-xs text-muted-foreground">Token</Label>
          <span
            v-if="exampleActive"
            class="inline-flex items-center gap-1.5 rounded-[8px] border bg-card py-0.5 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
          >
            <Sparkles class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="font-medium">Example token</span>
            <button
              type="button"
              aria-label="Clear example"
              class="relative grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none after:absolute after:-inset-2 hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              @click="clearAll"
            >
              <X class="size-3.5" aria-hidden="true" />
            </button>
          </span>
          <Button
            v-else-if="token !== ''"
            variant="ghost"
            size="sm"
            class="ml-auto"
            @click="clearAll"
          >
            Clear
          </Button>
        </div>
        <Textarea
          id="jwt-inspect-token"
          v-model="token"
          rows="4"
          class="min-h-24 bg-card font-mono text-sm break-all"
          spellcheck="false"
          autocomplete="off"
          autocapitalize="off"
          placeholder="Paste a JWT: eyJhbGciOi..."
        />
      </div>

      <div class="flex flex-col gap-1.5">
        <Label for="jwt-inspect-key" class="text-xs text-muted-foreground"
          >Signing secret or public key (optional)</Label
        >
        <div v-if="!keyIsPem" class="flex items-center gap-2">
          <Input
            id="jwt-inspect-key"
            v-model="keyText"
            :type="showKey ? 'text' : 'password'"
            class="min-w-0 flex-1 bg-card font-mono"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder="HMAC secret, or paste a BEGIN PUBLIC KEY block"
            @paste="onKeyPaste"
          />
          <Button
            variant="outline"
            size="icon"
            :aria-pressed="showKey"
            :aria-label="showKey ? 'Hide secret' : 'Show secret'"
            @click="showKey = !showKey"
          >
            <EyeOff v-if="showKey" class="size-4" aria-hidden="true" />
            <Eye v-else class="size-4" aria-hidden="true" />
          </Button>
        </div>
        <Textarea
          v-else
          id="jwt-inspect-key"
          v-model="keyText"
          rows="4"
          class="min-h-24 bg-card font-mono text-xs"
          spellcheck="false"
          autocomplete="off"
          autocapitalize="off"
        />
        <p class="text-xs text-muted-foreground">
          Without one, the token is still decoded and tested against a list of common weak secrets.
          The token and the key stay in this tab and are never put in the page address.
        </p>
      </div>

      <div class="flex flex-col gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          class="-ml-2.5 self-start text-muted-foreground"
          :aria-expanded="showWordlist"
          aria-controls="jwt-inspect-wordlist-wrap"
          @click="showWordlist = !showWordlist"
        >
          {{ showWordlist ? "Hide extra secrets" : "Try extra secrets" }}
        </Button>
        <div v-show="showWordlist" id="jwt-inspect-wordlist-wrap" class="flex flex-col gap-1.5">
          <Label for="jwt-inspect-wordlist" class="text-xs text-muted-foreground"
            >Extra secrets to try, one per line</Label
          >
          <Textarea
            id="jwt-inspect-wordlist"
            v-model="wordlist"
            rows="3"
            class="min-h-20 bg-card font-mono text-sm"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            placeholder="company-name&#10;staging-secret"
          />
        </div>
      </div>
    </div>

    <ErrorBanner v-if="error" :message="error.message" :hint="error.fix" />

    <EmptyState
      v-if="!result && !error"
      title="No token yet"
      hint="Paste a JSON Web Token above to decode it and check it for common weaknesses."
      icon="ShieldCheck"
    />

    <template v-if="result">
      <!-- the token, split -->
      <p
        class="rounded-[10px] bg-secondary p-3 font-mono text-xs leading-relaxed break-all shadow-[var(--sh-inset)]"
        aria-label="The token, split into header, payload and signature"
      >
        <span class="text-[color:var(--primary)]">{{ parts[0] }}</span><span
          class="text-muted-foreground"
          >.</span
        ><span class="text-foreground">{{ parts[1] }}</span
        ><span class="text-muted-foreground">.</span
        ><span class="text-[color:var(--positive)]">{{ parts[2] }}</span>
      </p>

      <!-- status tiles -->
      <div class="grid gap-3 sm:grid-cols-3" role="status">
        <div
          v-if="signature"
          class="flex items-start gap-3 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]"
          data-testid="jwt-signature"
        >
          <span
            class="grid size-8 shrink-0 place-items-center rounded-full"
            :class="TONE_CLASS[signature.tone]"
          >
            <Check v-if="signature.tone === 'ok'" class="size-4" aria-hidden="true" />
            <X v-else-if="signature.tone === 'bad'" class="size-4" aria-hidden="true" />
            <ShieldCheck v-else class="size-4" aria-hidden="true" />
          </span>
          <div class="min-w-0">
            <p class="text-sm font-semibold">{{ signature.title }}</p>
            <p class="text-xs text-muted-foreground">{{ signature.detail }}</p>
          </div>
        </div>
        <div
          class="flex items-start gap-3 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]"
        >
          <span
            class="grid size-8 shrink-0 place-items-center rounded-full"
            :class="expired || notYet ? TONE_CLASS.bad : TONE_CLASS.neutral"
          >
            <X v-if="expired || notYet" class="size-4" aria-hidden="true" />
            <Check v-else class="size-4" aria-hidden="true" />
          </span>
          <div class="min-w-0">
            <p class="text-sm font-semibold">
              {{ expired ? "Expired" : notYet ? "Not valid yet" : "Expiry" }}
            </p>
            <p class="text-xs text-muted-foreground">{{ expiry }}</p>
            <p v-if="notYet" class="text-xs text-foreground">{{ notYetText }}</p>
          </div>
        </div>
        <div
          class="flex items-start gap-3 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]"
        >
          <span
            class="grid size-8 shrink-0 place-items-center rounded-full"
            :class="findings.length ? TONE_CLASS.bad : TONE_CLASS.ok"
          >
            <ShieldAlert v-if="findings.length" class="size-4" aria-hidden="true" />
            <ShieldCheck v-else class="size-4" aria-hidden="true" />
          </span>
          <div class="min-w-0">
            <p class="text-sm font-semibold">
              {{
                findings.length
                  ? `${findings.length} finding${findings.length === 1 ? "" : "s"}`
                  : "No findings"
              }}
            </p>
            <p class="text-xs text-muted-foreground">
              Algorithm <span class="font-mono text-foreground">{{ result.Algorithm }}</span>
            </p>
          </div>
        </div>
      </div>

      <!-- findings -->
      <section class="flex flex-col gap-2" aria-labelledby="jwt-findings-heading">
        <h3
          id="jwt-findings-heading"
          class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
        >
          Findings
        </h3>
        <ul v-if="findings.length" class="flex flex-col gap-2" data-testid="jwt-findings">
          <li
            v-for="(finding, i) in findings"
            :key="i"
            class="flex items-start gap-3 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]"
          >
            <span
              class="mt-0.5 shrink-0 rounded-[8px] px-2 py-0.5 text-xs font-semibold"
              :class="SEVERITY_CLASS[finding.severity]"
              >{{ SEVERITY_LABEL[finding.severity] }}</span
            >
            <p class="min-w-0 text-sm break-words">{{ finding.text }}</p>
          </li>
        </ul>
        <p
          v-else
          class="rounded-[10px] bg-secondary p-3 text-sm text-muted-foreground shadow-[var(--sh-inset)]"
        >
          No classic weaknesses in the checks run: the algorithm is not none, the signature is not a
          common weak secret, and the key id does not look injectable. That is not proof the token
          is safe, only that it passes these checks.
        </p>
      </section>

      <!-- decoded -->
      <div class="grid gap-3 lg:grid-cols-2">
        <div
          v-for="key in ['Header', 'Payload']"
          :key="key"
          class="min-w-0 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">{{
              key
            }}</span>
            <CopyButton :text="result[key] ?? ''" :aria-label="`Copy ${key}`" />
          </div>
          <pre
            tabindex="0"
            :aria-label="`Decoded ${key}`"
            class="max-h-72 overflow-auto font-mono text-xs leading-relaxed outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >{{ result[key] }}</pre>
        </div>
      </div>

      <!-- claims -->
      <section
        v-if="claims.length"
        class="flex flex-col gap-2"
        aria-labelledby="jwt-claims-heading"
      >
        <h3
          id="jwt-claims-heading"
          class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
        >
          Claims explained
        </h3>
        <dl class="grid gap-2 sm:grid-cols-2">
          <div
            v-for="claim in claims"
            :key="claim.name"
            class="min-w-0 rounded-[10px] bg-secondary px-3 py-2 shadow-[var(--sh-inset)]"
          >
            <dt class="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
              <span class="font-mono font-medium text-foreground">{{ claim.name }}</span>
              <span>{{ claim.label }}</span>
            </dt>
            <dd class="font-mono text-sm break-all">{{ claim.value }}</dd>
            <dd v-if="claim.when" class="text-xs tabular-nums">{{ claim.when }}</dd>
            <dd class="text-xs text-muted-foreground">{{ claim.meaning }}</dd>
          </div>
        </dl>
      </section>
    </template>
  </div>
</template>

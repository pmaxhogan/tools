<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Check, Eye, EyeOff, Sparkles, X } from "@lucide/vue";
import { ToolError, type ToolMeta } from "@/tools/types";
import {
  generateDemoKeyPair,
  run as runJwt,
  signWithHeader,
  type JwtAlgorithm,
  type JwtGeneratorResult,
  type SignedToken,
} from "@/tools/jwt-generator/index";
import { explainClaims, setClaim, type ExplainedClaim } from "@/tools/jwt-generator/claims";
import { readFragment, writeFragment } from "@/lib/fragment";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";

/**
 * Bespoke panel for the JWT generator: a debugger style workbench.
 *
 * Sign: header and payload editors side by side, claim buttons that write
 * real unix times into the payload, an algorithm picker, a masked key field,
 * and the live signed token split into its three colored parts.
 * Verify: paste a token and a key, get a verdict and the decoded claims.
 *
 * All signing, verifying and claim math live in src/tools/jwt-generator. The
 * key, the payload and the token never reach the URL fragment or storage;
 * only the mode and the algorithm round trip through a shared link.
 */
defineProps<{ meta: ToolMeta }>();

const MODES = [
  { value: "sign", label: "Sign a token" },
  { value: "verify", label: "Verify a token" },
];

const ALGS = ["HS256", "HS384", "HS512", "RS256", "ES256"].map((value) => ({
  value,
  label: value,
}));

const EXAMPLE_PAYLOAD = `{
  "sub": "1234567890",
  "name": "Example User",
  "admin": false,
  "iat": 1516239022
}`;
const EXAMPLE_SECRET = "example-secret-do-not-use";

const EXPIRY_PRESETS = [
  { label: "+15 min", seconds: 900 },
  { label: "+1 hour", seconds: 3600 },
  { label: "+1 day", seconds: 86_400 },
  { label: "+30 days", seconds: 2_592_000 },
];

const mode = ref("sign");
const alg = ref<string>("HS256");
const headerText = ref("");
const payloadText = ref("");
const keyText = ref("");
const showKey = ref(false);
const ready = ref(false);
const exampleActive = ref(false);

/** Public half of a demo key pair, shown so the token can be verified later. */
const demoPublicKey = ref("");
/** The private half of that pair, so an edited key box can drop a public key that no longer matches. */
const demoPrivateKey = ref("");
const demoBusy = ref(false);

const signed = ref<SignedToken | null>(null);
const signError = ref<{ message: string; fix?: string } | null>(null);

const verifyToken = ref("");
const verifyKey = ref("");
const verifyResult = ref<JwtGeneratorResult | null>(null);
const verifyError = ref<{ message: string; fix?: string } | null>(null);

/** Ticks so relative times ("in 14 minutes") stay true while the page is open. */
const now = ref(Math.floor(Date.now() / 1000));
let clock: ReturnType<typeof setInterval> | undefined;

const isHmac = computed(() => alg.value.startsWith("HS"));
/** RFC 7518 asks for an HMAC key at least as long as the hash output. */
const minSecretBytes = computed(() => Number(alg.value.slice(2)) / 8);
const shortSecret = computed(() => {
  if (!isHmac.value || keyText.value === "") return false;
  return new TextEncoder().encode(keyText.value).length < minSecretBytes.value;
});
const headerPlaceholder = computed(() => JSON.stringify({ alg: alg.value, typ: "JWT" }, null, 2));

function toError(e: unknown): { message: string; fix?: string } {
  if (e instanceof ToolError) return { message: e.message, fix: e.fix };
  return { message: e instanceof Error ? e.message : "This could not be processed." };
}

/* ------------------------------------------------------------------ */
/* sign                                                                */
/* ------------------------------------------------------------------ */

let signRun = 0;
let signTimer: ReturnType<typeof setTimeout> | undefined;

async function signNow(): Promise<void> {
  const id = ++signRun;
  if (payloadText.value.trim() === "" && keyText.value === "") {
    signed.value = null;
    signError.value = null;
    return;
  }
  try {
    const out = await signWithHeader(headerText.value, payloadText.value, keyText.value, alg.value);
    if (id !== signRun) return;
    signed.value = out;
    signError.value = null;
  } catch (e) {
    if (id !== signRun) return;
    signed.value = null;
    signError.value = toError(e);
  }
}

function scheduleSign(): void {
  clearTimeout(signTimer);
  signTimer = setTimeout(() => void signNow(), 150);
}

/** Which editor an error belongs to, so the message sits next to the box at fault. */
const headerError = computed(() =>
  signError.value?.message.includes("header") ? signError.value : null,
);
const payloadError = computed(() =>
  signError.value && /payload/i.test(signError.value.message) ? signError.value : null,
);
const otherSignError = computed(() =>
  signError.value && !headerError.value && !payloadError.value ? signError.value : null,
);

const claims = computed<ExplainedClaim[]>(() =>
  signed.value ? explainClaims(signed.value.payload, now.value) : [],
);

function applyClaim(name: string, value: unknown): void {
  // The claim buttons write the current time, so the clock the claim list is
  // judged against has to be current too, or "nbf = now" reads as not valid yet.
  now.value = Math.floor(Date.now() / 1000);
  const next = setClaim(payloadText.value, name, value);
  if (next !== null) payloadText.value = next;
}

function setExpiry(seconds: number): void {
  applyClaim("exp", Math.floor(Date.now() / 1000) + seconds);
}

function setNow(name: "iat" | "nbf"): void {
  applyClaim(name, Math.floor(Date.now() / 1000));
}

function formatPayload(): void {
  const next = setClaim(payloadText.value, "__noop__", undefined);
  if (next !== null) payloadText.value = next;
}

async function makeDemoKey(): Promise<void> {
  if (demoBusy.value || isHmac.value) return;
  demoBusy.value = true;
  try {
    const pair = await generateDemoKeyPair(alg.value as JwtAlgorithm);
    demoPrivateKey.value = pair.privateKeyPem;
    keyText.value = pair.privateKeyPem;
    demoPublicKey.value = pair.publicKeyPem;
  } catch (e) {
    signError.value = toError(e);
  } finally {
    demoBusy.value = false;
  }
}

function clearExample(): void {
  exampleActive.value = false;
  payloadText.value = "";
  keyText.value = "";
  signed.value = null;
  signError.value = null;
}

function sendToVerify(): void {
  if (!signed.value) return;
  verifyToken.value = signed.value.token;
  verifyKey.value = isHmac.value ? keyText.value : demoPublicKey.value;
  mode.value = "verify";
}

/* ------------------------------------------------------------------ */
/* verify                                                              */
/* ------------------------------------------------------------------ */

let verifyRun = 0;
let verifyTimer: ReturnType<typeof setTimeout> | undefined;

async function verifyNow(): Promise<void> {
  const id = ++verifyRun;
  if (verifyToken.value.trim() === "" || verifyKey.value.trim() === "") {
    verifyResult.value = null;
    verifyError.value = null;
    return;
  }
  try {
    const out = await runJwt(verifyToken.value, {
      mode: "verify",
      key: verifyKey.value,
      alg: "",
    });
    if (id !== verifyRun) return;
    verifyResult.value = out;
    verifyError.value = null;
  } catch (e) {
    if (id !== verifyRun) return;
    verifyResult.value = null;
    verifyError.value = toError(e);
  }
}

function scheduleVerify(): void {
  clearTimeout(verifyTimer);
  verifyTimer = setTimeout(() => void verifyNow(), 150);
}

const verifyValid = computed(() => verifyResult.value?.Signature === "valid");
const verifyClaims = computed<ExplainedClaim[]>(() => {
  const text = verifyResult.value?.Payload;
  if (!text) return [];
  try {
    return explainClaims(JSON.parse(text) as Record<string, unknown>, now.value);
  } catch {
    return [];
  }
});
const verifyNeedsKey = computed(
  () => verifyToken.value.trim() !== "" && verifyKey.value.trim() === "",
);

/* ------------------------------------------------------------------ */
/* plumbing                                                            */
/* ------------------------------------------------------------------ */

function syncFragment(): void {
  const opts: Record<string, string> = {};
  if (mode.value !== "sign") opts.mode = mode.value;
  if (alg.value !== "HS256") opts.alg = alg.value;
  // Mode and algorithm only: claims, tokens and keys stay in this tab.
  writeFragment({ opts });
}

onMounted(() => {
  const raw = readFragment().opts;
  const shared = raw.mode !== undefined || raw.alg !== undefined;
  if (MODES.some((m) => m.value === raw.mode)) mode.value = raw.mode!;
  if (ALGS.some((a) => a.value === raw.alg?.toUpperCase())) alg.value = raw.alg!.toUpperCase();
  ready.value = true;
  if (!shared) {
    payloadText.value = EXAMPLE_PAYLOAD;
    keyText.value = EXAMPLE_SECRET;
    showKey.value = true;
    exampleActive.value = true;
  }
  void signNow();
  clock = setInterval(() => {
    now.value = Math.floor(Date.now() / 1000);
  }, 15_000);
});

onBeforeUnmount(() => {
  clearTimeout(signTimer);
  clearTimeout(verifyTimer);
  if (clock !== undefined) clearInterval(clock);
});

watch([headerText, payloadText, keyText, alg], () => {
  if (!ready.value) return;
  if (
    exampleActive.value &&
    (payloadText.value !== EXAMPLE_PAYLOAD || keyText.value !== EXAMPLE_SECRET)
  ) {
    exampleActive.value = false;
  }
  scheduleSign();
});

watch(alg, (next, previous) => {
  // A secret is not a PEM key and the reverse: switching families empties the
  // field instead of signing with a key of the wrong kind.
  if (next.startsWith("HS") !== previous.startsWith("HS")) {
    keyText.value = "";
    demoPublicKey.value = "";
    showKey.value = false;
  } else if (!next.startsWith("HS") && next !== previous) {
    keyText.value = "";
    demoPublicKey.value = "";
  }
});

watch(keyText, (value) => {
  // Any edit to the key box means the demo public key may no longer match the
  // key that signs, and handing verifiers the wrong key is worse than none.
  if (demoPublicKey.value !== "" && value !== demoPrivateKey.value) {
    demoPublicKey.value = "";
    demoPrivateKey.value = "";
  }
});

watch(mode, (next) => {
  // Switching to Verify by hand carries the token just signed, like "Verify it".
  if (next === "verify" && verifyToken.value === "" && signed.value) {
    verifyToken.value = signed.value.token;
    verifyKey.value = isHmac.value ? keyText.value : demoPublicKey.value;
  }
});

watch([verifyToken, verifyKey], scheduleVerify);
watch([mode, alg], () => {
  if (ready.value) syncFragment();
});

const STATUS_CLASS: Record<string, string> = {
  ok: "text-[color:var(--positive)]",
  warn: "text-foreground",
  bad: "text-destructive",
};
const STATUS_TEXT: Record<string, string> = {
  ok: "ok",
  warn: "check this",
  bad: "expired",
};
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <Segmented v-model="mode" :options="MODES" label="Mode" wrap class="self-start" />

    <!-- ============================== SIGN ============================== -->
    <template v-if="mode === 'sign'">
      <div class="flex flex-col gap-1.5">
        <span id="jwt-alg-label" class="text-xs text-muted-foreground">Algorithm</span>
        <Segmented
          v-model="alg"
          :options="ALGS"
          aria-labelledby="jwt-alg-label"
          wrap
          class="self-start"
        />
        <p class="text-xs text-muted-foreground">
          {{
            isHmac
              ? "HMAC with a shared secret: whoever can verify the token can also forge one."
              : "A private key signs and the matching public key verifies, so a verifier cannot mint tokens."
          }}
        </p>
      </div>

      <div class="grid gap-4 lg:grid-cols-2">
        <!-- header -->
        <div class="flex flex-col gap-1.5 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]">
          <Label
            for="jwt-header"
            class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
            >Header</Label
          >
          <Textarea
            id="jwt-header"
            v-model="headerText"
            rows="5"
            class="min-h-28 bg-card font-mono text-sm"
            spellcheck="false"
            autocapitalize="off"
            :placeholder="headerPlaceholder"
            :aria-invalid="headerError ? 'true' : undefined"
            aria-describedby="jwt-header-hint"
          />
          <p id="jwt-header-hint" class="text-xs text-muted-foreground">
            Leave empty for the standard header. Add fields such as kid here; alg always follows the
            picker above.
          </p>
          <p v-if="headerError" class="text-xs text-destructive" role="alert">
            {{ headerError.message }}
          </p>
        </div>

        <!-- payload -->
        <div class="flex flex-col gap-1.5 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]">
          <div class="flex flex-wrap items-center gap-2">
            <Label
              for="jwt-payload"
              class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
              >Payload</Label
            >
            <span
              v-if="exampleActive"
              class="inline-flex items-center gap-1.5 rounded-[8px] border bg-card py-0.5 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
            >
              <Sparkles class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="font-medium">Example input</span>
              <button
                type="button"
                aria-label="Clear example"
                class="relative grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none after:absolute after:-inset-2 hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                @click="clearExample"
              >
                <X class="size-3.5" aria-hidden="true" />
              </button>
            </span>
          </div>
          <Textarea
            id="jwt-payload"
            v-model="payloadText"
            rows="8"
            class="min-h-44 bg-card font-mono text-sm"
            spellcheck="false"
            autocapitalize="off"
            placeholder='{ "sub": "1234567890" }'
            :aria-invalid="payloadError ? 'true' : undefined"
          />
          <p v-if="payloadError" class="text-xs text-destructive" role="alert">
            {{ payloadError.message }}
            <span v-if="payloadError.fix" class="text-muted-foreground">{{
              payloadError.fix
            }}</span>
          </p>
          <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Claim helpers">
            <Button variant="outline" size="sm" @click="setNow('iat')">iat = now</Button>
            <Button variant="outline" size="sm" @click="setNow('nbf')">nbf = now</Button>
            <Button
              v-for="preset in EXPIRY_PRESETS"
              :key="preset.seconds"
              variant="outline"
              size="sm"
              :aria-label="`Set exp to now ${preset.label}`"
              @click="setExpiry(preset.seconds)"
            >
              exp {{ preset.label }}
            </Button>
            <Button variant="ghost" size="sm" @click="applyClaim('exp', undefined)">
              Remove exp
            </Button>
            <Button variant="ghost" size="sm" @click="formatPayload">Format</Button>
          </div>
        </div>
      </div>

      <!-- key -->
      <div class="flex flex-col gap-1.5">
        <Label for="jwt-key" class="text-xs text-muted-foreground">{{
          isHmac ? "Shared secret" : "Private key (PKCS#8 PEM)"
        }}</Label>
        <div v-if="isHmac" class="flex items-center gap-2">
          <Input
            id="jwt-key"
            v-model="keyText"
            :type="showKey ? 'text' : 'password'"
            class="min-w-0 flex-1 font-mono"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder="The secret both sides share"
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
        <p v-if="shortSecret" class="text-xs text-foreground" role="status">
          This secret is shorter than {{ minSecretBytes }} bytes. {{ alg }} expects a key at least
          as long as its hash, and a short secret can be guessed: the JWT Vulnerability Check tries
          common ones in seconds.
        </p>
        <template v-if="!isHmac">
          <Textarea
            id="jwt-key"
            v-model="keyText"
            rows="4"
            class="min-h-24 font-mono text-xs"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            placeholder="-----BEGIN PRIVATE KEY-----"
          />
          <div class="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" :disabled="demoBusy" @click="makeDemoKey">
              {{ demoBusy ? "Generating..." : "Generate a demo key pair" }}
            </Button>
            <span class="text-xs text-muted-foreground"
              >A throwaway pair made in this tab, for trying things out.</span
            >
          </div>
          <div
            v-if="demoPublicKey"
            class="flex flex-col gap-1.5 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)]"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs text-muted-foreground"
                >Matching public key (give this to verifiers)</span
              >
              <CopyButton
                :text="demoPublicKey"
                label="Copy public key"
                toast-title="Public key copied"
              />
            </div>
            <pre class="max-h-32 overflow-auto font-mono text-xs">{{ demoPublicKey }}</pre>
          </div>
        </template>
        <p class="text-xs text-muted-foreground">
          The key stays in this tab. It is never written to the page address or saved.
        </p>
      </div>

      <ErrorBanner
        v-if="otherSignError"
        :message="otherSignError.message"
        :hint="otherSignError.fix"
      />

      <!-- token -->
      <div
        v-if="signed"
        class="flex flex-col gap-3 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]"
        data-testid="jwt-token"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
            >Signed token</span
          >
          <div class="flex flex-wrap items-center gap-1">
            <Button variant="ghost" size="sm" @click="sendToVerify">Verify it</Button>
            <CopyButton :text="signed.token" label="Copy token" toast-title="Token copied" />
          </div>
        </div>
        <p class="font-mono text-sm leading-relaxed break-all select-all">
          <span class="text-[color:var(--primary)]">{{ signed.parts[0] }}</span><span
            class="text-muted-foreground"
            >.</span
          ><span class="text-foreground">{{ signed.parts[1] }}</span
          ><span class="text-muted-foreground">.</span
          ><span class="text-[color:var(--positive)]">{{ signed.parts[2] }}</span>
        </p>
        <p class="text-xs text-muted-foreground">
          <span class="font-medium text-[color:var(--primary)]">Header</span>,
          <span class="font-medium text-foreground">payload</span> and
          <span class="font-medium text-[color:var(--positive)]">signature</span>, each base64url,
          joined by dots. The header and payload are encoded, not encrypted: anyone holding the
          token can read them.
        </p>
      </div>

      <!-- claims -->
      <div v-if="claims.length" class="flex flex-col gap-2">
        <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >Claims in this token</span
        >
        <dl class="grid gap-2 sm:grid-cols-2">
          <div
            v-for="claim in claims"
            :key="claim.name"
            class="min-w-0 rounded-[10px] bg-secondary px-3 py-2 shadow-[var(--sh-inset)]"
          >
            <dt class="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
              <span class="font-mono font-medium text-foreground">{{ claim.name }}</span>
              <span>{{ claim.label }}</span>
              <span v-if="claim.status" :class="STATUS_CLASS[claim.status]" class="font-medium">{{
                claim.name === "nbf" && claim.status === "warn"
                  ? "not valid yet"
                  : STATUS_TEXT[claim.status]
              }}</span>
            </dt>
            <dd class="font-mono text-sm break-all">{{ claim.value }}</dd>
            <dd v-if="claim.when" class="text-xs tabular-nums">{{ claim.when }}</dd>
            <dd class="text-xs text-muted-foreground">{{ claim.meaning }}</dd>
          </div>
        </dl>
      </div>
    </template>

    <!-- ============================= VERIFY ============================= -->
    <template v-else>
      <div class="flex flex-col gap-4 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]">
        <div class="flex flex-col gap-1.5">
          <Label for="jwt-verify-token" class="text-xs text-muted-foreground">Token</Label>
          <Textarea
            id="jwt-verify-token"
            v-model="verifyToken"
            rows="4"
            class="min-h-24 bg-card font-mono text-sm break-all"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            placeholder="eyJhbGciOi..."
          />
        </div>
        <div class="flex flex-col gap-1.5">
          <Label for="jwt-verify-key" class="text-xs text-muted-foreground"
            >Secret, or public key (SPKI PEM)</Label
          >
          <Textarea
            id="jwt-verify-key"
            v-model="verifyKey"
            rows="2"
            class="min-h-16 bg-card font-mono text-sm"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            placeholder="The shared secret, or -----BEGIN PUBLIC KEY-----"
          />
          <p class="text-xs text-muted-foreground">
            The algorithm is read from the token's own header. Neither box is written to the page
            address.
          </p>
        </div>
      </div>

      <p v-if="verifyNeedsKey && !verifyError" class="text-sm text-muted-foreground" role="status">
        Add the secret or public key to check the signature.
      </p>
      <ErrorBanner v-if="verifyError" :message="verifyError.message" :hint="verifyError.fix" />

      <div
        v-if="verifyResult && !verifyNeedsKey"
        class="flex flex-col gap-4 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]"
        role="status"
        data-testid="jwt-verdict"
      >
        <div class="flex items-center gap-3">
          <span
            class="grid size-9 shrink-0 place-items-center rounded-full"
            :class="
              verifyValid
                ? 'bg-[color:var(--positive)]/15 text-[color:var(--positive)]'
                : 'bg-destructive/10 text-destructive'
            "
          >
            <Check v-if="verifyValid" class="size-5" aria-hidden="true" />
            <X v-else class="size-5" aria-hidden="true" />
          </span>
          <div class="min-w-0">
            <p class="text-lg leading-tight font-semibold">
              {{ verifyValid ? "Signature valid" : "Signature invalid" }}
            </p>
            <p class="text-sm text-muted-foreground">{{ verifyResult.Verdict }}</p>
          </div>
        </div>
        <dl class="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
          <div
            v-for="key in [
              'Algorithm checked',
              'Expiry check',
              'Not before check',
              'Checked against',
            ]"
            :key="key"
            class="min-w-0"
          >
            <dt class="text-xs text-muted-foreground">{{ key }}</dt>
            <dd class="font-mono text-sm break-words">{{ verifyResult[key] }}</dd>
          </div>
        </dl>
        <div class="grid gap-3 lg:grid-cols-2">
          <div v-for="key in ['Header', 'Payload']" :key="key" class="min-w-0">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs text-muted-foreground">{{ key }}</span>
              <CopyButton :text="verifyResult[key] ?? ''" :aria-label="`Copy ${key}`" />
            </div>
            <pre class="max-h-64 overflow-auto rounded-[8px] bg-card p-3 font-mono text-xs">{{
              verifyResult[key]
            }}</pre>
          </div>
        </div>
        <dl v-if="verifyClaims.length" class="grid gap-2 sm:grid-cols-2">
          <div
            v-for="claim in verifyClaims"
            :key="claim.name"
            class="min-w-0 rounded-[8px] bg-card px-3 py-2"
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
      </div>
    </template>
  </div>
</template>

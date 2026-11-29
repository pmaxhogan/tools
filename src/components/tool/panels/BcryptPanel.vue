<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Check, Eye, EyeOff, Sparkles, X } from "@lucide/vue";
import { ToolError, type ToolMeta } from "@/tools/types";
import {
  attackEstimate,
  BCRYPT_CONFIRM_ABOVE,
  bcryptCost,
  describeHash,
  detectAlgorithm,
  estimateBcryptMs,
  humanDuration,
  run as runKdf,
  type BcryptOpts,
  type BcryptResult,
} from "@/tools/bcrypt-generator/index";
import { readFragment, writeFragment } from "@/lib/fragment";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";
import CopyButton from "../CopyButton.vue";
import ErrorBanner from "../ErrorBanner.vue";
import ProgressBar from "../ProgressBar.vue";

/**
 * Bespoke panel for the password hasher.
 *
 * The generic shell re-ran the tool on every keystroke, and a slow hash is
 * slow on purpose: at bcrypt cost 15 that froze the page for seconds per
 * character. Here nothing runs until Hash or Verify is pressed, and the work
 * happens in a worker (src/lib/kdf-worker.ts) the page can terminate, so the
 * tab stays responsive and Cancel actually cancels.
 *
 * All hashing and all hash parsing live in src/tools/bcrypt-generator. The
 * password and the hash never reach the URL fragment or storage; only the
 * mode, the algorithm and its parameters round trip through a shared link.
 */
defineProps<{ meta: ToolMeta }>();

const MODES = [
  { value: "hash", label: "Hash a password" },
  { value: "verify", label: "Verify a hash" },
];

const ALGORITHMS = [
  { value: "bcrypt", label: "bcrypt" },
  { value: "argon2id", label: "argon2id" },
  { value: "argon2i", label: "argon2i" },
  { value: "argon2d", label: "argon2d" },
  { value: "scrypt", label: "scrypt" },
];

interface Settings {
  mode: string;
  algorithm: string;
  cost: number;
  iterations: number;
  memoryKiB: number;
  parallelism: number;
  hashLength: number;
  scryptN: number;
}

const DEFAULTS: Settings = {
  mode: "hash",
  algorithm: "bcrypt",
  cost: 10,
  iterations: 3,
  memoryKiB: 65536,
  parallelism: 1,
  hashLength: 32,
  scryptN: 15,
};

type NumberKey = "cost" | "iterations" | "memoryKiB" | "parallelism" | "hashLength" | "scryptN";

const LIMITS: Record<NumberKey, readonly [number, number]> = {
  cost: [4, 15],
  iterations: [1, 10],
  memoryKiB: [8192, 1048576],
  parallelism: [1, 8],
  hashLength: [16, 64],
  scryptN: [10, 20],
};

interface ParamField {
  key: NumberKey;
  label: string;
  hint: string;
  unit?: string;
}

const PARAMS: Record<string, ParamField[]> = {
  bcrypt: [
    {
      key: "cost",
      label: "Cost",
      hint: "Each step doubles the work. 10 is about 100 ms here, 12 is a common server setting.",
    },
  ],
  argon2: [
    { key: "memoryKiB", label: "Memory", unit: "KiB", hint: "65536 KiB is 64 MiB." },
    { key: "iterations", label: "Iterations", hint: "Passes over the memory." },
    { key: "parallelism", label: "Parallelism", hint: "Lanes." },
    { key: "hashLength", label: "Hash length", unit: "bytes", hint: "32 is the usual size." },
  ],
  scrypt: [
    {
      key: "scryptN",
      label: "Cost (log2 N)",
      hint: "15 means N = 32768 and about 32 MiB. Each step doubles time and memory.",
    },
  ],
};

const EXAMPLE_PASSWORD = "example-password-not-a-real-one";

const settings = ref<Settings>({ ...DEFAULTS });
const password = ref("");
const hashToCheck = ref("");
const showPassword = ref(false);
const ready = ref(false);
/** True while the password box still holds the worked example. */
const exampleActive = ref(false);

const result = ref<BcryptResult | null>(null);
/** The mode the current result belongs to, so switching modes hides a stale one. */
const resultMode = ref("hash");
const durationMs = ref(0);
const error = ref<{ message: string; fix?: string } | null>(null);
const running = ref(false);
const elapsed = ref(0);

const paramFields = computed<ParamField[]>(() => {
  const a = settings.value.algorithm;
  if (a === "bcrypt") return PARAMS.bcrypt!;
  if (a === "scrypt") return PARAMS.scrypt!;
  return PARAMS.argon2!;
});

const detected = computed(() => detectAlgorithm(hashToCheck.value));
const checkParts = computed(() => describeHash(hashToCheck.value));
const resultParts = computed(() => (result.value?.Hash ? describeHash(result.value.Hash) : []));
const estimate = computed(() => attackEstimate(durationMs.value));
const durationText = computed(() =>
  durationMs.value < 1000
    ? `${Math.round(durationMs.value)} ms`
    : `${(durationMs.value / 1000).toFixed(2)} s`,
);

/**
 * A pasted bcrypt hash can declare any cost up to 31, and one check at cost 31
 * runs for more than a day. Above BCRYPT_CONFIRM_ABOVE the panel shows the
 * estimate and waits for an explicit "Verify anyway".
 */
const verifyCost = computed(() =>
  settings.value.mode === "verify" ? bcryptCost(hashToCheck.value) : null,
);
const costConfirmed = ref(false);
const needsCostConfirm = computed(
  () => verifyCost.value !== null && verifyCost.value > BCRYPT_CONFIRM_ABOVE,
);
const costEstimateText = computed(() =>
  verifyCost.value === null ? "" : humanDuration(estimateBcryptMs(verifyCost.value) / 1000),
);

const canRun = computed(() => {
  if (running.value) return false;
  if (password.value === "") return false;
  if (settings.value.mode === "verify") {
    if (needsCostConfirm.value && !costConfirmed.value) return false;
    return hashToCheck.value.trim() !== "";
  }
  return true;
});

function verifyAnyway(): void {
  costConfirmed.value = true;
  start();
}

/* ------------------------------------------------------------------ */
/* worker                                                              */
/* ------------------------------------------------------------------ */

let worker: Worker | null = null;
let workerBroken = false;
let requestId = 0;
let ticker: ReturnType<typeof setInterval> | undefined;

function stopWorker(): void {
  worker?.terminate();
  worker = null;
}

function stopTicker(): void {
  if (ticker !== undefined) clearInterval(ticker);
  ticker = undefined;
}

function finish(): void {
  running.value = false;
  stopTicker();
}

function toError(e: unknown): { message: string; fix?: string } {
  if (e instanceof ToolError) return { message: e.message, fix: e.fix };
  const anyError = e as { message?: string; fix?: string } | null;
  return {
    message: anyError?.message ?? "The hash could not be computed.",
    fix: anyError?.fix,
  };
}

function ensureWorker(): Worker | null {
  if (workerBroken || typeof Worker === "undefined") return null;
  if (worker) return worker;
  try {
    const created = new Worker(new URL("../../../lib/kdf-worker.ts", import.meta.url), {
      type: "module",
    });
    created.onmessage = (event: MessageEvent) => {
      const data = event.data as {
        id: number;
        result?: BcryptResult;
        ms?: number;
        error?: { message: string; fix?: string };
      };
      if (data.id !== requestId) return;
      if (data.error) {
        result.value = null;
        error.value = data.error;
      } else if (data.result) {
        result.value = data.result;
        durationMs.value = data.ms ?? 0;
        error.value = null;
      }
      finish();
    };
    created.onerror = () => {
      // The worker script failed to load or crashed. Fall back to running on
      // this thread for the rest of the visit: slower to respond, still right.
      workerBroken = true;
      stopWorker();
      if (running.value) void runInline(pendingInput, pendingOpts);
    };
    worker = created;
    return created;
  } catch {
    workerBroken = true;
    return null;
  }
}

let pendingInput = "";
let pendingOpts: BcryptOpts = { ...DEFAULTS };

async function runInline(input: string, opts: BcryptOpts): Promise<void> {
  const id = requestId;
  const started = performance.now();
  try {
    const out = await runKdf(input, opts);
    if (id !== requestId) return;
    result.value = out;
    durationMs.value = performance.now() - started;
    error.value = null;
  } catch (e) {
    if (id !== requestId) return;
    result.value = null;
    error.value = toError(e);
  } finally {
    if (id === requestId) finish();
  }
}

function start(): void {
  if (!canRun.value) return;
  // A confirmation covers one run: the next press of Verify asks again.
  costConfirmed.value = false;
  const s = settings.value;
  const verify = s.mode === "verify";
  // Verify takes the password on the first line and the hash on the second,
  // the same shape the curl endpoint reads. A password cannot contain a line
  // break here (it is a single line input), so the join is unambiguous.
  pendingInput = verify ? `${password.value}\n${hashToCheck.value.trim()}` : password.value;
  pendingOpts = { ...s };
  requestId += 1;
  resultMode.value = s.mode;
  result.value = null;
  error.value = null;
  running.value = true;
  elapsed.value = 0;
  const began = performance.now();
  stopTicker();
  ticker = setInterval(() => {
    elapsed.value = (performance.now() - began) / 1000;
  }, 100);

  const target = ensureWorker();
  if (target) target.postMessage({ id: requestId, input: pendingInput, opts: pendingOpts });
  else void runInline(pendingInput, pendingOpts);
}

function cancel(): void {
  if (!running.value) return;
  requestId += 1;
  // A wasm hash cannot be interrupted, so canceling means discarding the
  // worker; the next run starts a fresh one.
  stopWorker();
  finish();
}

/* ------------------------------------------------------------------ */
/* state plumbing                                                      */
/* ------------------------------------------------------------------ */

function clamp(value: number, [min, max]: readonly [number, number], fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function commitNumber(key: NumberKey, event: Event): void {
  const el = event.target as HTMLInputElement;
  const value = clamp(Number(el.value), LIMITS[key], settings.value[key]);
  settings.value[key] = value;
  el.value = String(value);
}

function syncFragment(): void {
  const opts: Record<string, string> = {};
  const s = settings.value as unknown as Record<string, unknown>;
  const d = DEFAULTS as unknown as Record<string, unknown>;
  for (const key of Object.keys(d)) {
    if (s[key] !== d[key]) opts[key] = String(s[key]);
  }
  // Settings only. The password and the hash are never written anywhere.
  writeFragment({ opts });
}

function loadFragment(): boolean {
  const raw = readFragment().opts;
  const next = { ...DEFAULTS } as unknown as Record<string, unknown>;
  const d = DEFAULTS as unknown as Record<string, unknown>;
  let any = false;
  for (const key of Object.keys(d)) {
    const value = raw[key];
    if (value === undefined) continue;
    any = true;
    next[key] = typeof d[key] === "number" ? Number(value) : value;
  }
  const s = next as unknown as Settings;
  if (!MODES.some((m) => m.value === s.mode)) s.mode = DEFAULTS.mode;
  if (!ALGORITHMS.some((a) => a.value === s.algorithm)) s.algorithm = DEFAULTS.algorithm;
  for (const key of Object.keys(LIMITS) as NumberKey[]) {
    s[key] = clamp(s[key], LIMITS[key], DEFAULTS[key]);
  }
  settings.value = s;
  return any;
}

function clearExample(): void {
  exampleActive.value = false;
  password.value = "";
  result.value = null;
  error.value = null;
}

function clearAll(): void {
  cancel();
  exampleActive.value = false;
  password.value = "";
  hashToCheck.value = "";
  result.value = null;
  error.value = null;
}

/** Sends the hash just made to Verify, so the round trip is one click. */
function verifyThisHash(): void {
  const hash = result.value?.Hash;
  if (!hash) return;
  hashToCheck.value = hash;
  settings.value.mode = "verify";
}

function onPanelKey(event: KeyboardEvent): void {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    start();
  }
}

onMounted(() => {
  const shared = loadFragment();
  ready.value = true;
  // A first visit fills in an obviously fake password, ready to hash, but runs
  // nothing: the page copy promises that only the button starts a hash. A
  // shared link carries settings the visitor chose, so it stays empty.
  if (!shared) {
    password.value = EXAMPLE_PASSWORD;
    exampleActive.value = true;
    showPassword.value = true;
  }
});

// A confirmation covers the hash it was given, not whatever is pasted next.
watch(hashToCheck, () => {
  costConfirmed.value = false;
});

watch(password, (value) => {
  if (exampleActive.value && value !== EXAMPLE_PASSWORD) {
    exampleActive.value = false;
    showPassword.value = false;
  }
});

watch(
  settings,
  () => {
    if (!ready.value) return;
    syncFragment();
  },
  { deep: true },
);

onBeforeUnmount(() => {
  requestId += 1;
  stopWorker();
  stopTicker();
});

const matched = computed(() => result.value?.Match === "yes");
const showResult = computed(
  () => result.value !== null && resultMode.value === settings.value.mode && !running.value,
);
const runLabel = computed(() => (settings.value.mode === "verify" ? "Verify" : "Hash"));
const algorithmNote = computed(() => {
  switch (settings.value.algorithm) {
    case "bcrypt":
      return "The long-standing default. It reads only the first 72 bytes of a password.";
    case "argon2id":
      return "The current recommendation for new systems: memory hard, and resistant to both GPU and side channel attacks.";
    case "argon2i":
      return "Tuned against side channel attacks. Prefer argon2id unless a spec asks for this one.";
    case "argon2d":
      return "Tuned against GPU attacks. Prefer argon2id unless a spec asks for this one.";
    default:
      return "Memory hard and widely deployed. It has no standard encoded string, so this tool writes its own.";
  }
});
</script>

<template>
  <div
    class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6"
    @keydown="onPanelKey"
  >
    <Segmented v-model="settings.mode" :options="MODES" label="Mode" wrap class="self-start" />

    <!-- inputs -->
    <div class="flex flex-col gap-4 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]">
      <div class="flex flex-col gap-1.5">
        <!-- min-h holds the row at the chip's height, so the chip appearing after hydration moves nothing -->
        <div class="flex min-h-7 flex-wrap items-center gap-2">
          <Label for="kdf-password" class="text-xs text-muted-foreground">Password</Label>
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
        <div class="flex items-center gap-2">
          <Input
            id="kdf-password"
            v-model="password"
            :type="showPassword ? 'text' : 'password'"
            class="min-w-0 flex-1 bg-card font-mono"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder="Type the password"
            @keydown.enter.exact.prevent="start"
          />
          <Button
            variant="outline"
            size="icon"
            :aria-pressed="showPassword"
            :aria-label="showPassword ? 'Hide password' : 'Show password'"
            @click="showPassword = !showPassword"
          >
            <EyeOff v-if="showPassword" class="size-4" aria-hidden="true" />
            <Eye v-else class="size-4" aria-hidden="true" />
          </Button>
        </div>
        <p class="text-xs text-muted-foreground">
          Nothing runs until you press {{ runLabel }}. The password stays in this tab and is never
          put in the page address.
        </p>
      </div>

      <div v-if="settings.mode === 'verify'" class="flex flex-col gap-1.5">
        <Label for="kdf-hash" class="text-xs text-muted-foreground">Hash to check against</Label>
        <Textarea
          id="kdf-hash"
          v-model="hashToCheck"
          rows="2"
          class="min-h-16 bg-card font-mono text-sm break-all"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="$2b$12$... or $argon2id$v=19$... or $scrypt$ln=15,..."
        />
        <p v-if="hashToCheck.trim() !== ''" class="text-xs text-muted-foreground" role="status">
          <template v-if="detected">
            Detected: <span class="font-medium text-foreground">{{ detected }}</span>. Its own
            parameters are used, so there is nothing to set.
          </template>
          <template v-else>
            This does not start with a prefix this tool reads ($2a$, $2b$, $2y$, $argon2id$,
            $argon2i$, $argon2d$ or $scrypt$).
          </template>
        </p>
        <div
          v-if="needsCostConfirm && !costConfirmed"
          class="flex flex-col gap-2 rounded-[10px] border bg-card p-3 text-sm"
          role="status"
          data-testid="cost-confirm"
        >
          <p>
            This hash declares cost {{ verifyCost }}, which is 2^{{ verifyCost }} rounds. One check
            takes roughly {{ costEstimateText }} in a typical browser, and it keeps running until it
            finishes or you press Cancel.
          </p>
          <Button
            variant="outline"
            size="sm"
            class="self-start"
            :disabled="password === '' || running"
            @click="verifyAnyway"
          >
            Verify anyway
          </Button>
        </div>
      </div>
    </div>

    <!-- algorithm and parameters (hash mode only: a stored hash carries its own) -->
    <div v-if="settings.mode === 'hash'" class="flex flex-col gap-4">
      <div class="flex flex-col gap-1.5">
        <span id="kdf-algorithm-label" class="text-xs text-muted-foreground">Algorithm</span>
        <Segmented
          v-model="settings.algorithm"
          :options="ALGORITHMS"
          aria-labelledby="kdf-algorithm-label"
          wrap
          class="self-start"
        />
        <p class="text-xs text-muted-foreground">{{ algorithmNote }}</p>
      </div>

      <div class="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <div v-for="field in paramFields" :key="field.key" class="flex flex-col gap-1.5">
          <Label :for="`kdf-${field.key}`" class="text-xs text-muted-foreground"
            >{{ field.label }}<template v-if="field.unit"> ({{ field.unit }})</template></Label
          >
          <Input
            :id="`kdf-${field.key}`"
            type="number"
            inputmode="numeric"
            :min="LIMITS[field.key][0]"
            :max="LIMITS[field.key][1]"
            step="1"
            :value="settings[field.key]"
            :aria-describedby="`kdf-${field.key}-hint`"
            class="font-mono tabular-nums"
            @change="(e: Event) => commitNumber(field.key, e)"
          />
          <p :id="`kdf-${field.key}-hint`" class="text-xs text-muted-foreground">
            {{ field.hint }} Range {{ LIMITS[field.key][0] }} to
            {{ LIMITS[field.key][1].toLocaleString("en-US") }}.
          </p>
        </div>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <Button :disabled="!canRun" @click="start">{{ runLabel }}</Button>
      <Button v-if="running" variant="outline" @click="cancel">Cancel</Button>
      <Button v-else-if="password !== '' || hashToCheck !== ''" variant="ghost" @click="clearAll">
        Clear
      </Button>
      <span class="hidden text-xs text-muted-foreground sm:inline">
        or press
        <kbd class="rounded-[8px] bg-secondary px-1.5 py-0.5 font-mono">Ctrl</kbd>
        <kbd class="ml-1 rounded-[8px] bg-secondary px-1.5 py-0.5 font-mono">Enter</kbd>
      </span>
    </div>

    <ProgressBar
      v-if="running"
      :label="settings.mode === 'verify' ? 'Verifying' : 'Hashing'"
      :detail="`${elapsed.toFixed(1)} s`"
    />

    <ErrorBanner v-if="error && !running" :message="error.message" :hint="error.fix" />

    <!-- hash result -->
    <div
      v-if="showResult && result && resultMode === 'hash'"
      class="flex flex-col gap-4 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]"
      data-testid="hash-result"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >Hash</span
        >
        <div class="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="sm" @click="verifyThisHash">Verify this hash</Button>
          <CopyButton :text="result.Hash ?? ''" label="Copy hash" toast-title="Hash copied" />
        </div>
      </div>
      <p class="font-mono text-sm leading-relaxed break-all select-all" data-testid="hash-value">
        {{ result.Hash }}
      </p>

      <dl v-if="resultParts.length" class="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
        <div v-for="part in resultParts" :key="part.label" class="min-w-0">
          <dt class="text-xs text-muted-foreground">{{ part.label }}</dt>
          <dd class="font-mono break-all">{{ part.value }}</dd>
          <dd class="text-xs text-muted-foreground">{{ part.note }}</dd>
        </div>
      </dl>

      <div class="flex flex-col gap-1 text-sm">
        <p>
          Took <span class="font-mono font-medium tabular-nums">{{ durationText }}</span> in this
          browser.
        </p>
        <p class="text-xs text-muted-foreground">
          At that speed one core tries about {{ estimate.perSecond }} guesses per second, so a list
          of a million candidate passwords takes {{ estimate.forList }}. An attacker with dedicated
          hardware is faster, so treat that as an upper bound on their time, not a promise.
        </p>
        <p v-if="result.Warning" class="text-xs text-foreground">{{ result.Warning }}</p>
        <p v-if="result.Note" class="text-xs text-muted-foreground">{{ result.Note }}</p>
      </div>
    </div>

    <!-- verify result -->
    <div
      v-if="showResult && result && resultMode === 'verify'"
      class="flex flex-col gap-3 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]"
      role="status"
      data-testid="verify-result"
    >
      <div class="flex items-center gap-3">
        <span
          class="grid size-9 shrink-0 place-items-center rounded-full"
          :class="
            matched
              ? 'bg-[color:var(--positive)]/15 text-[color:var(--positive)]'
              : 'bg-destructive/10 text-destructive'
          "
        >
          <Check v-if="matched" class="size-5" aria-hidden="true" />
          <X v-else class="size-5" aria-hidden="true" />
        </span>
        <div class="min-w-0">
          <p class="text-lg leading-tight font-semibold">
            {{ matched ? "Match" : "No match" }}
          </p>
          <p class="text-sm text-muted-foreground">
            {{
              matched
                ? "This password produces this hash."
                : "This password does not produce this hash."
            }}
          </p>
        </div>
      </div>
      <dl class="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
        <div class="min-w-0">
          <dt class="text-xs text-muted-foreground">Algorithm detected</dt>
          <dd class="font-mono break-all">{{ result["Algorithm detected"] }}</dd>
        </div>
        <div class="min-w-0">
          <dt class="text-xs text-muted-foreground">Parameters</dt>
          <dd class="font-mono break-words">{{ result.Parameters }}</dd>
        </div>
        <div class="min-w-0">
          <dt class="text-xs text-muted-foreground">Time to verify</dt>
          <dd class="font-mono tabular-nums">{{ durationText }}</dd>
        </div>
      </dl>
      <dl v-if="checkParts.length" class="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
        <div v-for="part in checkParts" :key="part.label" class="min-w-0">
          <dt class="text-xs text-muted-foreground">{{ part.label }}</dt>
          <dd class="font-mono break-all">{{ part.value }}</dd>
          <dd class="text-xs text-muted-foreground">{{ part.note }}</dd>
        </div>
      </dl>
      <p v-if="result.Warning" class="text-xs text-foreground">{{ result.Warning }}</p>
      <p v-if="result.Note" class="text-xs text-muted-foreground">{{ result.Note }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { Download, KeyRound, RefreshCw } from "lucide-vue-next";
import { ToolError, type ToolMeta } from "@/tools/types";
import { generateBundle, type SshKeyBundle } from "@/tools/ssh-key-generator/index";
import { readFragment, writeFragment } from "@/lib/fragment";
import { downloadText } from "@/lib/download";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import CopyButton from "../CopyButton.vue";
import EmptyState from "../EmptyState.vue";
import ErrorBanner from "../ErrorBanner.vue";

/**
 * Bespoke panel for the SSH key generator.
 *
 * A key pair is only made when Generate is pressed: changing the key type or
 * the comment must not silently replace a key the visitor may already have
 * copied. The private and public halves get their own wells, each with Copy
 * and Download under the file name ssh expects.
 *
 * All key generation and formatting live in src/tools/ssh-key-generator. The
 * keys exist only in this component's memory; the fragment carries the key
 * type and comment and nothing else.
 */
defineProps<{ meta: ToolMeta }>();

const TYPES = [
  { value: "ed25519", label: "Ed25519" },
  { value: "ecdsa-p256", label: "ECDSA P-256" },
];

const PRIVATE_FORMATS = [
  { value: "openssh", label: "OpenSSH" },
  { value: "pkcs8", label: "PKCS#8 PEM" },
];

const PUBLIC_FORMATS = [
  { value: "openssh", label: "OpenSSH line" },
  { value: "pem", label: "PEM" },
];

const algorithm = ref("ed25519");
const comment = ref("");
const privateFormat = ref("openssh");
const publicFormat = ref("openssh");
const ready = ref(false);

const bundle = ref<SshKeyBundle | null>(null);
/** The settings the shown key was made with, to flag a key that no longer matches them. */
const madeWith = ref({ algorithm: "", comment: "" });
const error = ref<{ message: string; fix?: string } | null>(null);

function generate(): void {
  try {
    bundle.value = generateBundle({ algorithm: algorithm.value, comment: comment.value });
    madeWith.value = { algorithm: algorithm.value, comment: comment.value.trim() };
    error.value = null;
  } catch (e) {
    bundle.value = null;
    error.value =
      e instanceof ToolError
        ? { message: e.message, fix: e.fix }
        : { message: e instanceof Error ? e.message : "Could not generate a key pair." };
  }
}

function privateText(b: SshKeyBundle): string {
  return privateFormat.value === "pkcs8" ? b.privatePkcs8 : b.privateOpenSsh;
}

function publicText(b: SshKeyBundle): string {
  return publicFormat.value === "pem" ? b.publicPem : b.publicLine;
}

function privateFile(b: SshKeyBundle): string {
  return privateFormat.value === "pkcs8" ? `${b.fileName}.pk8.pem` : b.fileName;
}

function publicFile(b: SshKeyBundle): string {
  return publicFormat.value === "pem" ? `${b.fileName}.pub.pem` : `${b.fileName}.pub`;
}

/** A key file ends with a newline; ssh rejects a private key that does not. */
function withNewline(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}

function downloadPrivate(b: SshKeyBundle): void {
  downloadText(withNewline(privateText(b)), privateFile(b), "application/octet-stream");
}

function downloadPublic(b: SshKeyBundle): void {
  downloadText(withNewline(publicText(b)), publicFile(b), "text/plain");
}

function stale(): boolean {
  return (
    bundle.value !== null &&
    (madeWith.value.algorithm !== algorithm.value ||
      madeWith.value.comment !== comment.value.trim())
  );
}

function syncFragment(): void {
  const opts: Record<string, string> = {};
  if (algorithm.value !== "ed25519") opts.algorithm = algorithm.value;
  if (comment.value.trim() !== "") opts.comment = comment.value.trim();
  // Settings only: a key in a link would not be a secret any more.
  writeFragment({ opts });
}

onMounted(() => {
  const raw = readFragment().opts;
  if (TYPES.some((t) => t.value === raw.algorithm)) algorithm.value = raw.algorithm!;
  if (typeof raw.comment === "string") comment.value = raw.comment;
  ready.value = true;
});

watch([algorithm, comment], () => {
  if (ready.value) syncFragment();
});

function onPanelKey(event: KeyboardEvent): void {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    generate();
  }
}
</script>

<template>
  <div
    class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6"
    @keydown="onPanelKey"
  >
    <div class="grid gap-4 sm:grid-cols-2">
      <div class="flex flex-col gap-1.5">
        <span id="ssh-type-label" class="text-xs text-muted-foreground">Key type</span>
        <Segmented
          v-model="algorithm"
          :options="TYPES"
          aria-labelledby="ssh-type-label"
          wrap
          class="self-start"
        />
        <p class="text-xs text-muted-foreground">
          {{
            algorithm === "ed25519"
              ? "The modern default: short, fast, supported by every OpenSSH since 2014."
              : "For devices and FIPS environments that only accept a NIST curve."
          }}
        </p>
      </div>
      <div class="flex flex-col gap-1.5">
        <Label for="ssh-comment" class="text-xs text-muted-foreground">Comment (optional)</Label>
        <Input
          id="ssh-comment"
          v-model="comment"
          class="font-mono"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="you@laptop"
          @keydown.enter.exact.prevent="generate"
        />
        <p class="text-xs text-muted-foreground">
          Ends the public key line so the key is recognizable in a list. It is not secret.
        </p>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <Button @click="generate">
        <RefreshCw v-if="bundle" class="size-4" aria-hidden="true" />
        <KeyRound v-else class="size-4" aria-hidden="true" />
        {{ bundle ? "Generate a new pair" : "Generate key pair" }}
      </Button>
      <p v-if="stale()" class="text-xs text-muted-foreground" role="status">
        Settings changed. The pair below was made with the earlier ones; generate again to apply
        them.
      </p>
    </div>

    <ErrorBanner v-if="error" :message="error.message" :hint="error.fix" />

    <EmptyState
      v-if="!bundle && !error"
      title="No key pair yet"
      hint="Press Generate key pair. The keys are made in this tab and never leave it."
      icon="KeySquare"
    />

    <template v-if="bundle">
      <!-- private key -->
      <section
        class="flex flex-col gap-3 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]"
        aria-labelledby="ssh-private-heading"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3
            id="ssh-private-heading"
            class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >
            Private key
          </h3>
          <Segmented
            v-model="privateFormat"
            :options="PRIVATE_FORMATS"
            label="Private key format"
            size="sm"
          />
        </div>
        <pre
          tabindex="0"
          aria-label="Private key"
          class="max-h-56 overflow-auto rounded-[8px] bg-card p-3 font-mono text-xs leading-relaxed outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          data-testid="ssh-private"
          >{{ privateText(bundle) }}</pre>
        <div class="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" @click="downloadPrivate(bundle)">
            <Download class="size-4" aria-hidden="true" />
            Download {{ privateFile(bundle) }}
          </Button>
          <CopyButton
            :text="withNewline(privateText(bundle))"
            label="Copy private key"
            toast-title="Private key copied"
          />
        </div>
        <p class="text-xs text-muted-foreground">
          Keep this one to yourself. Save it as
          <span class="font-mono text-foreground">~/.ssh/{{ bundle.fileName }}</span>
          with permissions 600. It is written without a passphrase; the commands below add one.
        </p>
      </section>

      <!-- public key -->
      <section
        class="flex flex-col gap-3 rounded-[10px] bg-secondary p-4 shadow-[var(--sh-inset)]"
        aria-labelledby="ssh-public-heading"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3
            id="ssh-public-heading"
            class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
          >
            Public key
          </h3>
          <Segmented
            v-model="publicFormat"
            :options="PUBLIC_FORMATS"
            label="Public key format"
            size="sm"
          />
        </div>
        <pre
          tabindex="0"
          aria-label="Public key"
          class="max-h-40 overflow-auto rounded-[8px] bg-card p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          data-testid="ssh-public"
          >{{ publicText(bundle) }}</pre>
        <div class="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" @click="downloadPublic(bundle)">
            <Download class="size-4" aria-hidden="true" />
            Download {{ publicFile(bundle) }}
          </Button>
          <CopyButton
            :text="publicText(bundle)"
            label="Copy public key"
            toast-title="Public key copied"
          />
        </div>
        <p class="text-xs text-muted-foreground">
          This is the half you hand out. The OpenSSH line goes on its own line in
          <span class="font-mono text-foreground">~/.ssh/authorized_keys</span> on the server, or
          into the SSH keys page of a Git host.
        </p>
      </section>

      <!-- fingerprints -->
      <section class="flex flex-col gap-2" aria-labelledby="ssh-fp-heading">
        <h3
          id="ssh-fp-heading"
          class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
        >
          Fingerprints
        </h3>
        <div
          v-for="fp in [
            { label: 'SHA256', value: bundle.fingerprintSha256 },
            { label: 'MD5 (legacy)', value: bundle.fingerprintMd5 },
          ]"
          :key="fp.label"
          class="flex items-center gap-2 rounded-[10px] bg-secondary px-3 py-2 shadow-[var(--sh-inset)]"
        >
          <span class="w-24 shrink-0 text-xs text-muted-foreground">{{ fp.label }}</span>
          <span class="min-w-0 flex-1 font-mono text-xs break-all">{{ fp.value }}</span>
          <CopyButton :text="fp.value" :aria-label="`Copy ${fp.label} fingerprint`" />
        </div>
        <p class="text-xs text-muted-foreground">
          {{ bundle.label }}. Compare a fingerprint with what a server or Git host shows for the key
          to confirm it is this one.
        </p>
      </section>

      <!-- commands -->
      <section class="flex flex-col gap-2" aria-labelledby="ssh-cmd-heading">
        <h3
          id="ssh-cmd-heading"
          class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
        >
          Use it
        </h3>
        <div
          v-for="item in bundle.commands"
          :key="item.command"
          class="flex flex-col gap-1 rounded-[10px] bg-secondary px-3 py-2 shadow-[var(--sh-inset)] sm:flex-row sm:items-center sm:gap-3"
        >
          <span class="text-xs text-muted-foreground sm:w-64 sm:shrink-0">{{ item.label }}</span>
          <span class="flex min-w-0 flex-1 items-center gap-2">
            <code class="min-w-0 flex-1 font-mono text-xs break-all">{{ item.command }}</code>
            <CopyButton :text="item.command" :aria-label="`Copy command: ${item.label}`" />
          </span>
        </div>
      </section>
    </template>
  </div>
</template>

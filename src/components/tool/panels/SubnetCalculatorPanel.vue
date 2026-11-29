<script lang="ts">
/** Set once the visitor clears the worked example; survives view transitions. */
let exampleDismissed = false;
</script>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { Sparkles, X } from "@lucide/vue";
import { ToolError, type ToolMeta } from "@/tools/types";
import { run } from "@/tools/subnet-calculator/index";
import {
  addressBits,
  adjacent,
  aggregate,
  bitsOf,
  checkMembership,
  formatAddress,
  formatCidr,
  formatCount,
  parentNetwork,
  parseHostList,
  parseNetwork,
  prefixForHosts,
  rowsToCsv,
  splitEqual,
  subnetRow,
  vlsm,
  type Network,
  type SubnetRow,
  type VlsmRow,
} from "@/tools/subnet-calculator/net";
import { readFragment, writeFragment } from "@/lib/fragment";
import { downloadText } from "@/lib/download";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Segmented } from "@/components/ui/segmented";
import { Slider } from "@/components/ui/slider";
import CopyButton from "../CopyButton.vue";
import EmptyState from "../EmptyState.vue";
import ErrorBanner from "../ErrorBanner.vue";
import KeyValueGrid from "../KeyValueGrid.vue";

/**
 * Bespoke panel for the subnet calculator. One network field drives a result
 * table, a bit view with a prefix slider, and a set of planning tools (equal
 * split, VLSM by host counts, aggregation, membership, neighbors). Every
 * number comes from the pure code in src/tools/subnet-calculator; this
 * component only holds the text the visitor typed and renders what comes back.
 */
const props = defineProps<{ meta: ToolMeta }>();

type Failure = { message: string; fix?: string };
type Outcome<T> = { ok: true; value: T } | { ok: false; error: Failure };

/** Runs a pure call and turns a ToolError into something the template can show. */
function attempt<T>(fn: () => T): Outcome<T> {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    return {
      ok: false,
      error:
        e instanceof ToolError
          ? { message: e.message, fix: e.fix }
          : { message: e instanceof Error ? e.message : String(e) },
    };
  }
}

const TABS = [
  { value: "split", label: "Split equally" },
  { value: "vlsm", label: "By host counts" },
  { value: "aggregate", label: "Aggregate" },
  { value: "contains", label: "Contains IP" },
  { value: "neighbors", label: "Neighbors" },
];
const SPLIT_LIMIT = 1024;

const input = ref("");
const tab = ref("split");
const splitCount = ref("4");
const hostsNeeded = ref("");
const hostList = ref("Sales 50\nEngineering 120\nGuest wifi 25\nRouter link 2");
const aggregateList = ref("");
const probe = ref("");

const exampleText = props.meta.examples?.[0]?.input ?? "";
const exampleActive = ref(false);
const mounted = ref(false);
let debounce: ReturnType<typeof setTimeout> | undefined;

/* ---------------------------------------------------------------- */
/* the network                                                       */
/* ---------------------------------------------------------------- */

const parsed = computed<Outcome<Network> | null>(() =>
  input.value.trim() ? attempt(() => parseNetwork(input.value)) : null,
);
const net = computed<Network | null>(() => (parsed.value?.ok ? parsed.value.value : null));
const maxBits = computed(() => (net.value ? bitsOf(net.value.version) : 32));

/** The same rows the API returns, so the page and curl never disagree. */
const details = computed<Record<string, string> | null>(() => {
  const n = net.value;
  if (!n) return null;
  const out = attempt(() =>
    run(`${formatAddress(n.version, n.address)}/${n.prefix}`, { split: 0 }),
  );
  return out.ok ? out.value : null;
});

const bitGroups = computed(() =>
  net.value ? addressBits(net.value.version, net.value.address, net.value.prefix) : [],
);

function setPrefix(prefix: number): void {
  const n = net.value;
  if (!n) return;
  const clamped = Math.min(maxBits.value, Math.max(0, Math.round(prefix)));
  if (clamped === n.prefix) return;
  input.value = `${formatAddress(n.version, n.address)}/${clamped}`;
}

const hostsPrefix = computed(() => {
  const n = net.value;
  const count = Number(hostsText.value.replace(/[,_\s]/g, ""));
  if (!n || !hostsText.value.trim() || !Number.isFinite(count) || count < 1) return null;
  const prefix = prefixForHosts(n.version, BigInt(Math.floor(count)));
  return prefix < 0 ? null : prefix;
});

function applyHosts(): void {
  if (hostsPrefix.value !== null) setPrefix(hostsPrefix.value);
}

/* ---------------------------------------------------------------- */
/* planning tools                                                    */
/* ---------------------------------------------------------------- */

/**
 * The split count as text. An Input can hand back a number rather than a
 * string (it does for type="number"), and calling a string method on that
 * took the whole panel down, so nothing reads the ref directly.
 */
const splitText = computed(() => String(splitCount.value ?? "").trim());
const splitAsked = computed(() => Math.floor(Number(splitText.value)));
const hostsText = computed(() => String(hostsNeeded.value ?? ""));
const netVersion = computed(() => net.value?.version ?? 4);

const splitResult = computed(() => {
  const n = net.value;
  if (!n) return null;
  const count = Number(splitText.value);
  if (!splitText.value || !Number.isFinite(count)) return null;
  return attempt(() => splitEqual(n, Math.floor(count), SPLIT_LIMIT));
});

/** True when the split produced more subnets than were asked for (3 becomes 4). */
const splitRounded = computed(() => {
  const result = splitResult.value;
  if (!result?.ok) return false;
  const asked = splitAsked.value;
  return asked >= 1 && result.value.total !== BigInt(asked);
});

const vlsmResult = computed(() => {
  const n = net.value;
  if (!n || !hostList.value.trim()) return null;
  return attempt(() => vlsm(n, parseHostList(hostList.value)));
});

const aggregateResult = computed(() =>
  aggregateList.value.trim() ? attempt(() => aggregate(aggregateList.value)) : null,
);

const membership = computed(() => {
  const n = net.value;
  if (!n || !probe.value.trim()) return null;
  return attempt(() => checkMembership(n, probe.value));
});

const neighbors = computed(() => {
  const n = net.value;
  if (!n) return null;
  const near = adjacent(n);
  const parent = parentNetwork(n);
  return {
    previous: near.previous,
    current: subnetRow(n.version, n.network, n.prefix),
    next: near.next,
    parent: parent ? formatCidr(parent) : null,
  };
});

/** The rows of whichever table is on screen, for the copy and download buttons. */
const tableRows = computed<(SubnetRow | VlsmRow)[]>(() => {
  if (tab.value === "split" && splitResult.value?.ok) return splitResult.value.value.rows;
  if (tab.value === "vlsm" && vlsmResult.value?.ok) return vlsmResult.value.value.rows;
  return [];
});

function downloadTable(): void {
  downloadText(rowsToCsv(tableRows.value), `subnets-${tab.value}.csv`, "text/csv");
}

function goTo(cidr: string): void {
  input.value = cidr;
}

/* ---------------------------------------------------------------- */
/* example and fragment                                              */
/* ---------------------------------------------------------------- */

function loadExample(): void {
  exampleActive.value = true;
  input.value = exampleText;
}

function clearExample(): void {
  exampleDismissed = true;
  exampleActive.value = false;
  input.value = "";
}

watch(input, (value) => {
  if (exampleActive.value && value !== exampleText) exampleActive.value = false;
});

/*
 * Any change to the planning tools is the visitor's own state, even on the
 * example network: without this, a new split count on the example wrote no
 * fragment and a copied link reopened with 4. Sync, so the restore in
 * onMounted (which runs before `mounted` is set) does not count as an edit.
 */
watch(
  [tab, splitCount, hostList, aggregateList, probe],
  () => {
    if (mounted.value) exampleActive.value = false;
  },
  { flush: "sync" },
);

watch([input, tab, splitCount, hostList, aggregateList, probe], () => {
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    if (!mounted.value || exampleActive.value) return;
    // Nothing entered and nothing changed: leave the address bar clean.
    if (!input.value && tab.value === "split" && splitText.value === "4") {
      writeFragment({ opts: {} });
      return;
    }
    const opts: Record<string, string> = { tab: tab.value };
    if (tab.value === "split") opts.split = splitText.value;
    if (tab.value === "vlsm" && hostList.value.length <= 1000) opts.hosts = hostList.value;
    if (tab.value === "aggregate" && aggregateList.value.length <= 1000)
      opts.list = aggregateList.value;
    if (tab.value === "contains" && probe.value) opts.ip = probe.value;
    writeFragment({ input: input.value || undefined, opts });
  }, 150);
});

onMounted(() => {
  const frag = readFragment();
  const { opts } = frag;
  if (opts.tab && TABS.some((t) => t.value === opts.tab)) tab.value = opts.tab;
  // Links from before this panel carry only `split`, with 0 meaning "off".
  if (opts.split !== undefined && Number(opts.split) > 0) {
    splitCount.value = opts.split;
    if (!opts.tab) tab.value = "split";
  }
  if (opts.hosts !== undefined) hostList.value = opts.hosts;
  if (opts.list !== undefined) aggregateList.value = opts.list;
  if (opts.ip !== undefined) probe.value = opts.ip;

  if (frag.input) input.value = frag.input;
  else if (exampleDismissed) clearExample();
  mounted.value = true;
});

/*
 * Seeded in setup so the server render already holds the result table, the
 * bit view and the planning tabs (filling it in onMounted grew the panel from
 * about 600 to 1,850 px at phone width, a large layout shift). The server
 * cannot see the fragment, so it always renders the example; onMounted swaps
 * in a shared link, or empties the box if the visitor dismissed the example.
 */
if (exampleText) loadExample();

onUnmounted(() => clearTimeout(debounce));

const LABEL = "text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase";
const WELL = "rounded-[10px] bg-secondary shadow-[var(--sh-inset)]";
const TH = "py-1 pr-3 font-sans font-semibold text-muted-foreground";
const TD = "py-1.5 pr-3";
const CIDR_LINK =
  "rounded-[6px] py-1 text-left font-mono underline decoration-dotted underline-offset-2 outline-none hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50";
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <!-- network input -->
    <div class="flex flex-col gap-2">
      <div class="flex flex-wrap items-center gap-2">
        <label for="subnet-input" :class="LABEL">Network</label>
        <span
          v-if="exampleActive"
          class="inline-flex items-center gap-1.5 rounded-[8px] border bg-card py-1 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
        >
          <Sparkles class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span class="font-medium">Example input</span>
          <button
            type="button"
            aria-label="Clear example"
            class="grid size-6 place-items-center rounded-full text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            @click="clearExample"
          >
            <X class="size-3.5" aria-hidden="true" />
          </button>
        </span>
      </div>
      <Input
        id="subnet-input"
        v-model="input"
        spellcheck="false"
        autocapitalize="off"
        autocomplete="off"
        placeholder="192.168.1.0/24"
        aria-describedby="subnet-input-hint"
        class="h-auto rounded-[10px] border-0 bg-secondary px-4 py-3 font-mono text-lg shadow-[var(--sh-inset)] md:text-lg dark:bg-secondary"
      />
      <p id="subnet-input-hint" class="text-xs text-muted-foreground">
        A CIDR (10.20.4.0/22 or 2001:db8::/48), an address and mask (192.168.1.37 255.255.255.0), or
        a bare address.
      </p>
    </div>

    <EmptyState
      v-if="!parsed"
      icon="Network"
      title="Enter a network to calculate"
      hint="IPv4 and IPv6 both work. The slider below then moves the prefix live."
    >
      <template v-if="exampleText" #actions>
        <Button variant="outline" size="sm" @click="loadExample">
          <Sparkles class="size-4" aria-hidden="true" />
          Load example
        </Button>
      </template>
    </EmptyState>

    <ErrorBanner v-else-if="!parsed.ok" :message="parsed.error.message" :hint="parsed.error.fix" />

    <template v-else-if="net">
      <!-- bit view and prefix slider -->
      <div :class="WELL" class="flex flex-col gap-3 p-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span id="subnet-prefix-label" :class="LABEL">Prefix length</span>
          <span class="font-mono text-sm tabular-nums">
            /{{ net.prefix }}
            <span class="text-muted-foreground">
              ({{ net.prefix }} network {{ net.prefix === 1 ? "bit" : "bits" }},
              {{ maxBits - net.prefix }} host {{ maxBits - net.prefix === 1 ? "bit" : "bits" }})
            </span>
          </span>
        </div>
        <Slider
          :model-value="[net.prefix]"
          :min="0"
          :max="maxBits"
          :step="1"
          aria-labelledby="subnet-prefix-label"
          :value-text="(v: number) => `slash ${v}`"
          class="py-2"
          @update:model-value="(v) => setPrefix(Number(v?.[0] ?? net?.prefix ?? 0))"
        />
        <div
          class="overflow-x-auto pb-1"
          tabindex="0"
          role="img"
          :aria-label="`Address bits: the first ${net.prefix} are the network, the remaining ${maxBits - net.prefix} are the host.`"
        >
          <div class="flex w-max gap-2" :class="net.version === 6 ? 'max-w-full flex-wrap' : ''">
            <div
              v-for="(group, gi) in bitGroups"
              :key="gi"
              class="flex flex-col items-center gap-1"
            >
              <span class="font-mono text-xs text-muted-foreground tabular-nums">{{
                group.label
              }}</span>
              <span
                class="flex overflow-hidden rounded-[6px] border bg-card font-mono text-xs leading-6"
              >
                <span
                  v-for="(b, bi) in group.bits"
                  :key="bi"
                  class="w-[1.1ch] text-center sm:w-[1.5ch]"
                  :class="[
                    b.network
                      ? 'bg-[color:var(--accent-soft)] font-semibold text-foreground'
                      : 'text-muted-foreground',
                    !b.network && gi * group.bits.length + bi === net.prefix
                      ? 'border-l border-primary'
                      : '',
                  ]"
                  >{{ b.bit }}</span
                >
              </span>
            </div>
          </div>
        </div>
        <p class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span class="inline-flex items-center gap-1.5">
            <span
              class="size-3 rounded-[3px] border bg-[color:var(--accent-soft)]"
              aria-hidden="true"
            ></span>
            Network bits
          </span>
          <span class="inline-flex items-center gap-1.5">
            <span class="size-3 rounded-[3px] border bg-card" aria-hidden="true"></span>
            Host bits
          </span>
        </p>
        <div class="flex flex-wrap items-end gap-2 border-t pt-3">
          <div class="flex flex-col gap-1">
            <label for="subnet-hosts" :class="LABEL">Or size it by hosts needed</label>
            <Input
              id="subnet-hosts"
              v-model="hostsNeeded"
              inputmode="numeric"
              placeholder="500"
              class="h-9 w-40 bg-card font-mono text-sm"
              @keydown.enter="applyHosts"
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            class="h-9"
            :disabled="hostsPrefix === null"
            @click="applyHosts"
          >
            {{ hostsPrefix === null ? "Set prefix" : `Use /${hostsPrefix}` }}
          </Button>
        </div>
      </div>

      <!-- result table -->
      <div v-if="details" :class="WELL">
        <div class="flex items-center justify-between px-3 pt-2">
          <span :class="LABEL">{{ formatCidr(net) }}</span>
          <CopyButton
            :text="
              Object.entries(details)
                .map(([k, v]) => `${k}: ${v}`)
                .join('\n')
            "
            label="Copy all"
          />
        </div>
        <KeyValueGrid :record="details" :rich="false" />
      </div>
    </template>

    <!--
      Planning tools sit outside the network block: Aggregate works on its own
      list, so it has to stay reachable while the Network box is empty or wrong.
    -->
    <div class="flex flex-col gap-3">
      <Segmented v-model="tab" :options="TABS" label="Planning tool" />
      <p v-if="!net && tab !== 'aggregate'" class="text-sm text-muted-foreground">
        This tool works on the network above, so enter one first. Aggregate takes its own list and
        works without it.
      </p>

      <!-- split -->
      <template v-if="tab === 'split'">
        <div class="flex flex-wrap items-end gap-3">
          <div class="flex flex-col gap-1">
            <label for="subnet-split" :class="LABEL">Number of subnets</label>
            <Input
              id="subnet-split"
              v-model="splitCount"
              inputmode="numeric"
              autocomplete="off"
              class="h-9 w-32 font-mono text-sm"
            />
          </div>
          <p v-if="splitResult?.ok" class="pb-2 text-sm text-muted-foreground">
            {{ formatCount(splitResult.value.total) }}
            {{ splitResult.value.total === 1n ? "subnet" : "subnets" }} of /{{
              splitResult.value.newPrefix
            }}, {{ splitResult.value.rows[0]?.usable }} usable
            {{ splitResult.value.rows[0]?.usable === "1" ? "host" : "hosts" }} each.
            <span v-if="splitRounded">
              You asked for {{ splitAsked }}, and a network only divides into a power of two, so it
              was rounded up.
            </span>
          </p>
        </div>
        <ErrorBanner
          v-if="splitResult && !splitResult.ok"
          :variant="splitAsked >= 1 ? 'info' : 'error'"
          :message="splitResult.error.message"
          :hint="splitResult.error.fix"
        />
        <p
          v-if="splitResult?.ok && splitResult.value.truncated"
          class="text-xs text-muted-foreground"
        >
          Showing the first {{ SPLIT_LIMIT.toLocaleString("en-US") }} of
          {{ formatCount(splitResult.value.total) }}.
        </p>
      </template>

      <!-- vlsm -->
      <template v-else-if="tab === 'vlsm'">
        <div class="flex flex-col gap-1">
          <label for="subnet-hostlist" :class="LABEL">Subnets needed, one per line</label>
          <Textarea
            id="subnet-hostlist"
            v-model="hostList"
            spellcheck="false"
            aria-describedby="subnet-hostlist-hint"
            placeholder="Sales 50"
            class="max-h-60 min-h-28 rounded-[10px] border-0 bg-secondary px-3 py-2.5 font-mono text-sm shadow-[var(--sh-inset)] dark:bg-secondary"
          />
          <p id="subnet-hostlist-hint" class="text-xs text-muted-foreground">
            A host count, optionally after a name. Each gets the smallest block that fits, largest
            first.
          </p>
        </div>
        <ErrorBanner
          v-if="vlsmResult && !vlsmResult.ok"
          :message="vlsmResult.error.message"
          :hint="vlsmResult.error.fix"
        />
      </template>

      <!-- shared subnet table for split and vlsm -->
      <div v-if="tableRows.length" :class="WELL">
        <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
          <span :class="LABEL"
            >{{ tableRows.length.toLocaleString("en-US") }}
            {{ tableRows.length === 1 ? "subnet" : "subnets" }}</span
          >
          <div class="flex flex-wrap items-center gap-1">
            <CopyButton :text="tableRows.map((r) => r.cidr).join('\n')" label="Copy CIDRs" />
            <CopyButton :text="rowsToCsv(tableRows)" label="Copy CSV" />
            <Button variant="ghost" size="sm" @click="downloadTable">Download CSV</Button>
          </div>
        </div>
        <div
          class="max-h-[26rem] overflow-auto px-3 py-2"
          tabindex="0"
          role="region"
          aria-label="Subnet table"
        >
          <table class="w-full min-w-[560px] border-collapse text-left font-mono text-xs">
            <thead>
              <tr>
                <th v-if="tab === 'vlsm'" :class="TH">Name</th>
                <th v-if="tab === 'vlsm'" :class="TH" class="text-right">Needed</th>
                <th :class="TH">Subnet</th>
                <th :class="TH">First host</th>
                <th :class="TH">Last host</th>
                <th v-if="netVersion === 4" :class="TH">Broadcast</th>
                <th :class="TH" class="text-right">Usable</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in tableRows" :key="row.cidr" class="border-t">
                <td v-if="tab === 'vlsm'" :class="TD" class="font-sans">
                  {{ "name" in row ? row.name : "" }}
                </td>
                <td v-if="tab === 'vlsm'" :class="TD" class="text-right tabular-nums">
                  {{ "hosts" in row ? row.hosts.toLocaleString("en-US") : "" }}
                </td>
                <td :class="TD">
                  <button
                    type="button"
                    :class="CIDR_LINK"
                    :title="`Calculate ${row.cidr}`"
                    @click="goTo(row.cidr)"
                  >
                    {{ row.cidr }}
                  </button>
                </td>
                <td :class="TD">{{ row.first }}</td>
                <td :class="TD">{{ row.last }}</td>
                <td v-if="netVersion === 4" :class="TD">{{ row.broadcast }}</td>
                <td :class="TD" class="text-right tabular-nums">{{ row.usable }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p
          v-if="tab === 'vlsm' && vlsmResult?.ok"
          class="border-t px-3 py-2 font-mono text-xs break-words text-muted-foreground"
        >
          <span class="font-sans">Left over: </span>
          {{
            vlsmResult.value.free.length
              ? vlsmResult.value.free.join(", ")
              : "nothing, the network is fully allocated"
          }}
        </p>
      </div>

      <!-- aggregate -->
      <template v-if="tab === 'aggregate'">
        <div class="flex flex-col gap-1">
          <label for="subnet-aggregate" :class="LABEL">Networks to merge</label>
          <Textarea
            id="subnet-aggregate"
            v-model="aggregateList"
            spellcheck="false"
            aria-describedby="subnet-aggregate-hint"
            placeholder="10.0.0.0/24&#10;10.0.1.0/24&#10;10.0.2.0/23"
            class="max-h-60 min-h-28 rounded-[10px] border-0 bg-secondary px-3 py-2.5 font-mono text-sm shadow-[var(--sh-inset)] dark:bg-secondary"
          />
          <p id="subnet-aggregate-hint" class="text-xs text-muted-foreground">
            CIDRs separated by lines, spaces, or commas. Overlapping and touching blocks merge into
            the fewest routes that cover exactly the same addresses. This list is independent of the
            network above.
          </p>
        </div>
        <ErrorBanner
          v-if="aggregateResult && !aggregateResult.ok"
          :message="aggregateResult.error.message"
          :hint="aggregateResult.error.fix"
        />
        <div v-else-if="aggregateResult?.ok" :class="WELL">
          <div class="flex items-center justify-between px-3 pt-2">
            <span :class="LABEL">
              {{ aggregateResult.value.inputs }} in, {{ aggregateResult.value.cidrs.length }} out
            </span>
            <CopyButton :text="aggregateResult.value.cidrs.join('\n')" label="Copy" />
          </div>
          <ul
            class="max-h-80 overflow-auto px-3 py-2 font-mono text-sm"
            tabindex="0"
            aria-label="Aggregated networks"
          >
            <li v-for="cidr in aggregateResult.value.cidrs" :key="cidr">
              <button
                type="button"
                :class="CIDR_LINK"
                :title="`Calculate ${cidr}`"
                @click="goTo(cidr)"
              >
                {{ cidr }}
              </button>
            </li>
          </ul>
        </div>
      </template>

      <!-- contains -->
      <template v-if="tab === 'contains' && net">
        <div class="flex flex-col gap-1">
          <label for="subnet-probe" :class="LABEL"
            >Address to check against {{ net ? formatCidr(net) : "" }}</label
          >
          <Input
            id="subnet-probe"
            v-model="probe"
            spellcheck="false"
            autocapitalize="off"
            placeholder="192.168.1.77"
            class="h-9 max-w-sm font-mono text-sm"
          />
        </div>
        <ErrorBanner
          v-if="membership && !membership.ok"
          :message="membership.error.message"
          :hint="membership.error.fix"
        />
        <div v-else-if="membership?.ok" :class="WELL" class="px-3 py-2.5 text-sm" role="status">
          <span
            class="mr-2 rounded-[6px] border bg-card px-1.5 py-0.5 text-xs font-semibold"
            :class="membership.value.inside ? 'text-[color:var(--positive)]' : 'text-destructive'"
          >
            {{ membership.value.inside ? "Inside" : "Outside" }}
          </span>
          {{ membership.value.detail }}
        </div>
      </template>

      <!-- neighbors -->
      <div
        v-if="tab === 'neighbors' && neighbors"
        :class="WELL"
        class="overflow-x-auto px-3 py-2"
        tabindex="0"
        role="region"
        aria-label="Neighboring networks"
      >
        <table class="w-full min-w-[520px] border-collapse text-left font-mono text-xs">
          <thead>
            <tr>
              <th :class="TH"></th>
              <th :class="TH">Subnet</th>
              <th :class="TH">First host</th>
              <th :class="TH">Last host</th>
              <th :class="TH" class="text-right">Usable</th>
            </tr>
          </thead>
          <tbody>
            <template
              v-for="entry in [
                { label: 'Previous', row: neighbors.previous },
                { label: 'This one', row: neighbors.current },
                { label: 'Next', row: neighbors.next },
              ]"
              :key="entry.label"
            >
              <tr class="border-t">
                <td :class="TD" class="font-sans text-muted-foreground">{{ entry.label }}</td>
                <template v-if="entry.row">
                  <td :class="TD">
                    <button
                      type="button"
                      :class="CIDR_LINK"
                      :title="`Calculate ${entry.row.cidr}`"
                      @click="goTo(entry.row.cidr)"
                    >
                      {{ entry.row.cidr }}
                    </button>
                  </td>
                  <td :class="TD">{{ entry.row.first }}</td>
                  <td :class="TD">{{ entry.row.last }}</td>
                  <td :class="TD" class="text-right tabular-nums">{{ entry.row.usable }}</td>
                </template>
                <td v-else :class="TD" colspan="4" class="font-sans text-muted-foreground">
                  None: this is the edge of the address space.
                </td>
              </tr>
            </template>
            <tr v-if="neighbors.parent" class="border-t">
              <td :class="TD" class="font-sans text-muted-foreground">Parent</td>
              <td :class="TD" colspan="4">
                <button
                  type="button"
                  :class="CIDR_LINK"
                  :title="`Calculate ${neighbors.parent}`"
                  @click="goTo(neighbors.parent)"
                >
                  {{ neighbors.parent }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

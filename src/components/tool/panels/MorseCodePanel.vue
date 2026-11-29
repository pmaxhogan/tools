<script lang="ts">
/** Set once the visitor clears the worked example; survives view transitions, never stored. */
let exampleDismissed = false;
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Download, Pause, Play, Sparkles, Square, X } from "@lucide/vue";
import type { ToolMeta } from "@/tools/types";
import {
  PROSIGNS,
  TEXT_TO_MORSE,
  UNKNOWN_MARK,
  decodeMorse,
  encodeText,
  isMorseInput,
  reformatMorse,
  spellOut,
} from "@/tools/morse-code-translator/index";
import {
  buildTimeline,
  decodeTaps,
  renderWav,
  timing,
  type Press,
} from "@/tools/morse-code-translator/signal";
import { readFragment, writeFragment } from "@/lib/fragment";
import { downloadBlob } from "@/lib/download";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import CopyButton from "../CopyButton.vue";

/**
 * Bespoke panel for the Morse translator: text and Morse side by side, each
 * editable, plus a player, a WAV export, a straight key and a reference
 * chart. Translation lives in src/tools/morse-code-translator/index.ts and
 * the timing, WAV and tap decoding in signal.ts; this file owns the two boxes
 * and the Web Audio scheduling.
 */
const props = defineProps<{ meta: ToolMeta }>();

const SEPARATORS = [
  { value: "slash-words", label: "Slash between words" },
  { value: "space", label: "Wide space" },
];

const text = ref("");
const morse = ref("");
/** The box the visitor typed in last; the other one is derived from it. */
const source = ref<"text" | "morse">("text");
const separator = ref("slash-words");
const wpm = ref(20);
/** Farnsworth effective speed. Equal to `wpm` means standard spacing. */
const effective = ref(20);
const frequency = ref(600);
const unknown = ref<string[]>([]);
const exampleActive = ref(false);
const ready = ref(false);

const example = props.meta.examples?.[0]?.input ?? "";

function fromText(): void {
  const result = encodeText(text.value, separator.value === "space" ? "space" : "slash-words");
  morse.value = result.output;
  unknown.value = result.unknown;
}

function fromMorse(): void {
  const result = decodeMorse(morse.value);
  text.value = result.output;
  unknown.value = result.unknown;
}

/**
 * An edit ends playback: the audio was scheduled from the old message, and the
 * highlight would otherwise index into the new one.
 */
function stopIfSounding(): void {
  if (playState.value !== "idle") stop();
}

function onText(value: string | number): void {
  stopIfSounding();
  text.value = String(value);
  source.value = "text";
  if (text.value !== example) exampleActive.value = false;
  fromText();
}

/** Phones turn typed dashes and dots into typographic ones; fold them back. */
const DASHES = new Set([0x5f, 0x2013, 0x2014, 0x2212]);
const DOTS = new Set([0xb7, 0x2022]);
function plainSymbol(ch: string): string {
  const code = ch.codePointAt(0) ?? 0;
  // Phones autocorrect three typed dots into the single ellipsis character.
  if (code === 0x2026) return "...";
  return DASHES.has(code) ? "-" : DOTS.has(code) ? "." : ch;
}

function onMorse(value: string | number): void {
  stopIfSounding();
  morse.value = Array.from(String(value), plainSymbol).join("");
  source.value = "morse";
  exampleActive.value = false;
  fromMorse();
}

watch(separator, (value) => {
  if (source.value === "text") fromText();
  // Typed Morse is rewritten with the chosen separator; the letters are untouched.
  else if (morse.value.trim())
    morse.value = reformatMorse(morse.value, value === "space" ? "space" : "slash-words");
});

function clearAll(): void {
  if (exampleActive.value) exampleDismissed = true;
  exampleActive.value = false;
  stop();
  text.value = "";
  morse.value = "";
  unknown.value = [];
  presses.value = [];
}

const unknownNote = computed(() => {
  if (unknown.value.length === 0) return "";
  const list = unknown.value.join("  ");
  return source.value === "text"
    ? `No Morse code for: ${list}. Each is shown as ${UNKNOWN_MARK} and skipped in playback.`
    : `Not valid Morse: ${list}. Each is shown as ${UNKNOWN_MARK}. Put one space between letters and a slash between words.`;
});

/* ---------------------------------------------------------------- */
/* timing                                                            */
/* ---------------------------------------------------------------- */

/**
 * Farnsworth is "off" while the effective speed equals the character speed,
 * so an off setting has to follow Speed in both directions. Only clamping it
 * down meant that raising Speed quietly switched Farnsworth on.
 */
watch(
  wpm,
  (value, previous) => {
    if (effective.value === previous || effective.value > value) effective.value = value;
  },
  // Synchronous, so restoring a link can set the speed and then the spacing.
  { flush: "sync" },
);

const beat = computed(() => timing(wpm.value, effective.value));
const timeline = computed(() => buildTimeline(morse.value, beat.value));
const ditMs = computed(() => Math.round(beat.value.dit * 1000));

const timingNote = computed(() => {
  const t = beat.value;
  const ms = (seconds: number) => `${Math.round(seconds * 1000)} ms`;
  return `Dit ${ms(t.dit)}, dah ${ms(3 * t.dit)}, between letters ${ms(t.letterGap)}, between words ${ms(t.wordGap)}`;
});

const lengthNote = computed(() => {
  const seconds = timeline.value.duration;
  if (seconds <= 0) return "";
  return seconds < 60
    ? `${seconds.toFixed(1)} seconds`
    : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} sec`;
});

/* ---------------------------------------------------------------- */
/* playback                                                          */
/* ---------------------------------------------------------------- */

type PlayState = "idle" | "playing" | "paused";
const playState = ref<PlayState>("idle");
/** Index into `morse` of the symbol sounding now, or -1 in a gap. */
const activeIndex = ref(-1);
const lightOn = ref(false);
const audioError = ref("");

let ctx: AudioContext | null = null;
let voice: { osc: OscillatorNode; gain: GainNode } | null = null;
let startedAt = 0;
let frame = 0;
/** A frozen copy, so editing mid-playback cannot desync the highlight. */
let playing = timeline.value;

function audio(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) {
    audioError.value =
      "This browser has no Web Audio support, so playback is unavailable. Download the WAV instead.";
    return null;
  }
  ctx = new Ctor();
  return ctx;
}

function tick(): void {
  if (!ctx || playState.value !== "playing") return;
  const elapsed = ctx.currentTime - startedAt;
  const tone = playing.tones.find((t) => elapsed >= t.start && elapsed < t.start + t.duration);
  activeIndex.value = tone ? tone.index : -1;
  lightOn.value = tone !== undefined;
  if (elapsed > playing.duration + 0.05) {
    stop();
    return;
  }
  frame = requestAnimationFrame(tick);
}

function play(): void {
  const context = audio();
  if (!context) return;
  if (playState.value === "paused") {
    void context.resume();
    playState.value = "playing";
    frame = requestAnimationFrame(tick);
    return;
  }
  stop();
  playing = timeline.value;
  if (playing.tones.length === 0) return;
  void context.resume();

  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.type = "sine";
  osc.frequency.value = frequency.value;
  gain.gain.value = 0;
  osc.connect(gain).connect(context.destination);

  startedAt = context.currentTime + 0.08;
  const ramp = 0.005;
  for (const tone of playing.tones) {
    const on = startedAt + tone.start;
    const off = on + tone.duration;
    gain.gain.setValueAtTime(0, on);
    gain.gain.linearRampToValueAtTime(0.5, on + ramp);
    gain.gain.setValueAtTime(0.5, off - ramp);
    gain.gain.linearRampToValueAtTime(0, off);
  }
  osc.start();
  osc.stop(startedAt + playing.duration + 0.1);
  voice = { osc, gain };
  playState.value = "playing";
  frame = requestAnimationFrame(tick);
}

function pause(): void {
  if (playState.value !== "playing" || !ctx) return;
  void ctx.suspend();
  cancelAnimationFrame(frame);
  playState.value = "paused";
  lightOn.value = false;
}

function stop(): void {
  cancelAnimationFrame(frame);
  if (voice) {
    try {
      voice.osc.stop();
    } catch {
      // Already stopped by its own schedule.
    }
    voice.osc.disconnect();
    voice.gain.disconnect();
    voice = null;
  }
  if (ctx && ctx.state === "suspended" && playState.value === "paused") void ctx.resume();
  playState.value = "idle";
  activeIndex.value = -1;
  lightOn.value = false;
}

const rootEl = ref<HTMLElement | null>(null);

/**
 * Stop disables itself the moment it is used, which would drop keyboard focus
 * to the page, so focus is handed to the play button first.
 */
function stopFromButton(): void {
  rootEl.value?.querySelector<HTMLElement>('[data-testid="play"]')?.focus();
  stop();
}

function downloadWav(): void {
  if (timeline.value.tones.length === 0) return;
  const bytes = renderWav(timeline.value, { frequency: frequency.value });
  downloadBlob(new Blob([bytes.buffer as ArrayBuffer], { type: "audio/wav" }), "morse-code.wav");
}

/** The Morse string split so the sounding symbol can be marked. */
const strip = computed(() => {
  const value = morse.value;
  const i = activeIndex.value;
  if (i < 0 || i >= value.length) return { before: value, now: "", after: "" };
  return { before: value.slice(0, i), now: value[i]!, after: value.slice(i + 1) };
});

/* ---------------------------------------------------------------- */
/* straight key                                                      */
/* ---------------------------------------------------------------- */

const presses = ref<Press[]>([]);
const keyDown = ref(false);
let downAt = 0;
let keyVoice: { osc: OscillatorNode; gain: GainNode } | null = null;
/** Text that was in the Morse box before keying started, so taps append to it. */
let keyedBase = "";

function keyPress(): void {
  if (keyDown.value) return;
  stop();
  keyDown.value = true;
  downAt = performance.now();
  if (presses.value.length === 0) keyedBase = morse.value.trim();
  const context = audio();
  if (!context) return;
  void context.resume();
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.frequency.value = frequency.value;
  gain.gain.setValueAtTime(0, context.currentTime);
  gain.gain.linearRampToValueAtTime(0.5, context.currentTime + 0.005);
  osc.connect(gain).connect(context.destination);
  osc.start();
  keyVoice = { osc, gain };
}

function keyRelease(): void {
  if (!keyDown.value) return;
  keyDown.value = false;
  if (keyVoice && ctx) {
    const { osc, gain } = keyVoice;
    gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.005);
    osc.stop(ctx.currentTime + 0.02);
    keyVoice = null;
  }
  presses.value = [...presses.value, { down: downAt, up: performance.now() }];
  const keyed = decodeTaps(presses.value, ditMs.value);
  onMorse(keyedBase ? `${keyedBase} / ${keyed}` : keyed);
}

function onKeyKeydown(event: KeyboardEvent): void {
  if (event.repeat) return;
  if (event.key === " " || event.key === "Enter") {
    event.preventDefault();
    keyPress();
  }
}

function onKeyKeyup(event: KeyboardEvent): void {
  if (event.key === " " || event.key === "Enter") {
    event.preventDefault();
    keyRelease();
  }
}

/** Ends the current keyed run, so the next press starts a new word. */
function endKeying(): void {
  presses.value = [];
}

/* ---------------------------------------------------------------- */
/* reference                                                         */
/* ---------------------------------------------------------------- */

const chart = Object.entries(TEXT_TO_MORSE).map(([char, code]) => ({ char, code }));
const prosigns = Object.entries(PROSIGNS).map(([char, code]) => ({ char, code }));

/* ---------------------------------------------------------------- */
/* fragment                                                          */
/* ---------------------------------------------------------------- */

function syncFragment(): void {
  if (!ready.value) return;
  const opts: Record<string, string> = {};
  if (separator.value !== "slash-words") opts.separator = separator.value;
  if (wpm.value !== 20) opts.wpm = String(wpm.value);
  if (effective.value < wpm.value) opts.fw = String(effective.value);
  if (frequency.value !== 600) opts.hz = String(frequency.value);
  const input = source.value === "text" ? text.value : morse.value;
  writeFragment({ input: exampleActive.value ? undefined : input, opts });
}

watch([text, morse, separator, wpm, effective, frequency], syncFragment);

function clampInt(raw: string | undefined, min: number, max: number, fallback: number): number {
  const value = Math.round(Number(raw));
  return raw !== undefined && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

onMounted(() => {
  const frag = readFragment();
  // Old links always carried the separator, so honor either value from them.
  if (frag.opts.separator === "space" || frag.opts.separator === "slash-words")
    separator.value = frag.opts.separator;
  wpm.value = clampInt(frag.opts.wpm, 5, 60, 20);
  effective.value = clampInt(frag.opts.fw, 5, wpm.value, wpm.value);
  frequency.value = clampInt(frag.opts.hz, 300, 1200, 600);

  if (frag.input) {
    if (isMorseInput(frag.input)) onMorse(frag.input);
    else onText(frag.input);
  } else if (example && !exampleDismissed) {
    onText(example);
    exampleActive.value = true;
  }
  ready.value = true;
});

onBeforeUnmount(() => {
  stop();
  if (ctx) void ctx.close();
  ctx = null;
});

function setSlider(target: "wpm" | "effective" | "frequency", value: number[] | undefined): void {
  const first = value?.[0];
  if (first === undefined) return;
  if (target === "wpm") wpm.value = first;
  else if (target === "effective") effective.value = Math.min(first, wpm.value);
  else frequency.value = first;
}
</script>

<template>
  <div
    ref="rootEl"
    class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6"
  >
    <!-- the two boxes -->
    <div class="grid gap-4 lg:grid-cols-2">
      <div
        class="flex flex-col rounded-[10px] bg-secondary shadow-[var(--sh-inset)] focus-within:ring-3 focus-within:ring-ring/50"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
          <div class="flex items-center gap-2">
            <Label
              for="mc-text"
              class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
              >Text</Label
            >
            <span
              v-if="exampleActive"
              class="inline-flex items-center gap-1.5 rounded-[8px] border bg-card py-1 pr-1 pl-2 text-xs shadow-[var(--sh-sm)]"
            >
              <Sparkles class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="font-medium">Example</span>
              <button
                type="button"
                aria-label="Clear example"
                class="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                @click="clearAll"
              >
                <X class="size-3.5" aria-hidden="true" />
              </button>
            </span>
          </div>
          <div class="flex items-center gap-1">
            <Button variant="ghost" size="sm" :disabled="!text && !morse" @click="clearAll"
              >Clear</Button
            >
            <CopyButton :text="text" :disabled="!text" aria-label="Copy text" />
          </div>
        </div>
        <Textarea
          id="mc-text"
          :model-value="text"
          placeholder="Type a message"
          spellcheck="false"
          class="min-h-32 flex-1 border-0 bg-transparent font-mono text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
          @update:model-value="onText"
        />
      </div>

      <div
        class="flex flex-col rounded-[10px] bg-secondary shadow-[var(--sh-inset)] focus-within:ring-3 focus-within:ring-ring/50"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
          <Label
            for="mc-morse"
            class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
            >Morse</Label
          >
          <div class="flex items-center gap-1">
            <CopyButton
              :text="spellOut(morse)"
              :disabled="!morse"
              label="Copy as dit dah"
              toast-title="Spoken form copied"
            />
            <CopyButton :text="morse" :disabled="!morse" aria-label="Copy Morse" />
          </div>
        </div>
        <Textarea
          id="mc-morse"
          :model-value="morse"
          placeholder="Or type dots and dashes: ... --- ..."
          spellcheck="false"
          autocapitalize="off"
          class="min-h-32 flex-1 border-0 bg-transparent font-mono text-base tracking-wider shadow-none focus-visible:ring-0 dark:bg-transparent"
          @update:model-value="onMorse"
        />
      </div>
    </div>

    <p
      v-if="unknownNote"
      role="status"
      class="rounded-[10px] bg-amber-500/10 px-3 py-2 text-sm"
      data-testid="unknown-note"
    >
      {{ unknownNote }}
    </p>

    <Segmented
      v-model="separator"
      :options="SEPARATORS"
      label="Word separator"
      class="self-start"
      wrap
    />

    <!-- player -->
    <section
      class="flex flex-col gap-4 rounded-[10px] bg-secondary p-3 shadow-[var(--sh-inset)] sm:p-4"
      aria-labelledby="mc-player"
    >
      <div class="flex flex-wrap items-center gap-2">
        <h3
          id="mc-player"
          class="mr-auto text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
        >
          Listen
        </h3>
        <!--
          The lamp flashes with the tone. global.css stops transitions under
          reduced motion, but a hard flash is still motion, so there the lamp
          is replaced by a steady "Playing" label.
        -->
        <span
          class="size-4 rounded-full border motion-reduce:hidden"
          :class="[
            lightOn ? 'border-transparent bg-[image:var(--grad-brand)]' : 'bg-card',
            playState === 'idle' ? 'invisible' : '',
          ]"
          aria-hidden="true"
          data-testid="lamp"
        />
        <span
          v-if="playState !== 'idle'"
          class="hidden text-xs font-medium motion-reduce:inline"
          role="status"
          >{{ playState === "paused" ? "Paused" : "Playing" }}</span
        >
        <!--
          One button for play, pause and resume. As two buttons under v-if the
          focused one was removed on every press, dropping focus to the page.
        -->
        <Button
          :variant="playState === 'playing' ? 'outline' : 'default'"
          :disabled="playState === 'idle' && !timeline.tones.length"
          data-testid="play"
          @click="playState === 'playing' ? pause() : play()"
        >
          <Pause v-if="playState === 'playing'" class="size-4" aria-hidden="true" />
          <Play v-else class="size-4" aria-hidden="true" />
          {{ playState === "playing" ? "Pause" : playState === "paused" ? "Resume" : "Play" }}
        </Button>
        <Button variant="outline" :disabled="playState === 'idle'" @click="stopFromButton">
          <Square class="size-4" aria-hidden="true" />
          Stop
        </Button>
        <Button variant="ghost" :disabled="!timeline.tones.length" @click="downloadWav">
          <Download class="size-4" aria-hidden="true" />
          WAV
        </Button>
      </div>

      <p v-if="audioError" role="alert" class="text-sm text-destructive">{{ audioError }}</p>

      <!--
        Always rendered, with its one line height reserved: appearing on the
        first keyed symbol would push the key below out from under the pointer.
      -->
      <p
        class="max-h-28 min-h-[2.875rem] overflow-y-auto rounded-[8px] bg-card px-3 py-2 font-mono text-lg leading-relaxed tracking-widest break-words whitespace-pre-wrap"
        aria-hidden="true"
        data-testid="strip"
      >
        <span v-if="!morse" class="text-sm tracking-normal text-muted-foreground"
          >The dots and dashes appear here as they play.</span
        ><span>{{ strip.before }}</span
        ><span
          v-if="strip.now"
          class="rounded-[4px] bg-[image:var(--grad-brand)] text-primary-foreground"
          >{{ strip.now }}</span
        ><span class="text-muted-foreground">{{ strip.after }}</span>
      </p>

      <div class="grid gap-x-6 gap-y-4 sm:grid-cols-3">
        <div class="flex flex-col gap-1.5">
          <span id="mc-wpm" class="flex justify-between text-xs text-muted-foreground"
            >Speed <span class="font-mono text-foreground tabular-nums">{{ wpm }} WPM</span></span
          >
          <Slider
            :model-value="[wpm]"
            :min="5"
            :max="60"
            :step="1"
            aria-labelledby="mc-wpm"
            @update:model-value="(v) => setSlider('wpm', v)"
          />
        </div>
        <div class="flex flex-col gap-1.5">
          <span id="mc-fw" class="flex justify-between text-xs text-muted-foreground"
            >Farnsworth spacing
            <span class="font-mono text-foreground tabular-nums">{{
              effective < wpm ? `${effective} WPM` : "off"
            }}</span></span
          >
          <Slider
            :model-value="[effective]"
            :min="5"
            :max="wpm"
            :step="1"
            :disabled="wpm <= 5"
            aria-labelledby="mc-fw"
            @update:model-value="(v) => setSlider('effective', v)"
          />
        </div>
        <div class="flex flex-col gap-1.5">
          <span id="mc-hz" class="flex justify-between text-xs text-muted-foreground"
            >Tone
            <span class="font-mono text-foreground tabular-nums">{{ frequency }} Hz</span></span
          >
          <Slider
            :model-value="[frequency]"
            :min="300"
            :max="1200"
            :step="10"
            aria-labelledby="mc-hz"
            @update:model-value="(v) => setSlider('frequency', v)"
          />
        </div>
      </div>
      <p class="text-xs text-muted-foreground tabular-nums">
        {{ timingNote }}<span v-if="lengthNote">. Whole message: {{ lengthNote }}.</span>
      </p>
    </section>

    <!-- straight key -->
    <section class="flex flex-col gap-2" aria-labelledby="mc-key">
      <h3
        id="mc-key"
        class="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
      >
        Key it yourself
      </h3>
      <div class="flex flex-wrap items-center gap-3">
        <button
          type="button"
          class="h-14 min-w-40 touch-none rounded-[10px] border px-5 text-sm font-medium transition-colors duration-[120ms] outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none"
          :class="
            keyDown
              ? 'border-transparent bg-[image:var(--grad-brand)] text-primary-foreground'
              : 'bg-secondary shadow-[var(--sh-sm)] hover:bg-accent'
          "
          :aria-pressed="keyDown"
          data-testid="key"
          @pointerdown.prevent="keyPress"
          @pointerup="keyRelease"
          @pointerleave="keyRelease"
          @pointercancel="keyRelease"
          @keydown="onKeyKeydown"
          @keyup="onKeyKeyup"
          @blur="keyRelease"
        >
          Hold to send
        </button>
        <Button variant="ghost" size="sm" :disabled="!presses.length" @click="endKeying"
          >New word</Button
        >
        <p class="min-w-0 basis-full text-xs text-muted-foreground sm:flex-1 sm:basis-0">
          Press and hold with the mouse, a finger, or Space while the key has focus. At
          {{ wpm }} WPM a press under {{ ditMs * 2 }} ms is a dot, a pause of {{ ditMs * 2 }} ms
          ends the letter, and {{ ditMs * 5 }} ms ends the word. Lower the speed if that is too
          quick.
        </p>
      </div>
    </section>

    <!-- reference -->
    <details class="rounded-[10px] border px-3 py-2">
      <summary
        class="cursor-pointer rounded-[6px] text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        Morse code chart
      </summary>
      <ul
        class="mt-3 grid grid-cols-3 gap-x-4 gap-y-1 font-mono text-sm sm:grid-cols-5 lg:grid-cols-7"
      >
        <li v-for="row in chart" :key="row.char" class="flex gap-2">
          <span class="w-4 font-semibold">{{ row.char }}</span>
          <span class="tracking-wider text-muted-foreground">{{ row.code }}</span>
        </li>
      </ul>
      <p class="mt-3 text-xs text-muted-foreground">
        Prosigns, typed with their brackets and sent as one unbroken run:
      </p>
      <ul class="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-sm sm:grid-cols-4">
        <li v-for="row in prosigns" :key="row.char" class="flex gap-2">
          <span class="font-semibold">{{ row.char }}</span>
          <span class="tracking-wider text-muted-foreground">{{ row.code }}</span>
        </li>
      </ul>
    </details>
  </div>
</template>

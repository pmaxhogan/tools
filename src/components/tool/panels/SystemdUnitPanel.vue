<script setup lang="ts">
/**
 * Bespoke panel for the systemd unit builder: a sectioned form (Unit, Service,
 * Install, Timer, Hardening) with starting presets, a message beside the field
 * that caused it, and the .service and .timer as two separate files with the
 * install commands underneath.
 *
 * The unit text comes from buildUnit / buildTimer through
 * src/tools/systemd-unit-builder/builder.ts; nothing here formats a unit.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { OptionSpec, ToolMeta } from "@/tools/types";
import {
  DEFAULT_FORM,
  HARDENING,
  PRESETS,
  RECOMMENDED_HARDENING,
  applyPreset,
  buildUnits,
  formToParams,
  installCommands,
  paramsToForm,
  unitName,
  validateForm,
  type UnitForm,
} from "@/tools/systemd-unit-builder/builder";
import { readFragment, writeFragment } from "@/lib/fragment";
import { Button } from "@/components/ui/button";
import CodePane from "../CodePane.vue";
import ErrorBanner from "../ErrorBanner.vue";
import OptionControl from "../OptionControl.vue";

const props = defineProps<{ meta: ToolMeta }>();

const form = ref<UnitForm>({ ...DEFAULT_FORM, hardeningLines: [...RECOMMENDED_HARDENING] });
const activePreset = ref("");
const quickOpen = ref(false);
const quick = ref("");
let mounted = false;
let timer: ReturnType<typeof setTimeout> | undefined;

/** The select specs (with their search synonyms) come straight from the meta. */
function metaSpec(id: string, label: string, hint?: string): OptionSpec {
  const spec = (props.meta.options ?? []).find((option) => option.id === id);
  if (!spec) return { kind: "text", id: `sd-${id}`, label, default: "" };
  return { ...spec, id: `sd-${id}`, label, hint, visibleWhen: undefined } as OptionSpec;
}

const text = (id: string, label: string, placeholder = "", hint?: string): OptionSpec => ({
  kind: "text",
  id: `sd-${id}`,
  label,
  default: "",
  placeholder,
  hint,
});

const specs = {
  name: text("name", "Unit name", "myapp", "The file is saved as this name plus .service."),
  description: text("description", "Description", "My service"),
  after: metaSpec(
    "after",
    "Start after",
    "network-online also adds Wants= so the network is pulled in.",
  ),
  exec: text(
    "exec",
    "ExecStart",
    "/usr/bin/myapp --flag",
    "The command to run, with an absolute path.",
  ),
  execStop: text("execStop", "ExecStop", "optional", "Leave empty to let systemd send SIGTERM."),
  type: metaSpec("type", "Type"),
  restart: metaSpec("restart", "Restart"),
  restartSec: metaSpec("restartSec", "RestartSec", "Seconds to wait before a restart."),
  user: text("user", "User", "optional", "Leave empty to run as root."),
  group: text("group", "Group", "optional"),
  workingDir: text("workingDir", "WorkingDirectory", "optional, such as /srv/app"),
  environment: {
    kind: "text",
    id: "sd-environment",
    label: "Environment",
    default: "",
    placeholder: "NODE_ENV=production",
    multiline: true,
    hint: "One KEY=value per line.",
  } as OptionSpec,
  wantedBy: metaSpec("wantedBy", "WantedBy", "The boot target that pulls this service in."),
  timer: {
    kind: "boolean",
    id: "sd-timer",
    label: "Run on a schedule (.timer)",
    default: false,
    hint: "Generates a second file that starts the service on a calendar schedule.",
  } as OptionSpec,
  onCalendar: text(
    "onCalendar",
    "OnCalendar",
    "*-*-* 03:00:00",
    "A word such as daily, or a spec: weekday, date, time.",
  ),
};

const CALENDAR_CHIPS = [
  { label: "Hourly", value: "hourly" },
  { label: "Daily", value: "daily" },
  { label: "Daily at 3 AM", value: "*-*-* 03:00:00" },
  { label: "Weekdays at 9", value: "Mon..Fri 09:00" },
  { label: "Every 15 min", value: "*:0/15" },
  { label: "Weekly", value: "weekly" },
  { label: "Monthly", value: "monthly" },
];

const errors = computed(() => validateForm(form.value));
const built = computed(() => buildUnits(form.value));
const commands = computed(() => installCommands(form.value));
const cleanName = computed(() => unitName(form.value.name));

function usePreset(id: string): void {
  form.value = applyPreset(id);
  activePreset.value = id;
}

function hardeningSpec(index: number): OptionSpec {
  const directive = HARDENING[index];
  return {
    kind: "boolean",
    id: `sd-harden-${index}`,
    label: directive.label,
    default: directive.recommended,
    hint: directive.hint,
  };
}

function hasDirective(line: string): boolean {
  return form.value.hardeningLines.includes(line);
}

function setDirective(line: string, value: unknown): void {
  const next = form.value.hardeningLines.filter((entry) => entry !== line);
  if (value === true) next.push(line);
  form.value.hardeningLines = next;
}

function setHardening(lines: string[]): void {
  form.value.hardeningLines = [...lines];
}

function applyQuick(): void {
  const command = quick.value.trim();
  if (!command) return;
  form.value.exec = command;
  quick.value = "";
  quickOpen.value = false;
}

watch(
  form,
  () => {
    if (!mounted) return;
    clearTimeout(timer);
    timer = setTimeout(() => writeFragment({ opts: formToParams(form.value) }), 200);
  },
  { deep: true },
);

// Editing any field by hand means the form is no longer "the preset".
watch(
  () => JSON.stringify(form.value),
  (now) => {
    if (activePreset.value && now !== JSON.stringify(applyPreset(activePreset.value))) {
      activePreset.value = "";
    }
  },
);

onMounted(() => {
  const frag = readFragment();
  if (Object.keys(frag.opts).length || frag.input) {
    form.value = paramsToForm(frag.opts, frag.input);
  } else {
    usePreset("node");
  }
  // Only a real edit writes the fragment. The form watcher fires once for the
  // load above during the next flush; arming after it keeps a plain visit's
  // URL clean.
  void nextTick(() => {
    mounted = true;
  });
});

onBeforeUnmount(() => {
  mounted = false;
  clearTimeout(timer);
});
</script>

<template>
  <div class="flex flex-col gap-5 rounded-[18px] border bg-card p-5 shadow-[var(--sh-sm)] sm:p-6">
    <section aria-labelledby="sd-presets">
      <h3
        id="sd-presets"
        class="mb-2 text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase"
      >
        Start from
      </h3>
      <div class="flex flex-wrap gap-2">
        <Button
          v-for="preset in PRESETS"
          :key="preset.id"
          :variant="activePreset === preset.id ? 'default' : 'outline'"
          size="sm"
          :title="preset.hint"
          :aria-pressed="activePreset === preset.id"
          @click="usePreset(preset.id)"
        >
          {{ preset.label }}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          class="text-muted-foreground"
          :aria-expanded="quickOpen"
          aria-controls="sd-quick"
          @click="quickOpen = !quickOpen"
        >
          Paste a command
        </Button>
      </div>
      <form
        v-show="quickOpen"
        id="sd-quick"
        class="mt-3 flex flex-wrap items-end gap-2"
        @submit.prevent="applyQuick"
      >
        <label class="flex min-w-0 flex-1 basis-64 flex-col gap-1.5 text-sm font-medium">
          Command line
          <input
            v-model="quick"
            type="text"
            placeholder="/usr/bin/node /srv/app/server.js"
            class="h-8 w-full min-w-0 rounded-[10px] border border-input bg-transparent px-2.5 font-mono text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </label>
        <Button type="submit" size="sm" :disabled="!quick.trim()">Use as ExecStart</Button>
      </form>
    </section>

    <div class="grid gap-5 lg:grid-cols-2">
      <!-- the form -->
      <div class="flex min-w-0 flex-col gap-5">
        <fieldset class="min-w-0">
          <legend class="mb-2 text-sm font-semibold">Unit</legend>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <OptionControl v-model="form.name" :spec="specs.name" />
              <p v-if="cleanName !== form.name.trim()" class="mt-1 text-xs text-muted-foreground">
                Saved as {{ cleanName }}.service
              </p>
            </div>
            <OptionControl v-model="form.description" :spec="specs.description" />
            <OptionControl v-model="form.after" :spec="specs.after" class="sm:col-span-2" />
          </div>
        </fieldset>

        <fieldset class="min-w-0">
          <legend class="mb-2 text-sm font-semibold">Service</legend>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="sm:col-span-2">
              <OptionControl v-model="form.exec" :spec="specs.exec" />
              <p v-if="errors.exec" class="mt-1 text-xs font-medium text-destructive" role="alert">
                {{ errors.exec }}
              </p>
            </div>
            <div class="sm:col-span-2">
              <OptionControl v-model="form.execStop" :spec="specs.execStop" />
              <p
                v-if="errors.execStop"
                class="mt-1 text-xs font-medium text-destructive"
                role="alert"
              >
                {{ errors.execStop }}
              </p>
            </div>
            <OptionControl v-model="form.type" :spec="specs.type" />
            <div>
              <OptionControl v-model="form.restart" :spec="specs.restart" />
              <p v-if="errors.restart" class="mt-1 text-xs font-medium text-muted-foreground">
                {{ errors.restart }}
              </p>
            </div>
            <div>
              <OptionControl v-model="form.restartSec" :spec="specs.restartSec" />
              <p
                v-if="errors.restartSec"
                class="mt-1 text-xs font-medium text-destructive"
                role="alert"
              >
                {{ errors.restartSec }}
              </p>
            </div>
            <div>
              <OptionControl v-model="form.workingDir" :spec="specs.workingDir" />
              <p
                v-if="errors.workingDir"
                class="mt-1 text-xs font-medium text-destructive"
                role="alert"
              >
                {{ errors.workingDir }}
              </p>
            </div>
            <div>
              <OptionControl v-model="form.user" :spec="specs.user" />
              <p v-if="errors.user" class="mt-1 text-xs font-medium text-destructive" role="alert">
                {{ errors.user }}
              </p>
            </div>
            <div>
              <OptionControl v-model="form.group" :spec="specs.group" />
              <p v-if="errors.group" class="mt-1 text-xs font-medium text-destructive" role="alert">
                {{ errors.group }}
              </p>
            </div>
            <div class="sm:col-span-2">
              <OptionControl v-model="form.environment" :spec="specs.environment" />
              <p
                v-if="errors.environment"
                class="mt-1 text-xs font-medium text-destructive"
                role="alert"
              >
                {{ errors.environment }}
              </p>
            </div>
          </div>
        </fieldset>

        <fieldset class="min-w-0">
          <legend class="mb-2 text-sm font-semibold">Install and schedule</legend>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <OptionControl v-if="!form.timer" v-model="form.wantedBy" :spec="specs.wantedBy" />
            <OptionControl v-model="form.timer" :spec="specs.timer" />
            <div v-if="form.timer" class="sm:col-span-2">
              <OptionControl v-model="form.onCalendar" :spec="specs.onCalendar" />
              <p
                v-if="errors.onCalendar"
                class="mt-1 text-xs font-medium text-destructive"
                role="alert"
              >
                {{ errors.onCalendar }}
              </p>
              <div class="mt-2 flex flex-wrap gap-1.5">
                <Button
                  v-for="chip in CALENDAR_CHIPS"
                  :key="chip.value"
                  variant="outline"
                  size="sm"
                  :aria-pressed="form.onCalendar === chip.value"
                  @click="form.onCalendar = chip.value"
                >
                  {{ chip.label }}
                </Button>
              </div>
            </div>
          </div>
        </fieldset>

        <fieldset class="min-w-0">
          <legend class="mb-2 text-sm font-semibold">
            Hardening
            <span class="font-normal text-muted-foreground">
              ({{ form.hardeningLines.length }} of {{ HARDENING.length }} on)
            </span>
          </legend>
          <div class="mb-3 flex flex-wrap gap-1.5">
            <Button variant="outline" size="sm" @click="setHardening(RECOMMENDED_HARDENING)">
              Recommended
            </Button>
            <Button variant="outline" size="sm" @click="setHardening(HARDENING.map((d) => d.line))">
              Everything
            </Button>
            <Button variant="outline" size="sm" @click="setHardening([])">None</Button>
          </div>
          <div class="grid grid-cols-1 gap-3">
            <OptionControl
              v-for="(directive, index) in HARDENING"
              :key="directive.line"
              :model-value="hasDirective(directive.line)"
              :spec="hardeningSpec(index)"
              @update:model-value="setDirective(directive.line, $event)"
            />
          </div>
        </fieldset>
      </div>

      <!-- the files -->
      <div class="flex min-w-0 flex-col gap-4 lg:sticky lg:top-20 lg:self-start">
        <ErrorBanner v-if="built.error" :message="built.error.message" :hint="built.error.fix" />
        <CodePane
          :model-value="built.service"
          :label="built.serviceFile"
          readonly
          placeholder="Fill in ExecStart to see the unit."
          :filename="built.serviceFile"
        />
        <CodePane
          v-if="form.timer"
          :model-value="built.timer"
          :label="built.timerFile"
          readonly
          placeholder="The timer unit appears here."
          :filename="built.timerFile"
        />
        <CodePane
          v-if="built.service"
          :model-value="commands"
          label="Install and start"
          readonly
          wrap-default
        />
        <p v-if="form.timer && built.service" class="text-xs text-muted-foreground">
          The service has no [Install] section on purpose: the timer starts it, so only the timer is
          enabled.
        </p>
      </div>
    </div>
  </div>
</template>

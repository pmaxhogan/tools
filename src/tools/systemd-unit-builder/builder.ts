/**
 * Form-side helpers for the systemd unit builder panel: the hardening catalog,
 * starting presets, per-field validation that never throws, file names and the
 * install commands. The unit text itself still comes from buildUnit and
 * buildTimer in index.ts, so the page and the API cannot drift apart.
 */
import { ToolError } from "../types";
import { buildTimer, buildUnit, type SystemdUnitOpts } from "./index";

export interface HardeningDirective {
  /** The line written into [Service]. */
  line: string;
  label: string;
  /** One line on what it does and when it bites. */
  hint: string;
  /** Part of the conservative default set. */
  recommended: boolean;
}

export const HARDENING: HardeningDirective[] = [
  {
    line: "NoNewPrivileges=true",
    label: "NoNewPrivileges",
    hint: "The service and its children can never gain privileges through setuid binaries or capabilities.",
    recommended: true,
  },
  {
    line: "ProtectSystem=strict",
    label: "ProtectSystem=strict",
    hint: "Mounts nearly the whole filesystem read-only. An app that writes outside /var needs ReadWritePaths= added by hand.",
    recommended: true,
  },
  {
    line: "ProtectHome=true",
    label: "ProtectHome",
    hint: "Hides /home, /root and /run/user. Turn it off for a service that works on files in a home directory.",
    recommended: true,
  },
  {
    line: "PrivateTmp=true",
    label: "PrivateTmp",
    hint: "Gives the service its own /tmp and /var/tmp, invisible to other processes.",
    recommended: true,
  },
  {
    line: "ProtectKernelTunables=true",
    label: "ProtectKernelTunables",
    hint: "Makes /proc/sys and /sys read-only so the service cannot change kernel settings.",
    recommended: true,
  },
  {
    line: "ProtectControlGroups=true",
    label: "ProtectControlGroups",
    hint: "Makes the cgroup tree read-only. Leave it off for container runtimes.",
    recommended: true,
  },
  {
    line: "RestrictSUIDSGID=true",
    label: "RestrictSUIDSGID",
    hint: "Blocks creating setuid or setgid files.",
    recommended: true,
  },
  {
    line: "LockPersonality=true",
    label: "LockPersonality",
    hint: "Locks the execution domain, closing an obscure class of kernel emulation bugs.",
    recommended: true,
  },
  {
    line: "PrivateDevices=true",
    label: "PrivateDevices",
    hint: "Hides physical devices, leaving only /dev/null and friends. Breaks services that use serial ports, GPUs or disks directly.",
    recommended: false,
  },
  {
    line: "ProtectKernelModules=true",
    label: "ProtectKernelModules",
    hint: "The service cannot load or unload kernel modules.",
    recommended: false,
  },
  {
    line: "RestrictNamespaces=true",
    label: "RestrictNamespaces",
    hint: "Blocks creating new namespaces. Breaks container runtimes and some sandboxes (Chromium, bubblewrap).",
    recommended: false,
  },
  {
    line: "MemoryDenyWriteExecute=true",
    label: "MemoryDenyWriteExecute",
    hint: "Blocks memory that is both writable and executable. Breaks JIT runtimes such as Node, Java and PyPy.",
    recommended: false,
  },
];

export const RECOMMENDED_HARDENING: string[] = HARDENING.filter((d) => d.recommended).map(
  (d) => d.line,
);

/** The hardening lines, in catalog order, joined the way buildUnit expects. */
export function hardeningList(lines: string[]): string {
  const wanted = new Set(lines);
  return HARDENING.filter((d) => wanted.has(d.line))
    .map((d) => d.line)
    .join(",");
}

export interface UnitForm extends SystemdUnitOpts {
  /** File name stem, without ".service". */
  name: string;
  hardeningLines: string[];
}

export const DEFAULT_FORM: UnitForm = {
  name: "myapp",
  description: "My service",
  exec: "/usr/bin/myapp",
  execStop: "",
  workingDir: "",
  user: "",
  group: "",
  type: "simple",
  restart: "on-failure",
  restartSec: 5,
  wantedBy: "multi-user.target",
  after: "network-online.target",
  environment: "",
  hardening: true,
  timer: false,
  onCalendar: "daily",
  hardeningLines: [...RECOMMENDED_HARDENING],
};

export interface UnitPreset {
  id: string;
  label: string;
  hint: string;
  form: Partial<UnitForm>;
}

export const PRESETS: UnitPreset[] = [
  {
    id: "simple",
    label: "Simple service",
    hint: "A long-running program that stays in the foreground.",
    form: {
      name: "myapp",
      description: "My service",
      exec: "/usr/local/bin/myapp --config /etc/myapp/config.toml",
      user: "myapp",
    },
  },
  {
    id: "oneshot",
    label: "One-shot script",
    hint: "Runs once at boot and exits.",
    form: {
      name: "setup-task",
      description: "One-time setup task",
      exec: "/usr/local/bin/setup-task.sh",
      type: "oneshot",
      restart: "no",
    },
  },
  {
    id: "timer",
    label: "Timer job",
    hint: "A script on a schedule, the systemd answer to cron.",
    form: {
      name: "backup",
      description: "Nightly backup",
      exec: "/usr/local/bin/backup.sh",
      type: "oneshot",
      restart: "no",
      timer: true,
      onCalendar: "*-*-* 03:00:00",
    },
  },
  {
    id: "docker",
    label: "Docker container",
    hint: "Runs a container in the foreground and removes it on stop.",
    form: {
      name: "web",
      description: "Web container",
      exec: "/usr/bin/docker run --rm --name web -p 8080:80 nginx:stable",
      execStop: "/usr/bin/docker stop web",
      restart: "always",
      restartSec: 10,
      // Docker talks to its daemon over a socket and manages cgroups itself,
      // so the filesystem sandbox would only get in the way.
      hardeningLines: [],
    },
  },
  {
    id: "node",
    label: "Node app",
    hint: "A Node server with a working directory and NODE_ENV.",
    form: {
      name: "node-app",
      description: "Node app",
      exec: "/usr/bin/node /srv/app/server.js",
      workingDir: "/srv/app",
      user: "app",
      environment: "NODE_ENV=production\nPORT=3000",
    },
  },
  {
    id: "python",
    label: "Python app",
    hint: "A Python program run from its virtualenv.",
    form: {
      name: "python-app",
      description: "Python app",
      exec: "/srv/app/.venv/bin/python -m app",
      workingDir: "/srv/app",
      user: "app",
      environment: "PYTHONUNBUFFERED=1",
    },
  },
];

export function applyPreset(id: string): UnitForm {
  const preset = PRESETS.find((p) => p.id === id);
  return {
    ...DEFAULT_FORM,
    hardeningLines: [...RECOMMENDED_HARDENING],
    ...(preset?.form ?? {}),
  };
}

/** A safe unit file stem: lowercase letters, digits, dash, underscore, dot, @. */
export function unitName(raw: string): string {
  const cleaned = (raw ?? "")
    .trim()
    .replace(/\.(service|timer)$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9_.@-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "myapp";
}

const CALENDAR_SHORTHAND = new Set([
  "minutely",
  "hourly",
  "daily",
  "weekly",
  "monthly",
  "quarterly",
  "semiannually",
  "yearly",
  "annually",
]);

/** A loose shape check for OnCalendar: a shorthand word or a date/time spec. */
export function looksLikeCalendar(raw: string): boolean {
  const value = (raw ?? "").trim();
  if (!value) return false;
  if (CALENDAR_SHORTHAND.has(value.toLowerCase())) return true;
  // Day names, dates, times, stars, ranges, steps and a time zone word.
  return /[\d*]/.test(value) && /^[A-Za-z0-9*:,.\-/~ ]+$/.test(value);
}

function isBlankNumber(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  return typeof value === "number" && Number.isNaN(value);
}

/**
 * The numbers in one calendar component ("3", "1,15", "9..17", "0/15"), or
 * null when the component is a wildcard or otherwise not concrete. A step's
 * repeat value is not a position, so only the part before "/" is checked.
 */
function concreteNumbers(part: string): number[] | null {
  if (!part || /[*~]/.test(part)) return null;
  const out: number[] = [];
  for (const item of part.split(",")) {
    const start = item.split("/")[0];
    for (const end of start.split("..")) {
      if (!/^\d+(\.\d+)?$/.test(end)) return null;
      out.push(Number(end));
    }
  }
  return out;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Range check for the concrete parts of an OnCalendar spec: hours 0 to 23,
 * minutes and seconds 0 to 59, months 1 to 12, and a day that exists in its
 * month ("2026-02-30" does not). Wildcards, steps and "~" are left alone.
 * Returns a message for the first problem, or null when nothing is wrong.
 */
export function calendarRangeError(raw: string): string | null {
  const value = (raw ?? "").trim();
  if (!value || CALENDAR_SHORTHAND.has(value.toLowerCase())) return null;
  for (const token of value.split(/\s+/)) {
    if (token.includes(":")) {
      const [h, m, s] = token.split(":");
      // Each limit is exclusive, so a fractional second such as 59.5 passes.
      const checks: [string | undefined, number, string][] = [
        [h, 24, "Hours run from 0 to 23"],
        [m, 60, "Minutes run from 0 to 59"],
        [s, 60, "Seconds run from 0 to 59"],
      ];
      for (const [part, limit, message] of checks) {
        const nums = part === undefined ? null : concreteNumbers(part);
        if (nums && nums.some((n) => n >= limit))
          return `${message}, so "${token}" is not a time systemd can match.`;
      }
    } else if (/^[\d*][\d*,./~-]*$/.test(token) && token.includes("-")) {
      const pieces = token.split("-");
      const [y, mo, d] = pieces.length >= 3 ? pieces : [undefined, pieces[0], pieces[1]];
      const months = concreteNumbers(mo ?? "");
      if (months && months.some((n) => n < 1 || n > 12))
        return `Months run from 1 to 12, so "${token}" is not a date.`;
      const days = concreteNumbers(d ?? "");
      if (days && days.some((n) => n < 1 || n > 31))
        return `Days run from 1 to 31, so "${token}" is not a date.`;
      if (months?.length === 1 && days?.length === 1) {
        const years = y === undefined ? null : concreteNumbers(y);
        // With no fixed year, February 29 is fine: leap years have it.
        const year = years?.length === 1 ? years[0] : 2024;
        if (days[0] > daysInMonth(year, months[0]))
          return `"${token}" is not a real date: that month has ${daysInMonth(year, months[0])} days${years?.length === 1 ? ` in ${year}` : ""}.`;
      }
    }
  }
  return null;
}

/** Options as buildUnit wants them, from the form's richer shape. */
export function toOpts(form: UnitForm): SystemdUnitOpts {
  const { name: _name, hardeningLines, ...rest } = form;
  void _name;
  return {
    ...rest,
    // An emptied box means "no RestartSec line", never 0: with Restart= set, a
    // zero delay is a tight restart loop.
    restartSec: isBlankNumber(form.restartSec) ? null : Number(form.restartSec),
    hardening: hardeningLines.length > 0,
    hardeningList: hardeningList(hardeningLines),
  };
}

export type FieldErrors = Partial<Record<keyof UnitForm, string>>;

/**
 * Checks every field on its own so the form can put each message beside the
 * box that caused it. Mirrors the rules buildUnit enforces by throwing.
 */
export function validateForm(form: UnitForm): FieldErrors {
  const errors: FieldErrors = {};
  const exec = (form.exec ?? "").trim();
  if (!exec) {
    errors.exec = "Enter the command to run, such as /usr/bin/myapp.";
  } else if (!/^[-@:+!]*\//.test(exec)) {
    errors.exec =
      "systemd needs an absolute path to the program. Start with a slash, such as /usr/bin/node.";
  }
  const stop = (form.execStop ?? "").trim();
  if (stop && !/^[-@:+!]*\//.test(stop)) {
    errors.execStop = "Use an absolute path here too, such as /usr/bin/docker stop web.";
  }
  const restartSec = Number(form.restartSec);
  if (!isBlankNumber(form.restartSec) && (!Number.isFinite(restartSec) || restartSec < 0)) {
    errors.restartSec = "Use 0 to restart at once, or a number of seconds to wait.";
  }
  for (const key of ["user", "group"] as const) {
    const value = (form[key] ?? "").trim();
    if (value && !/^[A-Za-z0-9_][A-Za-z0-9_.-]*\$?$/.test(value)) {
      errors[key] = "Use one account name or numeric id with no spaces, such as www-data.";
    }
  }
  const dir = (form.workingDir ?? "").trim();
  if (dir && dir !== "~" && !/^[-~]?\//.test(dir)) {
    errors.workingDir = "Use an absolute path that starts with a slash, such as /srv/app.";
  }
  const bad = (form.environment ?? "")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line && !/^"?[A-Za-z_][A-Za-z0-9_]*=/.test(line));
  if (bad) {
    errors.environment = `"${bad}" is not a KEY=value pair. Write one assignment per line.`;
  }
  if (form.timer && !looksLikeCalendar(form.onCalendar)) {
    errors.onCalendar =
      'Use a word such as daily or hourly, or a calendar spec such as "*-*-* 03:00:00" or "Mon..Fri 09:00".';
  } else if (form.timer) {
    const rangeError = calendarRangeError(form.onCalendar);
    if (rangeError) errors.onCalendar = rangeError;
  }
  if (form.timer && form.type !== "oneshot" && form.restart !== "no" && !errors.exec) {
    errors.restart =
      "A timer job normally uses Type=oneshot with Restart=no. As written, systemd will keep restarting the job between timer runs.";
  }
  return errors;
}

export interface BuiltUnits {
  service: string;
  serviceFile: string;
  /** Empty when the timer is off. */
  timer: string;
  timerFile: string;
  /** Set when the unit could not be built at all. */
  error?: { message: string; fix?: string };
}

export function buildUnits(form: UnitForm): BuiltUnits {
  const stem = unitName(form.name);
  const out: BuiltUnits = {
    service: "",
    serviceFile: `${stem}.service`,
    timer: "",
    timerFile: `${stem}.timer`,
  };
  try {
    const opts = toOpts(form);
    let service = buildUnit(opts);
    // A service started by its timer should not also be enabled at boot.
    if (form.timer) service = service.replace(/\n\n\[Install\]\nWantedBy=[^\n]*\n$/, "\n");
    out.service = service;
    if (form.timer) out.timer = buildTimer(opts);
  } catch (e) {
    out.error =
      e instanceof ToolError
        ? { message: e.message, fix: e.fix }
        : { message: e instanceof Error ? e.message : String(e) };
  }
  return out;
}

/** The shell commands that install and start what was generated. */
export function installCommands(form: UnitForm): string {
  const stem = unitName(form.name);
  const lines = [`sudo cp ${stem}.service /etc/systemd/system/`];
  if (form.timer) lines.push(`sudo cp ${stem}.timer /etc/systemd/system/`);
  lines.push("sudo systemctl daemon-reload");
  if (form.timer) {
    lines.push(`sudo systemctl enable --now ${stem}.timer`);
    lines.push(`systemctl list-timers ${stem}.timer`);
  } else {
    lines.push(`sudo systemctl enable --now ${stem}.service`);
    lines.push(`systemctl status ${stem}.service`);
  }
  lines.push(`journalctl -u ${stem}.service -f`);
  return lines.join("\n");
}

/* ------------------------------------------------------------- fragment */

const STRING_KEYS = [
  "name",
  "description",
  "exec",
  "execStop",
  "workingDir",
  "user",
  "group",
  "type",
  "restart",
  "wantedBy",
  "after",
  "environment",
  "onCalendar",
] as const;

/** Only what differs from the defaults, so a fresh form shares a clean link. */
export function formToParams(form: UnitForm): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of STRING_KEYS) {
    if (form[key] !== DEFAULT_FORM[key]) out[key] = String(form[key]);
  }
  if (Number(form.restartSec) !== DEFAULT_FORM.restartSec) out.restartSec = String(form.restartSec);
  if (form.timer) out.timer = "true";
  const list = hardeningList(form.hardeningLines);
  if (list !== hardeningList(RECOMMENDED_HARDENING)) {
    out.harden = HARDENING.filter((d) => form.hardeningLines.includes(d.line))
      .map((d) => d.label.replace(/=.*$/, ""))
      .join(".");
  }
  return out;
}

/**
 * Reads a share link. Understands the generic shell's older keys as well:
 * `hardening=false` switches the whole block off, and a bare input (`i`)
 * fills ExecStart when the link carries no `exec`.
 */
export function paramsToForm(params: Record<string, string>, input?: string): UnitForm {
  const form: UnitForm = { ...DEFAULT_FORM, hardeningLines: [...RECOMMENDED_HARDENING] };
  for (const key of STRING_KEYS) {
    if (params[key] !== undefined) form[key] = params[key];
  }
  if (
    params.restartSec !== undefined &&
    params.restartSec.trim() !== "" &&
    Number.isFinite(Number(params.restartSec))
  ) {
    form.restartSec = Number(params.restartSec);
  }
  if (params.timer !== undefined) form.timer = params.timer === "true";
  if (params.hardening === "false") form.hardeningLines = [];
  if (params.harden !== undefined) {
    const labels = new Set(params.harden.split(".").filter(Boolean));
    form.hardeningLines = HARDENING.filter((d) => labels.has(d.label.replace(/=.*$/, ""))).map(
      (d) => d.line,
    );
  }
  if (params.exec === undefined && input && input.trim()) form.exec = input.trim();
  if (params.name === undefined && params.description !== undefined) {
    form.name = unitName(params.description);
  }
  return form;
}

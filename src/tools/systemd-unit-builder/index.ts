import { ToolError, type ToolLogic } from "../types";

export interface SystemdUnitOpts {
  description: string;
  exec: string;
  execStop: string;
  workingDir: string;
  user: string;
  group: string;
  type: string;
  restart: string;
  /** null leaves the RestartSec line out (the form's empty box). */
  restartSec: number | null;
  wantedBy: string;
  after: string;
  environment: string;
  hardening: boolean;
  timer: boolean;
  onCalendar: string;
  /**
   * Optional comma separated list of hardening directives ("NoNewPrivileges=true,
   * PrivateTmp=true"). When present it replaces the fixed block the `hardening`
   * switch writes, so a form can offer each directive on its own. The API and
   * the generic options never set it.
   */
  hardeningList?: string;
  [key: string]: unknown;
}

/**
 * Sane security hardening block for a service that does not need broad
 * system access. ProtectSystem=strict makes almost the whole filesystem
 * read-only, which is why the generator adds a comment pointing at
 * ReadWritePaths= for apps that write outside /var/lib/<service>.
 */
export const HARDENING_LINES = [
  "NoNewPrivileges=true",
  "ProtectSystem=strict",
  "ProtectHome=true",
  "PrivateTmp=true",
  "ProtectKernelTunables=true",
  "ProtectControlGroups=true",
  "RestrictSUIDSGID=true",
  "LockPersonality=true",
];

/** Splits "KEY=val" lines, trims each, and drops blank lines. */
function parseEnvironment(raw: string): string[] {
  return (raw ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** A user or group systemd will accept: a name or numeric id, no whitespace. */
const ACCOUNT_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\$?$/;

/** One Environment= assignment. The value may be empty or quoted. */
const ENV_ASSIGNMENT = /^"?[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * systemd splits an Environment= line on whitespace, so an assignment whose
 * value contains a space has to be quoted as a whole or it is read as two.
 */
function quoteEnvironment(line: string): string {
  if (!/\s/.test(line) || line.startsWith('"')) return line;
  const value = line.slice(line.indexOf("=") + 1);
  if (/^".*"$|^'.*'$/.test(value)) return line;
  return `"${line.replace(/(["\\])/g, "\\$1")}"`;
}

function section(lines: string[]): string {
  return lines.join("\n");
}

/** Builds the .service unit text from the resolved options. */
export function buildUnit(opts: SystemdUnitOpts): string {
  const exec = (opts.exec ?? "").trim();
  if (!exec)
    throw new ToolError(
      "empty-input",
      "Enter the command to run (ExecStart).",
      "For example /usr/bin/myapp.",
    );

  const description = (opts.description ?? "").trim() || "My service";
  const execStop = (opts.execStop ?? "").trim();
  const workingDir = (opts.workingDir ?? "").trim();
  const user = (opts.user ?? "").trim();
  const group = (opts.group ?? "").trim();
  const type = (opts.type ?? "simple").trim() || "simple";
  const restart = (opts.restart ?? "on-failure").trim() || "on-failure";
  // null is the form's "box left empty": the line is left out entirely.
  const restartSec =
    opts.restartSec === null ? null : Number.isFinite(opts.restartSec) ? opts.restartSec : 5;
  const wantedBy = (opts.wantedBy ?? "multi-user.target").trim() || "multi-user.target";
  const after = (opts.after ?? "network-online.target").trim() || "network-online.target";
  const envLines = parseEnvironment(opts.environment);

  // A unit that systemd refuses to load is worse than no unit, so the values
  // systemd is strict about are checked here instead of written out verbatim.
  if (restartSec !== null && !(restartSec >= 0)) {
    throw new ToolError(
      "bad-restart-sec",
      `RestartSec cannot be negative (got ${restartSec}).`,
      "Use 0 to restart immediately, or a number of seconds to wait.",
    );
  }
  for (const [label, value] of [
    ["User", user],
    ["Group", group],
  ] as const) {
    if (value && !ACCOUNT_NAME.test(value)) {
      throw new ToolError(
        "bad-account",
        `${label} "${value}" is not a valid account name.`,
        "Use a single name or numeric id with no spaces, such as www-data or 1000.",
      );
    }
  }
  if (workingDir && workingDir !== "~" && !/^[-~]?\//.test(workingDir)) {
    throw new ToolError(
      "bad-working-dir",
      `WorkingDirectory "${workingDir}" is not an absolute path.`,
      "Start it with a slash, such as /srv/app.",
    );
  }
  for (const line of envLines) {
    if (!ENV_ASSIGNMENT.test(line)) {
      throw new ToolError(
        "bad-environment",
        `Environment line "${line}" is not a KEY=value pair.`,
        "Write one assignment per line, such as NODE_ENV=production. Names use letters, digits and underscores.",
      );
    }
  }

  const unitLines = ["[Unit]", `Description=${description}`];
  if (after !== "none") {
    unitLines.push(`After=${after}`);
    if (after === "network-online.target") unitLines.push(`Wants=${after}`);
  }

  const serviceLines = ["[Service]", `Type=${type}`];
  if (user) serviceLines.push(`User=${user}`);
  if (group) serviceLines.push(`Group=${group}`);
  if (workingDir) serviceLines.push(`WorkingDirectory=${workingDir}`);
  for (const line of envLines) serviceLines.push(`Environment=${quoteEnvironment(line)}`);
  serviceLines.push(`ExecStart=${exec}`);
  if (execStop) serviceLines.push(`ExecStop=${execStop}`);
  serviceLines.push(`Restart=${restart}`);
  if (restartSec !== null) serviceLines.push(`RestartSec=${restartSec}`);
  const picked =
    typeof opts.hardeningList === "string"
      ? opts.hardeningList
          .split(",")
          .map((line) => line.trim())
          .filter((line) => /^[A-Za-z]+=\S+$/.test(line))
      : opts.hardening
        ? HARDENING_LINES
        : [];
  if (picked.length) {
    if (picked.some((line) => line.startsWith("ProtectSystem=strict"))) {
      serviceLines.push(
        "# Hardening: ProtectSystem=strict may need ReadWritePaths= for apps that write outside /var.",
      );
    }
    serviceLines.push(...picked);
  }

  const installLines = ["[Install]", `WantedBy=${wantedBy}`];

  return `${[section(unitLines), section(serviceLines), section(installLines)].join("\n\n")}\n`;
}

/** Builds a matching .timer unit skeleton for the same service. */
export function buildTimer(opts: SystemdUnitOpts): string {
  const description = (opts.description ?? "").trim() || "My service";
  const onCalendar = (opts.onCalendar ?? "daily").trim() || "daily";

  const unitLines = ["[Unit]", `Description=Timer for ${description}`];
  const timerLines = ["[Timer]", `OnCalendar=${onCalendar}`, "Persistent=true"];
  const installLines = ["[Install]", "WantedBy=timers.target"];

  return `${[section(unitLines), section(timerLines), section(installLines)].join("\n\n")}\n`;
}

/**
 * input is the ExecStart command as a convenience: if opts.exec is empty
 * and input is not, input fills in for it. Otherwise input is ignored, and
 * the whole unit is option driven, matching the uuid-generator pattern.
 */
export function run(input: string, opts: SystemdUnitOpts): string {
  const exec = (opts.exec ?? "").trim() || (input ?? "").trim();
  const resolved: SystemdUnitOpts = { ...opts, exec };

  let out = buildUnit(resolved);

  if (opts.timer) {
    out += `\n# ---- systemd timer unit (save alongside as a .timer file) ----\n\n${buildTimer(resolved)}`;
  }

  return out;
}

export default { run } satisfies ToolLogic<string, string, SystemdUnitOpts>;

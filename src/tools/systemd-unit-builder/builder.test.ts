import { describe, expect, it } from "vitest";
import {
  DEFAULT_FORM,
  HARDENING,
  PRESETS,
  RECOMMENDED_HARDENING,
  applyPreset,
  buildUnits,
  calendarRangeError,
  formToParams,
  installCommands,
  looksLikeCalendar,
  paramsToForm,
  unitName,
  validateForm,
  type UnitForm,
} from "./builder";
import { HARDENING_LINES, run } from "./index";

const form = (patch: Partial<UnitForm> = {}): UnitForm => ({
  ...DEFAULT_FORM,
  hardeningLines: [...RECOMMENDED_HARDENING],
  ...patch,
});

describe("systemd unit builder form helpers", () => {
  it("keeps the recommended set equal to the block the API writes", () => {
    expect(RECOMMENDED_HARDENING).toEqual(HARDENING_LINES);
  });

  it("builds the same service text as run() for the default form", () => {
    const built = buildUnits(form());
    const viaRun = run("", { ...DEFAULT_FORM });
    expect(built.error).toBeUndefined();
    expect(built.service).toBe(viaRun);
    expect(built.serviceFile).toBe("myapp.service");
    expect(built.timer).toBe("");
  });

  it("writes only the hardening directives that are picked", () => {
    const built = buildUnits(form({ hardeningLines: ["PrivateTmp=true", "PrivateDevices=true"] }));
    expect(built.service).toContain("PrivateTmp=true\nPrivateDevices=true");
    expect(built.service).not.toContain("NoNewPrivileges");
    expect(built.service).not.toContain("# Hardening");
    const none = buildUnits(form({ hardeningLines: [] }));
    expect(none.service).not.toContain("PrivateTmp");
  });

  it("splits a timer job into two files and drops [Install] from the service", () => {
    const built = buildUnits(applyPreset("timer"));
    expect(built.serviceFile).toBe("backup.service");
    expect(built.timerFile).toBe("backup.timer");
    expect(built.service).toContain("Type=oneshot");
    expect(built.service).not.toContain("[Install]");
    expect(built.service.endsWith("\n")).toBe(true);
    expect(built.timer).toContain("OnCalendar=*-*-* 03:00:00");
    expect(built.timer).toContain("WantedBy=timers.target");
  });

  it("every preset builds cleanly and validates", () => {
    for (const preset of PRESETS) {
      const f = applyPreset(preset.id);
      expect(buildUnits(f).error, preset.id).toBeUndefined();
      expect(validateForm(f), preset.id).toEqual({});
    }
    expect(applyPreset("docker").hardeningLines).toEqual([]);
    expect(applyPreset("nope")).toEqual(form());
  });

  it("puts each validation message on its own field", () => {
    const errors = validateForm(
      form({
        exec: "node server.js",
        execStop: "docker stop web",
        restartSec: -5,
        user: "my user",
        workingDir: "srv/app",
        environment: "A=1\nnot an assignment",
        timer: true,
        onCalendar: "",
      }),
    );
    expect(errors.exec).toMatch(/absolute path/);
    expect(errors.execStop).toMatch(/absolute path/);
    expect(errors.restartSec).toBeDefined();
    expect(errors.user).toBeDefined();
    expect(errors.group).toBeUndefined();
    expect(errors.workingDir).toBeDefined();
    expect(errors.environment).toContain("not an assignment");
    expect(errors.onCalendar).toBeDefined();
    expect(validateForm(form({ exec: "" })).exec).toMatch(/Enter the command/);
    expect(validateForm(form({ exec: "-/usr/bin/true" })).exec).toBeUndefined();
  });

  it("warns when a timer drives a restarting long-running service", () => {
    expect(validateForm(form({ timer: true })).restart).toMatch(/oneshot/);
    expect(validateForm(form({ timer: true, type: "oneshot" })).restart).toBeUndefined();
  });

  it("reports an unbuildable unit instead of throwing", () => {
    const built = buildUnits(form({ exec: "  " }));
    expect(built.service).toBe("");
    expect(built.error?.message).toMatch(/ExecStart/);
  });

  it("checks OnCalendar loosely", () => {
    for (const ok of ["daily", "Weekly", "*-*-* 03:00:00", "Mon..Fri 09:00", "*:0/15"]) {
      expect(looksLikeCalendar(ok), ok).toBe(true);
    }
    for (const bad of ["", "tomorrow morning", "every day!"]) {
      expect(looksLikeCalendar(bad), bad).toBe(false);
    }
  });

  it("cleans unit names", () => {
    expect(unitName("My App.service")).toBe("my-app");
    expect(unitName("backup@host.timer")).toBe("backup@host");
    expect(unitName("  ")).toBe("myapp");
  });

  it("lists install commands for a service and for a timer", () => {
    const service = installCommands(form({ name: "web" }));
    expect(service).toContain("sudo systemctl enable --now web.service");
    expect(service).not.toContain("web.timer");
    const timer = installCommands(form({ name: "backup", timer: true }));
    expect(timer).toContain("sudo cp backup.timer /etc/systemd/system/");
    expect(timer).toContain("sudo systemctl enable --now backup.timer");
    expect(timer).not.toContain("enable --now backup.service");
  });

  it("round trips the form through share-link params", () => {
    expect(formToParams(form())).toEqual({});
    const custom = form({
      name: "api",
      exec: "/usr/bin/api",
      restartSec: 10,
      timer: true,
      hardeningLines: [HARDENING[0].line, HARDENING[8].line],
    });
    const params = formToParams(custom);
    expect(params.harden).toBe("NoNewPrivileges.PrivateDevices");
    expect(paramsToForm(params)).toEqual(custom);
  });

  it("reads links made by the old generic page", () => {
    const old = paramsToForm(
      { description: "Nightly backup", hardening: "false", timer: "true", type: "oneshot" },
      "/usr/local/bin/backup.sh",
    );
    expect(old.exec).toBe("/usr/local/bin/backup.sh");
    expect(old.hardeningLines).toEqual([]);
    expect(old.timer).toBe(true);
    expect(old.name).toBe("nightly-backup");
    expect(paramsToForm({ exec: "/bin/a" }, "/bin/b").exec).toBe("/bin/a");
  });
});

describe("round 2 fixes", () => {
  const timerForm = (onCalendar: string): UnitForm => ({
    ...applyPreset("node"),
    type: "oneshot",
    restart: "no",
    timer: true,
    onCalendar,
  });

  it("rejects impossible OnCalendar times and dates", () => {
    expect(calendarRangeError("Mon *-*-* 25:00:00")).toMatch(/Hours run from 0 to 23/);
    expect(calendarRangeError("*-*-* 03:60:00")).toMatch(/Minutes/);
    expect(calendarRangeError("*-*-* 03:00:61")).toMatch(/Seconds/);
    expect(calendarRangeError("2026-02-30")).toMatch(/not a real date/);
    expect(calendarRangeError("*-13-01 00:00")).toMatch(/Months/);
    expect(calendarRangeError("*-04-31")).toMatch(/not a real date/);
    expect(validateForm(timerForm("Mon *-*-* 25:00:00")).onCalendar).toMatch(/Hours/);
    expect(validateForm(timerForm("2026-02-30")).onCalendar).toMatch(/not a real date/);
  });

  it("accepts real specs, wildcards, steps and leap days", () => {
    for (const ok of [
      "daily",
      "*-*-* 03:00:00",
      "Mon..Fri 09:00",
      "*-*-* 23:59:59.5",
      "*-02-29",
      "2028-02-29 12:00",
      "*-*-* *:0/15",
      "*-*~01",
      "Sat,Sun 9..17:00",
      "2026-12-31 23:59:59 UTC",
    ]) {
      expect(calendarRangeError(ok), ok).toBeNull();
    }
    expect(calendarRangeError("2026-02-29")).toMatch(/28 days in 2026/);
    expect(validateForm(timerForm("*-*-* 03:00:00")).onCalendar).toBeUndefined();
  });

  it("omits RestartSec when the box is emptied instead of writing 0", () => {
    const form = { ...applyPreset("node"), restartSec: "" as unknown as number };
    expect(validateForm(form).restartSec).toBeUndefined();
    const { service } = buildUnits(form);
    expect(service).not.toMatch(/RestartSec=/);
    expect(buildUnits({ ...form, restartSec: 0 }).service).toMatch(/RestartSec=0/);
    expect(paramsToForm({ restartSec: "" }).restartSec).toBe(DEFAULT_FORM.restartSec);
  });
});

// @vitest-environment node
// Semgrep and Gitleaks scan the candidate tree side by side
// (scripts/run-security-scan.mjs). These tests run the real command with a
// stand-in docker on PATH and hold it to what one scan after another printed.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { gitleaksArguments, runDocker, semgrepArguments, startDocker } from "../scripts/run-security-scan.mjs";
import { entryAppliesToLane, loadPolicy } from "../scripts/lib/security-scanner-policy.mjs";

const scratch = mkdtempSync(join(tmpdir(), "security-side-by-side-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const REPORTS = {
  semgrep: JSON.stringify({ results: [], errors: [], paths: { scanned: ["src/a.js"] } }),
  gitleaks: "[]",
  trivy: JSON.stringify({ SchemaVersion: 2, Results: [] }),
};
// Which scanner a docker command runs, from the pinned image it names.
const SCANNER_CASE = 'case " $* " in *semgrep/semgrep@*) scanner=semgrep ;; *gitleaks@*) scanner=gitleaks ;; *) scanner=trivy ;; esac';

// plan: scanner -> shell run in place of the scanner, after "start" is logged.
function scan(lanes, plan = {}, { policy = loadPolicy(), event = "merge_group", directories = [] } = {}) {
  const root = mkdtempSync(join(scratch, "run-"));
  for (const path of ["scripts/run-security-scan.mjs", "scripts/lib/security-scanner-policy.mjs"]) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    copyFileSync(path, join(root, path));
  }
  for (const directory of ["config", ...directories]) mkdirSync(join(root, directory), { recursive: true });
  writeFileSync(join(root, "config/security-scanner-policy.json"), JSON.stringify(policy));
  mkdirSync(join(root, "bin"));
  const body = Object.keys(REPORTS).map((name) => `${name}) ${plan[name] ?? `cat <<'REPORT'\n${REPORTS[name]}\nREPORT\n`}\n;;`).join("\n");
  writeFileSync(join(root, "bin/docker"), `#!/bin/bash
root=${JSON.stringify(root)}
${SCANNER_CASE}
printf '%s\\n' "$*" > "$root/$scanner.args"
: > "$root/$scanner.start"
echo "$scanner start" >> "$root/log"
wait_for() { for _ in $(seq 400); do [[ -e "$root/$1" ]] && return 0; sleep 0.05; done; echo "never saw $1" >&2; exit 9; }
finish() { echo "$scanner end" >> "$root/log"; : > "$root/$scanner.end"; }
trap finish EXIT
case $scanner in
${body}
esac
`);
  chmodSync(join(root, "bin/docker"), 0o755);
  const result = spawnSync(process.execPath, [join(root, "scripts/run-security-scan.mjs"), ...lanes], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_EVENT_NAME: event, GITHUB_ACTIONS: "false", GITHUB_STEP_SUMMARY: "", PATH: `${join(root, "bin")}:${process.env.PATH}` },
  });
  const read = (name) => (existsSync(join(root, name)) ? readFileSync(join(root, name), "utf8") : "");
  return { root, status: result.status, stdout: result.stdout, stderr: result.stderr, log: read("log").split("\n").filter(Boolean), args: (name) => read(`${name}.args`).trimEnd() };
}

// The committed exceptions would all be unused against empty reports.
const cleanPolicy = () => {
  const policy = structuredClone(loadPolicy());
  policy.allowlist = [];
  return policy;
};
const reported = (name) => `cat <<'REPORT'\n${REPORTS[name]}\nREPORT\n`;

describe("Semgrep and Gitleaks side by side", () => {
  it.each([
    ["semgrep", { semgrep: `wait_for gitleaks.end; ${reported("semgrep")}`, gitleaks: `wait_for semgrep.start; ${reported("gitleaks")}` }],
    ["gitleaks", { semgrep: `wait_for gitleaks.start; ${reported("semgrep")}`, gitleaks: `wait_for semgrep.end; ${reported("gitleaks")}` }],
  ])("overlaps them, runs Trivy after both, and prints the same when %s ends last", (last, plan) => {
    const run = scan(["all"], plan, { policy: cleanPolicy() });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toBe("");
    expect(run.log.slice(0, 2).sort()).toEqual(["gitleaks start", "semgrep start"]);
    expect(run.log[3]).toBe(`${last} end`);
    expect(run.log.slice(4)).toEqual(["trivy start", "trivy end"]);
    expect(run.stdout.split("\n")).toEqual([
      "semgrep: report received", "gitleaks: report received", "trivy: report received",
      "accepted under reviewed exceptions: 0; recorded below the blocking floor: 0",
      "security lane semgrep, gitleaks, trivy: no finding above the reviewed blocking floor.", "",
    ]);
  });

  it("gives each scanner exactly its reviewed arguments: read-only, offline, whole tree", () => {
    const policy = cleanPolicy();
    const run = scan(["semgrep,gitleaks"], {}, { policy });
    expect(run.status, run.stderr).toBe(0);
    const here = (args) => args.join(" ").replaceAll(`${process.cwd()}:`, `${run.root}:`);
    expect(run.args("semgrep")).toBe(here(semgrepArguments(policy)));
    expect(run.args("gitleaks")).toBe(here(gitleaksArguments(policy)));
    for (const name of ["semgrep", "gitleaks"]) {
      expect(run.args(name)).toContain("--network none");
      expect(run.args(name)).toMatch(/--volume \S+:ro /);
    }
  });

  it("skips the reviewed evidence folders on a pull request only, and says so after Semgrep's line", () => {
    const policy = cleanPolicy();
    const directories = policy.scanners.gitleaks.exclude;
    expect(directories.length).toBeGreaterThan(0);
    const pull = scan(["semgrep,gitleaks"], {}, { policy, event: "pull_request", directories });
    expect(pull.status, pull.stderr).toBe(0);
    expect(pull.stdout.split("\n").slice(0, 3)).toEqual([
      "semgrep: report received", `gitleaks: pull-request scan skips ${directories.join(", ")}`, "gitleaks: report received",
    ]);
    for (const directory of directories) expect(pull.args("gitleaks")).toContain(`destination=/repo/${directory} `);
    const group = scan(["semgrep,gitleaks"], {}, { policy, directories });
    expect(group.args("gitleaks")).not.toContain("tmpfs");
    expect(group.stdout).not.toContain("skips");
  });

  it.each([
    ["both fail", { semgrep: "wait_for gitleaks.end; echo semgrep-broke >&2; exit 2", gitleaks: "echo gitleaks-broke >&2; exit 1" }, "semgrep scanner failed: exit 2", "gitleaks-broke", ""],
    ["only Semgrep fails", { semgrep: "echo semgrep-broke >&2; exit 2" }, "semgrep scanner failed: exit 2", "gitleaks", ""],
    ["only Gitleaks fails", { gitleaks: "echo gitleaks-broke >&2; exit 1", semgrep: `wait_for gitleaks.end; ${reported("semgrep")}` }, "gitleaks scanner failed: exit 1", "semgrep-broke", "semgrep: report received\n"],
    ["Gitleaks exits zero with no report", { gitleaks: "exit 0" }, "SECURITY_SCAN_FAIL: gitleaks produced no JSON report", "semgrep-broke", "semgrep: report received\n"],
    ["Semgrep reports a scan timeout", { semgrep: `echo '{"results":[],"errors":[{"type":"Timeout"}]}'` }, "SECURITY_SCAN_FAIL", "gitleaks", ""],
  ])("fails closed on the first lane in order, and waits for the other: %s", (_name, plan, named, unnamed, stdout) => {
    const run = scan(["semgrep,gitleaks"], plan, { policy: cleanPolicy() });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(named);
    expect(run.stderr).not.toContain(unnamed);
    expect(run.stderr.match(/SECURITY_SCAN_FAIL/g)).toHaveLength(1);
    expect(run.stdout).toBe(stdout);
    expect(run.log.filter((line) => line.endsWith("end")).sort()).toEqual(["gitleaks end", "semgrep end"]);
  });

  it("still fails for a reviewed exception neither scan uses, and blocks a finding from either", () => {
    const unused = scan(["semgrep,gitleaks"]);
    const entries = loadPolicy().allowlist.filter((entry) => ["semgrep", "gitleaks"].includes(entry.scanner) && entryAppliesToLane(entry, "tree"));
    expect(entries.length).toBeGreaterThan(0);
    expect(unused.status).toBe(1);
    expect(unused.stderr).toContain("reviewed exceptions no longer match anything");
    for (const entry of entries) expect(unused.stderr).toContain(`[${entry.scanner}] ${entry.identifier} ${entry.path}`);

    const semgrep = JSON.stringify({ results: [{ check_id: "config.ug-eval-on-dynamic-input", path: "src/a.js", start: { line: 3 }, extra: { severity: "ERROR", lines: "eval(x)" } }], errors: [] });
    const blocked = scan(["semgrep,gitleaks"], { semgrep: `cat <<'REPORT'\n${semgrep}\nREPORT\n` }, { policy: cleanPolicy() });
    expect(blocked.status).toBe(1);
    expect(blocked.stderr).toContain("1 finding(s) above the reviewed blocking floor");
    expect(blocked.stderr).toContain("src/a.js");
  });
});

describe("startDocker ends as execFileSync does", () => {
  const command = (name, body) => {
    const path = join(scratch, name);
    writeFileSync(path, `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    return path;
  };
  const failure = async (path, options) => {
    const reports = [];
    const { error } = await startDocker([], { command: path, ...options });
    expect(() => runDocker([], { label: "semgrep", execute: () => { throw error; }, report: (diagnostic) => reports.push(diagnostic) }))
      .toThrow("semgrep scanner execution failed; no complete report is trusted");
    return reports[0];
  };

  it("keeps a report whole across chunks and multi-byte characters", async () => {
    const text = "é…".repeat(200_000);
    writeFileSync(join(scratch, "long.txt"), text);
    expect(await startDocker([], { command: command("long", `cat ${JSON.stringify(join(scratch, "long.txt"))}`) })).toEqual({ stdout: text });
  });

  it("names the exit status, the signal, a missing docker and a report past the bound", async () => {
    expect(await failure(command("exit", "echo '{}'; echo broke >&2; exit 125"))).toMatchObject({ headline: expect.stringContaining("exit 125 (docker could not create"), tail: ["broke"] });
    expect((await failure(command("killed", "kill -KILL $$"))).headline).toBe("semgrep scanner failed: signal SIGKILL");
    expect((await failure(join(scratch, "absent"))).headline).toBe("semgrep scanner failed: error ENOENT");
    expect((await failure(command("flood", "exec head -c 5000000 /dev/zero"), { maxBuffer: 1000 })).headline).toContain("error ENOBUFS");
  });
});

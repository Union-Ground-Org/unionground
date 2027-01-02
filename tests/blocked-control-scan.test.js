// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BASELINE_PATH, baselineGrowth, baselineOf, checkBlockedControls, feedbackFindings, mainBaseline, readBaseline, writeBaseline } from "../scripts/lib/blocked-control-baseline.mjs";
import { CONTRACT_PATH, blockedWithoutReason, git, listBlockedControls, scanBlockedControls } from "../scripts/lib/blocked-control-scan.mjs";

const root = resolve(import.meta.dirname, "..");
const jsx = (...children) => `export const view = <>\n${children.join("\n")}\n</>;`;
const findings = (...children) => blockedWithoutReason(jsx(...children)).map(({ line, gate }) => [line, gate]);

describe("disabled controls that need a reason", () => {
  it("names planted blocked buttons by file and line", () => {
    const path = "src/views/Fixture.jsx";
    const found = blockedWithoutReason(jsx(
      '<BusyButton pending={busy} disabled={!name.trim()}>Save</BusyButton>',
      '<button {...{ disabled: locked }}>Go</button>',
    ));
    expect(feedbackFindings({ [path]: found }, {})).toEqual([
      `${path}:2 <BusyButton> disabled={!name.trim()} needs an explanation. See ${CONTRACT_PATH} rule (a).`,
      `${path}:3 <button> disabled={locked} needs an explanation. See ${CONTRACT_PATH} rule (a).`,
    ]);
  });

  it("accepts a shared reason or the pressable password form pattern from SettingsView", () => {
    expect(findings(
      '<Button disabled={!canFinish} disabledReason={t("Add an email address.")}>Save</Button>',
      '<BusyButton type="submit" pending={busy}>{t("auth.passwordChange")}</BusyButton>',
      '{outcome ? <div role="alert">{t(outcome.key)}</div> : null}',
    )).toEqual([]);
    expect(findings(
      '<Button disabled disabledReason="">Soon</Button>',
      '<Button disabled disabledReason={false}>Soon</Button>',
      '<button disabled disabledReason="A raw HTML button does not use that prop.">Go</button>',
    )).toEqual([[2, "true"], [3, "true"], [4, "true"]]);
  });

  it("exempts matching explicit busy states in any spelling", () => {
    for (const inFlight of ["saving", "workInProgress"]) {
      expect(findings(`<Button disabled={${inFlight}} pending={${inFlight}}>Save</Button>`,
        `<button disabled={${inFlight}} aria-busy={${inFlight}}>Save</button>`,
        `<Pressable accessibilityState={{busy: ${inFlight}}} disabled={${inFlight}} />`)).toEqual([]);
      expect(findings(`<Button disabled={${inFlight} || missing} busy={${inFlight}}>Save</Button>`)).toHaveLength(1);
    }
    expect(findings('<Button disabled={loading}>Save</Button>')).toHaveLength(1);
    expect(findings('<Button disabled={false}>Save</Button>')).toEqual([]);
  });

  it("checks native Pressable and Touchable actions and ignores non-code markup", () => {
    const source = 'const example = "<button disabled>Example</button>";\n'
      + 'const view = <><Pressable disabled={!ready} onPress={go} /><TouchableOpacity disabled={locked} /></>;';
    expect(blockedWithoutReason(source, "apps/mobile/src/Fixture.tsx").map(row => row.tag))
      .toEqual(["Pressable", "TouchableOpacity"]);
  });

  it("reads a reasoned comment as an exemption for just the adjacent control", () => {
    expect(findings(
      '{/* blocked-control: the message above explains the missing address */}',
      '<button disabled={!address}>Send</button>',
      '<button disabled={!address}>Send another</button>',
      '{/* blocked-control:  */}',
      '<Button disabled>Continue</Button>',
    )).toEqual([[4, "!address"], [6, "true"]]);
  });

  it("keeps the identity through formatting and renames and counts duplicate occurrences", () => {
    const original = jsx('<Button disabled={!canSave} onClick={save}>Save</Button>');
    const rewritten = jsx('', '<Button onClick={submit} disabled={ !ready }>  Save  </Button>');
    const at = source => ({ "src/a.jsx": blockedWithoutReason(source) });
    const baseline = baselineOf(at(original));
    expect(feedbackFindings(at(rewritten), baseline)).toEqual([]);
    expect(feedbackFindings(at(`import { Button as Action } from "./ui";\n${jsx('<Action onClick={submit} disabled={!ready}>Save</Action>')}`), baseline)).toEqual([]);
    expect(feedbackFindings(at(jsx('<Button disabled={!ready} onClick={submit}>Submit</Button>')), baseline))
      .toEqual([expect.stringContaining("src/a.jsx:2"), expect.stringContaining("lower the baseline")]);
    expect(feedbackFindings(at(jsx(...Array(2).fill('<Button disabled={!canSave} onClick={save}>Save</Button>'))), baseline))
      .toEqual([expect.stringContaining("src/a.jsx:3")]);
  });
});

function inRepo(run) {
  const scratch = process.env.TMPDIR || process.env.RUNNER_TEMP || join(homedir(), ".cache", "unionground", "tests");
  mkdirSync(scratch, { recursive: true });
  const worktree = mkdtempSync(join(scratch, "blocked-control-guard-"));
  const put = (path, value) => {
    mkdirSync(dirname(join(worktree, path)), { recursive: true });
    writeFileSync(join(worktree, path), value);
  };
  const commit = () => {
    git(worktree, ["add", "."]);
    git(worktree, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Fixture"]);
  };
  try {
    git(worktree, ["init", "-q"]);
    run({ worktree, put, commit });
  } finally {
    rmSync(worktree, { recursive: true, force: true });
  }
}

it("prevents baseline growth after Main and allows an exact same-surface file rename", () => {
  inRepo(({ worktree, put, commit }) => {
    const path = "src/Old.jsx";
    const moved = "src/Moved.jsx";
    const source = jsx("<Button disabled={!valid}>Save</Button>");
    put(path, source);
    put("apps/mobile/src/Fine.tsx", jsx('<Button disabledReason="Choose a file" disabled={!file} />'));
    put("src/Hidden.test.jsx", source);
    commit();
    const before = scanBlockedControls(worktree);
    expect(Object.keys(before)).toEqual([path]);
    expect(writeBaseline(worktree, before, { WORKLIST_BASE_REF: "HEAD" })).toBe(1);
    commit();
    git(worktree, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
    git(worktree, ["mv", path, moved]);
    const scanned = scanBlockedControls(worktree);
    expect(baselineGrowth(mainBaseline(worktree, {}), baselineOf(scanned))).toEqual([]);
    expect(writeBaseline(worktree, scanned, {})).toBe(1);
    put("src/Copy.jsx", source);
    git(worktree, ["add", "src/Copy.jsx"]);
    // Both destinations have identical bytes. Git can pick either one as the
    // rename, and the other copy must be refused.
    expect(() => writeBaseline(worktree, scanBlockedControls(worktree), {})).toThrow(/src\/(?:Copy|Moved)\.jsx/u);
    expect(() => mainBaseline(worktree, { WORKLIST_BASE_REF: "bad-reference" })).toThrow(/comparison base/u);
    expect(readBaseline(worktree)).toEqual(baselineOf(scanned));
  });
});

it("prints the report with paths, including mobile, from the command line", () => {
  inRepo(({ worktree, put, commit }) => {
    put("apps/mobile/src/Fixture.tsx", jsx("<Pressable disabled={!ready} />"));
    commit();
    const rows = listBlockedControls(scanBlockedControls(worktree));
    expect(rows).toEqual([
      "apps/mobile/src/Fixture.tsx:2 <Pressable> disabled={!ready}",
      `1 place(s); see ${CONTRACT_PATH} rule (a)`,
    ]);
    expect(execFileSync(process.execPath, [join(root, "scripts/lib/blocked-control-scan.mjs"), "--list"],
      { cwd: worktree, encoding: "utf8" })).toBe(`${rows.join("\n")}\n`);
  });
});

// Tooling ledger 988: pull-request CI skips this root test, so the conventions
// check every lane runs before a push makes the same comparison.
describe("the conventions check runs the blocked-control comparison", () => {
  const planted = { "src/views/Fixture.jsx": blockedWithoutReason(jsx('<BusyButton disabled={locked}>Go</BusyButton>')) };
  it("reports each unexplained block and a stale allowance through fail", () => {
    const messages = [];
    checkBlockedControls(root, (message) => messages.push(message), { scan: () => planted, baseline: () => ({ "src/views/Gone.jsx": { ["a".repeat(64)]: 1 } }) });
    expect(messages).toEqual([
      `blocked-control scan: src/views/Fixture.jsx:2 <BusyButton> disabled={locked} needs an explanation. See ${CONTRACT_PATH} rule (a).`,
      "blocked-control scan: src/views/Gone.jsx: lower the baseline after fixing or removing a control. Run node scripts/lib/blocked-control-baseline.mjs --write.",
    ]);
  });
  it("stays silent when the baseline covers every block, and fails once when the scan cannot run", () => {
    const quiet = [];
    checkBlockedControls(root, (message) => quiet.push(message), { scan: () => planted, baseline: () => baselineOf(planted) });
    expect(quiet).toEqual([]);
    const broken = [];
    checkBlockedControls(root, (message) => broken.push(message), { scan: () => { throw new Error("Invalid config/blocked-control-baseline.json\nmore"); } });
    expect(broken).toEqual(["blocked-control scan: Invalid config/blocked-control-baseline.json"]);
  });
  it("is wired into scripts/verify-repository-conventions.mjs", () => {
    const source = readFileSync(join(root, "scripts/verify-repository-conventions.mjs"), "utf8");
    expect(source).toMatch(/const \{ checkBlockedControls \} = await import\("\.\/lib\/blocked-control-baseline\.mjs"\);\n {4}checkBlockedControls\(root, fail\);/u);
    expect(source).toContain(`existsSync(join(root, "${BASELINE_PATH}"))`);
  });
});

it("keeps the web and native feedback baseline in sync", () => {
  expect(feedbackFindings(scanBlockedControls(root), readBaseline(root))).toEqual([]);
});

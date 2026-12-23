// @vitest-environment node
//
// OPS-UG-SAMPLE-PRODUCTION-35-STAMP-MIGRATION-DIVERGENCE-REREGISTERED-20261028
// (#6434): the audited hosted apply runner keeps its exact one-row history
// append, with one explicit per-invocation exception that names ONE stamp and
// ONE environment (SAMPLE only).
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ALLOWANCE_FLAG, allowanceRecord, checkHistoryAppend, checkPreHistory, expectedHistory, externalEffectWords, parseOutOfOrderAllowance,
  sourceTransactionProblem, topLevelStatements, unexpectedArguments,
} from "../scripts/hosted-migration-apply-runner.mjs";

const STAMP = "20261023050348";
const LATEST = "20261023174600";
const row = (version, name = `m_${version}`) => ({ version, name, statements_count: 1, statements_sha256: "a".repeat(64) });
const before = {
  history_count: 4,
  latest_version: LATEST,
  full_history: [row("20261022192718"), row("20261023050341"), row("20261023173500"), row(LATEST)],
};
const applied = [row(STAMP, "bot_organization_directory_visibility")];
const allowance = { environment: "sample", stamp: STAMP };
const runner = readFileSync(new URL("../scripts/hosted-migration-apply-runner.mjs", import.meta.url), "utf8");

describe("out-of-order allowance flag", () => {
  it("accepts exactly one SAMPLE allowance naming this run's stamp, in either flag form", () => {
    expect(parseOutOfOrderAllowance(["--apply", "sample", ALLOWANCE_FLAG, `sample:${STAMP}`], { target: "sample", version: STAMP })).toEqual(allowance);
    expect(parseOutOfOrderAllowance(["--approve", "sample", "f".repeat(64), `${ALLOWANCE_FLAG}=sample:${STAMP}`], { target: "sample", version: STAMP })).toEqual(allowance);
    expect(parseOutOfOrderAllowance(["--apply", "sample"], { target: "sample", version: STAMP })).toBeNull();
  });

  it.each([
    ["production as the named environment", ["--apply", "sample", ALLOWANCE_FLAG, `production:${STAMP}`], "sample", /SAMPLE only/u],
    ["a production target", ["--apply", "production", ALLOWANCE_FLAG, `sample:${STAMP}`], "production", /SAMPLE only/u],
    ["another stamp", ["--apply", "sample", ALLOWANCE_FLAG, "sample:20261023173500"], "sample", /names this run's migration/u],
    ["a second allowance", ["--apply", "sample", ALLOWANCE_FLAG, `sample:${STAMP}`, `${ALLOWANCE_FLAG}=sample:${STAMP}`], "sample", /One out-of-order allowance/u],
    ["no value", ["--apply", "sample", ALLOWANCE_FLAG], "sample", /takes <environment>:<14-digit stamp>/u],
    ["a stamp without its environment", ["--apply", "sample", ALLOWANCE_FLAG, STAMP], "sample", /takes <environment>:<14-digit stamp>/u],
    ["a short stamp", ["--apply", "sample", ALLOWANCE_FLAG, "sample:2026102305034"], "sample", /takes <environment>:<14-digit stamp>/u],
  ])("refuses %s", (_name, args, target, message) => {
    expect(() => parseOutOfOrderAllowance(args, { target, version: STAMP })).toThrow(message);
  });

  it("leaves no room for other arguments beside the phase, target, approve hash and allowance", () => {
    expect(unexpectedArguments(["--apply", "sample", ALLOWANCE_FLAG, `sample:${STAMP}`])).toEqual([]);
    expect(unexpectedArguments(["--approve", "sample", "f".repeat(64), ALLOWANCE_FLAG, `sample:${STAMP}`])).toEqual([]);
    expect(unexpectedArguments(["--apply", "sample", "--out-of-order"])).toEqual(["--out-of-order"]);
    expect(unexpectedArguments(["--apply", "sample", "f".repeat(64)])).toEqual(["f".repeat(64)]);
  });
});

describe("history checks", () => {
  it("without the allowance keeps the exact one-row append", () => {
    const later = row("20261028210000");
    const appended = { history_count: 5, latest_version: later.version, full_history: [...before.full_history, later] };
    expect(() => checkHistoryAppend(appended, before, [later], later.version, null)).not.toThrow();
    expect(() => checkPreHistory(before, { initialCount: 4, preLatest: LATEST, version: later.version, allowance: null })).not.toThrow();
  });

  it("under the allowance counts +1, inserts the row at its sorted position and keeps latest_version", () => {
    const expected = expectedHistory(before, applied, STAMP, allowance);
    expect(expected.history_count).toBe(5);
    expect(expected.latest_version).toBe(LATEST);
    expect(expected.full_history.map((entry) => entry.version)).toEqual(["20261022192718", "20261023050341", STAMP, "20261023173500", LATEST]);
    expect(() => checkPreHistory(before, { initialCount: 4, preLatest: LATEST, version: STAMP, allowance })).not.toThrow();
    expect(() => checkHistoryAppend(expected, before, applied, STAMP, allowance)).not.toThrow();
  });

  it("refuses the out-of-order history when no allowance was given", () => {
    const inserted = expectedHistory(before, applied, STAMP, allowance);
    expect(() => checkHistoryAppend(inserted, before, applied, STAMP, null)).toThrow(/Exact one-row history append/u);
  });

  it.each([
    ["the row appended at the end", (state) => ({ ...state, full_history: [...before.full_history, ...applied] })],
    ["latest_version moved to the stamp", (state) => ({ ...state, latest_version: STAMP })],
    ["a count that is not +1", (state) => ({ ...state, history_count: 6 })],
    ["another row changed", (state) => ({ ...state, full_history: state.full_history.map((entry, index) => (index === 0 ? { ...entry, name: "changed" } : entry)) })],
    ["a second inserted row", (state) => ({ ...state, history_count: 6, full_history: [...state.full_history.slice(0, 2), row("20261023050000"), ...state.full_history.slice(2)] })],
  ])("refuses %s under the allowance", (_name, mutate) => {
    const state = mutate(expectedHistory(before, applied, STAMP, allowance));
    expect(() => checkHistoryAppend(state, before, applied, STAMP, allowance)).toThrow(/sorted position/u);
  });

  it("refuses the allowance for a stamp that is not older than the latest version", () => {
    const later = "20261028210000";
    expect(() => checkPreHistory(before, { initialCount: 4, preLatest: LATEST, version: later, allowance: { environment: "sample", stamp: later } }))
      .toThrow(/needs a later latest_version/u);
    expect(() => expectedHistory(before, [row(later)], later, { environment: "sample", stamp: later })).toThrow(/needs a later history row/u);
  });

  it("records the allowance, its stamp and the kept latest_version, or that none was used", () => {
    expect(allowanceRecord(allowance, LATEST)).toEqual({ used: true, environment: "sample", stamp: STAMP, latest_version_kept: LATEST });
    expect(allowanceRecord(null, LATEST)).toEqual({ used: false });
  });
});

describe("runner wiring", () => {
  it("records the allowance in the attempt, PASS and manifest files and the receipt, and rechecks it in every later phase", () => {
    for (const needle of [
      "out_of_order_allowance: allowanceRecord(allowance, null)",
      "out_of_order_allowance: allowanceRecord(allowance, r.state.latest_version)",
      "out_of_order_allowance: json(`${target}/REHEARSAL-PASS.json`).out_of_order_allowance",
      "out_of_order_allowance: outOfOrder, verification:",
      'sameAllowance(`${target}/PREFLIGHT-PASS.json`, "Preflight")',
      'sameAllowance(`${target}/REHEARSAL-PASS.json`, "Rehearsal")',
    ]) expect(runner, needle).toContain(needle);
    expect(runner).not.toMatch(/out[-_]of[-_]order[^\n]*production:/u);
  });

  it("refuses a production allowance before reading credentials or touching a database", () => {
    const dir = mkdtempSync(join(tmpdir(), "hosted-apply-runner-"));
    try {
      mkdirSync(join(dir, "production"));
      writeFileSync(join(dir, "runner.mjs"), runner);
      writeFileSync(join(dir, "lifecycle-cte.sql"), "with x as (select 1)");
      writeFileSync(join(dir, "state-select.sql"), "select 1");
      writeFileSync(join(dir, "env.json"), JSON.stringify({ merge: "0".repeat(40), pin: "0".repeat(64), file: `${STAMP}_x.sql`, pr: 6434, initial: { sample: 4, production: 4 }, pre_latest: LATEST }));
      const run = spawnSync(process.execPath, [join(dir, "runner.mjs"), "--preflight", "production", ALLOWANCE_FLAG, `sample:${STAMP}`], { encoding: "utf8", env: { ...process.env, PATH: "" } });
      expect(run.status).not.toBe(0);
      expect(run.stderr).toMatch(/The out-of-order allowance is SAMPLE only/u);
      const unknown = spawnSync(process.execPath, [join(dir, "runner.mjs"), "--preflight", "sample", "--out-of-order"], { encoding: "utf8", env: { ...process.env, PATH: "" } });
      expect(unknown.stderr).toMatch(/Unexpected arguments: --out-of-order/u);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Runs the real preflight, rehearse and approve phases as a run directory does,
// against a throwaway git repository and a stand-in for the database service.
describe("approval is tied to the recorded preflight and rehearsal", () => {
  const FILE = "20261101000000_add_example.sql";
  const SOURCE = "begin;\ncreate function public.example() returns int language sql as $$ select 1 $$;\ncommit;\n";
  const REFUSAL = "DELTA.json must match the recorded preflight and rehearsal";
  const sha = (text) => createHash("sha256").update(text).digest("hex");
  let dir;
  const at = (name) => join(dir, "sample", name);
  const phase = (...args) => spawnSync(process.execPath, [join(dir, "runner.mjs"), ...args], {
    cwd: dir, encoding: "utf8", timeout: 60000,
    env: { PATH: process.env.PATH, HOSTED_APPLY_GIT_DIR: dir, SUPABASE_ACCESS_TOKEN: "stand-in", NODE_OPTIONS: `--import=${pathToFileURL(join(dir, "service.mjs")).href}` },
  });
  const approve = (digest = sha(readFileSync(at("DELTA.json"), "utf8"))) => phase("--approve", "sample", digest);
  // Runs `check` with one recorded file changed, then puts the file back.
  const withFile = (name, change, check) => {
    const original = readFileSync(at(name), "utf8");
    writeFileSync(at(name), change(original));
    try { check(); } finally { writeFileSync(at(name), original); }
  };
  const editState = (edit) => (text) => {
    const response = JSON.parse(text);
    edit(response.body[0].state);
    return JSON.stringify(response);
  };
  const expectRefused = (run, message) => {
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(message);
    expect(existsSync(at("REHEARSAL-PASS.json"))).toBe(false);
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "hosted-apply-approval-"));
    const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim();
    mkdirSync(join(dir, "supabase", "migrations"), { recursive: true });
    writeFileSync(join(dir, "supabase", "migrations", FILE), SOURCE);
    git("init", "-q");
    git("add", "supabase");
    git("commit", "-q", "-m", "Add the example migration");
    const systemIdentifier = /const systems = \{ sample: "(\d+)"/u.exec(runner)[1];
    const pre = {
      system_identifier: systemIdentifier, trigger_review_issues: 0, login_status: { roles: 0 }, ...before,
      functions: [{ n: "public.changed", body: "old" }, { n: "public.kept", body: "same" }, { n: "public.removed", body: "old" }],
    };
    const history = { version: FILE.slice(0, 14), name: "add_example", statements_count: 1, statements_sha256: sha(SOURCE) };
    const post = {
      ...pre, ...expectedHistory(before, [history], history.version, null),
      functions: [{ n: "public.changed", body: "new" }, { n: "public.example", body: "select 1" }, { n: "public.kept", body: "same" }],
    };
    writeFileSync(join(dir, "service.mjs"), `
      const [pre, post] = ${JSON.stringify([pre, post])};
      globalThis.fetch = async (url, { body }) => {
        if (url.endsWith("/backups")) return Response.json({ backups: [{ id: 1, status: "COMPLETED", inserted_at: new Date().toISOString() }] });
        const rehearsal = JSON.parse(body).query.includes("insert into supabase_migrations.schema_migrations");
        return Response.json([rehearsal ? { state: post, state_sha256: "b".repeat(64) } : { state: pre, state_sha256: "a".repeat(64), ro: "on" }], { status: 201 });
      };
    `);
    writeFileSync(join(dir, "runner.mjs"), runner);
    writeFileSync(join(dir, "lifecycle-cte.sql"), "with x as (select 1)");
    writeFileSync(join(dir, "state-select.sql"), "select 1");
    writeFileSync(join(dir, FILE), SOURCE);
    writeFileSync(join(dir, "env.json"), JSON.stringify({
      merge: git("rev-parse", "HEAD"), pin: sha(SOURCE), file: FILE, pr: 1, initial: { sample: before.history_count, production: before.history_count }, pre_latest: before.latest_version,
    }));
    for (const step of ["--preflight", "--rehearse"]) {
      const run = phase(step, "sample");
      expect(run.status, run.stderr).toBe(0);
    }
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.each([
    ["emptied", () => "{}\n"],
    ["missing a removed object", (text) => text.replace('"public.removed"', "")],
    ["with the same content in other bytes", (text) => JSON.stringify(JSON.parse(text))],
  ])("refuses a delta %s, even when the digest given is that file's own", (_name, change) => {
    withFile("DELTA.json", change, () => expectRefused(approve(), REFUSAL));
  });

  it.each([
    ["preflight.response.json", (state) => { state.functions.pop(); }],
    ["rehearsal.response.json", (state) => { state.functions.push({ n: "public.unreviewed", body: "x" }); }],
  ])("refuses the written delta when %s no longer produces it", (name, edit) => {
    withFile(name, editState(edit), () => expectRefused(approve(), REFUSAL));
  });

  it("still refuses a digest that is not the delta file's", () => {
    expectRefused(approve("0".repeat(64)), "Approve with the exact DELTA.json sha256");
  });

  it("approves the delta the rehearsal wrote", () => {
    expect(JSON.parse(readFileSync(at("DELTA.json"), "utf8"))).toEqual({
      functions: { added: ["public.example"], removed: ["public.removed"], changed: ["public.changed"] },
    });
    const run = approve();
    expect(run.status, run.stderr).toBe(0);
    expect(JSON.parse(readFileSync(at("REHEARSAL-PASS.json"), "utf8"))).toMatchObject({
      passed: true, post_state_sha256: "b".repeat(64), delta_sha256: sha(readFileSync(at("DELTA.json"), "utf8")),
    });
  });
});

describe("effects a rollback cannot undo", () => {
  it.each([
    ["select dblink_exec('x');", "dblink_exec"],
    ["select pg_background_launch('x');", "pg_background_launch"],
    ["copy t from program 'x';", "copy ... program"],
  ])("finds a direct call in %s", (sql, effect) => {
    expect(externalEffectWords(sql)).toEqual([effect]);
  });

  it.each([
    ["'dblink'", "dblink"],
    ["E'label: PG_BACKGROUND_launch'", "pg_background_launch"],
    ["U&'dblink_exec'", "dblink_exec"],
    ["'pg_back' -- continued\n'ground'", "pg_background"],
    ["$$Copy example TO\nProgram$$", "copy ... program"],
    ["$body$begin label := 'DbLink_exec'; end$body$", "dblink_exec"],
    ["$tag$begin label := $$pg_background$$; end$tag$", "pg_background"],
    ["$tag$begin label := 'COPY example FROM PROGRAM'; end$tag$", "copy ... program"],
    ["E'label\\ndblink_exec'", "dblink_exec"],
    ["$body$begin label := E'label:\\tpg_background_launch'; end$body$", "pg_background_launch"],
    ["E'\\ncopy example from\\nprogram'", "copy ... program"],
  ])("refuses a migration that names one inside %s, without reading the text as statements", (literal, effect) => {
    const body = `select ${literal};`;
    expect(topLevelStatements(body)).toEqual(["select ?"]);
    expect(sourceTransactionProblem(`begin;\n${body}\ncommit;\n`))
      .toBe(`The migration body calls something the runner's rollback cannot undo: ${effect}`);
  });

  it("accepts comments, quoted identifiers and unrelated quoted text", () => {
    expect(externalEffectWords("copy t from stdin; select \"dblink\"; -- dblink\n/* pg_background */")).toEqual([]);
    expect(externalEffectWords("select 'copy', 'program', $$copy x; program$$, 'my_dblink', E'\\nmy_dblink', 'pg_net', 'pg_cron';")).toEqual([]);
    expect(externalEffectWords("select $dblink$ordinary text$dblink$, 'label''s value';")).toEqual([]);
  });
});

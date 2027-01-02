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
  ALLOWANCE_FLAG, PRIOR_PHASES, allowanceRecord, checkHistoryAppend, checkPrior, checkPreHistory, expectedHistory, externalEffectWords, parseOutOfOrderAllowance,
  sourceTransactionProblem, topLevelStatements, unexpectedArguments,
} from "../scripts/hosted-migration-apply-runner.mjs";
import { fileURLToPath } from "node:url";
import { readdirSync, statSync } from "node:fs";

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
  it("requires the staff save helper before the contact save, including in a batch rehearsal", () => {
    const helper = row("20261221054000");
    const contact = row("20261221067063");
    const check = (version, priorRows = []) => checkPreHistory(before, { initialCount: 4, preLatest: LATEST, version, priorRows });
    expect(() => check(contact.version)).toThrow(/20261221054000/);
    expect(() => check("20261221067064", [contact])).toThrow(/20261221054000/);
    expect(() => check(contact.version, [helper])).not.toThrow();
    expect(() => check("20261221067064", [helper, contact])).not.toThrow();
    const installed = { history_count: 1, latest_version: helper.version, full_history: [helper] };
    expect(() => checkPreHistory(installed, { initialCount: 1, preLatest: helper.version, version: contact.version })).not.toThrow();
    const reversed = { history_count: 1, latest_version: contact.version, full_history: [contact] };
    expect(() => checkPreHistory(reversed, { initialCount: 1, preLatest: contact.version, version: helper.version, allowance: { environment: "sample", stamp: helper.version } })).toThrow(/20261221067063/);
  });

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

// OPS-UG-DB-APPLY-ONE-CYCLE-PER-BATCH-20261218 (#14713): a batch kit
// rehearses a file on top of the batch's earlier files and can never commit.
describe("batch kit (env.json prior)", () => {
  const pin = "c".repeat(64);
  const prior = { files: [{ file: "20261023050341_a.sql", pin }, { file: "20261023173500_b.sql", pin }], pre_state_sha256: "e".repeat(64), state_sha256: "d".repeat(64) };
  const args = { version: LATEST, allowance: null, mode: "--rehearse" };

  it("takes the earlier files in stamp order, each before this kit's file", () => {
    expect(checkPrior(undefined, args)).toBeNull();
    expect(checkPrior(prior, args)).toEqual(prior);
    expect(checkPrior(prior, { ...args, mode: "--preflight" })).toEqual(prior);
    expect(() => checkPrior({ ...prior, files: [...prior.files].reverse() }, args)).toThrow(/stamp order/u);
    expect(() => checkPrior(prior, { ...args, version: "20261023173500" })).toThrow(/stamp order, each before 20261023173500/u);
    expect(() => checkPrior({ ...prior, files: [{ file: "20261023050341_a.sql", pin: "x" }] }, args)).toThrow(/sha256 pin/u);
    expect(() => checkPrior({ ...prior, files: [{ file: "a.sql", pin }] }, args)).toThrow(/<stamp>_<name>\.sql/u);
    expect(() => checkPrior({ ...prior, files: [] }, args)).toThrow(/needs files/u);
    expect(() => checkPrior({ ...prior, state_sha256: undefined }, args)).toThrow(/state_sha256/u);
    expect(() => checkPrior({ ...prior, pre_state_sha256: "x" }, args)).toThrow(/pre_state_sha256/u);
  });

  it("refuses --approve, --apply and --verify, and the out-of-order allowance", () => {
    expect(PRIOR_PHASES).toEqual(["--preflight", "--rehearse"]);
    for (const mode of ["--approve", "--apply", "--verify"]) expect(() => checkPrior(prior, { ...args, mode })).toThrow(/rehearses only/u);
    expect(() => checkPrior(prior, { ...args, allowance })).toThrow(/no out-of-order allowance/u);
  });

  it("checks the earlier files' bytes and the first preflight's state, runs them first and measures DELTA.json from their state", () => {
    expect(runner).toContain("const priorMigrations = prior ? prior.files.map(p => load(p.file, p.pin)) : [];");
    expect(runner).toContain("checkHistoryAppend(s, b, [...priorRows, ...historyRows], VERSION, allowance)");
    const reset = runner.indexOf("q += `set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';\\n`;");
    expect(reset).toBeGreaterThan(runner.indexOf("for (const m of priorMigrations)"));
    expect(reset).toBeLessThan(runner.indexOf("for (const m of migrations) q +="));
    expect(runner).toContain('if (prior) need(json(`${target}/PREFLIGHT-PASS.json`).state_sha256 === prior.pre_state_sha256, "The state moved since the batch\'s first preflight; dispatch the dry run again");');
    expect(runner).toContain('need(earlier.state_sha256 === prior.state_sha256, "prior-state.json is the rehearsal env.json prior names");');
    expect(runner).toContain("const d = delta(r.state, from)");
    // The check runs before credentials or any migration byte is read.
    expect(runner.indexOf("const prior = checkPrior(")).toBeLessThan(runner.indexOf("async function request("));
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

describe("Management API answers", async () => {
  const { BACKUP_READ_ATTEMPTS, backupRetryWaitMs, platformAnswer, readApiAnswer, stopEnding } = await import("../scripts/hosted-migration-apply-runner.mjs");
const reply = (text, status, type) => new Response(text, { status, headers: type ? { "content-type": type } : {} });
  it("keeps the status and body type of an HTML error page instead of failing to parse it", async () => {
    const answer = await readApiAnswer(reply("<html>502 Bad Gateway</html>", 502, "text/html; charset=utf-8"));
    expect(answer).toMatchObject({ status: 502, ok: false, type: "text/html", json: false, body: null, bytes: 28 });
    expect(platformAnswer(answer)).toBe(true);
  });

  it("reads a JSON answer and tells a refusal from a platform fault", async () => {
    const backups = await readApiAnswer(reply(JSON.stringify({ backups: [] }), 200, "application/json"));
    expect(backups).toMatchObject({ status: 200, ok: true, type: "application/json", json: true, body: { backups: [] } });
    expect(platformAnswer(backups)).toBe(false);
    const refused = await readApiAnswer(reply(JSON.stringify({ message: "denied" }), 403, "application/json"));
    expect(platformAnswer(refused)).toBe(false);
    for (const status of [429, 500, 503]) {
      expect(platformAnswer(await readApiAnswer(reply("{}", status, "application/json"))), String(status)).toBe(true);
    }
    expect(platformAnswer(await readApiAnswer(reply("not json", 200)))).toBe(true);
    expect((await readApiAnswer({ status: 200, ok: true, headers: new Headers(), text: async () => "{}" })).type).toBe("none");
  });

  // Tooling ledger 1075.
  it("calls an HTML 401, 403 or 404 page a refusal, and an HTML 429 or 5xx page a platform answer", async () => {
    for (const status of [401, 403, 404]) {
      expect(platformAnswer(await readApiAnswer(reply("<html>blocked</html>", status, "text/html"))), String(status)).toBe(false);
    }
    for (const status of [429, 502, 504]) {
      expect(platformAnswer(await readApiAnswer(reply("<html>busy</html>", status, "text/html"))), String(status)).toBe(true);
    }
  });

  it("counts the body in UTF-8 bytes, not characters", async () => {
    const text = "<p>Demasiadas solicitudes — inténtelo más tarde</p>";
    const answer = await readApiAnswer(reply(text, 503, "text/html"));
    expect(answer.bytes).toBe(Buffer.byteLength(text, "utf8"));
    expect(answer.bytes).toBeGreaterThan(text.length);
  });

  it("never says nothing was changed after --apply was attempted", () => {
    expect(stopEnding({ write: false, afterApply: false })).toBe("nothing was changed");
    expect(stopEnding({ write: true, afterApply: false })).toBe("unknown writes require independent inspection, never replay");
    expect(stopEnding({ write: true, afterApply: true })).toBe("unknown writes require independent inspection, never replay");
    const afterApply = stopEnding({ write: false, afterApply: true });
    expect(afterApply).toContain("the earlier --apply may have committed");
    expect(afterApply).toContain("unknown writes require independent inspection, never replay");
    expect(afterApply).not.toContain("nothing was changed");
  });

  it("reads the backup list at most three times, waiting 5 s then 15 s unless a bounded override is set", () => {
    expect(BACKUP_READ_ATTEMPTS).toBe(3);
    expect([backupRetryWaitMs(1, undefined), backupRetryWaitMs(2, undefined)]).toEqual([5000, 15000]);
    expect(backupRetryWaitMs(1, "1")).toBe(1);
    for (const ignored of ["", "-1", "60001", "soon"]) expect(backupRetryWaitMs(2, ignored), ignored).toBe(15000);
  });

  it("never reads a query or write again", () => {
    expect(runner).toContain("if (!backup || !platformAnswer(answer) || attempts.length >= BACKUP_READ_ATTEMPTS) break;");
  });
});

describe("a --verify stop after --apply", () => {
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const names = git("ls-tree", "--name-only", "HEAD", "supabase/migrations/").trim().split("\n").map((path) => path.split("/").at(-1))
    .filter((name) => /^\d{14}_[a-z0-9_]+\.sql$/u.test(name)).sort().reverse();
const file = names.find((name) => { const source = git("show", `HEAD:supabase/migrations/${name}`); return !sourceTransactionProblem(source) && !source.includes("$src_late2d$"); });
const source = git("show", `HEAD:supabase/migrations/${file}`);
const pin = execFileSync("sha256sum", { input: source, encoding: "utf8" }).split(" ")[0];
  it("found a migration on Main the runner accepts", () => {
    expect(file).toBeDefined();
    expect(pin).toMatch(/^[0-9a-f]{64}$/u);
  });

const FAKE_QUERY = join(ROOT, "tests", "fixtures", "hosted-apply-query-answers-fetch.mjs");
const head = git("rev-parse", "HEAD").trim();
const writtenText = (dir) => readdirSync(dir, { recursive: true }).map((name) => join(dir, String(name)))
    .filter((path) => statSync(path).isFile()).map((path) => readFileSync(path, "utf8")).join("\n");
function verifyStop(answer, token = "sbp_fc_test_token") {
    const dir = mkdtempSync(join(tmpdir(), "hosted-apply-verify-"));
    try {
      mkdirSync(join(dir, "production"));
      writeFileSync(join(dir, "runner.mjs"), runner);
      writeFileSync(join(dir, file), source);
      writeFileSync(join(dir, "lifecycle-cte.sql"), "with x as (select 1)");
      writeFileSync(join(dir, "state-select.sql"), "select 1");
      writeFileSync(join(dir, "env.json"), JSON.stringify({ merge: head, pin, file, pr: 1, initial: { sample: 4, production: 4 }, pre_latest: LATEST }));
      const phase = (name, value) => writeFileSync(join(dir, "production", name), JSON.stringify(value));
      phase("apply.attempt.json", { write_requested: true });
      phase("apply.response.json", { http_status: 201, at_et: "December 5, 2026" });
      phase("REHEARSAL-PASS.json", { passed: true, post_state_sha256: "0".repeat(64), out_of_order_allowance: { used: false } });
      phase("preflight.response.json", { body: [{ state: before }] });
      const run = spawnSync(process.execPath, [join(dir, "runner.mjs"), "--verify", "production"], {
        encoding: "utf8", timeout: 60000,
        env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_OPTIONS: `--import=${FAKE_QUERY}`, FAKE_QUERY_ANSWER: answer, FAKE_LOG: join(dir, "fake-requests.log"), HOSTED_APPLY_GIT_DIR: ROOT, SUPABASE_ACCESS_TOKEN: token },
      });
      const responsePath = join(dir, "production", "verify.response.json");
      const requestsPath = join(dir, "fake-requests.log");
      return {
        run,
        response: existsSync(responsePath) ? JSON.parse(readFileSync(responsePath, "utf8")) : null,
        attempted: existsSync(join(dir, "production", "verify.attempt.json")),
        requests: existsSync(requestsPath) ? readFileSync(requestsPath, "utf8").split("\n").filter(Boolean).length : 0,
        written: writtenText(dir).replace(runner, "").replace(source, ""),
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  it("says the earlier --apply may have committed when the read-back gets an HTML 502", () => {
    const { run, response } = verifyStop("html502");
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/verify got a platform answer, not a refusal: HTTP 502, not JSON \(text\/html, \d+ bytes\); this read changed nothing, but the earlier --apply may have committed: unknown writes require independent inspection, never replay; STOP no retry/u);
    expect(run.stderr).not.toMatch(/nothing was changed/u);
    expect(response).toMatchObject({ http_status: 502, json: false, body: { answer: "platform" } });
  });

  it("says the same and keeps the error when the read-back gets no answer", () => {
    const { run, response } = verifyStop("network");
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/verify got no answer: TypeError: fetch failed; this read changed nothing, but the earlier --apply may have committed: unknown writes require independent inspection, never replay; STOP no retry/u);
    expect(run.stderr).not.toMatch(/nothing was changed/u);
    expect(response).toMatchObject({ http_status: null, attempts: [{ error: "TypeError: fetch failed" }], body: { answer: "none" } });
  });

  // Ledger 1077: the 115 s timeout takes the same path as a network error.
  it("keeps a timeout in verify.response.json and says the earlier --apply may have committed", () => {
    const { run, response } = verifyStop("timeout");
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/verify got no answer: TimeoutError: The operation was aborted due to timeout; this read changed nothing, but the earlier --apply may have committed/u);
    expect(response).toMatchObject({ http_status: null, attempts: [{ error: "TimeoutError: The operation was aborted due to timeout" }], body: { answer: "none" } });
  });

  // Ledger 1077: a refusal of the read-back says so too.
  it("says the earlier --apply may have committed when the read-back is refused", () => {
    const { run, response } = verifyStop("refuse403");
    expect(run.stderr).toMatch(/verify refused \(HTTP 403\); this read changed nothing, but the earlier --apply may have committed: unknown writes require independent inspection, never replay; STOP no retry/u);
    expect(response).toMatchObject({ http_status: 403, body: { answer: "refusal" } });
  });

  // #12442: a secret pasted over two lines.
  it("refuses a token with an interior carriage return before any request, and never writes it", () => {
    const { run, attempted, requests, written } = verifyStop("html502", "sbp_fc_test_token\rsbp_fc_test_token");
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/verify: the access token has a control character inside it \(such as a line break or NUL\), so nothing was sent with it; STOP no retry/u);
    expect(requests).toBe(0);
    expect(attempted).toBe(false);
    expect(`${run.stdout}${run.stderr}${written}`).not.toContain("sbp_fc_test_token");
  });

  it("writes <token> wherever a fetch error quotes the Authorization header", () => {
    const { run, response, written } = verifyStop("echo");
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('verify got no answer: TypeError: Headers.append: "Bearer <token>" is an invalid header value.');
    expect(response.attempts[0].error).toContain("Bearer <token>");
    expect(written).toContain("Bearer <token>");
    expect(`${run.stdout}${run.stderr}${written}`).not.toContain("sbp_fc_test_token");
  });
});

describe("the access token never reaches a written file", () => {
  it("refuses a token with a control character inside it, and redacts every run of it", async () => {
    const { redactToken, tokenProblem } = await import("../scripts/hosted-migration-apply-runner.mjs");
    expect(tokenProblem("sbp_fc_one_part")).toBeNull();
    expect(tokenProblem(" sbp_fc_one_part\n")).toBeNull();
    for (const bad of ["sbp_fc_first\rsbp_fc_second", "sbp_fc_first\u0000x", "sbp_fc_first\nsbp_fc_second", "sbp\u007ffc"]) {
      expect(tokenProblem(bad), JSON.stringify(bad)).toMatch(/control character/u);
    }
    const token = "sbp_fc_first\rsbp_fc_second";
    expect(redactToken(`Headers.append: "Bearer ${token}" is an invalid header value.`, token)).toBe('Headers.append: "Bearer <token>" is an invalid header value.');
    expect(redactToken(JSON.stringify({ stop: `Bearer ${token}` }), token)).toBe('{"stop":"Bearer <token>\\r<token>"}');
    expect(redactToken("nothing secret", token)).toBe("nothing secret");
    expect(redactToken("text", "")).toBe("text");
  });
});

// @vitest-environment node
//
// OPS-UNIONGROUND-PRODUCTION-APPLY-CHECK-HOLDS-SIGN-IN-LOCK-35-SECONDS-20261224
// (#15779). The apply tool's state check held a migration's table locks for
// about 33 s on Production, because its lifecycle walk compared every function
// with every other one. The walk now groups names instead. The former query,
// byte for byte, is the reference here: both must return the same state and
// the same hash on this database, on each planted difference, and under any
// plan the server might choose.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HELD_LOCKS_END, HELD_LOCKS_START, heldLockText, heldLocks } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const state = read("scripts/hosted-migration-apply/state-select.sql").trim();
const query = (lifecycle) => `${lifecycle.trimEnd()},\nst as materialized (${state} state)\nselect st.state,encode(sha256(convert_to(st.state::text,'UTF8')),'hex') state_sha256 from st`;
const CURRENT = query(read("scripts/hosted-migration-apply/lifecycle-cte.sql"));
const REFERENCE = query(read("tests/fixtures/hosted-migration-apply/lifecycle-cte-reference.sql"));

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the apply tool's state check on a disposable database", () => {
  beforeEach(async (context) => {
    const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "hosted-apply-state-proof" });
    client.on("error", () => {});
    await client.connect();
    context.db = client;
    // One transaction per case, under the runner's own settings; always rolled back.
    await client.query("begin");
    await client.query(`set local search_path=''; set local statement_timeout='${runnerTimeout(60_000)}ms'`);
  });
  afterEach(async (context) => {
    await context.db.query("rollback").catch(() => {});
    await context.db.end();
  });

  const current = async (client) => (await client.query(CURRENT)).rows[0];
  // The former query is only affordable when the server walks it parent by
  // parent in memory; without hash and merge joins it has no other choice. The
  // plan changes its time and never its answer.
  async function reference(client) {
    await client.query("savepoint reference_plan; set local enable_hashjoin=off; set local enable_mergejoin=off; set local jit=off; set local work_mem='256MB'");
    const { rows: [row] } = await client.query(REFERENCE);
    await client.query("rollback to savepoint reference_plan; release savepoint reference_plan");
    return row;
  }
  const FIXTURE = `
    create table private.apply_state_fixture (id integer primary key, amount integer);
    alter table private.apply_state_fixture enable row level security;
    create policy apply_state_read on private.apply_state_fixture for select using (amount > 0);
    create function private.apply_state_leaf() returns integer language sql as 'select 1';
    create function private.apply_state_root() returns trigger language plpgsql as 'begin perform private.apply_state_leaf(); return new; end';
    create trigger apply_state_trigger before insert on private.apply_state_fixture for each row execute function private.apply_state_root();`;

  it("gives the former query's state and hash, with unusual, cyclic, overloaded and rule-only names", async ({ db }) => {
    await db.query(`${FIXTURE}
      create function private.apply_state_leaf(integer) returns integer language sql as 'select 1';
      create function private.apply_state_a() returns integer language plpgsql as 'begin return private.apply_state_b(); end';
      create function private.apply_state_b() returns integer language plpgsql as 'begin return private.apply_state_a(); end';
      create function private."ApplyStateMixed"() returns integer language sql as 'select 1';
      create function private."apply.state"() returns integer language sql as 'select 1';
      create function private."apply-state-hyphen"() returns integer language sql as 'select 1';
      create function private."apply_state_éclair"() returns integer language sql as 'select 1';
      create function private.apply_state_unreachable() returns integer language sql as 'select 1';
      create function private.apply_state_rule_only() returns integer language sql as 'select 1';
      create function private.apply_state_walk() returns trigger language plpgsql as $walk$
      begin
        -- apply_state_a ApplyStateMixed applyXstate apply-state-hyphen apply_state_éclair xapply_state_unreachablex
        return new;
      end;
      $walk$;
      create trigger apply_state_walk before update on private.apply_state_fixture for each row execute function private.apply_state_walk();
      create rule apply_state_rule as on delete to private.apply_state_fixture do also select private.apply_state_rule_only();`);
    const now = await current(db);
    const before = await reference(db);
    expect(now.state_sha256).toBe(before.state_sha256);
    expect(now.state).toEqual(before.state);
    const names = now.state.lifecycle_surface.filter((row) => row.kind === "function").map((row) => row.object_name);
    expect(names).toEqual(expect.arrayContaining(["apply_state_leaf()", "apply_state_leaf(integer)", "apply_state_a()", "apply_state_b()",
      "ApplyStateMixed()", "apply.state()", "apply-state-hyphen()", "apply_state_éclair()", "apply_state_rule_only()"]));
    expect(names).not.toContain("apply_state_unreachable()");
    expect(now.state.functions.length).toBeGreaterThan(1000);
  }, runnerTimeout(150_000));

  // Each kind of change is planted once. The hash moves, in the part of the
  // state that kind belongs to, and exactly as the former query moves it.
  it.for([
    ["a function body", "create or replace function private.apply_state_leaf() returns integer language sql as 'select 2'", ["functions", "lifecycle_surface", "trigger_review_issues"]],
    ["a grant", "grant select on private.apply_state_fixture to authenticated", ["relations"]],
    ["a policy", "alter policy apply_state_read on private.apply_state_fixture using (amount > 1)", ["policies"]],
    ["a trigger", "alter table private.apply_state_fixture disable trigger apply_state_trigger", ["triggers", "lifecycle_surface", "trigger_review_issues"]],
    ["a constraint", "alter table private.apply_state_fixture add constraint apply_state_amount check (amount < 100)", ["constraints"]],
  ])("sees %s that changed, exactly as the former query does", async ([, change, parts], { db }) => {
    await db.query(FIXTURE);
    const before = await current(db);
    await db.query(change);
    const after = await current(db);
    const former = await reference(db);
    expect(after.state_sha256).not.toBe(before.state_sha256);
    expect(after.state_sha256).toBe(former.state_sha256);
    const moved = Object.keys(after.state).filter((key) => JSON.stringify(after.state[key]) !== JSON.stringify(before.state[key])).sort();
    expect(moved.length).toBeGreaterThan(0);
    expect(parts).toEqual(expect.arrayContaining(moved));
    expect(moved).toContain(parts[0]);
  }, runnerTimeout(120_000));

  // The former query took 7 s on SAMPLE and 33 s on Production because the
  // planner's table statistics chose its plan. No setting that takes a plan
  // away from the server may bring such a time back.
  it("stays fast with and without table statistics and under every kind of join", async ({ db }) => {
    const { state_sha256: expected } = await current(db);
    await db.query("analyze pg_catalog.pg_proc");
    for (const plan of ["", "set local enable_hashjoin=off; set local enable_mergejoin=off;", "set local enable_nestloop=off;", "set local enable_hashagg=off;", "set local work_mem='1MB';"]) {
      await db.query(`savepoint plan; ${plan} set local statement_timeout='${runnerTimeout(8_000)}ms'`);
      expect((await current(db)).state_sha256, plan).toBe(expected);
      await db.query("rollback to savepoint plan; release savepoint plan");
    }
  }, runnerTimeout(90_000));

  const measured = async (db, body) => {
    await db.query(`${HELD_LOCKS_START}${body}\n${HELD_LOCKS_END}`);
    await db.query("select pg_sleep(0.3)");
    const { rows: [row] } = await db.query("select current_setting('hosted_apply.held',true) held_locks,extract(epoch from clock_timestamp())::text held_until");
    return heldLocks(row);
  };

  it("names each table a migration makes others wait for, and for how long", async ({ db }) => {
    await db.query("create table private.apply_locks_renamed (id integer); create table private.apply_locks_dropped (id integer)");
    const locks = await measured(db, `
      create function private.apply_locks_noop() returns trigger language plpgsql as 'begin return new; end';
      create trigger apply_locks_trigger before insert on auth.users for each row execute function private.apply_locks_noop();
      create table private.apply_locks_new (id uuid primary key references auth.users(id));
      alter table private.apply_locks_renamed rename to apply_locks_other;
      drop table private.apply_locks_dropped;
      select pg_advisory_xact_lock(509, 701);`);
    const held = Object.fromEntries(locks.map((lock) => [lock.on, lock]));
    expect(Object.keys(held).sort()).toEqual(["advisory lock 509, 701", "auth.users", "private.apply_locks_dropped", "private.apply_locks_renamed"]);
    expect(held["auth.users"]).toMatchObject({ modes: ["ShareRowExclusiveLock"], stops: "writes" });
    expect(held["private.apply_locks_dropped"]).toMatchObject({ stops: "reads and writes" });
    for (const lock of locks) {
      expect(lock.after_the_file_s).toBeGreaterThanOrEqual(0.3);
      expect(lock.at_most_s).toBeGreaterThanOrEqual(lock.after_the_file_s);
    }
    expect(heldLockText(locks)).toContain("auth.users at most ");
  });

  it("never refuses a migration for the measurement", async ({ db }) => {
    expect(await measured(db, "select 1;")).toEqual([]);
    // A body that clears the session's settings leaves nothing measured, and no error.
    expect(await measured(db, "reset all;")).toBeNull();
    expect(heldLockText(null)).toBe("not measured");
  });

  // The real runner, phase by phase, with the SQL it really sends. Nothing is
  // committed: the rehearsal rolls back, and both applies must refuse.
  it("rehearses on a real server and still refuses an apply whose state before or after differs", async ({ db }) => {
    const root = mkdtempSync(join(tmpdir(), "hosted-apply-state-"));
    try {
      const file = "20990101000000_apply_state_probe.sql";
      const source = "begin;\ncreate function public.apply_state_probe() returns trigger language plpgsql set search_path = '' as $$begin return new; end$$;\ncreate table public.apply_state_probe (id integer primary key);\nlock table public.member_notifications in share row exclusive mode;\ncommit;\n";
      const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root, encoding: "utf8" }).trim();
      mkdirSync(join(root, "supabase/migrations"), { recursive: true });
      writeFileSync(join(root, "supabase/migrations", file), source);
      // #16458: the runner compares the clients' write rights with the contract of
      // this file's own commit. This one first misses a right the database has.
      const contract = read("scripts/db-contract.json");
      const short = JSON.parse(contract);
      short.tableGrants.find((entry) => entry.table === "public.member_rights_progress" && entry.role === "authenticated").privileges = "SELECT";
      mkdirSync(join(root, "scripts"));
      writeFileSync(join(root, "scripts/db-contract.json"), JSON.stringify(short));
      git("init", "-q");
      git("add", "supabase", "scripts");
      git("commit", "-q", "-m", "probe");
      const { rows: [history] } = await db.query("select count(*)::int as count, max(version) as latest from supabase_migrations.schema_migrations");
      const kit = join(root, "kit");
      mkdirSync(kit);
      writeFileSync(join(kit, "runner.mjs"), read("scripts/hosted-migration-apply-runner.mjs"));
      for (const name of ["lifecycle-cte.sql", "state-select.sql"]) writeFileSync(join(kit, name), read(`scripts/hosted-migration-apply/${name}`));
      writeFileSync(join(kit, file), source);
      const pinned = () => writeFileSync(join(kit, "env.json"), JSON.stringify({ merge: git("rev-parse", "HEAD"), pin: createHash("sha256").update(source).digest("hex"), file, pr: 1, initial: { sample: history.count }, pre_latest: history.latest }));
      pinned();
      const phase = (...args) => spawnSync(process.execPath, [join(kit, "runner.mjs"), args[0], "sample", ...args.slice(1)], {
        cwd: kit, encoding: "utf8", timeout: runnerTimeout(60_000),
        env: { ...process.env, SUPABASE_ACCESS_TOKEN: "test-token", HOSTED_APPLY_GIT_DIR: root, NODE_OPTIONS: `--import=${fileURLToPath(new URL("fixtures/hosted-apply-postgres-fetch.mjs", import.meta.url))}` },
      });
      const at = (name) => join(kit, "sample", name);
      const json = (name) => JSON.parse(readFileSync(at(name), "utf8"));
      const passes = (run) => {
        const answered = ["preflight", "rehearsal"].filter((name) => existsSync(at(`${name}.response.json`))).map((name) => json(`${name}.response.json`).body.message);
        expect(run.status, `${answered.join("\n")}\n${run.stderr}`).toBe(0);
        return JSON.parse(run.stdout);
      };
      passes(phase("--preflight"));
      const drifted = phase("--rehearse");
      expect(drifted.status).not.toBe(0);
      expect(drifted.stderr).toMatch(/Public client write drift: unexpected \[[^\]]*authenticated\|public\.member_rights_progress\|INSERT/);
      rmSync(join(kit, "sample"), { recursive: true });
      writeFileSync(join(root, "scripts/db-contract.json"), contract);
      git("commit", "-q", "--amend", "-am", "probe");
      pinned();
      passes(phase("--preflight"));
      const rehearsed = passes(phase("--rehearse"));
      expect(rehearsed.rollback_clean).toBe(true);
      expect(json("DELTA.json").functions.added).toEqual(["public.apply_state_probe()"]);
      const { measured: known, locks } = json("rehearsal.locks-held.json");
      expect(known).toBe(true);
      expect(locks.map((lock) => [lock.on, lock.stops])).toEqual([["public.member_notifications", "writes"], ["supabase_migrations.schema_migrations", "writes"]]);
      expect(rehearsed.locks_held).toContain("public.member_notifications at most ");
      passes(phase("--approve", rehearsed.delta_sha256));

      const refuses = (name, key, message) => {
        const original = readFileSync(at(name), "utf8");
        writeFileSync(at(name), JSON.stringify({ ...JSON.parse(original), [key]: "0".repeat(64) }));
        const run = phase("--apply");
        expect(run.status).not.toBe(0);
        expect(json("apply.response.json").body.message).toContain(message);
        writeFileSync(at(name), original);
        for (const written of ["apply.attempt.json", "apply.response.json", "apply.sql", "apply-manifest.json"]) rmSync(at(written));
        expect(existsSync(at("apply.locks-held.json"))).toBe(false);
      };
      refuses("PREFLIGHT-PASS.json", "state_sha256", "Exact preflight state drift");
      refuses("REHEARSAL-PASS.json", "post_state_sha256", "Post state differs from the validated rehearsal");
      const { rows: [left] } = await db.query("select to_regclass('public.apply_state_probe') is null as gone, (select count(*)::int from supabase_migrations.schema_migrations) as count");
      expect(left).toEqual({ gone: true, count: history.count });
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, runnerTimeout(150_000));
});

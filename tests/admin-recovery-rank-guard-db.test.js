// @vitest-environment node
//
// An earlier access fix
//
// A chapter Admin could change an organization-wide Admin's sign-in address,
// reissue their password and reset their two-step sign-in. 20261220208000
// adds one rank check to each recovery routine: refused with
// 42501 only when the target outranks the caller; equal rank and members are
// reached as before. Every refusal has controls that must still succeed, so a
// check that refuses everything cannot pass. All rows are fictional; the
// two-session cases commit their fixtures for visibility and clean up below.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, loadMigrationSql, migrationFiles, stripComments } from "./helpers/migration.js";

const MIGRATION = "recovery_tools_never_reach_a_higher_ranked_admin";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

const SIGNIN = "public.begin_member_signin_recovery(p_target_user uuid, p_new_email_hash text, p_reason text)";
const REISSUE = "public.begin_member_password_reissue(p_target_user uuid)";
const AUTHORIZE = "public.authorize_mfa_reset(p_user_id uuid)";
const BEGIN = "public.begin_mfa_reset(p_user_id uuid)";
const RANK_CHECK = "private.admin_recovery_reaches(caller, ";

function latestFunction(signature) {
  const migration = [...migrationFiles()].reverse().find(({ sql: text }) => (
    stripComments(text).toLowerCase().includes(`function ${signature.toLowerCase()}`)
  ));
  expect(migration, `missing migration for ${signature}`).toBeTruthy();
  return stripComments(fnBody(migration.sql, signature));
}

describe("admin recovery rank guard (static)", () => {
  it("re-emits the four routines after their live generations with the rank check before any charge or write", () => {
    const name = findMigrationName(MIGRATION);
    expect(name).toBe("20261220208000_recovery_tools_never_reach_a_higher_ranked_admin.sql");
    const sql = stripComments(loadMigrationSql(MIGRATION));
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    // This edition asks for a strictly higher rank (20261125120100), so the
    // newer helper hands the question to that rule.
    expect(sql).toMatch(/function private\.admin_recovery_reaches\([\s\S]*?select private\.admin_rank_permits\(p_actor, p_target, p_org\);/);
    expect(sql).toMatch(/revoke all on function private\.admin_recovery_rank\(uuid, uuid\)\s+from public, anon, authenticated, service_role;/);
    expect(sql).toMatch(/revoke all on function private\.admin_recovery_reaches\(uuid, uuid, uuid\)\s+from public, anon, authenticated, service_role;/);

    const signin = latestFunction(SIGNIN);
    expect(signin).toMatch(/\$function\$\s*begin\s+perform private\.lock_case_graph\(/);
    expect(signin.indexOf("other.organization_id is distinct from private.current_member_organization()"))
      .toBeLessThan(signin.indexOf(RANK_CHECK));
    expect(signin.indexOf(RANK_CHECK)).toBeLessThan(signin.indexOf("consume_member_signin_recovery_limit"));
    expect(signin.indexOf(RANK_CHECK)).toBeLessThan(signin.indexOf("insert into private.member_signin_recoveries"));

    const reissue = latestFunction(REISSUE);
    expect(reissue).toMatch(/\$function\$\s*begin\s+perform private\.lock_case_graph\(/);
    expect(reissue.indexOf(RANK_CHECK)).toBeLessThan(reissue.indexOf("consume_member_signin_recovery_limit"));
    expect(reissue.indexOf(RANK_CHECK)).toBeLessThan(reissue.indexOf("update private.member_password_reissues"));
    expect(reissue.indexOf(RANK_CHECK)).toBeLessThan(reissue.indexOf("insert into private.member_password_reissues"));

    const authorize = latestFunction(AUTHORIZE);
    expect(authorize).toContain(`${RANK_CHECK}p_user_id, private.current_mobile_staff_organization())`);

    const begin = latestFunction(BEGIN);
    expect(begin).toMatch(/\$function\$\s*begin\s+perform private\.lock_case_graph\(/);
    expect(begin.indexOf("for key share of p")).toBeLessThan(begin.indexOf(RANK_CHECK));
    expect(begin.indexOf(RANK_CHECK)).toBeLessThan(begin.indexOf("insert into private.member_mfa_reset_boundaries"));
  });

  it("pins the rank check in the database contract", () => {
    for (const sig of [SIGNIN, REISSUE, AUTHORIZE, BEGIN]) {
      const entry = contract.functions.find((row) => row.sig === sig);
      expect(entry, sig).toBeDefined();
      expect(entry.bodyContains.some((needle) => needle.startsWith(RANK_CHECK)), sig).toBe(true);
    }
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("admin recovery rank guard on a disposable database", () => {
  let client;

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    client = new pg.Client({
      connectionString: process.env.SUPABASE_DB_URL,
      application_name: "admin-recovery-rank-guard-rollback-proof",
    });
    await client.connect();
    await client.query("set statement_timeout = '10s'");
  });

  afterAll(async () => {
    await client?.end();
  });

  async function world() {
    const org = randomUUID();
    const chapter = `ewl1-rank-${org}`;
    await client.query("insert into public.organizations(id,slug,name) values ($1,$2,$3)",
      [org, `ewl1-rank-${org}`, `Example Workers Local 1 ${org}`]);
    await client.query(
      "insert into public.chapters(id,name,slug,region,organization_id,order_index) values ($1,$1,$1,'proof',$2,9931)",
      [chapter, org],
    );
    return { org, chapter };
  }

  // kind: "member", "chapterAdmin" (chapter role only), "orgAdmin" (an
  // organization grant plus the chapter role) or "orgOnlyAdmin" (the
  // organization grant alone).
  async function person(w, kind) {
    const id = randomUUID();
    await client.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, w.chapter]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, id]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [id, w.chapter]);
    if (kind === "orgAdmin" || kind === "orgOnlyAdmin") {
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin')", [w.org, id]);
    }
    if (kind === "orgAdmin" || kind === "chapterAdmin") {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'admin',$2)", [id, w.chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'admin',$2)", [id, w.chapter]);
    }
    await client.query(
      "insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())",
      [randomUUID(), id],
    );
    return id;
  }

  async function actAs(userId, connection = client) {
    const session = randomUUID();
    await connection.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, userId]);
    await connection.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2", session_id: session }),
    ]);
    await connection.query("set local role authenticated");
  }

  async function asOwner() {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
  }

  async function capture(statement, args) {
    await client.query("savepoint cell");
    try {
      const result = await client.query(statement, args);
      await client.query("release savepoint cell");
      return { ok: true, row: result.rows[0], code: "", message: "" };
    } catch (error) {
      await client.query("rollback to savepoint cell");
      return { ok: false, row: null, code: error.code || "", message: error.message || "" };
    }
  }

  const ROUTINES = {
    signin: (target, reason = "lost_inbox") => ["select public.begin_member_signin_recovery($1,$2,$3) as v",
      [target, createHash("sha256").update(`new-${target}@example.invalid`).digest("hex"), reason]],
    reissue: (target) => ["select public.begin_member_password_reissue($1) as v", [target]],
    authorize: (target) => ["select public.authorize_mfa_reset($1) as v", [target]],
    begin: (target) => ["select public.begin_mfa_reset($1) as v", [target]],
  };

  // Every charge or write any of the four routines makes, for one target.
  async function footprint(caller, target) {
    const { rows } = await client.query(
      `select
         (select coalesce(sum(request_count), 0)::int from private.member_signin_recovery_limits
           where scope_key in ('admin:' || $1::uuid::text, 'target:' || $2::uuid::text)) as limits,
         (select count(*)::int from private.member_signin_recoveries where target_user = $2::uuid) as recoveries,
         (select count(*)::int from private.member_password_reissues where target_user = $2::uuid) as reissues,
         (select count(*)::int from private.member_mfa_reset_boundaries where user_id = $2::uuid) as boundaries,
         (select count(*)::int from private.member_session_closing_barriers where user_id = $2::uuid) as barriers`,
      [caller, target],
    );
    return rows[0];
  }

  // One routine, one caller, one target, in its own rolled-back transaction
  // so rate limits from one cell never decide another.
  async function cell(routine, callerKind, targetKind) {
    await client.query("begin");
    try {
      const w = await world();
      const caller = await person(w, callerKind);
      const target = await person(w, targetKind);
      const before = await footprint(caller, target);
      await actAs(caller);
      const [statement, args] = ROUTINES[routine](target);
      const result = await capture(statement, args);
      await asOwner();
      const after = await footprint(caller, target);
      return { ...result, before, after };
    } finally {
      await client.query("rollback");
    }
  }

  it.each([
    ["signin", "reissue", "P0001", "password reissue unavailable"],
    ["reissue", "signin", "22023", "recovery unavailable"],
  ])("serializes %s before %s for two Admins recovering one member (#15196)", async (first, second, code, message) => {
    const other = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await other.connect();
    let fixtures;
    try {
      await client.query("begin");
      const w = await world();
      const a = await person(w, "chapterAdmin");
      const b = await person(w, "chapterAdmin");
      const target = await person(w, "member");
      await client.query("commit");
      fixtures = { ...w, a, b, target };

      for (const [connection, actor] of [[client, a], [other, b]]) {
        await connection.query("begin");
        await connection.query("set local statement_timeout = '10s'");
        await actAs(actor, connection);
      }
      const winner = (await client.query(...ROUTINES[first](target))).rows[0].v;
      expect(winner).toMatchObject({ accepted: true, retry: false });
      // Both paths also take lifecycle locks. Check the target reservation
      // itself, then prove the second RPC was in flight before commit.
      const lock = await other.query(
        "select pg_try_advisory_xact_lock(hashtextextended('member-signin-recovery-target:' || $1, 509)) as acquired",
        [target],
      );
      expect(lock.rows[0].acquired).toBe(false);
      const pending = other.query(...ROUTINES[second](target)).catch((error) => error);
      await expect.poll(async () => (await client.query(
        "select pg_backend_pid() = any(pg_blocking_pids($1)) as blocked", [other.processID],
      )).rows[0].blocked, { timeout: 5000 }).toBe(true);
      await client.query("commit");
      expect(await pending).toMatchObject({ code, message });
      await other.query("rollback");
      expect(await footprint(b, target)).toMatchObject({
        limits: 1, recoveries: Number(first === "signin"), reissues: Number(first === "reissue"),
      });

      // Once the winner ends, the same request from the other Admin succeeds.
      await client.query("begin");
      await actAs(a);
      const fail = first === "signin" ? "fail_member_signin_recovery" : "fail_member_password_reissue";
      await client.query(`select public.${fail}($1, 'auth_mismatch')`, [winner.operationId]);
      await asOwner();
      await actAs(b);
      expect((await client.query(...ROUTINES[second](target))).rows[0].v).toMatchObject({ accepted: true, retry: false });
    } finally {
      await client.query("rollback");
      await other.end();
      if (fixtures) {
        const { a, b, target, chapter, org } = fixtures;
        await client.query("delete from private.member_signin_recovery_limits where scope_key = any($1::text[])",
          [[`admin:${a}`, `admin:${b}`, `target:${target}`]]);
        await client.query("delete from auth.users where id = any($1::uuid[])", [[a, b, target]]);
        await client.query("delete from public.chapters where id = $1", [chapter]);
        await client.query("delete from public.dues_member_subjects where organization_id = $1", [org]);
        await client.query("delete from public.organizations where id = $1", [org]);
      }
    }
  }, 30000);

  it.each([
    { applied: false, typo: false },
    { applied: true, typo: false },
    { applied: false, typo: true },
    { applied: true, typo: true },
  ])("resumes a departed Admin's stale recovery (Auth changed: $applied, unknown typo: $typo)", async ({ applied, typo }) => {
    await client.query("begin");
    try {
      const w = await world();
      const original = await person(w, "chapterAdmin");
      const replacement = await person(w, "chapterAdmin");
      const target = await person(w, "member");
      const [begin, args] = ROUTINES.signin(target);
      const finish = "select public.finalize_member_signin_recovery($1, true) as v";
      const newEmail = `new-${target}@example.invalid`;
      const originalEmail = typo ? `wrong-${target}@example.invalid` : newEmail;
      const originalArgs = [target, createHash("sha256").update(originalEmail).digest("hex"), typo ? "address_retired" : "lost_inbox"];
      await actAs(original);
      const { operationId } = (await client.query(begin, originalArgs)).rows[0].v;
      if (typo) expect(await capture(begin, args)).toMatchObject({ ok: false, code: "22023" });
      await asOwner();
      // The request stopped either before reading Auth or after changing it.
      if (applied) await client.query("update auth.users set email=$2 where id=$1", [target, originalEmail]);
      await client.query("delete from public.member_role_chapters where user_id=$1 and role='admin'", [original]);
      await client.query("delete from public.member_roles where user_id=$1 and role='admin'", [original]);
      await actAs(replacement);
      expect(await capture(begin, args)).toMatchObject({ ok: false, code: "22023" });
      await asOwner();
      await client.query("update private.member_signin_recoveries set updated_at=now()-interval '16 minutes' where id=$1", [operationId]);

      await actAs(original);
      expect(await capture(begin, args)).toMatchObject({ ok: false, code: "42501" });
      await asOwner();
      await actAs(replacement);
      expect(await capture(...ROUTINES.reissue(target))).toMatchObject({ ok: false, code: "P0001" });
      const taken = createHash("sha256").update(`${replacement}@example.invalid`).digest("hex");
      expect(await capture(begin, [target, taken, "lost_inbox"])).toMatchObject({ ok: false, code: "22023" });
      expect((await client.query(begin, args)).rows[0].v).toEqual({ accepted: true, operationId, retry: true, adminRank: "checked" });
      expect(await capture(...ROUTINES.signin(target, "address_retired"))).toMatchObject({ ok: false, code: "22023" });
      expect(await capture(...ROUTINES.reissue(target))).toMatchObject({ ok: false, code: "P0001" });
      if (!applied || typo) {
        expect(await capture(finish, [operationId])).toMatchObject({ ok: false, code: "22023" });
        await asOwner();
        await client.query("update auth.users set email=$2 where id=$1", [target, newEmail]);
        await actAs(replacement);
      }
      expect((await client.query(finish, [operationId])).rows[0].v).toMatchObject({ completed: true, operationId });
      expect((await client.query(...ROUTINES.reissue(target))).rows[0].v).toMatchObject({ accepted: true, retry: false });
    } finally {
      await client.query("rollback");
    }
  });

  it("refuses a chapter Admin on an organization-wide Admin in every routine, before any charge or write", async () => {
    for (const targetKind of ["orgAdmin", "orgOnlyAdmin"]) {
      for (const routine of Object.keys(ROUTINES)) {
        const result = await cell(routine, "chapterAdmin", targetKind);
        expect(result, `${routine} chapterAdmin -> ${targetKind}`).toMatchObject({ ok: false, code: "42501" });
        expect(result.after, `${routine} chapterAdmin -> ${targetKind}`).toEqual(result.before);
      }
    }
  });

  it("still lets an organization-wide Admin reach a chapter Admin and a member, and a chapter Admin reach a member", async () => {
    for (const [callerKind, targetKind] of [["orgAdmin", "chapterAdmin"], ["orgAdmin", "member"], ["chapterAdmin", "member"]]) {
      for (const routine of Object.keys(ROUTINES)) {
        const result = await cell(routine, callerKind, targetKind);
        expect(result, `${routine} ${callerKind} -> ${targetKind}`).toMatchObject({ ok: true });
      }
    }
  });

  it("refuses equal rank: neither a chapter Admin nor an organization-wide Admin reaches a peer", async () => {
    // This edition asks for a strictly higher rank (20261125120100).
    for (const kind of ["chapterAdmin", "orgAdmin"]) {
      for (const routine of Object.keys(ROUTINES)) {
        const result = await cell(routine, kind, kind);
        expect(result, `${routine} ${kind} -> ${kind}`).toMatchObject({ ok: false, code: "42501" });
        expect(result.message).toMatch(/^(admin rank insufficient|recovery unavailable|password reissue unavailable)$/);
      }
    }
  });

  it("ranks by the organization: an organization grant elsewhere does not outrank a chapter Admin here", async () => {
    await client.query("begin");
    try {
      const w = await world();
      const other = await world();
      const caller = await person(w, "chapterAdmin");
      const target = await person(w, "member");
      await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [other.org, target]);
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin')", [other.org, target]);
      const { rows } = await client.query(
        `select private.admin_recovery_rank($1,$3) as caller_rank, private.admin_recovery_rank($2,$3) as target_rank,
                private.admin_recovery_rank($2,$4) as target_rank_elsewhere,
                private.admin_recovery_reaches($1,$2,$3) as reaches, private.admin_recovery_reaches($1,$2,null) as reaches_no_org`,
        [caller, target, w.org, other.org],
      );
      expect(rows[0]).toEqual({ caller_rank: 1, target_rank: 0, target_rank_elsewhere: 2, reaches: true, reaches_no_org: false });
    } finally {
      await client.query("rollback");
    }
  });

  it("keeps the two helpers private to their owner", async () => {
    const { rows } = await client.query(
      `select p.proname, r.rolname, pg_catalog.has_function_privilege(r.rolname, p.oid, 'execute') as can
         from pg_catalog.pg_proc p
         join pg_catalog.pg_namespace n on n.oid = p.pronamespace and n.nspname = 'private'
         cross join (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
        where p.proname in ('admin_recovery_rank', 'admin_recovery_reaches')`,
    );
    expect(rows).toHaveLength(6);
    expect(rows.filter((row) => row.can)).toEqual([]);
  });
});

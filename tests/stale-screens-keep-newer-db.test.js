// @vitest-environment node
//
// #15535 and #15526: a screen that still shows older rows must not replace
// something newer. A repeat setup request leaves an approved chapter connection
// approved, and a pattern review that names the review the person saw is refused
// when another one is stored.
//
// Disposable database only: two sessions and PostgREST need committed rows, so
// the fictional organizations are committed and removed afterwards.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl, assertDisposableStorageStatus } from "../scripts/run-required-db-proofs.mjs";
import { filesAfterCaseWords, findMigrationName, loadMigrationSql, stripComments } from "./helpers/migration.js";

const NAME = "stale_screens_keep_newer_connection_and_pattern_review";
const SETUP = "public.request_chapter_connection_setup(text,text)";
const FOUR = "public.casework_review_retaliation_pattern(uuid,text,text,text)";
const FIVE = "public.casework_review_retaliation_pattern(uuid,text,text,text,timestamptz)";
const LAYOUT = "public.get_pulse_layout(text,text)";
const migration = loadMigrationSql(NAME);
// Named in full: the CI proof list finds a proof's files by their written paths.
const rollback = readFileSync("supabase/rollback/20261221024000_stale_screens_keep_newer_connection_and_pattern_review.sql", "utf8");

describe("stale screens keep newer rows (migration)", () => {
  it("leaves the four-argument review alone and gives the new argument no default", () => {
    const code = stripComments(migration);
    const reviews = code.match(/create (?:or replace )?function public\.casework_review_retaliation_pattern\([^)]*\)/gi);
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatch(/p_expected_reviewed_at timestamptz\s*\)$/);
    expect(reviews[0]).not.toMatch(/default/i);
    expect(code).not.toMatch(/drop function/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("stale screens keep newer rows on a disposable database", () => {
  const f = { org: randomUUID(), foreignOrg: randomUUID(), people: {} };
  f.chapter = `stale-${f.org}`;
  f.foreign = `stale-${f.foreignOrg}`;
  let admin, first, second;

  const connect = async (name) => {
    const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
    await client.connect();
    await client.query("set statement_timeout = '30s'");
    return client;
  };
  const start = async (client, claims) => {
    await client.query("begin");
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)]);
    await client.query(`set local role ${claims.role}`);
  };
  const as = (name) => ({ sub: f.people[name].id, session_id: f.people[name].session, role: "authenticated", aal: "aal2" });
  const service = { role: "service_role" };
  const settled = (promise) => promise.then((result) => ({ value: Object.values(result.rows[0])[0] }), (error) => ({ code: error.code, detail: error.detail, message: error.message }));
  // One committed request, as PostgREST runs it.
  const once = async (client, claims, sql, args) => {
    await start(client, claims);
    const result = await settled(client.query(sql, args));
    await client.query(result.code ? "rollback" : "commit");
    return result;
  };
  // The second session must really be waiting, or the order proves nothing.
  const waiting = async (client) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const { rows } = await admin.query("select wait_event_type = 'Lock' as w from pg_stat_activity where pid=$1", [client.processID]);
      if (rows[0]?.w === true) return true;
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    return false;
  };
  const OLD = "select to_jsonb(public.casework_review_retaliation_pattern($1,$2,$3,$4)) as v";
  const NEW = "select to_jsonb(public.casework_review_retaliation_pattern($1,$2,$3,$4,$5::timestamptz)) as v";
  const REQUEST = "select public.request_chapter_connection_setup($1,$2) as v";
  const connection = async (capability, client = admin) => (await client.query(
    "select to_jsonb(c) as row from public.chapter_connection_readiness c where chapter_id=$1 and capability=$2", [f.chapter, capability])).rows[0]?.row;
  // Everything a pattern review writes: the row, its notes, audit and history.
  const stored = async (id) => (await admin.query(`select to_jsonb(p) as row,
      (select count(*)::int from public.casework_retaliation_pattern_notes n where n.pattern_id = p.id) as notes,
      (select count(*)::int from public.casework_audit_events e where e.entity_id = p.id and e.event_type = 'pattern_reviewed') as audits,
      (select count(*)::int from private.casework_record_versions v where v.organization_id = p.organization_id) as versions
    from public.casework_retaliation_patterns p where p.id = $1`, [id])).rows[0];
  // Only the scanner may insert a pattern (its label is an encrypted field), so
  // the fixture writes one with triggers off.
  const pattern = async (organization, chapter) => {
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    const { rows } = await admin.query("insert into public.casework_retaliation_patterns(organization_id,chapter_id,fingerprint,subject_label,report_count) values($1,$2,$3,'Fictional pattern',2) returning id",
      [organization, chapter, `fixture-${randomUUID()}`]);
    await admin.query("commit");
    return rows[0].id;
  };
  const join = async (id, organization, chapter, role) => {
    await admin.query("update public.member_profiles set chapter_id=$2,full_name='Fictional person' where id=$1", [id, chapter]);
    await admin.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [organization, id]);
    await admin.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
    if (role) {
      await admin.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [id, role, chapter]);
      await admin.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [id, role, chapter]);
    }
  };

  beforeAll(async () => {
    admin = await connect("stale-screens-admin");
    first = await connect("stale-screens-first");
    second = await connect("stale-screens-second");
    await admin.query("begin");
    await admin.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Harbor Fictional Union'),($2::uuid,$2::text,'Ridge Fictional Union')", [f.org, f.foreignOrg]);
    await admin.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9793),($3,$3,$3,$4,9794)", [f.chapter, f.org, f.foreign, f.foreignOrg]);
    for (const [name, role] of [["ana", "coordinator"], ["ben", "coordinator"], ["admin", "admin"], ["member", null]]) {
      const id = randomUUID(), session = randomUUID();
      f.people[name] = { id, session };
      await admin.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
      await admin.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
      await admin.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
      await join(id, f.org, f.chapter, role);
    }
    await admin.query("commit");
    f.foreignPattern = await pattern(f.foreignOrg, f.foreign);
  }, 60_000);

  // Other proofs share this database, so nothing may stay behind. Audit and
  // history rows are append-only on purpose; a fixture has none to keep.
  afterAll(async () => {
    for (const client of [first, second]) {
      await client?.query("rollback").catch(() => {});
      await client?.end();
    }
    if (admin) {
      await admin.query("rollback").catch(() => {});
      const orgs = [f.org, f.foreignOrg], chapters = [f.chapter, f.foreign], users = Object.values(f.people).map(({ id }) => id);
      await admin.query("begin");
      await admin.query("set local session_replication_role = replica");
      const { rows } = await admin.query(`select format('%I.%I', n.nspname, c.relname) as name, a.attname as key
        from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public','private') and c.relkind in ('r','p') and not c.relispartition and a.attnum > 0 and not a.attisdropped
          and ((a.attname in ('organization_id','user_id') and a.atttypid = 'uuid'::regtype) or (a.attname = 'chapter_id' and a.atttypid = 'text'::regtype))`);
      const values = { organization_id: [orgs, "uuid"], user_id: [users, "uuid"], chapter_id: [chapters, "text"] };
      for (const { name, key } of rows) await admin.query(`delete from ${name} where ${key} = any($1::${values[key][1]}[])`, [values[key][0]]);
      await admin.query("delete from public.member_profiles where id = any($1::uuid[])", [users]);
      await admin.query("delete from public.chapters where id = any($1::text[])", [chapters]);
      await admin.query("delete from public.organizations where id = any($1::uuid[])", [orgs]);
      await admin.query("commit");
      await admin.query("delete from auth.users where id = any($1::uuid[])", [users]);
      await admin.end();
    }
  }, 120_000);

  it.each(["none", "unset", "configuring", "disabled", "error", "active"])("a setup request against a %s connection", async (status) => {
    await admin.query("begin");
    try {
      if (status !== "none") {
        await admin.query(`insert into public.chapter_connection_readiness(chapter_id,capability,status,provider_label,public_message,requested_by,verified_by,verified_at,updated_at)
          values($1,'cba',$2,'Harbor provider','Checked by an Admin',$3,$4,case when $2='active' then now() - interval '2 days' end,now() - interval '1 day')`,
          [f.chapter, status, f.people.ana.id, status === "active" ? f.people.ben.id : null]);
      }
      const before = await connection("cba");
      await admin.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(as("admin"))]);
      await admin.query("set local role authenticated");
      const answer = (await admin.query(REQUEST, ["cba", " Older screen "])).rows[0].v;
      await admin.query("reset role");
      const after = await connection("cba");
      expect(answer).toEqual(after);
      if (status === "active") {
        expect(before.verified_at).toBeTruthy();
        expect(after).toEqual(before);
      } else {
        expect(after).toMatchObject({ status: "configuring", provider_label: "Older screen", requested_by: f.people.admin.id, verified_at: null,
          public_message: "Setup requested. An operator must verify the chapter-owned provider before activation." });
      }
    } finally {
      await admin.query("rollback");
    }
  }, 60_000);

  it("keeps an approval that commits while the setup request is waiting", async () => {
    expect((await once(first, as("admin"), REQUEST, ["sms", "Harbor texts"])).value.status).toBe("configuring");
    await start(second, service);
    await second.query("select public.verify_chapter_connection_setup($1,'sms','active','Approved',$2)", [f.chapter, f.people.admin.id]);
    const late = once(first, as("admin"), REQUEST, ["sms", "Older screen"]);
    expect(await waiting(first), "the request waits for the approval").toBe(true);
    await second.query("commit");
    const approved = await connection("sms");
    expect(approved).toMatchObject({ status: "active", provider_label: "Harbor texts", public_message: "Approved" });
    expect(await late).toEqual({ value: approved });
    expect(await connection("sms")).toEqual(approved);
  }, 60_000);

  it("refuses the second of two people who read the same review, and writes nothing", async () => {
    const id = await pattern(f.org, f.chapter);
    const seen = (await stored(id)).row.reviewed_at;
    expect(seen).toBeNull();
    // Both hold the same read; Ana's save is still open when Ben sends his.
    await start(first, as("ana"));
    const ana = (await first.query(NEW, [id, "substantiated", "Two reports agree.", "Called both members.", seen])).rows[0].v;
    const late = once(second, as("ben"), NEW, [id, "dismissed", "Older reading.", "Lost note", seen]);
    expect(await waiting(second), "the second save waits for the first").toBe(true);
    await first.query("commit");
    const saved = await stored(id);
    expect(await late).toEqual({ code: "PT409", detail: "pattern_review_changed", message: "someone else has changed this since" });
    expect(saved.row).toMatchObject({ status: "substantiated", disposition: "Two reports agree.", reviewed_by: f.people.ana.id, reviewed_at: ana.reviewed_at });
    expect(saved).toMatchObject({ notes: 1, audits: 1 });
    expect(await stored(id)).toEqual(saved);
    // After the first is committed the answer is the same, and a stale save
    // never succeeds by carrying some other time.
    for (const stale of [null, "2020-01-01T00:00:00Z", new Date(new Date(ana.reviewed_at).getTime() - 1).toISOString()]) {
      expect(await once(second, as("ben"), NEW, [id, "dismissed", "Older reading.", "Lost note", stale])).toMatchObject({ code: "PT409", detail: "pattern_review_changed" });
    }
    expect(await stored(id)).toEqual(saved);
    // Having seen Ana's review, Ben may replace it.
    const ben = await once(second, as("ben"), NEW, [id, "investigating", "A third report came in.", null, ana.reviewed_at]);
    expect(ben.value).toMatchObject({ status: "investigating", disposition: "A third report came in.", reviewed_by: f.people.ben.id });
    expect(await stored(id)).toMatchObject({ row: ben.value, notes: 1, audits: 2 });
  }, 60_000);

  it("still saves for an app version that sends no review", async () => {
    const id = await pattern(f.org, f.chapter);
    await once(first, as("ana"), OLD, [id, "substantiated", "Two reports agree.", null]);
    const old = await once(second, as("ben"), OLD, [id, "dismissed", "Later look.", "Kept note"]);
    expect(old.value).toMatchObject({ status: "dismissed", disposition: "Later look.", reviewed_by: f.people.ben.id });
    expect(await stored(id)).toMatchObject({ row: old.value, notes: 1, audits: 2 });
  }, 60_000);

  it("refuses a missing pattern and another organization's in the same words, with either call", async () => {
    const own = await pattern(f.org, f.chapter);
    // A held foreign row must not make the caller wait.
    await second.query("begin");
    await second.query("select 1 from public.casework_retaliation_patterns where id=$1 for update", [f.foreignPattern]);
    try {
      for (const name of ["ana", "admin", "member"]) {
        const expected = { code: "P0002", detail: undefined, message: "pattern not found" };
        expect(await once(first, as(name), OLD, [randomUUID(), "dismissed", null, null])).toEqual(expected);
        for (const id of [randomUUID(), f.foreignPattern]) {
          for (const seen of [null, "2020-01-01T00:00:00Z"]) expect(await once(first, as(name), NEW, [id, "dismissed", null, null, seen]), name).toEqual(expected);
        }
      }
      // Someone who may not review learns nothing about their own chapter's either.
      expect(await once(first, as("member"), NEW, [own, "dismissed", null, null, "2020-01-01T00:00:00Z"])).toMatchObject({ code: "P0002", message: "pattern not found" });
      expect(await once(first, as("ana"), NEW, [own, "closed", null, null, null])).toMatchObject({ code: "22023", message: "invalid pattern status" });
      expect(await once(first, { ...as("ana"), aal: "aal1" }, NEW, [own, "dismissed", null, null, null])).toMatchObject({ code: "42501", message: "mfa required" });
    } finally {
      await second.query("rollback");
    }
  }, 60_000);

  it("rolls back to the earlier functions and applies again, under the hosted runner's empty search path", async () => {
    // As the hosted runner sends a file: without its own begin and commit, and
    // with nothing on the search path.
    const run = async (sql) => {
      await admin.query("set local search_path = ''");
      await admin.query(sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, ""));
      await admin.query("set local search_path = pg_catalog");
    };
    const shape = async () => (await admin.query(`select p.oid::regprocedure::text as sig, pg_get_functiondef(p.oid) as def, md5(p.prosrc) as source, p.proacl::text as acl, p.proowner::regrole::text as owner
      from pg_catalog.pg_proc p where p.oid in (to_regprocedure($1), to_regprocedure($2), to_regprocedure($3), to_regprocedure($4)) order by 1`, [SETUP, FOUR, FIVE, LAYOUT])).rows;
    const reviewed = Object.fromEntries([...migration.matchAll(/\('(public\.[^']+)', '([0-9a-f]{32})'\)/g)].map(([, sig, source]) => [sig, source]));
    await admin.query("begin");
    try {
      await admin.query("set local search_path = pg_catalog");
      const installed = await shape();
      expect(installed).toHaveLength(4);
      // #16131 replaces the pattern review on top of this file: off before it, back after it.
      const later = findMigrationName("case_words_and_changes_ask_who_can_open_the_case");
      // What stands on #16131 goes off before it, newest first, and comes back after it.
      for (const name of [...filesAfterCaseWords()].reverse()) await run(readFileSync(`supabase/rollback/${name}`, "utf8"));
      await run(readFileSync(`supabase/rollback/${later}`, "utf8"));
      await run(rollback);
      const earlier = await shape();
      expect(earlier).toHaveLength(3);
      // Each keeps the grants it had.
      expect(earlier.map(({ acl, owner }) => ({ acl, owner }))).toEqual(earlier.map(({ sig }) => installed.find((row) => row.sig === sig)).map(({ acl, owner }) => ({ acl, owner })));
      for (const sig of [SETUP, FOUR, LAYOUT]) {
        const { rows: [row] } = await admin.query("select md5(prosrc) as source from pg_proc where oid = to_regprocedure($1)", [sig]);
        expect(row.source, sig).toBe(reviewed[sig]);
      }
      await run(migration);
      await run(readFileSync(`supabase/migrations/${later}`, "utf8"));
      for (const name of filesAfterCaseWords()) await run(readFileSync(`supabase/migrations/${name}`, "utf8"));
      expect(await shape()).toEqual(installed);
    } finally {
      await admin.query("rollback");
    }
  }, 60_000);

  // PostgREST picks a function by the argument names a client sends.
  it("answers both the old and the new call over HTTP", async () => {
    const connectionString = process.env.SUPABASE_DB_URL;
    const status = assertDisposableStorageStatus(JSON.parse(readFileSync(process.env.PRIVATE_FILE_STORAGE_STATUS_FILE, "utf8")), connectionString);
    const options = { auth: { persistSession: false, autoRefreshToken: false } };
    const email = `stale-${randomUUID()}@example.invalid`, password = `Synthetic!${randomUUID()}`;
    const created = await createClient(status.API_URL, status.SERVICE_ROLE_KEY, options).auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error) throw created.error;
    f.people.http = { id: created.data.user.id };
    await join(f.people.http.id, f.org, f.chapter, "coordinator");
    // A password session is enough in this organization; the MFA refusal is above.
    await admin.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,false)", [f.org]);
    const caller = createClient(status.API_URL, status.ANON_KEY, options);
    const session = await caller.auth.signInWithPassword({ email, password });
    if (session.error) throw session.error;
    const id = await pattern(f.org, f.chapter);
    const old = { p_pattern_id: id, p_status: "investigating", p_disposition: "First look.", p_note: null };
    const saved = await caller.rpc("casework_review_retaliation_pattern", old);
    expect(saved.error).toBeNull();
    expect(saved.data).toMatchObject({ id, status: "investigating" });
    const stale = await caller.rpc("casework_review_retaliation_pattern", { ...old, p_status: "dismissed", p_expected_reviewed_at: null });
    expect(stale.status).toBe(409);
    expect(stale.error).toMatchObject({ code: "PT409", details: "pattern_review_changed" });
    // The time goes back exactly as the read returned it.
    const read = await caller.from("casework_retaliation_patterns").select("reviewed_at").eq("id", id).single();
    const fresh = await caller.rpc("casework_review_retaliation_pattern", { ...old, p_status: "dismissed", p_expected_reviewed_at: read.data.reviewed_at });
    expect(fresh.error).toBeNull();
    expect(fresh.data).toMatchObject({ id, status: "dismissed" });
  }, 60_000);
});

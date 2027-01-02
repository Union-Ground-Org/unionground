// @vitest-environment node
// #15889: a notice that a Regional rep posts to a region says so to its readers,
// "Regional rep · <region>", and the list of posted notices names the group each
// one went to. Everybody else's notices keep their sender.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, loadMigrationSql } from "./helpers/migration.js";

const NAME = "counted_chapter_form_case_type_and_regional_notice";
const FUNCTIONS = ["public.publish_group_notice", "public.list_manageable_member_broadcasts"];
const GUIDE = JSON.stringify({ version: 1, title: "Choose a meeting time", start: "Read the meeting options", finish: "Bring your preference", steps: [{ type: "action", label: "Check your shift" }] });

it("replaces the two functions behind their reviewed bodies, in one hosted-safe transaction", () => {
  const migration = loadMigrationSql(NAME);
  expect(sourceTransactionProblem(migration)).toBeNull();
  for (const sql of [migration, readFileSync(new URL(`../supabase/rollback/${findMigrationName(NAME)}`, import.meta.url), "utf8")]) {
    expect([...sql.matchAll(/^create (?:or replace )?function ([\w.]+)/gim)].map((match) => match[1])).toEqual(expect.arrayContaining(FUNCTIONS));
    for (const name of FUNCTIONS) expect(sql).toContain(`('${name}(`);
    expect(sql).toContain("set local search_path = pg_catalog;");
    expect(sql).not.toMatch(/^(?:grant|revoke|create table|alter table|create policy|insert)\b/im);
  }
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("A regional notice names its region, on an owned disposable database", () => {
  let db, org, root, north, south, chapter, otherChapter, admin, rep, both, reader, outsider;
  const sessions = new Map();
  async function fixture(sql, values = []) {
    await db.query("set local session_replication_role = replica");
    try { return await db.query(sql, values); }
    finally { await db.query("set local session_replication_role = origin"); }
  }
  async function as(user, sql, values = []) {
    await db.query("savepoint request");
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: "authenticated", aal: "aal2", session_id: sessions.get(user) })]);
      await db.query("set local role authenticated");
      const result = await db.query(sql, values);
      await db.query("reset role"); await db.query("release savepoint request");
      return { code: "", value: result.rows[0]?.v, rows: result.rows };
    } catch (error) {
      await db.query("rollback to savepoint request"); await db.query("reset role");
      return { code: error.code, message: error.message };
    }
  }
  async function person(home) {
    const id = randomUUID(), session = randomUUID();
    await db.query("insert into auth.users(id,email) values ($1::uuid,$1::text||'@example.invalid')", [id]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, home]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, id]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values ($1,$2,'active',true,now()) on conflict(user_id,chapter_id) do update set status='active'", [id, home]);
    sessions.set(id, session);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
    return id;
  }
  const publish = async (user, group, key = null) => {
    const posted = await as(user, "select public.publish_group_notice($1,'Fictional regional notice','Fictional notice body.','en',$2) v", [group, key]);
    expect(posted.code, posted.message).toBe("");
    return posted.value.broadcastId;
  };
  const seen = async (user, id) => (await as(user, "select sender from public.member_broadcasts where id=$1", [id])).rows;
  const listed = async (user, id, archived = false) => (await as(user, "select public.list_manageable_member_broadcasts($1,50,null,null) v", [archived])).value.notices.find((notice) => notice.id === id);

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "regional-notice-names-region-proof" });
    await db.connect(); await db.query("begin"); await db.query("set local statement_timeout='30s'");
    [org, root, north, south] = Array.from({ length: 4 }, () => randomUUID());
    chapter = `rnn-north-${org}`; otherChapter = `rnn-south-${org}`;
    await fixture("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional notice name proof')", [org, `rnn-${org}`]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values ($1,'Fictional North chapter',$1,189201,$3),($2,'Fictional South chapter',$2,189202,$3)", [chapter, otherChapter, org]);
    await fixture("insert into private.organization_groups(id,organization_id,parent_id,name,kind,chapter_id) values ($2,$1,null,'Union','union',null),($3,$1,$2,'North Shore, all shifts','region',null),($4,$1,$2,'South','region',null),($5,$1,$3,'North town','chapter',$7),($6,$1,$4,'South town','chapter',$8)",
      [org, root, north, south, randomUUID(), randomUUID(), chapter, otherChapter]);
    admin = await person(chapter); rep = await person(chapter); both = await person(chapter); reader = await person(chapter); outsider = await person(otherChapter);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2),($1,$3,'admin',$2)", [org, admin, both]);
    for (const user of [rep, both]) {
      for (const [sql, values] of [["select public.set_member_organization_role($1,'regional_rep',true) v", [user]], ["select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,true) v", [org, user, north]]]) {
        const given = await as(admin, sql, values);
        expect(given.code, given.message).toBe("");
      }
    }
  }, 60000);
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("reads as the Regional rep's, with the region, for a member of the region and nobody outside it", async () => {
    const id = await publish(rep, north);
    expect(await seen(reader, id)).toEqual([{ sender: "Regional rep · North Shore, all shifts" }]);
    expect(await seen(outsider, id)).toEqual([]);
  });

  it("keeps the sender of an Admin, also one who is a Regional rep of that region", async () => {
    for (const user of [admin, both]) expect(await seen(reader, await publish(user, north))).toEqual([{ sender: "Union officers" }]);
  });

  it("says the same through the decision-guide writer, and once for a repeated press", async () => {
    const guided = await as(rep, "select public.publish_notice_with_decision_guide('Fictional guided notice','Fictional guided body.','en','group',null,null,null,$1,$2::jsonb,$3) v", [north, GUIDE, randomUUID()]);
    expect(guided.code, guided.message).toBe("");
    expect(await seen(reader, guided.value.broadcastId)).toEqual([{ sender: "Regional rep · North Shore, all shifts" }]);
    const key = randomUUID();
    expect(await publish(rep, north, key)).toBe(await publish(rep, north, key));
  });

  it("names the group on the list of posted notices, by its name now, active and archived, and no group for a chapter notice", async () => {
    const id = await publish(admin, south);
    expect(await listed(admin, id)).toMatchObject({ audience: "organization", audienceName: "South" });
    await fixture("update private.organization_groups set name='South Coast' where id=$1", [south]);
    expect(await listed(admin, id)).toMatchObject({ audienceName: "South Coast" });
    expect((await as(admin, "select public.retract_member_broadcast($1) v", [id])).value).toMatchObject({ retracted: true });
    expect(await listed(admin, id, true)).toMatchObject({ audienceName: "South Coast" });
    const plain = await as(admin, "select public.publish_member_broadcast('Fictional chapter notice','Fictional body.','en','organization',null) v");
    expect(plain.code, plain.message).toBe("");
    expect(await listed(admin, plain.value.broadcastId)).toMatchObject({ audience: "organization", audienceName: null });
    expect(await listed(rep, id)).toBeUndefined();
  });
});

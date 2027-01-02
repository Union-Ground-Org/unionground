// @vitest-environment node
//
// REQ-UG-ROSTER-IMPORT-SERVER-LOOKUP-OF-A-BATCH-BY-ITS-KEY-20261130 (#11103)
//
// public.get_member_operations_import_batch_for_key lets the Imports screen
// settle a lost or id-less stage reply: for the caller's selected organization
// and one stage idempotency key it returns the batch that key created (id,
// state, row count, created time), 'missing' when that batch is gone, or null.
//
// The offline half pins the migration text and the db-contract entry. The
// live half (disposable loopback only) stages through the real RPC as two
// MFA-verified admins of two organizations and reads each key back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const signature = "public.get_member_operations_import_batch_for_key(uuid)";
const contractSig = "public.get_member_operations_import_batch_for_key(p_idempotency_key uuid)";
const migration = "membership_entry_and_recovery";
const sql = stripComments(loadMigrationSql(migration));
const squash = (text) => text.replace(/\s+/g, " ").trim();
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("member import batch lookup migration", () => {
  it("is one bounded transaction after the discard audit migration", () => {
    const name = findMigrationName(migration);
    expect(name).toMatch(/^\d{14}_membership_entry_and_recovery\.sql$/u);
    expect(name > "20260925550000_member_import_discard_tenant_audit.sql").toBe(true);
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
  });

  it("reads only the selected organization's stage receipt and batch, and writes nothing", () => {
    const body = squash(fnBody(sql, "public.get_member_operations_import_batch_for_key"));
    expect(body).toContain("org uuid := private.require_member_operations_admin();");
    expect(body).toContain("where stored.organization_id = org and stored.operation = 'stage_member_operations_import' and stored.idempotency_key = p_idempotency_key;");
    expect(body).toContain("where batch.organization_id = org and batch.id = (receipt ->> 'id')::uuid;");
    expect(body).toContain("'state', 'missing'");
    expect(body).not.toMatch(/\b(insert|update|delete)\b|normalized_data|filename|mapping/);
    expect(squash(sql)).toContain("grant execute on function public.get_member_operations_import_batch_for_key(uuid) to authenticated;");
  });

  it("pins the function in the database contract", () => {
    const entry = contract.functions.find((row) => row.sig === contractSig);
    expect(entry).toMatchObject({ secdef: true, volatility: "s", exec: "authenticated" });
    expect(entry.bodyContains).toEqual(expect.arrayContaining(["org uuid := private.require_member_operations_admin()", "batch.organization_id = org"]));
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("looking up an import batch by its stage key on the migrated database", () => {
  let client;
  const id = Object.fromEntries([
    "admin", "adminSession", "org", "otherAdmin", "otherSession", "otherOrg", "member", "memberSession",
    "key", "otherKey", "unknownKey", "discardKey",
  ].map((key) => [key, randomUUID()]));

  const as = async (user, session, query, params) => {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ role: "authenticated", sub: user, session_id: session, aal: "aal2" }),
    ]);
    await client.query("set local role authenticated");
    try {
      return (await client.query(query, params)).rows[0].out;
    } finally {
      await client.query("reset role").catch(() => {});
    }
  };
  const stage = (user, session, key) => as(user, session,
    "select public.stage_member_operations_import('member','synthetic.csv [1-2]','{\"email\":\"email\"}'::jsonb,'[{\"email\":\"one@example.invalid\"},{\"email\":\"two@example.invalid\"}]'::jsonb,$1) as out", [key]);
  const lookup = (user, session, key) => as(user, session, "select public.get_member_operations_import_batch_for_key($1) as out", [key]);

  async function admin(user, session, org, slug, isAdmin = true) {
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{\"full_name\":\"Synthetic Admin\"}')", [user, `${user}@example.invalid`]);
    await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
    await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic lookup factor','totp','verified',now(),now())", [randomUUID(), user]);
    const chapter = `milk-${slug}`;
    const known = await client.query("select 1 from public.organizations where id=$1", [org]);
    if (!known.rowCount) {
      await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [org, `milk-${slug}`, user]);
      await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9952)", [chapter, org]);
      await client.query("insert into public.chapter_workstreams(chapter_id,name,created_by) values($1,'General',$2)", [chapter, user]);
      await client.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true) on conflict do nothing", [org]);
    }
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapter]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapter]);
    if (isAdmin) await client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2)", [org, user]);
  }

  beforeAll(async () => {
    client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "member-import-batch-lookup-proof",
    });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '60s'");
    await client.query("set local lock_timeout = '15s'");
    await admin(id.admin, id.adminSession, id.org, id.org.slice(0, 8));
    await admin(id.member, id.memberSession, id.org, id.org.slice(0, 8), false);
    await admin(id.otherAdmin, id.otherSession, id.otherOrg, id.otherOrg.slice(0, 8));
  }, 120000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("is executable by authenticated only, as a stable definer with an empty search path", async () => {
    for (const [role, allowed] of [["authenticated", true], ["anon", false], ["service_role", false]]) {
      const { rows: [acl] } = await client.query("select has_function_privilege($1, $2, 'execute') as allowed", [role, signature]);
      expect(acl.allowed, role).toBe(allowed);
    }
    const { rows: [definition] } = await client.query(
      "select prosecdef, provolatile, proconfig, md5(prosrc) as digest from pg_proc where oid = $1::regprocedure",
      [signature],
    );
    expect(definition).toMatchObject({ prosecdef: true, provolatile: "s", proconfig: ['search_path=""'] });
    expect(definition.digest).toBe(contract.functions.find(({ sig }) => sig === contractSig).sourceMd5);
  });

  it("returns the batch a key created for the caller's organization", async () => {
    const staged = await stage(id.admin, id.adminSession, id.key);
    const found = await lookup(id.admin, id.adminSession, id.key);
    expect(found).toMatchObject({ id: staged.id, state: "uploaded", rowCount: 2 });
    expect(Date.parse(found.createdAt)).not.toBeNaN();
    expect(Object.keys(found).sort()).toEqual(["createdAt", "id", "rowCount", "state"]);
  });

  it("returns null for a key the server never kept", async () => {
    expect(await lookup(id.admin, id.adminSession, id.unknownKey)).toBeNull();
  });

  it("never returns another organization's batch", async () => {
    const theirs = await stage(id.otherAdmin, id.otherSession, id.otherKey);
    expect(await lookup(id.otherAdmin, id.otherSession, id.otherKey)).toMatchObject({ id: theirs.id });
    expect(await lookup(id.admin, id.adminSession, id.otherKey)).toBeNull();
  });

  it("reports a discarded batch as discarded, and a deleted one as missing", async () => {
    const staged = await lookup(id.admin, id.adminSession, id.key);
    await as(id.admin, id.adminSession, "select public.discard_member_operations_import($1,$2) as out", [staged.id, id.discardKey]);
    expect(await lookup(id.admin, id.adminSession, id.key)).toMatchObject({ id: staged.id, state: "discarded" });
    await client.query("savepoint gone");
    await client.query("delete from public.organization_import_batches where id=$1", [staged.id]);
    expect(await lookup(id.admin, id.adminSession, id.key)).toEqual({ id: staged.id, state: "missing" });
    await client.query("rollback to savepoint gone");
  });

  it("refuses a member who is not an admin, and a missing key", async () => {
    await client.query("savepoint refused");
    await expect(lookup(id.member, id.memberSession, id.key)).rejects.toMatchObject({ code: "42501" });
    await client.query("rollback to savepoint refused");
    await client.query("savepoint nokey");
    await expect(lookup(id.admin, id.adminSession, null)).rejects.toMatchObject({ code: "22023" });
    await client.query("rollback to savepoint nokey");
  });
});

// @vitest-environment node
//
// BUG-UNIONGROUND-CASEWORK-WRITES-SAY-NOT-SAVED-AND-DUPLICATE-ON-RETRY-20261225
// (#15900): The six Case tools append RPCs (casework_create_deadline,
// create_my_case_reminder, casework_create_alert,
// casework_log_management_behavior, casework_add_management_addendum,
// casework_link_cases) each have a keyed overload taking p_operation_id uuid.
//
// Proves on a disposable database:
// 1. Same key + same content + same person returns the first saved row and
//    writes no second row, audit event, version record, or management person.
// 2. Concurrent retries with the same key serialize and return the same row.
// 3. Same key with other content, another case/entry, or from another
//    authorized person is refused (22023) without returning the first row.
// 4. Null key is refused (22023); unauthorized callers get the exact same
//    access refusal for an existing key, an unused key, and null.
// 5. A new key with the same content saves a distinct row, and the keyless
//    forms continue working for older builds.
// 6. An Advisor who may read the case but not change it is refused by the keyed
//    forms as by the keyless ones (#16125).
// 7. The undo of the whole file, the President review functions of #16420
//    included, takes the columns and the keyed forms away again, a second apply
//    leaves the same schema, and both refuse over any other version.
// 8. The fingerprint of a demo case (private.demo_seed_case_graph_digest) stays the
//    same over this file and its undo while nobody changes the case, and still
//    tells a new, changed or removed row in each of the six tables. The learning
//    period's own hash is proven in learning-period-case-workflow-db.test.js.
// 9. A deadline or reminder sent again is compared with what was entered, not with the
//    row as an extension or a snooze left it (#16739), and the case history's answer
//    names no key.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { filesStandingOn, findMigrationName, loadMigrationSql } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

const SLUG = "president_reviews_and_casework_retry_keys";
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const undoOf = (name) => inTransaction(readFileSync(new URL(`../supabase/rollback/${name}`, import.meta.url), "utf8"));
// Newer files that replaced one of its functions: its undo refuses beneath them, so
// they go off before it, newest first, and on again after it.
const ABOVE = filesStandingOn(findMigrationName(SLUG));

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("casework append writes keep their keys on a disposable database (#15900)", () => {
  const ids = Object.fromEntries(
    ["org", "otherOrg", "member", "coord1", "coord2", "advisor", "stranger", "case1", "case2", "foreignCase"].map((k) => [k, randomUUID()]),
  );
  const sessions = Object.fromEntries(["member", "coord1", "coord2", "advisor", "stranger"].map((k) => [k, randomUUID()]));
  const chapter = `cw-keys-${ids.org}`;
  const otherChapter = `cw-keys-${ids.otherOrg}`;
  let admin;
  let first;
  let second;

  const connect = async (name) => {
    const client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      application_name: name,
    });
    await client.connect();
    return client;
  };

  const startAs = async (client, who) => {
    await client.query("begin");
    await client.query("set local statement_timeout = '20s'");
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: ids[who], role: "authenticated", aal: "aal2", session_id: sessions[who] }),
    ]);
    await client.query("set local role authenticated");
  };

  const runRpc = async (client, who, sql, params) => {
    await startAs(client, who);
    try {
      const res = await client.query(sql, params);
      await client.query("commit");
      return { row: res.rows[0] };
    } catch (error) {
      await client.query("rollback");
      return { code: error.code, message: error.message };
    }
  };

  const counts = async () => {
    const { rows } = await admin.query(
      `select jsonb_build_object(
        'deadlines', (select count(*)::int from public.casework_deadlines where organization_id = $1),
        'reminders', (select count(*)::int from public.casework_reminders where organization_id = $1),
        'alerts', (select count(*)::int from public.casework_alerts where organization_id = $1),
        'entries', (select count(*)::int from public.casework_management_entries where organization_id = $1),
        'people', (select count(*)::int from public.casework_management_people where organization_id = $1),
        'addenda', (select count(*)::int from public.casework_management_addenda where organization_id = $1),
        'links', (select count(*)::int from public.casework_entity_links where organization_id = $1),
        'audit', (select count(*)::int from public.casework_audit_events where organization_id = $1),
        'versions', (select count(*)::int from private.casework_record_versions where organization_id = $1)
      ) as c`,
      [ids.org],
    );
    return rows[0].c;
  };

  beforeAll(async () => {
    admin = await connect("cw-keys-admin");
    first = await connect("cw-keys-1");
    second = await connect("cw-keys-2");

    await admin.query("begin");
    for (const [orgId, chap, orderIdx] of [
      [ids.org, chapter, 9794],
      [ids.otherOrg, otherChapter, 9795],
    ]) {
      await admin.query("insert into public.organizations(id, slug, name) values ($1, $2, $2)", [orgId, chap]);
      await admin.query(
        "insert into public.chapters(id, name, slug, organization_id, order_index) values ($1, $1, $1, $2, $3)",
        [chap, orgId, orderIdx],
      );
    }

    for (const key of ["member", "coord1", "coord2", "advisor", "stranger"]) {
      const uid = ids[key];
      const orgId = key === "stranger" ? ids.otherOrg : ids.org;
      const chap = key === "stranger" ? otherChapter : chapter;
      await admin.query("insert into auth.users(id, email) values ($1, $2)", [uid, `${key}-${uid.slice(0, 8)}@fictional.invalid`]);
      await admin.query("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [orgId, uid]);
      await admin.query("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [uid, chap]);
      await admin.query("update public.member_profiles set chapter_id = $2, full_name = $3 where id = $1", [uid, chap, `Proof ${key}`]);
      await admin.query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1, $2, 'aal2', now(), now())", [sessions[key], uid]);
      await admin.query("insert into auth.mfa_factors(id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'verified', now(), now())", [randomUUID(), uid]);
      if (key !== "member") {
        const role = key === "advisor" ? "advisor" : "coordinator";
        await admin.query("insert into public.organization_role_grants(organization_id, user_id, role, granted_by) values ($1, $2, $3, $2)", [orgId, uid, role]);
        await admin.query("insert into public.member_roles(user_id, role, chapter_id) values ($1, $3, $2) on conflict do nothing", [uid, chap, role]);
        await admin.query("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, $3, $2) on conflict do nothing", [uid, chap, role]);
      }
    }

    for (const [cid, chap, owner, title] of [
      [ids.case1, chapter, ids.member, "Case one"],
      [ids.case2, chapter, ids.member, "Case two"],
      [ids.foreignCase, otherChapter, ids.stranger, "Foreign case"],
    ]) {
      await admin.query(
        "insert into public.member_cases(id, user_id, reference, title, case_type, chapter_id) values ($1, $2, $3, $4, 'Pay', $5)",
        [cid, owner, `CK-${cid.slice(0, 8)}`, title, chap],
      );
    }

    await admin.query("commit");
  }, 60_000);

  afterAll(async () => {
    for (const client of [first, second]) {
      await client?.query("rollback").catch(() => {});
      await client?.end();
    }
    if (admin) {
      await admin.query("rollback").catch(() => {});
      const people = [ids.member, ids.coord1, ids.coord2, ids.advisor, ids.stranger];
      const orgs = [ids.org, ids.otherOrg];
      const chaps = [chapter, otherChapter];
      try {
        await admin.query("begin");
        await admin.query("set local session_replication_role = replica");
        const { rows } = await admin.query(`select c.table_schema s, c.table_name t, c.column_name k from information_schema.columns c
          join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name and b.table_type = 'BASE TABLE'
          where c.table_schema in ('public','private') and c.column_name in ('organization_id','chapter_id','user_id') and c.data_type in ('uuid','text')`);
        const values = { organization_id: orgs, chapter_id: chaps, user_id: people };
        for (const { s, t, k } of rows) {
          await admin.query(`delete from "${s}"."${t}" where "${k}"::text = any($1)`, [values[k]]);
        }
        await admin.query("delete from public.member_profiles where id = any($1)", [people]);
        await admin.query("delete from public.chapters where id = any($1)", [chaps]);
        await admin.query("delete from auth.mfa_factors where user_id = any($1)", [people]);
        await admin.query("delete from auth.sessions where user_id = any($1)", [people]);
        await admin.query("delete from auth.users where id = any($1)", [people]);
        await admin.query("delete from public.organizations where id = any($1)", [orgs]);
        await admin.query("commit");
      } catch {
        await admin.query("rollback").catch(() => {});
      }
      await admin.end();
    }
  }, 60_000);

  it("deduplicates casework_create_deadline retries and refuses mismatches, cross-actor reuse, null keys, and strangers", async () => {
    const key = randomUUID();
    const dueAt = "2027-01-15T17:00:00Z";
    const sql = "select * from public.casework_create_deadline($1, $2, $3, $4::timestamptz, $5::timestamptz, $6::uuid)";
    const before = await counts();

    const firstRes = await runRpc(first, "coord1", sql, [ids.case1, "filing", "  Step 1 filing  ", dueAt, null, key]);
    expect(firstRes.code, firstRes.message).toBeUndefined();
    expect(firstRes.row.save_operation_id).toBe(key);
    const afterFirst = await counts();
    expect(afterFirst.deadlines).toBe(before.deadlines + 1);
    expect(afterFirst.audit).toBe(before.audit + 1);
    expect(afterFirst.versions).toBe(before.versions + 2); // deadline + audit event

    // Exact retry returns identical row and writes nothing again.
    const retryRes = await runRpc(second, "coord1", sql, [ids.case1, "filing", "Step 1 filing", dueAt, null, key]);
    expect(retryRes.code, retryRes.message).toBeUndefined();
    expect(retryRes.row.id).toBe(firstRes.row.id);
    expect(await counts()).toEqual(afterFirst);

    // Same key with different content -> 22023.
    const diffLabel = await runRpc(first, "coord1", sql, [ids.case1, "filing", "Changed label", dueAt, null, key]);
    expect(diffLabel.code).toBe("22023");

    // Same key on another case -> 22023.
    const diffCase = await runRpc(first, "coord1", sql, [ids.case2, "filing", "Step 1 filing", dueAt, null, key]);
    expect(diffCase.code).toBe("22023");

    // Same key from another coordinator on the same chapter -> 22023.
    const diffActor = await runRpc(first, "coord2", sql, [ids.case1, "filing", "Step 1 filing", dueAt, null, key]);
    expect(diffActor.code).toBe("22023");

    // Null key -> 22023.
    const nullKey = await runRpc(first, "coord1", sql, [ids.case1, "filing", "Step 1 filing", dueAt, null, null]);
    expect(nullKey.code).toBe("22023");

    // Access check runs before key lookup: stranger gets P0002 for used key, unused key, and null.
    for (const probeKey of [key, randomUUID(), null]) {
      const denied = await runRpc(first, "stranger", sql, [ids.case1, "filing", "Step 1 filing", dueAt, null, probeKey]);
      expect(denied).toEqual({ code: "P0002", message: "case not found" });
    }
    expect(await counts()).toEqual(afterFirst);

    // New key with same content saves a distinct deadline.
    const secondRes = await runRpc(first, "coord1", sql, [ids.case1, "filing", "Step 1 filing", dueAt, null, randomUUID()]);
    expect(secondRes.code, secondRes.message).toBeUndefined();
    expect(secondRes.row.id).not.toBe(firstRes.row.id);

    // Existing keyless form still works with save_operation_id = null.
    const keyless = await runRpc(
      first,
      "coord1",
      "select * from public.casework_create_deadline($1, $2, $3, $4::timestamptz, $5::timestamptz)",
      [ids.case1, "filing", "Legacy keyless deadline", dueAt, null],
    );
    expect(keyless.code, keyless.message).toBeUndefined();
    expect(keyless.row.save_operation_id).toBeNull();
  }, 30_000);

  it("serializes two concurrent casework_create_deadline retries with the same key", async () => {
    const key = randomUUID();
    const dueAt = "2027-01-20T17:00:00Z";
    const sql = "select * from public.casework_create_deadline($1, $2, $3, $4::timestamptz, $5::timestamptz, $6::uuid)";
    const before = await counts();

    // Hold the first transaction open after calling the RPC so the second waits on member_cases FOR UPDATE.
    await startAs(first, "coord1");
    const r1 = await first.query(sql, [ids.case1, "filing", "Concurrent deadline", dueAt, null, key]);
    const p2 = runRpc(second, "coord1", sql, [ids.case1, "filing", "Concurrent deadline", dueAt, null, key]);

    // Give second session a moment to reach the row lock, then commit first.
    await new Promise((resolve) => setTimeout(resolve, 150));
    await first.query("commit");
    const r2 = await p2;

    expect(r2.code, r2.message).toBeUndefined();
    expect(r2.row.id).toBe(r1.rows[0].id);
    const after = await counts();
    expect(after.deadlines).toBe(before.deadlines + 1);
    expect(after.audit).toBe(before.audit + 1);
  }, 30_000);

  it("deduplicates create_my_case_reminder retries and refuses mismatches, cross-actor reuse, null keys, and strangers", async () => {
    const key = randomUUID();
    const remindAt = "2027-01-16T15:00:00Z";
    const sql = "select * from public.create_my_case_reminder($1, $2, $3::timestamptz, $4, $5::uuid)";
    const before = await counts();

    const firstRes = await runRpc(first, "coord1", sql, [ids.case1, "Check response", remindAt, "none", key]);
    expect(firstRes.code, firstRes.message).toBeUndefined();
    expect(firstRes.row.save_operation_id).toBe(key);
    const afterFirst = await counts();
    expect(afterFirst.reminders).toBe(before.reminders + 1);
    expect(afterFirst.versions).toBe(before.versions + 1);

    const retryRes = await runRpc(second, "coord1", sql, [ids.case1, "  Check response  ", remindAt, "none", key]);
    expect(retryRes.code, retryRes.message).toBeUndefined();
    expect(retryRes.row.id).toBe(firstRes.row.id);
    expect(await counts()).toEqual(afterFirst);

    expect((await runRpc(first, "coord1", sql, [ids.case1, "Other title", remindAt, "none", key])).code).toBe("22023");
    expect((await runRpc(first, "coord1", sql, [ids.case2, "Check response", remindAt, "none", key])).code).toBe("22023");
    expect((await runRpc(first, "coord2", sql, [ids.case1, "Check response", remindAt, "none", key])).code).toBe("22023");
    expect((await runRpc(first, "coord1", sql, [ids.case1, "Check response", remindAt, "none", null])).code).toBe("22023");

    for (const probeKey of [key, randomUUID(), null]) {
      expect(await runRpc(first, "stranger", sql, [ids.case1, "Check response", remindAt, "none", probeKey])).toEqual({
        code: "42501",
        message: "case unavailable",
      });
    }
    expect(await counts()).toEqual(afterFirst);
  }, 30_000);

  it("deduplicates casework_create_alert retries and refuses mismatches, cross-actor reuse, null keys, and strangers", async () => {
    const key = randomUUID();
    const sql = "select * from public.casework_create_alert($1, $2, $3, $4, $5::timestamptz, $6::uuid)";
    const before = await counts();

    const firstRes = await runRpc(first, "coord1", sql, [ids.case1, "custom", "warning", "Urgent review needed", null, key]);
    expect(firstRes.code, firstRes.message).toBeUndefined();
    expect(firstRes.row.save_operation_id).toBe(key);
    const afterFirst = await counts();
    expect(afterFirst.alerts).toBe(before.alerts + 1);
    expect(afterFirst.audit).toBe(before.audit + 1);
    expect(afterFirst.versions).toBe(before.versions + 2); // alert + audit event

    const retryRes = await runRpc(second, "coord1", sql, [ids.case1, "custom", "warning", "Urgent review needed", null, key]);
    expect(retryRes.code, retryRes.message).toBeUndefined();
    expect(retryRes.row.id).toBe(firstRes.row.id);
    expect(await counts()).toEqual(afterFirst);

    expect((await runRpc(first, "coord1", sql, [ids.case1, "custom", "info", "Urgent review needed", null, key])).code).toBe("22023");
    expect((await runRpc(first, "coord1", sql, [ids.case2, "custom", "warning", "Urgent review needed", null, key])).code).toBe("22023");
    expect((await runRpc(first, "coord2", sql, [ids.case1, "custom", "warning", "Urgent review needed", null, key])).code).toBe("22023");
    expect((await runRpc(first, "coord1", sql, [ids.case1, "custom", "warning", "Urgent review needed", null, null])).code).toBe("22023");

    for (const probeKey of [key, randomUUID(), null]) {
      expect(await runRpc(first, "stranger", sql, [ids.case1, "custom", "warning", "Urgent review needed", null, probeKey])).toEqual({
        code: "P0002",
        message: "case not found",
      });
    }
    expect(await counts()).toEqual(afterFirst);
  }, 30_000);

  it("deduplicates casework_log_management_behavior and casework_add_management_addendum retries and enforces refusals", async () => {
    const entryKey = randomUUID();
    const occurredAt = "2026-12-01T14:00:00Z";
    const logSql = "select * from public.casework_log_management_behavior($1, $2, $3, $4, $5::timestamptz, $6, $7, $8::uuid)";
    const before = await counts();

    const firstEntry = await runRpc(first, "coord1", logSql, [
      ids.case1, "Pat Supervisor", "Manager", "North Clinic", occurredAt, "Other", "Refused steward witness", entryKey,
    ]);
    expect(firstEntry.code, firstEntry.message).toBeUndefined();
    expect(firstEntry.row.save_operation_id).toBe(entryKey);
    const afterEntry = await counts();
    expect(afterEntry.entries).toBe(before.entries + 1);
    expect(afterEntry.people).toBe(before.people + 1);
    expect(afterEntry.audit).toBe(before.audit + 1);
    expect(afterEntry.versions).toBe(before.versions + 3); // person + entry + audit event

    // Exact retry returns the first entry and writes no duplicate person, entry, or audit row.
    const retryEntry = await runRpc(second, "coord1", logSql, [
      ids.case1, "pat supervisor", "Manager", "North Clinic", occurredAt, "Other", "Refused steward witness", entryKey,
    ]);
    expect(retryEntry.code, retryEntry.message).toBeUndefined();
    expect(retryEntry.row.id).toBe(firstEntry.row.id);
    expect(await counts()).toEqual(afterEntry);

    expect((await runRpc(first, "coord1", logSql, [
      ids.case1, "Different Manager", "Manager", "North Clinic", occurredAt, "Other", "Refused steward witness", entryKey,
    ])).code).toBe("22023");
    expect((await runRpc(first, "coord1", logSql, [
      ids.case1, "Pat Supervisor", "Manager", "North Clinic", occurredAt, "Other", "Changed summary", entryKey,
    ])).code).toBe("22023");
    expect((await runRpc(first, "coord2", logSql, [
      ids.case1, "Pat Supervisor", "Manager", "North Clinic", occurredAt, "Other", "Refused steward witness", entryKey,
    ])).code).toBe("22023");
    expect((await runRpc(first, "coord1", logSql, [
      ids.case1, "Pat Supervisor", "Manager", "North Clinic", occurredAt, "Other", "Refused steward witness", null,
    ])).code).toBe("22023");

    for (const probeKey of [entryKey, randomUUID(), null]) {
      expect(await runRpc(first, "stranger", logSql, [
        ids.case1, "Pat Supervisor", "Manager", "North Clinic", occurredAt, "Other", "Refused steward witness", probeKey,
      ])).toEqual({ code: "P0002", message: "case not found" });
    }

    // Now test casework_add_management_addendum on the created entry.
    const addKey = randomUUID();
    const addSql = "select * from public.casework_add_management_addendum($1, $2, $3::uuid)";
    const beforeAdd = await counts();

    const firstAdd = await runRpc(first, "coord1", addSql, [firstEntry.row.id, "Witness confirmed date", addKey]);
    expect(firstAdd.code, firstAdd.message).toBeUndefined();
    expect(firstAdd.row.save_operation_id).toBe(addKey);
    const afterAdd = await counts();
    expect(afterAdd.addenda).toBe(beforeAdd.addenda + 1);
    expect(afterAdd.audit).toBe(beforeAdd.audit + 1);
    expect(afterAdd.versions).toBe(beforeAdd.versions + 2); // addendum + audit event

    const retryAdd = await runRpc(second, "coord1", addSql, [firstEntry.row.id, "  Witness confirmed date  ", addKey]);
    expect(retryAdd.code, retryAdd.message).toBeUndefined();
    expect(retryAdd.row.id).toBe(firstAdd.row.id);
    expect(await counts()).toEqual(afterAdd);

    expect((await runRpc(first, "coord1", addSql, [firstEntry.row.id, "Different addendum", addKey])).code).toBe("22023");
    expect((await runRpc(first, "coord2", addSql, [firstEntry.row.id, "Witness confirmed date", addKey])).code).toBe("22023");
    expect((await runRpc(first, "coord1", addSql, [firstEntry.row.id, "Witness confirmed date", null])).code).toBe("22023");

    // Equal refusal for missing entry and foreign entry (#8795) before key lookup.
    for (const probeKey of [addKey, randomUUID(), null]) {
      expect(await runRpc(first, "stranger", addSql, [firstEntry.row.id, "Witness confirmed date", probeKey])).toEqual({
        code: "P0002",
        message: "entry not found",
      });
      expect(await runRpc(first, "stranger", addSql, [randomUUID(), "Witness confirmed date", probeKey])).toEqual({
        code: "P0002",
        message: "entry not found",
      });
    }
    expect(await counts()).toEqual(afterAdd);
  }, 30_000);

  it("deduplicates casework_link_cases retries and refuses mismatches, cross-actor reuse, null keys, and strangers", async () => {
    const key = randomUUID();
    const sql = "select * from public.casework_link_cases($1, $2, $3, $4, $5::uuid)";
    const before = await counts();

    const firstRes = await runRpc(first, "coord1", sql, [ids.case1, ids.case2, "related matter", "Same manager", key]);
    expect(firstRes.code, firstRes.message).toBeUndefined();
    expect(firstRes.row.save_operation_id).toBe(key);
    const afterFirst = await counts();
    expect(afterFirst.links).toBe(before.links + 1);
    expect(afterFirst.audit).toBe(before.audit + 1);
    expect(afterFirst.versions).toBe(before.versions + 2); // link + audit event

    const retryRes = await runRpc(second, "coord1", sql, [ids.case1, ids.case2, "related matter", "Same manager", key]);
    expect(retryRes.code, retryRes.message).toBeUndefined();
    expect(retryRes.row.id).toBe(firstRes.row.id);
    expect(await counts()).toEqual(afterFirst);

    expect((await runRpc(first, "coord1", sql, [ids.case1, ids.case2, "duplicate", "Same manager", key])).code).toBe("22023");
    expect((await runRpc(first, "coord1", sql, [ids.case2, ids.case1, "related matter", "Same manager", key])).code).toBe("22023");
    expect((await runRpc(first, "coord2", sql, [ids.case1, ids.case2, "related matter", "Same manager", key])).code).toBe("22023");
    expect((await runRpc(first, "coord1", sql, [ids.case1, ids.case2, "related matter", "Same manager", null])).code).toBe("22023");

    for (const probeKey of [key, randomUUID(), null]) {
      expect(await runRpc(first, "stranger", sql, [ids.case1, ids.case2, "related matter", "Same manager", probeKey])).toEqual({
        code: "P0002",
        message: "case not found",
      });
    }
    expect(await counts()).toEqual(afterFirst);
  }, 30_000);

  it("refuses an Advisor who may read the case but not change it, with a key as without one", async () => {
    const at = "2027-02-01T17:00:00Z";
    await admin.query("begin");
    await admin.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: ids.advisor, role: "authenticated", aal: "aal2", session_id: sessions.advisor }),
    ]);
    const { rows: [may] } = await admin.query("select private.casework_staff_can_access($1) as read, private.casework_staff_can_change($1) as change", [ids.case1]);
    await admin.query("rollback");
    expect(may).toEqual({ read: true, change: false });
    const entry = await runRpc(first, "coord1", "select * from public.casework_log_management_behavior($1,'Robin Lead',null,null,$2::timestamptz,'Other','Fictional summary words')", [ids.case1, "2026-12-02T14:00:00Z"]);
    const before = await counts();
    for (const [keyless, args] of [
      ["public.casework_create_deadline($1,'filing','Fictional label',$2::timestamptz,null", [ids.case1, at]],
      ["public.casework_create_alert($1,'custom','info','Fictional alert',$2::timestamptz", [ids.case1, at]],
      ["public.casework_log_management_behavior($1,'Pat Lead',null,null,$2::timestamptz,'Other','Fictional summary words'", [ids.case1, at]],
      ["public.casework_link_cases($1,$2,'related matter',null", [ids.case1, ids.case2]],
      ["public.casework_add_management_addendum($1,$2", [entry.row.id, "Fictional addendum"]],
    ]) {
      const plain = await runRpc(first, "advisor", `select * from ${keyless})`, args);
      expect([keyless, plain.code]).toEqual([keyless, "P0002"]);
      expect(await runRpc(first, "advisor", `select * from ${keyless}, $3::uuid)`, [...args, randomUUID()])).toEqual(plain);
    }
    expect(await counts()).toEqual(before);
  }, 30_000);

  it("knows a deadline sent again after its date was extended, by what was entered (#16739)", async () => {
    const key = randomUUID();
    const sql = "select * from public.casework_create_deadline($1, $2, $3, $4::timestamptz, $5::timestamptz, $6::uuid)";
    const [entered, reminder, extended] = ["2027-01-10T17:00:00Z", "2027-01-09T17:00:00Z", "2027-01-24T17:00:00Z"];
    const sent = [ids.case1, "filing", "Extended meanwhile", entered, reminder, key];
    const saved = await runRpc(first, "coord1", sql, sent);
    expect(saved.code, saved.message).toBeUndefined();
    const asked = await runRpc(first, "coord1", "select * from public.casework_request_deadline_extension($1, $2::timestamptz, 'Fictional reason', $3::uuid)", [saved.row.id, extended, randomUUID()]);
    expect(asked.code, asked.message).toBeUndefined();
    const decided = await runRpc(first, "coord2", "select * from public.casework_decide_deadline_extension($1, 'approved')", [asked.row.id]);
    expect(decided.code, decided.message).toBeUndefined();
    const before = await counts();

    const again = await runRpc(second, "coord1", sql, sent);
    expect(again.code, again.message).toBeUndefined();
    // The first deadline, as it stands today.
    expect({ id: again.row.id, status: again.row.status, due: again.row.due_at.toISOString() })
      .toEqual({ id: saved.row.id, status: "extended", due: new Date(extended).toISOString() });
    // Another entry under that key is still refused, the extended date itself included.
    for (const [at, value] of [[3, extended], [2, "Other label"], [4, null], [1, "arbitration"], [0, ids.case2]]) {
      expect([at, (await runRpc(first, "coord1", sql, sent.with(at, value))).code]).toEqual([at, "22023"]);
    }
    expect((await runRpc(first, "coord2", sql, sent)).code).toBe("22023");
    expect(await counts()).toEqual(before);
  }, 30_000);

  it("knows a reminder sent again after it was snoozed, by what was entered (#16739)", async () => {
    const key = randomUUID();
    const sql = "select * from public.create_my_case_reminder($1, $2, $3::timestamptz, $4, $5::uuid)";
    const [entered, later] = ["2027-01-11T15:00:00Z", "2027-01-18T15:00:00Z"];
    const sent = [ids.case1, "Snoozed meanwhile", entered, "none", key];
    const saved = await runRpc(first, "coord1", sql, sent);
    expect(saved.code, saved.message).toBeUndefined();
    const snoozed = await runRpc(first, "coord1", "select * from public.casework_set_reminder_status($1, 'snoozed', $2::timestamptz)", [saved.row.id, later]);
    expect(snoozed.code, snoozed.message).toBeUndefined();
    expect(snoozed.row.remind_at.toISOString()).toBe(new Date(later).toISOString());
    const before = await counts();

    const again = await runRpc(second, "coord1", sql, sent);
    expect(again.code, again.message).toBeUndefined();
    expect({ id: again.row.id, at: again.row.remind_at.toISOString() }).toEqual({ id: saved.row.id, at: new Date(later).toISOString() });
    for (const [at, value] of [[2, later], [1, "Other title"], [3, "weekly"], [0, ids.case2]]) {
      expect([at, (await runRpc(first, "coord1", sql, sent.with(at, value))).code]).toEqual([at, "22023"]);
    }
    expect((await runRpc(first, "coord2", sql, sent)).code).toBe("22023");
    expect(await counts()).toEqual(before);
  }, 30_000);

  it("compares with the oldest picture after an undo put the row back, and with the row when no picture is left (#16739)", async () => {
    const sql = "select * from public.casework_create_deadline($1, 'filing', 'Put back', $2::timestamptz, null, $3::uuid)";
    const [entered, moved] = ["2027-01-13T17:00:00Z", "2027-01-20T17:00:00Z"];
    const key = randomUUID();
    const saved = await runRpc(first, "coord1", sql, [ids.case1, entered, key]);
    expect(saved.code, saved.message).toBeUndefined();
    await admin.query("begin");
    try {
      const again = async (dueAt) => {
        await admin.query("savepoint again");
        await admin.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ids.coord1, role: "authenticated", aal: "aal2", session_id: sessions.coord1 })]);
        await admin.query("set local role authenticated");
        try {
          const { rows: [row] } = await admin.query(sql, [ids.case1, dueAt, key]);
          return { id: row.id, due: row.due_at.toISOString() };
        } catch (error) {
          await admin.query("rollback to savepoint again");
          return error.code;
        } finally {
          await admin.query("reset role");
        }
      };
      const pictures = async () => (await admin.query("select count(*)::int as n from private.casework_record_versions where record_table = 'casework_deadlines' and record_id = $1 and op = 'INSERT'", [saved.row.id])).rows[0].n;
      const now = { id: saved.row.id, due: new Date(moved).toISOString() };
      // Moved, removed and put back as it stood, as the undo of a removal writes it.
      await admin.query("update public.casework_deadlines set due_at = $2 where id = $1", [saved.row.id, moved]);
      await admin.query("create temporary table put_back on commit drop as select * from public.casework_deadlines where id = $1", [saved.row.id]);
      await admin.query("delete from public.casework_deadlines where id = $1", [saved.row.id]);
      await admin.query("insert into public.casework_deadlines select * from put_back");
      expect(await pictures()).toBe(2);
      expect(await again(entered)).toEqual(now);
      expect(await again(moved)).toBe("22023");
      // No picture left: only the row can say what was entered.
      await admin.query("delete from private.casework_record_versions where record_table = 'casework_deadlines' and record_id = $1", [saved.row.id]);
      expect(await pictures()).toBe(0);
      expect(await again(moved)).toEqual(now);
      expect(await again(entered)).toBe("22023");
    } finally {
      await admin.query("rollback");
    }
  }, 30_000);

  it("names no retry key in the case history's answer (#16739)", async () => {
    const key = randomUUID();
    const saved = await runRpc(first, "coord1", "select * from public.casework_create_deadline($1, 'filing', 'Seen in the history', $2::timestamptz, null, $3::uuid)", [ids.case1, "2027-01-12T17:00:00Z", key]);
    expect(saved.code, saved.message).toBeUndefined();
    // The stored picture has it: without that the next lines would prove nothing.
    const { rows: [version] } = await admin.query("select id, new_row ->> 'save_operation_id' as key from private.casework_record_versions where record_table = 'casework_deadlines' and record_id = $1", [saved.row.id]);
    expect(version.key).toBe(key);
    await startAs(first, "coord1");
    try {
      const { rows } = await first.query("select * from public.casework_case_history($1, 100, null)", [ids.case1]);
      const entry = rows.find((row) => row.event_id === `version:${version.id}`);
      expect(entry.details.changes.label.new).toBe("Seen in the history");
      expect(Object.keys(entry.details.changes)).not.toContain("save_operation_id");
      expect(JSON.stringify(rows)).not.toContain(key);
    } finally {
      await first.query("rollback");
    }
  }, 30_000);

  it("keeps the fingerprint of an unchanged demo case over the file and its undo, and still tells a changed one", async () => {
    const at = "2027-03-01T17:00:00Z";
    const call = async (sql, params) => {
      const answer = await runRpc(first, "coord1", `select * from ${sql}`, params);
      expect([sql, answer.message]).toEqual([sql, undefined]);
      return answer.row.id;
    };
    const entry = await call("public.casework_log_management_behavior($1,'Robin Lead',null,null,$2::timestamptz,'Other','Fictional summary words',$3::uuid)", [ids.case1, "2026-12-02T14:00:00Z", randomUUID()]);
    const rows = {
      casework_management_entries: [entry, "summary"],
      casework_management_addenda: [await call("public.casework_add_management_addendum($1,'Fictional addendum',$2::uuid)", [entry, randomUUID()]), "body"],
      casework_deadlines: [await call("public.casework_create_deadline($1,'filing','Fictional label',$2::timestamptz,null,$3::uuid)", [ids.case1, at, randomUUID()]), "label"],
      casework_alerts: [await call("public.casework_create_alert($1,'custom','info','Fictional alert',$2::timestamptz,$3::uuid)", [ids.case1, at, randomUUID()]), "message"],
      casework_reminders: [await call("public.create_my_case_reminder($1,'Fictional reminder',$2::timestamptz,'none',$3::uuid)", [ids.case1, at, randomUUID()]), "title"],
      casework_entity_links: [await call("public.casework_link_cases($1,$2,'fingerprint matter','Fictional note',$3::uuid)", [ids.case1, ids.case2, randomUUID()]), "note"],
    };
    const fingerprint = async () => (await admin.query("select private.demo_seed_case_graph_digest($1) as d", [ids.case1])).rows[0].d;
    const forward = inTransaction(loadMigrationSql(SLUG));
    const undo = undoOf(findMigrationName(SLUG));
    await admin.query("begin");
    try {
      const before = await fingerprint();
      await admin.query("savepoint whole");
      for (const name of [...ABOVE].reverse()) await admin.query(undoOf(name));
      await admin.query(undo);
      expect(await fingerprint()).toBe(before);
      await admin.query(forward);
      for (const name of ABOVE) await admin.query(inTransaction(loadMigrationSql(name)));
      expect(await fingerprint()).toBe(before);
      await admin.query("rollback to savepoint whole");
      // As the seed itself writes: no trigger, so only the fingerprint can tell.
      await admin.query("set local session_replication_role = replica");
      for (const [table, [id, words]] of Object.entries(rows)) {
        for (const change of [`update public.${table} set ${words} = 'Other fictional words' where id = $1`, `delete from public.${table} where id = $1`]) {
          await admin.query("savepoint one");
          expect((await admin.query(change, [id])).rowCount).toBe(1);
          expect([change, await fingerprint()]).not.toEqual([change, before]);
          await admin.query("rollback to savepoint one");
        }
        expect([table, await fingerprint()]).toEqual([table, before]);
      }
    } finally {
      await admin.query("rollback");
    }
  }, 60_000);

  it("takes the keyed forms and their columns away again, applies again with the same schema, and refuses over any other version", async () => {
    const forward = inTransaction(loadMigrationSql(SLUG));
    const undo = undoOf(findMigrationName(SLUG));
    const pins = (sql) => [...sql.matchAll(/^ {4}\('([^']+)', '([0-9a-f]{32})', /gmu)].map(([, routine, md5]) => ({ routine, md5 }));
    const replaced = async (sql) => {
      await admin.query("select set_config('search_path','pg_catalog',true)");
      return (await admin.query("select pin.routine from jsonb_to_recordset($1::jsonb) pin(routine text, md5 text) where md5(pg_get_functiondef(to_regprocedure(pin.routine))) is distinct from pin.md5", [JSON.stringify(pins(sql))])).rows.map((row) => row.routine.split("(")[0]);
    };
    await admin.query("begin");
    try {
      const whole = await schemaDigest(admin);
      if (ABOVE.length) {
        await admin.query("savepoint beneath");
        await expect(admin.query(undo)).rejects.toMatchObject({ code: "55000" });
        await admin.query("rollback to savepoint beneath");
      }
      for (const name of [...ABOVE].reverse()) await admin.query(undoOf(name));
      expect(await replaced(undo)).toEqual([]);
      const after = await schemaDigest(admin);
      await admin.query(undo);
      expect(await replaced(forward)).toEqual([]);
      const undone = await schemaDigest(admin);
      expect(pins(forward)).toHaveLength(13);
      expect(pins(undo)).toHaveLength(13);
      const size = (digest, kind) => Number(digest[kind].split(":")[0]);
      for (const kind of ["functions", "columns", "indexes"]) expect([kind, size(after, kind) - size(undone, kind)]).toEqual([kind, 6]);
      for (const { routine } of pins(forward)) {
        await admin.query("savepoint drift");
        await admin.query(`alter function ${routine} cost 4321`);
        await expect(admin.query(forward)).rejects.toMatchObject({ code: "55000" });
        await admin.query("rollback to savepoint drift");
      }
      await admin.query(forward);
      expect(await schemaDigest(admin)).toEqual(after);
      for (const name of ABOVE) await admin.query(inTransaction(loadMigrationSql(name)));
      expect(await schemaDigest(admin)).toEqual(whole);
    } finally {
      await admin.query("rollback");
    }
  }, 60_000);
});

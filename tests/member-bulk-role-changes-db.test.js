// @vitest-environment node
// #14683 slice B: each fixture lives only in a rolled-back transaction.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { helperFirst, parseFunctions } from "../scripts/account-case-graph-inventory.mjs";
import { loadMigrationSql } from "./helpers/migration.js";

describe("bulk role change migration", () => {
  it("takes the graph gate before any role locks or writes", () => {
    const functions = parseFunctions(loadMigrationSql("admin_approval_and_bulk_limits"));
    const { source } = functions.find((fn) => fn.name === "public.apply_bulk_role_changes");
    expect(helperFirst(source)).toBe(true);
    expect(source.indexOf("jsonb_array_length(p_changes) > 500")).toBeGreaterThanOrEqual(0);
    expect(source.indexOf("jsonb_array_length(p_changes) > 500")).toBeLessThan(source.indexOf("private.lock_case_graph("));
    expect(source.indexOf("private.lock_case_graph(people")).toBeLessThan(source.indexOf("'organization-role:'"));
    expect(source.indexOf("'chapter-last-admin:'")).toBeLessThan(source.indexOf("public.preview_bulk_role_changes("));
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("bulk role changes on a disposable database", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "bulk-role-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  async function call(text, values = [], user = null, { aal = "aal2" } = {}) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(user
        ? { role: "authenticated", sub: user.id, session_id: user.session, aal }
        : { role: "anon" })]);
      await c.query(user ? "set local role authenticated" : "set local role anon");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("select set_config('request.jwt.claims', '', true)");
      await c.query("release savepoint call");
      return { ok: true, value: rows[0] ? Object.values(rows[0])[0] : undefined };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message, detail: error.detail };
    }
  }
  const one = async (...args) => {
    const result = await call(...args);
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    return result.value;
  };
  const q = async (text, values = []) => (await c.query(text, values)).rows;
  async function person(chapters, { orgRoles = [], chapterRoles = [], name } = {}) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, user.id]);
    for (const chapter of chapters) {
      await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
    }
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3, language='en' where id=$1",
      [user.id, chapters[0] ?? null, name ?? `Proof ${user.id.slice(0, 6)}`]);
    for (const role of orgRoles) {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [w.org, user.id, role]);
    }
    for (const [role, chapter] of chapterRoles) {
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }
  beforeEach(async () => {
    await c.query("begin");
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), a: `bulk-a-${suffix}`, b: `bulk-b-${suffix}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Larch union')", [w.org, `bulk-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$3,98611), ($2,$2,$2,$3,98612)", [w.a, w.b, w.org]);
    w.admin = await person([w.a], { orgRoles: ["admin"], chapterRoles: [["admin", w.a]] });
    w.outgoing = await person([w.a, w.b], { orgRoles: ["advisor"], chapterRoles: [["admin", w.b]] });
    w.incoming = await person([w.a, w.b]);
    w.other = await person([w.a]);
  });
  afterEach(async () => { await c.query("rollback"); });

  const change = (user, role, action, chapterId) =>
    ({ userId: user.id, role, action, scope: chapterId ? "chapter" : "organization", chapterId });
  const previewSql = "select public.preview_bulk_role_changes($1)";
  const applySql = "select public.apply_bulk_role_changes($1, $2)";
  const preview = (changes) => one(previewSql, [JSON.stringify(changes)], w.admin);
  const apply = async (changes) => one(applySql, [JSON.stringify(changes), (await preview(changes)).fingerprint], w.admin);
  const release = () => q("update public.platform_setting_definitions set release_at=null where key='features.admin_desk.two_person_rule'");
  const handover = () => [change(w.outgoing, "admin", "remove", w.b), change(w.incoming, "admin", "add", w.b)];

  async function assignedOfficers() {
    const steward = await person([w.a], { orgRoles: ["steward"] });
    const rep = await person([w.a], { orgRoles: ["regional_rep"], chapterRoles: [["regional_rep", w.a]] });
    // Recreate a migration-only carry-over, then restore the insert guard before any RPC.
    await q("alter table private.organization_steward_unit_assignments disable trigger a01_reject_organization_assignment_insert");
    await q(`insert into private.organization_steward_unit_assignments(organization_id,user_id,chapter_id,unit_id,legacy_chapter_coverage)
      select organization_id,$2,chapter_id,id,true from private.chapter_units where organization_id=$1 and is_default`, [w.org, steward.id]);
    await q("set constraints all immediate");
    await q("alter table private.organization_steward_unit_assignments enable trigger a01_reject_organization_assignment_insert");
    await q("set constraints all deferred");
    const region = randomUUID();
    await q(`insert into private.organization_groups(organization_id,id,parent_id,name,kind)
      select organization_id,$2,id,'North','region' from private.organization_groups where organization_id=$1 and parent_id is null`, [w.org, region]);
    await q("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id) values ($1,$2,'regional_rep',$3)",
      [w.org, rep.id, region]);
    const assignments = async () => ({
      grants: await q("select user_id,role from public.organization_role_grants where organization_id=$1 and user_id in ($2,$3) order by role", [w.org, steward.id, rep.id]),
      units: await q("select chapter_id,unit_id from private.organization_steward_unit_assignments where organization_id=$1 and user_id=$2 order by chapter_id", [w.org, steward.id]),
      groups: await q("select group_id from private.organization_group_steward_roots where organization_id=$1 and user_id=$2", [w.org, rep.id]),
    });
    const before = await assignments();
    expect(before.grants).toEqual([{ user_id: rep.id, role: "regional_rep" }, { user_id: steward.id, role: "steward" }]);
    expect(before.units).toHaveLength(2);
    expect(before.groups).toEqual([{ group_id: region }]);
    return { steward, rep, before, assignments };
  }

  it("gives and takes a campaign's Organizer role with the other roles, and never for the whole organization", async () => {
    const held = () => q("select chapter_id, role from public.member_role_chapters where user_id=$1", [w.other.id]);
    const given = await apply([change(w.other, "organizer", "add", w.a), change(w.incoming, "advisor", "add")]);
    expect(given.counts).toEqual({ people: 2, changed: 2, refused: 0, rolesChanged: 2 });
    expect(await held()).toEqual([{ chapter_id: w.a, role: "organizer" }]);
    const taken = await apply([change(w.other, "organizer", "remove", w.a)]);
    expect(taken.counts).toEqual({ people: 1, changed: 1, refused: 0, rolesChanged: 1 });
    expect(await held()).toEqual([]);
    expect((await preview([change(w.other, "organizer", "add")])).rows)
      .toEqual([expect.objectContaining({ role: "organizer", status: "refused", reason: "unknown role" })]);
  });

  it("refuses organization removals without retry or a cascade and still grants a peer's role", async () => {
    const { steward, rep, before, assignments } = await assignedOfficers();
    const removals = [
      [steward, "steward", "steward removal is managed in roles, units and committees"],
      [rep, "regional_rep", "organization regional rep removal is managed in region delegation"],
    ];
    const changes = removals.map(([user, role]) => change(user, role, "remove"));
    changes.push(change(w.other, "regional_rep", "add"), change(steward, "advisor", "add"));
    const { rows, fingerprint } = await preview(changes);
    expect(rows).toContainEqual(expect.objectContaining({ userId: w.other.id, role: "regional_rep", status: "change" }));
    expect(rows).toContainEqual(expect.objectContaining({ userId: steward.id, role: "advisor", status: "refused" }));
    const { counts, results } = await one(applySql, [JSON.stringify(changes), fingerprint], w.admin);
    for (const [user, role, reason] of removals) {
      expect(rows).toContainEqual(expect.objectContaining({ userId: user.id, role, status: "refused", reason, retry: false }));
      expect(results).toContainEqual({ userId: user.id, changed: false, retry: false, reason });
    }
    expect(counts).toEqual({ people: 3, changed: 1, refused: 2, rolesChanged: 1 });
    await q("set constraints all immediate");
    expect(await assignments()).toEqual(before);
    expect(await q("select role from public.organization_role_grants where user_id=$1", [w.other.id])).toEqual([{ role: "regional_rep" }]);
  });

  it("gives nobody the Regional rep role for the shared demo's Admin, and makes every other change (#16464)", async () => {
    const demo = await person([w.a], { orgRoles: ["admin"] });
    // The demo's own address; it belongs to nobody else on a disposable database.
    await q("set local union_ground.shared_demo_persona_maintenance = 'on'");
    await q("update auth.users set email='rosa.martinez@example.invalid' where id=$1", [demo.id]);
    await q("set local union_ground.shared_demo_persona_maintenance = 'off'");
    const mixed = await person([w.a]);
    const changes = [change(w.other, "regional_rep", "add"), change(mixed, "regional_rep", "add"), change(mixed, "advisor", "add"),
      change(w.incoming, "advisor", "add"), change(w.incoming, "coordinator", "add", w.b)];
    const grants = () => q("select user_id, role from public.organization_role_grants where organization_id=$1 and user_id = any($2::uuid[]) order by role",
      [w.org, [w.other.id, mixed.id, w.incoming.id]]);
    const told = async () => (await q("select user_id from public.member_notifications where user_id = any($1::uuid[]) and copy_key like 'role.%'",
      [[w.other.id, mixed.id, w.incoming.id]])).map((row) => row.user_id);
    const { fingerprint } = await one(previewSql, [JSON.stringify(changes)], demo);
    const { counts, results } = await one(applySql, [JSON.stringify(changes), fingerprint], demo);
    for (const user of [w.other, mixed]) {
      expect(results).toContainEqual({ userId: user.id, changed: false, retry: false, reason: "Shared demo regions are practice only." });
    }
    expect(results).toContainEqual({ userId: w.incoming.id, changed: true, retry: false, reason: null });
    expect(counts).toEqual({ people: 3, changed: 1, refused: 2, rolesChanged: 2 });
    expect(await grants()).toEqual([{ user_id: w.incoming.id, role: "advisor" }]);
    expect(await told()).toEqual([w.incoming.id]);
    // The same change by an Admin of the union goes through.
    expect(await apply([change(w.other, "regional_rep", "add")])).toMatchObject({ counts: { changed: 1, refused: 0 } });
    expect(await grants()).toContainEqual({ user_id: w.other.id, role: "regional_rep" });
  });

  it.each([true, false])("keeps chapter Steward scope (carry-over: %s) while removing a chapter Regional rep", async (carryOver) => {
    const { rep, before, assignments } = await assignedOfficers();
    const local = await person([w.a], { chapterRoles: [["steward", w.a]] });
    // Only the original backfill could create legacy coverage. Re-enable the
    // insert guard before invoking either RPC in this rolled-back fixture.
    if (carryOver) await q("alter table private.chapter_role_scopes disable trigger a01_reject_carry_over_insert");
    const scope = await q(`insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id,legacy_chapter_coverage)
      select $1,chapter_id,'steward',id,$3 from private.chapter_units where chapter_id=$2 and is_default
      returning user_id,chapter_id,role,unit_id,legacy_chapter_coverage`, [local.id, w.a, carryOver]);
    expect(scope).toMatchObject([{ user_id: local.id, chapter_id: w.a, role: "steward", legacy_chapter_coverage: carryOver }]);
    await q("set constraints all immediate");
    if (carryOver) await q("alter table private.chapter_role_scopes enable trigger a01_reject_carry_over_insert");
    await q("set constraints all deferred");
    const changes = [change(local, "steward", "remove", w.a), change(rep, "regional_rep", "remove", w.a)];
    const reason = "steward removal is managed in roles, units and committees";
    const { rows, fingerprint } = await preview(changes);
    expect(rows).toContainEqual(expect.objectContaining({ ...changes[0], status: "refused", reason, retry: false }));
    expect(rows).toContainEqual(expect.objectContaining({ ...changes[1], status: "change" }));
    const { counts, results } = await one(applySql, [JSON.stringify(changes), fingerprint], w.admin);
    expect(counts).toEqual({ people: 2, changed: 1, refused: 1, rolesChanged: 1 });
    expect(results).toContainEqual({ userId: local.id, changed: false, retry: false, reason });
    expect(results).toContainEqual({ userId: rep.id, changed: true, retry: false, reason: null });
    await q("set constraints all immediate");
    for (const table of ["member_roles", "member_role_chapters"]) {
      expect(await q(`select user_id,chapter_id,role from public.${table} where user_id in ($1,$2) and role in ('steward','regional_rep')`, [local.id, rep.id]))
        .toEqual([{ user_id: local.id, chapter_id: w.a, role: "steward" }]);
    }
    expect(await q(`select user_id,chapter_id,role,unit_id,legacy_chapter_coverage from private.chapter_role_scopes
      where user_id in ($1,$2)`, [local.id, rep.id])).toEqual(scope);
    expect(await assignments()).toEqual(before);
  });

  it("requires a signed-in organization Admin with a second factor on both paths", async () => {
    for (const statement of [previewSql, applySql]) {
      const args = [JSON.stringify(handover())];
      if (statement === applySql) args.push(null);
      for (const [user, aal] of [[null], [w.other], [w.admin, "aal1"]]) {
        expect(await call(statement, args, user, { aal })).toMatchObject({ ok: false, code: "42501" });
      }
    }
  });

  it("counts people, not rows, and refuses 51 even on direct apply", async () => {
    const changes = Array.from({ length: 49 }, () => change({ id: randomUUID() }, "vp", "add"));
    changes.push(change(w.other, "records", "add", w.a), change(w.other, "vp", "add"));
    expect((await preview(changes)).rows).toHaveLength(51);
    changes.push(change(w.incoming, "vp", "add"));
    const payload = JSON.stringify(changes);
    for (const result of [await call(previewSql, [payload], w.admin), await call(applySql, [payload, null], w.admin)]) {
      expect(result).toMatchObject({ code: "22023", message: "at most 50 people per confirmation" });
    }
  });

  it("bounds work both per person and per batch before preview or direct apply", async () => {
    const changes = Array.from({ length: 50 }, () => Array(10).fill(change({ id: randomUUID() }, "vp", "add"))).flat();
    expect((await preview(changes)).rows).toHaveLength(500);
    for (const [rows, message] of [
      [[...changes, changes[0]], "at most 500 changes per confirmation"],
      [Array(21).fill(changes[0]), "at most 20 changes per person"],
    ]) {
      const payload = JSON.stringify(rows);
      for (const result of [await call(previewSql, [payload], w.admin), await call(applySql, [payload, null], w.admin)]) {
        expect(result).toMatchObject({ code: "22023", message });
      }
    }
  });

  it("does not retry permanent refusals, including a person with mixed changes", async () => {
    const changes = [change(w.other, "unknown", "add"), change(w.other, "vp", "add"),
      change({ id: randomUUID() }, "vp", "add"), { ...change(w.incoming, "vp", "add"), action: "invalid" }];
    const { results } = await apply(changes);
    expect(results.map(row => row.reason).sort()).toEqual(["active organization membership required", "invalid scope or action", "unknown role"]);
    expect(results.every(row => !row.changed && !row.retry)).toBe(true);
  });

  it("matches the individual role refusals and does not treat another tenant's chapter as local", async () => {
    const foreign = randomUUID();
    await q("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional foreign local')", [foreign, foreign]);
    await q("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98613)", [foreign, foreign]);
    for (const [row, reason] of [
      [change(w.admin, "admin", "remove"), "cannot remove the last organization admin"],
      [change(w.admin, "admin", "remove", w.a), "an admin cannot remove the active admin role from this session"],
      [change(w.outgoing, "admin", "remove", w.b), "cannot remove the last chapter admin"],
      [change(w.admin, "regional_rep", "add"), "another active member required"],
      [change(w.other, "regional_rep", "add", w.a), "a regional rep requires a region, not a chapter"],
      [change(w.other, "steward", "add"), "steward access requires a chapter and unit"],
      [change(w.other, "steward", "add", w.a), "steward access requires a chapter and unit"],
      [change(w.other, "secretary", "add"), "unknown role"],
      [change(w.other, "invalid", "add", w.a), "unknown role"],
      [change(w.other, "vp", "add", w.b), "active chapter membership required"],
      [change(w.other, "vp", "add", foreign), "active chapter membership required"],
      [change({ id: randomUUID() }, "vp", "add"), "active organization membership required"],
    ]) {
      expect((await preview([row])).rows).toMatchObject([{ status: "refused", reason }]);
    }
    const duplicate = change(w.other, "vp", "add");
    expect((await preview([duplicate, { ...duplicate, action: "remove" }])).rows.map((r) => r.status)).toEqual(["refused", "refused"]);
  });

  it("hands over chapter Admin, reconciles legacy roles and links both audit streams to one summary", async () => {
    const changes = [...handover(), change(w.outgoing, "advisor", "remove"), change(w.other, "vp", "remove")];
    const state = await preview(changes);
    expect(state.fingerprint).toBe((await preview([...changes].reverse())).fingerprint);
    expect(state.rows.map((r) => r.status).sort()).toEqual(["change", "change", "change", "unchanged"]);
    const { results, operationId, counts } = await apply(changes);
    expect(results).toContainEqual({ userId: w.other.id, changed: false, retry: false, reason: "already so" });
    expect(counts).toEqual({ people: 3, changed: 2, refused: 0, rolesChanged: 3 });
    await q("set constraints all immediate");
    for (const table of ["member_roles", "member_role_chapters"]) {
      expect(await q(`select user_id from public.${table} where role='admin' and chapter_id=$1`, [w.b]))
        .toEqual([{ user_id: w.incoming.id }]);
    }
    expect(await q("select action, target_user from public.member_admin_audit where detail->>'operationId'=$1 and detail->>'changed'='true' order by action", [operationId]))
      .toEqual([{ action: "grant_role", target_user: w.incoming.id }, { action: "revoke_role", target_user: w.outgoing.id }]);
    expect(await q("select event_type, metadata from public.organization_audit_events where metadata->>'operationId'=$1 order by event_type", [operationId]))
      .toMatchObject([{ event_type: "bulk_role_change", metadata: { counts } },
        { event_type: "organization_role_revoked", metadata: { userId: w.outgoing.id, role: "advisor" } }]);
  });

  it("rejects a stale successor before applying an unrelated change", async () => {
    const changes = [...handover(), change(w.other, "vp", "add")];
    const { fingerprint } = await preview(changes);
    await release();
    expect(await call(applySql, [JSON.stringify(changes), fingerprint], w.admin)).toMatchObject({ message: "roles changed; preview again" });
    expect(await q("select role from public.organization_role_grants where user_id=$1", [w.other.id])).toEqual([]);
  });

  it("requires approval for both grants, not removals, and never counts a refused successor", async () => {
    await apply([change(w.outgoing, "admin", "add")]);
    await release();
    const changes = [...handover(), change(w.other, "admin", "add")];
    const state = await preview(changes);
    expect(state.rows.map((r) => r.reason).sort()).toEqual(["cannot remove the last chapter admin",
      "needs a second Admin's approval", "needs a second Admin's approval"]);
    const done = await apply([changes[1], changes[2], change(w.outgoing, "admin", "remove")]);
    expect(done.counts).toEqual({ people: 3, changed: 1, refused: 2, rolesChanged: 1 });
    expect(await q("select user_id from public.organization_role_grants where organization_id=$1 and role='admin'", [w.org]))
      .toEqual([{ user_id: w.admin.id }]);
  });

  it("keeps every scope staffed when multiple removals or a blocked successor would empty it", async () => {
    const changes = [...handover(), change(w.incoming, "unknown", "add")];
    expect((await preview(changes)).rows.every((r) => r.status === "refused")).toBe(true);
    await apply([change(w.incoming, "admin", "add", w.b)]);
    const both = [w.incoming, w.outgoing].map((u) => change(u, "admin", "remove", w.b));
    expect((await apply(both)).counts.refused).toBe(2);
  });

  it("keeps the outgoing Admin when the successor fails at write time, without rolling back a peer", async () => {
    await q("alter table public.member_admin_audit add constraint proof_block_grant check (action <> 'grant_role') not valid");
    const changes = [...handover(), change(w.other, "advisor", "add")];
    expect((await preview(changes)).rows.every((r) => r.status === "change")).toBe(true);
    const done = await apply(changes);
    expect(done.counts).toEqual({ people: 3, changed: 1, refused: 2, rolesChanged: 1 });
    expect(done.results).toContainEqual({
      userId: w.outgoing.id, changed: false, retry: true, reason: "cannot remove the last chapter admin",
    });
    await q("set constraints all immediate");
    expect(await q("select user_id from public.member_role_chapters where chapter_id=$1 and role='admin'", [w.b]))
      .toEqual([{ user_id: w.outgoing.id }]);
    expect(await q("select role from public.organization_role_grants where user_id=$1", [w.other.id])).toEqual([{ role: "advisor" }]);
  });

  it("rolls back a mixed person's earlier grants on a late failure, and retries only that person", async () => {
    // The removal fails after both people's grants and audit inserts.
    await q("alter table public.organization_audit_events add constraint proof_block_revoke check (event_type <> 'organization_role_revoked') not valid");
    const changes = [change(w.outgoing, "records", "add", w.b), change(w.outgoing, "advisor", "remove"),
      change(w.other, "vp", "add"), change(w.incoming, "vp", "remove")];
    const first = await apply(changes);
    expect(first.counts).toEqual({ people: 3, changed: 1, refused: 1, rolesChanged: 1 });
    expect(await q("select role from public.organization_role_grants where user_id=$1", [w.outgoing.id])).toEqual([{ role: "advisor" }]);
    expect(await q("select role from public.member_role_chapters where user_id=$1 and role='records'", [w.outgoing.id])).toEqual([]);
    expect(await q("select action from public.member_admin_audit where detail->>'operationId'=$1", [first.operationId])).toEqual([]);
    await q("alter table public.organization_audit_events drop constraint proof_block_revoke");
    const retry = changes.filter((row) => first.results.some((r) => r.retry && r.userId === row.userId));
    expect((await apply(retry)).counts).toEqual({ people: 1, changed: 1, refused: 0, rolesChanged: 2 });
    expect(await q("select role from public.organization_role_grants where user_id=$1", [w.other.id])).toEqual([{ role: "vp" }]);
  });

  it("journals both scopes during a learning period", async () => {
    await q("insert into private.organization_learning_periods(organization_id,length_days,starts_at,ends_at) values ($1,7,now()-interval '1 day',now()+interval '6 days')", [w.org]);
    await apply([change(w.other, "advisor", "add"), change(w.incoming, "records", "add", w.a)]);
    expect(await q("select action_kind from private.learning_action_journal where organization_id=$1 order by action_kind", [w.org]))
      .toEqual([{ action_kind: "chapter_role_grant" }, { action_kind: "organization_role_grant" }]);
  });
});

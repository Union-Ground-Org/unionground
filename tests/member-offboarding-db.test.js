// @vitest-environment node
//
// #14683 (REQ-UG-OFFICER-OFFBOARDING-AND-BULK-ROLE-CHANGES-20261218),
// slice A: offboarding one departing officer in one confirm
// (20261220202000_member_offboarding.sql).
//
// Offline half: the migration's shape and pins. Live half (disposable loopback
// only, one rolled-back transaction per test): the preview lists the person's
// roles, open cases, open tasks, covered members, invitations they sent and
// sessions; offboarding refuses yourself, a non-Admin, a missing second
// factor, the last organization Admin, the last live Admin of a chapter, a
// running learning period, a stale fingerprint and an incomplete plan; and a
// full offboard removes every role in the organization, gives each case, task
// and covered member to the named person, revokes the Admin invitation and
// keeps the member invitation, ends the sessions, keeps the membership and
// writes one audit row, with the deferred chapter last-Admin guard holding at
// commit.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { authBookkeepingExclusiveAfterGate, helperFirst, parseFunctions } from "../scripts/account-case-graph-inventory.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const sql = loadMigrationSql("member_offboarding");
const functions = parseFunctions(sql);
const source = (name) => functions.find((fn) => fn.name === name)?.source ?? "";

describe("member offboarding migration (offline)", () => {
  it("is one bounded transaction behind exact predecessor guards on both audit checks", () => {
    const code = stripComments(sql).replace(/\s+/g, " ").trim();
    expect(code.startsWith("begin;")).toBe(true);
    expect(code.endsWith("commit;")).toBe(true);
    expect(code).toContain("set local lock_timeout = '5s';");
    for (const name of ["organization_audit_events_event_type_check", "organization_audit_events_metadata_keys"]) {
      expect(code).toContain(`con.conname = '${name}'`);
      expect(code).toContain(`raise exception 'unreviewed constraint: ${name}'`);
      expect(code).toContain(`drop constraint ${name}, add constraint ${name}`);
    }
    expect(code).toContain("'member_offboarded'::text])))");
    expect(code).toContain("'operationId'::text, 'counts'::text]) = '{}'::jsonb))");
  });

  it("gates the writer first and takes the exclusive Auth bookkeeping lock before it ends sessions", () => {
    const offboard = source("public.offboard_member");
    expect(helperFirst(offboard)).toBe(true);
    expect(authBookkeepingExclusiveAfterGate(offboard)).toBe(true);
    expect(offboard).toContain("perform private.lock_case_graph(array[p_user_id], array[]::uuid[]);");
    const tenant = offboard.indexOf("'organization-role:'");
    expect(tenant).toBeGreaterThan(offboard.indexOf("pg_advisory_xact_lock(509, 701)"));
    expect(offboard.indexOf("'chapter-last-admin:'")).toBeGreaterThan(tenant);
    // The preview is recomputed under the locks before anything changes.
    expect(offboard.indexOf("private.member_offboarding_state(org, p_user_id)")).toBeGreaterThan(offboard.indexOf("'chapter-last-admin:'"));
    expect(offboard.indexOf("preview again")).toBeLessThan(offboard.indexOf("update public.member_cases"));
    // No successor is granted here.
    expect(offboard).not.toMatch(/insert\s+into\s+public\.(?:member_role_chapters|organization_role_grants|member_roles)/i);
    // The membership is kept: its one write clears a budget office.
    expect(offboard).not.toMatch(/update\s+public\.organization_memberships/i);
    expect([...stripComments(offboard).matchAll(/update\s+public\.member_chapter_memberships\s+set\s+([a-z_]+\s*=\s*[a-z]+)/gi)].map((m) => m[1]))
      .toEqual(["budget_office = null"]);
  });

  it("relaxes the task trigger's assignee check only for the task offboarding names", () => {
    const trigger = source("private.prepare_chapter_task");
    expect(stripComments(sql)).toContain("is distinct from '75539d3156e2fca79c704d31480ffc09'");
    expect(trigger).toContain("if tg_op = 'UPDATE' and caller is not null and not automation_update\n     and coalesce(pg_catalog.current_setting('sg.offboarding_task', true), '') = new.id::text then");
    expect(trigger).toContain("raise exception 'assignee must be a member of your chapter'");
    expect(trigger).toContain("raise exception 'task ownership fields are immutable'");
    // No function name in the trigger's text pulls offboarding into the
    // account lifecycle trigger graph.
    expect(trigger).not.toMatch(/offboard_member|member_offboarding/);
    const offboard = source("public.offboard_member");
    const set = offboard.indexOf("set_config('sg.offboarding_task', task_row.id::text, true)");
    expect(set).toBeGreaterThan(0);
    expect(offboard.indexOf("update public.chapter_tasks set assignee_id = new_ids[1]")).toBeGreaterThan(set);
    expect(offboard.indexOf("set_config('sg.offboarding_task', '', true)")).toBeGreaterThan(offboard.indexOf("update public.chapter_tasks set assignee_id"));
  });

  it("grants both entry points to authenticated only and keeps the helpers private", () => {
    const code = stripComments(sql).replace(/\s+/g, " ");
    for (const sig of ["public.preview_member_offboarding(uuid)", "public.offboard_member(uuid, jsonb, text)"]) {
      expect(code).toContain(`revoke all on function ${sig} from public, anon, authenticated, service_role;`);
      expect(code).toContain(`grant execute on function ${sig} to authenticated;`);
    }
    for (const sig of ["private.member_offboarding_organization(uuid)", "private.member_offboarding_state(uuid, uuid)", "private.member_offboarding_live_member(uuid, text, uuid)"]) {
      expect(code).toContain(`revoke all on function ${sig} from public, anon, authenticated, service_role;`);
      expect(code).not.toContain(`grant execute on function ${sig}`);
    }
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("member offboarding on a disposable database", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "member-offboarding-proof" });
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
  const preview = (user = w.officer, as = w.admin) => one("select public.preview_member_offboarding($1) as r", [user.id], as);
  const offboard = (plan, expected, user = w.officer, as = w.admin) =>
    call("select public.offboard_member($1, $2::jsonb, $3) as r", [user.id, JSON.stringify(plan), expected], as);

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
      if (role === "steward") {
        await c.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'steward',$3)", [user.id, chapter, w.units[chapter]]);
      }
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }
  async function openCase(owner, chapter, { steward = null, coordinator = null, status = "active" } = {}) {
    const id = randomUUID();
    await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,deadline,
        steward_user_id,coordinator_user_id,steward_name,coordinator_name)
      values ($1,$2,$3,'Offboarding practice case','other',$4,$5,'Step 1','Article 5',$8,current_date+10,$6,$7,
        (select full_name from public.member_profiles where id=$6),(select full_name from public.member_profiles where id=$7))`,
    [id, owner.id, `OFF-${id.slice(0, 8)}`, w.org, chapter, steward?.id ?? null, coordinator?.id ?? null, status]);
    return id;
  }
  async function task(chapter, assignees, { status = "to_do" } = {}) {
    const id = randomUUID();
    // The task triggers stamp the signed-in author.
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: w.admin.id, session_id: w.admin.session, aal: "aal2" })]);
    // The trigger files a new task in the author's selected chapter and
    // takes its primary assignee from there, so both select it meanwhile.
    const selected = (await q("select id, chapter_id from public.member_profiles where id = any($1)", [[w.admin.id, assignees[0].id]]));
    await c.query("update public.member_profiles set chapter_id=$2 where id = any($1)", [[w.admin.id, assignees[0].id], chapter]);
    await c.query("insert into public.chapter_tasks(id,chapter_id,title,created_by,updated_by,workstream,status,priority,assignee_id) values ($1,$2,'Offboarding practice task',$3,$3,'General',$4,'medium',$5)",
      [id, chapter, w.admin.id, status, assignees[0].id]);
    for (const row of selected) await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [row.id, row.chapter_id]);
    await c.query("select set_config('sg.setting_task_assignees','1',true)");
    await c.query("delete from public.chapter_task_assignments where task_id=$1", [id]);
    for (const [position, assignee] of assignees.entries()) {
      await c.query("insert into public.chapter_task_assignments(task_id,chapter_id,assignee_id,position,assigned_by) values ($1,$2,$3,$4,$5)", [id, chapter, assignee.id, position, w.admin.id]);
    }
    await c.query("select set_config('sg.setting_task_assignees','',true)");
    return id;
  }
  async function invitation(inviter, chapter, role) {
    const id = randomUUID();
    await c.query(`insert into public.member_invitations(id,normalized_email,full_name,first_name,initials,chapter_id,initial_role,locale,token_hash,status,invited_by,expires_at)
      values ($1,$2,'Fictional Invitee','Fictional','FI',$3,$4,'en',$5,'pending',$6,now() + interval '7 days')`,
    [id, `invitee-${id.slice(0, 8)}@example.invalid`, chapter, role, id.replace(/-/g, "").padEnd(64, "a"), inviter.id]);
    return id;
  }
  // The plan the Admin would send, giving everything to the named people.
  function fullPlan(state) {
    return {
      cases: state.cases.map((item) => ({
        caseId: item.caseId,
        ...(item.steward ? { stewardUserId: w.steward2.id } : {}),
        ...(item.coordinator ? { coordinatorUserId: w.coordinator2.id } : {}),
      })),
      tasks: state.tasks.map((item) => ({ taskId: item.taskId, assigneeUserId: (item.chapterId === w.b ? w.memberB : w.memberA).id })),
      coverage: state.coverage.map((item) => ({ chapterId: item.chapterId, memberUserId: item.memberUserId, stewardUserId: w.steward2.id })),
    };
  }

  beforeEach(async () => {
    await c.query("begin");
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), a: `offboard-a-${suffix}`, b: `offboard-b-${suffix}`, units: {} };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Larch union')", [w.org, `offboard-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$3,98611), ($2,$2,$2,$3,98612)", [w.a, w.b, w.org]);
    await c.query("insert into public.chapter_workstreams(chapter_id,name) values ($1,'General'), ($2,'General') on conflict(chapter_id,name) do nothing", [w.a, w.b]);
    // Each chapter is created with its default unit.
    for (const chapter of [w.a, w.b]) {
      w.units[chapter] = (await q("select id from private.chapter_units where chapter_id=$1 and is_default", [chapter]))[0].id;
    }
    w.admin = await person([w.a, w.b], { orgRoles: ["admin"], chapterRoles: [["admin", w.a]], name: "Fictional Admin" });
    w.officer = await person([w.a, w.b], {
      orgRoles: ["coordinator"],
      chapterRoles: [["admin", w.a], ["steward", w.a], ["secretary", w.b]],
      name: "Fictional Departing Officer",
    });
    w.steward2 = await person([w.a], { chapterRoles: [["steward", w.a]], name: "Fictional Steward" });
    w.coordinator2 = await person([w.a, w.b], { orgRoles: ["coordinator"], name: "Fictional Coordinator" });
    w.memberA = await person([w.a], { name: "Fictional Member" });
    w.plain = await person([w.a], { name: "Fictional Plain Member" });
    w.memberB = await person([w.b], { name: "Fictional Member B" });
    w.caseSteward = await openCase(w.memberA, w.a, { steward: w.officer, coordinator: w.coordinator2 });
    w.caseBoth = await openCase(w.memberA, w.a, { steward: w.officer, coordinator: w.officer });
    w.caseResolved = await openCase(w.memberA, w.a, { steward: w.officer, status: "resolved" });
    w.taskShared = await task(w.a, [w.officer, w.steward2]);
    w.taskDone = await task(w.a, [w.officer], { status: "done" });
    await c.query("insert into public.member_steward_relationships(organization_id,chapter_id,member_user_id,steward_user_id) values ($1,$2,$3,$4)", [w.org, w.a, w.memberA.id, w.officer.id]);
    w.adminInvite = await invitation(w.officer, w.a, "admin");
    w.memberInvite = await invitation(w.officer, w.a, null);
    // A second sign-in on another device.
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal1',now(),now())", [randomUUID(), w.officer.id]);
  });
  afterEach(async () => { await c.query("rollback"); });

  it("previews every role, open case, open task, covered member, invitation and session", async () => {
    const state = await preview();
    expect(state).toMatchObject({
      organizationId: w.org,
      userId: w.officer.id,
      fullName: "Fictional Departing Officer",
      organizationRoles: ["coordinator"],
      chapterRoles: [
        { chapterId: w.a, role: "admin", unitId: null, committeeId: null },
        { chapterId: w.a, role: "steward", unitId: w.units[w.a], committeeId: null },
        { chapterId: w.b, role: "secretary", unitId: null, committeeId: null },
      ],
      stewardUnits: [],
      regions: [],
      coverage: [{ chapterId: w.a, memberUserId: w.memberA.id, memberName: "Fictional Member" }],
      scimManaged: false,
      blocked: [],
      sessions: 2,
      fingerprint: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
    expect(state.cases.map((item) => [item.caseId, item.steward, item.coordinator]).sort()).toEqual(
      [[w.caseSteward, true, false], [w.caseBoth, true, true]].sort());
    expect(state.tasks.map((item) => item.taskId)).toEqual([w.taskShared]);
    expect(state.invitations.map((item) => [item.invitationId, item.initialRole, item.action]).sort()).toEqual(
      [[w.adminInvite, "admin", "revoke"], [w.memberInvite, null, "keep"]].sort());
    // A new sign-in does not force a new preview; a change to the work does.
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal1',now(),now())", [randomUUID(), w.officer.id]);
    const again = await preview();
    expect(again.sessions).toBe(3);
    expect(again.fingerprint).toBe(state.fingerprint);
    await c.query("update public.member_cases set status='resolved' where id=$1", [w.caseSteward]);
    expect((await preview()).fingerprint).not.toBe(state.fingerprint);
  });

  it("refuses yourself, a non-Admin, a missing second factor and a person outside the organization", async () => {
    expect(await call("select public.preview_member_offboarding($1)", [w.admin.id], w.admin))
      .toMatchObject({ ok: false, code: "42501", message: "you cannot offboard yourself" });
    expect(await call("select public.offboard_member($1, '{}'::jsonb, 'x')", [w.admin.id], w.admin))
      .toMatchObject({ ok: false, code: "42501", message: "you cannot offboard yourself" });
    // A coordinator is not an Admin.
    expect(await call("select public.preview_member_offboarding($1)", [w.officer.id], w.coordinator2))
      .toMatchObject({ ok: false, code: "42501", message: "organization admin required" });
    expect(await call("select public.offboard_member($1, '{}'::jsonb, 'x')", [w.officer.id], w.coordinator2))
      .toMatchObject({ ok: false, code: "42501", message: "organization admin required" });
    // An Admin signed in without the second factor.
    expect(await call("select public.preview_member_offboarding($1)", [w.officer.id], w.admin, { aal: "aal1" }))
      .toMatchObject({ ok: false, code: "42501", message: "organization admin required" });
    expect(await call("select public.offboard_member($1, '{}'::jsonb, 'x')", [w.officer.id], w.admin, { aal: "aal1" }))
      .toMatchObject({ ok: false, code: "42501", message: "organization admin required" });
    expect(await call("select public.preview_member_offboarding($1)", [w.officer.id], null))
      .toMatchObject({ ok: false, code: "42501" });
    // A person of another organization gets the answer of an unknown id.
    const stranger = await call("select public.preview_member_offboarding($1)", [randomUUID()], w.admin);
    expect(stranger).toMatchObject({ ok: false, code: "22023", message: "active organization membership required" });
    await c.query("update public.organization_memberships set status='revoked', revoked_at=now() where organization_id=$1 and user_id=$2", [w.org, w.plain.id]);
    expect(await call("select public.preview_member_offboarding($1)", [w.plain.id], w.admin))
      .toMatchObject({ ok: false, code: stranger.code, message: stranger.message });
    expect(await q("select count(*)::int n from public.organization_audit_events where organization_id=$1 and event_type='member_offboarded'", [w.org])).toEqual([{ n: 0 }]);
  });

  it("offboards: roles removed, work handed over, Admin invitation revoked, sessions ended, membership kept, one audit row", async () => {
    const state = await preview();
    const done = await call("select public.offboard_member($1, $2::jsonb, $3) as r", [w.officer.id, JSON.stringify(fullPlan(state)), state.fingerprint], w.admin);
    expect(done, JSON.stringify(done)).toMatchObject({ ok: true });
    expect(done.value).toMatchObject({
      organizationId: w.org, userId: w.officer.id, offboarded: true, operationId: expect.any(String),
      counts: { cases: 2, tasks: 1, coverage: 1, invitationsRevoked: 1, invitationsKept: 1, chapterRoles: 3, organizationRoles: 1, sessions: 2, casesUnassigned: 0, coverageRemoved: 0, handoffsCancelled: 0, budgetOffices: 0, caseAccessRevoked: 0, leadershipClaimsRejected: 0 },
    });
    const operation = done.value.operationId;

    // Every role in the organization is gone, with its unit scope.
    expect(await q("select count(*)::int n from public.organization_role_grants where user_id=$1", [w.officer.id])).toEqual([{ n: 0 }]);
    expect(await q("select count(*)::int n from public.member_role_chapters where user_id=$1", [w.officer.id])).toEqual([{ n: 0 }]);
    expect(await q("select count(*)::int n from private.chapter_role_scopes where user_id=$1", [w.officer.id])).toEqual([{ n: 0 }]);
    expect(await q("select count(*)::int n from public.member_roles where user_id=$1", [w.officer.id])).toEqual([{ n: 0 }]);
    // Cases: each role the person held goes to the named person; the other role stays.
    expect(await q("select id, steward_user_id, coordinator_user_id, steward_name, coordinator_name from public.member_cases where id = any($1) order by id",
      [[w.caseSteward, w.caseBoth]])).toEqual([
      { id: w.caseSteward, steward_user_id: w.steward2.id, coordinator_user_id: w.coordinator2.id, steward_name: "Fictional Steward", coordinator_name: "Fictional Coordinator" },
      { id: w.caseBoth, steward_user_id: w.steward2.id, coordinator_user_id: w.coordinator2.id, steward_name: "Fictional Steward", coordinator_name: "Fictional Coordinator" },
    ].sort((x, y) => x.id.localeCompare(y.id)));
    expect(await q("select steward_user_id from public.member_cases where id=$1", [w.caseResolved])).toEqual([{ steward_user_id: w.officer.id }]);
    expect(await q("select count(*)::int n from public.member_case_assignment_audit where case_id = any($1) and actor_id=$2", [[w.caseSteward, w.caseBoth], w.admin.id])).toEqual([{ n: 2 }]);
    // Tasks: the person is replaced in place; a done task is left alone.
    expect(await q("select assignee_id, position from public.chapter_task_assignments where task_id=$1 order by position", [w.taskShared]))
      .toEqual([{ assignee_id: w.memberA.id, position: 0 }, { assignee_id: w.steward2.id, position: 1 }]);
    expect(await q("select assignee_id from public.chapter_tasks where id=$1", [w.taskShared])).toEqual([{ assignee_id: w.memberA.id }]);
    expect(await q("select assignee_id from public.chapter_task_assignments where task_id=$1", [w.taskDone])).toEqual([{ assignee_id: w.officer.id }]);
    // Coverage moved to the named steward.
    expect(await q("select steward_user_id from public.member_steward_relationships where organization_id=$1 and member_user_id=$2", [w.org, w.memberA.id]))
      .toEqual([{ steward_user_id: w.steward2.id }]);
    // The Admin invitation stops working; the member invitation is kept.
    expect(await q("select id, status, token_hash is null as cleared from public.member_invitations where id = any($1) order by id", [[w.adminInvite, w.memberInvite]]))
      .toEqual([{ id: w.adminInvite, status: "revoked", cleared: true }, { id: w.memberInvite, status: "pending", cleared: false }].sort((x, y) => x.id.localeCompare(y.id)));
    expect(await q("select action, detail->>'operationId' op from public.member_invitation_audit where invitation_id=$1", [w.adminInvite]))
      .toEqual([{ action: "invite_revoked", op: operation }]);
    // Sessions ended; the memberships stay.
    expect(await q("select count(*)::int n from auth.sessions where user_id=$1", [w.officer.id])).toEqual([{ n: 0 }]);
    expect(await q("select status from public.organization_memberships where organization_id=$1 and user_id=$2", [w.org, w.officer.id])).toEqual([{ status: "active" }]);
    expect(await q("select chapter_id, status from public.member_chapter_memberships where user_id=$1 order by chapter_id", [w.officer.id]))
      .toEqual([{ chapter_id: w.a, status: "active" }, { chapter_id: w.b, status: "active" }]);
    // One offboarding audit row, and the child audit rows carry its operation id.
    expect(await q("select actor_user_id, idempotency_key, metadata from public.organization_audit_events where organization_id=$1 and event_type='member_offboarded'", [w.org]))
      .toEqual([{ actor_user_id: w.admin.id, idempotency_key: operation, metadata: {
        organizationId: w.org, userId: w.officer.id, operationId: operation,
        counts: { cases: 2, tasks: 1, coverage: 1, invitationsRevoked: 1, invitationsKept: 1, chapterRoles: 3, organizationRoles: 1, sessions: 2, casesUnassigned: 0, casesWithoutAnyone: 0, coverageRemoved: 0, handoffsCancelled: 0, budgetOffices: 0, caseAccessRevoked: 0, leadershipClaimsRejected: 0 },
      } }]);
    expect(await q("select metadata->>'role' role from public.organization_audit_events where organization_id=$1 and event_type='organization_role_revoked' and metadata->>'operationId'=$2", [w.org, operation]))
      .toEqual([{ role: "coordinator" }]);
    expect(await q("select detail->>'chapterId' chapter, detail->>'role' role from public.member_admin_audit where target_user=$1 and action='revoke_role' and detail->>'operationId'=$2 order by 1, 2", [w.officer.id, operation]))
      .toEqual([{ chapter: w.a, role: "admin" }, { chapter: w.a, role: "steward" }, { chapter: w.b, role: "secretary" }]);
    // Every deferred guard holds at commit, z97_chapter_keeps_an_admin included.
    await c.query("set constraints all immediate");
    expect((await preview()).blocked).toEqual([]);
  });

  it("hands over across chapters and clears what would outlive the roles", async () => {
    // The Admin has chapter A selected; the officer is the primary assignee
    // of a chapter B task, handed to a member whose selected chapter is B.
    w.taskB = await task(w.b, [w.officer]);
    // A member who left chapter A: their coverage and open case can take no successor.
    const gone = await person([w.a], { name: "Fictional Former Member" });
    const goneCase = await openCase(gone, w.a, { steward: w.officer, coordinator: w.coordinator2 });
    await c.query("insert into public.member_steward_relationships(organization_id,chapter_id,member_user_id,steward_user_id) values ($1,$2,$3,$4)", [w.org, w.a, gone.id, w.officer.id]);
    await c.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [gone.id, w.a]);
    // Pending handoffs to and from the officer.
    const handoffTo = randomUUID();
    const handoffFrom = randomUUID();
    await c.query(`insert into public.member_handoffs(id,organization_id,chapter_id,member_user_id,from_steward_id,to_steward_id,initiated_by,status,idempotency_key)
      values ($1,$3,$4,$5,$6,$7,$6,'pending',$1), ($2,$3,$4,$8,$7,$6,$7,'pending',$2)`,
    [handoffTo, handoffFrom, w.org, w.a, w.plain.id, w.steward2.id, w.officer.id, w.memberA.id]);
    // The chapter B budget office, an open restricted-case access grant and a
    // pending claim to lead chapter B.
    await c.query("update public.member_chapter_memberships set budget_office='treasurer' where user_id=$1 and chapter_id=$2", [w.officer.id, w.b]);
    const grant = randomUUID();
    await c.query("insert into public.casework_access_grants(id,case_id,organization_id,chapter_id,grantee_user_id,granted_by,reason) values ($1,$2,$3,$4,$5,$6,'Fictional access reason')",
      [grant, w.caseSteward, w.org, w.a, w.officer.id, w.admin.id]);
    const claim = randomUUID();
    await c.query(`insert into public.chapter_leadership_claims(id,organization_id,chapter_id,claimant_user_id,status,inactivity_months,cooling_off_hours,inactive_leader_count,activity_cutoff,claimed_at,effective_at)
      values ($1,$2,$3,$4,'pending',6,72,1,now() - interval '6 months',now(),now() + interval '72 hours')`, [claim, w.org, w.b, w.officer.id]);

    const state = await preview();
    expect(state.tasks.map((item) => [item.taskId, item.chapterId]).sort()).toEqual([[w.taskShared, w.a], [w.taskB, w.b]].sort());
    expect(state.coverage).toEqual([{ chapterId: w.a, memberUserId: w.memberA.id, memberName: "Fictional Member" }]);
    expect(state.staleCoverage).toEqual([{ chapterId: w.a, memberUserId: gone.id }]);
    expect(state.cases.map((item) => item.caseId)).not.toContain(goneCase);
    expect(state.staleCases).toEqual([{ caseId: goneCase, chapterId: w.a, reference: expect.any(String), steward: true, coordinator: false }]);
    expect(state.handoffs.map((item) => item.handoffId).sort()).toEqual([handoffTo, handoffFrom].sort());
    expect(state.budgetOffices).toEqual([{ chapterId: w.b, office: "treasurer" }]);
    expect(state.caseAccess).toEqual([{ grantId: grant, caseId: w.caseSteward, chapterId: w.a }]);
    expect(state.leadershipClaims).toEqual([{ claimId: claim, chapterId: w.b }]);
    // A plan for a stale item is refused: there is nothing to hand over.
    expect(await offboard({ ...fullPlan(state), coverage: [...fullPlan(state).coverage, { chapterId: w.a, memberUserId: gone.id, stewardUserId: w.steward2.id }] }, state.fingerprint))
      .toMatchObject({ ok: false, code: "22023", message: "offboarding plan names an item this person does not hold" });

    const done = await offboard(fullPlan(state), state.fingerprint);
    expect(done, JSON.stringify(done)).toMatchObject({ ok: true });
    const operation = done.value.operationId;
    expect(done.value.counts).toMatchObject({ tasks: 2, coverage: 1, coverageRemoved: 1, casesUnassigned: 1, handoffsCancelled: 2,
      budgetOffices: 1, caseAccessRevoked: 1, leadershipClaimsRejected: 1 });
    // The chapter B task went to the chapter B member, with their name.
    expect(await q("select assignee_id, assignee_name from public.chapter_tasks where id=$1", [w.taskB]))
      .toEqual([{ assignee_id: w.memberB.id, assignee_name: "Fictional Member B" }]);
    expect(await q("select assignee_id from public.chapter_task_assignments where task_id=$1", [w.taskB])).toEqual([{ assignee_id: w.memberB.id }]);
    expect(await q("select current_setting('sg.offboarding_task', true) s")).toEqual([{ s: "" }]);
    // Stale coverage is gone; the stale case lost only the officer's role.
    expect(await q("select count(*)::int n from public.member_steward_relationships where member_user_id=$1", [gone.id])).toEqual([{ n: 0 }]);
    expect(await q("select steward_user_id, steward_name, coordinator_user_id from public.member_cases where id=$1", [goneCase]))
      .toEqual([{ steward_user_id: null, steward_name: null, coordinator_user_id: w.coordinator2.id }]);
    expect(await q("select count(*)::int n from public.member_case_assignment_audit where case_id=$1", [goneCase])).toEqual([{ n: 1 }]);
    // Handoffs cancelled with their audit rows.
    expect(await q("select status from public.member_handoffs where id = any($1)", [[handoffTo, handoffFrom]])).toEqual([{ status: "cancelled" }, { status: "cancelled" }]);
    expect(await q("select count(*)::int n from public.organization_audit_events where organization_id=$1 and event_type='member_handoff_cancelled' and metadata->>'operationId'=$2", [w.org, operation]))
      .toEqual([{ n: 2 }]);
    // Budget office cleared with its ledger row; the membership stays.
    expect(await q("select budget_office, status from public.member_chapter_memberships where user_id=$1 and chapter_id=$2", [w.officer.id, w.b]))
      .toEqual([{ budget_office: null, status: "active" }]);
    expect(await q("select action, metadata->>'fromRole' f, metadata->>'operation' op from public.organization_audit_ledger where organization_id=$1 and event_type='chapter_budget_office'", [w.org]))
      .toEqual([{ action: "revoke", f: "treasurer", op: operation }]);
    // Access grant revoked and audited; claim rejected.
    expect(await q("select revoked_by from public.casework_access_grants where id=$1", [grant])).toEqual([{ revoked_by: w.admin.id }]);
    expect(await q("select count(*)::int n from public.casework_audit_events where entity_id=$1 and event_type='access_revoked'", [grant])).toEqual([{ n: 1 }]);
    expect(await q("select status, decided_by from public.chapter_leadership_claims where id=$1", [claim])).toEqual([{ status: "rejected", decided_by: w.admin.id }]);
    await c.query("set constraints all immediate");
  });

  // #16112, line 4: a case stays with its own chapter when the member moves (#15854).
  it("hands over the case of a member who moved to another chapter to somebody who covers the whole chapter", async () => {
    const moved = await person([w.a], { name: "Fictional Moved Member" });
    const movedCase = await openCase(moved, w.a, { steward: w.officer, coordinator: w.officer });
    // Earlier than this transaction so notify_member_of_case_steward (#14158) does not treat it as just created.
    await c.query("update public.member_cases set created_at=now()-interval '1 minute' where id=$1", [movedCase]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [moved.id, w.b]);
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [moved.id, w.b]);
    await c.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [moved.id, w.a]);
    const birch = await person([w.b], { chapterRoles: [["coordinator", w.b]], name: "Fictional Coordinator of B" });

    // The coordinator part can be handed over; no Steward of A covers more than a unit.
    const state = await preview();
    const row = { caseId: movedCase, chapterId: w.a, reference: expect.any(String) };
    expect(state.cases.find((item) => item.caseId === movedCase)).toEqual({ ...row, steward: false, coordinator: true });
    expect(state.staleCases).toEqual([{ ...row, steward: true, coordinator: false }]);

    const to = (coordinatorUserId) => ({ ...fullPlan(state), cases: fullPlan(state).cases.map((item) => item.caseId === movedCase ? { caseId: movedCase, coordinatorUserId } : item) });
    // Left out, or given to a coordinator of the member's new chapter: refused, and nothing changes.
    expect(await offboard({ ...fullPlan(state), cases: fullPlan(state).cases.filter((item) => item.caseId !== movedCase) }, state.fingerprint))
      .toMatchObject({ ok: false, code: "22023", detail: `case:${movedCase}` });
    expect(await offboard(to(birch.id), state.fingerprint)).toMatchObject({ ok: false, code: "23514", detail: `case:${movedCase}` });
    expect(await q("select steward_user_id, coordinator_user_id from public.member_cases where id=$1", [movedCase]))
      .toEqual([{ steward_user_id: w.officer.id, coordinator_user_id: w.officer.id }]);

    const done = await offboard(to(w.coordinator2.id), state.fingerprint);
    expect(done, JSON.stringify(done)).toMatchObject({ ok: true });
    expect(await q("select steward_user_id, coordinator_user_id from public.member_cases where id=$1", [movedCase]))
      .toEqual([{ steward_user_id: null, coordinator_user_id: w.coordinator2.id }]);
    // The case stands in both lists, and still everybody hears of it once.
    const told = await q(`select user_id, copy_key from public.member_notifications
      where user_id = any($1) and kind='cases' and copy_key like 'case.%' order by copy_key`, [[w.officer.id, w.coordinator2.id, moved.id]]);
    expect(told.filter((row) => row.user_id === moved.id)).toEqual([{ user_id: moved.id, copy_key: "case.steward_changed" }]);
    expect(told.filter((row) => row.user_id === w.coordinator2.id)).toHaveLength(1);
    expect(told.filter((row) => row.user_id === w.officer.id)).toEqual([]);
    // Somebody holds it, so it is not named as a case without anyone.
    expect(done.value.counts).toMatchObject({ casesUnassigned: 1, casesWithoutAnyone: 0 });
    expect(done.value.casesWithoutAnyone).toEqual([]);
  });

  it("clears both roles on the case of somebody who left the union, and lets the offboarding finish when nobody can take one", async () => {
    const left = await person([w.a], { name: "Fictional Former Member" });
    const leftCase = await openCase(left, w.a, { steward: w.officer, coordinator: w.officer });
    await c.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [left.id]);
    await c.query("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1 and organization_id=$2", [left.id, w.org]);
    const state = await preview();
    expect(state.cases.map((item) => item.caseId)).not.toContain(leftCase);
    expect(state.staleCases).toEqual([{ caseId: leftCase, chapterId: w.a, reference: expect.any(String), steward: true, coordinator: true }]);
    const done = await offboard(fullPlan(state), state.fingerprint);
    expect(done, JSON.stringify(done)).toMatchObject({ ok: true });
    // An Admin with no part in the case reads the number, not which case; the audit row keeps the number.
    expect(done.value.counts).toMatchObject({ casesUnassigned: 1, casesWithoutAnyone: 1 });
    expect(done.value.casesWithoutAnyone).toEqual([]);
    expect(JSON.stringify(done.value)).not.toContain(leftCase);
    expect(await q("select (metadata->'counts'->>'casesWithoutAnyone')::int n from public.organization_audit_events where organization_id=$1 and event_type='member_offboarded'", [w.org])).toEqual([{ n: 1 }]);
  });

  // #16158: a restricted case the Admin cannot open has a number instead of its
  // reference, in every list, and its chapter only where that says nothing.
  describe("a restricted case in the preview", () => {
    const REF = (id) => `OFF-${id.slice(0, 8)}`;
    const quiet = async (work) => { await c.query("set local session_replication_role=replica"); await work(); await c.query("set local session_replication_role=origin"); };
    const restrict = (id) => quiet(() => c.query("update public.member_cases set is_restricted=true, restriction_reason='Fictional reason', restricted_by=$2, restricted_at=now() where id=$1", [id, w.admin.id]));
    const grant = (id) => c.query("insert into public.casework_access_grants(case_id,organization_id,chapter_id,grantee_user_id,granted_by,reason) values ($1,$2,(select chapter_id from public.member_cases where id=$1),$3,$4,'Fictional reason')", [id, w.org, w.officer.id, w.admin.id]);
    // Enough active members that the chapter's name says nothing about a person.
    const crowd = (chapter) => quiet(async () => {
      const ids = Array.from({ length: 30 }, () => randomUUID());
      await c.query("insert into auth.users(id,email) select id, id||'@example.invalid' from unnest($1::uuid[]) id", [ids]);
      await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) select id,$2,'active' from unnest($1::uuid[]) id", [ids, chapter]);
    });
    const rows = (state, id) => [...state.cases, ...state.staleCases].filter((item) => item.caseId === id);

    it("names no reference to an Admin who cannot open it, keeps the others, and still hands the case over", async () => {
      await crowd(w.a);
      const moved = await person([w.a], { name: "Fictional Moved Member" });
      const cleared = await openCase(moved, w.a, { steward: w.officer });
      await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [moved.id, w.b]);
      await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [moved.id, w.b]);
      await c.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [moved.id, w.a]);
      const other = await openCase(w.memberA, w.a, { steward: w.steward2, coordinator: w.coordinator2 });
      for (const id of [w.caseBoth, cleared, other]) await restrict(id);
      for (const id of [w.caseBoth, other]) await grant(id);

      const state = await preview();
      const text = JSON.stringify(state);
      for (const id of [w.caseBoth, cleared, other]) expect(text).not.toContain(REF(id));
      expect(text).not.toContain("seal");
      const hidden = [w.caseBoth, cleared, other].sort();
      const number = (id) => hidden.indexOf(id) + 1;
      expect(rows(state, w.caseBoth)).toEqual([expect.objectContaining({ restrictedNumber: number(w.caseBoth), reference: `Restricted ${number(w.caseBoth)}`, chapterId: w.a, steward: true, coordinator: true })]);
      expect(rows(state, cleared)).toEqual([expect.objectContaining({ restrictedNumber: number(cleared), chapterId: w.a })]);
      // The list of lost access prints its id, so the number stands there, the same one.
      expect(state.caseAccess.map((item) => item.caseId).sort()).toEqual([number(w.caseBoth), number(other)].map(String).sort());
      expect(text).not.toContain(other);
      expect(rows(state, w.caseSteward)).toEqual([expect.objectContaining({ reference: REF(w.caseSteward) })]);
      expect(rows(state, w.caseSteward)[0]).not.toHaveProperty("restrictedNumber");

      // A successor who cannot take it is refused by the case's id alone.
      const plan = fullPlan(state);
      const wrong = { ...plan, cases: plan.cases.map((item) => item.caseId === w.caseBoth ? { ...item, stewardUserId: w.plain.id } : item) };
      const refused = await offboard(wrong, state.fingerprint);
      expect(refused).toMatchObject({ ok: false, detail: `case:${w.caseBoth}` });
      expect(JSON.stringify(refused)).not.toContain("OFF-");
      const done = await offboard(plan, state.fingerprint);
      expect(done, JSON.stringify(done)).toMatchObject({ ok: true });
      expect((await q("select steward_user_id s, coordinator_user_id k from public.member_cases where id=$1", [w.caseBoth]))[0]).toEqual({ s: w.steward2.id, k: w.coordinator2.id });
    });

    it("keeps the reference for an Admin who can open it", async () => {
      await restrict(w.caseSteward);
      expect(rows(await preview(), w.caseSteward)[0]).toMatchObject({ restrictedNumber: 1 });
      await quiet(() => c.query("update public.member_cases set coordinator_user_id=$2 where id=$1", [w.caseSteward, w.admin.id]));
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'coordinator',$2) on conflict do nothing", [w.admin.id, w.a]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'coordinator',$2)", [w.admin.id, w.a]);
      expect((await call("select reference from public.member_cases where id=$1", [w.caseSteward], w.admin)).value).toBe(REF(w.caseSteward));
      const [row] = rows(await preview(), w.caseSteward);
      expect(row.reference).toBe(REF(w.caseSteward));
      expect(row).not.toHaveProperty("restrictedNumber");
    });

    it("holds back a chapter so small that it would show whose case it is, in the Admin's language", async () => {
      await restrict(w.caseBoth);
      await grant(w.caseBoth);
      const small = await preview();
      expect(rows(small, w.caseBoth)[0]).toMatchObject({ chapterHidden: true, chapterId: "Chapter not shown", restrictedNumber: 1 });
      expect(small.caseAccess[0]).toMatchObject({ chapterHidden: true, chapterId: "Chapter not shown", caseId: "1" });
      expect(rows(small, w.caseSteward)[0]).toMatchObject({ chapterId: w.a });
      await c.query("update public.member_profiles set language='es' where id=$1", [w.admin.id]);
      expect(rows(await preview(), w.caseBoth)[0]).toMatchObject({ chapterId: "Capítulo no mostrado", reference: "Restringido 1" });
      await crowd(w.a);
      expect(rows(await preview(), w.caseBoth)[0]).toMatchObject({ chapterId: w.a });
      expect(rows(await preview(), w.caseBoth)[0]).not.toHaveProperty("chapterHidden");
    });

    it("gives a fingerprint that changes with the hidden case and cannot be worked out from the answer", async () => {
      await restrict(w.caseBoth);
      const first = await preview();
      expect((await preview()).fingerprint).toBe(first.fingerprint);
      const { fingerprint, sessions, ...shown } = first;
      expect(sessions).toBeGreaterThan(0);
      const [{ guess }] = await q("select pg_catalog.md5($1::jsonb::text) guess", [JSON.stringify({ ...shown, cases: shown.cases.map((item) => item.caseId === w.caseBoth
        ? { caseId: item.caseId, chapterId: w.a, reference: null, seal: null, steward: item.steward, coordinator: item.coordinator } : { ...item, seal: null }) })]);
      expect(guess).not.toBe(fingerprint);
      await quiet(() => c.query("update public.member_cases set reference='OFF-CHANGED' where id=$1", [w.caseBoth]));
      const second = await preview();
      expect(second.fingerprint).not.toBe(fingerprint);
      expect(JSON.stringify(second)).not.toContain("OFF-CHANGED");
      expect(await offboard(fullPlan(first), fingerprint)).toMatchObject({ ok: false, message: expect.stringContaining("preview again") });
    });
  });

  // December 24, 2026: named only to somebody who can open the case, a restricted one to nobody.
  it("names a case nobody holds only to an Admin who can open it, never a restricted one, and refuses a President", async () => {
    // Nobody coordinates chapter A but the leaving officer; the Admin may get that role below.
    await c.query("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='coordinator'", [w.org, w.coordinator2.id]);
    const moved = await person([w.a], { name: "Fictional Moved Member" });
    const open = await openCase(moved, w.a, { steward: w.officer });
    const restricted = await openCase(moved, w.a, { steward: w.officer });
    await c.query("set local session_replication_role=replica");
    await c.query("update public.member_cases set is_restricted=true, restriction_reason='Fictional reason', restricted_by=$2, restricted_at=now() where id=$1", [restricted, w.admin.id]);
    await c.query("set local session_replication_role=origin");
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [moved.id, w.b]);
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [moved.id, w.b]);
    await c.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [moved.id, w.a]);
    const answer = async () => {
      await c.query("savepoint answer");
      const state = await preview();
      // fullPlan names coordinator2, who no longer coordinates: the officer's own coordinator part goes to a new one.
      const next = await person([w.a], { orgRoles: ["coordinator"], name: "Fictional New Coordinator" });
      const plan = fullPlan(state);
      plan.cases = plan.cases.map((item) => item.coordinatorUserId ? { ...item, coordinatorUserId: next.id } : item);
      const done = await offboard(plan, state.fingerprint);
      expect(done, JSON.stringify(done)).toMatchObject({ ok: true });
      await c.query("rollback to savepoint answer"); await c.query("release savepoint answer");
      return done.value;
    };
    // An Admin with no part in either case: the number and nothing else.
    const outside = await answer();
    expect(outside.counts.casesWithoutAnyone).toBe(2);
    expect(outside.casesWithoutAnyone).toEqual([]);
    for (const id of [open, restricted]) { expect(JSON.stringify(outside)).not.toContain(id); expect(JSON.stringify(outside)).not.toContain(`OFF-${id.slice(0, 8)}`); }
    // The same Admin, also a coordinator of the chapter: the case they can open, never the restricted one.
    await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'coordinator',$2) on conflict do nothing", [w.admin.id, w.a]);
    await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'coordinator',$2)", [w.admin.id, w.a]);
    const inside = await answer();
    expect(inside.counts.casesWithoutAnyone).toBe(2);
    expect(inside.casesWithoutAnyone).toEqual([{ caseId: open, chapterId: w.a, reference: `OFF-${open.slice(0, 8)}` }]);
    expect(JSON.stringify(inside)).not.toContain(restricted);
    // A President, who is not on the case, gets no answer at all.
    const president = await person([w.a], { orgRoles: ["vp"], name: "Fictional President" });
    const state = await preview();
    const refused = await offboard(fullPlan(state), state.fingerprint, w.officer, president);
    expect(refused).toMatchObject({ ok: false, code: "42501" });
    expect(JSON.stringify(refused)).not.toMatch(/OFF-/);
  });

  // An acting coordinator's term ends with the role they stand in for.
  it("does not leave a moved member's case to an acting coordinator or to the member", async () => {
    await c.query("delete from public.organization_role_grants where organization_id=$1 and role='coordinator'", [w.org]);
    await c.query("update public.member_cases set status='resolved' where id=$1", [w.caseBoth]);
    for (const sql of ["insert into public.member_roles(user_id,role,chapter_id) values ($1,'coordinator',$2) on conflict do nothing", "insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'coordinator',$2)"]) await c.query(sql, [w.officer.id, w.a]);
    // The member also holds the coordinator role for the whole union: not for their own case.
    const moved = await person([w.a], { orgRoles: ["coordinator"], name: "Fictional Moved Member" });
    const movedCase = await openCase(moved, w.a, { coordinator: w.officer });
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [moved.id, w.b]);
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [moved.id, w.b]);
    await c.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [moved.id, w.a]);
    const acting = await person([w.a], { name: "Fictional Acting Coordinator" });
    await c.query(`insert into private.acting_officer_terms(organization_id,chapter_id,role,officer_id,user_id,zone,starts_on,through_on,starts_at,ends_at,named_by)
      values ($1,$2,'coordinator',$3,$4,'America/New_York',current_date-1,current_date+5,now()-interval '1 day',now()+interval '5 days',$5)`, [w.org, w.a, w.officer.id, acting.id, w.admin.id]);
    // Both cover the case today, so the helper has to leave them out by itself.
    for (const who of [acting, moved]) {
      expect(await q("select private.role_covers_case($1,'coordinator',$2,$3) v", [who.id, w.a, moved.id])).toEqual([{ v: true }]);
    }
    const state = await preview();
    expect(state.cases.map((item) => item.caseId)).not.toContain(movedCase);
    expect(state.staleCases.map((item) => item.caseId)).toEqual([movedCase]);
    const done = await offboard(fullPlan(state), state.fingerprint);
    expect(done, JSON.stringify(done)).toMatchObject({ ok: true });
    expect(done.value.counts).toMatchObject({ casesUnassigned: 1, casesWithoutAnyone: 1 });
    expect(await q("select coordinator_user_id from public.member_cases where id=$1", [movedCase])).toEqual([{ coordinator_user_id: null }]);
  });

  it("keeps the task trigger's own-chapter assignee rule for every other write", async () => {
    w.taskB = await task(w.b, [w.officer]);
    const claims = JSON.stringify({ role: "authenticated", sub: w.admin.id, session_id: w.admin.session, aal: "aal2" });
    const write = async (setting) => {
      await c.query("savepoint w");
      try {
        await c.query("select set_config('request.jwt.claims', $1, true)", [claims]);
        await c.query("select set_config('sg.offboarding_task', $1, true)", [setting]);
        await c.query("update public.chapter_tasks set assignee_id=$2 where id=$1", [w.taskB, w.memberB.id]);
        await c.query("release savepoint w");
        return "ok";
      } catch (error) {
        await c.query("rollback to savepoint w");
        return error.message;
      }
    };
    // The Admin's selected chapter is A: a chapter B member is refused, as before.
    expect(await write("")).toBe("assignee must be a member of your chapter");
    // A setting naming another task changes nothing.
    expect(await write(w.taskShared)).toBe("assignee must be a member of your chapter");
    // Named, a non-member of the task's chapter is still refused.
    await c.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [w.memberB.id, w.b]);
    expect(await write(w.taskB)).toBe("assignee must be a member of your chapter");
  });

  it("refuses a stale fingerprint and an incomplete or foreign plan, and changes nothing", async () => {
    const state = await preview();
    const plan = fullPlan(state);
    expect(await offboard(plan, "0".repeat(32))).toMatchObject({ ok: false, code: "P0001", detail: "offboarding:preview_again" });
    expect(await offboard(plan, null)).toMatchObject({ ok: false, code: "P0001", detail: "offboarding:preview_again" });
    const missingCase = { ...plan, cases: plan.cases.filter((item) => item.caseId !== w.caseBoth) };
    expect(await offboard(missingCase, state.fingerprint))
      .toMatchObject({ ok: false, code: "22023", message: "every open case needs a new steward or coordinator", detail: `case:${w.caseBoth}` });
    const halfCase = { ...plan, cases: plan.cases.map((item) => (item.caseId === w.caseBoth ? { caseId: item.caseId, stewardUserId: w.steward2.id } : item)) };
    expect(await offboard(halfCase, state.fingerprint))
      .toMatchObject({ ok: false, code: "23514", message: "coordinator is outside case scope or lacks role", detail: `case:${w.caseBoth}` });
    // A plain member cannot take a steward's case or coverage.
    const plainSteward = { ...plan, cases: plan.cases.map((item) => ({ ...item, ...(item.stewardUserId ? { stewardUserId: w.plain.id } : {}) })) };
    expect(await offboard(plainSteward, state.fingerprint)).toMatchObject({ ok: false, code: "23514", message: "steward is outside case scope or lacks role" });
    expect(await offboard({ ...plan, coverage: [] }, state.fingerprint))
      .toMatchObject({ ok: false, code: "22023", message: "every covered member needs a new steward" });
    expect(await offboard({ ...plan, tasks: [] }, state.fingerprint))
      .toMatchObject({ ok: false, code: "22023", message: "every open task needs a new assignee" });
    const selfTask = { ...plan, tasks: plan.tasks.map((item) => ({ ...item, assigneeUserId: w.officer.id })) };
    expect(await offboard(selfTask, state.fingerprint)).toMatchObject({ ok: false, code: "22023", message: "assignee must be a member of the task's chapter" });
    expect(await offboard({ ...plan, cases: [...plan.cases, { caseId: w.caseResolved, stewardUserId: w.steward2.id }] }, state.fingerprint))
      .toMatchObject({ ok: false, code: "22023", message: "offboarding plan names an item this person does not hold" });
    expect(await offboard({ ...plan, extra: [] }, state.fingerprint)).toMatchObject({ ok: false, code: "22023" });
    // Nothing changed.
    expect((await preview()).fingerprint).toBe(state.fingerprint);
    expect(await q("select count(*)::int n from auth.sessions where user_id=$1", [w.officer.id])).toEqual([{ n: 2 }]);
  });

  it("refuses the last live Admin of a chapter until another member is its Admin", async () => {
    await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'admin',$2)", [w.officer.id, w.b]);
    const state = await preview();
    expect(state.blocked).toEqual([{ reason: "last_chapter_admin", chapterId: w.b }]);
    expect(await offboard(fullPlan(state), state.fingerprint)).toMatchObject({
      ok: false, code: "23514", message: "cannot remove the last chapter admin", detail: `chapter:${w.b}`,
    });
    // An Admin of chapter B whose chapter membership ended is not live.
    await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'admin',$2) on conflict do nothing", [w.coordinator2.id, w.b]);
    await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'admin',$2)", [w.coordinator2.id, w.b]);
    await c.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [w.coordinator2.id, w.b]);
    expect((await preview()).blocked).toEqual([{ reason: "last_chapter_admin", chapterId: w.b }]);
    // A live successor Admin, granted the usual way beforehand, unblocks it.
    await c.query("update public.member_chapter_memberships set status='active', revoked_at=null where user_id=$1 and chapter_id=$2", [w.coordinator2.id, w.b]);
    const next = await preview();
    expect(next.blocked).toEqual([]);
    expect(next.fingerprint).not.toBe(state.fingerprint);
    const done = await offboard(fullPlan(next), next.fingerprint);
    expect(done, JSON.stringify(done)).toMatchObject({ ok: true });
    await c.query("set constraints all immediate");
    expect(await q("select user_id from public.member_role_chapters where chapter_id=$1 and role='admin'", [w.b])).toEqual([{ user_id: w.coordinator2.id }]);
  });

  it("blocks a running learning period and the last organization Admin", async () => {
    await c.query("insert into private.organization_learning_periods(organization_id, length_days, starts_at, ends_at) values ($1, 7, now() - interval '1 day', now() + interval '6 days')", [w.org]);
    const running = await preview();
    expect(running.blocked).toEqual([{ reason: "learning_period" }]);
    expect(await offboard(fullPlan(running), running.fingerprint))
      .toMatchObject({ ok: false, code: "55000", message: "offboarding is not available while the learning period runs" });
    expect(await q("select count(*)::int n from public.organization_role_grants where organization_id=$1 and user_id=$2", [w.org, w.officer.id])).toEqual([{ n: 1 }]);
    await c.query("delete from private.organization_learning_periods where organization_id=$1", [w.org]);

    // Through the RPC the caller is always a second active Admin, so the
    // organization rule is read where it is decided: the state both entry
    // points compute. Admin grants count only with an active membership.
    await c.query("select set_config('request.jwt.claims', '', true)");
    await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$3)", [w.org, w.officer.id, w.admin.id]);
    const state = async () => (await q("select private.member_offboarding_state($1, $2) s", [w.org, w.officer.id]))[0].s;
    expect((await state()).blocked).toEqual([]);
    await c.query("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='admin'", [w.org, w.admin.id]);
    expect((await state()).blocked).toEqual([{ reason: "last_organization_admin" }]);
  });
});

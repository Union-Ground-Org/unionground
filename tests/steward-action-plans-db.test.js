// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("private app plans sender on an owned disposable database", () => {
  let db;
  const f = { org: randomUUID(), chapter: `plans-${randomUUID()}`, users: {} };
  const owner = async () => { await db.query("reset role"); await db.query("select set_config('request.jwt.claims','{}',true)"); };
  async function attempt(name, sql, args = [], extra = {}) {
    await db.query("savepoint plans_attempt");
    try {
      const user = f.users[name];
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user.id, session_id: user.session, role: "authenticated", aal: "aal2", ...extra })]);
      await db.query("set local role authenticated");
      const result = (await db.query(sql, args)).rows[0]?.v;
      await owner(); await db.query("release savepoint plans_attempt");
      return { ok: true, value: result };
    } catch (error) {
      await db.query("rollback to savepoint plans_attempt"); await owner();
      await db.query("release savepoint plans_attempt");
      return { ok: false, code: error.code, message: error.message, hint: error.hint };
    }
  }
  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "app-plans-sender-proof" });
    await db.connect(); await db.query("begin");
    await db.query("insert into public.organizations(id,slug,name) values($1,$2,'Fictional Plans Union')", [f.org,f.org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Cedar',$1,$2,9991)", [f.chapter,f.org]);
    for (const name of ["member", "other", "steward", "admin"]) {
      const user = { id: randomUUID(), session: randomUUID() }; f.users[name] = user;
      await db.query("insert into auth.users(id,email) values($1,$2)", [user.id,`${user.id}@example.invalid`]);
      await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [user.id,f.chapter,`Fictional ${name}`]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session,user.id]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(),user.id]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [f.org,user.id]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user.id,f.chapter]);
    }
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [f.users.steward.id,f.chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [f.users.steward.id,f.chapter]);
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [f.users.other.id,f.chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [f.users.other.id,f.chapter]);
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [f.org,f.users.admin.id]);
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); await owner(); await db.query("release savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  const answers = Array.from({ length: 13 }, () => ({ status: "draft", value: "Private conversations" }));
  const call = (who, action, plan = {}, title = null, task = null, chapter = f.chapter) =>
    attempt(who, "select public.steward_action_plans($1,$2,$3,$4,$5,$6,$7,$8) v",
      [f.org, chapter, action, plan.id, plan.revision, title, action === "save" ? JSON.stringify(answers) : null, task]);

  it("keeps answers and links with their active author, never on a task", async () => {
    const saved = await call("steward", "save", {}, "Our goal");
    expect(saved).toMatchObject({ ok:true, value:{ answers:null } });
    const plan = saved.value.plans[0];
    expect((await call("steward","open",plan)).value.answers).toEqual(answers);
    expect((await call("other","list")).value.plans).toEqual([]);
    for (const op of ["open","save","create_task","delete"]) {
      expect(await call("other",op,plan,"Denied")).toMatchObject({ code:"42501" });
    }
    expect(await call("member","list")).toMatchObject({ code:"42501" });
    expect(await call("admin","open",plan)).toMatchObject({ code:"42501" });
    expect(await call("steward","open",plan,null,null,"wrong")).toMatchObject({ code:"42501" });
    const linked = await call("steward","create_task",plan,"Ask for time");
    expect(linked, JSON.stringify(linked)).toMatchObject({ ok:true });
    const newer = linked.value.plans[0], task = newer.tasks[0];
    expect(task).toMatchObject({ title:"Ask for time",status:"to_do",dueDate:null });
    expect(await call("steward","create_task",plan,"Ask for time")).toMatchObject({ code:"PT409" });
    expect((await db.query("select id from public.chapter_tasks where chapter_id=$1 and title=$2",
      [f.chapter,"Ask for time"])).rows).toEqual([{ id: task.id }]);
    const removed = await call("steward","unlink",newer,null,task.id);
    expect(removed.value.plans[0].tasks).toEqual([]);
    const restored = await call("steward","link",removed.value.plans[0],null,task.id);
    expect(restored.value.plans[0].tasks).toEqual([task]);
    const deleted = await call("steward","delete",restored.value.plans[0]);
    expect(deleted.value.plans).toEqual([]);
    expect((await db.query("select title,description from public.chapter_tasks where id=$1",[task.id])).rows)
      .toEqual([{ title:"Ask for time",description:"" }]);
  });

  it("exports only the author's answers and cascades account deletion without deleting shared work", async () => {
    const saved = await call("steward","save",{},"Private");
    const plan = saved.value.plans[0];
    const linked = await call("steward","create_task",plan,"Shared task");
    const task = linked.value.plans[0].tasks[0];
    const exportFor = async name => (await db.query(
      "select private.account_lifecycle_export_additional_domains($1)->'steward_action_plans' as plans",
      [f.users[name].id])).rows[0].plans;
    expect(await exportFor("other")).toEqual([]);
    expect(await exportFor("steward")).toEqual([{
      id: plan.id, title: "Private", answers, organization_id: f.org, chapter_id: f.chapter, updated_at: expect.any(String),
    }]);
    await db.query("delete from auth.users where id=$1", [f.users.steward.id]);
    expect((await db.query("select 1 from private.steward_action_plans where id=$1", [plan.id])).rowCount).toBe(0);
    expect((await db.query("select 1 from private.steward_plan_tasks where task_id=$1", [task.id])).rowCount).toBe(0);
    expect((await db.query("select title from public.chapter_tasks where id=$1", [task.id])).rows)
      .toEqual([{ title: "Shared task" }]);
  });

  it("rechecks membership after the plan was saved", async () => {
    const saved = await call("steward","save",{},"Private");
    expect(saved.ok).toBe(true);
    await db.query("delete from public.member_chapter_memberships where user_id=$1",[f.users.steward.id]);
    expect(await call("steward","list")).toMatchObject({ code:"42501" });
  });

  // #14473: titles and delete only, for the author,
  // and only for plans the planner can no longer reach.
  const former = (who, action, id = null) =>
    attempt(who, "select public.steward_former_chapter_plans($1,$2) v", [action, id]);

  it("lets the author see titles of and delete plans from a chapter they no longer steward", async () => {
    const saved = await call("steward","save",{},"Left behind");
    const plan = saved.value.plans[0];
    const linked = await call("steward","create_task",plan,"Shared after leaving");
    const task = linked.value.plans[0].tasks[0];
    expect((await former("steward","list")).value).toEqual({ plans: [] });
    expect(await former("steward","delete",plan.id)).toMatchObject({ code:"42501" });
    await db.query("delete from public.member_role_chapters where user_id=$1 and role='steward'",[f.users.steward.id]);
    await db.query("delete from public.member_roles where user_id=$1 and role='steward'",[f.users.steward.id]);
    expect(await call("steward","list")).toMatchObject({ code:"42501" });
    const listed = await former("steward","list");
    expect(listed.value).toEqual({ plans: [{ id: plan.id, title: "Left behind", updatedAt: expect.any(String) }] });
    expect(JSON.stringify(listed.value)).not.toContain("Private conversations");
    for (const who of ["other","member","admin"]) {
      expect((await former(who,"list")).value).toEqual({ plans: [] });
      expect(await former(who,"delete",plan.id)).toMatchObject({ code:"42501" });
    }
    expect(await former("steward","open",plan.id)).toMatchObject({ code:"22023" });
    expect(await former("steward","delete",plan.id)).toMatchObject({ ok:true, value:{ plans: [] } });
    expect((await db.query("select 1 from private.steward_action_plans where id=$1",[plan.id])).rowCount).toBe(0);
    expect((await db.query("select 1 from private.steward_plan_tasks where task_id=$1",[task.id])).rowCount).toBe(0);
    expect((await db.query("select title from public.chapter_tasks where id=$1",[task.id])).rows)
      .toEqual([{ title:"Shared after leaving" }]);
  });

  // #14726: a chapter the author still stewards
  // is never former, even while another chapter is the current one.
  it("never lists a plan from a chapter the author still stewards after switching chapters", async () => {
    const birch = `plans-birch-${randomUUID()}`;
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Birch',$1,$2,9992)", [birch,f.org]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [f.users.steward.id,birch]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [f.users.steward.id,birch]);
    const saved = await call("steward","save",{},"Cedar plan");
    const plan = saved.value.plans[0];
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [f.users.steward.id,birch]);
    expect((await former("steward","list")).value).toEqual({ plans: [] });
    expect(await former("steward","delete",plan.id)).toMatchObject({ code:"42501" });
    expect((await db.query("select 1 from private.steward_action_plans where id=$1",[plan.id])).rowCount).toBe(1);
    await db.query("delete from public.member_role_chapters where user_id=$1 and chapter_id=$2",[f.users.steward.id,f.chapter]);
    expect((await former("steward","list")).value).toEqual({ plans: [{ id: plan.id, title: "Cedar plan", updatedAt: expect.any(String) }] });
  });

  const unitIn = async (chapter = f.chapter) => {
    const unit = randomUUID();
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,$4)", [unit,f.org,chapter,`Fictional unit ${unit}`]);
    return unit;
  };
  const limitTo = (name, unit, chapter = f.chapter) => db.query(
    "insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'steward',$3)", [f.users[name].id,chapter,unit]);
  // Birch: a second chapter of the same union, with the steward as a member.
  const secondChapter = async () => {
    const birch = `plans-birch-${randomUUID()}`;
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Birch',$1,$2,9992)", [birch,f.org]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [f.users.steward.id,birch]);
    return birch;
  };
  const visit = chapter => db.query("update public.member_profiles set chapter_id=$2 where id=$1", [f.users.steward.id,chapter]);

  // #15793 corrects this case. #14726 pinned that a steward
  // with a unit is refused here and reads their plans as former. Its reason
  // was only that both functions must agree, and they still must. But since
  // 20261113115000 every steward has a unit, so that shared gate refused every
  // steward appointed after November 13, 2026. A plan is the author's own
  // work and reaches no member, so the unit is no reason to refuse it.
  it("agrees with the planner's steward gate for a unit-scoped steward", async () => {
    const saved = await call("steward","save",{},"Scoped plan");
    const plan = saved.value.plans[0];
    await limitTo("steward", await unitIn());
    expect((await call("steward","list")).value.plans).toMatchObject([{ id: plan.id, title: "Scoped plan" }]);
    expect((await former("steward","list")).value).toEqual({ plans: [] });
    expect(await former("steward","delete",plan.id)).toMatchObject({ code:"42501" });
    await db.query("delete from private.chapter_role_scopes where user_id=$1 and chapter_id=$2",[f.users.steward.id,f.chapter]);
    expect((await call("steward","list")).value.plans).toMatchObject([{ id: plan.id }]);
    expect((await former("steward","list")).value).toEqual({ plans: [] });
  });

  it("gives a steward with a unit the whole planner, and nobody else their plan", async () => {
    await limitTo("steward", await unitIn());
    await limitTo("other", await unitIn());
    const saved = await call("steward","save",{},"Unit goal");
    expect(saved, JSON.stringify(saved)).toMatchObject({ ok:true });
    const plan = saved.value.plans[0];
    expect((await call("steward","open",plan)).value.answers).toEqual(answers);
    const linked = await call("steward","create_task",plan,"Ask for a schedule");
    expect(linked, JSON.stringify(linked)).toMatchObject({ ok:true });
    const task = linked.value.plans[0].tasks[0];
    const removed = await call("steward","unlink",linked.value.plans[0],null,task.id);
    const restored = await call("steward","link",removed.value.plans[0],null,task.id);
    expect(restored.value.plans[0].tasks).toEqual([task]);
    for (const who of ["other","member","admin"]) {
      for (const op of ["open","save","create_task","delete"]) {
        expect(await call(who,op,restored.value.plans[0],"Denied")).toMatchObject({ code:"42501" });
      }
    }
    expect((await call("other","list")).value.plans).toEqual([]);
    for (const who of ["member","admin"]) expect(await call(who,"list")).toMatchObject({ code:"42501" });
    expect((await call("steward","delete",restored.value.plans[0])).value.plans).toEqual([]);
  });

  it("keeps the plans of a steward with a unit in each of two chapters, in both", async () => {
    const birch = await secondChapter();
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [f.users.steward.id,birch]);
    await limitTo("steward", await unitIn());
    await limitTo("steward", await unitIn(birch), birch);
    const cedarPlan = (await call("steward","save",{},"Cedar plan")).value.plans[0];
    await visit(birch);
    expect(await call("steward","list")).toMatchObject({ code:"42501" });
    const inBirch = await call("steward","save",{},"Birch plan",null,birch);
    expect(inBirch.value.plans).toMatchObject([{ title:"Birch plan" }]);
    expect((await former("steward","list")).value).toEqual({ plans: [] });
    await visit(f.chapter);
    // Another unit of the same chapter is the same assignment.
    await db.query("update private.chapter_role_scopes set unit_id=$3 where user_id=$1 and chapter_id=$2", [f.users.steward.id,f.chapter,await unitIn()]);
    expect((await call("steward","list")).value.plans).toMatchObject([{ id: cedarPlan.id }]);
    expect((await former("steward","list")).value).toEqual({ plans: [] });
  });

  it("refuses a steward with a unit once the assignment has ended, and lists their plan as former", async () => {
    await limitTo("steward", await unitIn());
    const plan = (await call("steward","save",{},"Unit plan")).value.plans[0];
    for (const table of ["public.member_role_chapters","public.member_roles"]) {
      await db.query(`delete from ${table} where user_id=$1 and role='steward'`, [f.users.steward.id]);
    }
    for (const op of ["list","open","save","delete"]) {
      expect(await call("steward",op,op === "list" ? {} : plan,"Denied")).toMatchObject({ code:"42501", message:"active steward access required" });
    }
    expect((await former("steward","list")).value).toEqual({ plans: [{ id: plan.id, title: "Unit plan", updatedAt: expect.any(String) }] });
    expect(await former("steward","delete",plan.id)).toMatchObject({ ok:true, value:{ plans: [] } });
  });

  it("refuses a steward with a unit in another chapter, after a membership ends and in a suspended organization", async () => {
    const birch = await secondChapter();
    await visit(birch);
    await limitTo("steward", await unitIn());
    expect(await call("steward","list",{},null,null,birch)).toMatchObject({ code:"42501" });
    expect(await call("steward","save",{},"Denied",null,birch)).toMatchObject({ code:"42501" });
    await visit(f.chapter);
    const plan = (await call("steward","save",{},"Unit plan")).value.plans[0];
    for (const ended of [
      ["update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [f.users.steward.id,f.chapter]],
      ["update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1 and organization_id=$2", [f.users.steward.id,f.org]],
      ["update public.organizations set status='suspended' where id=$1", [f.org]],
    ]) {
      await db.query("savepoint ended");
      await db.query(...ended);
      expect(await call("steward","list")).toMatchObject({ code:"42501" });
      expect((await former("steward","list")).value.plans).toMatchObject([{ id: plan.id }]);
      await db.query("rollback to savepoint ended");
    }
    expect((await call("steward","list")).value.plans).toMatchObject([{ id: plan.id }]);
  });

  // The organization form of the assignment (20261113115000) exists only for
  // stewards from before units; no runtime writer can add one, so the owner
  // writes it here with triggers off.
  it("accepts an organization steward only where they are assigned to a unit", async () => {
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'steward')", [f.org,f.users.member.id]);
    expect(await call("member","list")).toMatchObject({ code:"42501" });
    const unit = await unitIn();
    await db.query("set local session_replication_role=replica");
    await db.query("insert into private.organization_steward_unit_assignments(organization_id,user_id,role,chapter_id,unit_id,legacy_chapter_coverage) values($1,$2,'steward',$3,$4,false)", [f.org,f.users.member.id,f.chapter,unit]);
    await db.query("set local session_replication_role=origin");
    const saved = await call("member","save",{},"Organization steward plan");
    expect(saved, JSON.stringify(saved)).toMatchObject({ ok:true });
    expect((await former("member","list")).value).toEqual({ plans: [] });
    await db.query("set local session_replication_role=replica");
    await db.query("delete from private.organization_steward_unit_assignments where user_id=$1", [f.users.member.id]);
    await db.query("set local session_replication_role=origin");
    expect(await call("member","list")).toMatchObject({ code:"42501" });
    expect((await former("member","list")).value.plans).toMatchObject([{ title:"Organization steward plan" }]);
  });

  it("keeps the shared steward test out of reach of every client role", async () => {
    for (const role of ["anon","authenticated","service_role"]) {
      expect((await db.query("select pg_catalog.has_function_privilege($1,'private.steward_assigned_in_chapter(text)','execute') v", [role])).rows).toEqual([{ v: false }]);
    }
  });

  it("refuses the former-chapter list without a full verified session", async () => {
    expect(await attempt("steward","select public.steward_former_chapter_plans('list') v",[],{ aal:"aal1" }))
      .toMatchObject({ ok:false });
  });
});

// @vitest-environment node
// #15854: a case is judged by the chapter it is in, also for a member of two chapters.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, latestFnBody, loadMigrationSql } from "./helpers/migration.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("case access follows the case's own chapter on an owned disposable database", () => {
  let db;
  const org = randomUUID();
  const cedar = `own-cedar-${org}`, birch = `own-birch-${org}`;
  const users = {}, cases = {}, files = {};
  const unit = randomUUID();
  const claims = async user => { await db.query("select set_config('request.jwt.claims',$1,true)", [user ? JSON.stringify({ sub: user.id, session_id: user.session, role: "authenticated", aal: "aal2" }) : "{}"]); };
  async function attempt(name, sql, args = []) {
    await db.query("savepoint door");
    try {
      await claims(users[name]);
      await db.query("set local role authenticated");
      return { rows: (await db.query(sql, args)).rows };
    } catch (error) {
      return { code: error.code, message: error.message };
    } finally {
      await db.query("rollback to savepoint door"); await db.query("release savepoint door");
    }
  }
  async function person(name, chapters, open = chapters[0], role = null) {
    const user = users[name] = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user.id]);
    for (const chapter of chapters) await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user.id, chapter]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [user.id, open, `Fictional ${name}`]);
    if (role) await hat(name, role, chapters[0]);
  }
  async function hat(name, role, chapter) {
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [users[name].id, role, chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [users[name].id, role, chapter]);
  }
  // Another union with one chapter and its coordinator; the member joins it.
  const maple = `own-maple-${org}`, elsewhere = randomUUID();
  async function moveTo(name) {
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [elsewhere, users[name].id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users[name].id, maple]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [users[name].id, maple]);
  }
  async function anotherUnion() {
    await db.query("insert into public.organizations(id,slug,name,kind) values($1::uuid,$1::text,'Fictional Maple Union','union')", [elsewhere]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Maple',$1,$2,9993)", [maple, elsewhere]);
    await db.query("insert into public.chapter_workstreams(chapter_id,name) values($1,'General') on conflict do nothing", [maple]);
    for (const [name, role] of [["mapleCoordinator", "coordinator"], ["mapleSteward", "steward"]]) {
      await person(name, [cedar]);
      await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where organization_id=$1 and user_id=$2", [org, users[name].id]);
      await moveTo(name);
      await hat(name, role, maple);
    }
    await moveTo("member");
  }
  const visitAs = (name, chapter) => db.query("update public.member_profiles set chapter_id=$2 where id=$1", [users[name].id, chapter]);
  const visit = chapter => db.query("update public.member_profiles set chapter_id=$2 where id=$1", [users.member.id, chapter]);
  async function caseIn(name, chapter, organization = org) {
    cases[name] = randomUUID(); files[name] = randomUUID();
    await visit(chapter);
    await claims(users.member);
    await db.query("insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,articles,step,status,deadline) values($1,$2,$3,$4,$5,'Fictional matter','Other','Article 9','Step 1','active',current_date+3)",
      [cases[name], users.member.id, organization, chapter, `OWN-${name}-${cases[name].slice(0, 8)}`]);
    await claims(null);
    await db.query("insert into public.member_case_files(id,case_id,user_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at) values($1,$2,$3,$4,'proof.pdf','application/pdf',10,$3,now())",
      [files[name], cases[name], users.member.id, `${users.member.id}/${cases[name]}/${files[name]}/proof.pdf`]);
    await db.query("insert into public.member_case_contacts(case_id,user_id,contact_type,direction,summary,contacted_at) values($1,$2,'phone','outbound','Fictional call',now())", [cases[name], users.member.id]);
    await db.query("insert into public.member_case_outcomes(case_id,user_id,outcome,summary) values($1,$2,'settled','Fictional outcome')", [cases[name], users.member.id]);
  }

  // Every door a coordinator has to one case. A door is open when the call
  // answers with this case, and closed when it refuses or leaves the case out.
  const has = (result, id) => Boolean(result.rows && JSON.stringify(result.rows).includes(id));
  const done = result => Boolean(result.rows);
  const doors = {
    "open the case": async (who, name) => has(await attempt(who, "select id from public.member_cases where id=$1", [cases[name]]), cases[name]),
    "find it by search": async (who, name) => has(await attempt(who, "select * from public.search_member_cases($1)", [`OWN-${name}-${cases[name].slice(0, 8)}`]), cases[name]),
    "pick it as a message's case": async (who, name) => has(await attempt(who, "select * from public.list_share_case_destinations()"), cases[name]),
    "read its files": async (who, name) => has(await attempt(who, "select id from public.member_case_files where case_id=$1", [cases[name]]), files[name]),
    "read its contacts": async (who, name) => (await attempt(who, "select id from public.member_case_contacts where case_id=$1", [cases[name]])).rows?.length === 1,
    "read its outcome": async (who, name) => (await attempt(who, "select outcome from public.member_case_outcomes where case_id=$1", [cases[name]])).rows?.length === 1,
    "read its history": async (who, name) => (await attempt(who, "select * from public.casework_case_history($1)", [cases[name]])).rows?.length > 0,
    "read its desk details": async (who, name) => has(await attempt(who, "select public.casework_desk_case_details(array[$1::uuid]) v", [cases[name]]), cases[name]),
    "add a note": async (who, name) => done(await attempt(who, "select public.coordinator_add_case_note($1,'Fictional note') v", [cases[name]])),
    "log a contact": async (who, name) => done(await attempt(who, "select public.coordinator_log_case_contact($1,'phone','outbound','Fictional call',now()) v", [cases[name]])),
    "change the deadline": async (who, name) => done(await attempt(who, "select public.coordinator_update_case(p_case_id=>$1,p_reason=>'Fictional reason',p_deadline=>current_date+9) v", [cases[name]])),
    "record an outcome": async (who, name) => done(await attempt(who, "select public.coordinator_record_case_outcome($1,'settled','Fictional outcome') v", [cases[name]])),
    "record a settlement": async (who, name) => (await attempt(who, "select public.can_record_case_settlement($1) v", [cases[name]])).rows?.[0]?.v === true,
    "list who may take it": async (who, name) => done(await attempt(who, "select public.list_member_case_assignment_candidates($1) v", [cases[name]])),
    "list its Stewards": async (who, name) => done(await attempt(who, "select public.list_case_steward_candidates($1) v", [cases[name]])),
    "assign it": async (who, name) => done(await attempt(who, "select public.assign_member_case($1,null,$2) v", [cases[name], users[who].id])),
    "make a task from it": async (who, name) => done(await attempt(who, "select public.create_chapter_task_from_source('case',$1) v", [cases[name]])),
    "add a file": async (who, name) => done(await attempt(who, "select public.begin_member_case_file_upload($1,$2,'more.pdf','application/pdf',10) v", [randomUUID(), cases[name]])),
    "target a file": async (who, name) => {
      const id = randomUUID();
      await db.query("insert into public.member_case_files(id,case_id,user_id,object_name,filename,mime_type,size_bytes,uploaded_by) values($1,$2,$3,$4,'later.pdf','application/pdf',10,$5)",
        [id, cases[name], users.member.id, `${users.member.id}/${cases[name]}/${id}/later.pdf`, users[who].id]);
      const result = await attempt(who, "select public.sensitive_case_upload_target($1) v", [id]);
      await db.query("delete from public.member_case_files where id=$1", [id]);
      return done(result);
    },
    "record its export": async (who, name) => done(await attempt(who, "select public.casework_record_case_export(array[$1::uuid],'selection') v", [cases[name]])),
    "ask to remove a file": async (who, name) => done(await attempt(who, "select public.request_member_case_file_removal($1,$2) v", [files[name], randomUUID()])),
  };
  const openDoors = async (who, name) => {
    const open = [];
    for (const [door, tried] of Object.entries(doors)) if (await tried(who, name)) open.push(door);
    return open;
  };
  const listed = async who => {
    const { rows, message } = await attempt(who, "select id from public.list_coordinator_cases('due')");
    expect(rows, message).toBeDefined();
    return Object.keys(cases).filter(name => rows.some(row => row.id === cases[name]));
  };
  const counted = async who => {
    await claims(users[who]);
    const { rows } = await db.query("select c.id from public.member_cases c where c.id=any($1::uuid[]) and private.casework_staff_can_read(c.id)", [Object.values(cases)]);
    await claims(null);
    return Object.keys(cases).filter(name => rows.some(row => row.id === cases[name]));
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "case-access-own-chapter-proof" });
    await db.connect(); await db.query("begin");
    await db.query("insert into public.organizations(id,slug,name,kind) values($1::uuid,$1::text,'Fictional Two Chapter Union','union')", [org]);
    for (const [chapter, name, index] of [[cedar, "Cedar", 9991], [birch, "Birch", 9992]]) {
      await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,$4)", [chapter, name, org, index]);
      await db.query("insert into public.chapter_workstreams(chapter_id,name) values($1,'General') on conflict do nothing", [chapter]);
    }
    await person("member", [cedar, birch]);
    await person("cedarCoordinator", [cedar], cedar, "coordinator");
    await person("birchCoordinator", [birch], birch, "coordinator");
    await person("cedarUnitCoordinator", [cedar], cedar, "coordinator");
    await person("cedarSteward", [cedar], cedar, "steward");
    await person("birchSteward", [birch], birch, "steward");
    await person("cedarAdvisor", [cedar], cedar, "advisor");
    await person("cedarAdmin", [cedar], cedar, "admin");
    await person("cedarPresident", [cedar], cedar, "vp");
    await person("birchAdvisor", [birch], birch, "advisor");
    await person("birchAdmin", [birch], birch, "admin");
    await person("birchPresident", [birch], birch, "vp");
    await person("unionCoordinator", [cedar]);
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'coordinator')", [org, users.unionCoordinator.id]);
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,'Fictional unit')", [unit, org, cedar]);
    await db.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [unit, cedar, users.member.id]);
    await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'coordinator',$3)", [users.cedarUnitCoordinator.id, cedar, unit]);
    await caseIn("cedarCase", cedar);
    await caseIn("birchCase", birch);
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); await db.query("release savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  // Dogwood is the officer's own chapter; the region holds the chapters named.
  async function regionOver(...chapters) {
    const home = `own-home-${org}`, region = randomUUID();
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Dogwood',$1,$2,9993)", [home, org]);
    await db.query("insert into public.chapter_workstreams(chapter_id,name) values($1,'General') on conflict do nothing", [home]);
    await person("regionCoordinator", [home], home, "coordinator");
    const { rows: [root] } = await db.query("select id from private.organization_groups where organization_id=$1 and parent_id is null", [org]);
    await db.query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values($1,$2,$3,'Fictional region','Region')", [org, region, root.id]);
    for (const chapter of chapters) await db.query("update private.organization_groups set parent_id=$3 where organization_id=$1 and chapter_id=$2", [org, chapter, region]);
    await db.query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id) values($1,$2,'coordinator',$3,$4)", [org, users.regionCoordinator.id, region, home]);
  }
  const reminded = async (who, name) => (await db.query("select private.casework_reminder_owner_can_read($1,$2) v", [users[who].id, cases[name]])).rows[0].v;
  const reached = async (who, name) => {
    await claims(users[who]);
    const { rows: [{ v }] } = await db.query("select private.casework_staff_can_access($1) v", [cases[name]]);
    await claims(null);
    return v;
  };
  // A deadline the officer set, due for its reminder now: how many notices reach them.
  async function reminders(who, name, chapter) {
    await db.query("savepoint reminder");
    await db.query("insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,reminder_at,created_by) values($1,$2,$3,'filing','Fictional deadline',now()+interval '1 day',now()-interval '1 minute',$4)", [cases[name], org, chapter, users[who].id]);
    await db.query("select private.casework_sweep_deadline_reminders()");
    const { rows } = await db.query("select 1 from public.member_notifications where user_id=$1 and copy_key='casework.deadline.reminder'", [users[who].id]);
    await db.query("rollback to savepoint reminder"); await db.query("release savepoint reminder");
    return rows.length;
  }

  // The membership the member has in a chapter, and in the organization.
  const membership = (chapter, status) => db.query("update public.member_chapter_memberships set status=$3,revoked_at=case when $3='revoked' then now() end where user_id=$1 and chapter_id=$2", [users.member.id, chapter, status]);
  const belongs = status => db.query("update public.organization_memberships set status=$3,revoked_at=case when $3='revoked' then now() end where user_id=$1 and organization_id=$2", [users.member.id, org, status]);
  // What stands beside a case: its contacts, its outcome and its two change trails.
  const beside = ["member_case_contacts", "member_case_outcomes", "coordinator_case_audit", "member_case_assignment_audit"];
  async function trails() {
    for (const name of ["cedarCase", "birchCase"]) {
      await db.query("insert into public.coordinator_case_audit(case_id,user_id,actor_id,action,after_value) values($1,$2,$3,'case_updated','{}')", [cases[name], users.member.id, users.unionCoordinator.id]);
      await db.query("insert into public.member_case_assignment_audit(case_id,actor_id,actor_name,before_assignment,after_assignment) values($1,$2,'Fictional actor','{}','{}')", [cases[name], users.unionCoordinator.id]);
    }
  }
  const readsBeside = async (who, name) => {
    const seen = [];
    for (const table of beside) if ((await attempt(who, `select 1 from public.${table} where case_id=$1`, [cases[name]])).rows?.length) seen.push(table);
    return seen;
  };

  // Nothing about the member in this table. A refusal counts only where no client may read
  // the column at all; anywhere else it says nothing about what can be seen.
  async function expectNothingAboutTheMember(who, table, column = "user_id") {
    const { rows: [{ readable }] } = await db.query("select has_column_privilege('authenticated',$1,$2,'select') readable", [`public.${table}`, column]);
    const answer = await attempt(who, `select 1 from public.${table} where ${column}=$1`, [users.member.id]);
    expect([who, table, answer.code ?? answer.rows.length]).toEqual([who, table, readable ? 0 : "42501"]);
  }

  // #16112: the cases each desk figure is counted from. The answers themselves
  // hold back a small number, so a copy of each text returns its ids instead.
  const kpiIds = (name, text) => text.replace("public.get_coordinator_kpis()", `pg_temp.${name}()`)
    .replace(/(into open_ids, due_ids, arb_ids, resolved_ids, by_step, by_article\s+from base b;)/, "$1\n  return open_ids;");
  const trendIds = (name, text) => text.replace("public.get_coordinator_desk_trends(", `pg_temp.${name}(`)
    .replace("into case_ids from base b;", "into case_ids from base b;\n  return pg_catalog.to_jsonb(case_ids);");
  async function deskCopies() {
    for (const text of [kpiIds("kpi_ids", latestFnBody("public.get_coordinator_kpis")), trendIds("trend_ids", latestFnBody("public.get_coordinator_desk_trends")),
      kpiIds("kpi_ids_before", fnBody(loadMigrationSql("desk_counts_follow_the_next_deadline"), "public.get_coordinator_kpis")),
      trendIds("trend_ids_before", fnBody(loadMigrationSql("advisor_restricted_cases_counts_only"), "public.get_coordinator_desk_trends"))]) {
      expect(text).toMatch(/return (open_ids|pg_catalog\.to_jsonb\(case_ids\));/);
      await db.query(text);
    }
  }
  const named = result => Object.keys(cases).filter(name => has(result, cases[name]));
  const figures = async (who, before = "") => ({
    tiles: named(await attempt(who, `select pg_temp.kpi_ids${before}() v`)),
    trends: named(await attempt(who, `select pg_temp.trend_ids${before}() v`)),
  });
  // A restricted case, its coordinator named, without the notices of a real assignment.
  async function restrict(name, coordinator) {
    await db.query("set local session_replication_role=replica");
    await db.query("update public.member_cases set is_restricted=true,restriction_reason='Fictional reason',restricted_by=$2,restricted_at=now(),coordinator_user_id=$2 where id=$1", [cases[name], coordinator && users[coordinator].id]);
    await db.query("set local session_replication_role=origin");
  }
  const mayBeGiven = async (who, name) => {
    await db.query("savepoint given");
    try { await db.query("select private.casework_require_case_access_grantee($1,$2)", [cases[name], users[who].id]); return true; }
    catch (error) { if (error.code !== "22023") throw error; await db.query("rollback to savepoint given"); return false; }
    finally { await db.query("release savepoint given"); }
  };
  const manages = async (who, name) => {
    await claims(users[who]);
    const { rows: [{ v }] } = await db.query("select private.casework_may_manage_case_access($1) v", [cases[name]]);
    await claims(null);
    return v;
  };
  // Like attempt, and what it wrote stays.
  async function act(who, sql, args) {
    await claims(users[who]);
    await db.query("savepoint act"); await db.query("set local role authenticated");
    try { return { rows: (await db.query(sql, args)).rows }; }
    catch (error) { await db.query("rollback to savepoint act"); return { code: error.code, message: error.message, detail: error.detail }; }
    finally { await db.query("release savepoint act"); await db.query("reset role"); await claims(null); }
  }

  const every = Object.keys(doors);
  for (const [open, chapter] of [["Cedar", cedar], ["Birch", birch]]) {
    it(`gives each coordinator their own chapter's case and no other while the member has ${open} open`, async () => {
      await visit(chapter);
      expect(await openDoors("cedarCoordinator", "cedarCase")).toEqual(every);
      expect(await openDoors("cedarCoordinator", "birchCase")).toEqual([]);
      expect(await openDoors("birchCoordinator", "birchCase")).toEqual(every);
      expect(await openDoors("birchCoordinator", "cedarCase")).toEqual([]);
      expect(await openDoors("cedarUnitCoordinator", "cedarCase")).toEqual(every);
      expect(await openDoors("cedarUnitCoordinator", "birchCase")).toEqual([]);
      for (const [who, own] of [["cedarCoordinator", "cedarCase"], ["birchCoordinator", "birchCase"], ["cedarUnitCoordinator", "cedarCase"]]) {
        expect(await listed(who)).toEqual([own]);
        expect(await counted(who)).toEqual([own]);
      }
      // Only a chapter role can be named on a case, so this one cannot take it.
      expect(await openDoors("unionCoordinator", "cedarCase")).toEqual(every.filter(door => door !== "assign it"));
      expect(await openDoors("unionCoordinator", "birchCase")).toEqual(every.filter(door => door !== "assign it"));
    }, 60000);
  }

  it("gives the same answer between two reads", async () => {
    await visit(cedar);
    expect(await listed("cedarCoordinator")).toEqual(["cedarCase"]);
    await visit(birch);
    expect(await openDoors("cedarCoordinator", "cedarCase")).toEqual(every);
    await visit(cedar);
    expect(await openDoors("birchCoordinator", "birchCase")).toEqual(every);
    expect(await openDoors("birchCoordinator", "cedarCase")).toEqual([]);
  }, 60000);

  // The planted fault: the old question, about the person, brings back both
  // halves of #15854, so the cases above can fail.
  it("notices a planted fault in the shared rule", async () => {
    await db.query("create or replace function private.coordinator_covers_case(p_case public.member_cases) returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.member_profiles p where p.id=p_case.user_id and private.member_has_chapter_role(p.chapter_id,array['coordinator'])) $$");
    await visit(birch);
    expect((await openDoors("birchCoordinator", "cedarCase")).length).toBeGreaterThan(10);
    expect(await listed("cedarCoordinator")).toEqual([]);
  }, 60000);

  it("hands a case only to people of its own chapter", async () => {
    for (const chapter of [cedar, birch]) {
      await visit(chapter);
      const candidates = (await attempt("cedarCoordinator", "select public.list_member_case_assignment_candidates($1) v", [cases.cedarCase])).rows[0].v.map(row => row.userId);
      expect(candidates).toEqual(expect.arrayContaining([users.cedarCoordinator.id, users.cedarSteward.id]));
      expect(candidates).not.toContain(users.birchCoordinator.id);
      expect(candidates).not.toContain(users.birchSteward.id);
      const stewards = JSON.stringify((await attempt("cedarCoordinator", "select public.list_case_steward_candidates($1) v", [cases.cedarCase])).rows);
      expect(stewards).toContain(users.cedarSteward.id);
      expect(stewards).not.toContain(users.birchSteward.id);
      expect(done(await attempt("cedarCoordinator", "select public.assign_member_case($1,$2,null) v", [cases.cedarCase, users.cedarSteward.id]))).toBe(true);
      expect(await attempt("cedarCoordinator", "select public.assign_member_case($1,$2,null) v", [cases.cedarCase, users.birchSteward.id])).toMatchObject({ code: "23514" });
    }
  }, 60000);

  it("opens a new case for a member only from the chapter it lands in", async () => {
    const file = who => attempt(who, "select public.open_member_case($1,'Fictional new matter','Other',null,null,null,null,null,null,false) v", [users.member.id]);
    await visit(cedar);
    expect(done(await file("cedarCoordinator"))).toBe(true);
    expect(await file("birchCoordinator")).toMatchObject({ code: "42501" });
    await visit(birch);
    expect(await file("cedarCoordinator")).toMatchObject({ code: "42501" });
    expect(done(await file("birchCoordinator"))).toBe(true);
  });

  it("leaves a member's thread, forms and requests to the Stewards who read them before, and officers' sight of people unchanged", async () => {
    const thread = randomUUID();
    await db.query("insert into public.member_conversations(id,user_id,title,organization_id) values($1,$2,'Fictional thread',$3)", [thread, users.member.id, org]);
    await db.query("insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body) values($1,$2,'member','Fictional member','Fictional words')", [thread, users.member.id]);
    await db.query("insert into public.member_steward_requests(user_id) values($1)", [users.member.id]);
    await db.query("set local session_replication_role=replica");
    await db.query("insert into public.member_forms(user_id,template_key,status,organization_id,submitted_at) values($1,'fmla_self','submitted',$2,now())", [users.member.id, org]);
    await db.query("set local session_replication_role=origin");
    const reads = async who => {
      const seen = [];
      for (const table of all) {
        if ((await attempt(who, `select 1 from public.${table} where user_id=$1`, [users.member.id])).rows.length) seen.push(table);
      }
      return seen;
    };
    const sees = async (who, role) => (await attempt(who, "select public.staff_can_see_user($1,$2) v", [users.member.id, role])).rows[0].v;
    const all = ["member_conversations", "member_messages", "member_steward_requests", "member_forms"];
    // Older threads and forms name no organization; both kinds are read alike.
    for (const [stored, chapter, inside, outside] of [org, null].flatMap(named => [[named, cedar, "cedarSteward", "birchSteward"], [named, birch, "birchSteward", "cedarSteward"]])) {
      await db.query("set local session_replication_role=replica");
      for (const table of ["member_conversations", "member_forms"]) await db.query(`update public.${table} set organization_id=$2 where user_id=$1`, [users.member.id, stored]);
      await db.query("set local session_replication_role=origin");
      await visit(chapter);
      expect(await reads(inside)).toEqual(all);
      // A member's call for help reaches the Steward of the chapter they have open, as before.
      expect((await attempt("member", "select public.alert_member_emergency_steward('unsafe_work',array[0],'Fictional alert',$1) v", [randomUUID()])).rows[0].v).toMatchObject({ status: "alerted", stewardsNotified: 1 });
      expect((await attempt("member", "select public.request_member_steward(null) v")).rows[0].v).toMatchObject({ stewards_notified: 1 });
      expect(await reads(outside)).toEqual([]);
      expect(await reads("cedarCoordinator")).toEqual([]);
      for (const [who, role] of [["cedarAdvisor", "advisor"], ["cedarAdmin", "admin"], ["cedarPresident", "vp"]]) expect(await sees(who, role)).toBe(chapter === cedar);
      expect(await sees("cedarCoordinator", "coordinator")).toBe(true);
      expect((await attempt("cedarCoordinator", "select full_name from public.member_profiles where id=$1", [users.member.id])).rows).toEqual([{ full_name: "Fictional member" }]);
      for (const who of ["cedarAdvisor", "cedarAdmin", "cedarPresident", "cedarSteward", "birchSteward"]) {
        for (const door of ["open the case", "add a note", "change the deadline", "assign it", "record a settlement"]) {
          expect([who, door, await doors[door](who, chapter === cedar ? "birchCase" : "cedarCase")]).toEqual([who, door, false]);
        }
      }
    }
  }, 60000);

  it("keeps a restricted case and a protected identity closed, and a shared case open, for both chapters", async () => {
    await visit(birch);
    await db.query("savepoint kind");
    await claims(users.cedarCoordinator);
    await db.query("update public.member_cases set is_restricted=true,restriction_reason='Fictional reason',restricted_by=$2,restricted_at=now() where id=$1", [cases.cedarCase, users.cedarCoordinator.id]);
    await claims(null);
    for (const who of ["cedarCoordinator", "cedarUnitCoordinator", "birchCoordinator"]) expect([who, await openDoors(who, "cedarCase")]).toEqual([who, []]);
    await db.query("insert into public.casework_access_grants(case_id,grantee_user_id,organization_id,chapter_id,reason,granted_by) values($1,$2,$3,$4,'Fictional reason',$2)", [cases.cedarCase, users.cedarCoordinator.id, org, cedar]);
    expect(await openDoors("cedarCoordinator", "cedarCase")).toEqual(every);
    expect(await openDoors("birchCoordinator", "cedarCase")).toEqual([]);
    await db.query("rollback to savepoint kind");
    await db.query("insert into private.case_identity_privacy(case_id) values($1)", [cases.cedarCase]);
    for (const who of ["cedarCoordinator", "cedarUnitCoordinator", "birchCoordinator"]) expect([who, await doors["open the case"](who, "cedarCase")]).toEqual([who, false]);
  }, 60000);

  it("keeps each case with its own coordinator for a member of two organizations", async () => {
    await anotherUnion();
    await caseIn("mapleCase", maple, elsewhere);
    for (const chapter of [maple, cedar]) {
      await visit(chapter);
      for (const [who, own, other] of [["cedarCoordinator", "cedarCase", "mapleCase"], ["mapleCoordinator", "mapleCase", "cedarCase"]]) {
        expect([chapter, who, await openDoors(who, other)]).toEqual([chapter, who, []]);
        // Every way, also while the member has the other union open: a saved outcome is seen before it is replaced.
        expect([chapter, who, await openDoors(who, own)]).toEqual([chapter, who, every]);
      }
      // Nobody of the other organization can be put on the case, or take it.
      for (const [steward, coordinator] of [["mapleSteward", null], [null, "mapleCoordinator"]]) {
        const put = await attempt("cedarCoordinator", "select public.assign_member_case($1,$2,$3) v", [cases.cedarCase, steward && users[steward].id, coordinator && users[coordinator].id]);
        expect([chapter, steward ?? coordinator, put.code]).toEqual([chapter, steward ?? coordinator, "23514"]);
      }
      expect([chapter, (await attempt("mapleSteward", "select public.claim_member_case($1) v", [cases.cedarCase])).code]).toEqual([chapter, "42501"]);
      const offered = await attempt("cedarCoordinator", "select public.list_case_steward_candidates($1) v", [cases.cedarCase]);
      expect(JSON.stringify(offered.rows)).not.toContain(users.mapleSteward.id);
    }
    delete cases.mapleCase; delete files.mapleCase;
  }, 60000);

  it("lets an assigned Steward read the case while they are an active member of its organization, and not otherwise", async () => {
    await anotherUnion();
    await hat("mapleSteward", "coordinator", maple);
    const assign = async name => {
      await db.query("set local session_replication_role=replica");
      await db.query("update public.member_cases set steward_user_id=$2 where id=$1", [cases.cedarCase, users[name].id]);
      await db.query("set local session_replication_role=origin");
    };
    const reads = async who => {
      const seen = [];
      for (const door of ["open the case", "find it by search", "read its files", "read its history", "read its desk details", "list who may take it"]) if (await doors[door](who, "cedarCase")) seen.push(door);
      return seen;
    };
    for (const chapter of [cedar, maple]) {
      await visit(chapter);
      await assign("cedarSteward");
      expect([chapter, await reads("cedarSteward")]).toEqual([chapter, ["open the case", "find it by search", "read its files", "read its history", "read its desk details"]]);
      // Left the case's organization, then without any record of it.
      await db.query("savepoint gone");
      await assign("mapleSteward");
      expect([chapter, "left", await reads("mapleSteward")]).toEqual([chapter, "left", []]);
      await db.query("delete from public.organization_memberships where organization_id=$1 and user_id=$2", [org, users.mapleSteward.id]);
      expect([chapter, "never there", await reads("mapleSteward")]).toEqual([chapter, "never there", []]);
      await db.query("rollback to savepoint gone");
    }
  }, 60000);

  // A member moves to a chapter of another organization. A coordinator there
  // who is also staff of the case's chapter may be given that one case, as
  // before; the move itself opens no case of the chapter the member left.
  it("lets a grant open the one case it names, and nothing else", async () => {
    await anotherUnion();
    await caseIn("cedarSecond", cedar);
    await person("bothStaff", [cedar], cedar, "steward");
    await moveTo("bothStaff"); await hat("bothStaff", "coordinator", maple);
    await visit(maple);
    const left = ["cedarCase", "cedarSecond", "birchCase"];
    const reached = async who => { const open = []; for (const name of left) if ((await openDoors(who, name)).length > 0) open.push(name); return open; };
    for (const who of ["bothStaff", "mapleCoordinator"]) expect([who, await reached(who)]).toEqual([who, []]);
    const give = async who => {
      await claims(users.cedarCoordinator);
      await db.query("savepoint give"); await db.query("set local role authenticated");
      try { await db.query("select public.casework_grant_access($1,$2,'Fictional reason')", [cases.cedarCase, users[who].id]); return "given"; }
      catch (error) { await db.query("rollback to savepoint give"); return error.message; }
      finally { await db.query("release savepoint give"); await db.query("reset role"); await claims(null); }
    };
    // Nobody without a post in the case's own chapter can be given it.
    for (const who of ["mapleCoordinator", "birchCoordinator"]) expect([who, await give(who)]).toEqual([who, "grantee is not active chapter staff"]);
    expect(await give("bothStaff")).toBe("given");
    expect(await doors["open the case"]("bothStaff", "cedarCase")).toBe(true);
    expect(await reached("bothStaff")).toEqual(["cedarCase"]);
    for (const who of ["mapleCoordinator", "birchCoordinator"]) expect([who, await openDoors(who, "cedarCase")]).toEqual([who, []]);
    await db.query("update public.casework_access_grants set revoked_at=now(),revoked_by=$2 where case_id=$1", [cases.cedarCase, users.cedarCoordinator.id]);
    expect(await reached("bothStaff")).toEqual([]);
    delete cases.cedarSecond; delete files.cedarSecond;
  }, 60000);

  // Decided for #16048: the chapter of the case keeps it until it is closed.
  it("leaves a case with its own chapter's coordinator after the member moved to another chapter", async () => {
    await anotherUnion();
    await trails();
    await membership(cedar, "revoked");
    for (const chapter of [birch, maple]) {
      await visit(chapter);
      expect([chapter, await openDoors("cedarCoordinator", "cedarCase")]).toEqual([chapter, every]);
      expect(await readsBeside("cedarCoordinator", "cedarCase")).toEqual(beside);
      expect([chapter, await openDoors("unionCoordinator", "cedarCase")]).toEqual([chapter, every.filter(door => door !== "assign it")]);
      // #16048: the coordinator of the unit the member left keeps the case.
      expect([chapter, await openDoors("cedarUnitCoordinator", "cedarCase")]).toEqual([chapter, every]);
      expect(await readsBeside("cedarUnitCoordinator", "cedarCase")).toEqual(beside);
      for (const who of ["birchCoordinator", "mapleCoordinator", "mapleSteward", "birchSteward"]) expect([chapter, who, await openDoors(who, "cedarCase")]).toEqual([chapter, who, []]);
      expect(await openDoors("birchCoordinator", "birchCase")).toEqual(every);
      expect(await openDoors("cedarCoordinator", "birchCase")).toEqual([]);
      expect(await listed("cedarCoordinator")).toEqual(["cedarCase"]);
      expect(await counted("cedarCoordinator")).toEqual(["cedarCase"]);
      expect(await listed("cedarUnitCoordinator")).toEqual(["cedarCase"]);
      expect(await counted("cedarUnitCoordinator")).toEqual(["cedarCase"]);
      for (const [who, notices] of [["cedarCoordinator", 1], ["cedarUnitCoordinator", 1], ["birchCoordinator", 0]]) expect([chapter, who, await reminders(who, "cedarCase", cedar)]).toEqual([chapter, who, notices]);
      // Their own Steward can still be put on it, nobody of the new chapter.
      expect(done(await attempt("cedarCoordinator", "select public.assign_member_case($1,$2,null) v", [cases.cedarCase, users.cedarSteward.id]))).toBe(true);
      expect(await attempt("cedarCoordinator", "select public.assign_member_case($1,$2,null) v", [cases.cedarCase, users.birchSteward.id])).toMatchObject({ code: "23514" });
    }
  }, 120000);

  // #16048: the real move, through the functions the website calls, then an
  // explicit removal from the unit. The member starts in Cedar only, so the
  // revoke does not also take them out of the union.
  it("keeps the case with the coordinator of the unit the member left, after the website's own move", async () => {
    const other = randomUUID(), birchUnit = randomUUID();
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,'Fictional other unit'),($4,$2,$5,'Fictional Birch unit')", [other, org, cedar, birchUnit, birch]);
    await person("otherUnitCoordinator", [cedar], cedar, "coordinator");
    await person("defaultUnitCoordinator", [cedar], cedar, "coordinator");
    const inDefaultUnit = () => db.query(`insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id)
      select $1,$2,'coordinator',id from private.chapter_units where chapter_id=$2 and is_default`, [users.defaultUnitCoordinator.id, cedar]);
    expect((await inDefaultUnit()).rowCount).toBe(1);
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, users.cedarAdmin.id]);
    await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'coordinator',$3)", [users.otherUnitCoordinator.id, cedar, other]);
    await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'steward',$3)", [users.cedarSteward.id, cedar, unit]);
    await db.query("delete from public.member_chapter_memberships where user_id=$1 and chapter_id=$2", [users.member.id, birch]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [users.member.id, cedar]);
    const asAdmin = async (sql, args) => {
      await claims(users.cedarAdmin);
      await db.query("set local role authenticated");
      const result = await db.query(sql, args);
      await db.query("reset role");
      await claims(null);
      return result;
    };
    const covers = async who => (await db.query("select private.role_covers_case($1,'coordinator',$2,$3) v", [users[who].id, cedar, users.member.id])).rows[0].v;
    // Member still active in Cedar: no second factor or suspended coordinator cannot pass.
    await db.query("savepoint still_here");
    await db.query("delete from auth.mfa_factors where user_id=$1", [users.cedarUnitCoordinator.id]);
    expect(await covers("cedarUnitCoordinator")).toBe(false);
    await db.query("rollback to savepoint still_here");
    await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [users.cedarUnitCoordinator.id, cedar]);
    expect(await covers("cedarUnitCoordinator")).toBe(false);
    await db.query("rollback to savepoint still_here");
    await db.query("release savepoint still_here");

    await asAdmin("select public.grant_member_chapter_membership($1,$2)", [users.member.id, birch]);
    await asAdmin("select public.set_chapter_access_member($1,$2,$3,null,true)", [birch, users.member.id, birchUnit]);
    await asAdmin("select public.revoke_member_chapter_membership($1,$2)", [users.member.id, cedar]);
    const left = await db.query("select unit_id from private.chapter_unit_members where user_id=$1 and chapter_id=$2", [users.member.id, cedar]);
    expect(left.rows.map(row => row.unit_id)).toContain(unit);
    await visit(birch);
    expect(await openDoors("cedarUnitCoordinator", "cedarCase")).toEqual(every);
    // The member was placed in another unit, so not in the default one.
    for (const who of ["otherUnitCoordinator", "defaultUnitCoordinator", "cedarSteward"]) expect([who, await openDoors(who, "cedarCase")]).toEqual([who, []]);
    expect(await openDoors("cedarCoordinator", "cedarCase")).toEqual(every);
    const named = (await attempt("cedarUnitCoordinator", "select public.casework_desk_case_details(array[$1::uuid]) v", [cases.cedarCase])).rows?.[0]?.v?.[0]?.memberName;
    expect(named).toBe("Fictional member");
    await expectNothingAboutTheMember("cedarUnitCoordinator", "member_profiles", "id");
    for (const table of ["member_conversations", "member_forms"]) await expectNothingAboutTheMember("cedarUnitCoordinator", table);
    // After the move: no second factor or suspended coordinator loses the branch too.
    await db.query("savepoint actor_guards");
    await db.query("delete from auth.mfa_factors where user_id=$1", [users.cedarUnitCoordinator.id]);
    expect(await covers("cedarUnitCoordinator")).toBe(false);
    expect(await reminders("cedarUnitCoordinator", "cedarCase", cedar)).toBe(0);
    expect(await openDoors("cedarUnitCoordinator", "cedarCase")).toEqual([]);
    await db.query("rollback to savepoint actor_guards");
    await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [users.cedarUnitCoordinator.id, cedar]);
    expect(await covers("cedarUnitCoordinator")).toBe(false);
    expect(await reminders("cedarUnitCoordinator", "cedarCase", cedar)).toBe(0);
    expect(await openDoors("cedarUnitCoordinator", "cedarCase")).toEqual([]);
    await db.query("rollback to savepoint actor_guards");
    await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1 and organization_id=$2", [users.cedarUnitCoordinator.id, org]);
    expect(await covers("cedarUnitCoordinator")).toBe(false);
    expect(await reminders("cedarUnitCoordinator", "cedarCase", cedar)).toBe(0);
    await db.query("rollback to savepoint actor_guards");
    // Protected identity stays closed unless this coordinator is assigned to the case.
    await db.query("insert into private.case_identity_privacy(case_id) values($1)", [cases.cedarCase]);
    expect(await doors["open the case"]("cedarUnitCoordinator", "cedarCase")).toBe(false);
    await db.query("set local session_replication_role=replica");
    await db.query("update public.member_cases set coordinator_user_id=$2 where id=$1", [cases.cedarCase, users.cedarUnitCoordinator.id]);
    await db.query("set local session_replication_role=origin");
    expect(await doors["open the case"]("cedarUnitCoordinator", "cedarCase")).toBe(true);
    await db.query("rollback to savepoint actor_guards");
    // Leaving the union (revoking the last chapter) ends the unit coordinator's right.
    await asAdmin("select public.revoke_member_chapter_membership($1,$2)", [users.member.id, birch]);
    expect(await covers("cedarUnitCoordinator")).toBe(false);
    expect(await openDoors("cedarUnitCoordinator", "cedarCase")).toEqual([]);
    await db.query("rollback to savepoint actor_guards");
    await db.query("release savepoint actor_guards");

    await db.query("rollback to savepoint scenario");
    // Taken out of the unit first, by the website's own function, and then
    // moved: that unit's coordinator has no right, because the unit row is gone.
    // Whoever has no unit is in the default unit, so its coordinator keeps the
    // case. The rollback drops the grants, this coordinator and their scope, so
    // they are made again.
    await person("defaultUnitCoordinator", [cedar], cedar, "coordinator");
    expect((await inDefaultUnit()).rowCount).toBe(1);
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, users.cedarAdmin.id]);
    await db.query("delete from public.member_chapter_memberships where user_id=$1 and chapter_id=$2", [users.member.id, birch]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [users.member.id, cedar]);
    await asAdmin("select public.set_chapter_access_member($1,$2,$3,null,false)", [cedar, users.member.id, unit]);
    expect(await openDoors("defaultUnitCoordinator", "cedarCase")).toEqual(every);
    await asAdmin("select public.grant_member_chapter_membership($1,$2)", [users.member.id, birch]);
    await asAdmin("select public.revoke_member_chapter_membership($1,$2)", [users.member.id, cedar]);
    await visit(birch);
    expect(await openDoors("cedarUnitCoordinator", "cedarCase")).toEqual([]);
    expect(await openDoors("cedarCoordinator", "cedarCase")).toEqual(every);
    expect(await openDoors("defaultUnitCoordinator", "cedarCase")).toEqual(every);
    expect(await listed("defaultUnitCoordinator")).toEqual(["cedarCase"]);
    expect(await reminders("defaultUnitCoordinator", "cedarCase", cedar)).toBe(1);
  }, 120000);

  it("shows that coordinator the member's name on the case and nothing else of the member", async () => {
    await db.query("set local session_replication_role=replica");
    const thread = randomUUID();
    await db.query("insert into public.member_conversations(id,user_id,title,organization_id) values($1,$2,'Fictional thread',$3)", [thread, users.member.id, org]);
    await db.query("insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body) values($1,$2,'member','Fictional member','Fictional words')", [thread, users.member.id]);
    await db.query("insert into public.member_steward_requests(user_id) values($1)", [users.member.id]);
    await db.query("insert into public.member_forms(user_id,template_key,status,organization_id,submitted_at) values($1,'fmla_self','submitted',$2,now())", [users.member.id, org]);
    await db.query("set local session_replication_role=origin");
    const named = async (who, name) => (await attempt(who, "select public.casework_desk_case_details(array[$1::uuid]) v", [cases[name]])).rows?.[0]?.v?.[0]?.memberName;
    await visit(birch);
    expect(await named("cedarCoordinator", "cedarCase")).toBe("Fictional member");
    await membership(cedar, "revoked");
    expect(await named("cedarCoordinator", "cedarCase")).toBe("Fictional member");
    expect(await named("birchCoordinator", "cedarCase")).toBeUndefined();
    await expectNothingAboutTheMember("cedarCoordinator", "member_profiles", "id");
    for (const table of ["member_profile_details", "member_conversations", "member_messages", "member_steward_requests", "member_forms", "member_appointments"]) await expectNothingAboutTheMember("cedarCoordinator", table);
    expect((await attempt("cedarCoordinator", "select public.staff_can_see_user($1,'coordinator') v", [users.member.id])).rows).toEqual([{ v: false }]);
  }, 60000);

  // This case and the name on it, and nothing else
  // about the member. Every table a client may read that names a person is asked.
  it.each([["a unit", "cedarUnitCoordinator"], ["the default unit", "defaultUnitCoordinator"]])("shows the coordinator of %s the member was in no other row about the member, in any table", async (_unit, who) => {
    await person("defaultUnitCoordinator", [cedar], cedar, "coordinator");
    await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) select $1,$2,'coordinator',id from private.chapter_units where chapter_id=$2 and is_default", [users.defaultUnitCoordinator.id, cedar]);
    if (who === "defaultUnitCoordinator") await db.query("delete from private.chapter_unit_members where user_id=$1 and chapter_id=$2", [users.member.id, cedar]);
    await membership(cedar, "revoked");
    try {
      await caseIn("newerCase", birch);
      await trails();
      await db.query("set local session_replication_role=replica");
      const thread = randomUUID();
      await db.query("insert into public.member_conversations(id,user_id,title,organization_id) values($1,$2,'Fictional thread',$3)", [thread, users.member.id, org]);
      await db.query("insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body) values($1,$2,'member','Fictional member','Fictional words')", [thread, users.member.id]);
      await db.query("insert into public.member_steward_requests(user_id) values($1)", [users.member.id]);
      await db.query("insert into public.member_access_events(organization_id,subject_user_id,actor_user_id,actor_role,action,entity_type) values($1,$2,$3,'advisor','viewed_profile','member')", [org, users.member.id, users.birchAdvisor.id]);
      await db.query("insert into public.member_calendar_feed_tokens(user_id,token_hash) values($1,$2)", [users.member.id, `fictional-${randomUUID()}`]);
      await db.query("insert into public.member_event_checkins(event_id,user_id) values($1,$2)", [`fictional-${randomUUID()}`, users.member.id]);
      for (const name of [null, "cedarCase", "newerCase"]) await db.query("insert into public.member_forms(user_id,template_key,status,organization_id,submitted_at,case_id) values($1,'fmla_self','submitted',$2,now(),$3)", [users.member.id, org, name && cases[name]]);
      await db.query("insert into public.member_appointments(user_id,steward_id,chapter_id,appointment_type,duration_minutes,starts_at,ends_at,routed_via) values($1,$2,$3,'office_hours',30,now()+interval '1 day',now()+interval '1 day 30 minutes','steward')", [users.member.id, users.birchSteward.id, birch]);
      for (const [chapter, words] of [[cedar, "Fictional Cedar summary"], [birch, "Fictional Birch summary"]]) await db.query("insert into public.chapter_contact_log(organization_id,chapter_id,subject_user_id,contact_kind,channel,purpose,summary,occurred_at) values($1,$2,$3,'member','phone','Fictional purpose',$4,now())", [org, chapter, users.member.id, words]);
      await db.query("insert into public.member_profile_details(user_id,phone) values($1,'+1 555 0100') on conflict (user_id) do update set phone=excluded.phone", [users.member.id]);
      await db.query("set local session_replication_role=origin");
      await visit(birch);

      // Each table is asked for the columns a client may read. A whole row is refused where
      // only some are granted, and a refusal says nothing about what can be seen.
      const { rows: places } = await db.query(`select c.relname as "table", a.attname as "column",
          (select string_agg(quote_ident(g.attname), ',' order by g.attnum) from pg_attribute g
            where g.attrelid=c.oid and g.attnum>0 and not g.attisdropped and has_column_privilege('authenticated',c.oid,g.attnum,'select')) as readable
        from pg_class c join pg_attribute a on a.attrelid=c.oid and not a.attisdropped
        where c.relnamespace='public'::regnamespace and c.relkind in ('r','p','v') and a.atttypid='uuid'::regtype and has_column_privilege('authenticated',c.oid,a.attnum,'select')
          and (a.attname in ('user_id','member_id','member_user_id','subject_user_id','reporter_id','owner_id','owner_user_id','recipient_id') or (c.relname='member_profiles' and a.attname='id')) order by 1,2`);
      const sweep = async (asked) => {
        const found = { other: [], filled: [], own: [], refused: [] };
        for (const { table, column, readable } of asked) {
          const about = `from (select ${readable} from public."${table}") t where t."${column}"=$1 and coalesce(to_jsonb(t)->>'case_id', case when '${table}'='member_cases' then t::text end, '') `;
          const elsewhere = `select 1 ${about} not like '%'||$2||'%' limit 1`;
          const values = [users.member.id, cases.cedarCase];
          if ((await db.query(elsewhere, values)).rows.length) found.filled.push(table);
          for (const [kind, answer] of [["other", await attempt(who, elsewhere, values)], ["own", await attempt(who, `select 1 ${about} like '%'||$2||'%' limit 1`, values)]]) {
            if (!answer.rows) found.refused.push(`${table}.${column}: ${answer.code} ${answer.message}`);
            else if (answer.rows.length) found[kind].push(kind === "own" ? table : `${table}.${column}`);
          }
        }
        return found;
      };
      const { other, filled, own, refused } = await sweep(places);
      // Two tables answer nobody who is signed in: their row rule asks a function no client may
      // run, and the apps read them through functions. Any other refusal is one to look at.
      const answersNobody = ["organization_coordination_user_participants.user_id", "organization_mission_badges.user_id"]
        .map((place) => `${place}: 42501 permission denied for function organization_coordination_can_read`);
      expect(refused.filter((line) => !answersNobody.includes(line))).toEqual([]);
      expect(other).toEqual([]);
      // The question is worth something: there was much to see, and the case itself is seen.
      expect(filled).toEqual(expect.arrayContaining(["member_profiles", "member_cases", "member_case_contacts", "member_case_outcomes", "member_conversations", "member_messages",
        "member_steward_requests", "member_forms", "member_appointments", "member_access_events", "member_calendar_feed_tokens", "member_event_checkins"]));
      expect(own).toEqual(expect.arrayContaining(["member_cases", "member_case_contacts", "member_case_outcomes"]));

      // And it would notice: with a policy that lets everybody read them, the four tables
      // that grant only some of their columns are named.
      const partly = ["member_access_events", "member_calendar_feed_tokens", "member_event_checkins", "member_steward_requests"];
      await db.query("savepoint opened");
      for (const table of partly) await db.query(`create policy fictional_open_to_all on public.${table} for select to authenticated using (true)`);
      expect(await sweep(places.filter(({ table }) => partly.includes(table)))).toMatchObject({ refused: [],
        other: ["member_access_events.subject_user_id", "member_calendar_feed_tokens.user_id", "member_event_checkins.user_id", "member_steward_requests.user_id"] });
      await db.query("rollback to savepoint opened"); await db.query("release savepoint opened");

      // Contact entries and the phone number are in no table a client may read, only in functions.
      const answers = {};
      for (const call of ["get_institutional_records_workspace()", "list_chapter_appointments()", "list_coordinator_cases('due')", "list_conversation_named_items('',null,null,'en')", "get_steward_badge_counts()",
        `list_archived_chapter_contacts('${cedar}','${org}',0,26)`, `list_archived_chapter_contacts('${birch}','${org}',0,26)`]) answers[call] = await attempt(who, `select to_jsonb(answer) v from public.${call} answer`);
      expect(answers["list_coordinator_cases('due')"].rows).toHaveLength(1);
      expect(answers["get_institutional_records_workspace()"].rows).toHaveLength(1);
      for (const words of ["Fictional Cedar summary", "Fictional Birch summary", "555 0100", cases.birchCase, cases.newerCase]) expect([words, Object.keys(answers).filter(call => JSON.stringify(answers[call]).includes(words))]).toEqual([words, []]);

      expect(await openDoors(who, "cedarCase")).toEqual(every);
      for (const name of ["birchCase", "newerCase"]) expect([name, await openDoors(who, name), await readsBeside(who, name)]).toEqual([name, [], []]);
      expect(await listed(who)).toEqual(["cedarCase"]);
      expect(await counted(who)).toEqual(["cedarCase"]);
      const named = (await attempt(who, "select public.casework_desk_case_details(array[$1::uuid]) v", [cases.cedarCase])).rows?.[0]?.v?.[0]?.memberName;
      expect(named).toBe("Fictional member");
      for (const role of ["steward", "coordinator", "advisor", "admin", "vp"]) expect([role, (await attempt(who, "select public.staff_can_see_user($1,$2) v", [users.member.id, role])).rows]).toEqual([role, [{ v: false }]]);
      await claims(users[who]);
      const { rows: [asked] } = await db.query(`select private.caller_may_see_member($1) as person,
        (select bool_or(private.member_form_actor_scope_and_identity_allowed($2,f)) from public.member_forms f where f.user_id=$1) as forms`, [users.member.id, users[who].id]);
      await claims(null);
      expect(asked).toEqual({ person: false, forms: false });
    } finally {
      delete cases.newerCase; delete files.newerCase;
    }
  }, 120000);
  it("keeps a restricted case and a protected identity closed after the move as before it", async () => {
    await membership(cedar, "revoked"); await visit(birch);
    await db.query("savepoint kind");
    await claims(users.cedarCoordinator);
    await db.query("update public.member_cases set is_restricted=true,restriction_reason='Fictional reason',restricted_by=$2,restricted_at=now() where id=$1", [cases.cedarCase, users.cedarCoordinator.id]);
    await claims(null);
    for (const who of ["cedarCoordinator", "cedarUnitCoordinator", "birchCoordinator"]) expect([who, await openDoors(who, "cedarCase")]).toEqual([who, []]);
    await db.query("insert into public.casework_access_grants(case_id,grantee_user_id,organization_id,chapter_id,reason,granted_by) values($1,$2,$3,$4,'Fictional reason',$2)", [cases.cedarCase, users.cedarCoordinator.id, org, cedar]);
    expect(await openDoors("cedarCoordinator", "cedarCase")).toEqual(every);
    expect(await openDoors("cedarUnitCoordinator", "cedarCase")).toEqual([]);
    await db.query("rollback to savepoint kind");
    await db.query("insert into private.case_identity_privacy(case_id) values($1)", [cases.cedarCase]);
    for (const who of ["cedarCoordinator", "cedarUnitCoordinator"]) expect([who, await doors["open the case"](who, "cedarCase")]).toEqual([who, false]);
  }, 60000);

  // #15953 owns this one; here nobody gains or loses anything.
  it("treats the case of somebody who left the organization as before, and closes everything in a suspended one", async () => {
    await anotherUnion();
    await db.query("savepoint left_union");
    await membership(cedar, "revoked"); await membership(birch, "revoked"); await belongs("revoked");
    const open = async () => { const seen = []; for (const who of ["cedarCoordinator", "birchCoordinator", "cedarUnitCoordinator", "mapleCoordinator"]) if (await doors["open the case"](who, "cedarCase")) seen.push(who); return seen; };
    await visit(cedar); expect(await open()).toEqual(["cedarCoordinator"]);
    await visit(birch); expect(await open()).toEqual(["birchCoordinator"]);
    await visit(maple); expect(await open()).toEqual([]);
    await db.query("rollback to savepoint left_union");
    await visit(birch);
    await db.query("update public.organizations set status='suspended' where id=$1", [org]);
    expect(await openDoors("birchCoordinator", "birchCase")).toEqual([]);
  }, 60000);

  it("gives a coordinator of one chapter who is a Steward of the other no coordinator's hand on that case", async () => {
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users.cedarCoordinator.id, birch]);
    await hat("cedarCoordinator", "steward", birch);
    await trails();
    for (const chapter of [cedar, birch]) {
      await visit(chapter);
      for (const door of ["read its contacts", "read its outcome", "add a note", "log a contact", "change the deadline", "record an outcome", "record a settlement", "assign it", "list who may take it", "ask to remove a file"]) {
        expect([door, await doors[door]("cedarCoordinator", "birchCase")]).toEqual([door, false]);
      }
      // The case itself is open to them as a Steward; what stands beside it is the coordinator's.
      await db.query("savepoint as_steward");
      await db.query("set local session_replication_role=replica");
      await db.query("update public.member_cases set steward_user_id=$2 where id=$1", [cases.birchCase, users.cedarCoordinator.id]);
      await db.query("set local session_replication_role=origin");
      await visitAs("cedarCoordinator", birch);
      expect(await doors["open the case"]("cedarCoordinator", "birchCase")).toBe(true);
      expect(await readsBeside("cedarCoordinator", "birchCase")).toEqual([]);
      await db.query("rollback to savepoint as_steward");
      expect(await readsBeside("cedarCoordinator", "cedarCase")).toEqual(beside);
      expect(await openDoors("cedarCoordinator", "cedarCase")).toEqual(every);
    }
  }, 60000);

  // The wider sight is of a name only: nothing else of the other
  // chapter comes with it.
  it("keeps the other chapter's appointments, contact entries and phone details closed", async () => {
    await db.query("insert into public.member_appointments(user_id,steward_id,chapter_id,appointment_type,duration_minutes,starts_at,ends_at,routed_via) values($1,$2,$3,'office_hours',30,now()+interval '1 day',now()+interval '1 day 30 minutes','steward')", [users.member.id, users.birchSteward.id, birch]);
    await db.query("insert into public.chapter_contact_log(organization_id,chapter_id,subject_user_id,contact_kind,channel,purpose,summary,occurred_at) values($1,$2,$3,'member','phone','Fictional purpose','Fictional Birch summary',now())", [org, birch, users.member.id]);
    await db.query("insert into public.member_profile_details(user_id,phone) values($1,'+1 555 0100') on conflict (user_id) do update set phone=excluded.phone", [users.member.id]);
    for (const chapter of [cedar, birch]) {
      await visit(chapter);
      for (const who of ["cedarCoordinator", "cedarUnitCoordinator", "cedarSteward", "cedarAdmin"]) {
        for (const table of ["member_appointments", "member_profile_details"]) await expectNothingAboutTheMember(who, table);
        const answers = [
          await attempt(who, "select * from public.list_chapter_appointments()"),
          await attempt(who, "select public.get_institutional_records_workspace() v"),
        ];
        expect(JSON.stringify(answers)).not.toContain("Fictional Birch summary");
        expect(answers[0].rows ?? []).toEqual([]);
      }
    }
  }, 60000);

  // Together with #9491 (20261221034000): a coordinator assigned to a group
  // covers the chapters below it. Cedar lies in the region, Birch beside it.
  it("lets a coordinator over a group reach the cases of its chapters and not of the chapter beside it", async () => {
    await regionOver(cedar);
    const seen = [];
    for (const chapter of [cedar, birch]) {
      await visit(chapter);
      expect(await openDoors("regionCoordinator", "birchCase")).toEqual([]);
      expect(await counted("regionCoordinator")).toEqual(["cedarCase"]);
      seen.push(await openDoors("regionCoordinator", "cedarCase"));
      expect(await openDoors("cedarCoordinator", "cedarCase")).toEqual(every);
      expect((await attempt("regionCoordinator", "select full_name from public.member_profiles where id=$1", [users.member.id])).rows).toEqual([{ full_name: "Fictional member" }]);
    }
    // Every way they have in their own right, whichever chapter the member has open.
    expect(seen[1]).toEqual(seen[0]);
    expect(seen[0]).toEqual(every);
  }, 120000);

  it("reminds a coordinator over a group once for a member of two chapters below it", async () => {
    const elm = `own-elm-${org}`;
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Elm',$1,$2,9994)", [elm, org]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users.member.id, elm]);
    await regionOver(cedar, elm);
    for (const chapter of [cedar, elm, birch]) {
      await visit(chapter);
      expect([chapter, await reminders("regionCoordinator", "cedarCase", cedar)]).toEqual([chapter, 1]);
      expect([chapter, await reminders("cedarCoordinator", "cedarCase", cedar)]).toEqual([chapter, 1]);
      expect([chapter, await reminders("regionCoordinator", "birchCase", birch)]).toEqual([chapter, 0]);
    }
  }, 60000);

  it("goes on reminding a coordinator over a group after the member has left the region", async () => {
    await regionOver(cedar);
    await membership(cedar, "revoked");
    await visit(birch);
    for (const [who, ways, notices] of [["regionCoordinator", every, 1], ["cedarCoordinator", every, 1], ["cedarUnitCoordinator", every, 1]]) {
      expect([who, await openDoors(who, "cedarCase")]).toEqual([who, ways]);
      expect([who, await reminders(who, "cedarCase", cedar)]).toEqual([who, notices]);
    }
  }, 60000);

  // #16112, line 1. The list and the figures above it are the same cases.
  it("counts the case of a member who left the chapter in the figures of the desk that lists it", async () => {
    await anotherUnion(); await regionOver(cedar); await deskCopies();
    await membership(cedar, "revoked");
    for (const chapter of [birch, maple, null]) {
      await visit(chapter);
      for (const who of ["cedarCoordinator", "cedarUnitCoordinator", "unionCoordinator"]) {
        expect([chapter, who, await listed(who)]).toEqual([chapter, who, ["cedarCase"]]);
        expect([chapter, who, await figures(who)]).toEqual([chapter, who, { tiles: ["cedarCase"], trends: ["cedarCase"] }]);
      }
      expect([chapter, await figures("birchCoordinator")]).toEqual([chapter, { tiles: ["birchCase"], trends: ["birchCase"] }]);
      for (const who of ["regionCoordinator", "mapleCoordinator"]) {
        expect([chapter, who, await listed(who)]).toEqual([chapter, who, []]);
        expect([chapter, who, await figures(who)]).toEqual([chapter, who, { tiles: [], trends: [] }]);
      }
      const answer = await attempt("cedarCoordinator", "select public.get_coordinator_kpis() v");
      expect(answer.rows?.[0].v.byArticle, answer.message).toEqual([{ articles: "Article 9", count: 1 }]);
      expect(done(await attempt("cedarCoordinator", "select public.get_coordinator_desk_trends('month',2) v"))).toBe(true);
    }
    // The fault: the texts before this file leave the case out.
    await visit(birch);
    expect(await figures("cedarCoordinator", "_before")).toEqual({ tiles: [], trends: [] });
  }, 120000);

  it("counts a restricted case of a moved member only for those who may open it", async () => {
    await deskCopies();
    await membership(cedar, "revoked"); await visit(birch);
    await restrict("cedarCase", null);
    for (const who of ["cedarCoordinator", "unionCoordinator", "birchCoordinator"]) expect([who, (await figures(who)).tiles.includes("cedarCase"), (await listed(who)).includes("cedarCase")]).toEqual([who, false, false]);
    await db.query("insert into public.casework_access_grants(case_id,grantee_user_id,organization_id,chapter_id,reason,granted_by) values($1,$2,$3,$4,'Fictional reason',$2)", [cases.cedarCase, users.cedarCoordinator.id, org, cedar]);
    expect(await figures("cedarCoordinator")).toEqual({ tiles: ["cedarCase"], trends: ["cedarCase"] });
    for (const who of ["unionCoordinator", "birchCoordinator"]) expect([who, (await figures(who)).tiles.includes("cedarCase")]).toEqual([who, false]);
  }, 60000);

  // #16153. The list and the figures ask about a shared case, not about the
  // chapter its member has open. The dashboard's tiles got the same rule in 20261221067103.
  it("keeps a shared case in the desk's list and figures whichever chapter its member has open", async () => {
    await anotherUnion(); await deskCopies();
    // Coordinates Cedar and Birch, works in Birch, and is given a restricted Cedar case.
    await person("bothCoordinator", [cedar, birch], cedar, "coordinator"); await hat("bothCoordinator", "coordinator", birch);
    await visitAs("bothCoordinator", birch);
    await restrict("cedarCase", null);
    await db.query("set local session_replication_role=replica");
    await db.query("insert into public.casework_step_transitions(case_id,organization_id,chapter_id,from_step,to_step,outcome,transitioned_by,idempotency_key) values($1,$2,$3,'Fictional step','Step 2','Fictional outcome',$4,gen_random_uuid())", [cases.cedarCase, org, cedar, users.unionCoordinator.id]);
    await db.query("set local session_replication_role=origin");
    const measured = async () => (await attempt("bothCoordinator", "select step from public.casework_dashboard_median_days_per_step()")).rows?.some(row => row.step === "Fictional step");
    const shown = async () => ({ list: await listed("bothCoordinator"), ...await figures("bothCoordinator"), measured: await measured() });
    const own = { list: ["birchCase"], tiles: ["birchCase"], trends: ["birchCase"], measured: false };
    const both = { list: ["cedarCase", "birchCase"], tiles: ["cedarCase", "birchCase"], trends: ["cedarCase", "birchCase"], measured: true };
    await visit(cedar);
    expect(await shown()).toEqual(own);
    await db.query("insert into public.casework_access_grants(case_id,grantee_user_id,organization_id,chapter_id,reason,granted_by) values($1,$2,$3,$4,'Fictional reason',$5)", [cases.cedarCase, users.bothCoordinator.id, org, cedar, users.unionCoordinator.id]);
    for (const chapter of [cedar, birch, maple, null]) {
      await visit(chapter);
      expect([chapter, await doors["open the case"]("bothCoordinator", "cedarCase")]).toEqual([chapter, true]);
      expect([chapter, await shown()]).toEqual([chapter, both]);
    }
    // The fault: the figures before this file lose it while the member has the other union open, or none.
    await visit(cedar);
    expect(await figures("bothCoordinator", "_before")).toEqual({ tiles: ["cedarCase", "birchCase"], trends: ["cedarCase", "birchCase"] });
    for (const chapter of [maple, null]) {
      await visit(chapter);
      expect([chapter, await figures("bothCoordinator", "_before")]).toEqual([chapter, { tiles: ["birchCase"], trends: ["birchCase"] }]);
    }
    await db.query("update public.casework_access_grants set revoked_at=now(),revoked_by=$2 where case_id=$1", [cases.cedarCase, users.unionCoordinator.id]);
    for (const chapter of [cedar, maple]) { await visit(chapter); expect([chapter, await shown()]).toEqual([chapter, own]); }
  }, 120000);

  // #16112, line 2. Who may be given a restricted case, and who can open it then.
  it("opens a restricted case for the one person a grant names, whichever chapter its member has open", async () => {
    await anotherUnion(); await regionOver(cedar);
    await person("cedarColleague", [cedar], cedar, "coordinator");
    await restrict("cedarCase", "cedarCoordinator");
    const all = ["cedarColleague", "regionCoordinator", "unionCoordinator", "cedarUnitCoordinator", "birchCoordinator", "mapleCoordinator", "cedarSteward", "birchSteward", "mapleSteward", "cedarAdvisor", "birchAdvisor", "birchAdmin"];
    const openTo = async () => { const seen = []; for (const who of all) if (await doors["open the case"](who, "cedarCase") || await reached(who, "cedarCase")) seen.push(who); return seen; };
    const give = who => act("cedarCoordinator", "select (public.casework_grant_access($1,$2,'Fictional reason')).id", [cases.cedarCase, users[who].id]);
    for (const inCedar of ["active", "revoked"]) {
      await membership(cedar, inCedar);
      for (const chapter of [cedar, birch, maple, null]) {
        if (inCedar === "revoked" && chapter === cedar) continue;
        await visit(chapter);
        const state = [inCedar, chapter];
        expect([state, await openTo()]).toEqual([state, []]);
        // #16048 (067149): the coordinator of the unit the member left also keeps the case.
        const own = ["cedarColleague", "regionCoordinator", "unionCoordinator", "cedarUnitCoordinator"];
        for (const who of all) {
          await db.query("savepoint pair");
          const answer = await give(who);
          if (!own.includes(who)) {
            expect([state, who, answer.code, await openTo()]).toEqual([state, who, "22023", []]);
          } else {
            expect([state, who, answer.message, await openTo()]).toEqual([state, who, undefined, [who]]);
            const grant = answer.rows[0].id;
            const floor = (await db.query("select max(id) v from public.casework_audit_events where case_id=$1", [cases.cedarCase])).rows[0].v;
            expect((await act("cedarCoordinator", "select public.casework_revoke_access($1)", [grant])).message).toBeUndefined();
            expect([state, who, "revoked", await openTo()]).toEqual([state, who, "revoked", []]);
            // Undoing that revoke asks the same question and gives the same person the case back.
            const entry = JSON.stringify({ target_id: `${cases.cedarCase}:${users[who].id}`, organization_id: org, action_kind: "case_access_revoke", before_image: { active_grant_id: grant, audit_floor: floor } });
            await claims(users.cedarCoordinator);
            for (const mode of ["check", "apply"]) await db.query("select private.learning_undo_case_access($1,$2::jsonb)", [mode, entry]);
            await claims(null);
            expect([state, who, "undone", await openTo()]).toEqual([state, who, "undone", [who]]);
          }
          await db.query("rollback to savepoint pair"); await db.query("release savepoint pair");
        }
      }
    }
  }, 240000);

  it("gives nobody a restricted case they could not open with the grant", async () => {
    await anotherUnion();
    await restrict("cedarCase", "cedarCoordinator");
    await visitAs("member", maple);
    // The case's own coordinator, who has the other union open and no post there.
    await person("away", [cedar], cedar, "coordinator"); await moveTo("away");
    expect(await mayBeGiven("away", "cedarCase")).toBe(false);
    await visitAs("away", cedar);
    expect(await mayBeGiven("away", "cedarCase")).toBe(true);
  }, 60000);

  // #16112, line 3.
  it("lets a coordinator over a group restrict and share the case of a member who left, and no one beside the group", async () => {
    await regionOver(cedar);
    const home = `own-home-${org}`, beside = randomUUID();
    await person("besideCoordinator", [home], home, "coordinator");
    await db.query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) select $1,$2,id,'Fictional region beside','Region' from private.organization_groups where organization_id=$1 and parent_id is null", [org, beside]);
    await db.query("update private.organization_groups set parent_id=$3 where organization_id=$1 and chapter_id=$2", [org, birch, beside]);
    await db.query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id) values($1,$2,'coordinator',$3,$4)", [org, users.besideCoordinator.id, beside, home]);
    const set = (who, on) => act(who, "select (public.casework_set_restriction($1,$2,'Fictional reason')).is_restricted v", [cases.cedarCase, on]);
    for (const [inCedar, chapter] of [["active", cedar], ["active", birch], ["revoked", birch], ["revoked", null]]) {
      await db.query("savepoint group_state");
      await membership(cedar, inCedar); await visit(chapter);
      const state = [inCedar, chapter];
      await db.query("set local session_replication_role=replica");
      await db.query("update public.member_cases set coordinator_user_id=$2,steward_user_id=$3 where id=$1", [cases.cedarCase, users.regionCoordinator.id, users.cedarSteward.id]);
      await db.query("set local session_replication_role=origin");
      for (const who of ["besideCoordinator", "birchCoordinator", "birchSteward"]) expect([state, who, (await set(who, true)).code]).toEqual([state, who, "P0002"]);
      // They reach the case and still do not decide who sees it.
      expect([state, (await set("cedarSteward", true)).detail]).toEqual([state, "casework_access_coordinator_only"]);
      expect([state, await set("regionCoordinator", true)]).toEqual([state, { rows: [{ v: true }] }]);
      const shared = await act("regionCoordinator", "select (public.casework_grant_access($1,$2,'Fictional reason')).id", [cases.cedarCase, users.cedarCoordinator.id]);
      expect([state, shared.message]).toEqual([state, undefined]);
      expect((await act("regionCoordinator", "select public.casework_revoke_access($1)", [shared.rows[0].id])).message).toBeUndefined();
      expect([state, await set("regionCoordinator", false)]).toEqual([state, { rows: [{ v: false }] }]);
      await db.query("rollback to savepoint group_state"); await db.query("release savepoint group_state");
    }
  }, 120000);

  // Opening, search, the clause counts, the shared case rule, reminders and
  // automations are six texts. They have to give one answer in every state.
  // So do the list and the two desk figures, each for the chapter the
  // coordinator has open; and a grant that is accepted has to open the case.
  it("gives one answer to the same person in every place, whatever the member's memberships", async () => {
    await anotherUnion(); await regionOver(cedar); await deskCopies();
    await person("bothCoordinator", [cedar, birch], cedar, "coordinator"); await hat("bothCoordinator", "coordinator", birch);
    // Shared with somebody who is staff of Cedar and coordinator of Birch only.
    await person("shared", [birch, cedar], birch, "coordinator"); await hat("shared", "advisor", cedar);
    await db.query("insert into public.casework_access_grants(case_id,grantee_user_id,organization_id,chapter_id,reason,granted_by) values($1,$2,$3,$4,'Fictional reason',$5)", [cases.cedarCase, users.shared.id, org, cedar, users.unionCoordinator.id]);
    // Staff of Cedar who coordinates in the other union: no case of this one is theirs to work.
    await person("across", [cedar], cedar, "advisor"); await moveTo("across"); await hat("across", "coordinator", maple);
    const article = { cedarCase: "Article 91", birchCase: "Article 92" };
    for (const name of Object.keys(article)) {
      await db.query("update public.member_cases set articles=$2 where id=$1", [cases[name], article[name]]);
      await db.query("insert into public.contract_clauses(organization_id,article,section,category,title,summary,status) values($1,$2,'1','Proof','Fictional clause','Fictional summary','published')", [org, article[name]]);
    }
    const people = ["cedarCoordinator", "birchCoordinator", "cedarUnitCoordinator", "regionCoordinator", "bothCoordinator", "shared", "unionCoordinator", "mapleCoordinator", "across"];
    const differ = [], opened = {}, given = {}, managed = {};
    for (const [inUnion, inCedar, inBirch] of [["active", "active", "active"], ["active", "revoked", "active"], ["active", "active", "revoked"], ["active", "revoked", "revoked"], ["revoked", "revoked", "revoked"]]) {
      await membership(cedar, inCedar); await membership(birch, inBirch); await belongs(inUnion);
      for (const [open, chapter] of [["cedar", cedar], ["birch", birch], ["maple", maple], ["none", null]]) {
        await visit(chapter);
        for (const who of people) {
          const counts = (await attempt(who, "select public.list_contract_clause_grievance_counts() v")).rows?.[0]?.v ?? [];
          const onList = named(await attempt(who, "select id from public.list_coordinator_cases('all')")).join();
          for (const [place, shown] of Object.entries(await figures(who))) {
            if (shown.join() !== onList) differ.push(`${inUnion}/${inCedar}/${inBirch} open ${open} ${who}: lists ${onList}, ${place} ${shown.join()}`);
          }
          for (const name of ["cedarCase", "birchCase"]) {
            const row = await doors["open the case"](who, name);
            const answers = { search: await doors["find it by search"](who, name), clauses: counts.some(entry => entry.article === article[name].toLowerCase() && entry.count > 0) };
            // As before: the shared rule and a reminder ask for a post in the case's own
            // chapter, which tells only for somebody who left the union (#15953); and
            // the coordinator of the whole union is reminded only when assigned.
            const { rows: [{ v: post }] } = await db.query("select private.actor_has_chapter_staff_role($1,$2) v", [users[who].id, name === "cedarCase" ? cedar : birch]);
            if (post || inUnion === "active") answers.rule = await reached(who, name);
            if (!["unionCoordinator", "mapleCoordinator"].includes(who)) {
              if (post || inUnion === "active") answers.reminder = await reminded(who, name);
              answers.automation = (await db.query("select private.automation_v2_case_visible($1,$2,$3) v", [users[who].id, org, cases[name]])).rows[0].v;
            }
            const state = `${inUnion}/${inCedar}/${inBirch} open ${open} ${who} ${name}`;
            const key = `${inUnion}/${inCedar}/${inBirch}/${open}`;
            if (row) (opened[key] ??= []).push(`${who} ${name}`);
            if (await manages(who, name)) (managed[key] ??= []).push(`${who} ${name}`);
            if (await mayBeGiven(who, name)) {
              (given[key] ??= []).push(`${who} ${name}`);
              await db.query("savepoint grant_opens");
              await restrict(name, null);
              await db.query("insert into public.casework_access_grants(case_id,grantee_user_id,organization_id,chapter_id,reason,granted_by) select $1,$2,$3,$4,'Fictional reason',$5 where not exists (select 1 from public.casework_access_grants g where g.case_id=$1 and g.grantee_user_id=$2 and g.revoked_at is null)", [cases[name], users[who].id, org, name === "cedarCase" ? cedar : birch, users.unionCoordinator.id]);
              if (!await doors["open the case"](who, name)) differ.push(`${state}: a grant is accepted and opens nothing`);
              await db.query("rollback to savepoint grant_opens"); await db.query("release savepoint grant_opens");
            }
            for (const [place, answer] of Object.entries(answers)) if (answer !== row) differ.push(`${state}: opens ${row}, ${place} ${answer}`);
          }
        }
      }
    }
    expect(differ).toEqual([]);
    // While in the union the open chapter decides nothing, for anybody but the person a case is shared with.
    for (const state of ["active/active/active", "active/revoked/active", "active/active/revoked", "active/revoked/revoked"]) {
      for (const open of ["cedar", "birch", "maple", "none"]) {
        const from = (places, who) => (places[`${state}/${open}`] ?? []).filter(entry => entry.startsWith(`${who} `)).map(entry => entry.split(" ")[1]);
        const answer = who => from(opened, who);
        // Whoever coordinates the case may be given it when it is restricted, and decides who sees it.
        for (const who of ["cedarCoordinator", "birchCoordinator", "cedarUnitCoordinator", "regionCoordinator", "bothCoordinator", "unionCoordinator"]) {
          expect([state, open, who, "given", from(given, who)]).toEqual([state, open, who, "given", answer(who)]);
          expect([state, open, who, "manages", from(managed, who)]).toEqual([state, open, who, "manages", answer(who)]);
        }
        expect([state, open, "shared", from(managed, "shared")]).toEqual([state, open, "shared", ["birchCase"]]);
        for (const who of ["mapleCoordinator", "across"]) expect([state, open, who, from(managed, who)]).toEqual([state, open, who, []]);
        expect([state, open, from(given, "mapleCoordinator")]).toEqual([state, open, []]);
        expect([state, open, answer("cedarCoordinator")]).toEqual([state, open, ["cedarCase"]]);
        expect([state, open, answer("regionCoordinator")]).toEqual([state, open, ["cedarCase"]]);
        expect([state, open, answer("birchCoordinator")]).toEqual([state, open, ["birchCase"]]);
        expect([state, open, answer("bothCoordinator")]).toEqual([state, open, ["cedarCase", "birchCase"]]);
        expect([state, open, answer("unionCoordinator")]).toEqual([state, open, ["cedarCase", "birchCase"]]);
        expect([state, open, answer("cedarUnitCoordinator")]).toEqual([state, open, ["cedarCase"]]);
        for (const who of ["mapleCoordinator", "across"]) expect([state, open, who, answer(who)]).toEqual([state, open, who, []]);
      }
    }
  }, 480000);

  it("answers no, and never nothing, for a coordinator who has no chapter open", async () => {
    await visitAs("cedarCoordinator", null);
    await claims(users.cedarCoordinator);
    expect((await db.query("select private.coordinator_covers_case(c) v from public.member_cases c where c.id=any($1::uuid[])", [[cases.cedarCase, cases.birchCase]])).rows).toEqual([{ v: false }, { v: false }]);
    await claims(null);
  });

  // The audit thread's condition for judging persons by membership for the
  // coordinator only: nobody else of the other chapter reaches the case.
  it("gives the other chapter's Steward, Advisor, Admin and President no way to the case", async () => {
    for (const chapter of [cedar, birch]) {
      await visit(chapter);
      for (const [side, name] of [["cedar", "birchCase"], ["birch", "cedarCase"]]) {
        for (const role of ["Steward", "Advisor", "Admin", "President"]) {
          const who = side + role;
          expect([who, name, await openDoors(who, name)]).toEqual([who, name, []]);
          expect([who, (await attempt(who, "select id from public.list_coordinator_cases('all')")).rows ?? []]).toEqual([who, []]);
          expect(await counted(who)).not.toContain(name);
        }
      }
    }
  }, 120000);

  it("filters the case audit by a recorded settlement and a confirmed issue, for the case's own chapter only", async () => {
    await visit(birch);
    await db.query("insert into public.coordinator_case_audit(case_id,user_id,actor_id,action,after_value) values($1,$2,$3,'settlement_recorded','{}')", [cases.cedarCase, users.member.id, users.cedarCoordinator.id]);
    const kinds = async (who, kind) => attempt(who, "select jsonb_array_length(public.list_coordinator_case_audit(p_kind=>$1)) v", [kind]);
    expect(await kinds("cedarCoordinator", "settlement_recorded")).toEqual({ rows: [{ v: 1 }] });
    expect(await kinds("cedarCoordinator", "issue_confirmed")).toEqual({ rows: [{ v: 0 }] });
    for (const kind of ["settlement_recorded", "issue_confirmed"]) expect(await kinds("birchCoordinator", kind)).toEqual({ rows: [{ v: 0 }] });
    expect(await kinds("cedarCoordinator", "fictional_kind")).toMatchObject({ code: "22023" });
  }, 60000);

  // #16153: the dashboard's tiles ask about a shared case, not about the chapter its member has open.
  it("counts a shared case in the dashboard's tiles whichever chapter its member has open", async () => {
    await anotherUnion();
    await person("bothCoordinator", [cedar, birch], cedar, "coordinator"); await hat("bothCoordinator", "coordinator", birch);
    await visitAs("bothCoordinator", birch);
    await db.query("set local session_replication_role=replica");
    await db.query("update public.member_cases set is_restricted=true,restriction_reason='Fictional reason',restricted_by=$2,restricted_at=now() where id=$1", [cases.cedarCase, users.unionCoordinator.id]);
    await db.query("set local session_replication_role=origin");
    const tiles = async () => (await attempt("bothCoordinator", "select coalesce(sum(case_count),0)::int n from public.casework_dashboard_open_cases_by_step()")).rows?.[0].n;
    await visit(cedar);
    expect(await tiles()).toBe(1);
    await db.query("insert into public.casework_access_grants(case_id,grantee_user_id,organization_id,chapter_id,reason,granted_by) values($1,$2,$3,$4,'Fictional reason',$5)", [cases.cedarCase, users.bothCoordinator.id, org, cedar, users.unionCoordinator.id]);
    for (const chapter of [cedar, birch, maple, null]) { await visit(chapter); expect([chapter, await tiles()]).toEqual([chapter, 2]); }
    await db.query("update public.casework_access_grants set revoked_at=now(),revoked_by=$2 where case_id=$1", [cases.cedarCase, users.unionCoordinator.id]);
    for (const chapter of [cedar, maple]) { await visit(chapter); expect([chapter, await tiles()]).toEqual([chapter, 1]); }
  }, 60000);

  it("leaves the account lifecycle review complete, so that a later migration can check it", async () => {
    expect((await db.query("select * from private.account_lifecycle_referential_action_trigger_issues()")).rows).toEqual([]);
  });

  it("keeps the shared tests out of reach of every client role", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      for (const signature of ["private.role_covers_case(uuid,text,text,uuid)", "private.coordinator_reaches_person(uuid,uuid)", "private.coordinator_keeps_case(uuid,public.member_cases)", "private.coordinator_covers_case(public.member_cases)", "private.coordinator_covers_case_id(uuid)"]) {
        // The row policies beside a case ask the last one with the reader's rights.
        const asked = role === "authenticated" && signature === "private.coordinator_covers_case_id(uuid)";
        expect([role, signature, (await db.query("select pg_catalog.has_function_privilege($1,$2,'execute') v", [role, signature])).rows[0].v]).toEqual([role, signature, asked]);
      }
    }
  });
});

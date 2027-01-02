// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { loadMigrationSql } from "./helpers/migration.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

// REQ-UG-STEWARD-ISSUE-TRACKER-20261218 (#14666), slice S1: the
// chapter's workplace issues, read and changed by its Stewards at any scope
// and by staff with chapter reach, never by a
// member, another chapter's Steward or another organization, and only with
// the held switch released and on, two-step verification and a full session.
describe.skipIf(!process.env.SUPABASE_DB_URL)("steward workplace issue tracker on an owned disposable database", () => {
  let db;
  const f = { users: {}, sessions: new Map() };
  const query = (sql, args) => db.query(sql, args);
  async function person(name, tenant, home, { role = null, email = null } = {}) {
    const id = randomUUID(), session = randomUUID();
    f.users[name] = id; f.sessions.set(id, session);
    await query("insert into auth.users(id,email) values($1,$2)", [id, email ?? `${id}@example.invalid`]);
    await query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
    await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [tenant, id]);
    await query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, home]);
    await query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, home, `Fictional ${name}`]);
    if (role) await query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [tenant, id, role]);
    return id;
  }
  async function cover(name, home, unit) {
    const id = f.users[name];
    await query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [id, home]);
    await query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [id, home]);
    await scopeFixtureSteward(db, id, home, unit);
  }
  async function as(name, sql, args = [], { aal = "aal2" } = {}) {
    const actor = f.users[name];
    await query("savepoint issue_call");
    try {
      await query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor, role: "authenticated", session_id: f.sessions.get(actor), aal })]);
      await query("set local role authenticated");
      const value = (await query(sql, args)).rows[0]?.v;
      await query("reset role"); await query("release savepoint issue_call");
      return { ok: true, value };
    } catch (error) {
      await query("rollback to savepoint issue_call"); await query("release savepoint issue_call");
      return { ok: false, code: error.code, message: error.message, hint: error.hint };
    }
  }
  const SWITCH = "features.steward.workplace_issues";
  const switchOn = async (tenant = f.org) => {
    await query("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH]);
    await query(`insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, $2, 'true'::jsonb)
      on conflict (organization_id, setting_key) do update set value = excluded.value`, [tenant, SWITCH]);
  };
  const today = async () => (await query("select (now() at time zone 'America/New_York')::date::text d")).rows[0].d;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "steward-workplace-issues-proof" });
    await db.connect(); await query("begin");
    f.org = randomUUID(); f.foreignOrg = randomUUID();
    f.chapter = `issues-${f.org}`; f.elsewhere = `issues-other-${f.org}`; f.away = `issues-foreign-${f.org}`;
    await query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Issues Local'),($2::uuid,$2::text,'Fictional Other Local')", [f.org, f.foreignOrg]);
    for (const [home, tenant] of [[f.chapter, f.org], [f.elsewhere, f.org], [f.away, f.foreignOrg]]) {
      await query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9972)", [home, tenant]);
    }
    await query(`insert into public.organization_case_types(organization_id,type_key,label_en,label_es)
      select $1,d.type_key,d.label_en,d.label_es from private.default_organization_case_types() d on conflict do nothing`, [f.org]);
    f.unit = randomUUID(); f.otherUnit = randomUUID(); f.awayUnit = randomUUID();
    await query("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1::uuid,$2,$3,'Fictional Loading Dock','worksite'),($4::uuid,$2,$3,'Fictional Night Shift','unit')",
      [f.unit, f.org, f.chapter, f.otherUnit]);
    await query("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1::uuid,$2,$3,'Fictional Elsewhere Unit','unit')", [f.awayUnit, f.org, f.elsewhere]);
    await person("member", f.org, f.chapter);
    await person("second", f.org, f.chapter);
    await person("third", f.org, f.chapter);
    await person("outsider", f.org, f.elsewhere);
    await person("steward", f.org, f.chapter, { role: "steward" });
    await person("unitSteward", f.org, f.chapter, { role: "steward" });
    await person("otherChapter", f.org, f.elsewhere, { role: "steward" });
    await person("foreign", f.foreignOrg, f.away, { role: "steward" });
    await person("coordinator", f.org, f.chapter, { role: "coordinator" });
    await person("admin", f.org, f.chapter, { role: "admin" });
    await cover("steward", f.chapter, f.unit);
    await cover("unitSteward", f.chapter, f.otherUnit);
    await cover("otherChapter", f.elsewhere, f.awayUnit);
    const awayUnit = (await query("select id from private.chapter_units where chapter_id=$1 limit 1", [f.away])).rows[0]?.id;
    if (awayUnit) await cover("foreign", f.away, awayUnit);
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3),($1,$2,$4)", [f.unit, f.chapter, f.users.member, f.users.second]);
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [f.otherUnit, f.chapter, f.users.third]);
    await query("select set_config('request.jwt.claims','',true)");
  }, 60_000);
  beforeEach(async () => { await query("savepoint issue_case"); });
  afterEach(async () => { await query("rollback to savepoint issue_case"); });
  afterAll(async () => { if (db) { await query("rollback").catch(() => {}); await db.end(); } });

  const fields = (extra = {}) => ({ chapterId: f.chapter, title: "Fictional broken ladder", description: "The ladder in the loading dock has a cracked rung.", worksiteUnitId: f.unit, raisedOn: extra.raisedOn, ...extra });
  const save = async (name, extra = {}, { members = [f.users.member], key = randomUUID(), id = null, revision = null } = {}) =>
    as(name, "select public.save_chapter_workplace_issue($1,$2::jsonb,$3::uuid[],$4,$5) v",
      [id, JSON.stringify(fields({ raisedOn: await today(), ...extra })), members, revision, key]);
  const list = (name, ...args) => as(name, "select public.list_chapter_workplace_issues($1,$2::text[],$3,$4,$5::jsonb,$6) v",
    [f.chapter, args[0] ?? null, args[1] ?? null, args[2] ?? false, args[3] ? JSON.stringify(args[3]) : null, args[4] ?? 50]);
  const get = (name, id, options) => as(name, "select public.get_chapter_workplace_issue($1) v", [id], options);
  const status = (name, id, next, note, revision) => as(name, "select public.set_chapter_workplace_issue_status($1,$2,$3,$4) v", [id, next, note, revision]);

  it("is on for every organization once released, off where an organization turned it off, and off everywhere while held (#14666)", async () => {
    // In a fresh database the switch is still held; releasing it is operator data.
    expect(await list("steward")).toMatchObject({ ok: false, code: "42501", hint: "switch_off" });
    await query("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH]);
    expect((await query("select count(*)::int n from public.organization_setting_values where setting_key = $1", [SWITCH])).rows[0].n).toBe(0);
    expect(await list("steward")).toMatchObject({ ok: true, value: { counts: { open: 0, in_progress: 0, closed: 0 } } });
    expect(await save("steward")).toMatchObject({ ok: true });
    const stored = (value) => query(`insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, $2, $3::jsonb)
      on conflict (organization_id, setting_key) do update set value = excluded.value`, [f.org, SWITCH, value]);
    await stored("false");
    expect(await list("steward")).toMatchObject({ ok: false, code: "42501", hint: "switch_off" });
    await stored("true");
    await query("update public.platform_setting_definitions set release_at = 'infinity' where key = $1", [SWITCH]);
    expect(await list("steward")).toMatchObject({ ok: false, code: "42501", hint: "switch_off" });
  });

  it("keeps every write by a shared demo persona as practice and its reads working (#14666)", async () => {
    await switchOn();
    await query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    await person("demoSteward", f.org, f.chapter, { role: "steward", email: "maya.thompson@example.invalid" });
    await cover("demoSteward", f.chapter, f.unit);
    await query("set local union_ground.shared_demo_persona_maintenance = 'off'");
    const logged = await save("steward");
    const id = logged.value.id;
    await query("set local session_replication_role=replica");
    const report = (await query("insert into public.member_intake_reports(chapter_id,reporter_id,category,title,details,status) values($1,$2,'safety','Fictional hazard','Fictional details','new') returning id", [f.chapter, f.users.member])).rows[0].id;
    await query("set local session_replication_role=origin");
    const stored = async () => (await query(`select
      (select jsonb_agg(to_jsonb(i) order by i.id) from private.chapter_workplace_issues i) issues,
      (select jsonb_agg(to_jsonb(m) order by m.issue_id, m.user_id) from private.chapter_workplace_issue_members m) members,
      (select jsonb_agg(to_jsonb(e) order by e.id) from private.chapter_workplace_issue_events e) events,
      (select count(*)::int from public.member_cases) cases, (select count(*)::int from public.chapter_tasks) tasks`)).rows[0];
    const before = await stored();
    const writes = {
      log: () => save("demoSteward"),
      edit: () => save("demoSteward", { membersShown: [f.users.member], title: "Changed by a visitor" }, { id, revision: 1 }),
      status: () => status("demoSteward", id, "in_progress", null, 1),
      close: () => status("demoSteward", id, "closed", "Closed by a visitor", 1),
      update: () => as("demoSteward", "select public.add_chapter_workplace_issue_update($1,$2,$3) v", [id, "A visitor's words", randomUUID()]),
      grievance: () => as("demoSteward", "select public.convert_chapter_workplace_issue_to_case($1,$2,$3::jsonb,$4) v", [id, f.users.member, JSON.stringify({ caseType: "Other" }), randomUUID()]),
      task: () => as("demoSteward", "select public.convert_chapter_workplace_issue_to_task($1,$2,$3) v", [id, null, randomUUID()]),
      track: () => as("demoSteward", "select public.track_member_intake_report_as_workplace_issue($1,$2) v", [report, randomUUID()]),
    };
    for (const [name, write] of Object.entries(writes)) {
      const answer = await write();
      expect(answer, `${name}: ${JSON.stringify(answer)}`).toMatchObject({ ok: false, code: "42501", hint: "shared-demo-practice-only" });
    }
    expect(await stored()).toEqual(before);
    expect(await list("demoSteward")).toMatchObject({ ok: true, value: { counts: { open: 1 }, issues: [expect.objectContaining({ id })] } });
    expect(await get("demoSteward", id)).toMatchObject({ ok: true, value: { id, revision: 1 } });
    // The seed's own setting still writes, and an ordinary Steward is not affected.
    await query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    expect(await writes.log()).toMatchObject({ ok: true });
    await query("set local union_ground.shared_demo_persona_maintenance = 'off'");
    expect(await status("steward", id, "in_progress", null, 1)).toMatchObject({ ok: true, value: { status: "in_progress" } });
  });

  it("guards the three tables themselves, whichever function or statement writes them (#14666)", async () => {
    await switchOn();
    await query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    await person("demoSteward", f.org, f.chapter, { role: "steward", email: "maya.thompson@example.invalid" });
    await query("set local union_ground.shared_demo_persona_maintenance = 'off'");
    const id = (await save("steward")).value.id;
    // Any later function that writes a tracker table runs as its owner, as this one does.
    await query(`create function public.issue_guard_probe(p_sql text, p_issue uuid, p_user uuid) returns bigint language plpgsql security definer set search_path = ''
      as $probe$ declare n bigint; begin execute p_sql using p_issue, p_user; get diagnostics n = row_count; return n; end $probe$`);
    await query("grant execute on function public.issue_guard_probe(text, uuid, uuid) to authenticated");
    const statements = {
      "insert an issue": `insert into private.chapter_workplace_issues(organization_id, chapter_id, title, description, worksite_other, raised_on, logged_by, request_key)
        select i.organization_id, i.chapter_id, 'Fictional second', 'Fictional words', 'Fictional yard', i.raised_on, $2, gen_random_uuid() from private.chapter_workplace_issues i where i.id = $1`,
      "edit an issue": "update private.chapter_workplace_issues set title = 'Fictional edit' where id = $1 and $2 is not null",
      "name a member": "insert into private.chapter_workplace_issue_members(issue_id, user_id) select $1, m.user_id from public.member_chapter_memberships m where m.user_id <> $2 and not exists (select 1 from private.chapter_workplace_issue_members x where x.issue_id = $1 and x.user_id = m.user_id) limit 1",
      "change a named member": "update private.chapter_workplace_issue_members set added_at = now() where issue_id = $1 and $2 is not null",
      "drop a member": "delete from private.chapter_workplace_issue_members where issue_id = $1 and $2 is not null",
      "add a history row": "insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind, note) values ($1, $2, 'update', 'Fictional note')",
      "change the history": "update private.chapter_workplace_issue_events set note = 'Fictional change' where issue_id = $1 and $2 is not null",
      "delete the history": "delete from private.chapter_workplace_issue_events where issue_id = $1 and $2 is not null",
      "delete an issue": "delete from private.chapter_workplace_issues where id = $1 and $2 is not null",
    };
    const run = (name, sql) => as(name, "select public.issue_guard_probe($1,$2,$3)::int v", [sql, id, f.users[name]]);
    for (const [label, sql] of Object.entries(statements)) {
      const answer = await run("demoSteward", sql);
      expect(answer, `${label}: ${JSON.stringify(answer)}`).toMatchObject({ ok: false, code: "42501", hint: "shared-demo-practice-only" });
    }
    for (const [label, sql] of Object.entries(statements)) {
      await query("savepoint ordinary_write");
      const answer = await run("steward", sql);
      expect(answer, `${label}: ${JSON.stringify(answer)}`).toMatchObject({ ok: true });
      expect(answer.value, label).toBeGreaterThan(0);
      await query("rollback to savepoint ordinary_write");
    }
  });

  it("lets a demo Admin archive a unit that an issue names, and nothing else through that door (#14666)", async () => {
    await switchOn();
    const annex = randomUUID();
    await query("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1,$2,$3,'Fictional Annex','worksite')", [annex, f.org, f.chapter]);
    const id = (await save("steward", { worksiteUnitId: annex })).value.id;
    await query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    await person("demoAdmin", f.org, f.chapter, { role: "admin", email: "rosa.martinez@example.invalid" });
    await query("set local union_ground.shared_demo_persona_maintenance = 'off'");
    const read = async () => (await query("select to_jsonb(i) v from private.chapter_workplace_issues i where id = $1", [id])).rows[0].v;
    const before = await read();
    expect(before.worksite_unit_id).toBe(annex);
    const archived = await as("demoAdmin", "select public.delete_chapter_unit($1) v", [annex]);
    expect(archived, JSON.stringify(archived)).toMatchObject({ ok: true });
    expect(await read()).toEqual({ ...before, worksite_unit_id: null });
    // A trigger that changes anything more than an emptied link is still refused.
    await query(`create function public.issue_guard_nested() returns trigger language plpgsql security definer set search_path = ''
      as $nested$ begin update private.chapter_workplace_issues set title = 'Fictional nested edit', logged_by = null where id = old.id; return old; end $nested$`);
    await query("create temporary table issue_guard_door(id uuid) on commit drop");
    await query("insert into issue_guard_door values ($1)", [id]);
    await query("grant select, delete on issue_guard_door to authenticated");
    await query("create trigger issue_guard_door_nested before delete on issue_guard_door for each row execute function public.issue_guard_nested()");
    expect(await as("demoAdmin", "delete from issue_guard_door where id = $1", [id])).toMatchObject({ ok: false, hint: "shared-demo-practice-only" });
    expect(await save("demoAdmin")).toMatchObject({ ok: false, hint: "shared-demo-practice-only" });
  });

  it("changes only the default, refuses a second run, and is undone by its rollback (#14666)", async () => {
    const name = "workplace_issue_tracker_on_by_default";
    // Each file without its own transaction lines, to run inside the proof's.
    const inside = (sql) => sql.replace(/^begin;$/m, "").replace(/^commit;$/m, "");
    const forward = inside(loadMigrationSql(name));
    const inverse = inside(readFileSync(new URL("../supabase/rollback/20261221029000_workplace_issue_tracker_on_by_default.sql", import.meta.url), "utf8"));
    const definition = async () => (await query("select to_jsonb(d) v from public.platform_setting_definitions d where key = $1", [SWITCH])).rows[0].v;
    const others = async () => (await query("select md5(string_agg(to_jsonb(d)::text, ',' order by key)) v from public.platform_setting_definitions d where key <> $1", [SWITCH])).rows[0].v;
    const review = async () => (await query("select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_review order by 1,2,3,4")).rows;
    const guards = async () => (await query("select tgrelid::regclass::text t from pg_trigger where tgname = 'a01_guard_shared_demo_workplace_issue' order by 1")).rows.map((row) => row.t);
    const refused = async (sql, message) => {
      await query("savepoint refused_run");
      await expect(query(sql)).rejects.toMatchObject({ code: expect.stringMatching(/^(55000|42723)$/u), message: expect.stringContaining(message) });
      await query("rollback to savepoint refused_run");
    };
    const on = await definition(), rest = await others(), reviewed = await review();
    expect(on).toMatchObject({ default_value: true, value_kind: "boolean", organization_editable: true, member_visible: false, category: "casework" });
    expect(await guards()).toEqual(["private.chapter_workplace_issue_events", "private.chapter_workplace_issue_members", "private.chapter_workplace_issues"]);
    await refused(forward, "already exists");
    await query(inverse);
    expect(await definition()).toEqual({ ...on, default_value: false });
    expect(await others()).toBe(rest);
    expect(await guards()).toEqual([]);
    expect(await review()).toEqual(reviewed.filter((row) => !row.object_name.includes("guard_shared_demo_workplace_issue")));
    await query("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH]);
    expect(await list("steward")).toMatchObject({ ok: false, hint: "switch_off" });
    await refused(inverse, "unexpected workplace issue tracker default");
    // Released, or due on a date, the tracker could read on again without its guard.
    await query("savepoint not_held");
    await query(forward);
    for (const release of ["null", "now() + interval '1 day'"]) {
      await query(`update public.platform_setting_definitions set release_at = ${release} where key = $1`, [SWITCH]);
      await refused(inverse, "hold the workplace issue tracker with no date");
      expect(await guards(), release).toHaveLength(3);
      expect(await definition(), release).toMatchObject({ default_value: true });
    }
    await query("update public.platform_setting_definitions set release_at = 'infinity' where key = $1", [SWITCH]);
    await query(inverse);
    expect(await guards()).toEqual([]);
    await query("rollback to savepoint not_held");
    // The apply finds the switch already released by the operator.
    await query(forward);
    expect(await definition()).toEqual({ ...on, release_at: null });
    expect(await others()).toBe(rest);
    expect(await review()).toEqual(reviewed);
    expect(await list("steward")).toMatchObject({ ok: true });
  }, 60_000);

  it("lets a covering Steward, another unit's Steward, a Grievance coordinator and an Admin read and change the chapter's issues", async () => {
    await switchOn();
    const logged = await save("steward");
    expect(logged, JSON.stringify(logged)).toMatchObject({ ok: true, value: { status: "open", revision: 1, membersCount: 1, loggedByYou: true,
      worksiteName: "Fictional Loading Dock", history: [expect.objectContaining({ kind: "logged" }), expect.objectContaining({ kind: "member_added", memberName: "Fictional member" })] } });
    const id = logged.value.id;
    for (const name of ["steward", "unitSteward", "coordinator", "admin"]) {
      const read = await list(name);
      expect(read, name).toMatchObject({ ok: true, value: { counts: { open: 1, in_progress: 0, closed: 0 }, issues: [expect.objectContaining({ id })] } });
      expect(read.value.worksites.map((w) => w.name)).toEqual(expect.arrayContaining(["Fictional Loading Dock", "Fictional Night Shift"]));
      expect(read.value.worksites.map((w) => w.name)).not.toContain("Fictional Elsewhere Unit");
    }
    const moved = await status("unitSteward", id, "in_progress", null, 1);
    expect(moved).toMatchObject({ ok: true, value: { status: "in_progress", revision: 2 } });
    const update = await as("coordinator", "select public.add_chapter_workplace_issue_update($1,$2,$3) v", [id, "Fictional: the manager will order a new ladder", randomUUID()]);
    expect(update).toMatchObject({ ok: true, value: { revision: 2 } });
    const edited = await save("admin", { membersShown: [f.users.member], title: "Fictional broken ladder, loading dock", worksiteUnitId: null, worksiteOther: "Fictional back lot" }, { id, revision: 2, members: [f.users.member, f.users.second] });
    expect(edited).toMatchObject({ ok: true, value: { title: "Fictional broken ladder, loading dock", worksiteOther: "Fictional back lot", worksiteUnitId: null, membersCount: 2, revision: 3 } });
    expect(edited.value.history.map((h) => h.kind)).toEqual(["logged", "member_added", "status", "update", "member_added", "edited"]);
  });

  it("refuses a member, another chapter's Steward, another organization, no two-step session, a PIN-only session and the switch off", async () => {
    const offRead = await list("steward");
    expect(offRead).toMatchObject({ ok: false, code: "42501", hint: "switch_off" });
    await switchOn();
    const logged = await save("steward");
    const id = logged.value.id;
    for (const name of ["member", "second"]) {
      expect(await list(name), name).toMatchObject({ ok: false, code: "42501", hint: "other_chapter" });
      expect(await get(name, id), name).toMatchObject({ ok: false, code: "42501", hint: "other_chapter" });
      expect(await save(name), name).toMatchObject({ ok: false, code: "42501" });
    }
    expect(await get("otherChapter", id)).toMatchObject({ ok: false, code: "42501", hint: "other_chapter" });
    expect(await status("otherChapter", id, "closed", "Fictional", 1)).toMatchObject({ ok: false, code: "42501" });
    expect(await get("foreign", id)).toMatchObject({ ok: false, code: "P0002", hint: "not_found" });
    expect(await get("steward", randomUUID())).toMatchObject({ ok: false, code: "P0002", hint: "not_found" });
    expect(await get("steward", id, { aal: "aal1" })).toMatchObject({ ok: false, code: "42501", hint: "mfa" });
    await query("update public.platform_setting_definitions set release_at = null where key = 'features.security.member_pin_restricted_sessions'");
    await query("insert into public.organization_setting_values (organization_id, setting_key, value) values ($1, 'features.security.member_pin_restricted_sessions', 'true'::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value", [f.org]);
    await query("insert into private.member_pin_sessions (session_id, user_id) values ($1, $2)", [f.sessions.get(f.users.steward), f.users.steward]);
    expect(await get("steward", id)).toMatchObject({ ok: false, code: "42501" });
    await query("delete from private.member_pin_sessions where session_id = $1", [f.sessions.get(f.users.steward)]);
    expect(await get("steward", id)).toMatchObject({ ok: true });
    await query("update public.organization_setting_values set value = 'false'::jsonb where organization_id = $1 and setting_key = $2", [f.org, SWITCH]);
    expect(await get("steward", id)).toMatchObject({ ok: false, code: "42501", hint: "switch_off" });
    expect((await query("select count(*)::int n from private.chapter_workplace_issues where chapter_id = $1", [f.chapter])).rows[0].n).toBe(1);
  });

  it("shows member names only to a Steward who covers them or staff with chapter reach, and the count to every reader", async () => {
    await switchOn();
    const id = (await save("steward")).value.id;
    expect((await get("steward", id)).value).toMatchObject({ membersCount: 1, members: [{ userId: f.users.member, name: "Fictional member" }] });
    expect((await get("coordinator", id)).value).toMatchObject({ membersCount: 1, members: [{ userId: f.users.member }] });
    expect((await get("unitSteward", id)).value).toMatchObject({ membersCount: 1, members: [] });
  });

  it("asks for a worksite, a title, a date that is not in the future and a closing note, and refuses a stale revision", async () => {
    await switchOn();
    expect(await save("steward", { worksiteUnitId: null })).toMatchObject({ ok: false, code: "22023", hint: "worksite" });
    expect(await save("steward", { worksiteOther: "Fictional both" })).toMatchObject({ ok: false, code: "22023", hint: "worksite" });
    expect(await save("steward", { worksiteUnitId: f.awayUnit })).toMatchObject({ ok: false, code: "22023", hint: "worksite" });
    expect(await save("steward", { title: "  " })).toMatchObject({ ok: false, code: "22023", hint: "title" });
    expect(await save("steward", { raisedOn: "2999-01-01" })).toMatchObject({ ok: false, code: "22023", hint: "raised_on" });
    expect(await save("steward", {}, { members: [f.users.outsider] })).toMatchObject({ ok: false, code: "22023", hint: "member_outside_chapter" });
    const key = randomUUID();
    const first = await save("steward", {}, { key });
    const retried = await save("steward", {}, { key });
    expect(retried.value.id).toBe(first.value.id);
    const id = first.value.id;
    expect(await status("steward", id, "closed", "  ", 1)).toMatchObject({ ok: false, code: "22023", hint: "closing_note" });
    expect(await status("steward", id, "closed", "Fictional: ladder replaced", 9)).toMatchObject({ ok: false, code: "PT409" });
    const closed = await status("steward", id, "closed", "Fictional: ladder replaced", 1);
    expect(closed).toMatchObject({ ok: true, value: { status: "closed", closingNote: "Fictional: ladder replaced", revision: 2 } });
    const reopened = await status("coordinator", id, "open", null, 2);
    expect(reopened).toMatchObject({ ok: true, value: { status: "open", closingNote: null, closedAt: null } });
    expect(reopened.value.history.slice(-2).map((h) => [h.kind, h.fromStatus, h.toStatus])).toEqual([["closed", "open", "closed"],["reopened", "closed", "open"]]);
    expect(await save("steward", {}, { id, revision: 1 })).toMatchObject({ ok: false, code: "PT409" });
  });

  it("turns an issue into a grievance once, moves it to In progress and hides the reference from a reader who cannot open the grievance", async () => {
    await switchOn();
    const id = (await save("steward")).value.id;
    const key = randomUUID();
    const convert = (name, k = key, member = f.users.member) => as(name, "select public.convert_chapter_workplace_issue_to_case($1,$2,$3::jsonb,$4) v",
      [id, member, JSON.stringify({ caseType: "Other" }), k]);
    const made = await convert("steward");
    expect(made, JSON.stringify(made)).toMatchObject({ ok: true, value: { status: "in_progress", caseLinked: true, caseReference: expect.stringMatching(/^GR-/) } });
    const again = await convert("steward");
    expect(again.value.caseId).toBe(made.value.caseId);
    expect(await convert("steward", randomUUID())).toMatchObject({ ok: false, code: "22023", hint: "already_converted" });
    expect((await query("select count(*)::int n from public.member_cases where user_id = $1", [f.users.member])).rows[0].n).toBe(1);
    const hidden = (await get("unitSteward", id)).value;
    expect(hidden).toMatchObject({ caseLinked: true, caseId: null, caseReference: null });
    expect(made.value.history.at(-1)).toMatchObject({ kind: "converted_case", fromStatus: "open", toStatus: "in_progress" });
  });

  it("turns an issue into a task with the title and a link only, once", async () => {
    await switchOn();
    const id = (await save("steward")).value.id;
    const key = randomUUID();
    const convert = (k = key) => as("steward", "select public.convert_chapter_workplace_issue_to_task($1,$2,$3) v", [id, null, k]);
    const made = await convert();
    expect(made, JSON.stringify(made)).toMatchObject({ ok: true, value: { status: "in_progress", taskTitle: "Fictional broken ladder" } });
    expect((await convert()).value.taskId).toBe(made.value.taskId);
    expect(await convert(randomUUID())).toMatchObject({ ok: false, code: "22023", hint: "already_converted" });
    const task = (await query("select t.description, a.source_kind, a.source_id from public.chapter_tasks t join public.chapter_task_attachments a on a.task_id = t.id where t.id = $1", [made.value.taskId])).rows;
    expect(task).toEqual([{ description: "", source_kind: "workplace_issue", source_id: id }]);
  });

  it("tracks a member's workplace issue report once and leaves the report as it is", async () => {
    await switchOn();
    await query("set local session_replication_role=replica");
    const report = (await query("insert into public.member_intake_reports(chapter_id,reporter_id,category,title,details,status) values($1,$2,'safety','Fictional blocked exit','Fictional details','new') returning id", [f.chapter, f.users.member])).rows[0].id;
    const question = (await query("insert into public.member_intake_reports(chapter_id,reporter_id,category,title,details,status) values($1,$2,'question','Fictional question','Fictional details','new') returning id", [f.chapter, f.users.member])).rows[0].id;
    await query("set local session_replication_role=origin");
    const track = (name, r = report) => as(name, "select public.track_member_intake_report_as_workplace_issue($1,$2) v", [r, randomUUID()]);
    const tracked = await track("steward");
    expect(tracked, JSON.stringify(tracked)).toMatchObject({ ok: true, value: { title: "Fictional blocked exit", sourceIntakeReportId: report, membersCount: 1, worksiteUnitId: f.unit } });
    expect((await track("coordinator")).value.id).toBe(tracked.value.id);
    expect(await track("steward", question)).toMatchObject({ ok: false, code: "22023", hint: "category" });
    expect((await query("select status from public.member_intake_reports where id = $1", [report])).rows[0].status).toBe("new");
  });

  it("drops a member who left the organization from names and count, and keeps the issue when its steward's account is deleted", async () => {
    await switchOn();
    const id = (await save("steward", {}, { members: [f.users.member, f.users.second] })).value.id;
    await query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1 and organization_id=$2", [f.users.second, f.org]);
    expect((await get("coordinator", id)).value).toMatchObject({ membersCount: 1, members: [{ userId: f.users.member }] });
    await query("delete from auth.users where id = $1", [f.users.member]);
    expect((await query("select count(*)::int n from private.chapter_workplace_issue_members where issue_id = $1", [id])).rows[0].n).toBe(1);
    await query("delete from auth.users where id = $1", [f.users.steward]);
    const kept = (await query("select logged_by from private.chapter_workplace_issues where id = $1", [id])).rows;
    expect(kept).toEqual([{ logged_by: null }]);
    const read = (await get("coordinator", id)).value;
    expect(read).toMatchObject({ loggedByFormer: true, loggedByName: null });
    expect(read.history.every((h) => h.actorFormer)).toBe(true);
  });
  // #15117, BUG-UG-WORKPLACE-ISSUE-TRACKER-GATE-FOLLOW-UPS-20261220: the gate follow-ups.
  it("keeps members an editor cannot name and names who was added and removed (#15117 line 1)", async () => {
    await switchOn();
    const id = (await save("steward")).value.id;
    // The unit Steward covers only the third member: the first stays, unseen.
    const added = await save("unitSteward", { membersShown: [] }, { id, revision: 1, members: [f.users.third] });
    expect(added, JSON.stringify(added)).toMatchObject({ ok: true, value: { membersCount: 2, members: [{ userId: f.users.third }], revision: 2 } });
    expect(added.value.history.at(-1)).toMatchObject({ kind: "member_added", memberName: "Fictional third", byYou: true });
    const removed = await save("unitSteward", { membersShown: [f.users.third] }, { id, revision: 2, members: [] });
    expect(removed).toMatchObject({ ok: true, value: { membersCount: 1, members: [], revision: 3 } });
    expect(removed.value.history.at(-1)).toMatchObject({ kind: "member_removed", memberName: "Fictional third" });
    const kept = (await query("select array_agg(user_id::text) ids from private.chapter_workplace_issue_members where issue_id = $1", [id])).rows[0].ids;
    expect(kept).toEqual([f.users.member]);
    // The covering Steward does not cover the third member: the history keeps the name back.
    const seen = (await get("steward", id)).value.history.filter((h) => h.kind.startsWith("member_"));
    expect(seen.map((h) => [h.kind, h.memberName, h.memberFormer])).toEqual([
      ["member_added", "Fictional member", false], ["member_added", null, false], ["member_removed", null, false]]);
    expect((await get("coordinator", id)).value.history.filter((h) => h.kind.startsWith("member_")).map((h) => h.memberName))
      .toEqual(["Fictional member", "Fictional third", "Fictional third"]);
    // The members kept count toward the limit of 20.
    const crowd = [];
    for (let n = 0; n < 20; n += 1) {
      const extra = await person(`crowd${n}`, f.org, f.chapter);
      await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [f.otherUnit, f.chapter, extra]);
      crowd.push(extra);
    }
    expect(await save("unitSteward", { membersShown: [] }, { id, revision: 3, members: crowd })).toMatchObject({ ok: false, code: "22023", hint: "members_limit" });
    // The same 20 fit after the hidden member leaves, even with the account intact.
    await query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1 and organization_id=$2", [f.users.member, f.org]);
    const before = (await get("coordinator", id)).value;
    expect(before).toMatchObject({ membersCount: 0, members: [] });
    expect(before.history.find((h) => h.kind === "member_added")).toMatchObject({ memberName: null, memberFormer: true });
    const full = await save("unitSteward", { membersShown: [] }, { id, revision: 3, members: crowd });
    expect(full, JSON.stringify(full)).toMatchObject({ ok: true, value: { membersCount: 20 } });
    expect(full.value.members).toHaveLength(20);
  });

  it("uses the live active total after two hidden members return and lowers the ceiling with each save (#15253)", async () => {
    await switchOn();
    const hidden = [f.users.member, f.users.second];
    const { id } = (await save("coordinator", {}, { members: hidden })).value;
    const crowd = [];
    for (let n = 0; n < 20; n += 1) {
      const extra = await person(`return${n}`, f.org, f.chapter);
      await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [f.otherUnit, f.chapter, extra]);
      crowd.push(extra);
    }
    const statusOf = (active) => query(`update public.organization_memberships set status=$1, revoked_at=case when $1='active' then null else now() end
      where user_id=any($2::uuid[]) and organization_id=$3`, [active ? "active" : "revoked", hidden, f.org]);
    const edit = (revision, membersShown, members) => save("unitSteward", { membersShown }, { id, revision, members });
    const refused = { ok: false, code: "22023", hint: "members_limit" };
    await statusOf(false);
    expect(await edit(1, [], crowd)).toMatchObject({ ok: true, value: { membersCount: 20, revision: 2 } });
    await statusOf(true);
    const returned = (await get("unitSteward", id)).value;
    expect(returned.membersCount).toBe(22);
    expect(returned.members).toHaveLength(20);
    expect(await edit(2, crowd, [...crowd, f.users.third])).toMatchObject(refused);
    const swapped = [...crowd.slice(1), f.users.third];
    const replacement = await edit(2, crowd, swapped);
    expect(replacement).toMatchObject({ ok: true, value: { membersCount: 22, revision: 3 } });
    expect(replacement.value.members.map((member) => member.userId).sort()).toEqual([...swapped].sort());

    // A competing edit lowers the ceiling. Neither the stale revision nor a
    // retry on the new revision may restore the old total.
    const smaller = crowd.slice(1);
    expect(await edit(3, swapped, smaller)).toMatchObject({ ok: true, value: { membersCount: 21, revision: 4 } });
    expect(await edit(3, swapped, crowd)).toMatchObject({ ok: false, code: "PT409" });
    expect(await edit(4, smaller, crowd)).toMatchObject(refused);
    expect(await edit(4, smaller, crowd.slice(2))).toMatchObject({ ok: true, value: { membersCount: 20, revision: 5 } });
    expect(await edit(5, crowd.slice(2), smaller)).toMatchObject(refused);
    // Membership changes need not change the issue revision. Recount at save.
    await statusOf(false);
    expect(await edit(5, crowd.slice(2), crowd)).toMatchObject({ ok: true, value: { membersCount: 20, revision: 6 } });
    await statusOf(true);
    const all = (await get("coordinator", id)).value.members.map((member) => member.userId);
    expect(all.sort()).toEqual([...crowd, ...hidden].sort());

    // The writer and membership changes share the case-graph transaction
    // lock. A second connection cannot change the count mid-edit.
    const other = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await other.connect();
    try {
      await other.query("begin");
      await other.query("set local lock_timeout = '500ms'");
      await expect(other.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1 and organization_id=$2",
        [f.users.member, f.org])).rejects.toMatchObject({ code: "55P03" });
    } finally {
      await other.query("rollback");
      await other.end();
    }
  });

  it("keeps a member not shown at load, and a member no longer covered at save (#15225)", async () => {
    await switchOn();
    const id = (await save("coordinator", {}, { members: [f.users.member, f.users.third] })).value.id;
    const before = (await get("unitSteward", id)).value;
    const membersShown = before.members.map((row) => row.userId);
    expect(membersShown).toEqual([f.users.third]);
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [f.otherUnit, f.chapter, f.users.member]);
    expect((await get("unitSteward", id)).value.members).toHaveLength(2);
    const edit = { id, revision: before.revision, members: [] };
    expect(await save("unitSteward", {}, edit)).toMatchObject({ ok: false, code: "PT409" });
    const changed = await save("unitSteward", { membersShown }, edit);
    expect(changed).toMatchObject({ ok: true, value: { members: [{ userId: f.users.member }], membersCount: 1, revision: 2 } });
    expect(changed.value.history.filter((h) => h.kind === "member_removed")).toMatchObject([{ memberName: "Fictional third" }]);
    await query("delete from private.chapter_unit_members where unit_id=$1 and user_id=$2", [f.otherUnit, f.users.member]);
    const lost = await save("unitSteward", { membersShown: [f.users.member] }, { id, revision: 2, members: [] });
    expect(lost).toMatchObject({ ok: true, value: { membersCount: 1, members: [], revision: 2 } });
  });

  it("names a member through a group anchor in this chapter only (#15225)", async () => {
    await switchOn();
    const id = (await save("steward")).value.id;
    const anchor = (chapter) => query(`insert into private.organization_group_steward_roots(organization_id,user_id,group_id,role)
      select organization_id,$1,id,'steward' from private.organization_groups where chapter_id=$2`, [f.users.unitSteward, chapter]);
    await anchor(f.elsewhere);
    expect((await get("unitSteward", id)).value.members).toEqual([]);
    await query("delete from private.organization_group_steward_roots where user_id=$1", [f.users.unitSteward]);
    await anchor(f.chapter);
    const covered = (await get("unitSteward", id)).value;
    expect(covered.members).toMatchObject([{ userId: f.users.member }]);
    expect(covered.history.find((h) => h.kind === "member_added").memberName).toBe("Fictional member");
  });

  it("logs and edits a manual issue after 214000 without changing the tracked issue or its history (#15253)", async () => {
    await switchOn();
    // The disposable stack has already applied the guard. Prove the origin
    // through the operations we perform, never by classifying legacy rows.
    await query("set local session_replication_role=replica");
    const report = (await query(`insert into public.member_intake_reports(chapter_id,reporter_id,category,title,details,status)
      values($1,$2,'safety','Fictional blocked exit','Fictional private details','new') returning id`, [f.chapter, f.users.member])).rows[0].id;
    await query("set local session_replication_role=origin");
    const tracked = await as("steward", "select public.track_member_intake_report_as_workplace_issue($1,$2) v", [report, randomUUID()]);
    expect(tracked).toMatchObject({ ok: true, value: { sourceIntakeReportId: report } });
    const snapshot = async (id) => (await query(`select to_jsonb(i) as issue,
      (select jsonb_agg(e order by e.id) from private.chapter_workplace_issue_events e where e.issue_id=i.id) as events
      from private.chapter_workplace_issues i where i.id=$1`, [id])).rows[0];
    const existing = await snapshot(tracked.value.id);
    expect(existing.issue).toMatchObject({ source_intake_report_id: report, details_from_report: true });

    const key = randomUUID();
    const manual = await save("steward", {}, { members: [], key });
    expect(manual).toMatchObject({ ok: true, value: { revision: 1, sourceIntakeReportId: null } });
    const id = manual.value.id;
    expect(id).not.toBe(tracked.value.id);
    const before = await snapshot(id);
    expect(before.issue).toMatchObject({ source_intake_report_id: null, details_from_report: false });
    expect(before.events).toMatchObject([{ kind: "logged", request_key: key, actor_id: f.users.steward }]);
    const title = "Fictional ladder, west dock";
    const edit = await save("coordinator", { title }, { id, revision: 1, members: null });
    expect(edit).toMatchObject({ ok: true, value: { id, revision: 2, title, sourceIntakeReportId: null } });
    const after = await snapshot(id);
    expect(after.issue).toMatchObject({ source_intake_report_id: null, details_from_report: false, request_key: key });
    expect(after.events).toHaveLength(2);
    expect(after.events).toContainEqual(before.events[0]);
    expect(after.events).toContainEqual(expect.objectContaining({ kind: "edited", actor_id: f.users.coordinator }));
    expect(await snapshot(tracked.value.id)).toEqual(existing);
  });

  it("stops the held migration on an ambiguous legacy row after report deletion (#15225)", async () => {
    await switchOn();
    await query("set local session_replication_role=replica");
    const report = (await query("insert into public.member_intake_reports(chapter_id,reporter_id,category,title,details,status) values($1,$2,'safety','Fictional hazard','Fictional private details','new') returning id", [f.chapter, f.users.member])).rows[0].id;
    await query("set local session_replication_role=origin");
    const tracked = await as("steward", "select public.track_member_intake_report_as_workplace_issue($1,$2) v", [report, randomUUID()]);
    expect(tracked, JSON.stringify(tracked)).toMatchObject({ ok: true, value: { sourceIntakeReportId: report } });
    await query("delete from public.member_intake_reports where id=$1", [report]);
    const guard = loadMigrationSql("_workplace_issue_member_edits.sql").match(/do \$report_origin\$[\s\S]*?\$report_origin\$;/)[0];
    await query(guard);
    await query("update private.chapter_workplace_issues set details_from_report=false where id=$1", [tracked.value.id]);
    await expect(query(guard)).rejects.toMatchObject({ code: "55000", message: "review unmarked workplace issue origins before release" });
  });

  it("pins the grievance argument without accepting the old fallback (#15225)", async () => {
    const { functions } = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
    const pin = functions.find((entry) => entry.sig.startsWith("public.convert_chapter_workplace_issue_to_case("));
    const { body } = (await query("select pg_get_functiondef('public.convert_chapter_workplace_issue_to_case(uuid,uuid,jsonb,uuid)'::regprocedure) body")).rows[0];
    const argument = "nullif(pg_catalog.btrim(fields ->> 'description'), '')";
    const fallback = body.replace(argument, `coalesce(${argument}, issue.description)`);
    const matches = (text) => pin.bodyContains.every((needle) => text.includes(needle));
    expect(matches(body)).toBe(true);
    expect(matches(fallback)).toBe(false);
  });

  it("opens a grievance with no description unless the form sends one (#15117 lines 2 and 7)", async () => {
    await switchOn();
    const convert = async (caseFields) => {
      const id = (await save("steward")).value.id;
      const made = await as("steward", "select public.convert_chapter_workplace_issue_to_case($1,$2,$3::jsonb,$4) v", [id, f.users.member, JSON.stringify({ caseType: "Other", ...caseFields }), randomUUID()]);
      expect(made, JSON.stringify(made)).toMatchObject({ ok: true });
      const caseId = (await query("select case_id from private.chapter_workplace_issues where id = $1", [id])).rows[0].case_id;
      const row = (await query("select description from public.member_cases where id = $1", [caseId])).rows[0];
      return row.description;
    };
    expect(await convert({})).toBeNull();
    expect(await convert({ description: "  " })).toBeNull();
    expect(await convert({ description: "Fictional: the Steward's own words" })).toBe("Fictional: the Steward's own words");
  });

  it("names members by coverage in the issue's chapter, not the member's selected chapter (#15117 line 3)", async () => {
    await switchOn();
    const id = (await save("steward")).value.id;
    await query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active') on conflict do nothing", [f.users.member, f.elsewhere]);
    await query("update public.member_profiles set chapter_id = $2 where id = $1", [f.users.member, f.elsewhere]);
    expect((await get("steward", id)).value).toMatchObject({ membersCount: 1, members: [{ userId: f.users.member, name: "Fictional member" }] });
    expect((await get("unitSteward", id)).value).toMatchObject({ membersCount: 1, members: [] });
  });

  it("turns control characters in a tracked report's title into spaces (#15117 line 4)", async () => {
    await switchOn();
    await query("set local session_replication_role=replica");
    const tabbed = (await query("insert into public.member_intake_reports(chapter_id,reporter_id,category,title,details,status) values($1,$2,'workplace_issue',$3,'Fictional details','new') returning id", [f.chapter, f.users.member, "Fictional\tbroken\tfan"])).rows[0].id;
    const blank = (await query("insert into public.member_intake_reports(chapter_id,reporter_id,category,title,details,status) values($1,$2,'workplace_issue',$3,'Fictional details','new') returning id", [f.chapter, f.users.second, "\t"])).rows[0].id;
    await query("set local session_replication_role=origin");
    const track = (r) => as("steward", "select public.track_member_intake_report_as_workplace_issue($1,$2) v", [r, randomUUID()]);
    expect(await track(tabbed)).toMatchObject({ ok: true, value: { title: "Fictional broken fan" } });
    expect(await track(blank)).toMatchObject({ ok: false, code: "22023", hint: "title" });
  });

  it("runs the gate before any field check on an edit (#15117 line 5)", async () => {
    await switchOn();
    const id = (await save("steward")).value.id;
    expect(await save("member", { chapterId: f.elsewhere }, { id, revision: 1 })).toMatchObject({ ok: false, code: "42501", hint: "other_chapter" });
    expect(await as("member", "select public.save_chapter_workplace_issue($1,$2::jsonb,null,1,null) v", [id, JSON.stringify({ unknown: 1 })])).toMatchObject({ ok: false, code: "42501", hint: "other_chapter" });
    expect(await save("steward", { chapterId: f.elsewhere }, { id, revision: 1 })).toMatchObject({ ok: false, code: "22023" });
  });

  it("answers a conversion retried after its grievance or task was deleted, or while its task is archived, by name (#15117 line 6)", async () => {
    await switchOn();
    const id = (await save("steward")).value.id;
    const key = randomUUID();
    const toCase = (k) => as("steward", "select public.convert_chapter_workplace_issue_to_case($1,$2,$3::jsonb,$4) v", [id, f.users.member, JSON.stringify({ caseType: "Other" }), k]);
    expect(await toCase(key)).toMatchObject({ ok: true, value: { caseLinked: true } });
    // What the foreign key's on delete set null leaves when the grievance is deleted.
    await query("update private.chapter_workplace_issues set case_id = null where id = $1", [id]);
    expect(await toCase(key)).toMatchObject({ ok: false, code: "22023", hint: "converted_case_removed" });
    expect(await toCase(randomUUID())).toMatchObject({ ok: true, value: { caseLinked: true } });
    const taskKey = randomUUID();
    const toTask = (k) => as("steward", "select public.convert_chapter_workplace_issue_to_task($1,$2,$3) v", [id, null, k]);
    const made = await toTask(taskKey);
    expect(made, JSON.stringify(made)).toMatchObject({ ok: true });
    // Archived: the issue's link stays on that task, so every try says so (restore it in Tasks).
    await query("update public.chapter_tasks set deleted_at = now() where id = $1", [made.value.taskId]);
    expect(await toTask(taskKey)).toMatchObject({ ok: false, code: "22023", hint: "converted_task_archived" });
    expect(await toTask(randomUUID())).toMatchObject({ ok: false, code: "22023", hint: "converted_task_archived" });
    await query("update public.chapter_tasks set deleted_at = null where id = $1", [made.value.taskId]);
    expect((await toTask(taskKey)).value.taskId).toBe(made.value.taskId);
    // Deleted: what the foreign key's on delete set null leaves; the retry is answered by name.
    await query("update private.chapter_workplace_issues set task_id = null where id = $1", [id]);
    expect(await toTask(taskKey)).toMatchObject({ ok: false, code: "22023", hint: "converted_task_removed" });
  });

  it("keeps a tracked report's details readable only where the report reads (#15117 line 8)", async () => {
    await switchOn();
    await query("set local session_replication_role=replica");
    const report = (await query("insert into public.member_intake_reports(chapter_id,reporter_id,category,title,details,status) values($1,$2,'safety','Fictional blocked exit','Fictional private details','new') returning id", [f.chapter, f.users.member])).rows[0].id;
    await query("set local session_replication_role=origin");
    const tracked = await as("steward", "select public.track_member_intake_report_as_workplace_issue($1,$2) v", [report, randomUUID()]);
    expect(tracked, JSON.stringify(tracked)).toMatchObject({ ok: true, value: { title: "Fictional blocked exit", description: "Fictional private details", descriptionWithReport: false } });
    const id = tracked.value.id;
    const hidden = (await get("unitSteward", id)).value;
    expect(hidden).toMatchObject({ title: "Fictional blocked exit", description: null, descriptionWithReport: true });
    // The unit Steward edits the other fields; the details stay, and cannot be overwritten unseen.
    const { description: _omit, ...rest } = fields({ raisedOn: await today(), title: "Fictional blocked exit, east stairs" });
    const edited = await as("unitSteward", "select public.save_chapter_workplace_issue($1,$2::jsonb,null,$3,null) v", [id, JSON.stringify(rest), hidden.revision]);
    expect(edited, JSON.stringify(edited)).toMatchObject({ ok: true, value: { title: "Fictional blocked exit, east stairs", description: null } });
    expect(await save("unitSteward", { title: "Fictional" }, { id, revision: edited.value.revision, members: null })).toMatchObject({ ok: false, code: "22023", hint: "description_with_report" });
    expect((await query("select description from private.chapter_workplace_issues where id = $1", [id])).rows[0].description).toBe("Fictional private details");
    // A grievance opened by a reader who cannot read the details never carries them.
    const made = await as("unitSteward", "select public.convert_chapter_workplace_issue_to_case($1,$2,$3::jsonb,$4) v", [id, f.users.third, JSON.stringify({ caseType: "Other" }), randomUUID()]);
    if (made.ok) {
      expect((await query("select c.description from public.member_cases c join private.chapter_workplace_issues i on i.case_id = c.id where i.id = $1", [id])).rows[0].description).toBeNull();
    }
    // Once the report is gone the details stay with no one but where they were.
    await query("set local session_replication_role=replica");
    await query("delete from public.member_intake_reports where id = $1", [report]);
    await query("set local session_replication_role=origin");
    expect((await get("steward", id)).value).toMatchObject({ description: null, descriptionWithReport: true });
    // An issue logged by hand reads its details everywhere.
    const plain = (await save("steward")).value.id;
    expect((await get("unitSteward", plain)).value).toMatchObject({ description: "The ladder in the loading dock has a cracked rung.", descriptionWithReport: false });
  });

  it("keeps a member's history rows as a former member once their account is deleted (#15117 line 1)", async () => {
    await switchOn();
    const id = (await save("steward", {}, { members: [f.users.member] })).value.id;
    await query("delete from auth.users where id = $1", [f.users.member]);
    const rows = (await query("select kind, member_id from private.chapter_workplace_issue_events where issue_id = $1 and kind = 'member_added'", [id])).rows;
    expect(rows).toEqual([{ kind: "member_added", member_id: null }]);
    expect((await get("coordinator", id)).value.history.find((h) => h.kind === "member_added")).toMatchObject({ memberName: null, memberFormer: true });
  });

  // A member's own data export lists each staff-only
  // issue that names them with its title, date raised and status, and nothing
  // else, whatever became of the issue.
  it("exports to a named member only the title, date raised and status of each issue naming them", async () => {
    await switchOn();
    const daysAgo = async (n) => (await query("select ((now() at time zone 'America/New_York')::date - $1::int)::text d", [n])).rows[0].d;
    const [d1, d2, d3] = [await daysAgo(3), await daysAgo(2), await daysAgo(1)];
    const secret = {
      description: "Fictional staff description S5-desc",
      update: "Fictional staff update S5-update",
      closing: "Fictional closing note S5-close",
      place: "Fictional typed place S5-place",
      otherOnlyTitle: "Fictional issue naming only the second member",
    };
    // A: names both members, gets a staff update, becomes a grievance, then closes.
    const a = (await save("steward", { title: "Fictional blocked fire exit", description: secret.description, raisedOn: d1 },
      { members: [f.users.member, f.users.second] })).value.id;
    expect(await as("coordinator", "select public.add_chapter_workplace_issue_update($1,$2,$3) v", [a, secret.update, randomUUID()])).toMatchObject({ ok: true });
    const grievance = await as("steward", "select public.convert_chapter_workplace_issue_to_case($1,$2,$3::jsonb,$4) v",
      [a, f.users.member, JSON.stringify({ caseType: "Other", title: "Fictional grievance title", description: "Fictional grievance details" }), randomUUID()]);
    expect(grievance, JSON.stringify(grievance)).toMatchObject({ ok: true, value: { status: "in_progress", caseLinked: true } });
    expect(await status("steward", a, "closed", secret.closing, grievance.value.revision)).toMatchObject({ ok: true, value: { status: "closed" } });
    // B: names the member at a typed place and becomes a task.
    const b = (await save("steward", { title: "Fictional schedule change", description: secret.description, worksiteUnitId: null, worksiteOther: secret.place, raisedOn: d2 })).value.id;
    const task = await as("steward", "select public.convert_chapter_workplace_issue_to_task($1,$2,$3) v", [b, null, randomUUID()]);
    expect(task).toMatchObject({ ok: true, value: { status: "in_progress" } });
    // C: names only the second member. D: names the member and stays open.
    const c = (await save("steward", { title: secret.otherOnlyTitle, description: secret.description, raisedOn: d2 }, { members: [f.users.second] })).value.id;
    const d = (await save("steward", { title: "Fictional broken heater", description: secret.description, raisedOn: d3 })).value.id;

    const exportOf = async (name) => {
      const exported = await as(name, "select public.get_member_data_export() v");
      expect(exported, `${name} ${JSON.stringify(exported)}`).toMatchObject({ ok: true });
      return exported.value;
    };
    const mine = await exportOf("member");
    const issues = mine.additionalDomains.chapter_workplace_issue_members;
    expect(issues).toEqual([
      { title: "Fictional blocked fire exit", raised_on: d1, status: "closed" },
      { title: "Fictional schedule change", raised_on: d2, status: "in_progress" },
      { title: "Fictional broken heater", raised_on: d3, status: "open" },
    ]);
    for (const row of issues) expect(Object.keys(row).sort()).toEqual(["raised_on", "status", "title"]);
    const slice = JSON.stringify(issues);
    for (const value of [a, b, c, d, grievance.value.caseId, task.value.taskId, f.users.second, f.users.steward, f.users.coordinator, f.chapter, f.unit, f.org]) {
      expect(slice).not.toContain(value);
    }
    // Nothing from the issues reaches the member's export by any other path either.
    const whole = JSON.stringify(mine);
    for (const value of [...Object.values(secret), "Fictional second"]) expect(whole).not.toContain(value);

    expect((await exportOf("second")).additionalDomains.chapter_workplace_issue_members).toEqual([
      { title: "Fictional blocked fire exit", raised_on: d1, status: "closed" },
      { title: secret.otherOnlyTitle, raised_on: d2, status: "open" },
    ]);
    // The steward who logged every issue and a member of another chapter are named on none.
    for (const name of ["steward", "outsider"]) expect((await exportOf(name)).additionalDomains.chapter_workplace_issue_members, name).toEqual([]);
    // Clients never call the helper directly.
    expect(await as("member", "select private.account_lifecycle_export_workplace_issues($1) v", [f.users.member])).toMatchObject({ ok: false, code: "42501" });
    // The manifest pins the same three columns.
    expect((await query(`select export_disposition, export_projection, export_domain, export_columns from private.account_lifecycle_manifest
      where schema_name = 'private' and table_name = 'chapter_workplace_issue_members' and user_column = 'user_id'`)).rows).toEqual([{
      export_disposition: "included", export_projection: "additional_domains",
      export_domain: "additionalDomains.chapter_workplace_issue_members", export_columns: ["title", "raised_on", "status"] }]);
  });
});

// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { offlinePostgres } from "./tamarack-postgres-helper.mjs";

const migration = new URL("../supabase/migrations/20261211153000_coordinator_people_timeline.sql", import.meta.url);
describe("Coordinator People timeline archive contract (#13238)", () => {
  it("admits every emitted audit event while preserving earlier event restrictions", async () => {
    const sql = readFileSync(migration, "utf8");
    const registration = sql.match(/do \$coordinator_audit_events\$[\s\S]*?\$coordinator_audit_events\$;/i)?.[0];
    expect(registration, "register the event types before a live setup/update/archive call").toBeTruthy();
    const emitted = [...sql.matchAll(/perform private\.mi1_write_tenant_audit\([\s\S]*?'(coordinator_people\.[a-z_]+)'/g)].map(match => match[1]);
    expect(emitted).toHaveLength(3);
    const predecessor = readFileSync(new URL("../supabase/migrations/20261015013000_member_economics_bridge.sql", import.meta.url), "utf8");
    const previousRule = predecessor.match(/add constraint organization_audit_events_event_type_check check \(([\s\S]*?\n {2}\))\);/i)?.[1];
    expect(previousRule).toBeTruthy();
    const previousEvents = [...previousRule.matchAll(/'([^']+)'/g)].map(match => match[1]);
    const currentSql = readFileSync(new URL("../supabase/migrations/20261211151500_coordinator_people_lifecycle.sql", import.meta.url), "utf8");
    const currentRegistration = currentSql.match(/do \$coordinator_audit_events\$[\s\S]*?\$coordinator_audit_events\$;/i)?.[0];
    expect(currentRegistration).toBeTruthy();
    previousEvents.push(...[...currentSql.matchAll(/perform private\.mi1_write_tenant_audit\([\s\S]*?'(coordinator_people\.[a-z_]+)'/g)].map(match => match[1]));
    const database = await offlinePostgres();
    try {
      await database.client.query(`create table public.organization_audit_events(event_type text not null, constraint organization_audit_events_event_type_check check(${previousRule}))`);
      await database.client.query(currentRegistration);
      await database.client.query(registration);
      for (const event of [...previousEvents, ...emitted]) await database.client.query("insert into public.organization_audit_events values($1)", [event]);
      await expect(database.client.query("insert into public.organization_audit_events values('unreviewed_event')")).rejects.toMatchObject({ code: "23514" });
    } finally { await database.close(); }
  });
  it("writes only reviewed audit metadata keys from both Coordinator People migrations", () => {
    const migrations = new URL("../supabase/migrations/", import.meta.url);
    const latestRule = readdirSync(migrations).filter(name => name.endsWith(".sql")).sort()
      .map(name => readFileSync(new URL(name, migrations), "utf8"))
      .map(sql => sql.match(/add constraint organization_audit_events_metadata_keys check \(\s*metadata - array\[([\s\S]*?)\]\s*=\s*'\{\}'::jsonb/i)?.[1])
      .filter(Boolean).at(-1);
    expect(latestRule).toBeTruthy();
    const allowed = new Set([...latestRule.matchAll(/'([^']+)'/g)].map(match => match[1]));
    const topLevelArguments = text => {
      const parts = []; let depth = 0, quoted = false, start = 0;
      for (let index = 0; index < text.length; index += 1) {
        const character = text[index];
        if (character === "'") quoted = !quoted;
        else if (!quoted && character === "(") depth += 1;
        else if (!quoted && character === ")") { if (depth === 0) return parts.concat(text.slice(start, index).trim()); depth -= 1; }
        else if (!quoted && depth === 0 && character === ",") { parts.push(text.slice(start, index).trim()); start = index + 1; }
      }
      throw new Error("unterminated jsonb_build_object");
    };
    let calls = 0;
    for (const name of ["20261211151500_coordinator_people_lifecycle.sql", "20261211153000_coordinator_people_timeline.sql"]) {
      const sql = readFileSync(new URL(name, migrations), "utf8");
      for (const match of sql.matchAll(/perform private\.mi1_write_tenant_audit\([\s\S]*?jsonb_build_object\(/g)) {
        calls += 1;
        const keys = topLevelArguments(sql.slice(match.index + match[0].length)).filter((_, index) => index % 2 === 0);
        for (const key of keys) {
          expect(key, `${name}: audit metadata keys must be string literals`).toMatch(/^'[A-Za-z]+'$/);
          expect(allowed.has(key.slice(1, -1)), `${name}: ${key} is not a reviewed audit metadata key`).toBe(true);
        }
      }
    }
    expect(calls).toBe(6);
  });
  it("archives rather than destroying expired sources and keeps confirmation explicit", () => {
    const sql = readFileSync(migration, "utf8");
    expect(sql).toContain("confirmed_at");
    expect(sql).not.toMatch(/delete from private\.coordinator_people_(?:history|current)/i);
    expect(sql).toContain("coordinator_people_archive_holds");
    expect(sql).toContain("force row level security");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("Coordinator People contact capture and archive lifecycle", () => {
  let db, org, chapter, admin, coordinator, member, otherMember, list;
  const sessions = new Map();
  async function fixture(sql, values = []) {
    await db.query("savepoint fixture_write");
    await db.query("set local session_replication_role=replica");
    try { return await db.query(sql, values); }
    catch (error) { await db.query("rollback to savepoint fixture_write"); throw error; }
    finally { await db.query("set local session_replication_role=origin"); }
  }
  async function as(user, sql, values = [], extra = {}) {
    await db.query("savepoint request");
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: "authenticated", aal: "aal2", session_id: sessions.get(user), ...extra })]);
      await db.query("set local role authenticated");
      const result = await db.query(sql, values);
      await db.query("reset role"); await db.query("release savepoint request");
      return { code: "", value: result.rows[0]?.v };
    } catch (error) {
      await db.query("rollback to savepoint request"); await db.query("reset role");
      return { code: error.code, message: error.message };
    }
  }
  const save = (revision, changes, recordContact = false, requestId = randomUUID()) => as(coordinator,
    "select public.update_coordinator_people_current($1) v", [{ listId: list.id, memberId: member, expectedRevision: revision,
      requestId, recordContact, changes }]);
  const policy = (user, years = 3, confirm = true) => as(user,
    "select public.save_coordinator_people_archive_policy($1,$2) v", [years, confirm]);
  const hold = (user, memberId, held) => as(user,
    "select public.set_coordinator_people_archive_hold($1,$2,$3) v", [list.id, memberId, held]);
  const history = () => as(coordinator, "select public.get_coordinator_people_history($1,$2) v", [list.id, member]);
  const runArchive = () => db.query("select private.archive_coordinator_people_timeline(100) v");
  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "coordinator-timeline-rollback-proof" });
    await db.connect(); await db.query("begin"); await db.query("set local statement_timeout='30s'");
    [org, admin, coordinator, member, otherMember] = Array.from({ length: 5 }, () => randomUUID());
    chapter = `timeline-${org}`;
    const users = [admin, coordinator, member, otherMember];
    await db.query("insert into auth.users(id,email) select id,id::text||'@example.invalid' from unnest($1::uuid[]) id", [users]);
    await fixture("insert into public.organizations(id,slug,name) values($1,$2,'Timeline proof')", [org, `timeline-${org}`]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values($1,'Timeline chapter',$1,188703,$2)", [chapter, org]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=any($1::uuid[])", [users, chapter]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) select $1,id,'active' from unnest($2::uuid[]) id on conflict do nothing", [org, users]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) select id,$2,'active',true,now() from unnest($1::uuid[]) id on conflict(user_id,chapter_id) do update set status='active',pinned=true,last_selected_at=now()", [users, chapter]);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2),($1,$3,'coordinator',$2)", [org, admin, coordinator]);
    for (const user of users) {
      const session = randomUUID(); sessions.set(user, session);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, user]);
    }
    const created = await as(admin, "select public.save_coordinator_people_setup($1) v", [{ requestId: randomUUID(), chapterId: chapter, name: "Timeline list", stages: [] }]);
    expect(created.code, created.message).toBe(""); list = created.value;
    for (const person of [member, otherMember]) expect((await as(coordinator, "select public.add_coordinator_people_member($1,$2) v", [list.id, person])).code).toBe("");
  }, 60000);
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("keeps policy/holds admin-only and grants no contact contents with metadata", async () => {
    expect((await policy(coordinator)).code).toBe("42501");
    expect((await hold(member, member, true)).code).toBe("42501");
    expect((await policy(admin, 3, false)).value).toMatchObject({ years: 3, confirmed: false });
    expect((await as(admin, "select public.get_coordinator_people_archive_policy() v")).value).toMatchObject({ years: 3, confirmed: false });
    expect((await as(admin, "select public.get_coordinator_people_history($1,$2) v", [list.id, member])).code).toBe("42501");
    expect((await policy(admin, 0)).code).toBe("22023");
    expect((await policy(admin, 8)).code).toBe("22023");
    expect((await policy(admin, 1)).value.years).toBe(1);
    expect((await policy(admin, 7)).value.years).toBe(7);
    expect((await policy(admin, 3, false)).code).toBe("");
  });
  it("captures contacts and next-step revisions, never a stage/follow-up-only edit or retry", async () => {
    const changes = { stageId: null, nextStep: "Arrange a conversation", needsFollowUp: true };
    expect((await save(1, changes)).code).toBe("");
    expect((await save(2, { ...changes, needsFollowUp: false })).code).toBe("");
    const request = randomUUID();
    expect((await save(3, changes, true, request)).code).toBe("");
    expect((await save(3, changes, true, request)).code).toBe("");
    const result = await history(); expect(result.code, result.message).toBe("");
    expect(result.value.entries.map(row => row.kind).sort()).toEqual(["contact", "next_step"]);
    expect((await save(4, { ...changes, nextStep: "Bring the handout" })).code).toBe("");
    expect((await history()).value.entries.filter(row => row.kind === "next_step").map(row => row.nextStep)).toContain("Arrange a conversation");
  });
  it("does not archive before explicit confirmation, then archives without deleting sources", async () => {
    await fixture("update private.coordinator_people_history set recorded_at=now()-interval '4 years' where list_id=$1", [list.id]);
    await fixture("update private.coordinator_people_current set last_contact_at=now()-interval '4 years',next_step_recorded_at=now()-interval '4 years' where list_id=$1 and member_id=$2", [list.id, member]);
    await runArchive();
    expect((await history()).value.entries).toHaveLength(3);
    expect((await policy(admin)).code).toBe("");
    await runArchive();
    expect((await history()).value.entries).toEqual([]);
    expect((await db.query("select count(*)::int n from private.coordinator_people_history where list_id=$1", [list.id])).rows[0].n).toBe(3);
    const current = (await as(coordinator, "select public.get_coordinator_people_person($1,$2) v", [list.id, member])).value;
    expect(current.lastContactAt).toBeNull(); expect(current.nextStep).toBe("");
    const exported = (await as(member, "select public.get_member_data_export() v")).value.additionalDomains.coordinator_people_history;
    expect(exported).toHaveLength(3); expect(exported.every(entry => entry.archived_at)).toBe(true);
  });
  it("holds only the chosen member/list and permits the next archive after release", async () => {
    await db.query("savepoint member_hold");
    try {
      await db.query("insert into private.coordinator_people_history(list_id,member_id,event_kind,recorded_at,next_step) values($1,$2,'next_step',now()-interval '4 years','Held original'),($1,$3,'next_step',now()-interval '4 years','Other original')", [list.id, member, otherMember]);
      const result = await hold(admin, member, true);
      expect(result.code, result.message).toBe(""); expect(result.value).toMatchObject({ held: true });
      expect(result.value).not.toHaveProperty("nextStep");
      await runArchive();
      expect((await history()).value.entries).toHaveLength(1);
      expect((await db.query("select archived_at from private.coordinator_people_history where list_id=$1 and member_id=$2", [list.id, otherMember])).rows[0].archived_at).toBeTruthy();
      expect((await hold(admin, member, false)).code).toBe(""); await runArchive();
      expect((await history()).value.entries).toEqual([]);
    } finally { await db.query("rollback to savepoint member_hold"); }
  });
  it("does not manufacture a next-step event when the refreshed archived form saves only follow-up", async () => {
    const before = await history(); expect(before.value.entries).toEqual([]);
    const current = await as(coordinator, "select public.get_coordinator_people_person($1,$2) v", [list.id, member]);
    expect(current.value.nextStep).toBe("");
    const saved = await save(current.value.revision, { stageId: null, nextStep: "", needsFollowUp: false });
    expect(saved.code, saved.message).toBe(""); expect(saved.value.nextStep).toBe("");
    expect((await history()).value.entries).toEqual([]);
    expect((await db.query("select count(*)::int n from private.coordinator_people_history where list_id=$1", [list.id])).rows[0].n).toBe(3);
  });
  it("does not resurrect an older contact when the latest is archived", async () => {
    await db.query("savepoint no_resurrection");
    try {
      await db.query("insert into private.coordinator_people_history(list_id,member_id,event_kind,recorded_at,archived_at) values($1,$2,'contact',now()-interval '5 years',now())", [list.id, member]);
      expect((await as(coordinator, "select public.get_coordinator_people_person($1,$2) v", [list.id, member])).value.lastContactAt).toBeNull();
      expect((await history()).value.entries).toEqual([]);
    } finally { await db.query("rollback to savepoint no_resurrection"); }
  });
  it("applies the confirmed window to each entry and respects a bounded batch", async () => {
    await db.query("savepoint archive_boundary");
    try {
      const recent = randomUUID();
      await db.query("insert into private.coordinator_people_history(id,list_id,member_id,event_kind,recorded_at) values($1,$2,$3,'contact',now()-interval '3 years'+interval '1 day')", [recent, list.id, member]);
      await db.query("insert into private.coordinator_people_history(list_id,member_id,event_kind,recorded_at) select $1,$2,'contact',now()-interval '3 years'-interval '1 day' from generate_series(1,3)", [list.id, member]);
      expect((await db.query("select private.archive_coordinator_people_timeline(1) v")).rows[0].v.archivedEntries).toBe(1);
      expect((await db.query("select archived_at from private.coordinator_people_history where id=$1", [recent])).rows[0].archived_at).toBeNull();
      expect((await history()).value.entries).toHaveLength(3);
    } finally { await db.query("rollback to savepoint archive_boundary"); }
  });
  it("holds one list without holding the same member's other list", async () => {
    await db.query("savepoint hold_list_scope");
    try {
      const secondList = await as(admin, "select public.save_coordinator_people_setup($1) v", [{ requestId: randomUUID(), chapterId: chapter, name: "Second timeline", stages: [] }]);
      expect(secondList.code, secondList.message).toBe("");
      expect((await as(coordinator, "select public.add_coordinator_people_member($1,$2) v", [secondList.value.id, member])).code).toBe("");
      await db.query("insert into private.coordinator_people_history(list_id,member_id,event_kind,recorded_at) values($1,$3,'contact',now()-interval '4 years'),($2,$3,'contact',now()-interval '4 years')", [list.id, secondList.value.id, member]);
      expect((await hold(admin, member, true)).code).toBe(""); await runArchive();
      expect((await history()).value.entries).toHaveLength(1);
      const other = await as(coordinator, "select public.get_coordinator_people_history($1,$2) v", [secondList.value.id, member]);
      expect(other.value.entries).toEqual([]);
    } finally { await db.query("rollback to savepoint hold_list_scope"); }
  });
  it("counts only each person's latest contact across the whole list, then recounts after archiving", async () => {
    await db.query("savepoint whole_list_goal");
    try {
      const people = Array.from({ length: 50 }, () => randomUUID());
      await db.query("insert into auth.users(id,email) select id,id::text||'@example.invalid' from unnest($1::uuid[]) id", [people]);
      await db.query("update public.member_profiles set chapter_id=$2 where id=any($1::uuid[])", [people, chapter]);
      await fixture("insert into public.organization_memberships(organization_id,user_id,status) select $1,id,'active' from unnest($2::uuid[]) id on conflict do nothing", [org, people]);
      await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) select id,$2,'active',true,now() from unnest($1::uuid[]) id on conflict(user_id,chapter_id) do update set status='active',pinned=true,last_selected_at=now()", [people, chapter]);
      await fixture("insert into private.coordinator_people_current(list_id,member_id,last_contact_at) select $1,id,case when ord<=25 then now()-interval '4 years' end from unnest($2::uuid[]) with ordinality p(id,ord)", [list.id, people]);
      await db.query("insert into private.coordinator_people_history(list_id,member_id,event_kind,recorded_at) select $1,$2,'contact',now()-interval '5 years' from generate_series(1,10)", [list.id, people[0]]);
      const setup = await as(admin, "select public.save_coordinator_people_setup($1) v", [{ requestId: randomUUID(), id: list.id, chapterId: chapter, expectedRevision: list.revision,
        name: list.name, stages: [], goal: { target: 50, startOn: "2020-01-01", endOn: "2030-12-31" } }]);
      expect(setup.code, setup.message).toBe("");
      const filtered = await as(coordinator, "select public.get_coordinator_people_page($1,$2) v", [list.id, { followUp: true }]);
      expect(filtered.code, filtered.message).toBe("");
      expect(filtered.value.goal).toEqual({ completed: 25, target: 50 });
      expect(filtered.value.people.length).toBeLessThan(25);
      await runArchive();
      const after = await as(coordinator, "select public.get_coordinator_people_page($1,$2) v", [list.id, {}]);
      expect(after.value.goal).toEqual({ hidden: true, reason: "small-group" });
      const latest = await as(coordinator, "select public.get_coordinator_people_person($1,$2) v", [list.id, people[0]]);
      expect(latest.value.lastContactAt).toBeNull();
    } finally { await db.query("rollback to savepoint whole_list_goal"); }
  });
  it("continues archive processing on an archived list and keeps staff content hidden", async () => {
    await db.query("savepoint archived_list");
    try {
      await db.query("insert into private.coordinator_people_history(list_id,member_id,event_kind,recorded_at) values($1,$2,'contact',now()-interval '4 years')", [list.id, member]);
      expect((await as(admin, "select public.archive_coordinator_people_list($1) v", [list.id])).code).toBe("");
      await runArchive();
      expect((await history()).code).toBe("42501");
      expect((await db.query("select count(*)::int n from private.coordinator_people_history where list_id=$1 and archived_at is null", [list.id])).rows[0].n).toBe(0);
      expect((await as(member, "select public.get_member_data_export() v")).value.additionalDomains.coordinator_people_history).toHaveLength(4);
    } finally { await db.query("rollback to savepoint archived_list"); }
  });
  it("keeps archive work and direct table writes unavailable to application roles", async () => {
    const result = await db.query("select has_function_privilege('authenticated','private.archive_coordinator_people_timeline(integer)','execute') auth_worker,has_function_privilege('service_role','private.archive_coordinator_people_timeline(integer)','execute') service_worker,has_table_privilege('authenticated','private.coordinator_people_archive_holds','insert') auth_hold");
    expect(result.rows[0]).toEqual({ auth_worker: false, service_worker: false, auth_hold: false });
  });
  it("requires fresh MFA/session and current admin authority for each hold operation", async () => {
    expect((await as(admin, "select public.set_coordinator_people_archive_hold($1,$2,true) v", [list.id, member], { aal: "aal1" })).code).toBe("42501");
    expect((await as(admin, "select public.set_coordinator_people_archive_hold($1,$2,true) v", [list.id, member], { session_id: randomUUID() })).code).toBe("42501");
    await db.query("savepoint admin_role_loss");
    try {
      await fixture("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='admin'", [org, admin]);
      expect((await hold(admin, member, true)).code).toBe("42501");
      expect((await as(admin, "select public.get_coordinator_people_archive_policy() v")).code).toBe("42501");
    } finally { await db.query("rollback to savepoint admin_role_loss"); }
  });
  it("removes personal history and the hold when the subject deletes their account", async () => {
    expect((await hold(admin, member, true)).code).toBe("");
    await db.query("delete from auth.users where id=$1", [member]);
    for (const table of ["history", "current", "archive_holds"]) expect((await db.query(`select count(*)::int n from private.coordinator_people_${table} where member_id=$1`, [member])).rows[0].n).toBe(0);
    const minimized = (await db.query("select * from private.coordinator_people_minimized_totals where organization_id=$1", [org])).rows[0];
    expect(minimized.contact_events).toBe("1"); expect(minimized.next_step_changes).toBe("2");
    expect(JSON.stringify(minimized)).not.toContain(member);
  });
});

live("Coordinator People two-session archive serialization", () => {
  let owner, first, second, org, chapter, member, list;
  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    [owner, first, second] = Array.from({ length: 3 }, () => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL,
      application_name: "coordinator-timeline-owned-race-proof" }));
    for (const client of [owner, first, second]) await client.connect();
    [org, member, list] = Array.from({ length: 3 }, () => randomUUID()); chapter = `people-race-${org}`;
    await owner.query("begin");
    await owner.query("insert into auth.users(id,email) values($1,$2)", [member, `${member}@example.invalid`]);
    await owner.query("set local session_replication_role=replica");
    await owner.query("insert into public.organizations(id,slug,name) values($1,$2,'Timeline race proof')", [org, `people-race-${org}`]);
    await owner.query("insert into public.chapters(id,name,slug,order_index,organization_id) values($1,'Race chapter',$1,188704,$2)", [chapter, org]);
    await owner.query("insert into private.coordinator_people_lists(id,organization_id,chapter_id,name) values($1,$2,$3,'Race list')", [list, org, chapter]);
    await owner.query("insert into private.coordinator_people_current(list_id,member_id) values($1,$2)", [list, member]);
    await owner.query("insert into private.coordinator_people_history(list_id,member_id,event_kind,recorded_at) values($1,$2,'contact',now()-interval '4 years')", [list, member]);
    await owner.query("insert into private.coordinator_people_archive_policies(organization_id,years,confirmed_at) values($1,3,now())", [org]);
    await owner.query("commit");
  }, 60000);
  afterAll(async () => {
    for (const client of [first, second]) if (client) { await client.query("rollback"); await client.end(); }
    if (owner) {
      await owner.query("rollback"); await owner.query("begin"); await owner.query("set local session_replication_role=replica");
      for (const table of ["archive_holds", "history", "current"]) await owner.query(`delete from private.coordinator_people_${table} where list_id=$1`, [list]);
      await owner.query("delete from private.coordinator_people_lists where id=$1", [list]);
      for (const table of ["archive_policies", "minimized_totals"]) await owner.query(`delete from private.coordinator_people_${table} where organization_id=$1`, [org]);
      await owner.query("set local session_replication_role=origin");
      await owner.query("delete from auth.users where id=$1", [member]);
      await owner.query("delete from public.chapters where id=$1", [chapter]);
      await owner.query("delete from public.organizations where id=$1", [org]);
      await owner.query("commit"); await owner.end();
    }
  });
  it("observes a hold committed ahead of the worker, then permits archiving after release", async () => {
    await first.query("begin");
    await first.query("insert into private.coordinator_people_archive_holds(list_id,member_id) values($1,$2)", [list, member]);
    await second.query("begin"); await second.query("set local lock_timeout='150ms'");
    await expect(second.query("select private.archive_coordinator_people_timeline(100)")).rejects.toMatchObject({ code: "55P03" });
    await second.query("rollback"); await first.query("commit");
    await second.query("select private.archive_coordinator_people_timeline(100)");
    expect((await owner.query("select archived_at from private.coordinator_people_history where list_id=$1", [list])).rows[0].archived_at).toBeNull();
    await first.query("update private.coordinator_people_archive_holds set released_at=now() where list_id=$1 and member_id=$2", [list, member]);
    await second.query("select private.archive_coordinator_people_timeline(100)");
    expect((await owner.query("select archived_at from private.coordinator_people_history where list_id=$1", [list])).rows[0].archived_at).toBeTruthy();
  });
  it("cannot race member personal-data deletion or recreate personal rows afterwards", async () => {
    await first.query("begin");
    await first.query("delete from auth.users where id=$1", [member]);
    await second.query("begin"); await second.query("set local lock_timeout='150ms'");
    await expect(second.query("select private.archive_coordinator_people_timeline(100)")).rejects.toMatchObject({ code: "55P03" });
    await second.query("rollback"); await first.query("commit");
    await second.query("select private.archive_coordinator_people_timeline(100)");
    for (const table of ["history", "current", "archive_holds"]) expect((await owner.query(`select count(*)::int n from private.coordinator_people_${table} where member_id=$1`, [member])).rows[0].n).toBe(0);
  });
});

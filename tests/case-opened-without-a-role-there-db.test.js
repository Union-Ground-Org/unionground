// @vitest-environment node
// #15912: somebody may still read a case of a union in which they hold no role
// any more: access given to the case stands, and they and the member now share
// another union. The member's access history then named their office there.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { presentAccessHistory } from "../src/features/accessHistory/presenters.js";
import { normalizeAccessEvent } from "../src/features/accessHistory/event.js";
import { loadLanguage } from "../src/lib/i18n.js";
import { filesStandingOn } from "./helpers/files-standing-on.js";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

const FRAGMENT = "case_opened_without_a_role_there_says_so";
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const forward = () => inTransaction(loadMigrationSql(FRAGMENT));
// Named in full, so that a change of this file alone runs this proof (scripts/lib/ci-impact-policy.mjs).
const undo = () => inTransaction(readFileSync(new URL("../supabase/rollback/20261221067250_case_opened_without_a_role_there_says_so.sql", import.meta.url), "utf8"));
const OBJECTS = ["public.record_member_access_event", "public.list_my_access_history", "member_access_events_actor_role_bounded"];
// A later file on the same functions stands on this one and comes off first.
const laterOff = async (db) => {
  // This edition's role names stand on one of those files, so they come off before it.
  const later = [...laterMigrationsNaming(findMigrationName(FRAGMENT), OBJECTS).map(({ name }) => name), findMigrationName("notice_sentences_in_this_editions_words"), ...filesStandingOn("notice_sentences_in_this_editions_words")];
  for (const name of [...new Set(later)].sort().reverse()) {
    await db.query(inTransaction(readFileSync(new URL(`../supabase/rollback/${name}`, import.meta.url), "utf8")));
  }
};

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("a case opened without a role in its union, on an owned disposable database", () => {
  let db;
  const org = randomUUID(), other = randomUUID();
  const cedar = `noted-cedar-${org}`, maple = `noted-maple-${org}`;
  const users = {};
  const caseId = randomUUID();
  const claims = (user) => db.query("select set_config('request.jwt.claims',$1,true)", [user ? JSON.stringify({ sub: user.id, session_id: user.session, role: "authenticated", aal: "aal2" }) : "{}"]);

  async function join(name, home, chapter) {
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [home, users[name].id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users[name].id, chapter]);
  }
  const open = (name, chapter) => db.query("update public.member_profiles set chapter_id=$2 where id=$1", [users[name].id, chapter]);
  const call = (name, fullName) => db.query("update public.member_profiles set full_name=$2 where id=$1", [users[name].id, fullName]);
  async function person(name, places) {
    const user = users[name] = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    for (const [home, chapter] of places) await join(name, home, chapter);
    await open(name, places[0][1]);
    await call(name, `${name} Fictional`);
  }
  async function hat(name, role, chapter) {
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [users[name].id, role, chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [users[name].id, role, chapter]);
  }
  const grant = (name) => db.query("insert into public.casework_access_grants(case_id,organization_id,chapter_id,grantee_user_id,granted_by,reason) values($1,$2,$3,$4,$5,'Fictional reason')", [caseId, org, cedar, users[name].id, users.cedarCoordinator.id]);

  async function ask(name, action = "viewed_case") {
    await claims(users[name]);
    const { rows: [{ v: mayRead }] } = await db.query("select coalesce((select private.chapter_case_readable(c) or private.casework_can_read(c.id) from public.member_cases c where c.id=$1),false) v", [caseId]);
    const { rows: [{ v: selected }] } = await db.query("select private.current_mobile_staff_organization() v");
    await db.query("set local role authenticated");
    await db.query("savepoint entry");
    try {
      const { rows: [{ v }] } = await db.query("select public.record_member_access_event($1,$2,$3,'case',$4) v", [selected, users.member.id, action, caseId]);
      await db.query("reset role");
      const { rows: [entry] } = await db.query("select organization_id,subject_user_id,actor_role,action from public.member_access_events where id=$1", [v.id]);
      return { mayRead, selected, entry };
    } catch (error) {
      await db.query("rollback to savepoint entry"); await db.query("reset role");
      return { mayRead, selected, code: error.code, message: error.message };
    }
  }
  async function history() {
    await open("member", cedar);
    await claims(users.member);
    await db.query("set local role authenticated");
    const { rows: [{ v }] } = await db.query("select public.list_my_access_history(30) v");
    await db.query("reset role");
    return v.filter((row) => row.entityType === "case");
  }

  // A deleted account leaves its entries, without anybody behind them.
  const accountGone = async () => {
    await db.query("set local session_replication_role = replica");
    await db.query("update public.member_access_events set actor_user_id=null where actor_role='case_access' and subject_user_id=$1", [users.member.id]);
    await db.query("set local session_replication_role = origin");
  };

  beforeAll(async () => {
    await loadLanguage("es");
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "case-opened-without-a-role-proof" });
    await db.connect(); await db.query("begin");
    for (const [id, name] of [[org, "Fictional Cedar Union"], [other, "Fictional Maple Union"]]) await db.query("insert into public.organizations(id,slug,name,kind) values($1::uuid,$1::text,$2,'union')", [id, name]);
    for (const [chapter, name, home, index] of [[cedar, "Cedar", org, 9961], [maple, "Maple", other, 9962]]) await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,$4)", [chapter, name, home, index]);
    await person("member", [[org, cedar], [other, maple]]);
    await person("cedarCoordinator", [[org, cedar]]); await hat("cedarCoordinator", "coordinator", cedar);
    // Coordinates Maple now; no place and no role in Cedar's union.
    await person("mapleCoordinator", [[other, maple]]); await hat("mapleCoordinator", "coordinator", maple);
    await person("mapleStranger", [[other, maple]]);
    await person("bothCoordinator", [[other, maple], [org, cedar]]); await hat("bothCoordinator", "coordinator", maple); await hat("bothCoordinator", "steward", cedar);
    await person("assignedSteward", [[other, maple], [org, cedar]]); await hat("assignedSteward", "steward", maple); await hat("assignedSteward", "admin", maple);
    await claims(users.member);
    await db.query("insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,step,status) values($1,$2,$3,$4,$5,'Fictional matter','Other','Step 1','active')", [caseId, users.member.id, org, cedar, `NOT-${caseId.slice(0, 8)}`]);
    await claims(null);
    await open("member", maple);
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); await db.query("release savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it.each(["viewed_case", "updated_case"])("names nobody's office of another union: %s", async (action) => {
    expect(await ask("mapleCoordinator", action)).toMatchObject({ mayRead: false, code: "42501", message: "not authorized" });
    await grant("mapleCoordinator");
    expect(await ask("mapleCoordinator", action)).toMatchObject({ mayRead: true, selected: other, entry: { organization_id: org, subject_user_id: users.member.id, actor_role: "case_access", action } });
  });

  it("keeps the role held in the case's union, and the assigned Steward", async () => {
    await grant("bothCoordinator");
    expect(await ask("bothCoordinator")).toMatchObject({ mayRead: true, selected: other, entry: { organization_id: org, actor_role: "steward" } });
    await db.query("update public.member_cases set steward_user_id=$2 where id=$1", [caseId, users.assignedSteward.id]);
    expect(await ask("assignedSteward")).toMatchObject({ mayRead: true, selected: other, entry: { organization_id: org, actor_role: "steward" } });
    await open("cedarCoordinator", cedar); await open("member", cedar);
    expect(await ask("cedarCoordinator")).toMatchObject({ mayRead: true, selected: org, entry: { actor_role: "coordinator" } });
  });

  it("opens the case for nobody else", async () => {
    await grant("mapleStranger");
    expect(await ask("mapleStranger")).toMatchObject({ mayRead: false, code: "42501" });
    await grant("mapleCoordinator");
    await db.query("update public.casework_access_grants set revoked_at=now(),revoked_by=$2 where case_id=$1", [caseId, users.cedarCoordinator.id]);
    expect(await ask("mapleCoordinator")).toMatchObject({ mayRead: false, code: "42501" });
  });

  // No answer of the list may hold the raw word: a page from before this file
  // shows "actorRole" as soon as the name is missing or unusable.
  it.each([["with a name", "Rosa Fictional", "Rosa", "Rosa"], ["after their account was deleted", null, "staff", null], ["with an empty name", "", "staff", null], ["with a space before the name", " Rosa Fictional", "Rosa", "Rosa"]])(
    "tells the member in words, never with the raw word: %s", async (_case, fullName, label, named) => {
    await grant("mapleCoordinator");
    if (fullName !== null) await call("mapleCoordinator", fullName);
    expect((await ask("mapleCoordinator")).entry.actor_role).toBe("case_access");
    if (fullName === null) await accountGone();
    const list = await history();
    expect(list).toEqual([expect.objectContaining({ action: "viewed_case", actorLabel: label, actorRole: "staff", byCaseAccess: true, actorIsSelf: false })]);
    expect(JSON.stringify(list)).not.toContain("case_access");
    for (const [lang, somebody, did] of [["en", "Somebody with access", "viewed your issue"], ["es", "Una persona con acceso", "vio tu asunto"]]) {
      expect(presentAccessHistory({ ok: true, events: list.map(normalizeAccessEvent) }, lang).events[0].label).toBe(`${named ?? somebody} ${did}`);
    }
  });

  it("leaves every other entry of the list as it was", async () => {
    await open("member", cedar);
    await ask("cedarCoordinator");
    expect(await history()).toEqual([expect.objectContaining({ actorLabel: "cedarCoordinator", actorRole: "coordinator", byCaseAccess: false })]);
  });

  it("goes on, comes off and goes on again with nothing else changed", async () => {
    await laterOff(db);
    const after = await schemaDigest(db);
    await db.query(undo());
    const before = await schemaDigest(db);
    expect(before.functions).not.toEqual(after.functions);
    expect(before.constraints).not.toEqual(after.constraints);
    expect({ ...before, functions: 0, constraints: 0 }).toEqual({ ...after, functions: 0, constraints: 0 });
    // The fault as it was reported, on the former function.
    await grant("mapleCoordinator");
    expect((await ask("mapleCoordinator")).entry.actor_role).toBe("coordinator");
    await db.query(forward());
    expect(await schemaDigest(db)).toEqual(after);
  }, 60000);

  it("comes off beside an entry of the new kind without ever showing the raw word, and goes on again", async () => {
    await laterOff(db);
    await grant("mapleCoordinator");
    await ask("mapleCoordinator");
    await accountGone();
    const after = await schemaDigest(db);
    await db.query(undo());
    expect(JSON.stringify(await history())).not.toContain("case_access");
    await open("member", maple);
    expect((await ask("mapleCoordinator")).entry.actor_role).toBe("coordinator");
    expect((await db.query("select count(*)::int n from public.member_access_events where actor_role='case_access' and subject_user_id=$1", [users.member.id])).rows).toEqual([{ n: 1 }]);
    await db.query(forward());
    expect(await schemaDigest(db)).toEqual(after);
  }, 60000);

  it.each([
    ["the recording function", "public.record_member_access_event", "select pg_get_functiondef('public.record_member_access_event(uuid,uuid,text,text,text)'::regprocedure) t", "interval '10 minutes'", "interval '11 minutes'"],
    ["the list", "public.list_my_access_history", "select pg_get_functiondef('public.list_my_access_history(integer)'::regprocedure) t", "'invalid range'", "'another range'"],
  ])("stops, on and off, where somebody else has changed %s", async (_name, said, read, from, to) => {
    await laterOff(db);
    for (const [first, text] of [[null, undo()], [undo(), forward()]]) {
      await db.query("savepoint drift");
      if (first) await db.query(first);
      const { rows: [{ t }] } = await db.query(read);
      expect(t).toContain(from);
      await db.query(t.replace(from, to));
      await db.query("savepoint changed");
      await expect(db.query(text)).rejects.toMatchObject({ code: "55000", message: `unreviewed function: ${said}` });
      await db.query("rollback to savepoint drift");
    }
  }, 60000);

  it("stops, on and off, where somebody else has changed the check", async () => {
    await laterOff(db);
    for (const [first, text] of [[null, undo()], [undo(), forward()]]) {
      await db.query("savepoint drift");
      if (first) await db.query(first);
      await db.query("alter table public.member_access_events drop constraint member_access_events_actor_role_bounded, add constraint member_access_events_actor_role_bounded check (actor_role in ('steward','coordinator','advisor','admin','vp','member','case_access','later'))");
      await db.query("savepoint changed");
      await expect(db.query(text)).rejects.toMatchObject({ code: "55000", message: "unreviewed constraint: member_access_events_actor_role_bounded" });
      await db.query("rollback to savepoint drift");
    }
  }, 60000);
});

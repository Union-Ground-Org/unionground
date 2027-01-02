// @vitest-environment node
// #15953: a case opens only after its entry stands in the member's access
// history, so whoever may read a case must also be recorded, and nobody else.
// Every role is asked both questions, for two cases, in each situation in which
// the member's present place and the case part.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

const FRAGMENT = "case_access_entries_follow_the_case";
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("access entries of a case follow the case on an owned disposable database", () => {
  let db;
  const org = randomUUID(), other = randomUUID();
  const cedar = `entry-cedar-${org}`, birch = `entry-birch-${org}`, maple = `entry-maple-${org}`;
  const users = {}, cases = {};
  const STAFF = {
    cedarSteward: [cedar, "steward"], cedarUnitSteward: [cedar, "steward"], cedarCoordinator: [cedar, "coordinator"], cedarUnitCoordinator: [cedar, "coordinator"], cedarOtherUnitCoordinator: [cedar, "coordinator"],
    cedarAdvisor: [cedar, "advisor"], cedarAdmin: [cedar, "admin"], cedarPresident: [cedar, "vp"],
    birchSteward: [birch, "steward"], birchCoordinator: [birch, "coordinator"], birchAdmin: [birch, "admin"],
    unionCoordinator: [cedar, null, "coordinator"], unionAdvisor: [cedar, null, "advisor"], unionAdmin: [cedar, null, "admin"], unionPresident: [birch, null, "vp"],
    noRole: [cedar, null],
  };
  const claims = (user) => db.query("select set_config('request.jwt.claims',$1,true)", [user ? JSON.stringify({ sub: user.id, session_id: user.session, role: "authenticated", aal: "aal2" }) : "{}"]);

  async function person(name, home, chapters, open = chapters[0]) {
    const user = users[name] = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await join(name, home, chapters);
    await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [user.id, open, `Fictional ${name}`]);
  }
  async function join(name, home, chapters) {
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [home, users[name].id]);
    for (const chapter of chapters) await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users[name].id, chapter]);
  }
  async function hat(name, role, chapter) {
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [users[name].id, role, chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [users[name].id, role, chapter]);
  }
  const open = (name, chapter) => db.query("update public.member_profiles set chapter_id=$2 where id=$1", [users[name].id, chapter]);
  async function caseIn(name, chapter, steward = null) {
    cases[name] = randomUUID();
    await open("member", chapter);
    await claims(users.member);
    await db.query("insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,step,status) values($1,$2,$3,$4,$5,'Fictional matter','Other','Step 1','active')",
      [cases[name], users.member.id, org, chapter, `ENT-${cases[name].slice(0, 8)}`]);
    await claims(null);
    if (steward) await db.query("update public.member_cases set steward_user_id=$2 where id=$1", [cases[name], users[steward].id]);
  }

  // The two answers for one person and one case. `row` is what the person's own
  // sign-in gets from the table; `mayRead` is the rule the desks use.
  async function ask(who, caseId, { subject = users.member.id, action = "viewed_case", entity = "case" } = {}) {
    // Counts what this one opening adds; earlier work may have left entries.
    const written = async () => (await db.query("select count(*)::int n from public.member_access_events where actor_user_id=$1", [users[who].id])).rows[0].n;
    await db.query("savepoint asked");
    try {
      const before = await written();
      await claims(users[who]);
      const { rows: [{ v: mayRead }] } = await db.query("select coalesce((select private.chapter_case_readable(c) or private.casework_can_read(c.id) from public.member_cases c where c.id::text=$1),false) v", [caseId]);
      const { rows: [{ v: selected }] } = await db.query("select private.current_mobile_staff_organization() v");
      await db.query("set local role authenticated");
      const row = (await db.query("select id from public.member_cases where id::text=$1", [caseId])).rows.length === 1;
      await db.query("savepoint entry");
      let answer;
      try {
        answer = (await db.query("select public.record_member_access_event($1,$2,$3,$4,$5) v", [selected, subject, action, entity, caseId])).rows[0].v;
      } catch (error) {
        await db.query("rollback to savepoint entry");
        await db.query("reset role");
        const entries = await written() - before;
        return { mayRead, row, recorded: false, entries, code: error.code, message: error.message };
      }
      await db.query("reset role");
      const entry = (await db.query("select organization_id, subject_user_id, actor_user_id, actor_role, action, entity_id from public.member_access_events where id=$1", [answer.id])).rows[0];
      const entries = await written() - before;
      const audits = (await db.query("select organization_id from public.organization_audit_events where actor_user_id=$1 and event_type='member_access_recorded' and created_at=now()", [users[who].id])).rows;
      return { mayRead, row, recorded: Boolean(entry), entry, entries, audits };
    } finally {
      await db.query("rollback to savepoint asked"); await db.query("release savepoint asked");
    }
  }
  // Asks everybody about both cases; returns who may read which, after proving
  // that reading and recording never part and that each entry is the case's own.
  async function readers(people = [...Object.keys(STAFF), "mapleCoordinator", "bothCoordinator"]) {
    const found = { cedarCase: [], birchCase: [] };
    for (const [name, id] of Object.entries(cases)) for (const who of people) {
      const asked = await ask(who, id);
      expect(asked.recorded, `${who}, ${name}: may read ${asked.mayRead}, recorded ${asked.recorded} ${asked.message ?? ""}`).toBe(asked.mayRead);
      if (asked.row) expect(asked.recorded, `${who} sees the row of ${name}`).toBe(true);
      if (asked.recorded) {
        expect(asked.entry).toMatchObject({ organization_id: org, subject_user_id: users.member.id, actor_user_id: users[who].id, action: "viewed_case", entity_id: id });
        expect(asked.entries).toBe(1);
        found[name].push(who);
      } else expect(asked).toMatchObject({ entries: 0, code: "42501", message: "not authorized" });
    }
    return found;
  }

  const coordinators = (names) => names.filter((name) => name.endsWith("Coordinator")).sort();
  const leave = async (chapters, union = false) => {
    if (union) await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1 and organization_id=$2", [users.member.id, org]);
    await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=any($2)", [users.member.id, chapters]);
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "case-access-entries-proof" });
    await db.connect(); await db.query("begin");
    for (const [id, name] of [[org, "Fictional Cedar and Birch Union"], [other, "Fictional Maple Union"]]) {
      await db.query("insert into public.organizations(id,slug,name,kind) values($1::uuid,$1::text,$2,'union')", [id, name]);
    }
    for (const [chapter, name, home, index] of [[cedar, "Cedar", org, 9981], [birch, "Birch", org, 9982], [maple, "Maple", other, 9983]]) {
      await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,$4)", [chapter, name, home, index]);
    }
    await person("member", org, [cedar, birch]);
    await join("member", other, [maple]);
    for (const [name, [chapter, role, wide]] of Object.entries(STAFF)) {
      await person(name, org, [chapter]);
      if (role) await hat(name, role, chapter);
      if (wide) await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [org, users[name].id, wide]);
    }
    await person("mapleCoordinator", other, [maple]);
    await hat("mapleCoordinator", "coordinator", maple);
    await person("bothCoordinator", org, [cedar]);
    await join("bothCoordinator", other, [maple]);
    await hat("bothCoordinator", "coordinator", cedar); await hat("bothCoordinator", "coordinator", maple);
    const unit = randomUUID();
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,'Fictional unit')", [unit, org, cedar]);
    await db.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [unit, cedar, users.member.id]);
    const otherUnit = randomUUID();
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,'Fictional other unit')", [otherUnit, org, cedar]);
    await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'coordinator',$3)", [users.cedarOtherUnitCoordinator.id, cedar, otherUnit]);
    for (const [name, role] of [["cedarUnitCoordinator", "coordinator"], ["cedarUnitSteward", "steward"]]) {
      await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,$3,$4)", [users[name].id, cedar, role, unit]);
    }
    await caseIn("cedarCase", cedar, "cedarSteward");
    await caseIn("birchCase", birch, "birchSteward");
    await open("member", cedar);
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); await db.query("release savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("records each role that may read a case, and refuses every other", async () => {
    const found = await readers();
    expect(found.cedarCase).toEqual(expect.arrayContaining(["cedarSteward", "cedarCoordinator", "cedarUnitCoordinator", "unionCoordinator", "unionAdmin", "unionPresident"]));
    expect(found.birchCase).toEqual(expect.arrayContaining(["birchSteward", "birchCoordinator", "unionCoordinator", "unionAdmin", "unionPresident"]));
    for (const name of ["noRole", "mapleCoordinator", "birchCoordinator", "cedarOtherUnitCoordinator"]) expect(found.cedarCase).not.toContain(name);
    expect(found.birchCase).not.toContain("cedarCoordinator");
  }, 60000);

  it("holds while the member has the other chapter open", async () => {
    await open("member", birch);
    const found = await readers();
    expect(found.cedarCase).toEqual(expect.arrayContaining(["cedarSteward", "cedarCoordinator", "unionCoordinator"]));
    expect(found.birchCase).toContain("birchCoordinator");
  }, 60000);

  it("lets the case's own staff open it wherever the member has their place now, and names the case's own union", async () => {
    await open("member", maple);
    const outside = await ask("mapleCoordinator", cases.cedarCase);
    expect(outside).toMatchObject({ row: false, mayRead: false, recorded: false, code: "42501", message: "not authorized" });
    const found = await readers();
    expect(coordinators(found.cedarCase)).toEqual(["bothCoordinator", "cedarCoordinator", "cedarUnitCoordinator", "unionCoordinator"]);
    expect([...found.cedarCase, ...found.birchCase]).not.toContain("mapleCoordinator");
  }, 60000);

  it("reads and records alike for staff with more than one place", async () => {
    await open("bothCoordinator", maple);
    for (const chapter of [cedar, maple]) { await open("member", chapter); await readers(["bothCoordinator", "mapleCoordinator"]); }
  }, 60000);

  // #16048: the whole chapter's coordinator keeps
  // it, and the one of the unit the member was in; another unit's does not.
  it("leaves the case of a member who moved to another chapter with the coordinators of its whole chapter and of the unit the member was in", async () => {
    await open("member", birch);
    await leave([cedar]);
    const found = await readers();
    expect(coordinators(found.cedarCase)).toEqual(["bothCoordinator", "cedarCoordinator", "cedarUnitCoordinator", "unionCoordinator"]);
    expect(found.cedarCase).not.toContain("cedarUnitSteward");
    expect(coordinators(found.birchCase)).toEqual(["birchCoordinator", "unionCoordinator"]);
    expect(found.cedarCase).toEqual(expect.arrayContaining(["cedarSteward", "unionAdmin", "unionPresident"]));
  }, 60000);

  // Once the member has left the union, its coordinators follow the chapter the
  // person still has open there. Admin and President go by the case's union.
  it.each([
    ["the union", [], "cedar", ["bothCoordinator", "cedarCoordinator", "unionCoordinator"]],
    ["the union and its chapters", [cedar, birch], "cedar", ["bothCoordinator", "cedarCoordinator", "unionCoordinator"]],
    ["the union and its chapters", [cedar, birch], "maple", []],
    ["the union and its chapters", [cedar, birch], "no chapter", []],
  ])("lets the case of a member who left %s (%j) with %s open be opened by whoever may read it", async (_left, chapters, selected, expected) => {
    await open("member", { cedar, maple }[selected] ?? null);
    await leave(chapters, true);
    const { rows: [{ chapter_id: still }] } = await db.query("select chapter_id from public.member_profiles where id=$1", [users.member.id]);
    expect(still, "the chapter the person has open").toBe({ cedar, maple }[selected] ?? null);
    const found = await readers();
    for (const names of [found.cedarCase, found.birchCase]) {
      expect(coordinators(names)).toEqual(expected);
      expect(names).toEqual(expect.arrayContaining(["unionAdmin", "unionPresident"]));
    }
  }, 60000);

  it("refuses a Steward who was put on the case and has since left the union, and records nothing", async () => {
    await person("leftSteward", org, [cedar]);
    await join("leftSteward", other, [maple]);
    await hat("leftSteward", "steward", cedar); await hat("leftSteward", "steward", maple);
    await db.query("update public.member_cases set steward_user_id=$2 where id=$1", [cases.cedarCase, users.leftSteward.id]);
    expect(await ask("leftSteward", cases.cedarCase)).toMatchObject({ row: true, mayRead: true, recorded: true, entries: 1 });
    await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1 and organization_id=$2", [users.leftSteward.id, org]);
    for (const chapter of [cedar, maple]) {
      await open("leftSteward", chapter);
      expect(await ask("leftSteward", cases.cedarCase), chapter).toMatchObject({ row: false, mayRead: false, recorded: false, entries: 0, code: "42501" });
    }
  }, 60000);

  // An older phone build sends "updated_case" after the write has recorded itself.
  // It names the union the Steward has open, which need not be the case's.
  it.each(["cedar", "maple"])("keeps one entry for one change while the Steward has a place in %s open", async (place) => {
    await person("bothSteward", org, [cedar]);
    await join("bothSteward", other, [maple]);
    await hat("bothSteward", "steward", cedar); await hat("bothSteward", "steward", maple);
    await db.query("update public.member_cases set steward_user_id=$2 where id=$1", [cases.cedarCase, users.bothSteward.id]);
    await open("bothSteward", { cedar, maple }[place]);
    await claims(users.bothSteward);
    const { rows: [{ v: selected }] } = await db.query("select private.current_mobile_staff_organization() v");
    expect(selected).toBe(place === "cedar" ? org : other);
    const mine = async () => (await db.query("select id, organization_id, actor_role from public.member_access_events where actor_user_id=$1 and action='updated_case'", [users.bothSteward.id])).rows;
    await db.query("set local role authenticated");
    await db.query("select public.steward_add_case_note($1,'Fictional note',current_date)", [cases.cedarCase]);
    await db.query("reset role");
    const written = await mine();
    expect(written).toEqual([{ id: expect.any(String), organization_id: org, actor_role: "steward" }]);
    await db.query("set local role authenticated");
    for (let again = 0; again < 2; again += 1) {
      const { rows: [{ v }] } = await db.query("select public.record_member_access_event($1,$2,'updated_case','case',$3) v", [selected, users.member.id, cases.cedarCase]);
      expect(v).toMatchObject({ ok: true, id: written[0].id, organizationId: selected });
    }
    await db.query("reset role");
    expect(await mine()).toEqual(written);
  }, 60000);

  it("names the assigned Steward as that when their only offices are in another union", async () => {
    await person("assignedElsewhere", org, [cedar]);
    await join("assignedElsewhere", other, [maple]);
    await hat("assignedElsewhere", "steward", maple); await hat("assignedElsewhere", "admin", maple);
    await db.query("update public.member_cases set steward_user_id=$2 where id=$1", [cases.cedarCase, users.assignedElsewhere.id]);
    await open("assignedElsewhere", maple);
    const asked = await ask("assignedElsewhere", cases.cedarCase);
    expect(asked).toMatchObject({ mayRead: true, recorded: true, entries: 1 });
    expect(asked.entry).toMatchObject({ organization_id: org, actor_role: "steward" });
    await open("assignedElsewhere", cedar);
    const home = await ask("assignedElsewhere", cases.cedarCase);
    expect(home.recorded).toBe(home.mayRead);
  }, 60000);

  it("names one role for an opening and a change: the highest held in the case's union", async () => {
    await person("twoOffices", org, [cedar, birch], cedar);
    await hat("twoOffices", "steward", cedar); await hat("twoOffices", "vp", birch);
    await db.query("update public.member_cases set steward_user_id=$2 where id=$1", [cases.cedarCase, users.twoOffices.id]);
    for (const action of ["viewed_case", "updated_case"]) {
      expect((await ask("twoOffices", cases.cedarCase, { action })).entry).toMatchObject({ organization_id: org, actor_role: "vp", action });
    }
  }, 60000);

  it("holds for a restricted case, before and after somebody is given access to it", async () => {
    await claims(users.unionAdmin); // restricting a case takes somebody who may work on it
    await db.query("update public.member_cases set is_restricted=true,restriction_reason='Fictional reason',restricted_at=now(),restricted_by=$2 where id=$1", [cases.cedarCase, users.unionAdmin.id]);
    const before = (await readers()).cedarCase;
    expect(before).toContain("unionAdmin");
    expect(before).not.toContain("unionAdvisor");
    await db.query("insert into public.casework_access_grants(case_id,organization_id,chapter_id,grantee_user_id,granted_by,reason) values($1,$2,$3,$4,$5,'Fictional reason')",
      [cases.cedarCase, org, cedar, users.cedarCoordinator.id, users.unionAdmin.id]);
    expect((await readers()).cedarCase).toContain("cedarCoordinator");
  }, 60000);

  it("comes off and goes on again: the undo gives back the former function and nothing else changes", async () => {
    const undo = inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), "utf8"));
    const later = laterMigrationsNaming(findMigrationName(FRAGMENT), ["public.record_member_access_event"]);
    if (later.some((entry) => entry.hits.includes("public.record_member_access_event"))) {
      // A newer file stands on the function: this undo must refuse.
      await expect(db.query(undo)).rejects.toMatchObject({ code: "55000" });
      return;
    }
    await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1 and organization_id=$2", [users.member.id, org]);
    const opened = await ask("unionAdmin", cases.cedarCase);
    expect(opened).toMatchObject({ mayRead: true, recorded: true });
    const after = await schemaDigest(db);
    await db.query(undo);
    const undone = await schemaDigest(db);
    expect(undone.functions).not.toBe(after.functions);
    expect({ ...undone, functions: "" }).toEqual({ ...after, functions: "" });
    // The fault is back: the case may be read, and its opening is refused.
    expect(await ask("unionAdmin", cases.cedarCase)).toMatchObject({ mayRead: true, recorded: false, entries: 0, code: "42501" });
    await db.query(inTransaction(loadMigrationSql(FRAGMENT)));
    expect(await schemaDigest(db)).toEqual(after);
    expect(await ask("unionAdmin", cases.cedarCase)).toMatchObject({ recorded: true, entries: 1 });
  }, 60000);

  it("gives a missing case, an invented reference and another member's case the one refusal", async () => {
    const refusal = { recorded: false, code: "42501", message: "not authorized" };
    expect(await ask("unionAdmin", randomUUID())).toMatchObject(refusal);
    expect(await ask("unionAdmin", "TV-00-0000")).toMatchObject(refusal);
    expect(await ask("unionAdmin", cases.cedarCase, { subject: users.noRole.id })).toMatchObject(refusal);
    expect(await ask("noRole", cases.cedarCase)).toMatchObject(refusal);
  });

  it("writes the audit line only into the union the person has open", async () => {
    expect((await ask("cedarCoordinator", cases.cedarCase)).audits).toEqual([{ organization_id: org }]);
    await open("member", maple);
    expect((await ask("cedarCoordinator", cases.cedarCase)).audits).toEqual([{ organization_id: org }]);
  });

  it("keeps the role an update carries, the input refusals and the rules for a profile", async () => {
    expect((await ask("unionAdmin", cases.cedarCase, { action: "updated_case" })).entry).toMatchObject({ actor_role: "admin", action: "updated_case" });
    expect((await ask("cedarSteward", cases.cedarCase)).entry).toMatchObject({ actor_role: "steward" });
    expect(await ask("member", cases.cedarCase)).toMatchObject({ recorded: false, entries: 0, code: "42501", message: "not authorized" });
    expect(await ask("unionAdmin", cases.cedarCase, { subject: users.unionAdmin.id })).toMatchObject({ recorded: false, entries: 0, code: "22023", message: "cannot record self access" });
    expect(await ask("unionAdmin", cases.cedarCase, { action: "opened_case" })).toMatchObject({ recorded: false, code: "22023", message: "invalid action" });
    expect(await ask("unionAdmin", "x".repeat(81))).toMatchObject({ recorded: false, code: "22023", message: "invalid entity" });
    const profile = { action: "viewed_profile", entity: "member" };
    expect(await ask("cedarCoordinator", users.member.id, profile)).toMatchObject({ recorded: true });
    await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1 and organization_id=$2", [users.member.id, org]);
    expect(await ask("unionAdmin", users.member.id, profile)).toMatchObject({ recorded: false, code: "42501", message: "not authorized" });
  });
});

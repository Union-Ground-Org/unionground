// @vitest-environment node
// #15957: the list of people for a case says for each of them whether the save would accept them, and why not,
// from the one check the save asks. #15900: the whole union's coordinator is reminded of their own deadline.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { findMigrationName, loadMigrationSql } from "./helpers/migration.js";
import { storedNoticeWords } from "./helpers/stored-notice-words.js";

const NAME = "restricted_cases_and_case_assignment_answers";
const migration = loadMigrationSql(NAME);
const rollback = readFileSync(new URL(`../supabase/rollback/${findMigrationName(NAME)}`, import.meta.url), "utf8");
const replaced = ["private.assign_member_case_implementation", "private.learning_undo_case_assignment", "public.list_member_case_assignment_candidates",
  "public.list_case_steward_candidates", "private.casework_reminder_owner_can_read", "private.notify_case_assignments"];
const PREVIEW = ["private.member_offboarding_case_hidden", "private.member_offboarding_case_seal", "private.member_offboarding_state", "public.preview_member_offboarding"];
const texts = [...migration.matchAll(/\('(case\.[a-z._]+)', '(en|es)', '([^']+)', '([^']+)'\)/g)].map(([, key, lang, title, body]) => ({ key, lang, title, body }));

it("replaces six functions and adds the two checks they share, in one hosted-safe transaction", () => {
  for (const sql of [migration, rollback]) {
    expect(sourceTransactionProblem(sql)).toBeNull();
    // The same file holds #16158, which tests/member-offboarding-db.test.js covers.
    expect([...sql.matchAll(/^create or replace function ([\w.]+)/gim)].map(match => match[1]).filter(name => !PREVIEW.includes(name))).toEqual(replaced);
  }
  expect([...migration.matchAll(/^create function ([\w.]+)/gim)].map(match => match[1]).filter(name => !PREVIEW.includes(name))).toEqual(["private.case_on_own_list", "private.case_assignment_refusal"]);
  // Released apps and the website match this code and these words.
  for (const role of ["steward", "coordinator"]) {
    expect(migration).toContain(`raise exception '${role} is outside case scope or lacks role' using errcode = '23514', detail = refusal;`);
  }
});

it("words a case of another chapter, and one on no list, in English and Spanish, as the website shows it, and names nothing", () => {
  const stored = texts.map(storedNoticeWords);
  const keys = ["steward", "coordinator"].flatMap((role) => ["assigned", "several"].flatMap((what) => ["other_chapter", "unlisted"].map((where) => `case.${role}.${what}.${where}`)));
  expect(stored.map(({ key, lang }) => `${key} ${lang}`).sort()).toEqual(keys.flatMap((key) => [`${key} en`, `${key} es`]).sort());
  for (const { key, title, body } of stored) {
    expect(`${title} ${body}`).not.toMatch(/[{}]/);
    for (const lang of ["en", "es"]) {
      const shown = stored.find((text) => text.key === key && text.lang === lang);
      expect(notificationPresentation({ id: key, kind: "cases", copy_key: key, title, body }, { lang })).toEqual({ title: shown.title, body: shown.body });
    }
  }
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("case assignment on an owned disposable database", () => {
  let db, theCase;
  const org = randomUUID(), cedar = `assign-cedar-${org}`, birch = `assign-birch-${org}`;
  const users = {}, units = {};
  const claims = user => db.query("select set_config('request.jwt.claims',$1,true)", [user ? JSON.stringify({ sub: user.id, session_id: user.session, role: "authenticated", aal: "aal2" }) : "{}"]);
  async function attempt(name, sql, args = []) {
    await db.query("savepoint door");
    try {
      await claims(users[name]);
      await db.query("set local role authenticated");
      return { v: (await db.query(sql, args)).rows[0]?.v };
    } catch (error) {
      return { code: error.code, message: error.message, detail: error.detail };
    } finally {
      await db.query("rollback to savepoint door"); await db.query("release savepoint door");
    }
  }
  async function person(name, { chapter = cedar, step = true } = {}) {
    const user = users[name] = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    if (step) await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user.id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user.id, chapter]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [user.id, chapter, `Fictional ${name}`]);
    return user;
  }
  // A chapter role, for the whole chapter or for one unit or committee of it.
  async function hat(name, role, { chapter = cedar, unit = null, committee = null } = {}) {
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [users[name].id, role, chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [users[name].id, role, chapter]);
    if (unit || committee) await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id,committee_id) values($1,$2,$3,$4,$5)", [users[name].id, chapter, role, unit, committee]);
  }
  async function unionHat(name, role) {
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [org, users[name].id, role]);
  }
  // A coordinator at home in Birch, set over the region Cedar is in (#9491, 10A).
  async function regionHat(name, region) {
    await hat(name, "coordinator", { chapter: birch });
    await db.query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id) values($1,$2,'coordinator',$3,$4)", [org, users[name].id, region, birch]);
  }
  const secondStep = needed => db.query("update public.org_security_policy set require_staff_mfa=$2 where organization_id=$1", [org, needed]);
  const list = async (who = "coordinator") => {
    const answer = await attempt(who, "select public.list_member_case_assignment_candidates($1) v", [theCase]);
    expect(answer.message).toBeUndefined();
    return answer.v;
  };
  const nameOf = id => Object.keys(users).find(name => users[name].id === id);
  const reasons = async who => Object.fromEntries((await list(who)).flatMap(row => row.roles.map(role => [`${nameOf(row.userId)} as ${role}`, row.refusals[role] ?? null])));
  const LEAVE = "00000000-0000-0000-0000-000000000000";
  const save = (who, person, role, scoped) => attempt(who,
    scoped ? "select public.assign_member_case($1,$2,$3,null) v" : "select public.assign_member_case($1,$2,$3) v",
    [theCase, role === "steward" ? person : LEAVE, role === "coordinator" ? person : LEAVE]);
  // The list against the save itself, for everybody it names, in every role, through both doors.
  async function compare(who = "coordinator") {
    let asked = 0;
    for (const row of await list(who)) {
      expect(Object.keys(row).sort()).toEqual(["fullName", "refusals", "roles", "userId"]);
      expect(row.roles).toEqual(expect.arrayContaining(Object.keys(row.refusals)));
      for (const role of row.roles) {
        for (const scoped of [false, true]) {
          const answer = await save(who, row.userId, role, scoped);
          const reason = row.refusals[role];
          const label = `${nameOf(row.userId)} as ${role}`;
          if (reason) expect(answer, label).toEqual({ code: "23514", message: `${role} is outside case scope or lacks role`, detail: reason });
          else expect(answer.code, `${label}: ${answer.message}`).toBeUndefined();
          asked += 1;
        }
      }
    }
    return asked;
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "case-assignment-refusals-proof" });
    await db.connect(); await db.query("begin");
    await db.query("insert into public.organizations(id,slug,name,kind) values($1::uuid,$1::text,'Fictional Assignment Union','union')", [org]);
    for (const [chapter, name, index] of [[cedar, "Cedar", 9981], [birch, "Birch", 9982]]) {
      await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,$4)", [chapter, name, org, index]);
      await db.query("insert into public.chapter_workstreams(chapter_id,name) values($1,'General') on conflict do nothing", [chapter]);
    }
    await db.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [org]);
    for (const unit of ["north", "south"]) {
      units[unit] = randomUUID();
      await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,$4)", [units[unit], org, cedar, `Fictional ${unit}`]);
    }
    const committees = {};
    for (const grievance of [true, false]) {
      const id = committees[grievance] = randomUUID();
      await db.query("insert into private.chapter_committees(id,chapter_id,name,purpose,starts_on,grievance_access) values($1,$2,$3,'Proof',current_date-1,$4)", [id, cedar, `Fictional committee ${grievance}`, grievance]);
    }
    await person("member");
    await db.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [units.north, cedar, users.member.id]);
    for (const id of Object.values(committees)) await db.query("insert into private.chapter_committee_members(committee_id,chapter_id,user_id) values($1,$2,$3)", [id, cedar, users.member.id]);
    await person("coordinator"); await hat("coordinator", "coordinator");
    // Who may take it. Only a Steward's role is tied to units; a committee's is a coordinator's.
    await person("chapterSteward"); await hat("chapterSteward", "steward");
    await person("northSteward"); await hat("northSteward", "steward", { unit: units.north });
    await person("committeeCoordinator"); await hat("committeeCoordinator", "coordinator", { committee: committees.true });
    // Who does not cover the member.
    await person("southSteward"); await hat("southSteward", "steward", { unit: units.south });
    await person("quietCommitteeCoordinator"); await hat("quietCommitteeCoordinator", "coordinator", { committee: committees.false });
    await person("southStewardNoStep", { step: false }); await hat("southStewardNoStep", "steward", { unit: units.south });
    // Only the second step is missing.
    await person("northStewardNoStep", { step: false }); await hat("northStewardNoStep", "steward", { unit: units.north });
    await person("chapterStewardNoStep", { step: false }); await hat("chapterStewardNoStep", "steward");
    await person("committeeCoordinatorNoStep", { step: false }); await hat("committeeCoordinatorNoStep", "coordinator", { committee: committees.true });
    // Two roles, one of them refused.
    await person("southBoth"); await hat("southBoth", "steward", { unit: units.south }); await hat("southBoth", "coordinator");
    await person("unitCoordinator"); await hat("unitCoordinator", "coordinator", { unit: units.south });
    // The coordinator of the member's own unit; they keep the case when the member leaves the chapter (#16048).
    await person("northCoordinator"); await hat("northCoordinator", "coordinator", { unit: units.north });
    await person("northCoordinatorNoStep", { step: false }); await hat("northCoordinatorNoStep", "coordinator", { unit: units.north });
    // The whole union.
    await person("unionCoordinator"); await unionHat("unionCoordinator", "coordinator");
    await person("unionCoordinatorNoStep", { step: false }); await unionHat("unionCoordinatorNoStep", "coordinator");
    const region = randomUUID();
    const { rows: [root] } = await db.query("select id from private.organization_groups where organization_id=$1 and parent_id is null", [org]);
    await db.query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values($1,$2,$3,'Fictional region','Region')", [org, region, root.id]);
    await db.query("update private.organization_groups set parent_id=$3 where organization_id=$1 and chapter_id=$2", [org, cedar, region]);
    await person("regionCoordinator", { chapter: birch }); await regionHat("regionCoordinator", region);
    await person("regionCoordinatorNoStep", { chapter: birch, step: false }); await regionHat("regionCoordinatorNoStep", region);
    // Another chapter: never on the list.
    await person("birchSteward", { chapter: birch }); await hat("birchSteward", "steward", { chapter: birch });
    await person("birchCoordinator", { chapter: birch }); await hat("birchCoordinator", "coordinator", { chapter: birch });
    // Somebody whose role is over but whose name the list still finds.
    await person("formerSteward"); await hat("formerSteward", "steward");
    await db.query("delete from public.member_role_chapters where user_id=$1", [users.formerSteward.id]);
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2) on conflict do nothing", [users.formerSteward.id, cedar]);
    theCase = randomUUID();
    await claims(users.member);
    await db.query("insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,articles,step,status,deadline) values($1,$2,$3,$4,$5,'Fictional matter','Other','Article 9','Step 1','active',current_date+3)",
      [theCase, users.member.id, org, cedar, `ASG-${theCase.slice(0, 8)}`]);
    await claims(null);
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); await db.query("release savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  const EXPECTED = {
    "chapterSteward as steward": null, "northSteward as steward": null, "committeeCoordinator as coordinator": null,
    "southSteward as steward": "not_covering", "quietCommitteeCoordinator as coordinator": "not_covering", "southStewardNoStep as steward": "not_covering",
    "northStewardNoStep as steward": "no_second_step", "chapterStewardNoStep as steward": "no_second_step", "committeeCoordinatorNoStep as coordinator": "no_second_step",
    "southBoth as steward": "not_covering", "southBoth as coordinator": null,
    "coordinator as coordinator": null, "unitCoordinator as coordinator": "not_covering",
    "northCoordinator as coordinator": null, "northCoordinatorNoStep as coordinator": "no_second_step",
    "formerSteward as steward": "role_ended",
  };
  // Seen by whoever covers the whole union; a chapter's coordinator is not shown them.
  const REGION = { "regionCoordinator as coordinator": null, "regionCoordinatorNoStep as coordinator": "no_second_step" };

  it("names for everybody on the list the reason the save would give, or none", async () => {
    expect(await reasons()).toEqual(EXPECTED);
    expect(await reasons("unionCoordinator")).toEqual({ ...EXPECTED, ...REGION });
  }, 60000);

  it("agrees with the save for every person and role, and a refused save changes nothing", async () => {
    expect(await compare()).toBe(2 * Object.keys(EXPECTED).length);
    expect(await compare("unionCoordinator")).toBe(2 * Object.keys({ ...EXPECTED, ...REGION }).length);
    const before = (await db.query("select steward_user_id,coordinator_user_id,assigned_at from public.member_cases where id=$1", [theCase])).rows;
    await claims(users.coordinator);
    await db.query("savepoint refused");
    await expect(db.query("select public.assign_member_case($1,$2,$3)", [theCase, users.southSteward.id, users.coordinator.id])).rejects.toMatchObject({ code: "23514", detail: "not_covering" });
    await db.query("rollback to savepoint refused");
    expect((await db.query("select steward_user_id,coordinator_user_id,assigned_at from public.member_cases where id=$1", [theCase])).rows).toEqual(before);
    // And an accepted one writes the person's name beside the id, as before.
    await db.query("select public.assign_member_case($1,$2,$3)", [theCase, users.northSteward.id, users.southBoth.id]);
    expect((await db.query("select steward_name,coordinator_name from public.member_cases where id=$1", [theCase])).rows)
      .toEqual([{ steward_name: "Fictional northSteward", coordinator_name: "Fictional southBoth" }]);
  }, 60000);

  it("names a missing second step only where it is all that is missing", async () => {
    // Without the requirement the same people are judged by their coverage alone.
    const needed = await reasons("unionCoordinator");
    await secondStep(false);
    const free = await reasons("unionCoordinator");
    expect(Object.keys(free)).toEqual(Object.keys(needed));
    for (const [who, reason] of Object.entries(needed)) expect(free[who], who).toBe(reason === "no_second_step" ? null : reason);
    await compare();
  }, 60000);

  it("gives the same names, in the same order, as the list before it", async () => {
    const earlier = rollback.match(/create or replace function public\.list_member_case_assignment_candidates[\s\S]*?\$function\$;/i)[0]
      .replace("public.list_member_case_assignment_candidates", "public.earlier_assignment_candidates");
    await db.query(earlier);
    await db.query("grant execute on function public.earlier_assignment_candidates(uuid) to authenticated");
    for (const who of ["coordinator", "unionCoordinator"]) {
      const before = await attempt(who, "select public.earlier_assignment_candidates($1) v", [theCase]);
      expect(before.v.length).toBeGreaterThan(10);
      expect((await list(who)).map(({ refusals: _refusals, ...row }) => row)).toEqual(before.v);
    }
  });

  const refusal = async (who, role = "steward") => (await db.query("select private.case_assignment_refusal($1,$2,$3,$4) v", [users[who].id, role, cedar, users.member.id])).rows[0].v;
  const leaveChapter = () => db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [users.member.id, cedar]);
  const leaveUnion = () => db.query("update public.organization_memberships set status='revoked',revoked_at=now() where organization_id=$1 and user_id=$2", [org, users.member.id]);

  it("leaves the case of a member who has left the chapter with those who cover all of it, and with the coordinator of their unit", async () => {
    await leaveChapter();
    // Their Steward and their committee end with the chapter. Whoever covers all of it stays, and the
    // coordinator of the unit they left, who still needs the second step.
    const left = { ...EXPECTED, "northSteward as steward": "not_covering", "committeeCoordinator as coordinator": "not_covering",
      "northStewardNoStep as steward": "not_covering", "committeeCoordinatorNoStep as coordinator": "not_covering" };
    expect(await reasons()).toEqual(left);
    expect(await compare()).toBe(2 * Object.keys(left).length);
    expect(await reasons("unionCoordinator")).toEqual({ ...left, ...REGION });
    await compare("unionCoordinator");
  }, 60000);

  it("says when the member has left the union, so that nobody can be chosen", async () => {
    await leaveChapter();
    await leaveUnion();
    for (const who of ["chapterSteward", "northSteward", "southSteward", "northStewardNoStep", "formerSteward"]) expect(await refusal(who), who).toBe("member_inactive");
    expect(await refusal("coordinator", "coordinator")).toBe("member_inactive");
    expect(await save("unionCoordinator", users.chapterSteward.id, "steward", true)).toMatchObject({ code: expect.stringMatching(/^(23514|P0002)$/) });
  });

  describe("somebody with the same role in two chapters", () => {
    // public.member_roles keeps one chapter for a person and role: here the other one.
    async function both(name, role, scope = {}, options = {}) {
      await person(name, { chapter: birch, ...options });
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users[name].id, cedar]);
      await hat(name, role, { chapter: birch });
      await hat(name, role, scope);
      expect((await db.query("select chapter_id from public.member_roles where user_id=$1 and role=$2", [users[name].id, role])).rows).toEqual([{ chapter_id: birch }]);
    }
    const TWO = { "twoSteward as steward": null, "twoCoordinator as coordinator": null, "twoSouthSteward as steward": "not_covering", "twoStewardNoStep as steward": "no_second_step" };
    const stewards = async () => {
      const { v, message } = await attempt("coordinator", "select public.list_case_steward_candidates($1,0,50) v", [theCase]);
      expect(message).toBeUndefined();
      return v.candidates.map(row => nameOf(row.userId)).sort();
    };
    const putBack = (role, name) => attemptAsOwner("select private.learning_undo_case_assignment('check',$1::jsonb) v", [JSON.stringify({
      target_id: theCase, organization_id: org, action_kind: "case_assign", before_image: { [`${role}_user_id`]: users[name].id } })]);
    // The undo is no API: the ledger's own function calls it, for the signed-in coordinator.
    async function attemptAsOwner(sql, args) {
      await db.query("savepoint door");
      try { await claims(users.coordinator); return { v: (await db.query(sql, args)).rows[0].v }; }
      catch (error) { return { code: error.code, message: error.message }; }
      finally { await db.query("rollback to savepoint door"); await db.query("release savepoint door"); }
    }
    beforeEach(async () => {
      await both("twoSteward", "steward");
      await both("twoCoordinator", "coordinator");
      await both("twoSouthSteward", "steward", { unit: units.south });
      await both("twoStewardNoStep", "steward", {}, { step: false });
    });

    it("is offered and accepted for a case of either", async () => {
      expect(await reasons()).toEqual({ ...EXPECTED, ...TWO });
      expect(await compare()).toBe(2 * Object.keys({ ...EXPECTED, ...TWO }).length);
      expect(await stewards()).toEqual(["chapterSteward", "northSteward", "twoSteward"]);
    }, 60000);

    it("can be put back by the undo in a learning period, and only whom the save accepts", async () => {
      for (const [role, name] of [["steward", "twoSteward"], ["steward", "northSteward"], ["coordinator", "twoCoordinator"], ["coordinator", "southBoth"]]) {
        expect(await putBack(role, name), name).toEqual({ v: null });
      }
      for (const [role, name] of [["steward", "twoSouthSteward"], ["steward", "twoStewardNoStep"], ["steward", "formerSteward"], ["steward", "birchSteward"], ["coordinator", "birchCoordinator"]]) {
        expect(await putBack(role, name), name).toEqual({ code: "42501", message: `the earlier ${role} can no longer be assigned to this case` });
      }
    });

    it("is no longer offered or accepted once the role in this chapter ends", async () => {
      await db.query("delete from private.chapter_role_scopes where chapter_id=$1 and user_id=any($2::uuid[])", [cedar, [users.twoSteward.id, users.twoCoordinator.id]]);
      await db.query("delete from public.member_role_chapters where chapter_id=$1 and user_id=any($2::uuid[])", [cedar, [users.twoSteward.id, users.twoCoordinator.id]]);
      const names = Object.keys(await reasons());
      expect(names).not.toContain("twoSteward as steward");
      expect(names).not.toContain("twoCoordinator as coordinator");
      expect(await save("coordinator", users.twoSteward.id, "steward", true)).toMatchObject({ code: "23514", detail: "role_ended" });
      expect(await stewards()).toEqual(["chapterSteward", "northSteward"]);
    });
  });

  it("answers nobody who may not assign the case, and never tells them about a second step", async () => {
    for (const [who, code] of [["member", "42501"], ["northSteward", "42501"], ["birchCoordinator", "P0002"], ["unitCoordinator", "P0002"]]) {
      const read = await attempt(who, "select public.list_member_case_assignment_candidates($1) v", [theCase]);
      expect(read.code, who).toMatch(code === "P0002" ? /^(P0002|42501)$/ : /^42501$/);
      expect(JSON.stringify(read), who).not.toMatch(/no_second_step|not_covering/);
      for (const scoped of [false, true]) {
        const write = await save(who, users.northStewardNoStep.id, "steward", scoped);
        expect(write.code, who).toMatch(/^(P0002|42501)$/);
        expect(JSON.stringify(write), who).not.toMatch(/no_second_step|not_covering/);
      }
    }
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect((await db.query("select pg_catalog.has_function_privilege($1,'private.case_assignment_refusal(uuid,text,text,uuid)','execute') v", [role])).rows).toEqual([{ v: false }]);
    }
  });

  // The save takes the whole union's coordinator when their role row names this chapter.
  it("names the missing second step of the whole union's coordinator, and only where the save would take them with it", async () => {
    for (const who of ["unionCoordinator", "unionCoordinatorNoStep"]) {
      expect(await refusal(who, "coordinator"), who).toBe("role_ended");
      await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'coordinator',$2)", [users[who].id, cedar]);
      await db.query("delete from public.member_role_chapters where user_id=$1", [users[who].id]);
    }
    expect(await refusal("unionCoordinator", "coordinator")).toBeNull();
    expect(await refusal("unionCoordinatorNoStep", "coordinator")).toBe("no_second_step");
    await secondStep(false);
    expect(await refusal("unionCoordinatorNoStep", "coordinator")).toBeNull();
  });

  it("says nothing about somebody of another chapter or role than that they do not hold it here", async () => {
    for (const [who, role] of [["birchSteward", "steward"], ["birchCoordinator", "coordinator"], ["member", "steward"], ["northStewardNoStep", "coordinator"], ["unionCoordinator", "coordinator"], ["unionCoordinatorNoStep", "coordinator"], ["northSteward", "admin"]]) {
      expect((await db.query("select private.case_assignment_refusal($1,$2,$3,$4) v", [users[who].id, role, cedar, users.member.id])).rows[0].v, who).toBe("role_ended");
    }
    expect(await save("coordinator", users.birchSteward.id, "steward", true)).toMatchObject({ code: "23514", detail: "role_ended" });
  });

  describe("a reminder for a deadline the whole union's coordinator set (#15900)", () => {
    const reminded = async who => (await db.query("select private.casework_reminder_owner_can_read($1,$2) v", [users[who].id, theCase])).rows[0].v;
    const opens = async who => {
      await claims(users[who]);
      const { rows: [{ v }] } = await db.query("select private.casework_staff_can_access($1) v", [theCase]);
      await claims(null);
      return v;
    };
    async function reminders(who, sweeps = 2) {
      await db.query("savepoint reminder");
      await db.query("insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,reminder_at,created_by) values($1,$2,$3,'filing','Fictional deadline',now()+interval '1 day',now()-interval '1 minute',$4)", [theCase, org, cedar, users[who].id]);
      for (let sweep = 0; sweep < sweeps; sweep += 1) await db.query("select private.casework_sweep_deadline_reminders()");
      const { rows } = await db.query("select 1 from public.member_notifications where user_id=$1 and copy_key='casework.deadline.reminder'", [users[who].id]);
      await db.query("rollback to savepoint reminder"); await db.query("release savepoint reminder");
      return rows.length;
    }
    it("arrives once, as a chapter coordinator's does", async () => {
      expect(await opens("unionCoordinator")).toBe(true);
      expect(await reminders("unionCoordinator")).toBe(1);
      expect(await reminders("coordinator")).toBe(1);
    });

    it("follows whether they can open the case", async () => {
      const agree = async (who, expected) => { expect(await opens(who), who).toBe(expected); expect(await reminded(who), who).toBe(expected); expect(await reminders(who), who).toBe(expected ? 1 : 0); };
      await agree("unionCoordinator", true);
      await agree("unionCoordinatorNoStep", false);
      await agree("birchCoordinator", false);
      await db.query("savepoint restricted");
      await claims(users.coordinator);
      await db.query("update public.member_cases set is_restricted=true,restriction_reason='Fictional reason',restricted_by=$2,restricted_at=now() where id=$1", [theCase, users.coordinator.id]);
      await claims(null);
      await agree("unionCoordinator", false);
      await db.query("rollback to savepoint restricted");
      await db.query("delete from public.organization_role_grants where user_id=$1", [users.unionCoordinator.id]);
      await agree("unionCoordinator", false);
    });

    it("goes on for a member who has left the chapter, and as the case itself does once they left the union", async () => {
      await leaveChapter();
      for (const who of ["unionCoordinator", "coordinator"]) {
        expect(await opens(who), who).toBe(true); expect(await reminded(who), who).toBe(true); expect(await reminders(who), who).toBe(1);
      }
      await leaveUnion();
      for (const who of ["unionCoordinator", "coordinator", "unionCoordinatorNoStep"]) expect(await reminded(who), who).toBe(await opens(who));
    });

    it("stops when they leave the union", async () => {
      await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where organization_id=$1 and user_id=$2", [org, users.unionCoordinator.id]);
      expect(await reminded("unionCoordinator")).toBe(false);
      expect(await reminders("unionCoordinator")).toBe(0);
    });
  });

  // A Case queue lists the open chapter. Nobody may be sent to a list that does not hold the case.
  describe("whom an assignment tells, against the lists they really have", () => {
    const join = (name, chapter) => db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users[name].id, chapter]);
    const share = (name) => db.query("insert into public.casework_access_grants(case_id,organization_id,chapter_id,grantee_user_id,granted_by,reason) values($1,$2,$3,$4,$5,'Fictional reason')", [theCase, org, cedar, users[name].id, users.coordinator.id]);
    const notices = async (name) => (await db.query("select copy_key, title from public.member_notifications where user_id=$1 and kind='cases'", [users[name].id])).rows.map((row) => row.copy_key);
    const listed = async (name, role) => {
      const answer = await attempt(name, role === "steward"
        ? "select count(*)::int v from public.member_cases where id=$1 and steward_user_id=(select auth.uid())"
        : "select count(*)::int v from public.list_coordinator_cases('all',null,null,200) queue where queue.id=$1", [theCase]);
      return answer.v === 1;
    };
    const openChapter = async (name, chapter) => {
      await db.query("savepoint opening");
      try { await claims(users[name]); await db.query("select public.switch_my_chapter($1)", [chapter]); return true; }
      catch { await db.query("rollback to savepoint opening"); return false; }
      finally { await claims(null); }
    };
    // Saves for real, and reads what the person was told and where the case then stands for them.
    async function give(name, role, by = "unionCoordinator") {
      await db.query("savepoint giving");
      try {
        await claims(users[by]);
        const { rows: [{ v }] } = await db.query("select public.assign_member_case($1,$2,$3) v", [theCase, role === "steward" ? users[name].id : LEAVE, role === "coordinator" ? users[name].id : LEAVE]);
        await claims(null);
        const now = await listed(name, role);
        const opened = await openChapter(name, cedar);
        return { answer: v[role], notices: await notices(name), now, later: opened && await listed(name, role) };
      } finally { await db.query("rollback to savepoint giving"); await db.query("release savepoint giving"); }
    }
    const HERE = (role) => ({ answer: "told", notices: [`case.${role}.assigned`], now: true, later: true });
    const ELSEWHERE = (role) => ({ answer: "told", notices: [`case.${role}.assigned.other_chapter`], now: false, later: true });
    // No list shows it: never silence, and never the way to a list.
    const NOWHERE = { answer: "told", notices: ["case.coordinator.assigned.unlisted"], now: false, later: false };

    it("sends a person of the case's chapter to their list, which holds the case", async () => {
      expect(await give("chapterSteward", "steward")).toEqual(HERE("steward"));
      expect(await give("coordinator", "coordinator")).toEqual(HERE("coordinator"));
    });

    it("tells a coordinator of two chapters who has the other one open to open this one", async () => {
      await person("twoCoordinator", { chapter: birch }); await join("twoCoordinator", cedar);
      await hat("twoCoordinator", "coordinator", { chapter: birch }); await hat("twoCoordinator", "coordinator");
      expect(await give("twoCoordinator", "coordinator")).toEqual(ELSEWHERE("coordinator"));
      // Shared with them, it stands on the queue of either chapter.
      await share("twoCoordinator");
      expect(await give("twoCoordinator", "coordinator")).toEqual(HERE("coordinator"));
    });

    it("tells a Steward by whether the chapter they have open is one where they are a Steward", async () => {
      await person("twoSteward", { chapter: birch }); await join("twoSteward", cedar);
      await hat("twoSteward", "steward", { chapter: birch }); await hat("twoSteward", "steward");
      expect(await give("twoSteward", "steward")).toEqual(HERE("steward"));
      await person("visitingSteward", { chapter: birch }); await join("visitingSteward", cedar);
      await hat("visitingSteward", "steward");
      expect(await give("visitingSteward", "steward")).toEqual(ELSEWHERE("steward"));
    });

    it("tells a coordinator who belongs to no chapter that lists the case to ask the person who assigned it", async () => {
      // The save accepts them: their region holds the chapter. They are no member of it.
      expect(await give("regionCoordinator", "coordinator")).toEqual(NOWHERE);
      // Shared with them, it stands on the queue of the chapter they have open.
      await db.query("savepoint shared");
      await share("regionCoordinator");
      expect(await give("regionCoordinator", "coordinator")).toEqual({ ...HERE("coordinator"), later: false });
      await db.query("rollback to savepoint shared");
      // As a plain member there they can open the chapter, but have no Case queue in it.
      await join("regionCoordinator", cedar);
      expect(await give("regionCoordinator", "coordinator")).toEqual(NOWHERE);
      await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'coordinator',$2)", [users.regionCoordinator.id, cedar]);
      expect(await give("regionCoordinator", "coordinator")).toEqual(ELSEWHERE("coordinator"));
    });

    it("says of several cases at once that one shows only in its own chapter", async () => {
      await person("twoCoordinator", { chapter: birch }); await join("twoCoordinator", cedar);
      await hat("twoCoordinator", "coordinator", { chapter: birch }); await hat("twoCoordinator", "coordinator");
      await person("birchMember", { chapter: birch });
      const other = randomUUID(), third = randomUUID();
      for (const id of [other, third]) {
        await db.query("insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,articles,step,status,coordinator_user_id) values($1,$2,$3,$4,$5,'Fictional matter','Other','Article 9','Step 1','active',$6)",
          [id, users.birchMember.id, org, birch, `ASG-${id.slice(0, 8)}`, users.twoCoordinator.id]);
      }
      await db.query("update public.member_cases set coordinator_user_id=$2 where id=$1", [theCase, users.twoCoordinator.id]);
      const tell = async (cases) => {
        await db.query("savepoint telling");
        await claims(users.coordinator);
        const { rows: [{ v }] } = await db.query("select private.notify_case_assignments($1::jsonb) v", [JSON.stringify(cases.map((caseId) => ({ caseId, before: {}, after: { coordinatorUserId: users.twoCoordinator.id } })))]);
        await claims(null);
        const sent = await notices("twoCoordinator");
        await db.query("rollback to savepoint telling");
        return [v.coordinator, sent];
      };
      expect(await tell([other, third])).toEqual(["told", ["case.coordinator.several"]]);
      expect(await tell([other, theCase])).toEqual(["told", ["case.coordinator.several.other_chapter"]]);
      expect(await tell([theCase])).toEqual(["told", ["case.coordinator.assigned.other_chapter"]]);
      // One of them on no list at all.
      await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [users.twoCoordinator.id, cedar]);
      await db.query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id) select organization_id,$1,'coordinator',group_id,chapter_id from private.organization_group_steward_roots where user_id=$2", [users.twoCoordinator.id, users.regionCoordinator.id]);
      expect(await tell([other, theCase])).toEqual(["told", ["case.coordinator.several.unlisted"]]);
    });

    it("sends the whole union's coordinator no deadline of a case they can get to in no chapter, except their own", async () => {
      const reminded = async () => (await db.query("select private.casework_reminder_owner_can_read($1,$2) v", [users.farUnionCoordinator.id, theCase])).rows[0].v;
      await person("farUnionCoordinator", { chapter: birch }); await unionHat("farUnionCoordinator", "coordinator");
      expect(await reminded()).toBe(false);
      await db.query("savepoint own");
      await db.query("insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,created_by) values($1,$2,$3,'filing','Fictional deadline',now()+interval '1 day',$4)", [theCase, org, cedar, users.farUnionCoordinator.id]);
      expect(await reminded()).toBe(true);
      await db.query("rollback to savepoint own");
      await db.query("insert into public.casework_reminders(case_id,organization_id,chapter_id,owner_user_id,title,remind_at) values($1,$2,$3,$4,'Fictional reminder',now()+interval '1 day')", [theCase, org, cedar, users.farUnionCoordinator.id]);
      expect(await reminded()).toBe(true);
      await db.query("rollback to savepoint own");
      await join("farUnionCoordinator", cedar);
      expect(await reminded()).toBe(true);
    });

    it("keeps the check to the database", async () => {
      for (const role of ["anon", "authenticated", "service_role"]) {
        expect((await db.query("select pg_catalog.has_function_privilege($1,'private.case_on_own_list(uuid,text,public.member_cases)','execute') v", [role])).rows).toEqual([{ v: false }]);
      }
    });
  });

  it("leaves the account lifecycle review complete", async () => {
    expect((await db.query("select * from private.account_lifecycle_referential_action_trigger_issues()")).rows).toEqual([]);
  });
});

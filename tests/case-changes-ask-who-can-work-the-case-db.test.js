// @vitest-environment node
//
// An earlier access fix.
// An organization's Advisor, Admin and President read a case's details and
// history through private.casework_staff_can_access. The same rule guarded most
// changes to a case. This proves, for every such change and for an ordinary, a
// restricted and a hidden-identity case: these three are refused as for a case
// that does not exist and nothing is written, while its Steward and its
// Grievance coordinator change it as before, and reading stays as it was.
// Every person is fictional and every write rolls back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const FRAGMENT = "case_words_and_changes_ask_who_can_open_the_case";
const NAME = findMigrationName(FRAGMENT);
const rollbackSql = readFileSync(new URL(`../supabase/rollback/${NAME}`, import.meta.url), "utf8");
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");

// Every change: its call, on the ids the fixture made for that case.
const CHANGES = {
  casework_rename_case: ["$1,'A clearer title','clearer_title'", (c) => [c.id]],
  casework_advance_step: ["$1,'Intake','Second meeting','Proof outcome',$2", (c) => [c.id, randomUUID()]],
  casework_bulk_update_cases: ["array[$1::uuid],'active','resolved',null,$2", (c) => [c.id, randomUUID()]],
  casework_apply_macro: ["$2,array[$1::uuid],$3", (c, w) => [c.id, w.macro, randomUUID()]],
  casework_create_alert: ["$1,'deadline','info','Proof alert'", (c) => [c.id]],
  casework_acknowledge_alert: ["$1,'Proof note'", (c) => [c.alert]],
  casework_create_deadline: ["$1,'filing','Proof filing',now()+interval '5 days'", (c) => [c.id]],
  casework_set_deadline_status: ["$1,'met'", (c) => [c.deadline]],
  casework_request_deadline_extension: ["$1,now()+interval '30 days','Waiting on proof records',$2", (c) => [c.deadline, randomUUID()]],
  casework_decide_deadline_extension: ["$1,'approved',null", (c) => [c.extension]],
  casework_score_case: [`$1,'{"facts":3,"documentation":3,"timeliness":3,"contract_support":3,"witnesses":2}'::jsonb,$2`, (c) => [c.id, randomUUID()]],
  casework_set_checklist_item: ["$1,true", (c) => [c.item]],
  casework_link_cases: ["$1,$2,'related',null", (c, w) => [c.id, w.cases.ordinary === c ? w.cases.hidden.id : w.cases.ordinary.id]],
  casework_log_management_behavior: ["$1,'Proof manager',null,null,now(),$2,'The manager denied a representation request.'", (c, w) => [c.id, w.category]],
  casework_add_management_addendum: ["$1,'Proof correction'", (c) => [c.entry]],
  casework_flag_retaliation_incident: ["$1,current_date - 2,null,'other'", (c) => [c.id]],
  casework_review_retaliation_flag: ["$1,'dismissed','Scheduled before the grievance'", (c) => [c.flag]],
  casework_log_information_request: ["$1,'Proof schedules',current_date - 1,current_date + 5", (c) => [c.id]],
  casework_record_information_response: ["$1,current_date - 1,'Proof answer'", (c) => [c.request]],
  casework_withdraw_information_request: ["$1", (c) => [c.request]],
  casework_record_case_export: ["array[$1::uuid],'selection'", (c) => [c.id]],
  casework_sync_case_filing_deadlines: ["$1", (c) => [c.id]],
};
const OFFICERS = ["advisor", "admin", "vp"];
const KINDS = ["ordinary", "restricted", "hidden"];
const TABLES = ["member_cases", "casework_deadlines", "casework_deadline_extensions", "casework_alerts", "casework_alert_acknowledgements",
  "casework_step_transitions", "casework_strength_analyses", "casework_checklist_items", "casework_entity_links", "casework_management_entries",
  "casework_management_addenda", "casework_management_people", "casework_retaliation_flags", "casework_information_requests", "casework_audit_events"];

describe("the migration file", () => {
  const sql = loadMigrationSql(FRAGMENT);
  it("passes the hosted transaction parser, both ways, and keeps the helper from every client", () => {
    expect(sourceTransactionProblem(sql)).toBeNull();
    expect(sourceTransactionProblem(rollbackSql)).toBeNull();
    expect(sql).toContain("revoke all on function private.casework_staff_can_change(uuid) from public, anon, authenticated, service_role;");
  });
  it("covers every change proven below, and none of them asks the reading rule any more", () => {
    // The same file also carries #16131; a change is a function that asks this rule.
    const changes = [...sql.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\([\s\S]*?\$function\$;/gu)]
      .filter(([text]) => text.includes("private.casework_staff_can_change("));
    expect(changes.map(([, name]) => name).sort()).toEqual(Object.keys(CHANGES).sort());
    for (const [text, name] of changes) expect(text, name).not.toContain("private.casework_staff_can_access(");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("changes to a case ask who can work it", () => {
  let client;
  const w = { org: randomUUID(), cases: {}, category: null, macro: null };
  const chapter = `case-changes-${w.org.slice(0, 8)}`;
  const other = `${chapter}-other`;
  const people = {};

  async function person(label, roles = [], { chapterRole = null, at = chapter } = {}) {
    const user = randomUUID();
    const session = randomUUID();
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, `${user}@example.invalid`]);
    await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
    await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic factor','totp','verified',now(),now())", [randomUUID(), user]);
    if (!people.owner) {
      await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [w.org, chapter, user]);
      for (const [name, order] of [[chapter, 9944], [other, 9945]]) {
        await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,$3)", [name, w.org, order]);
      }
    }
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [w.org, user]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, at]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, at]);
    for (const role of roles) {
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [w.org, user, role]);
    }
    if (chapterRole) {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [user, chapterRole, at]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [user, chapterRole, at]);
    }
    people[label] = { id: user, session };
  }
  const claim = (who) => client.query("select set_config('request.jwt.claims',$1,true)",
    [JSON.stringify({ role: "authenticated", sub: who.id, session_id: who.session, aal: "aal2" })]);
  async function kept(label, sql, params = []) {
    await claim(people[label]);
    await client.query("set local role authenticated");
    const { rows } = await client.query(sql, params);
    await client.query("reset role");
    return rows;
  }
  const counts = async () => {
    const all = TABLES.map((table) => `select '${table}' t, coalesce(md5(string_agg(x::text, '|' order by x::text)),'') h from public.${table} x where organization_id=$1`).join(" union all ");
    return (await client.query(all, [w.org])).rows;
  };
  // One attempt under its own savepoint, always undone: the refusal, or null.
  async function attempt(label, change, kind) {
    const [args, params] = CHANGES[change];
    await client.query("savepoint attempt");
    const before = await counts();
    await client.query("savepoint call");
    let error = null;
    try {
      await kept(label, `select public.${change}(${args})`, params(w.cases[kind], w));
    } catch (caught) {
      error = { code: caught.code, message: caught.message };
      await client.query("rollback to savepoint call");
    }
    const same = JSON.stringify(await counts()) === JSON.stringify(before);
    await client.query("rollback to savepoint attempt");
    return { error, same };
  }
  const may = async (label, kind) => {
    await claim(people[label]);
    const { rows } = await client.query("select private.casework_staff_can_access($1) reads, private.casework_staff_can_change($1) changes", [w.cases[kind].id]);
    return rows[0];
  };

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "case-changes-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '180s'");
    await client.query("set local lock_timeout = '15s'");
    await person("owner");
    await client.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [w.org]);
    await person("steward", ["steward"]);
    await person("otherSteward", [], { chapterRole: "steward" });
    await person("coordinator", ["coordinator"]);
    await person("covering", [], { chapterRole: "coordinator" });
    await person("elsewhere", [], { chapterRole: "coordinator", at: other });
    for (const role of OFFICERS) await person(role, [role]);
    await person("adminCoordinator", ["admin", "coordinator"]);
    for (const [n, kind] of KINDS.entries()) {
      const id = randomUUID();
      w.cases[kind] = { id };
      await client.query(
        `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,coordinator_user_id,step,status,is_restricted,restriction_reason,restricted_at,restricted_by)
         values($1,$2,$3,'Proof case','Discipline',$4,$5,$6,$7,'Intake','active',$8,case when $8 then 'Proof restriction' end,case when $8 then now() end,case when $8 then $7::uuid end)`,
        [id, people.owner.id, `CHANGE-${n}`, w.org, chapter, people.steward.id, people.coordinator.id, kind === "restricted"]);
    }
    await client.query("insert into private.case_identity_privacy(case_id) values($1)", [w.cases.hidden.id]);
    for (const key of ["features.casework.ulp_deadline"]) {
      await client.query(
        `insert into public.organization_setting_values(organization_id,setting_key,value,updated_by) values($1,$2,'true'::jsonb,$3)
         on conflict (organization_id, setting_key) do update set value = excluded.value`, [w.org, key, people.admin.id]);
    }
    await migrateLegacyStewardFixtures(client);
    w.category = (await client.query("select (private.organization_setting_text_list($1,'lists.casework.management_behavior_categories'))[1] v", [w.org])).rows[0].v;
    w.macro = (await kept("adminCoordinator", `select public.casework_save_macro(null,null,'Proof macro','[{"kind":"add_alert","alertKind":"deadline","severity":"info","message":"Proof macro alert"}]'::jsonb,true) v`))[0].v.id;
    // What the changes work on, made by the case's own Grievance coordinator.
    for (const kind of KINDS) {
      const c = w.cases[kind];
      const one = async (sql, params) => (await kept("coordinator", sql, params))[0].v;
      c.alert = await one("select (public.casework_create_alert($1,'deadline','info','Standing alert')).id v", [c.id]);
      c.deadline = await one("select (public.casework_create_deadline($1,'filing','Standing filing',now()+interval '9 days')).id v", [c.id]);
      c.extension = await one("select (public.casework_request_deadline_extension($1,now()+interval '20 days','Standing request',gen_random_uuid())).id v", [c.deadline]);
      c.entry = await one("select (public.casework_log_management_behavior($1,'Standing manager',null,null,now(),$2,'A standing entry about a meeting.')).id v", [c.id, w.category]);
      c.flag = (await one("select public.casework_flag_retaliation_incident($1,current_date - 9,null,'other') v", [c.id])).id;
      c.request = (await one("select public.casework_log_information_request($1,'Standing records',current_date - 3,current_date + 9) v", [c.id])).id;
      const list = randomUUID();
      c.item = randomUUID();
      await client.query("insert into public.casework_checklists(id,case_id,organization_id,chapter_id,step,title,created_by) values($1,$2,$3,$4,'Intake','Proof list',$5)", [list, c.id, w.org, chapter, people.coordinator.id]);
      await client.query("insert into public.casework_checklist_items(id,checklist_id,organization_id,label,position,required) values($1,$2,$3,'Proof item',1,false)", [c.item, list, w.org]);
    }
  }, 240000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("the fixture made everything the changes work on", () => {
    for (const kind of KINDS) for (const key of ["alert", "deadline", "extension", "entry", "flag", "request", "item"]) expect(w.cases[kind][key], `${kind} ${key}`).toMatch(/^[0-9a-f-]{36}$/u);
    expect(w.macro).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it.each([
    // person, [ordinary, restricted, hidden]: may read / may change
    ["steward", ["both", "both", "both"]],
    ["coordinator", ["both", "both", "both"]],
    ["covering", ["both", "none", "none"]],
    ["adminCoordinator", ["both", "both", "both"]],
    ["otherSteward", ["none", "none", "none"]],
    ["elsewhere", ["none", "none", "none"]],
    ["advisor", ["reads", "none", "reads"]],
    ["admin", ["reads", "reads", "reads"]],
    ["vp", ["reads", "reads", "reads"]],
    ["owner", ["none", "none", "none"]],
  ])("%s: who reads stays as it was, and only who can work the case may change it", async (label, expected) => {
    const seen = [];
    for (const kind of KINDS) {
      const { reads, changes } = await may(label, kind);
      expect(changes && !reads).toBe(false);
      seen.push(reads && changes ? "both" : reads ? "reads" : "none");
    }
    expect(seen).toEqual(expected);
  });

  it.each(Object.keys(CHANGES))("%s: refused for an Advisor, Admin and President, and nothing is written", async (change) => {
    for (const label of OFFICERS) {
      for (const kind of KINDS) {
        const { error, same } = await attempt(label, change, kind);
        expect(error, `${label} ${kind}`).toMatchObject({ code: "P0002" });
        expect(same, `${label} ${kind}`).toBe(true);
      }
    }
  }, 120000);

  it.each(Object.keys(CHANGES))("%s: the case's Grievance coordinator and Steward change it as before", async (change) => {
    for (const label of ["coordinator", "steward"]) {
      // A case macro belongs to the Grievance coordinator.
      if (change === "casework_apply_macro" && label === "steward") continue;
      for (const kind of KINDS) {
        const { error, same } = await attempt(label, change, kind);
        if (change === "casework_sync_case_filing_deadlines") {
          // Past the rule; the wage claim deadlines are held.
          expect(error, `${label} ${kind}`).toMatchObject({ code: "55000" });
        } else {
          expect(error, `${label} ${kind}`).toBeNull();
          expect(same, `${label} ${kind}`).toBe(false);
        }
      }
    }
  }, 120000);

  it("an Admin and a President still restrict a case (#15200), an Advisor does not", async () => {
    for (const [label, code] of [["admin", null], ["vp", null], ["advisor", "42501"]]) {
      await client.query("savepoint restrict");
      let got = null;
      try { await kept(label, "select public.casework_set_restriction($1,true,'Witness statements are sensitive')", [w.cases.ordinary.id]); } catch (error) { got = error.code; }
      await client.query("rollback to savepoint restrict");
      expect(got, label).toBe(code);
    }
  });

  it("the coordinator of the unit the member left still works the running case, the coordinator of another unit does not", async () => {
    // #16048: a running case stays with the coordinator of the unit its member left.
    await client.query("savepoint left_unit");
    const units = { formerUnit: randomUUID(), otherUnit: randomUUID() };
    for (const [label, unit] of Object.entries(units)) {
      await person(label, [], { chapterRole: "coordinator" });
      await client.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,$4)", [unit, w.org, chapter, `Fictional ${label}`]);
      await client.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'coordinator',$3)", [people[label].id, chapter, unit]);
    }
    await client.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [units.formerUnit, chapter, people.owner.id]);
    await client.query("set local session_replication_role = replica");
    await client.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [people.owner.id, chapter]);
    await client.query("set local session_replication_role = origin");
    expect(await may("formerUnit", "ordinary")).toEqual({ reads: true, changes: true });
    expect(await may("otherUnit", "ordinary")).toEqual({ reads: false, changes: false });
    for (const change of ["casework_create_alert", "casework_create_deadline", "casework_rename_case"]) {
      expect((await attempt("formerUnit", change, "ordinary")).error, change).toBeNull();
      expect(await attempt("otherUnit", change, "ordinary"), change).toMatchObject({ error: { code: "P0002" }, same: true });
    }
    await client.query("rollback to savepoint left_unit");
  });

  it("the case's own member still asks for more time on a deadline", async () => {
    const { error } = await attempt("owner", "casework_request_deadline_extension", "ordinary");
    expect(error).toBeNull();
  });

  it("the rollback gives the former answers back, and the migration applies again on top of it", async () => {
    // The undo checks every function of this file, both parts. A later file that replaces one keeps it from running;
    // one that only calls them does not. A refusal without such a file is a fault.
    const installs = [...new Set([...loadMigrationSql(FRAGMENT).matchAll(/^create (?:or replace )?function ((?:public|private)\.\w+)\(/gimu)].map(([, name]) => name))];
    expect(installs.length).toBeGreaterThan(40);
    // Files that name one of these functions, not one reported only for a schema-wide statement.
    const later = laterMigrationsNaming(NAME, installs).filter(({ hits }) => installs.some((name) => hits.includes(name)));
    await client.query("savepoint undo");
    const refused = await client.query(inTransaction(rollbackSql)).then(() => null, (error) => error);
    if (refused) {
      expect({ code: refused.code, later: later.length > 0 }, refused.message).toEqual({ code: "55000", later: true });
      await client.query("rollback to savepoint undo");
      return;
    }
    for (const label of OFFICERS) expect((await attempt(label, "casework_rename_case", "ordinary")).error, label).toBeNull();
    await client.query(inTransaction(loadMigrationSql(FRAGMENT)));
    for (const label of OFFICERS) expect((await attempt(label, "casework_rename_case", "ordinary")).error, label).toMatchObject({ code: "P0002" });
    await client.query("rollback to savepoint undo");
  }, 120000);
});

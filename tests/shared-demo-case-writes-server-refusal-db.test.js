// @vitest-environment node
//
// #14734:
// Every SAMPLE visitor shares six persona accounts. #14636 keeps the website's
// desks from sending a shared persona's case writes; this proves the database
// refuses them too: every case table a staff case write changes refuses a
// shared persona's write to another member's case with 42501 and hint
// shared-demo-practice-only, the case routines refuse with it, an ordinary
// steward and a member persona's own case are unchanged, a shared persona's
// case entry is answered as recorded and kept out of the database, and the
// seeded cases still read. #14894 lines 4 and 5: a link's target case is
// judged too, and the child tables are proved on real parent rows.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const FRAGMENT = "shared_demo_case_writes_server_refusal";
const sql = stripComments(loadMigrationSql(FRAGMENT));
const flat = sql.replace(/\s+/g, " ");
const followUp = stripComments(loadMigrationSql("regional_org_lookup_and_shared_demo_link_target_guard")).replace(/\s+/g, " ");

// Each guarded table, and the columns that name its case: a case_id column, or
// the parent row a child names (alert, checklist, deadline).
const DIRECT = [
  ["member_case_updates", []], ["member_case_contacts", []], ["member_case_outcomes", []],
  ["casework_step_transitions", ["organization_id", "chapter_id"]], ["casework_deadlines", ["organization_id", "chapter_id"]],
  ["casework_alerts", ["organization_id", "chapter_id"]], ["casework_reminders", ["organization_id", "chapter_id"]],
  ["casework_checklists", ["organization_id", "chapter_id"]], ["casework_access_grants", ["organization_id", "chapter_id"]],
  ["casework_retaliation_flags", ["organization_id", "chapter_id"]], ["casework_strength_analyses", ["organization_id", "chapter_id"]],
  // #14917: the other per-case staff tools.
  ["casework_management_entries", ["organization_id", "chapter_id"]], ["member_vp_case_reviews", ["chapter_id"]],
  ["casework_retaliation_reports", ["organization_id", "chapter_id"]], ["casework_intake_drafts", ["organization_id", "chapter_id"]],
];
const VIA = [["casework_alert_acknowledgements", "alert_id"], ["casework_checklist_items", "checklist_id"], ["casework_deadline_extensions", "deadline_id"],
  ["casework_management_addenda", "entry_id"]];
// A case link names its case in source_case_id; these staff tools have no case of their own.
const LINKED = [["casework_entity_links", "source_case_id"]];
const NO_CASE = ["casework_management_people", "casework_retaliation_patterns", "casework_retaliation_pattern_notes", "casework_retaliation_pattern_reports"];
const TABLES = ["member_cases", ...DIRECT.map(([table]) => table), ...VIA.map(([table]) => table), ...LINKED.map(([table]) => table), ...NO_CASE];

describe("shared demo case write refusal migration", () => {
  it("guards every case table with one origin trigger that runs right after the case-graph lock", () => {
    for (const table of TABLES) {
      expect(flat, table).toContain(`create trigger a01_guard_shared_demo_case_write before insert or update or delete on public.${table} for each row execute function private.guard_shared_demo_case_write();`);
    }
    expect(flat.match(/create trigger a01_guard_shared_demo_case_write/g)).toHaveLength(TABLES.length);
    expect(flat).toContain("raise exception 'shared demo case writes are practice only' using errcode = '42501', hint = 'shared-demo-practice-only';");
    expect(flat).toContain("coalesce(pg_catalog.current_setting('union_ground.shared_demo_persona_maintenance', true), '') = 'on'");
    expect(flat).toContain("if case_owner is not null and case_owner = actor then");
  });

  it("answers a shared persona's case entry as recorded behind the reviewed predecessor", () => {
    expect(flat).toContain("raise exception 'unreviewed predecessor: public.record_member_access_event(uuid,uuid,text,text,text)'");
    expect(flat).toContain("if p_entity_type = 'case' and private.is_shared_demo_persona_user(caller) then return pg_catalog.jsonb_build_object('ok', true, 'id', null, 'organizationId', org, 'practice', true); end if;");
    expect(flat).toContain("private.account_lifecycle_referential_action_trigger_issues()");
  });

  it("judges a case link's target case, before and after an update, behind the reviewed predecessor (#14894)", () => {
    expect(followUp).toContain("raise exception 'unreviewed predecessor: private.guard_shared_demo_case_write()'");
    expect(followUp).toContain("if tg_table_name = 'casework_entity_links' and exists (");
    expect(followUp).toContain("(case when tg_op = 'UPDATE' then pg_catalog.to_jsonb(new) ->> 'target_case_id' end)) named(case_id)");
    expect(followUp).toContain("where named.case_id is not null and c.user_id is distinct from actor ) then case_owner := null;");
    // The guard is replaced in place: its triggers and comment stay as 20261218232000 made them.
    expect(followUp).not.toContain("create trigger");
    expect(followUp).toContain("where kind = 'function' and schema_name = 'private' and table_name = '' and object_name = 'guard_shared_demo_case_write()'");
    expect(followUp).toContain("if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then");
    expect(followUp).toContain("if case_owner is not null and case_owner = actor then");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("shared demo case writes on a disposable database", () => {
  let client;
  const id = Object.fromEntries(["org", "owner", "ownerCase", "ownCase", "ownCase2"].map((key) => [key, randomUUID()]));
  const chapter = `sd-case-${id.org.slice(0, 8)}`;
  const people = {};
  // A real parent row on each seeded case for every child table (#14894 line 5).
  const parents = { [id.ownerCase]: {}, [id.ownCase]: {} };

  async function person(label, email, { maintenance = false } = {}) {
    const user = randomUUID();
    const session = randomUUID();
    await client.query("savepoint person_seed");
    if (maintenance) await client.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, email ?? `${user}-${label}@example.invalid`]);
    await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
    await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic factor','totp','verified',now(),now())", [randomUUID(), user]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [id.org, user]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapter]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapter]);
    await client.query("set local union_ground.shared_demo_persona_maintenance = 'off'");
    await client.query("release savepoint person_seed");
    return { id: user, session, label };
  }
  const orgGrant = (who, role) => client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [id.org, who.id, role]);
  const claims = (who) => client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "authenticated", sub: who.id, session_id: who.session, aal: "aal2" })]);

  // One statement under a person's claims, rolled back. asRole runs it as the
  // authenticated role (row security applies, as from the API); otherwise as
  // the owner, so each table's trigger is reached whatever its policies say.
  async function attempt(who, text, values = [], { asRole = false } = {}) {
    await client.query("savepoint attempt");
    try {
      await claims(who);
      if (asRole) await client.query("set local role authenticated");
      const { rows } = await client.query(text, values);
      await client.query("reset role");
      await client.query("rollback to savepoint attempt");
      return { ok: true, rows };
    } catch (error) {
      await client.query("rollback to savepoint attempt");
      return { ok: false, code: error.code, hint: error.hint, message: error.message };
    } finally {
      await client.query("release savepoint attempt");
    }
  }
  const practiceOnly = (result, label) => expect(result, `${label}: ${JSON.stringify(result)}`).toMatchObject({ ok: false, code: "42501", hint: "shared-demo-practice-only" });
  const notGuarded = (result, label) => expect(result.ok || result.hint !== "shared-demo-practice-only", `${label}: ${JSON.stringify(result)}`).toBe(true);

  // A minimal row naming the case: the guard runs before NOT NULL, so a row it
  // passes fails later on the columns left out, and a row it refuses never gets there.
  function minimalInsert(table, caseId) {
    if (table === "member_cases") {
      return ["insert into public.member_cases(id,user_id,organization_id,chapter_id) values($1,$2,$3,$4)", [randomUUID(), caseId, id.org, chapter]];
    }
    const via = VIA.find(([name]) => name === table);
    if (via) return [`insert into public.${table}(id,organization_id,${via[1]}) values($1,$2,$3)`, [randomUUID(), id.org, parents[caseId][table]]];
    const linked = LINKED.find(([name]) => name === table);
    if (linked) return [`insert into public.${table}(organization_id,chapter_id,${linked[1]}) values($1,$2,$3)`, [id.org, chapter, caseId]];
    if (NO_CASE.includes(table)) return [`insert into public.${table}(organization_id) values($1)`, [id.org]];
    const [, extra] = DIRECT.find(([name]) => name === table);
    const columns = ["case_id", ...extra];
    const values = [caseId, ...extra.map((column) => (column === "organization_id" ? id.org : chapter))];
    return [`insert into public.${table}(${columns.join(",")}) values(${columns.map((_, index) => `$${index + 1}`).join(",")})`, values];
  }

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "shared-demo-case-writes-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    await client.query("set local lock_timeout = '15s'");
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [id.owner, `${id.owner}@example.invalid`]);
    await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [id.org, chapter, id.owner]);
    await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9952)", [chapter, id.org]);
    await client.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [id.org]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [id.org, id.owner]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id.owner, chapter]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id.owner, chapter]);
    people.personaSteward = await person("persona-steward", "maya.thompson@example.invalid", { maintenance: true });
    await orgGrant(people.personaSteward, "steward");
    people.personaMember = await person("persona-member", "darnell.foster@example.invalid", { maintenance: true });
    people.steward = await person("steward");
    await orgGrant(people.steward, "steward");
    await migrateLegacyStewardFixtures(client);
    // The seeded cases: another member's case worked by the steward persona,
    // and the member persona's own case worked by an ordinary steward.
    for (const [caseId, owner, steward] of [[id.ownerCase, id.owner, people.personaSteward.id], [id.ownCase, people.personaMember.id, people.steward.id],
      [id.ownCase2, people.personaMember.id, people.steward.id]]) {
      await client.query(
        `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id)
         values($1,$2,$3,'Seeded case','other',$4,$5,$6)`, [caseId, owner, `SD-${caseId.slice(0, 8)}`, id.org, chapter, steward]);
    }
    // The parent rows, written as the seed writes them (no signed-in user,
    // replica role), so a child row's case is a real one.
    await client.query("savepoint parent_seed");
    await client.query("set local session_replication_role = replica");
    for (const caseId of [id.ownerCase, id.ownCase]) {
      const row = (text, values) => client.query(text, values).then(({ rows: [{ id: parentId }] }) => parentId);
      const common = [caseId, id.org, chapter, id.owner];
      parents[caseId].casework_alert_acknowledgements = await row(
        "insert into public.casework_alerts(case_id,organization_id,chapter_id,created_by,kind,severity,message) values($1,$2,$3,$4,'custom','info','Seeded alert') returning id", common);
      parents[caseId].casework_checklist_items = await row(
        "insert into public.casework_checklists(case_id,organization_id,chapter_id,created_by,step,title) values($1,$2,$3,$4,'intake','Seeded checklist') returning id", common);
      parents[caseId].casework_deadline_extensions = await row(
        "insert into public.casework_deadlines(case_id,organization_id,chapter_id,created_by,kind,label,due_at) values($1,$2,$3,$4,'filing','Seeded deadline',now()+interval '7 days') returning id", common);
      parents[caseId].casework_management_addenda = await row(
        "insert into public.casework_management_entries(case_id,organization_id,chapter_id,created_by,management_person_id,occurred_at,category,summary) values($1,$2,$3,$4,$5,now(),'other','Seeded management entry') returning id",
        [...common, randomUUID()]);
    }
    await client.query("set local session_replication_role = origin");
    await client.query("release savepoint parent_seed");
  }, 180000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("refuses a shared persona's write to another member's case on every guarded table", async () => {
    for (const table of TABLES) {
      const [text, values] = minimalInsert(table, table === "member_cases" ? id.owner : id.ownerCase);
      practiceOnly(await attempt(people.personaSteward, text, values), `insert ${table}`);
    }
    practiceOnly(await attempt(people.personaSteward, "update public.member_cases set title='Changed by a visitor' where id=$1", [id.ownerCase]), "update member_cases");
    practiceOnly(await attempt(people.personaSteward, "delete from public.member_cases where id=$1", [id.ownerCase]), "delete member_cases");
    // The case still reads as seeded.
    const { rows: [seeded] } = await client.query("select title from public.member_cases where id=$1", [id.ownerCase]);
    expect(seeded.title).toBe("Seeded case");
  });

  it("lets an ordinary steward's writes and a member persona's own case through the guard", async () => {
    for (const table of TABLES) {
      const [text, values] = minimalInsert(table, table === "member_cases" ? id.owner : id.ownerCase);
      notGuarded(await attempt(people.steward, text, values), `steward insert ${table}`);
    }
    expect(await attempt(people.steward, "update public.member_cases set title='Renamed' where id=$1 returning title", [id.ownerCase])).toMatchObject({ ok: true, rows: [{ title: "Renamed" }] });
    // The member persona's own case, child tables included (#14894 line 5).
    for (const table of ["member_case_updates", "member_case_contacts", "member_case_outcomes", "casework_deadlines", ...VIA.map(([name]) => name)]) {
      const [text, values] = minimalInsert(table, id.ownCase);
      notGuarded(await attempt(people.personaMember, text, values), `own-case insert ${table}`);
    }
    expect(await attempt(people.personaMember, "update public.member_cases set title='My own words' where id=$1 returning title", [id.ownCase])).toMatchObject({ ok: true, rows: [{ title: "My own words" }] });
    // A retaliation report not yet on a case belongs to the member who made it.
    notGuarded(await attempt(people.personaMember, "insert into public.casework_retaliation_reports(organization_id,chapter_id,reporter_user_id) values($1,$2,$3)",
      [id.org, chapter, people.personaMember.id]), "own retaliation report");
    practiceOnly(await attempt(people.personaSteward, "insert into public.casework_retaliation_reports(organization_id,chapter_id,reporter_user_id) values($1,$2,$3)",
      [id.org, chapter, id.owner]), "another member's retaliation report");
    // Operator maintenance is the seed's escape hatch.
    await client.query("savepoint maintenance");
    await claims(people.personaSteward);
    await client.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    const { rows: [seed] } = await client.query("update public.member_cases set title='Reseeded' where id=$1 returning title", [id.ownerCase]);
    expect(seed.title).toBe("Reseeded");
    await client.query("rollback to savepoint maintenance");
    await client.query("release savepoint maintenance");
  });

  it("refuses a shared persona's link to another member's case as its target, made or re-pointed (#14894 line 4)", async () => {
    const link = (source, target) => ["insert into public.casework_entity_links(organization_id,chapter_id,source_case_id,target_case_id) values($1,$2,$3,$4)", [id.org, chapter, source, target]];
    practiceOnly(await attempt(people.personaMember, ...link(id.ownCase, id.ownerCase)), "own case linked to a seeded case");
    practiceOnly(await attempt(people.personaMember, ...link(id.ownCase, randomUUID())), "own case linked to no case");
    notGuarded(await attempt(people.personaMember, ...link(id.ownCase, id.ownCase2)), "own case linked to own case");
    notGuarded(await attempt(people.personaMember, ...link(id.ownCase, null)), "own case with no target");
    notGuarded(await attempt(people.steward, ...link(id.ownCase, id.ownerCase)), "ordinary steward's link");
    // A link between the persona's own cases, written as the seed writes it,
    // cannot be re-pointed at a seeded case.
    await client.query("savepoint link_seed");
    await client.query("set local session_replication_role = replica");
    const { rows: [{ id: linkId }] } = await client.query(
      "insert into public.casework_entity_links(organization_id,chapter_id,source_case_id,target_case_id,target_kind,target_id,relationship) values($1,$2,$3,$4,'case',$4,'Seeded link') returning id",
      [id.org, chapter, id.ownCase, id.ownCase2]);
    await client.query("set local session_replication_role = origin");
    practiceOnly(await attempt(people.personaMember, "update public.casework_entity_links set target_case_id=$2, target_id=$2 where id=$1", [linkId, id.ownerCase]), "link re-pointed at a seeded case");
    notGuarded(await attempt(people.personaMember, "update public.casework_entity_links set target_case_id=$2, target_id=$2 where id=$1", [linkId, id.ownCase]), "link re-pointed at own case");
    await client.query("rollback to savepoint link_seed");
    await client.query("release savepoint link_seed");
  });

  it("refuses the steward note routine for the steward persona and keeps it for an ordinary steward", async () => {
    practiceOnly(await attempt(people.personaSteward, "select public.steward_add_case_note($1,'Visitor note',current_date) v", [id.ownerCase], { asRole: true }), "steward_add_case_note");
    const ordinary = await attempt(people.steward, "select public.steward_add_case_note($1,'Steward note',current_date) v", [id.ownCase], { asRole: true });
    expect(ordinary, JSON.stringify(ordinary)).toMatchObject({ ok: true });
  });

  it("answers a shared persona's case entry as recorded and keeps it out of the access history", async () => {
    await client.query("savepoint access");
    await claims(people.personaSteward);
    await client.query("set local role authenticated");
    const { rows: [{ v: practice }] } = await client.query(
      "select public.record_member_access_event($1,$2,'viewed_case','case',$3) v", [id.org, id.owner, id.ownerCase]);
    await client.query("reset role");
    expect(practice).toMatchObject({ ok: true, id: null, practice: true });
    const { rows: [{ n }] } = await client.query("select count(*)::int n from public.member_access_events where actor_user_id=$1", [people.personaSteward.id]);
    expect(n).toBe(0);
    // An ordinary steward's entry is written as before.
    await claims(people.steward);
    await client.query("set local role authenticated");
    const { rows: [{ v: recorded }] } = await client.query(
      "select public.record_member_access_event($1,$2,'viewed_case','case',$3) v", [id.org, people.personaMember.id, id.ownCase]);
    await client.query("reset role");
    expect(recorded.ok).toBe(true);
    expect(recorded.id).toBeTruthy();
    expect(recorded.practice).toBeUndefined();
    await client.query("rollback to savepoint access");
    await client.query("release savepoint access");
  });

  it("still reads the seeded case for the steward persona", async () => {
    const row = await attempt(people.personaSteward, "select id, title from public.member_cases where id=$1", [id.ownerCase], { asRole: true });
    expect(row).toMatchObject({ ok: true, rows: [{ id: id.ownerCase, title: "Seeded case" }] });
    const details = await attempt(people.personaSteward, "select public.casework_desk_case_details(array[$1]::uuid[]) v", [id.ownerCase], { asRole: true });
    expect(details, JSON.stringify(details)).toMatchObject({ ok: true });
  });
});

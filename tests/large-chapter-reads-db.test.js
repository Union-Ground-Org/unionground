// @vitest-environment node
//
// PERF-UNIONGROUND-LARGE-CHAPTER-READS-RUN-PAST-THE-TIME-LIMIT-20261224 (#15743): reading.
//
// In a chapter of 10,000 members several reads ran past the 8-second limit. The
// migration changes how they are worked out and nothing else, so this proof is
// about answers, not about seconds:
// 1. Static: one hosted-safe transaction behind the reviewed bodies; the undo
//    brings back exactly the former bodies; the small access helpers run the
//    former query unchanged.
// 2. Live (disposable database, one transaction, rolled back): for people with
//    every kind of role, the once-for-a-list answers equal the one-person and
//    one-case rules, and every changed read answers as its former body does.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, loadMigrationSql } from "./helpers/migration.js";
import { releaseCalendarHolds } from "./helpers/release-calendar-holds.js";
import { migrateLegacyStewardFixtures, scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const NAME = "large_chapters_read_and_notify_in_time";
const migration = loadMigrationSql(NAME);
const rollback = readFileSync(new URL(`../supabase/rollback/${findMigrationName(NAME)}`, import.meta.url), "utf8");

// Every function statement of a file: its name, whole text and body.
const functions = (sql) => [...sql.matchAll(/^CREATE (?:OR REPLACE )?FUNCTION ([a-z_0-9]+\.[a-z_0-9]+)\([\s\S]*?^AS \$function\$([\s\S]*?)\$function\$\s*;$/gmu)]
  .map(([text, name, body]) => ({ name, text, body }));
const now = functions(migration);
const former = new Map(functions(rollback).map((entry) => [entry.name, entry]));
const added = now.filter(({ name }) => !former.has(name)).map(({ name }) => name);
// #16048 changes the one-case rule for a coordinator and the list that mirrors it together, so that list stays as installed.
const replayed = now.filter(({ name }) => name !== "private.case_reads_for_caller");
const flat = (text) => text.replace(/\s+/gu, " ").trim();
// The former query inside the PL/pgSQL wrapper, and nothing else.
const wraps = (after, before) => {
  const query = flat(before.replace(/;\s*$/u, ""));
  return [`begin return ( ${query} ); end;`, `begin return query ${query}; end;`, `#variable_conflict use_column begin return query ${query}; end;`]
    .includes(flat(after));
};
const KEPT = ["live_group_assignments", "group_anchor_chapters", "group_anchor_covers", "member_can_access_event_scope_for_user",
  "intake_owner_roles", "chapter_unit_has_member", "notice_unit_has_member", "notice_container_allows", "member_notice_in_audience",
  "staff_actor_can_see_user", "chapter_office_role_present", "chapter_officer_can", "chapter_role_scope_expired", "case_intake_active",
  "steward_intake_chapter_covers", "member_form_scope_and_identity_allowed", "intake_owner_in_actor_scope", "member_draft_shared_to_caller",
  "chapter_case_readable", "chapter_scoped_role_allows", "case_next_deadline", "seniority_staff_can_manage", "steward_intake_report_covers",
  "chapter_staff_member_allowed", "caller_may_see_member", "organization_group_unit", "notice_group_has_member", "organization_coordination_can_read",
  "coordinator_people_target_allowed", "casework_can_read", "chapter_officer_can_for_scope"].map((name) => `private.${name}`);

// The people of the open cases are ordered by count, role and name. Two people
// alike in all three may stand either way round, as the query plan has it. So
// that order is compared as it is promised, and then who has how many cases.
const people = (list) => ({
  order: list.map((row) => [row.case_count, row.assignee_role, row.assignee_name]),
  rows: [...list].sort((one, two) => `${one.assignee_role} ${one.assignee_user_id}`.localeCompare(`${two.assignee_role} ${two.assignee_user_id}`)),
});
const comparable = (read, answer) => {
  if (!Array.isArray(answer)) return answer;
  if (read === "assignees") return people(answer);
  if (read === "tiles") return answer.map((row) => ({ ...row, v: { ...row.v, by_assignee: people(row.v.by_assignee) } }));
  return answer;
};

describe("large chapter reads (#15743): the files", () => {
  it("replaces reviewed bodies in one hosted-safe transaction and adds nine functions nobody outside may call", () => {
    expect(sourceTransactionProblem(migration)).toBeNull();
    expect(added).toEqual(["private.person_may_hold_role", "private.role_covers_unlisted", "private.role_listed_people", "private.staff_role_holders", "private.staff_seen_member_ids",
      "private.caller_visible_member_ids", "private.readable_coordination_record_ids", "private.case_reads_for_caller", "private.notify_event_audience"]);
    for (const name of added) {
      expect(migration).toMatch(new RegExp(`^revoke all on function ${name.replace(".", "\\.")}\\([^)]*\\) from public, anon, authenticated, service_role;$`, "mu"));
      expect(rollback).toMatch(new RegExp(`^drop function ${name.replace(".", "\\.")}\\(`, "mu"));
    }
    for (const { name } of now.filter((entry) => former.has(entry.name))) expect(migration).toContain(`('${name}(`);
    expect(now.length).toBe(former.size + added.length);
    expect(migration).not.toMatch(/^\s*(?:grant|(?:create|drop|alter)\s+(?:policy|table|index|trigger))\b/imu);
  });

  it("runs the former query of every small access helper unchanged, only from PL/pgSQL", () => {
    for (const name of KEPT) {
      const after = now.find((entry) => entry.name === name);
      const before = former.get(name);
      expect(wraps(after.body, before.body), name).toBe(true);
      expect(before.text, name).toContain(" LANGUAGE sql\n");
      const header = (text) => flat(text.slice(0, text.indexOf("AS $function$"))).replace("CREATE OR REPLACE FUNCTION", "")
        .replace("LANGUAGE plpgsql", "LANGUAGE sql").replace(" ROWS 2", "").replace(" SET plan_cache_mode TO 'force_generic_plan'", "");
      expect(header(after.text), name).toBe(header(before.text));
    }
    // PostgreSQL assumed 1,000 assignments for each person and so read every group of every organization.
    expect(now.find((entry) => entry.name === "private.live_group_assignments").text).toContain(" ROWS 2\n");
  });
});

describe("large chapter reads (#15743): two people alike in count, role and name", () => {
  const row = (assignee_user_id, case_count, assignee_name = null) => ({ assignee_role: "steward", assignee_user_id, assignee_name, case_count });
  const list = [row("a", "3"), row("b", "2"), row("c", "2"), row("d", "1", "Fictional")];
  const swapped = [list[0], list[2], list[1], list[3]];

  it.each([["assignees", (rows) => rows], ["tiles", (rows) => [{ v: { by_step: [1, 2], by_assignee: rows } }]]])("may change places in %s, and nothing else may change", (read, as) => {
    const wanted = comparable(read, as(list));
    expect(comparable(read, as(swapped))).toEqual(wanted);
    for (const [change, rows] of [
      ["the promised order", [list[1], list[0], list[2], list[3]]],
      ["a count", [list[0], list[1], row("c", "1"), list[3]]],
      ["a count and the person who has it", [list[0], row("b", "3"), row("c", "2"), list[3]]],
      ["another person", [list[0], list[1], row("e", "2"), list[3]]],
      ["a name", [list[0], list[1], list[2], row("d", "1")]],
      ["a person less", list.slice(0, 3)],
      ["a person twice", [list[0], list[1], list[1], list[3]]],
    ]) expect(comparable(read, as(rows)), change).not.toEqual(wanted);
    // Every other list keeps its exact order.
    expect(comparable("share", swapped)).not.toEqual(comparable("share", list));
  });
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("large chapter reads (#15743): the same answers", () => {
  let db, org, otherOrg, chapters, groups, people, plain, cases, event, records, moved;
  const query = (statement, args) => db.query(statement, args);
  const rows = async (statement, args) => (await query(statement, args)).rows;

  async function claims(who, aal = "aal2") {
    await query("reset role");
    await query("select set_config('request.jwt.claims', $1, true)", [who
      ? JSON.stringify({ sub: people[who].id, session_id: people[who].session, role: "authenticated", aal }) : ""]);
  }

  async function person(name, tenant, chapter, { factor = true } = {}) {
    const [id, session] = [randomUUID(), randomUUID()];
    await query("insert into auth.users(id, email) values ($1, $2)", [id, `${id}@example.invalid`]);
    await query("update public.member_profiles set chapter_id = $2, full_name = $3, first_name = 'Fictional' where id = $1", [id, chapter, `Fictional ${name}`]);
    await query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
    if (factor) await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await query("insert into public.organization_memberships(organization_id, user_id) values ($1, $2)", [tenant, id]);
    await query("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2)", [id, chapter]);
    people[name] = { id, session };
    return id;
  }
  const inOrganization = (who, role, tenant = org) => query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,$3)", [tenant, people[who].id, role]);
  async function inChapter(who, role, chapter) {
    await query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [people[who].id, role, chapter]);
    await query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [people[who].id, role, chapter]);
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "large-chapter-reads-proof" });
    await db.connect();
    await query("begin");
    await query("set local statement_timeout = '120s'");
    await releaseCalendarHolds(db);
    [org, otherOrg] = [randomUUID(), randomUUID()];
    people = {};
    plain = [];
    chapters = Object.fromEntries(["home", "north", "south", "beside"].map((name) => [name, `large-${name}-${org}`]));
    chapters.foreign = `large-foreign-${otherOrg}`;
    await query("insert into public.organizations(id,slug,name) values ($1::uuid,$1::text,$1::text),($2::uuid,$2::text,$2::text)", [org, otherOrg]);
    let order = 9940;
    for (const [name, id] of Object.entries(chapters)) {
      await query("insert into public.chapters(id,name,slug,organization_id,order_index,region) values ($1,$2,$1,$3,$4,'Fictional region')",
        [id, `Fictional ${name}`, name === "foreign" ? otherOrg : org, order += 1]);
    }

    // Stewards from before units were required keep the whole chapter.
    await person("carriedSteward", org, chapters.north);
    await person("carriedOrganizationSteward", org, chapters.home);
    await query("set local session_replication_role = replica");
    await inChapter("carriedSteward", "steward", chapters.north);
    await inOrganization("carriedOrganizationSteward", "steward");
    await query("set local session_replication_role = origin");
    await migrateLegacyStewardFixtures(db);

    // root > region > [north, district > south], root > [home, beside]
    await query("set constraints all immediate");
    await query("set constraints all deferred");
    const tree = await rows("select id, parent_id, chapter_id from private.organization_groups where organization_id = $1", [org]);
    const root = tree.find((row) => row.parent_id === null).id;
    const add = async (parent, name) => {
      const id = randomUUID();
      await query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values ($1,$2,$3,$4,$4)", [org, id, parent, name]);
      return id;
    };
    groups = { region: await add(root, "Region") };
    groups.district = await add(groups.region, "District");
    for (const [chapter, parent] of [[chapters.north, groups.region], [chapters.south, groups.district]]) {
      await query("update private.organization_groups set parent_id = $3 where organization_id = $1 and chapter_id = $2", [org, chapter, parent]);
    }
    const unit = async (chapter, name) => (await rows("insert into private.chapter_units(organization_id,chapter_id,name,kind) values ($1,$2,$3,'unit') returning id", [org, chapter, name]))[0].id;
    const units = { depot: await unit(chapters.north, "Depot"), empty: await unit(chapters.north, "Nobody yet") };
    const committee = (await rows("insert into private.chapter_committees(chapter_id,name,purpose,starts_on,grievance_access) values ($1,'Grievance committee','Fictional',current_date - 30,true) returning id", [chapters.north]))[0].id;

    for (let n = 0; n < 34; n += 1) plain.push(await person(`member ${String(n).padStart(2, "0")}`, org, chapters.north));
    for (const [name, chapter] of [["southMember", chapters.south], ["besideMember", chapters.beside], ["homeMember", chapters.home]]) await person(name, org, chapter);
    await person("foreignMember", otherOrg, chapters.foreign);
    // #15854: a case follows its own chapter, whichever chapter the member has open.
    for (const [name, open, other] of [["northOpen", chapters.north, chapters.beside], ["besideOpen", chapters.beside, chapters.north], ["leftNorth", chapters.beside, chapters.north], ["stayedNorth", chapters.north, chapters.beside],
      ["leftUnion", chapters.north, chapters.beside], ["leftUnionBeside", chapters.beside, chapters.north]]) {
      await person(name, org, open);
      await query("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2)", [people[name].id, other]);
    }
    await person("abroad", otherOrg, chapters.foreign);
    await query("insert into public.organization_memberships(organization_id, user_id) values ($1, $2)", [org, people.abroad.id]);
    await query("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2)", [people.abroad.id, chapters.north]);
    for (const id of plain.slice(0, 9)) await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [units.depot, chapters.north, id]);
    for (const id of plain.slice(7, 12)) await query("insert into private.chapter_committee_members(committee_id,chapter_id,user_id) values ($1,$2,$3)", [committee, chapters.north, id]);

    for (const [name, chapter, options] of [["unitSteward", chapters.north], ["emptyUnitSteward", chapters.north], ["defaultUnitSteward", chapters.north],
      ["stewardWithoutFactor", chapters.north, { factor: false }], ["localSteward", chapters.beside], ["groupSteward", chapters.home],
      ["unassignedSteward", chapters.north], ["northCoordinator", chapters.north], ["committeeCoordinator", chapters.north], ["unitCoordinator", chapters.north], ["defaultUnitCoordinator", chapters.north],
      ["groupCoordinator", chapters.home], ["groupPresident", chapters.home], ["organizationCoordinator", chapters.north], ["advisor", chapters.north],
      ["admin", chapters.north], ["president", chapters.north], ["everyHat", chapters.north], ["secretary", chapters.north]]) await person(name, org, chapter, options);
    await person("foreignSteward", otherOrg, chapters.foreign);
    for (const [who, chapter, at] of [["unitSteward", chapters.north, units.depot], ["emptyUnitSteward", chapters.north, units.empty], ["defaultUnitSteward", chapters.north, null],
      ["stewardWithoutFactor", chapters.north, units.depot], ["localSteward", chapters.beside, null], ["foreignSteward", chapters.foreign, null]]) {
      await inChapter(who, "steward", chapter);
      await scopeFixtureSteward(db, people[who].id, chapter, at);
    }
    await inChapter("northCoordinator", "coordinator", chapters.north);
    await inChapter("committeeCoordinator", "coordinator", chapters.north);
    await query("insert into private.chapter_role_scopes(user_id,chapter_id,role,committee_id) values ($1,$2,'coordinator',$3)", [people.committeeCoordinator.id, chapters.north, committee]);
    // #16048: the coordinator of a unit, and somebody of it who leaves the chapter below.
    await inChapter("unitCoordinator", "coordinator", chapters.north);
    await query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'coordinator',$3)", [people.unitCoordinator.id, chapters.north, units.depot]);
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [units.depot, chapters.north, people.leftNorth.id]);
    await inChapter("defaultUnitCoordinator", "coordinator", chapters.north);
    await query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) select $1,$2,'coordinator',id from private.chapter_units where chapter_id=$2 and is_default", [people.defaultUnitCoordinator.id, chapters.north]);
    await inChapter("groupCoordinator", "coordinator", chapters.home);
    await inChapter("groupPresident", "vp", chapters.home);
    for (const [who, role] of [["groupSteward", "steward"], ["unassignedSteward", "steward"], ["organizationCoordinator", "coordinator"], ["advisor", "advisor"],
      ["admin", "admin"], ["president", "vp"], ["everyHat", "steward"], ["everyHat", "coordinator"], ["everyHat", "admin"]]) await inOrganization(who, role);
    await query("set local session_replication_role = replica");
    await inChapter("secretary", "secretary", chapters.north).catch(() => {});
    for (const [who, role, home] of [["groupSteward", "steward", null], ["groupCoordinator", "coordinator", chapters.home], ["groupPresident", "vp", chapters.home]]) {
      await query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id) values ($1,$2,$3,$4,$5)", [org, people[who].id, role, groups.region, home]);
    }
    for (const [chapter, open, breadth] of [[chapters.north, true, "chapter"], [chapters.south, false, "chapter"], [chapters.beside, true, "local"], [chapters.home, true, "local"]]) {
      await query(`insert into private.chapter_access_policies(chapter_id,steward_grievances,steward_breadth) values ($1,$2,$3)
        on conflict (chapter_id) do update set steward_grievances = excluded.steward_grievances, steward_breadth = excluded.steward_breadth`, [chapter, open, breadth]);
    }

    // Uneven cases: restricted, assigned, granted, private, undone, resolved, in every chapter.
    cases = [];
    const owners = [...plain.map((id) => [id, chapters.north]), [people.southMember.id, chapters.south], [people.besideMember.id, chapters.beside],
      [people.homeMember.id, chapters.home], [people.unitSteward.id, chapters.north], [people.foreignMember.id, chapters.foreign]];
    const stewards = ["unitSteward", "carriedSteward", "emptyUnitSteward", "stewardWithoutFactor", null, "groupSteward"];
    const coordinators = ["northCoordinator", null, "groupCoordinator", null, "organizationCoordinator"];
    for (let n = 0; n < 90; n += 1) {
      const [owner, chapter] = owners[(n * 7) % owners.length];
      const restricted = n % 6 === 0;
      const id = randomUUID();
      cases.push(id);
      const steward = stewards[n % stewards.length];
      const coordinator = coordinators[n % coordinators.length];
      await query(`insert into public.member_cases(id,user_id,reference,title,case_type,step,status,organization_id,chapter_id,deadline,is_restricted,restriction_reason,restricted_at,
          steward_user_id,coordinator_user_id,learning_undone_at,updated_at)
        values ($1,$2,$3,'Fictional overtime question','other',$4,$5,$6,$7,current_date + $8::integer,$9::boolean,case when $9::boolean then 'Fictional reason' end,
          case when $9::boolean then now() end,$10,$11,case when $12::boolean then now() end,now() - make_interval(mins => $13::integer))`,
      [id, owner, `F-${n}-${id.slice(0, 8)}`, n % 2 ? "Intake" : "Step 1", n % 9 === 4 ? "resolved" : "active", chapter === chapters.foreign ? otherOrg : org, chapter, (n % 15) - 7,
        restricted, steward && people[steward].id, coordinator && people[coordinator].id, n % 23 === 5, n % 8]);
      if (n % 7 === 3) await query("insert into private.case_identity_privacy(case_id) values ($1)", [id]);
      if (chapter === chapters.foreign) continue;
      for (const who of [n % 11 === 0 && "unassignedSteward", n % 13 === 0 && "homeMember", n % 12 === 0 && "northCoordinator"].filter(Boolean)) {
        await query(`insert into public.casework_access_grants(case_id,organization_id,chapter_id,grantee_user_id,reason,revoked_at) values ($1,$2,$3,$4,'Fictional grant',case when $5::boolean then now() end)`,
          [id, org, chapter, people[who].id, n % 5 === 0]);
      }
      if (n % 3 === 0) await query(`insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,status) values ($1,$2,$3,$4,'Fictional deadline',now() + make_interval(days => $5::integer),'active')`,
        [id, org, chapter, ["filing", "hearing", "appeal"][n % 3], (n % 13) - 6]);
      if (n % 10 === 1) await query(`insert into public.casework_retaliation_flags(case_id,organization_id,chapter_id,source,incident_on,ulp_window_days,status) values ($1,$2,$3,'staff',current_date - 10,180,'open')`, [id, org, chapter]);
    }

    moved = {};
    for (const [who, chapter] of [["northOpen", chapters.north], ["northOpen", chapters.beside], ["besideOpen", chapters.north], ["besideOpen", chapters.beside],
      ["leftNorth", chapters.north], ["stayedNorth", chapters.north], ["abroad", chapters.north], ["leftUnion", chapters.north], ["leftUnionBeside", chapters.north]]) {
      for (const restricted of [false, true]) {
        const id = randomUUID();
        cases.push(id);
        moved[`${who} ${chapter === chapters.north ? "north" : "beside"}${restricted ? " restricted" : ""}`] = id;
        await query(`insert into public.member_cases(id,user_id,reference,title,case_type,step,status,organization_id,chapter_id,deadline,is_restricted,restriction_reason,restricted_at,updated_at)
          values ($1,$2,$3,'Fictional overtime question','other','Intake','active',$4,$5,current_date + 2,$6::boolean,case when $6::boolean then 'Fictional reason' end,case when $6::boolean then now() end,now())`,
        [id, people[who].id, `F-moved-${id.slice(0, 8)}`, org, chapter, restricted]);
      }
    }
    // An assigned Steward of another union reads the case no longer (#15854).
    await query("update public.member_cases set steward_user_id = $2 where id = any ($1::uuid[])", [[moved["abroad north"], moved["abroad north restricted"]], people.foreignSteward.id]);
    await query("update public.member_chapter_memberships set status = 'revoked', revoked_at = now() where user_id = any ($1::uuid[]) and chapter_id = $2", [[people.leftNorth.id, people.stayedNorth.id], chapters.north]);

    // Somebody who left the union, with a chapter of it still open: under the rule about the person.
    await query("update public.organization_memberships set status = 'revoked', revoked_at = now() where organization_id = $1 and user_id = any ($2::uuid[])", [org, [people.leftUnion.id, people.leftUnionBeside.id]]);
    await query("update public.member_chapter_memberships set status = 'revoked', revoked_at = now() where user_id = any ($1::uuid[])", [[people.leftUnion.id, people.leftUnionBeside.id]]);

    // A history with entries everybody of the case reads and entries for staff alone.
    for (const id of cases.slice(0, 24)) {
      await query("insert into public.member_case_updates(case_id,user_id,body) select id, user_id, 'Fictional note' from public.member_cases where id = $1", [id]);
      for (const [table, change] of [["member_cases", { step: "Step 1", deadline: "2027-01-05" }], ["casework_checklists", { title: "Fictional list" }]]) {
        await query(`insert into private.casework_record_versions(case_id,organization_id,chapter_id,record_table,record_id,op,old_row,new_row)
          select id, organization_id, chapter_id, $2, id::text, 'UPDATE', '{}', $3::jsonb from public.member_cases where id = $1`, [id, table, JSON.stringify(change)]);
      }
    }

    // Entries of the three audit lists for every case, some of them of a case deleted since.
    await query(`insert into public.coordinator_case_audit(case_id,user_id,actor_id,action,after_value,created_at)
      select id, user_id, $2, (array['case_updated','note_added','contact_logged'])[1 + n % 3], '{}', now() - make_interval(hours => (n * 7 + ordinality)::integer)
      from unnest($1::uuid[]) with ordinality picked(id_, ordinality) join public.member_cases on id = id_ cross join generate_series(1,2) n`, [cases, people.admin.id]);
    await query(`insert into public.member_case_assignment_audit(case_id,actor_id,actor_name,before_assignment,after_assignment,created_at)
      select id_, $2, 'Fictional', case when n = 1 then '{}'::jsonb else $3::jsonb end, case when ordinality % 5 = 0 then '{}'::jsonb else $3::jsonb end, now() - make_interval(hours => (n * 5 + ordinality)::integer)
      from unnest($1::uuid[]) with ordinality picked(id_, ordinality) cross join generate_series(1,2) n`, [cases, people.admin.id, JSON.stringify({ stewardUserId: people.unitSteward.id })]);
    await query(`insert into public.casework_audit_events(organization_id,chapter_id,case_id,actor_user_id,event_type,entity_type,entity_id,created_at)
      select organization_id, chapter_id, case when ordinality % 17 <> 3 then id end, $2, (array['alert_created','draft_saved'])[n], 'draft', gen_random_uuid(), now() - make_interval(hours => (n * 3 + ordinality)::integer)
      from unnest($1::uuid[]) with ordinality picked(id_, ordinality) join public.member_cases on id = id_ cross join generate_series(1,2) n`, [cases, people.admin.id]);

    // Something for every other read to list.
    for (const [n, id] of plain.entries()) {
      await query("insert into public.member_steward_requests(user_id,status) values ($1,$2)", [id, n % 4 ? "requested" : "closed"]);
      await query(`insert into public.member_forms(user_id,template_key,template_version,status,answers,organization_id,case_id,submitted_at) values ($1,$2,1,$3,'{}',$4,$5,now())`,
        [id, n % 3 ? "alt_work" : "grievance", n % 5 ? "submitted" : "draft", org, n % 6 === 0 ? cases[n] : null]);
      await query("insert into public.member_intake_reports(chapter_id,reporter_id,category,title,details,status,created_at) values ($1,$2,'question','Fictional question','Fictional details','new',now() - make_interval(hours => $3::integer))", [chapters.north, id, n]);
      await query("insert into private.chapter_seniority_entries(organization_id,chapter_id,user_id,seniority_date) values ($1,$2,$3,date '2010-01-01' + $4::integer)", [org, chapters.north, id, n * 17]);
      await query("insert into public.chapter_contact_log(organization_id,chapter_id,subject_user_id,contact_kind,channel,purpose,summary,occurred_at,case_id,archived_at) values ($1,$2,$3,'member','phone','Fictional call','Fictional summary',now(),$4,case when $5::boolean then now() end)",
        [org, chapters.north, id, n % 4 === 0 ? cases[n] : null, n % 7 === 0]);
      if (n < 12) await query(`insert into public.member_appointments(user_id,steward_id,chapter_id,appointment_type,duration_minutes,starts_at,ends_at,status,routed_via)
        select $1,$2,$3,'office_hours',30,at,at + interval '30 minutes','confirmed','steward' from (select date_trunc('hour', now()) + make_interval(hours => $4::integer) as at) slot`,
      [id, people[n % 2 ? "carriedSteward" : "unitSteward"].id, chapters.north, n + 24]);
    }
    for (const who of ["northOpen", "besideOpen", "stayedNorth", "abroad"]) {
      await query("insert into public.member_steward_requests(user_id,status) values ($1,'requested')", [people[who].id]);
      await query("insert into public.member_forms(user_id,template_key,template_version,status,answers,organization_id,submitted_at) values ($1,'alt_work',1,'submitted','{}',$2,now())", [people[who].id, org]);
    }
    const bids = (await rows("insert into private.chapter_bid_windows(organization_id,chapter_id,subject,opens_at,closes_at) values ($1,$2,'Fictional shift',now() - interval '1 day',now() + interval '1 day') returning id", [org, chapters.north]))[0].id;
    for (const id of plain.slice(0, 20)) await query("insert into private.chapter_bid_entries(window_id,user_id,choice) values ($1,$2,'Day shift')", [bids, id]);
    const record = (await rows("insert into public.chapter_records(chapter_id,record_type,title,body,occurred_at,created_by,lifecycle_status,visibility,published_at) values ($1,'minutes','Fictional minutes','Fictional body',now(),$2,'published','chapter',now()) returning id", [chapters.north, people.admin.id]))[0].id;
    for (const id of plain) await query("insert into public.meeting_attendance(record_id,chapter_id,user_id,attendance_status) values ($1,$2,$3,'present')", [record, chapters.north, id]);
    for (let n = 0; n < 5; n += 1) await query("insert into public.chapter_tasks(chapter_id,title,task_number) values ($1,$2,$3)", [chapters.north, `Fictional task ${n}`, 900 + n]);
    event = `large-${org.slice(0, 8)}`;
    await query("insert into public.member_events(id,title,starts_at,location,summary,order_index,chapter_id) values ($1,'Fictional meeting',now() + interval '3 days','Hall','Fictional summary',1,$2)", [event, chapters.north]);
    records = [];
    for (const [n, [tenant, partner, visibility]] of [[org, null, "members"], [org, null, "staff"], [org, null, "participants"], [otherOrg, org, "members"], [otherOrg, org, "staff"], [otherOrg, null, "members"], [org, null, "public"]].entries()) {
      const id = randomUUID();
      records.push(id);
      await query(`insert into public.organization_coordination_records(id,organization_id,partner_organization_id,kind,title,status,visibility,idempotency_key,updated_at)
        values ($1,$2,$3,$4,$5,'active',$6,gen_random_uuid(),now() - make_interval(mins => $7::integer))`, [id, tenant, partner, n === 0 ? "coalition_campaign" : "mission", `Fictional record ${n}`, visibility, n]);
      if (partner) await query("insert into public.organization_coordination_organization_participants(record_id,organization_id,role,status) values ($1,$2,'partner',$3)", [id, org, n === 3 ? "active" : "invited"]);
      await query("insert into public.organization_coordination_user_participants(record_id,organization_id,user_id,role,privacy_alias) values ($1,$2,$3,'participant','Fictional')", [id, org, plain[0]]);
    }
    for (const [n, id] of records.entries()) {
      const decision = (await rows(`insert into public.organization_coalition_decisions(campaign_id,subject_record_id,proposing_organization_id,title,action,required_approvals,proposed_by,idempotency_key,created_at)
        values ($1,$1,$2,$3,'authorize_work',2,$4,gen_random_uuid(),now() - make_interval(mins => $5::integer)) returning id`, [id, org, `Fictional decision ${n}`, people.admin.id, n]))[0].id;
      await query("insert into public.organization_coalition_decision_votes(decision_id,organization_id,vote,idempotency_key) values ($1,$2,$3,gen_random_uuid())", [decision, org, n % 2 ? "approve" : "reject"]);
    }
    const list = (await rows("insert into private.coordinator_people_lists(organization_id,chapter_id,name) values ($1,$2,'Fictional list') returning id", [org, chapters.north]))[0].id;
    for (const id of plain) await query("insert into private.coordinator_people_current(list_id,member_id) values ($1,$2)", [list, id]);
    chapters.list = list;
    chapters.bids = bids;
    await query("set local session_replication_role = origin");
    people.member = people["member 00"];
    for (const name of Object.keys(people)) if (name.startsWith("member ")) delete people[name];
    // The invented rows are not committed, so nothing else gathers their statistics.
    await query("reset role");
    await query(`analyze public.member_cases, public.member_profiles, public.organization_memberships, public.member_chapter_memberships, public.chapters,
      public.member_roles, public.member_role_chapters, public.organization_role_grants, public.casework_access_grants, public.casework_deadlines,
      private.case_identity_privacy, private.chapter_unit_members, private.chapter_committee_members, private.chapter_role_scopes, private.chapter_access_policies,
      private.organization_groups, private.organization_group_steward_roots`);
  }, runnerTimeout(180_000));

  afterAll(async () => {
    await db?.query("rollback").catch(() => {});
    await db?.end();
  });

  const everybody = () => Object.keys(people);

  it("works out for a whole list which cases the three one-case rules admit, for every person, and before the second sign-in step", async () => {
    const totals = { staff: 0, readable: 0, coordinated: 0, refused: 0 };
    const lowerLevel = ["member", "unitSteward", "stewardWithoutFactor", "northCoordinator", "admin"];
    for (const who of everybody()) {
      for (const aal of lowerLevel.includes(who) ? ["aal2", "aal1"] : ["aal2"]) {
        await claims(who, aal);
        const answers = await rows(`select c.id, reading.staff_can_read, reading.readable, reading.coordinated, coalesce(private.casework_staff_can_read(c.id), false) as one_staff,
            coalesce(private.chapter_case_readable(c), false) as one_readable, coalesce(private.coordinator_covers_case(c), false) as one_coordinated
          from public.member_cases c left join private.case_reads_for_caller($1::uuid[]) reading on reading.case_id = c.id
          where c.id = any ($1::uuid[]) order by c.id`, [cases]);
        expect(answers).toHaveLength(cases.length);
        for (const row of answers) {
          expect([row.staff_can_read, row.readable, row.coordinated], `${who} ${aal} ${row.id}`).toEqual([row.one_staff, row.one_readable, row.one_coordinated]);
          totals[row.one_staff ? "staff" : "refused"] += 1;
          totals.readable += row.one_readable ? 1 : 0;
          totals.coordinated += row.one_coordinated ? 1 : 0;
        }
      }
    }
    // The comparison is worth something: many answers of each kind.
    expect(totals.staff).toBeGreaterThan(200);
    expect(totals.readable).toBeGreaterThan(200);
    expect(totals.coordinated).toBeGreaterThan(100);
    expect(totals.refused).toBeGreaterThan(500);
  }, runnerTimeout(120_000));

  const asSignedIn = async (statement, args) => {
    await query("set local role authenticated");
    const answer = await rows(statement, args);
    await query("reset role");
    return answer;
  };
  const find = (chapter, { text = null, status = null, type = null, step = null, restricted = null } = {}, named = null, page = 0) => asSignedIn(
    "select public.find_chapter_cases($1,$2,$3::uuid[],$4,$5,$6,$7,$8) as v", [chapter, text, named, status, type, step, restricted, page]).then(([row]) => row.v);

  // #15869: the Casework hub's search asks the same rule once for all the cases of the chapter.
  it("finds in a chapter exactly the cases the table gives that person, in its order and with its count", async () => {
    const seen = { compared: 0, some: 0, none: 0, restricted: 0, names: 0, secondPage: 0 };
    const nothing = [];
    const totals = {};
    // Three readers only this test needs: a Regional rep of the region, and somebody who stands in for the
    // coordinator of the chapter, now and until yesterday.
    await claims(null);
    await query("savepoint more_people");
    for (const who of ["regionalRep", "actingCoordinator", "formerActingCoordinator"]) await person(who, org, chapters.north);
    await query("set local session_replication_role = replica");
    await inOrganization("regionalRep", "regional_rep");
    await query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id) values ($1,$2,'regional_rep',$3)", [org, people.regionalRep.id, groups.region]);
    await query("set local session_replication_role = origin");
    for (const [who, from, through] of [["actingCoordinator", -1, 1], ["formerActingCoordinator", -3, -1]]) {
      await query(`insert into private.acting_officer_terms(organization_id,chapter_id,role,officer_id,user_id,zone,starts_on,through_on,starts_at,ends_at,named_by)
        values ($1,$2,'coordinator',$3,$4,'America/New_York',current_date + $5::integer,current_date + $6::integer,now() + make_interval(days => $5::integer),now() + make_interval(days => $6::integer),$3)`,
      [org, chapters.north, people.northCoordinator.id, people[who].id, from, through]);
    }
    const filters = [
      ["everything", "true", {}],
      ["closed", "c.status = 'resolved'", { status: "resolved" }],
      ["restricted", "c.is_restricted", { restricted: true }],
      ["not restricted", "not c.is_restricted", { restricted: false }],
      ["a step", "c.step ilike '%step%'", { step: "step" }],
      ["a reference", "c.reference ilike '%f-1%' or c.title ilike '%f-1%'", { text: "f-1" }],
      ["a type nobody has", "c.case_type = 'Pay'", { type: "Pay" }],
      ["a name", "c.reference ilike '%member 0%' or c.title ilike '%member 0%' or c.user_id = any ($3::uuid[])", { text: "member 0", named: true }],
    ];
    // The three sessions a person can have: full, before the second step, and with a PIN only in a union that limits those.
    const sessions = async (who) => [["full", "aal2"], ...(["member", "northCoordinator", "unitSteward", "president", "admin"].includes(who) ? [["first step", "aal1"], ["PIN", "aal2"]] : [])];
    for (const who of everybody()) {
      for (const [session, aal] of await sessions(who)) {
        await claims(null);
        if (session === "PIN") {
          await query("savepoint pin_session");
          await query("insert into private.member_pin_sessions(session_id,user_id) values ($1,$2)", [people[who].session, people[who].id]);
          await query("create or replace function private.member_pin_restriction_applies(p_user_id uuid) returns boolean language sql stable security definer set search_path = '' as 'select true'");
        }
        await claims(who, aal);
        // What the table gives this person, asked as the website asks: under every row policy.
        const readable = (await asSignedIn("select id from public.member_cases")).map((row) => row.id);
        const named = (await asSignedIn("select id from public.member_profiles where full_name ~* 'member 0' order by id limit 100")).map((row) => row.id);
        if (session !== "full") expect(readable, `${who} ${session}`).toEqual([]);
        let any = 0;
        for (const chapter of Object.values(chapters).slice(0, 5)) {
          for (const [what, where, filter] of filters) {
            const wanted = (await rows(`select c.id from public.member_cases c where c.chapter_id = $1 and c.id = any ($2::uuid[]) and (${where})${where.includes("$3") ? "" : " and ($3::uuid[] is null or true)"} order by c.updated_at desc, c.id`,
              [chapter, readable, named])).map((row) => row.id);
            const found = await find(chapter, filter, filter.named && named.length ? named : null);
            expect([found.total, found.ids], `${who} ${session} ${what} in ${chapter.split("-")[1]}`).toEqual([wanted.length, wanted.slice(0, 50)]);
            if (wanted.length > 50) {
              expect((await find(chapter, filter, null, 1)).ids).toEqual(wanted.slice(50, 100));
              seen.secondPage += 1;
            }
            seen.compared += 1;
            if (what === "everything") any += wanted.length;
            if (what === "restricted") seen.restricted += wanted.length;
            if (what === "a name" && named.length) seen.names += wanted.length;
            seen[wanted.length ? "some" : "none"] += 1;
          }
        }
        if (!any) nothing.push(`${who} ${session}`);
        totals[`${who} ${session}`] = any;
        if (session === "PIN") { await query("reset role"); await query("rollback to savepoint pin_session"); }
      }
    }
    // Worth something: many answers of each kind, and the readers who must get nothing.
    expect(seen.compared).toBeGreaterThan(1500);
    expect(seen.some).toBeGreaterThan(120);
    expect(seen.restricted).toBeGreaterThan(20);
    expect(seen.names).toBeGreaterThan(20);
    expect(seen.secondPage).toBeGreaterThan(0);
    for (const who of ["member first step", "northCoordinator first step", "president first step", "northCoordinator PIN", "president PIN", "admin PIN"]) expect(nothing).toContain(who);
    // Who stands in for the coordinator finds that chapter's cases while the term runs, and not afterwards.
    expect(totals["actingCoordinator full"]).toBeGreaterThan(20);
    expect(totals["formerActingCoordinator full"]).toBe(0);
    expect(totals).toHaveProperty("regionalRep full");
    // A suspended union: the function closes with the table, for everybody.
    await claims(null);
    await query("savepoint suspended");
    await query("update public.organizations set status = 'suspended' where id = $1", [org]);
    for (const who of everybody()) {
      await claims(who);
      const readable = (await asSignedIn("select id from public.member_cases")).map((row) => row.id);
      let total = 0;
      for (const chapter of Object.values(chapters).slice(0, 5)) total += (await find(chapter)).total;
      expect(total, `${who} in a suspended union`).toBe(readable.length);
      if (["northCoordinator", "actingCoordinator"].includes(who)) expect(total, who).toBe(0);
    }
    await query("reset role");
    await query("rollback to savepoint suspended");
    // Another union, another chapter, and somebody whose membership has ended.
    await claims("foreignSteward");
    for (const chapter of [chapters.home, chapters.north, chapters.south, chapters.beside]) expect(await find(chapter)).toEqual({ total: 0, ids: [] });
    await claims("northCoordinator");
    expect(await find(chapters.foreign)).toEqual({ total: 0, ids: [] });
    expect((await find(chapters.north)).total).toBeGreaterThan(20);
    await claims("leftUnion");
    const own = (await asSignedIn("select id from public.member_cases")).map((row) => row.id);
    for (const chapter of Object.values(chapters).slice(0, 5)) for (const id of (await find(chapter)).ids) expect(own).toContain(id);
    // The coordinator of the chapter whose membership ends today finds nothing from then on.
    await claims(null);
    await query("savepoint ended");
    await query("update public.organization_memberships set status = 'revoked', revoked_at = now() where organization_id = $1 and user_id = $2", [org, people.northCoordinator.id]);
    await query("update public.member_chapter_memberships set status = 'revoked', revoked_at = now() where user_id = $1", [people.northCoordinator.id]);
    await claims("northCoordinator");
    expect((await asSignedIn("select id from public.member_cases")).length).toBe((await find(chapters.north)).total);
    expect((await find(chapters.north)).total).toBe(0);
    await query("reset role");
    await query("rollback to savepoint ended");
    // Nobody without a login, and no other role of the site, may call it.
    const [rights] = await rows(`select has_function_privilege('anon', f, 'execute') as anon, has_function_privilege('service_role', f, 'execute') as service,
      has_function_privilege('authenticated', f, 'execute') as signed_in from (select 'public.find_chapter_cases(text,text,uuid[],text,text,text,boolean,integer)'::regprocedure::oid as f) x`);
    expect(rights).toEqual({ anon: false, service: false, signed_in: true });
    await claims(null);
    await query("savepoint nobody");
    await expect(find(chapters.north)).rejects.toMatchObject({ code: "42501" });
    await query("rollback to savepoint nobody");
    await query("rollback to savepoint more_people");
    for (const who of ["regionalRep", "actingCoordinator", "formerActingCoordinator"]) delete people[who];
  }, runnerTimeout(240_000));

  // Everything a caller can learn: the answer, or the error with its message.
  const said = async (who, chapter, filter) => {
    await query("savepoint said");
    await claims(who);
    try { return JSON.stringify(await find(chapter, filter)); }
    catch (error) { return `${error.code} ${error.message}`; }
    finally { await query("rollback to savepoint said"); await query("release savepoint said"); }
  };
  const write = async (id, words) => {
    await claims(null);
    await query("set local session_replication_role = replica");
    for (const [column, value] of Object.entries(words)) await query(`update public.member_cases set ${column} = $2 where id = $1`, [id, value]);
    await query("set local session_replication_role = origin");
  };

  // With the caller's own pattern, text ending in a backslash failed only when a hidden title held it.
  it("answers the same whether or not a case the caller may not open holds the text", async () => {
    await claims(null);
    await query("savepoint hidden");
    // Restricted, nobody's assignment, no grant: the member's own, and closed to all of these.
    const outsiders = ["foreignSteward", "besideMember", "member", "emptyUnitSteward", "localSteward", "northCoordinator", "advisor"];
    await query("set local session_replication_role = replica");
    const [hidden] = await rows(`insert into public.member_cases(user_id,reference,title,case_type,step,status,organization_id,chapter_id,is_restricted,restriction_reason,restricted_at,updated_at)
      values ($1,'H-1','Plain','other','Plain','active',$2,$3,true,'Fictional reason',now(),now()) returning id`, [plain[20], org, chapters.north]);
    await query("set local session_replication_role = origin");
    for (const who of outsiders) {
      await claims(who);
      expect(await asSignedIn("select id from public.member_cases where id = $1", [hidden.id]), who).toEqual([]);
    }
    const texts = ["Quillfeather", "Quillfeather\\", "\\", "\\\\", "Quill\\feather", "Quill%", "Quill_eather", "%", "_", "\"Quillfeather\"", "'", "quillf", "Quillfeather\\%", "%Quillfeather\\"];
    const asked = [...texts.flatMap((text) => [{ text }, { step: text }, { text, step: text }, { text, restricted: true }]), {}, { restricted: true }, { type: "Quillfeather" }, { status: "resolved" }];
    const answers = async () => {
      const out = {};
      for (const who of outsiders) for (const filter of asked) out[`${who} ${JSON.stringify(filter)}`] = await said(who, chapters.north, filter);
      return out;
    };
    const without = await answers();
    const worlds = [
      { title: "Quillfeather and more", step: "Quillfeather and more" }, { reference: "Quillfeather\\", title: "'Quill%' \"Quillfeather\" \\ _", step: "Quillfeather\\" },
      { case_type: "Quillfeather", status: "resolved" }, { updated_at: "2020-01-01" },
    ];
    for (const words of worlds) {
      await write(hidden.id, words);
      expect(await answers(), JSON.stringify(words)).toEqual(without);
    }
    // No text makes the function fail, and the same questions do find the case for the person it belongs to.
    for (const [question, answer] of Object.entries(without)) expect(answer, question).toMatch(/^\{"/u);
    await claims(null);
    people.owner = { id: plain[20], session: randomUUID() };
    await query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1,$2,'aal2',now(),now())", [people.owner.session, people.owner.id]);
    for (const filter of [{ text: "Quillfeather\\" }, { step: "Quillfeather\\" }, { text: "\"Quillfeather\"" }, { type: "Quillfeather" }]) {
      expect(JSON.parse(await said("owner", chapters.north, filter)), JSON.stringify(filter)).toEqual({ total: 1, ids: [hidden.id] });
    }
    delete people.owner;
    await query("reset role");
    await query("rollback to savepoint hidden");
  }, runnerTimeout(180_000));

  it("takes a backslash, a percent sign, an underscore, a star and quotes for themselves", async () => {
    await claims("northCoordinator");
    const [one, other] = (await find(chapters.north, { restricted: false })).ids;
    await claims(null);
    await query("savepoint plain_text");
    const words = "50% of \"North\\West\" A_1, *late* 'shift'\\";
    await write(one, { title: words, step: words });
    // What each sign would also find if it stood for something else.
    const near = "50 or more of \"NorthWest\" AB1 later shift";
    await write(other, { title: near, step: near });
    await claims("northCoordinator");
    for (const typed of ["50% of", "North\\West", "A_1", "*late*", "'shift'", "1, *", "shift'\\", "\\", "\"North\\", "a_1", words]) {
      expect(await find(chapters.north, { text: typed }), typed).toEqual({ total: 1, ids: [one] });
      expect(await find(chapters.north, { step: typed }), typed).toEqual({ total: 1, ids: [one] });
    }
    for (const typed of ["NorthWest", "AB1 later"]) expect(await find(chapters.north, { text: typed }), typed).toEqual({ total: 1, ids: [other] });
    for (const typed of ["%West", "N_rthWest", "50*of", "North\\\\West"]) expect(await find(chapters.north, { text: typed }), typed).toEqual({ total: 0, ids: [] });
    await query("reset role");
    await query("rollback to savepoint plain_text");
  }, runnerTimeout(60_000));

  it("keeps a case with its own chapter's coordinator while the member has another chapter open", async () => {
    await claims("northCoordinator");
    const answers = Object.fromEntries((await rows("select case_id, staff_can_read, readable from private.case_reads_for_caller($1::uuid[])", [Object.values(moved)]))
      .map((row) => [Object.keys(moved).find((name) => moved[name] === row.case_id), row.staff_can_read && row.readable]));
    const shared = (await rows("select id from public.list_share_case_destinations(100)")).map((row) => row.id);
    // Somebody who left the chapter and not the union stays with the chapter's coordinator.
    for (const name of ["northOpen north", "besideOpen north", "leftNorth north", "stayedNorth north", "abroad north"]) {
      expect(answers[name], name).toBe(true);
      expect(shared, name).toContain(moved[name]);
    }
    for (const name of ["northOpen beside", "besideOpen beside", ...Object.keys(moved).filter((key) => key.endsWith("restricted"))]) {
      expect(answers[name], name).toBe(false);
      expect(shared, name).not.toContain(moved[name]);
    }
  });

  it("keeps a case in the lists of the coordinator of the unit its member was in, also the default unit, which names nobody", async () => {
    for (const [who, kept, not] of [["unitCoordinator", "leftNorth north", "stayedNorth north"], ["defaultUnitCoordinator", "stayedNorth north", "leftNorth north"]]) {
      await claims(who);
      const reads = async (name) => (await rows("select staff_can_read and readable and coordinated as every from private.case_reads_for_caller($1::uuid[])", [[moved[name]]]))[0].every;
      const shared = (await rows("select id from public.list_share_case_destinations(100)")).map((row) => row.id);
      expect([who, await reads(kept), shared.includes(moved[kept])]).toEqual([who, true, true]);
      expect([who, await reads(not), shared.includes(moved[not])]).toEqual([who, false, false]);
    }
  });

  it("answers the sets as the one-person and one-record rules do", async () => {
    const targets = Object.values(people).map((row) => row.id).concat(plain);
    for (const who of everybody()) {
      await claims(who);
      const [visible] = await rows(`select array(select id from private.caller_visible_member_ids() id where id = any ($1::uuid[]) order by 1) as many,
        array(select id from unnest($1::uuid[]) id where private.caller_may_see_member(id) group by 1 order by 1) as one`, [targets]);
      expect(visible.many, who).toEqual(visible.one);
      for (const role of ["steward", "coordinator", "advisor", "admin", "vp"]) {
        const [seen] = await rows(`select array(select id from private.staff_seen_member_ids($2) id where id = any ($1::uuid[]) order by 1) as many,
          array(select id from unnest($1::uuid[]) id where public.staff_can_see_user(id, $2) group by 1 order by 1) as one`, [targets, role]);
        expect(seen.many, `${who} ${role}`).toEqual(seen.one);
      }
      const [readable] = await rows(`select array(select id from private.readable_coordination_record_ids() id where id = any ($1::uuid[]) order by 1) as many,
        array(select id from unnest($1::uuid[]) id where private.organization_coordination_can_read(id) order by 1) as one`, [records]);
      expect(readable.many, who).toEqual(readable.one);
    }
  }, runnerTimeout(60_000));

  it("never leaves out somebody the exact rule reaches: roles, named people and staff", async () => {
    await claims(null);
    const actors = Object.values(people).map((row) => row.id);
    const targets = [...actors, ...plain];
    const missed = await rows(`with held as materialized (
        select actor, role, chapter, private.person_may_hold_role(actor, role) as may, private.role_covers_unlisted(actor, chapter, role) as unlisted,
          array(select private.role_listed_people(actor, chapter, role)) as listed,
          actor = any (array(select private.staff_role_holders(chapter, array[role]))) as holder
        from unnest($1::uuid[]) actor cross join unnest(array['steward','coordinator','advisor','admin','vp','secretary']) role cross join unnest($2::text[]) chapter)
      select actor, role, chapter, target from held cross join unnest($3::uuid[]) target
      where not (may and holder and (unlisted or target = any (listed))) and private.actor_role_covers_member(actor, chapter, role, target, true)`,
    [actors, Object.values(chapters).slice(0, 5), targets]);
    expect(missed).toEqual([]);
    const staff = await rows(`with holders as materialized (
        select chapter, array(select private.staff_role_holders(chapter, array['steward','coordinator','advisor','admin','vp'])) as ids from unnest($2::text[]) chapter)
      select actor, chapter from holders cross join unnest($1::uuid[]) actor
      where not actor = any (ids) and private.actor_has_chapter_staff_role(actor, chapter)`, [targets, Object.values(chapters).slice(0, 5)]);
    expect(staff).toEqual([]);
    const [reached] = await rows(`select count(*)::integer as many from unnest($1::uuid[]) actor cross join unnest($2::uuid[]) target
      where private.actor_role_covers_member(actor, $3, 'steward', target, true)`, [actors, targets, chapters.north]);
    expect(reached.many).toBeGreaterThan(50);
  }, runnerTimeout(120_000));

  // #16383: three searches that asked the rule about one person or one form for
  // everybody with the name. The former bodies come from the undo of that file.
  describe("the name searches of #16383", () => {
    const file = "name_searches_in_a_very_large_chapter";
    const later = functions(loadMigrationSql(file));
    const earlier = functions(readFileSync(new URL(`../supabase/rollback/${findMigrationName(file)}`, import.meta.url), "utf8"));
    const install = async (bodies) => { await query("reset role"); for (const { text } of bodies) await query(text.replace(/^CREATE FUNCTION/u, "CREATE OR REPLACE FUNCTION")); };

    beforeAll(async () => {
      await claims(null);
      await query("savepoint searches");
      await query("set local session_replication_role = replica");
      // A grievance form of every kind of member, with and without its union and its case, and a co-signed one.
      for (const who of ["northOpen", "besideOpen", "leftNorth", "stayedNorth", "abroad", "leftUnion", "southMember", "besideMember", "homeMember", "foreignMember", "unitSteward", "groupSteward"]) {
        for (const [template, tenant, status] of [["grievance", org, "submitted"], ["grievance", null, "in_review"], ["alliance_grievance", org, "submitted"], ["alt_work", null, "submitted"]]) {
          await query("insert into public.member_forms(user_id,template_key,template_version,status,answers,organization_id,submitted_at) values ($1,$2,1,$3,'{}',$4,now() - make_interval(mins => $5::integer))",
            [people[who].id, template, status, tenant, who.length]);
        }
      }
      for (const [name, id] of Object.entries(moved)) {
        await query("insert into public.member_forms(user_id,template_key,template_version,status,answers,organization_id,case_id,submitted_at) values ($1,'grievance',1,'submitted','{}',$2,$3,null)", [people[name.split(" ")[0]].id, org, id]);
      }
      const signed = (await rows("insert into public.member_forms(user_id,template_key,template_version,status,answers,organization_id,submitted_at) values ($1,'alliance_grievance',1,'submitted','{}',$2,now()) returning id", [plain[20], org]))[0].id;
      await query("insert into public.member_form_cosigners(form_id,invited_email,cosigner_user_id,status,invited_by) values ($1,'one@example.invalid',$2,'accepted',$4),($1,'two@example.invalid',$3,'invited',$4)", [signed, people.localSteward.id, people.unitSteward.id, plain[20]]);
      await query("set local session_replication_role = origin");
      await query("analyze public.member_forms");
    }, runnerTimeout(60_000));

    afterAll(async () => { await query("rollback to savepoint searches").catch(() => {}); });

    it("reads the list of open forms as the row policies do, for every person", async () => {
      const sizes = {};
      for (const who of everybody()) {
        for (const aal of ["aal2", "aal1"]) {
          await claims(who, aal);
          await query("set local role authenticated");
          for (const status of ["all", "submitted", "in_review"]) {
            const many = await rows("select id, user_id, submitted_at from private.steward_open_forms_for_caller($1) order by id", [status]);
            const one = await rows("select id, user_id, submitted_at from public.member_forms where status in ('submitted','in_review') and ($1 = 'all' or status = $1) order by id", [status]);
            expect(many, `${who} ${aal} ${status}`).toEqual(one);
            if (aal === "aal2" && status === "all") sizes[who] = one.length;
          }
        }
      }
      // Somebody reads many, somebody few, somebody none; units, committees and groups each differ.
      expect(Math.max(...Object.values(sizes)), JSON.stringify(sizes)).toBeGreaterThan(20);
      expect(new Set(Object.values(sizes)).size, JSON.stringify(sizes)).toBeGreaterThan(5);
    }, runnerTimeout(120_000));

    it("finds the same people and forms, in the same order, as the former bodies, for every person", async () => {
      const names = ["fictional", "MEMBER", "steward", "Fictional member 03", "coordinator", "n", "%", "\u0301", "nobody-has-this"];
      const ASKED = [
        ...names.map((name) => ["cases", "select public.list_case_member_candidates($1) as v", [name]]),
        ...names.map((name) => ["people", "select public.search_coordinator_people_candidates($1,$2) as v", [chapters.list, name]]),
        ...[...names, null, " "].map((name) => ["forms", "select * from public.list_steward_forms('all',$1)", [name]]),
        ["forms", "select * from public.list_steward_forms('in_review',null,'newest')", []],
        ["forms", "select * from public.list_steward_forms('submitted','fictional','newest',null,null,3)", []],
        // The second page, by the last row of the first; then one after the forms without a date.
        ["forms", "select second.* from (select * from public.list_steward_forms('all',null,'oldest',null,null,4) offset 3) last cross join lateral public.list_steward_forms('all',null,'oldest',last.submitted_at,last.id,5) second", []],
        ["forms", "select * from public.list_steward_forms('all',null,'oldest',null,$1,5)", ["00000000-0000-4000-8000-000000000000"]],
      ];
      const answers = async () => {
        const out = [];
        for (const who of everybody()) {
          for (const [n, [kind, statement, args]] of ASKED.entries()) {
            await claims(who, n % 7 === 6 ? "aal1" : "aal2");
            await query("savepoint one_search");
            let answer;
            try {
              await query("set local role authenticated");
              answer = await rows(statement, args);
            } catch (error) {
              answer = { refused: error.code, message: error.message };
            }
            out.push({ who, kind, asked: `${statement} ${JSON.stringify(args)}`, answer });
            await query("rollback to savepoint one_search");
            await query("release savepoint one_search");
          }
        }
        await claims(null);
        return out;
      };
      await query("savepoint search_bodies");
      await install(later);
      const after = await answers();
      await install(earlier);
      const before = await answers();
      await query("rollback to savepoint search_bodies");
      expect(after).toHaveLength(before.length);
      for (const [n, row] of before.entries()) expect(after[n], `${row.who}: ${row.asked}`).toEqual(row);
      // The comparison is worth something: full lists, short lists, empty lists and refusals of each kind.
      for (const kind of ["cases", "people", "forms"]) {
        const sizes = before.filter((row) => row.kind === kind).map((row) => (row.answer.refused ? "refused" : (kind === "forms" ? row.answer : row.answer[0].v).length));
        expect([sizes.includes("refused"), sizes.includes(0), new Set(sizes).size > (kind === "people" ? 3 : 5)], `${kind} ${[...new Set(sizes)]}`).toEqual([true, true, true]);
        if (kind !== "forms") expect(sizes, kind).toContain(20);
      }
    }, runnerTimeout(180_000));

    it("asks the rule until the list is full, not about everybody with the name", async () => {
      await claims(null);
      await query("savepoint asked_rules");
      await query("set local track_functions = 'all'");
      await install(later);
      const calls = async (name) => Number((await rows("select coalesce(sum(calls),0)::integer as calls from pg_catalog.pg_stat_xact_user_functions where schemaname = 'private' and funcname = $1", [name]))[0].calls);
      const during = async (who, name, statement, args) => {
        await claims(who);
        const start = await calls(name);
        const [{ v }] = await rows(statement, args);
        return { listed: v.length, asked: (await calls(name)) - start };
      };
      expect(await during("northCoordinator", "coordinator_people_target_allowed", "select public.search_coordinator_people_candidates($1,'fictional') as v", [chapters.list])).toEqual({ listed: 20, asked: 20 });
      // Up to three roles for each of the 20.
      const cases = await during("northCoordinator", "chapter_case_intake_role_allows", "select public.list_case_member_candidates('fictional') as v");
      expect(cases.listed).toBe(20);
      expect(cases.asked).toBeLessThanOrEqual(60);
      // The rule about one form: only for the rows of the page, which come through the policies.
      await claims("carriedSteward");
      const start = await calls("member_form_scope_and_identity_allowed");
      await query("set local role authenticated");
      const page = await rows("select id, total_count from public.list_steward_forms('all',null,'oldest',null,null,2)");
      await query("reset role");
      expect(page).toHaveLength(2);
      expect(Number(page[0].total_count)).toBeGreaterThan(10);
      expect((await calls("member_form_scope_and_identity_allowed")) - start).toBeLessThan(10);
      await query("rollback to savepoint asked_rules");
    });
  });

  // Every changed read as each person, by the bodies in place now.
  const READS = () => ({
    badges: ["select public.get_steward_badge_counts() - 'generatedAt' as v"],
    share: ["select * from public.list_share_case_destinations(100)"],
    shareTwo: ["select * from public.list_share_case_destinations(2)"],
    steps: ["select * from public.casework_dashboard_open_cases_by_step()"],
    assignees: ["select * from public.casework_dashboard_open_cases_by_assignee()"],
    overdue: ["select * from public.casework_dashboard_overdue_deadlines()"],
    dueSoon: ["select * from public.casework_dashboard_deadlines_due_soon()"],
    dueCases: ["select * from public.casework_dashboard_deadline_cases('due', null, null)"],
    overdueCases: ["select * from public.casework_dashboard_deadline_cases('overdue', null, null)"],
    tiles: ["select public.casework_dashboard_open_case_tiles() as v"],
    legal: ["select public.casework_list_ulp_deadlines(50) as v"],
    taskAssignees: ["select * from public.list_chapter_task_assignees()"],
    owners: ["select * from public.list_intake_triage_owners()"],
    reports: ["select public.list_steward_open_intake_reports($1, 20) as v", [chapters.north]],
    seniority: ["select public.list_chapter_seniority($1) as v", [chapters.north]],
    seniorityMembers: ["select public.search_chapter_seniority_members($1, '') as v", [chapters.north]],
    seniorityImport: ["select public.import_chapter_seniority($1, $2::jsonb, false) as v", [chapters.north, JSON.stringify([{ email: "nobody@example.invalid", seniorityDate: "2015-04-20" }])]],
    windows: ["select public.list_chapter_bid_windows($1) as v", [chapters.north]],
    bids: ["select public.list_chapter_bid_window_bids($1) as v", [chapters.bids]],
    organizers: ["select public.list_member_event_organizer_candidates($1) as v", [event]],
    reviewers: ["select public.list_chapter_task_template_reviewers() as v"],
    automation: ["select public.mi1_get_automation_scope_options('task', $1) as v", [chapters.north]],
    automationAll: ["select public.mi1_get_automation_scope_options('task') as v"],
    coordination: ["select public.list_organization_coordination_records() as v"],
    coalition: ["select public.get_organization_coalition_decisions() as v"],
    extensions: ["select public.get_organization_coordination_extensions() as v"],
    workspace: ["select public.get_institutional_records_workspace() as v"],
    named: ["select public.list_conversation_named_items('', null, null, 'en') as v"],
    workload: ["select public.get_steward_workload_intelligence(12) - 'generatedAt' as v"],
    people: ["select public.get_coordinator_people_page($1, '{}'::jsonb) as v", [chapters.list]],
    appointments: ["select public.get_steward_appointments() as v"],
    history: ["select picked.id as of_case, entry.* from unnest($1::uuid[]) picked(id) cross join lateral public.casework_case_history(picked.id) entry order by picked.id, entry.event_id", [cases.slice(0, 24)]],
    archived: ["select * from public.list_archived_chapter_contacts($1, $2, 0, 26)", [chapters.north, org]],
  });

  const AUDITS = ["list_coordinator_case_audit", "list_member_case_assignment_audit", "list_casework_audit_events"];

  it("lists the same audit entries as the former bodies for every person, and by page, kind and case for one of each kind of reach", async () => {
    const kinds = ["note_added", "assigned", "draft_saved"];
    const nowhere = randomUUID(); // a case that does not exist, the same one in both rounds
    const answers = async () => {
      const out = {};
      for (const who of everybody()) {
        await claims(who);
        for (const [n, name] of AUDITS.entries()) {
          await query("savepoint one_list");
          try {
            const [{ all }] = await rows(`select public.${name}(200) as all`);
            out[`${who} ${name}`] = { all };
            if (![...readers, "advisor", "organizationCoordinator", "groupCoordinator"].includes(who)) continue;
            const [{ page, kind, one }] = await rows(`select public.${name}(7, now() - interval '20 hours', 0) as page, public.${name}(50, p_kind => $1) as kind,
              (select jsonb_agg(public.${name}(50, p_case_id => id) order by id) from unnest($2::uuid[]) id) as one`, [kinds[n], [...cases.slice(0, 12), ...Object.values(moved), nowhere]]);
            out[`${who} ${name}`] = { all, page, kind, one };
          } catch (error) {
            out[`${who} ${name}`] = { refused: error.code, message: error.message };
          } finally {
            await query("rollback to savepoint one_list");
            await query("release savepoint one_list");
          }
        }
      }
      await claims(null);
      return out;
    };
    await query("savepoint bodies");
    await query("reset role");
    for (const { text } of replayed) await query(text.replace(/^CREATE FUNCTION/u, "CREATE OR REPLACE FUNCTION"));
    const after = await answers();
    for (const name of AUDITS) await query(former.get(`public.${name}`).text);
    const before = await answers();
    await query("rollback to savepoint bodies");
    for (const key of Object.keys(before)) expect(after[key], key).toEqual(before[key]);
    for (const name of AUDITS) {
      const sizes = new Set(everybody().map((who) => before[`${who} ${name}`].all?.length ?? "refused"));
      // Somebody reads many entries, somebody none, and others something between.
      expect(Math.max(...[...sizes].filter(Number.isInteger)), name).toBeGreaterThan(20);
      expect(sizes.has(0), name).toBe(true);
      expect(sizes.size, name).toBeGreaterThan(3);
    }
  }, runnerTimeout(180_000));

  // One person of each kind of reach; the rules themselves are compared for everybody above.
  const readers = ["member", "unitSteward", "carriedSteward", "groupSteward", "northCoordinator", "admin"];

  async function snapshot() {
    const out = {};
    for (const who of readers) {
      for (const [name, [statement, args]] of Object.entries(READS())) {
        await claims(who);
        await query("savepoint one_read");
        try {
          await query("set local role authenticated");
          out[`${who} ${name}`] = await rows(statement, args);
        } catch (error) {
          out[`${who} ${name}`] = { refused: error.code, message: error.message };
        }
        await query("rollback to savepoint one_read");
        await query("release savepoint one_read");
      }
    }
    await claims(null);
    return out;
  }

  it("answers every changed read as the former bodies did, for one person of each kind of reach", async () => {
    // Both sets of bodies come from the two files, so a later migration that
    // changes one of these functions does not decide this comparison.
    await query("savepoint bodies");
    await query("reset role");
    for (const { text } of replayed) await query(text.replace(/^CREATE FUNCTION/u, "CREATE OR REPLACE FUNCTION"));
    const after = await snapshot();
    for (const { text } of former.values()) await query(text);
    const before = await snapshot();
    await query("rollback to savepoint bodies");
    for (const key of Object.keys(before)) {
      const read = key.split(" ").at(-1);
      expect(comparable(read, after[key]), key).toEqual(comparable(read, before[key]));
    }
    // No read is compared only as a refusal or an empty list.
    for (const name of Object.keys(READS())) {
      const answered = readers.filter((who) => Array.isArray(before[`${who} ${name}`]) && JSON.stringify(before[`${who} ${name}`]).length > 40);
      expect(answered.length, `${name}: ${JSON.stringify(readers.map((who) => before[`${who} ${name}`]?.message ?? "answered").slice(0, 40))}`).toBeGreaterThan(0);
    }
  }, runnerTimeout(300_000));
});

// @vitest-environment node
//
// PERF-UG-COORDINATOR-DESK-SERVER-READS-TAKE-FOUR-SECONDS-20261125 (#10112), slice 3.
//
// The migration runs two more SQL-language SECURITY DEFINER helpers on the
// per-case scope chain from PL/pgSQL, so their plans are kept for the session
// instead of being rebuilt on every call: organization_steward_scope_allows
// and chapter_grievance_steward_scope. Nothing else may change.
// 1. Static: each new body is `return (<query>)` around the predecessor's
//    query, byte for byte; each header keeps its signature (the p_target
//    default included), return type, volatility, security and search_path; no
//    grant, revoke, policy, table, index or trigger moves; the predecessor
//    guard pins the definition Main installs. organization_steward_scope_allows
//    alone adds SET plan_cache_mode TO 'force_generic_plan': a null p_target
//    made PL/pgSQL's plan cache build a custom plan on every call.
// 2. Live (disposable database, one transaction, rolled back): on a fixture
//    with a carried-over, a unit-assigned and an unverified organization
//    steward, an organization steward in a chapter opened after the
//    assignment, chapter, unit-scoped and local-breadth stewards, a chapter
//    whose stewards may not see grievances, coordinators and oversight roles,
//    a revoked target membership, another organization and a null actor, both
//    helpers return the same value as their predecessors for every caller,
//    session level (aal2 and aal1), actor, chapter and target, and the desk
//    reads that reach them return the same result for every caller at both
//    levels. The predecessors are replayed verbatim from their migration
//    inside a savepoint, and their definitions are checked against the guard.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";
import { findMigrationName, loadMigrationSql, migrationFiles, stripComments } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures, scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";
import { openStewardReadingLikeBefore } from "./helpers/steward-reading.js";

const SLUG = "steward_scope_helpers_keep_their_plans";
const raw = loadMigrationSql(SLUG);
const executable = stripComments(raw);
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

// [regprocedure, contract signature, predecessor migration slug, settings added]
const GENERIC = "plan_cache_mode=force_generic_plan";
const HELPERS = [
  ["private.organization_steward_scope_allows(uuid,text,uuid)", "private.organization_steward_scope_allows(p_actor uuid, p_chapter text, p_target uuid)", "stewards_require_unit_with_carry_over", [GENERIC]],
  ["private.chapter_grievance_steward_scope(text,uuid)", "private.chapter_grievance_steward_scope(p_chapter text, p_target uuid)", "stewards_require_unit_with_carry_over", []],
];
const settingClause = (setting) => {
  const [name, value] = setting.split("=");
  return ` set ${name} to '${value}'`;
};
const nameOf = (sig) => sig.slice(0, sig.indexOf("("));
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const declaration = (name) => new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+${escape(name)}\\s*\\(`, "giu");

// The statement that declares `name` in `sql` (the last one), through the
// dollar quote closing its body, and that body (the routine's prosrc).
function statement(sql, name) {
  const matches = [...sql.matchAll(declaration(name))];
  if (matches.length === 0) throw new Error(`${name} is not declared`);
  const start = matches.at(-1).index;
  const open = sql.toLowerCase().indexOf("as $function$", start);
  const close = sql.indexOf("$function$", open + "as $function$".length);
  const end = sql.indexOf(";", close);
  return {
    text: sql.slice(start, end + 1),
    header: sql.slice(start, open),
    src: sql.slice(open + "as $function$".length, close),
  };
}
const predecessor = (name, slug) => statement(loadMigrationSql(slug), name);
const wrapped = (src) => `\nbegin\n  return (${src.trimEnd().replace(/;$/u, "").trimEnd()}\n  );\nend;\n`;
const guardHash = (sig) => {
  const match = raw.match(new RegExp(`pg_get_functiondef\\('${escape(sig)}'::regprocedure\\)\\) is distinct from '([0-9a-f]{32})'`, "u"));
  if (!match) throw new Error(`no predecessor guard for ${sig}`);
  return match[1];
};

describe("steward scope helpers keep their plans (#10112 slice 3)", () => {
  it("sorts after its predecessor on Main and runs in one bounded transaction", () => {
    // Compared with the newest migration on Main when it was written, so later
    // migrations do not turn this red.
    expect(findMigrationName(SLUG) > findMigrationName("case_scope_helpers_keep_their_plans")).toBe(true);
    const statements = executable.trim();
    expect(statements.startsWith("begin;")).toBe(true);
    expect(statements.endsWith("commit;")).toBe(true);
    expect(executable).toContain("set local lock_timeout = '5s';");
    expect(executable).toContain("set local search_path = pg_catalog;");
  });

  it("replaces exactly the two helpers and moves no grant, policy, table, index or trigger", () => {
    expect([...executable.matchAll(/create\s+or\s+replace\s+function\s+([a-z_.]+)\s*\(/giu)].map((match) => match[1].toLowerCase()))
      .toEqual(HELPERS.map(([sig]) => nameOf(sig)));
    expect(executable).not.toMatch(/^\s*(grant|revoke)\b|\b(create|drop|alter)\s+(policy|table|index|trigger)\b|\bdrop\s+function\b|\balter\s+function\b/imu);
  });

  for (const [sig, , slug, settings] of HELPERS) {
    it(`${nameOf(sig)}: same header but PL/pgSQL, running the predecessor's query unchanged`, () => {
      const name = nameOf(sig);
      // The predecessor named here is the latest declaration before this
      // migration (a later migration that redefines the helper does not count).
      const declaring = migrationFiles().filter(({ name: file, sql }) => file < findMigrationName(SLUG)
        && declaration(name).test(stripComments(sql))).map(({ name: file }) => file);
      expect(declaring.at(-1)).toBe(findMigrationName(slug));
      const before = predecessor(name, slug);
      const after = statement(raw, name);
      expect(after.src).toBe(wrapped(before.src));
      const header = after.header.replace(/\s+/gu, " ").toLowerCase();
      const old = before.header.replace(/\s+/gu, " ").toLowerCase();
      expect(header).toBe(old.replace(/^create function /u, "create or replace function ").replace(" language sql ", " language plpgsql ")
        .replace(" set search_path to '' ", ` set search_path to ''${settings.map(settingClause).join("")} `));
      expect(old).toMatch(/ language sql /u);
      expect(old).toMatch(/ stable security definer /u);
      expect(old).toMatch(/ set search_path to '' /u);
      expect(raw).toContain(`raise exception 'unreviewed predecessor: ${sig}'`);
      expect(raw).toContain(`raise exception 'stale trigger receipt: ${sig}'`);
      expect(guardHash(sig)).toMatch(/^[0-9a-f]{32}$/u);
    });
  }

  it("refreshes each helper's contract entry", () => {
    for (const [, contractSig] of HELPERS) {
      const entry = contract.functions.find((row) => row.sig === contractSig);
      expect(entry, contractSig).toBeTruthy();
      expect(entry.secdef, contractSig).toBe(true);
      expect(entry.note, contractSig).toContain("#10112, 20261126133821");
      expect(entry.note, contractSig).toContain("PL/pgSQL");
    }
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const PREFIX = "f1011230";
const id = (prefix, n) => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = (n) => id(PREFIX, n);
const chapter = (n) => `${PREFIX}-ch-${n}`;
const AALS = ["aal2", "aal1"];

live("the two steward scope helpers and the desk reads that reach them answer as their predecessors did", () => {
  let db;
  let callers;
  let caseIds;
  let markedIds;
  let chapters;
  let targets;

  const claims = async (caller, aal = "aal2") => {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      caller ? JSON.stringify({ sub: caller.id, role: "authenticated", aal, session_id: caller.session }) : "",
    ]);
  };
  const value = async (query, args) => {
    await db.query("savepoint helper_call");
    try {
      const { rows } = await db.query(query, args);
      await db.query("release savepoint helper_call");
      return rows;
    } catch (error) {
      await db.query("rollback to savepoint helper_call");
      return { error: error.code };
    }
  };

  // Both helpers for every caller (and no caller) at both session levels, as
  // the definer would run them (postgres), with the caller's claims bound;
  // organization_steward_scope_allows also for every actor under no claims.
  async function helperSnapshot() {
    const out = {};
    for (const [who, caller] of [...Object.entries(callers), ["nobody", null]]) {
      for (const aal of AALS) {
        await claims(caller, aal);
        out[`${who}/${aal}`] = {
          grievance: await value("select c.ch, t.id target, private.chapter_grievance_steward_scope(c.ch, t.id) v from unnest($1::text[]) c(ch) cross join unnest($2::uuid[]) t(id) order by 1, 2", [[...chapters, null], targets]),
          scopeSelf: caller
            ? await value("select c.ch, t.id target, private.organization_steward_scope_allows($3, c.ch, t.id) v from unnest($1::text[]) c(ch) cross join unnest($2::uuid[]) t(id) order by 1, 2", [[...chapters, null], targets, caller.id])
            : [],
        };
      }
    }
    await claims(null);
    const actors = [...Object.values(callers).map((caller) => caller.id), null];
    out.byActor = {
      scope: await value("select a.id actor, c.ch, t.id target, private.organization_steward_scope_allows(a.id, c.ch, t.id) v from unnest($1::uuid[]) a(id) cross join unnest($2::text[]) c(ch) cross join unnest($3::uuid[]) t(id) order by 1, 2, 3", [actors, [...chapters, null], targets]),
      scopeDefault: await value("select a.id actor, c.ch, private.organization_steward_scope_allows(a.id, c.ch) v from unnest($1::uuid[]) a(id) cross join unnest($2::text[]) c(ch) order by 1, 2", [actors, [...chapters, null]]),
    };
    return out;
  }

  // The desk reads that reach the two helpers, as each caller, at both levels.
  async function readSnapshot() {
    const out = {};
    for (const [who, caller] of Object.entries(callers)) {
      for (const aal of AALS) {
        await claims(caller, aal);
        await db.query("set local role authenticated");
        out[`${who}/${aal}`] = {
          cases: await value("select id from public.member_cases where id = any($1::uuid[]) order by id", [caseIds]),
          kpis: await value("select public.get_coordinator_kpis() v"),
          list: await value("select id from public.list_coordinator_cases('all', null, null, 200)"),
          due: await value("select id from public.list_coordinator_cases('due', null, null, 200)"),
          nextCoordinator: await value("select public.get_case_queue_next_actions('coordinator', 100) v"),
          nextSteward: await value("select public.get_case_queue_next_actions('steward', 100) v"),
          updates: await value("select case_id, id, total_count from public.list_case_latest_updates($1::uuid[], 20) order by case_id, id", [caseIds]),
          privateSummaries: await value("select public.list_private_grievance_summaries() v"),
          identity: await value("select x.id, public.get_grievance_identity_visibility(x.id) v from unnest($1::uuid[]) x(id) order by x.id", [markedIds]),
          canSee: await value("select t.id, r.role, public.staff_can_see_user(t.id, r.role) v from unnest($1::uuid[]) t(id) cross join unnest(array['steward','coordinator']) r(role) order by 1, 2", [targets.filter(Boolean)]),
          advisor: await value("select public.get_advisor_overview() v"),
        };
        await db.query("reset role");
      }
    }
    return out;
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "steward-scope-helpers-keep-their-plans-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '120s'");
    await db.query("set local session_replication_role = replica");

    // Members 1-40 in five chapters of one organization (chapter = n mod 5),
    // 41-46 in a sixth chapter of a second organization.
    const orgId = id("f10112f3", 1);
    const otherOrg = id("f10112f3", 2);
    await db.query("insert into public.organizations(id,slug,name,status) values ($1,'steward-scope-10112','steward-scope-10112','active'),($2,'steward-scope-10112-other','steward-scope-10112-other','active')", [orgId, otherOrg]);
    await db.query(`insert into public.chapters(id,name,region,is_default,order_index,organization_id,slug)
      select '${PREFIX}-ch-'||n,'Steward scope chapter '||n,'scale',false,9710+n,case when n <= 5 then $1::uuid else $2::uuid end,'${PREFIX}-ch-'||n
      from generate_series(1, 6) n`, [orgId, otherOrg]);
    await openStewardReadingLikeBefore(db, [orgId, otherOrg]);
    const userSql = `('${PREFIX}-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid`;
    const chapterSql = "case when n > 40 then 6 else ((n - 1) % 5) + 1 end";
    await db.query(`insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,is_sso_user,is_anonymous)
      select ${userSql},'authenticated','authenticated','${PREFIX}-'||n||chr(64)||'example.invalid','{"provider":"email","providers":["email"]}','{}',now(),now(),false,false
      from generate_series(1, 46) n`);
    await db.query(`insert into public.member_profiles(id,first_name,full_name,initials,chapter_id,role_line,member_since,language,
        notification_prefs,dnd_enabled,quiet_hours_timezone,urgent_notifications_enabled,shortcut_keys,work_widget_order,created_at,updated_at)
      select ${userSql},'Steward','Steward scope member '||lpad(n::text,3,'0'),'SS','${PREFIX}-ch-'||(${chapterSql}),'Member',2020,'en','{}',false,'UTC',true,'{}','{}',now(),now()
      from generate_series(1, 46) n`);
    await db.query(`insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,joined_at)
      select ${userSql},'${PREFIX}-ch-'||(${chapterSql}),'active',true,now() from generate_series(1, 46) n`);
    await db.query(`insert into public.organization_memberships(organization_id,user_id,status)
      select case when n > 40 then $2::uuid else $1::uuid end,${userSql},'active' from generate_series(1, 46) n`, [orgId, otherOrg]);
    // Member 38 (chapter three) left the chapter: a revoked target membership.
    await db.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [user(38)]);

    // Hats: member n sits in chapter ((n - 1) % 5) + 1. Organization stewards
    // granted here are carried over by the migration backfill below; the
    // unit-assigned one is granted after it.
    const hats = {
      chapterSteward: { n: 1, chapterRole: "steward", chapter: 1 },
      carriedOrgSteward: { n: 2, organizationRole: "steward" },
      chapterCoordinator: { n: 3, chapterRole: "coordinator", chapter: 3 },
      orgCoordinator: { n: 4, organizationRole: "coordinator" },
      advisor: { n: 5, organizationRole: "advisor" },
      unitSteward: { n: 6, chapterRole: "steward", chapter: 2 },
      admin: { n: 8, organizationRole: "admin" },
      // A chapter-four steward whose chapter lets stewards read grievances in
      // the organization's other chapters (local breadth).
      localSteward: { n: 9, chapterRole: "steward", chapter: 4 },
      vp: { n: 10, organizationRole: "vp" },
      member: { n: 11 },
      // A carried-over organization steward with no verified second factor.
      unverifiedOrgSteward: { n: 13, organizationRole: "steward", noFactor: true },
      // A chapter-five steward; chapter five's stewards may not see grievances.
      closedSteward: { n: 15, chapterRole: "steward", chapter: 5 },
      foreignSteward: { n: 42, organizationRole: "steward", organization: otherOrg },
      foreignCoordinator: { n: 41, chapterRole: "coordinator", chapter: 6 },
    };
    callers = {};
    for (const [who, hat] of Object.entries(hats)) {
      const userId = user(hat.n);
      if (hat.organizationRole) {
        await db.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [hat.organization ?? orgId, userId, hat.organizationRole]);
      }
      if (hat.chapterRole) {
        for (const table of ["member_roles", "member_role_chapters"]) {
          await db.query(`insert into public.${table}(user_id,role,chapter_id,granted_by) values ($1,$2,$3,$1)`, [userId, hat.chapterRole, chapter(hat.chapter)]);
        }
      }
      if (!hat.noFactor) {
        await db.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,secret,created_at,updated_at) values (gen_random_uuid(),$1,'scope','totp','verified','scope',now(),now())", [userId]);
      }
      callers[who] = { id: userId, session: id("f1011256", hat.n) };
    }

    // Cases: [n, owner, chapter, fields].
    const cases = [
      [1, 11, 1, {}],
      [2, 16, 1, { steward: 1 }],
      [3, 21, 1, { restricted: true, steward: 1 }],
      [4, 23, 3, { restricted: true, coordinator: 3 }],
      [5, 18, 3, { marked: true }],
      [6, 38, 3, {}],
      [7, 14, 4, { marked: true, steward: 9 }],
      [8, 19, 4, {}],
      [9, 12, 2, { marked: true }],
      [10, 17, 2, { steward: 6 }],
      [11, 22, 2, { marked: true, steward: 6 }],
      [12, 20, 5, { marked: true }],
      [13, 25, 5, { status: "resolved" }],
      [14, 43, 6, { organization: otherOrg, marked: true }],
    ];
    caseIds = [];
    markedIds = [];
    for (const [n, owner, at, fields] of cases) {
      const caseId = id("f10112cb", n);
      caseIds.push(caseId);
      if (fields.marked) markedIds.push(caseId);
      await db.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,status,deadline,
          is_restricted,restriction_reason,restricted_at,steward_user_id,coordinator_user_id)
        values ($1,$2,$3,'Steward scope case','other',$4,$5,$6,current_date + $7::integer,$8,case when $8 then 'Fixture restriction' end,case when $8 then now() end,$9,$10)`,
      [caseId, user(owner), `steward-scope-10112-${n}`, fields.organization ?? orgId, chapter(at), fields.status ?? "active", n % 9,
        fields.restricted ?? false, fields.steward ? user(fields.steward) : null, fields.coordinator ? user(fields.coordinator) : null]);
      if (fields.marked) await db.query("insert into private.case_identity_privacy(case_id) values ($1)", [caseId]);
      await db.query("insert into public.member_case_updates(id,case_id,user_id,body,created_at) values ($1,$2,$3,'Steward scope note',now() - make_interval(mins => $4::integer))",
        [id("f101120b", n), caseId, user(owner), n]);
    }
    await db.query("insert into private.chapter_access_policies(chapter_id,steward_breadth,steward_grievances) values ($1,'local',true),($2,'chapter',false) on conflict (chapter_id) do update set steward_grievances=excluded.steward_grievances, steward_breadth=excluded.steward_breadth", [chapter(4), chapter(5)]);
    for (const org of [orgId, otherOrg]) {
      await db.query(
        "insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, 'features.casework.next_action_queue', 'true'::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value",
        [org]);
    }

    await db.query("set local session_replication_role = origin");
    // Every steward grant so far gets its migration assignment (carry-over).
    await migrateLegacyStewardFixtures(db);
    await scopeFixtureSteward(db, callers.unitSteward.id, chapter(2));
    // An organization steward granted after the backfill and assigned to one
    // shop of chapter two: members 17 and 22 work there, member 12 does not.
    const unitOrgSteward = user(7);
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'steward',$2)", [orgId, unitOrgSteward]);
    await db.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,secret,created_at,updated_at) values (gen_random_uuid(),$1,'scope','totp','verified','scope',now(),now())", [unitOrgSteward]);
    const shop = id("f10112c0", 1);
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$2,$3,'Steward scope shop')", [shop, orgId, chapter(2)]);
    await db.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3),($1,$2,$4)", [shop, chapter(2), user(17), user(22)]);
    // The table takes rows only from migrations and its own setter, so the
    // fixture writes the assignment with triggers off (no carry-over bit).
    await db.query("set local session_replication_role = replica");
    await db.query("insert into private.organization_steward_unit_assignments(organization_id,user_id,role,chapter_id,unit_id) values ($1,$2,'steward',$3,$4)", [orgId, unitOrgSteward, chapter(2), shop]);
    await db.query("set local session_replication_role = origin");
    callers.unitOrgSteward = { id: unitOrgSteward, session: id("f1011256", 7) };
    for (const caller of Object.values(callers)) {
      await db.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values ($1,$2,now(),now(),'aal2')", [caller.session, caller.id]);
    }
    // A chapter opened after the assignment: no organization steward holds a
    // unit there.
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Steward scope later chapter',$1,$2,9799)", [chapter(7), orgId]);
    await openStewardReadingLikeBefore(db, [orgId]);
    await db.query("insert into auth.users(id,email) values($1,$2)", [user(47), `${PREFIX}-47@example.invalid`]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name='Steward scope later member' where id=$1", [user(47), chapter(7)]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [orgId, user(47)]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user(47), chapter(7)]);
    chapters = [1, 2, 3, 4, 5, 6, 7].map(chapter);
    // Every member, an unknown person and no one.
    targets = [...Array.from({ length: 47 }, (_, n) => user(n + 1)), id("f10112ff", 99), null];
  }, runnerTimeout(180_000));

  afterAll(async () => {
    await db?.query("rollback").catch(() => {});
    await db?.end();
  });

  it("covers every branch the helpers decide on", async () => {
    await claims(null);
    const one = async (query, args) => (await db.query(query, args)).rows[0].v;
    const allows = (actor, at, target) => one("select private.organization_steward_scope_allows($1,$2,$3) v", [actor, at, target]);
    // Carried over: chapter-wide coverage, with or without a target.
    expect(await allows(callers.carriedOrgSteward.id, chapter(1), null)).toBe(true);
    // A chapter opened after the assignment: no coverage.
    expect(await allows(callers.carriedOrgSteward.id, chapter(7), user(47))).toBe(false);
    // Unit-assigned: only members of the shop, and never without a target.
    expect(await allows(callers.unitOrgSteward.id, chapter(2), user(17))).toBe(true);
    expect(await allows(callers.unitOrgSteward.id, chapter(2), user(12))).toBe(false);
    expect(await allows(callers.unitOrgSteward.id, chapter(2), null)).toBe(false);
    // No verified second factor while the organization requires one.
    expect(await allows(callers.unverifiedOrgSteward.id, chapter(1), null)).toBe(false);
    expect(await one("select private.staff_mfa_required($1) v", [id("f10112f3", 1)])).toBe(true);
    const grievance = async (caller, at, target, aal = "aal2") => {
      await claims(caller, aal);
      const result = await one("select private.chapter_grievance_steward_scope($1,$2) v", [at, target]);
      await claims(null);
      return result;
    };
    // The local-breadth arm: a chapter-four steward in chapter one.
    expect(await grievance(callers.localSteward, chapter(1), user(16))).toBe(true);
    expect(await grievance(callers.closedSteward, chapter(1), user(16))).toBe(false);
    // Revoked target membership, and the session level.
    expect(await grievance(callers.carriedOrgSteward, chapter(3), user(38))).toBe(false);
    expect(await grievance(callers.carriedOrgSteward, chapter(3), user(18))).toBe(true);
    expect(await grievance(callers.carriedOrgSteward, chapter(3), user(18), "aal1")).toBe(false);
  }, runnerTimeout(60_000));

  it("gives the same answers, row for row, for every helper, caller, level and argument, and the same desk reads", async () => {
    const helpersAfter = await helperSnapshot();
    const readsAfter = await readSnapshot();
    const installed = (await db.query(
      "select p.oid::regprocedure::text sig, l.lanname, p.proconfig from pg_proc p join pg_language l on l.oid = p.prolang where p.oid = any($1::regprocedure[])",
      [HELPERS.map(([sig]) => sig)])).rows;
    for (const [sig, , , settings] of HELPERS) {
      const row = installed.find((entry) => entry.sig === sig);
      expect(row?.lanname, sig).toBe("plpgsql");
      expect(row.proconfig, sig).toEqual(['search_path=""', ...settings]);
    }

    await db.query("savepoint predecessors");
    try {
      await db.query("reset role");
      for (const [sig, , slug] of HELPERS) {
        const text = predecessor(nameOf(sig), slug).text.replace(/^create\s+function/iu, "create or replace function");
        await db.query(text);
        await db.query("set local search_path = pg_catalog");
        const { rows: [{ md5, lang }] } = await db.query(
          "select md5(pg_get_functiondef(p.oid)) md5, l.lanname lang from pg_proc p join pg_language l on l.oid = p.prolang where p.oid = $1::regprocedure", [sig]);
        await db.query("reset search_path");
        // Exactly the definition the guard pins (Main's), back in SQL.
        expect(md5, sig).toBe(guardHash(sig));
        expect(lang, sig).toBe("sql");
      }
      // #14648: a whole-local steward now also
      // needs the target chapter's own steward-reading setting. The predecessor
      // gets that one condition back, so this comparison stays about the plan.
      const scopeText = predecessor("private.chapter_grievance_steward_scope", "stewards_require_unit_with_carry_over").text
        .replace(/^create\s+function/iu, "create or replace function");
      const localJoin = "policy.steward_breadth='local' and policy.steward_grievances";
      expect(scopeText.split(localJoin)).toHaveLength(2);
      await db.query(scopeText.replace(localJoin, `${localJoin}
            join private.chapter_access_policies target_policy on target_policy.chapter_id=c.id and target_policy.steward_grievances`));
      const helpersBefore = await helperSnapshot();
      const readsBefore = await readSnapshot();
      expect(Object.keys(helpersAfter)).toEqual(Object.keys(helpersBefore));
      for (const key of Object.keys(helpersAfter)) {
        for (const part of Object.keys(helpersAfter[key])) {
          expect(helpersAfter[key][part], `${key} ${part}`).toEqual(helpersBefore[key][part]);
        }
      }
      expect(Object.keys(readsAfter)).toEqual(Object.keys(readsBefore));
      for (const key of Object.keys(readsAfter)) {
        for (const part of Object.keys(readsAfter[key])) {
          expect(readsAfter[key][part], `${key} ${part}`).toEqual(readsBefore[key][part]);
        }
      }
    } finally {
      await db.query("rollback to savepoint predecessors");
    }

    // Not vacuous: both answers occur, at both levels, and the desk reads
    // return data for the coordinators and stewards at aal2.
    const flat = (rows) => (Array.isArray(rows) ? rows.map((row) => row.v) : []);
    for (const aal of AALS) {
      const answers = Object.entries(helpersAfter).filter(([key]) => key.endsWith(`/${aal}`)).flatMap(([, snapshot]) => flat(snapshot.grievance));
      expect(new Set(answers), aal).toEqual(new Set(aal === "aal2" ? [true, false] : [false]));
    }
    expect(flat(helpersAfter["unitOrgSteward/aal2"].scopeSelf)).toEqual(expect.arrayContaining([true, false]));
    expect(flat(helpersAfter.byActor.scope)).toEqual(expect.arrayContaining([true, false]));
    expect(flat(helpersAfter.byActor.scopeDefault)).toEqual(expect.arrayContaining([true, false]));
    expect(readsAfter["orgCoordinator/aal2"].list.length).toBeGreaterThan(0);
    // #13913: the KPI counts are floored (never under 25); byStep still lists
    // every group, so it shows the coordinator's open cases were counted.
    expect(readsAfter["chapterCoordinator/aal2"].kpis[0].v.byStep.length).toBeGreaterThan(0);
    expect(readsAfter["carriedOrgSteward/aal2"].cases.length).toBeGreaterThan(0);
    expect(readsAfter["member/aal2"].kpis).toEqual({ error: "42501" });
    // At aal1 a staff caller with a verified factor reads no desk.
    expect(readsAfter["chapterCoordinator/aal1"].kpis).toEqual({ error: "42501" });
  }, runnerTimeout(300_000));
});

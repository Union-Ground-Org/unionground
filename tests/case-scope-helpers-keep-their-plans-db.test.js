// @vitest-environment node
//
// PERF-UNIONGROUND-COORDINATOR-DESK-SERVER-READS-TAKE-FOUR-SECONDS-20261125 (#10112), slice 2.
//
// The migration runs eight SQL-language SECURITY DEFINER access helpers on the
// per-case scope chain from PL/pgSQL, so their plans are kept for the session
// instead of being rebuilt on every call. Nothing else may change.
// 1. Static: each new body is `return (<query>)` (or `return query <query>`
//    for the set-returning helper) around the predecessor's query, byte for
//    byte; each header keeps its signature, return type, volatility, security
//    and search_path; no grant, revoke, policy, table, index or trigger moves;
//    the predecessor guard pins every definition Main installs.
// 2. Live (disposable database, one transaction, rolled back): on a fixture
//    with an unassigned and an assigned organization steward, a unit-scoped
//    steward, chapter and organization coordinators, oversight roles, a
//    granted and a revoked grant, a member with no role, a privacy-marked
//    case, a learning-period case, cases in another chapter and another
//    organization, and a null actor, every helper returns the same value (or
//    the same rows) as its predecessor for every caller and argument, and the
//    Coordinator desk's reads return the same result for every caller at aal2
//    and at aal1 (tooling ledger 943: the reads were compared at aal2 only). The
//    predecessors are replayed verbatim from their migrations inside a
//    savepoint, and their definitions are checked against the guard's hashes.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";
import { findMigrationName, loadMigrationSql, migrationFiles, stripComments } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures, scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const SLUG = "case_scope_helpers_keep_their_plans";
const raw = loadMigrationSql(SLUG);
const executable = stripComments(raw);
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

// [regprocedure, contract signature, predecessor migration slug, set-returning]
const HELPERS = [
  ["private.organization_steward_unassigned(uuid,text)", "private.organization_steward_unassigned(p_actor uuid, p_chapter text)", "stewards_require_unit_with_carry_over", false],
  ["private.steward_assignment_scopes(uuid,text)", "private.steward_assignment_scopes(p_actor uuid, p_chapter text)", "stewards_require_unit_with_carry_over", true],
  ["private.actor_case_scope_and_identity_allowed(uuid,public.member_cases)", "private.actor_case_scope_and_identity_allowed(p_actor uuid, p_case member_cases)", "stewards_require_unit_with_carry_over", false],
  ["public.member_has_role(text[])", "public.member_has_role(p_roles text[])", "mi1_role_transition_and_contract_repairs", false],
  ["private.case_scope_and_identity_allowed(public.member_cases)", "private.case_scope_and_identity_allowed(p_case member_cases)", "learning_period_case_records", false],
  ["private.member_case_row_visible(public.member_cases)", "private.member_case_row_visible(p_case member_cases)", "unit_committee_scoped_access", false],
  ["private.casework_staff_can_access(uuid)", "private.casework_staff_can_access(p_case_id uuid)", "unit_committee_scoped_access", false],
  ["private.chapter_organization_role_allowed(text,text[])", "private.chapter_organization_role_allowed(p_chapter text, p_roles text[])", "stewards_require_unit_with_carry_over", false],
];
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
let executableCache = null;
// Every migration in apply order with its comments stripped, read once.
const executableMigrations = () => {
  executableCache ??= migrationFiles().map(({ name, sql }) => [name, stripComments(sql)]);
  return executableCache;
};
const wrapped = (src, setof) => {
  const query = src.trimEnd().replace(/;$/u, "").trimEnd();
  return setof ? `\nbegin\n  return query${query};\nend;\n` : `\nbegin\n  return (${query}\n  );\nend;\n`;
};
const guardHash = (sig) => {
  const match = raw.match(new RegExp(`pg_get_functiondef\\('${escape(sig)}'::regprocedure\\)\\) is distinct from '([0-9a-f]{32})'`, "u"));
  if (!match) throw new Error(`no predecessor guard for ${sig}`);
  return match[1];
};

describe("case scope helpers keep their plans (#10112 slice 2)", () => {
  it("sorts after its predecessor on Main and runs in one bounded transaction", () => {
    // Compared with the newest migration on Main when it was written, not with
    // every migration, so later migrations do not turn this red.
    expect(findMigrationName(SLUG) > findMigrationName("coordinator_desk_reads_check_access_on_fewer_rows")).toBe(true);
    const statements = executable.trim();
    expect(statements.startsWith("begin;")).toBe(true);
    expect(statements.endsWith("commit;")).toBe(true);
    expect(executable).toContain("set local lock_timeout = '5s';");
    expect(executable).toContain("set local search_path = pg_catalog;");
  });

  it("replaces exactly the eight helpers and moves no grant, policy, table, index or trigger", () => {
    expect([...executable.matchAll(/create\s+or\s+replace\s+function\s+([a-z_.]+)\s*\(/giu)].map((match) => match[1].toLowerCase()))
      .toEqual(HELPERS.map(([sig]) => nameOf(sig)));
    expect(executable).not.toMatch(/^\s*(grant|revoke)\b|\b(create|drop|alter)\s+(policy|table|index|trigger)\b|\bdrop\s+function\b|\balter\s+function\b/imu);
  });

  for (const [sig, , slug, setof] of HELPERS) {
    it(`${nameOf(sig)}: same header but PL/pgSQL, running the predecessor's query unchanged`, () => {
      const name = nameOf(sig);
      // The predecessor named here is the latest declaration before this
      // migration (a later migration that redefines the helper does not count).
      const declaring = executableMigrations().filter(([file, text]) => file < findMigrationName(SLUG)
        && declaration(name).test(text)).map(([file]) => file);
      expect(declaring.at(-1)).toBe(findMigrationName(slug));
      const before = predecessor(name, slug);
      const after = statement(raw, name);
      expect(after.src).toBe(wrapped(before.src, setof));
      const header = after.header.replace(/\s+/gu, " ").toLowerCase();
      expect(header).toContain(" language plpgsql ");
      expect(header).toContain(" stable security definer ");
      expect(header).toContain(" set search_path to '' ");
      expect(header).not.toContain(" language sql ");
      const old = before.header.replace(/\s+/gu, " ").toLowerCase();
      expect(old).toMatch(/ language sql /u);
      expect(old).toMatch(/ stable security definer /u);
      expect(old).toMatch(/ set search_path (to|=) '' /u);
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
      expect(entry.note, contractSig).toContain("#10112");
      expect(entry.note, contractSig).toContain("PL/pgSQL");
    }
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const PREFIX = "f1011200";
const id = (prefix, n) => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = (n) => id(PREFIX, n);
const chapter = (n) => `${PREFIX}-ch-${n}`;
const ROLE_SETS = [["steward"], ["coordinator"], ["advisor", "admin", "vp"], ["steward", "coordinator"], ["vp"]];

live("the eight helpers and the Coordinator desk reads answer as their predecessors did", () => {
  let db;
  let callers;
  let caseIds;
  let chapters;
  let orgId;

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

  // Every helper for every caller (and the null actor) over every argument, as
  // the definer would run it (postgres), with the caller's claims bound.
  async function helperSnapshot() {
    const out = {};
    const actors = [...Object.values(callers).map((caller) => caller.id), null];
    for (const [who, caller] of [...Object.entries(callers), ["nobody", null]]) {
      for (const aal of ["aal2", "aal1"]) {
        await claims(caller, aal);
        const key = `${who}/${aal}`;
        out[key] = {
          hasRole: await value("select r.roles, public.member_has_role(r.roles) v from unnest($1::text[]) with ordinality r0(x, n) cross join lateral (select string_to_array(r0.x, ',') roles) r order by r0.n", [ROLE_SETS.map((set) => set.join(","))]),
          chapterRole: await value("select c.ch, r.x, private.chapter_organization_role_allowed(c.ch, string_to_array(r.x, ',')) v from unnest($1::text[]) c(ch) cross join unnest($2::text[]) r(x) order by 1, 2", [chapters, ROLE_SETS.map((set) => set.join(","))]),
          caseScope: await value("select c.id, private.case_scope_and_identity_allowed(c) v from public.member_cases c where c.id = any($1::uuid[]) order by c.id", [caseIds]),
          rowVisible: await value("select c.id, private.member_case_row_visible(c) v from public.member_cases c where c.id = any($1::uuid[]) order by c.id", [caseIds]),
          staffAccess: await value("select x.id, private.casework_staff_can_access(x.id) v from unnest($1::uuid[]) x(id) order by x.id", [[...caseIds, id("f10112ff", 99)]]),
        };
      }
    }
    await claims(null);
    out.byActor = {
      unassigned: await value("select a.id actor, c.ch, private.organization_steward_unassigned(a.id, c.ch) v from unnest($1::uuid[]) a(id) cross join unnest($2::text[]) c(ch) order by 1, 2", [actors, [...chapters, null]]),
      scopes: await value("select a.id actor, c.ch, s.* from unnest($1::uuid[]) a(id) cross join unnest($2::text[]) c(ch) cross join lateral private.steward_assignment_scopes(a.id, c.ch) s order by 1, 2, s.chapter_id, s.role, s.unit_id", [actors, [...chapters, null]]),
      actorCase: await value("select a.id actor, c.id, private.actor_case_scope_and_identity_allowed(a.id, c) v from unnest($1::uuid[]) a(id) cross join public.member_cases c where c.id = any($2::uuid[]) order by 1, 2", [actors, caseIds]),
    };
    return out;
  }

  // The Coordinator desk's reads and the plain case read, as each caller, at
  // both session levels.
  async function readSnapshot() {
    const out = {};
    for (const [who, caller] of Object.entries(callers)) {
      for (const aal of ["aal2", "aal1"]) {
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
        };
        await db.query("reset role");
      }
    }
    return out;
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "case-scope-helpers-keep-their-plans-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '120s'");
    await db.query("set local session_replication_role = replica");

    // Members 1-40 in five chapters of one organization (chapter = n mod 5),
    // 41-46 in a sixth chapter of a second organization.
    orgId = id("f10112ff", 1);
    const otherOrg = id("f10112ff", 2);
    await db.query("insert into public.organizations(id,slug,name,status) values ($1,'scope-10112','scope-10112','active'),($2,'scope-10112-other','scope-10112-other','active')", [orgId, otherOrg]);
    await db.query(`insert into public.chapters(id,name,region,is_default,order_index,organization_id,slug)
      select '${PREFIX}-ch-'||n,'Scope chapter '||n,'scale',false,9700+n,case when n <= 5 then $1::uuid else $2::uuid end,'${PREFIX}-ch-'||n
      from generate_series(1, 6) n`, [orgId, otherOrg]);
    const userSql = `('${PREFIX}-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid`;
    const chapterSql = "case when n > 40 then 6 else ((n - 1) % 5) + 1 end";
    await db.query(`insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,is_sso_user,is_anonymous)
      select ${userSql},'authenticated','authenticated','${PREFIX}-'||n||chr(64)||'example.invalid','{"provider":"email","providers":["email"]}','{}',now(),now(),false,false
      from generate_series(1, 46) n`);
    await db.query(`insert into public.member_profiles(id,first_name,full_name,initials,chapter_id,role_line,member_since,language,
        notification_prefs,dnd_enabled,quiet_hours_timezone,urgent_notifications_enabled,shortcut_keys,work_widget_order,created_at,updated_at)
      select ${userSql},'Scope','Scope member '||lpad(n::text,3,'0'),'SM','${PREFIX}-ch-'||(${chapterSql}),'Member',2020,'en','{}',false,'UTC',true,'{}','{}',now(),now()
      from generate_series(1, 46) n`);
    await db.query(`insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,joined_at)
      select ${userSql},'${PREFIX}-ch-'||(${chapterSql}),'active',true,now() from generate_series(1, 46) n`);
    await db.query(`insert into public.organization_memberships(organization_id,user_id,status)
      select case when n > 40 then $2::uuid else $1::uuid end,${userSql},'active' from generate_series(1, 46) n`, [orgId, otherOrg]);

    // Hats: member n sits in chapter ((n - 1) % 5) + 1.
    const hats = {
      chapterSteward: { n: 1, chapterRole: "steward", chapter: 1 },
      orgSteward: { n: 2, organizationRole: "steward" },
      chapterCoordinator: { n: 3, chapterRole: "coordinator", chapter: 3 },
      orgCoordinator: { n: 4, organizationRole: "coordinator" },
      advisor: { n: 5, organizationRole: "advisor" },
      unitSteward: { n: 6, chapterRole: "steward", chapter: 2 },
      admin: { n: 7, organizationRole: "admin" },
      vp: { n: 8, organizationRole: "vp" },
      grantedSteward: { n: 28, chapterRole: "steward", chapter: 3 },
      owner: { n: 11 },
      member: { n: 12 },
      foreignCoordinator: { n: 41, chapterRole: "coordinator", chapter: 6, organization: otherOrg },
      // A chapter coordinator with an aal2 session but no verified second
      // factor: member_has_role reaches its has_second_factor branch and refuses.
      unverifiedCoordinator: { n: 9, chapterRole: "coordinator", chapter: 4, noFactor: true },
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
      callers[who] = { id: userId, session: id("f1011255", hat.n) };
    }

    // Cases: [n, owner, chapter, fields].
    const cases = [
      [1, 11, 1, {}],
      [2, 16, 1, { steward: 1 }],
      [3, 21, 1, { restricted: true, steward: 1 }],
      [4, 13, 3, { restricted: true, coordinator: 3 }],
      [5, 18, 3, { restricted: true }],
      [6, 23, 3, {}],
      [7, 14, 4, {}],
      [8, 19, 4, { restricted: true }],
      [9, 12, 2, { marked: true }],
      [10, 42, 6, { organization: otherOrg }],
      [11, 15, 5, { steward: 2 }],
      [12, 11, 3, {}],
      [13, 17, 2, { steward: 6, coordinator: 4 }],
      [14, 22, 2, { marked: true, steward: 6 }],
      [15, 24, 4, { undone: true }],
      [16, 4, 4, { restricted: true }],
      [17, 25, 5, { status: "resolved" }],
    ];
    caseIds = [];
    for (const [n, owner, at, fields] of cases) {
      const caseId = id("f10112ca", n);
      caseIds.push(caseId);
      await db.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,status,deadline,
          is_restricted,restriction_reason,restricted_at,steward_user_id,coordinator_user_id,learning_undone_at)
        values ($1,$2,$3,'Scope case','other',$4,$5,$6,current_date + $7::integer,$8,case when $8 then 'Fixture restriction' end,case when $8 then now() end,$9,$10,
          case when $11 then now() end)`,
      [caseId, user(owner), `scope-10112-${n}`, fields.organization ?? orgId, chapter(at), fields.status ?? "active", n % 9,
        fields.restricted ?? false, fields.steward ? user(fields.steward) : null, fields.coordinator ? user(fields.coordinator) : null, fields.undone ?? false]);
      if (fields.marked) await db.query("insert into private.case_identity_privacy(case_id) values ($1)", [caseId]);
      await db.query("insert into public.member_case_updates(id,case_id,user_id,body,created_at) values ($1,$2,$3,'Scope note',now() - make_interval(mins => $4::integer))",
        [id("f101120a", n), caseId, user(owner), n]);
    }
    // Stewards may not see grievances in chapter four. A chapter-three steward
    // holds a live grant on that chapter's restricted case; the organization
    // coordinator held one on case six that was revoked.
    await db.query("insert into private.chapter_access_policies(chapter_id,steward_grievances) values ($1,false) on conflict (chapter_id) do update set steward_grievances=excluded.steward_grievances", [chapter(4)]);
    await db.query(`insert into public.casework_access_grants(id,case_id,organization_id,chapter_id,grantee_user_id,reason,granted_at)
      values (gen_random_uuid(),$1,$2,$3,$4,'Scope grant',now())`, [id("f10112ca", 5), orgId, chapter(3), callers.grantedSteward.id]);
    await db.query(`insert into public.casework_access_grants(id,case_id,organization_id,chapter_id,grantee_user_id,reason,granted_at,revoked_at,revoked_by)
      values (gen_random_uuid(),$1,$2,$3,$4,'Scope grant, revoked',now(),now(),$4)`, [id("f10112ca", 6), orgId, chapter(3), callers.orgCoordinator.id]);
    await db.query(
      "insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, 'features.casework.next_action_queue', 'true'::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value",
      [orgId]);

    await db.query("set local session_replication_role = origin");
    for (const caller of Object.values(callers)) {
      await db.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values ($1,$2,now(),now(),'aal2')", [caller.session, caller.id]);
    }
    // Every steward grant gets its migration assignment: the organization
    // steward is assigned (carry-over) in chapters one to five.
    await migrateLegacyStewardFixtures(db);
    // The unit steward chooses a unit in chapter two (no carry-over), so the
    // scope helper takes its unit-scoped branch for them.
    await scopeFixtureSteward(db, callers.unitSteward.id, chapter(2));
    // A chapter opened after the assignment: the organization steward holds no
    // unit there, so organization_steward_unassigned is true for it.
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Scope later chapter',$1,$2,9799)", [chapter(7), orgId]);
    await db.query("insert into auth.users(id,email) values($1,$2)", [user(47), `${PREFIX}-47@example.invalid`]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name='Scope later member' where id=$1", [user(47), chapter(7)]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [orgId, user(47)]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user(47), chapter(7)]);
    const laterCase = id("f10112ca", 18);
    await db.query("insert into public.member_cases(id,user_id,reference,title,case_type) values($1::uuid,$2,'scope-10112-18','Scope later case','other')", [laterCase, user(47)]);
    caseIds.push(laterCase);
    chapters = [1, 2, 3, 4, 5, 6, 7].map(chapter);
  }, runnerTimeout(180_000));

  afterAll(async () => {
    await db?.query("rollback").catch(() => {});
    await db?.end();
  });

  it("covers every branch the helpers decide on", async () => {
    await claims(null);
    const one = async (query, args) => (await db.query(query, args)).rows[0].v;
    expect(await one("select private.organization_steward_unassigned($1,$2) v", [callers.orgSteward.id, chapter(7)])).toBe(true);
    expect(await one("select private.organization_steward_unassigned($1,$2) v", [callers.orgSteward.id, chapter(1)])).toBe(false);
    expect(await one("select count(*)::int v from private.steward_assignment_scopes($1,null) where not legacy_chapter_coverage", [callers.unitSteward.id])).toBeGreaterThan(0);
    expect(await one("select count(*)::int v from private.steward_assignment_scopes($1,null) where legacy_chapter_coverage", [callers.orgSteward.id])).toBeGreaterThan(0);
    expect(await one("select count(*)::int v from private.case_identity_privacy where case_id = any($1::uuid[])", [caseIds])).toBe(2);
    expect(await one("select count(*)::int v from public.member_cases where id = any($1::uuid[]) and learning_undone_at is not null", [caseIds])).toBe(1);
    expect(await one("select count(*)::int v from public.casework_access_grants where case_id = any($1::uuid[]) and revoked_at is not null", [caseIds])).toBe(1);
    // The unverified coordinator passes the session check (aal2) and holds the
    // role, so only the second-factor branch of member_has_role decides.
    await claims(callers.unverifiedCoordinator);
    expect(await one("select private.mfa_satisfied() v")).toBe(true);
    expect(await one("select private.staff_mfa_required() v")).toBe(true);
    expect(await one("select private.has_second_factor($1) v", [callers.unverifiedCoordinator.id])).toBe(false);
    expect(await one("select count(*)::int v from public.member_role_chapters where user_id = $1 and role = 'coordinator'", [callers.unverifiedCoordinator.id])).toBe(1);
    await claims(null);
  }, runnerTimeout(60_000));

  it("gives the same answers, row for row, for every helper, caller and argument, and the same desk reads", async () => {
    // #14655 (advisor_restricted_cases_counts_only) later took the Advisor out
    // of two of these helpers' restriction clauses on purpose. This proof is
    // about this migration's own bodies, so they are replayed first and rolled
    // back at the end.
    await db.query("savepoint slice_bodies");
    await db.query("reset role");
    for (const [sig] of HELPERS) await db.query(statement(raw, nameOf(sig)).text);
    const helpersAfter = await helperSnapshot();
    const readsAfter = await readSnapshot();
    const installedLanguages = (await db.query(
      "select p.oid::regprocedure::text sig, l.lanname from pg_proc p join pg_language l on l.oid = p.prolang where p.oid = any($1::regprocedure[]) order by 1",
      [HELPERS.map(([sig]) => sig)])).rows;
    expect(new Set(installedLanguages.map((row) => row.lanname))).toEqual(new Set(["plpgsql"]));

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
      const helpersBefore = await helperSnapshot();
      const readsBefore = await readSnapshot();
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

    // Not vacuous: both answers occur for each boolean helper, scope rows
    // exist, and the desk reads return data for the coordinators.
    const flat = (rows) => (Array.isArray(rows) ? rows.map((row) => row.v) : []);
    const answers = (part) => new Set(Object.entries(helpersAfter).filter(([key]) => key !== "byActor").flatMap(([, snapshot]) => flat(snapshot[part])));
    // (A null answer, for example member_case_row_visible for a caller with
    // no session, is compared like any other; it just does not count here.)
    for (const part of ["hasRole", "chapterRole", "caseScope", "rowVisible", "staffAccess"]) {
      expect([...answers(part)], part).toEqual(expect.arrayContaining([true, false]));
    }
    for (const part of ["unassigned", "actorCase"]) {
      expect(flat(helpersAfter.byActor[part]), part).toEqual(expect.arrayContaining([true, false]));
    }
    expect(helpersAfter.byActor.scopes.length).toBeGreaterThan(0);
    expect(readsAfter["orgCoordinator/aal2"].list.length).toBeGreaterThan(0);
    // #13913: the KPI counts are floored (never under 25); byStep still lists
    // every group, so it shows the coordinator's open cases were counted.
    expect(readsAfter["chapterCoordinator/aal2"].kpis[0].v.byStep.length).toBeGreaterThan(0);
    expect(readsAfter["member/aal2"].kpis).toEqual({ error: "42501" });
    // At aal1 a coordinator with a verified factor reads no desk.
    expect(readsAfter["chapterCoordinator/aal1"].kpis).toEqual({ error: "42501" });
    // The second-factor refusal, the same before and after (compared above):
    // the role check says no and the desk reads refuse.
    const unverified = helpersAfter["unverifiedCoordinator/aal2"].hasRole;
    expect(unverified.find((row) => row.roles.join(",") === "coordinator").v).toBe(false);
    expect(unverified.every((row) => row.v === false)).toBe(true);
    expect(readsAfter["unverifiedCoordinator/aal2"].kpis).toEqual({ error: "42501" });
    expect(readsAfter["unverifiedCoordinator/aal2"].list).toEqual({ error: "42501" });
    // Control: the same role with a verified factor is admitted.
    expect(helpersAfter["chapterCoordinator/aal2"].hasRole.find((row) => row.roles.join(",") === "coordinator").v).toBe(true);
    await db.query("rollback to savepoint slice_bodies");
  }, runnerTimeout(300_000));
});

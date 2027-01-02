// @vitest-environment node
//
// PERF-UNIONGROUND-COORDINATOR-KPIS-SCANS-CASES-ONCE-PER-ORGANIZATION-20261218
// (#14597): public.get_coordinator_kpis bounded member_cases by
// `c.organization_id in (select id from union_organizations)` in the same
// statement as its chapter and grant bounds. The planner pulled that IN up
// into a semi join and, on a low estimate for the union organizations, ran it
// as a Nested Loop over a full sequential scan of member_cases: one scan per
// union organization. 20261215120000 reads member_cases in a materialized
// step joined to nothing and applies the union-organization bound to the rows
// it kept.
//
// The offline half pins the shape. The live half counts sequential scans of
// member_cases inside one call (pg_stat_xact_all_tables, from the proof's own
// transaction) under the default plan and under plans with every join method
// but the nested loop switched off, with many union organizations, and checks
// the payload is the predecessor's, case for case, for every caller shape.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, latestFnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { floorKpis, installUnflooredKpis, UNFLOORED_KPIS } from "./helpers/unfloored-coordinator-kpis.js";
// #14655 later split the Advisor out of the restriction clause; the predecessor gets the same edit.
import { withAdvisorRestrictedCountsOnly } from "./helpers/advisor-restricted-counts-only.js";
// #16112 later judged a case by its own chapter; the predecessor gets the same edit in the text comparison.
import { withCaseOwnChapter } from "./helpers/desk-asks-by-the-case.js";

const SLUG = "coordinator_kpis_scan_cases_once";
const squash = (text) => text.replace(/\s+/g, " ").trim();
const latest = squash(stripComments(latestFnBody("public.get_coordinator_kpis")));
const predecessor = withCaseOwnChapter(squash(stripComments(withAdvisorRestrictedCountsOnly(fnBody(loadMigrationSql("coordinator_kpis_change_guard"), "public.get_coordinator_kpis")))), "public.get_coordinator_kpis");
const cte = (body, name) => {
  const start = body.indexOf(` ${name} as materialized (`);
  if (start === -1) throw new Error(`no ${name} CTE`);
  let depth = 0;
  for (let at = body.indexOf("(", start); at < body.length; at += 1) {
    if (body[at] === "(") depth += 1;
    if (body[at] === ")" && --depth === 0) return body.slice(start + 1, at + 1);
  }
  throw new Error(`${name} CTE does not close`);
};
const UNION_BOUND = "and c.organization_id in (select id from union_organizations) ";

describe("coordinator KPIs read member_cases in one unjoined step (#14597)", () => {
  it("applies after the change guard it replaces", () => {
    expect(findMigrationName(SLUG) > "20261211074500_coordinator_kpis_change_guard.sql").toBe(true);
  });

  it("reads member_cases once, in a materialized step that names no union organization", () => {
    expect(latest.split("public.member_cases").length - 1).toBe(1);
    const cases = cte(latest, "tenant_cases");
    expect(cases).toContain("from public.member_cases c");
    expect(cases).not.toContain("union_organizations");
    expect(cte(latest, "tenant")).toBe(
      "tenant as materialized ( select t.* from tenant_cases t where t.organization_id in (select id from union_organizations) )",
    );
    expect(latest.indexOf("tenant_cases as materialized")).toBeLessThan(latest.indexOf(" tenant as materialized"));
  });

  it("keeps every other bound and every other byte of the predecessor", () => {
    const before = cte(predecessor, "tenant");
    expect(before).toContain(UNION_BOUND);
    // The step's bounds are the predecessor's tenant bounds without the union one.
    expect(cte(latest, "tenant_cases").replace(/^tenant_cases /, ""))
      .toBe(before.replace(/^tenant /, "").replace(UNION_BOUND, ""));
    const rest = (body) => body.replace(/ tenant_cases as materialized \(.*?\) \), tenant as materialized \(.*?\) \),/, " ").replace(/ tenant as materialized \(.*?\) \),/, " ");
    // #15888 counts due this week by the case's next deadline, and says so.
    const byNextDeadline = (body) => body
      .replace("filter (where b.status = 'active' and b.deadline is not null and b.deadline between private.local_day(b.time_zone, pg_catalog.now()) and private.local_day(b.time_zone, pg_catalog.now()) + 6)",
        "filter (where case when b.status = 'active' then (select next_deadline.days between 0 and 6 from private.case_next_deadline(b.id, b.deadline, b.time_zone) next_deadline) end)")
      .replace("'dueThisWeek', due_week,", "'dueThisWeek', due_week, 'countsStepDeadlines', true,");
    expect(rest(latest)).toBe(byNextDeadline(rest(predecessor)));
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

// Plans the old shape could take. Each row is applied with SET LOCAL before
// one call and undone after it.
const PLANS = {
  default: {},
  "nested loop only": { enable_hashjoin: "off", enable_mergejoin: "off" },
  "nested loop, no material, no index": {
    enable_hashjoin: "off", enable_mergejoin: "off", enable_material: "off",
    enable_indexscan: "off", enable_bitmapscan: "off", enable_indexonlyscan: "off",
  },
};
const PREDECESSOR_KPIS = "pg_temp.predecessor_coordinator_kpis";
const MUTANT_KPIS = "pg_temp.mutant_coordinator_kpis";
// The predecessor's definition under `name`, unfloored and with the guard
// stand-in installUnflooredKpis provides, as the live twin is.
const predecessorTwin = (source, name) => source
  .replace("public.get_coordinator_kpis()", `${name}()`)
  .replace("floor_size := private.organization_limit(private.current_member_organization(), 'limits.analytics.anonymity_floor');", "floor_size := 0;")
  .replaceAll("private.pulse_release_safe(", "pg_temp.unfloored_coordinator_kpis_release(");
const OTHER_UNIONS = 12;

live("coordinator KPIs scan member_cases once under any plan (#14597)", () => {
  let client;
  const id = Object.fromEntries([
    "ownerA", "ownerB", "coordinator", "advisor",
    "ownerASession", "ownerBSession", "coordinatorSession", "advisorSession",
    "org", "restrictedCase",
  ].map((key) => [key, randomUUID()]));
  const chapterA = `kpi-once-a-${id.org}`;
  const otherUnions = [];
  const chapterB = `kpi-once-b-${id.org}`;
  const q = (text, values = []) => client.query(text, values);

  const act = async (actor, session) => {
    await q("reset role");
    await q("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ role: "authenticated", sub: actor, session_id: session, aal: "aal2" }),
    ]);
    await q("set local role authenticated");
  };

  const caseScans = async () => (await q(
    `select coalesce(seq_scan, 0)::int as seq, (coalesce(seq_tup_read, 0) + coalesce(idx_tup_fetch, 0))::int as tuples
     from pg_stat_xact_all_tables where relid = 'public.member_cases'::regclass`,
  )).rows[0];

  // One call of `fn` as `actor` under `plan`: its payload and its member_cases work.
  const call = async (fn, [actor, session], plan) => {
    await q("reset role");
    await q("savepoint kpi_once_call");
    try {
      for (const [setting, value] of Object.entries(plan)) await q(`select set_config($1, $2, true)`, [setting, value]);
      await q("discard plans");
      const before = await caseScans();
      await act(actor, session);
      const payload = (await q(`select ${fn}() as k`)).rows[0].k;
      await q("reset role");
      const after = await caseScans();
      return { payload, seq: after.seq - before.seq, tuples: after.tuples - before.tuples };
    } finally {
      await q("reset role");
      await q("rollback to savepoint kpi_once_call");
    }
  };

  beforeAll(async () => {
    client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "coordinator-kpis-scan-cases-once-proof",
    });
    await client.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    await q("set local lock_timeout = '15s'");
    await installUnflooredKpis(client);
    // The predecessor, unfloored the same way, to compare payloads with.
    await q(predecessorTwin(withAdvisorRestrictedCountsOnly(fnBody(loadMigrationSql("coordinator_kpis_change_guard"), "public.get_coordinator_kpis")), PREDECESSOR_KPIS));

    const people = [
      [id.ownerA, id.ownerASession, chapterA],
      [id.ownerB, id.ownerBSession, chapterB],
      [id.coordinator, id.coordinatorSession, chapterA],
      [id.advisor, id.advisorSession, chapterA],
    ];
    for (const [user, session] of people) {
      await q("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, `${user}@example.invalid`]);
      await q("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
      await q("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic KPI-once factor','totp','verified',now(),now())", [randomUUID(), user]);
    }
    await q("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [id.org, `kpi-once-${id.org}`, id.ownerA]);
    for (const [chapter, order] of [[chapterA, 9913], [chapterB, 9914]]) {
      await q("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,$3)", [chapter, id.org, order]);
    }
    await q("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [id.org]);
    for (const [user, , chapter] of people) {
      await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [id.org, user]);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapter]);
      await q("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapter]);
    }
    await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'coordinator',$2)", [id.org, id.coordinator]);
    await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'coordinator',$2)", [id.org, id.advisor]);
    await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'advisor',$2)", [id.org, id.advisor]);

    const seed = (owner, organization, chapter, count, tag, status) => q(
      `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,deadline)
       select extensions.gen_random_uuid(), $1, $2 || g::text, $2 || g::text, 'other', $3, $4,
              'Step ' || (1 + (g % 3))::text, 'Article ' || (1 + (g % 5))::text, $6, current_date + (g % 30)
       from generate_series(1, $5) g`,
      [owner, tag, organization, chapter, count, status],
    );
    await seed(id.ownerA, id.org, chapterA, 40, "KPI-ONCE-A-ACTIVE-", "active");
    await seed(id.ownerA, id.org, chapterA, 30, "KPI-ONCE-A-RESOLVED-", "resolved");
    await seed(id.ownerB, id.org, chapterB, 60, "KPI-ONCE-B-", "active");
    await q(
      `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,deadline,
         is_restricted,restriction_reason,restricted_at,restricted_by)
       values($1,$2,'KPI-ONCE-RESTRICTED','KPI-ONCE-RESTRICTED','other',$3,$4,'Step 4','Article 9','active',current_date + 1,
         true,'sensitive investigation',now(),$2)`,
      [id.restrictedCase, id.ownerA, id.org, chapterA],
    );
    // Many union organizations, each with a chapter and cases of its own, so
    // a scan per union organization is many scans.
    for (let n = 0; n < OTHER_UNIONS; n += 1) {
      const org = randomUUID();
      otherUnions.push(org);
      const owner = randomUUID();
      const chapter = `kpi-once-other-${n}-${org}`;
      await q("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [owner, `${owner}@example.invalid`]);
      await q("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [org, `kpi-once-other-${org}`, owner]);
      await q("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,$3)", [chapter, org, 9920 + n]);
      await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, owner]);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [owner, chapter]);
      await q("update public.member_profiles set chapter_id=$2 where id=$1", [owner, chapter]);
      await seed(owner, org, chapter, 20, `KPI-ONCE-OTHER-${n}-`, "active");
    }
    await q("analyze public.member_cases");
  }, 180000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  const coordinator = () => [id.coordinator, id.coordinatorSession];
  const advisor = () => [id.advisor, id.advisorSession];

  for (const [plan, settings] of Object.entries(PLANS)) {
    it(`scans member_cases once per call with ${plan}`, async () => {
      const unions = Number((await q("select count(*) from public.organizations o where o.kind = 'union'")).rows[0].count);
      expect(unions).toBeGreaterThan(OTHER_UNIONS);
      const rows = Number((await q("select count(*) from public.member_cases")).rows[0].count);
      for (const caller of [coordinator(), advisor()]) {
        const read = await call("public.get_coordinator_kpis", caller, settings);
        expect(read.seq, `${plan}: sequential scans of member_cases`).toBe(1);
        expect(read.tuples, `${plan}: member_cases tuples read`).toBeLessThanOrEqual(rows + 2);
        const twin = await call(UNFLOORED_KPIS, caller, settings);
        expect(twin.seq).toBe(1);
        expect(read.payload).toEqual(floorKpis(twin.payload));
      }
    }, 120000);
  }

  // The mutant: the predecessor's tenant step, on the same fixture and plan,
  // scans member_cases once per union organization when the planner expects
  // about one union organization (the estimate behind the CI failures). That
  // estimate depends on the organizations other proofs leave behind, so the
  // mutant reads this fixture's own union organizations (every case it counts
  // is in one of them) from a temporary table whose statistics were taken
  // while it held one row; every other byte is the predecessor's.
  it("catches the predecessor scanning member_cases once per union organization", async () => {
    const settings = PLANS["nested loop, no material, no index"];
    await q("reset role");
    await q("savepoint kpi_once_mutant");
    try {
      await q("create temporary table kpi_once_unions(id uuid) on commit drop");
      await q("insert into pg_temp.kpi_once_unions values ($1)", [id.org]);
      await q("analyze pg_temp.kpi_once_unions");
      await q("insert into pg_temp.kpi_once_unions select unnest($1::uuid[])", [otherUnions]);
      const source = withAdvisorRestrictedCountsOnly(fnBody(loadMigrationSql("coordinator_kpis_change_guard"), "public.get_coordinator_kpis"));
      const unionStep = "select o.id from public.organizations o\n    where private.organization_is_union(o.id)";
      expect(source).toContain(unionStep);
      await q(predecessorTwin(source.replace(unionStep, "select o.id from pg_temp.kpi_once_unions o"), MUTANT_KPIS));
      const unions = Number((await q("select count(*) from pg_temp.kpi_once_unions")).rows[0].count);
      expect(unions).toBe(OTHER_UNIONS + 1);
      const rows = Number((await q("select count(*) from public.member_cases")).rows[0].count);
      const old = await call(MUTANT_KPIS, coordinator(), settings);
      expect(old.seq, "predecessor sequential scans of member_cases").toBe(unions);
      expect(old.tuples).toBe(unions * rows);
      expect(old.payload).toEqual((await call(PREDECESSOR_KPIS, coordinator(), {})).payload);
      const now = await call("public.get_coordinator_kpis", coordinator(), settings);
      expect(now.seq).toBe(1);
      expect(now.tuples).toBeLessThanOrEqual(rows + 2);
    } finally {
      await q("reset role");
      await q("rollback to savepoint kpi_once_mutant");
    }
  }, 120000);

  it("returns the predecessor's payload for every caller shape under every plan", async () => {
    const grant = randomUUID();
    const shapes = async (label) => {
      for (const [plan, settings] of Object.entries(PLANS)) {
        for (const caller of [coordinator(), advisor()]) {
          const now = await call(UNFLOORED_KPIS, caller, settings);
          const before = await call(PREDECESSOR_KPIS, caller, {});
          expect(now.payload, `${label} ${plan}`).toEqual(before.payload && { ...before.payload, countsStepDeadlines: true });
        }
      }
    };
    await shapes("no grant");
    const plain = (await call(UNFLOORED_KPIS, coordinator(), {})).payload;
    expect(plain.openCases).toBe(40);
    expect(plain.resolved).toBe(30);
    // #14655: the Advisor hat no longer adds the restricted
    // case on the Coordinator desk; the same person counts as the coordinator.
    const advised = (await call(UNFLOORED_KPIS, advisor(), {})).payload;
    expect(advised.openCases).toBe(40);
    expect(advised.inArbitration).toBe(plain.inArbitration);

    await q("reset role");
    await q(
      `insert into public.casework_access_grants(id,case_id,organization_id,chapter_id,grantee_user_id,granted_by,reason)
       values($1,$2,$3,$4,$5,$6,'escalation cover for the assigned coordinator')`,
      [grant, id.restrictedCase, id.org, chapterA, id.coordinator, id.ownerA],
    );
    await shapes("with grant");
    expect((await call(UNFLOORED_KPIS, coordinator(), {})).payload.openCases).toBe(41);
    await q("update public.casework_access_grants set revoked_at=now(), revoked_by=$2 where id=$1", [grant, id.ownerA]);
    await shapes("grant revoked");
    expect((await call(UNFLOORED_KPIS, coordinator(), {})).payload.openCases).toBe(40);
  }, 240000);

  it("still refuses a caller without the coordinator hat", async () => {
    await act(id.ownerA, id.ownerASession);
    await q("savepoint kpi_once_refusal");
    await expect(q("select public.get_coordinator_kpis()")).rejects.toMatchObject({ code: "42501" });
    await q("rollback to savepoint kpi_once_refusal");
    await q("reset role");
  });
});

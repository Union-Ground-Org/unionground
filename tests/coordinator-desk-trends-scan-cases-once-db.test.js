// @vitest-environment node
//
// PERF-UNIONGROUND-COORDINATOR-DESK-TRENDS-SCANS-CASES-ONCE-PER-ORGANIZATION-20261218
// (#14603): public.get_coordinator_desk_trends copied the case set of
// public.get_coordinator_kpis, CTE for CTE, and with it the tenant step that
// bounded member_cases by `c.organization_id in (select id from
// union_organizations)` in the same statement as its chapter and grant
// bounds. The planner pulled that IN up into a semi join and, on a low
// estimate for the union organizations, ran it as a Nested Loop over a full
// sequential scan of member_cases: one scan per union organization.
// 20261215130000 reads member_cases in a materialized step joined to nothing
// and applies the union-organization bound to the rows it kept, as
// 20261215120000 (#14597) does for the KPI read.
//
// The offline half pins the shape. The live half counts scans of
// member_cases inside one call (pg_stat_xact_all_tables, from the proof's own
// transaction) under the default plan and under plans with every join method
// but the nested loop switched off, with many union organizations. The read
// also looks its admitted cases up again in private.staff_desk_case_trends
// (one materialized step, by id); that lookup is measured on its own under the
// same plan and taken off, so what is left is the case-set step's reads. The
// payload and the case set are checked against the predecessor's for every
// caller shape.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, latestFnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
// #14655 later split the Advisor out of the restriction clause; the predecessor gets the same edit.
import { withAdvisorRestrictedCountsOnly } from "./helpers/advisor-restricted-counts-only.js";
// #16112 later judged a case by its own chapter; the predecessor gets the same edit in the text comparison.
import { withCaseOwnChapter } from "./helpers/desk-asks-by-the-case.js";

const SLUG = "coordinator_desk_trends_scan_cases_once";
const NAME = "public.get_coordinator_desk_trends";
const squash = (text) => text.replace(/\s+/g, " ").trim();
// From the body's opening quote on: the predecessor's header is the
// migration's `create function` text, the latest is pg_get_functiondef's.
const body = (text) => {
  const start = text.search(/ as \$function\$/i);
  if (start === -1) throw new Error("no function body");
  return text.slice(start + 1).replace(/^as /i, "");
};
const latest = body(squash(stripComments(latestFnBody(NAME))));
const predecessorSource = () => withAdvisorRestrictedCountsOnly(fnBody(loadMigrationSql("staff_desk_trends"), NAME));
const predecessor = withCaseOwnChapter(body(squash(stripComments(predecessorSource()))), NAME);
const cte = (text, name) => {
  const start = text.indexOf(` ${name} as materialized (`);
  if (start === -1) throw new Error(`no ${name} CTE`);
  let depth = 0;
  for (let at = text.indexOf("(", start); at < text.length; at += 1) {
    if (text[at] === "(") depth += 1;
    if (text[at] === ")" && --depth === 0) return text.slice(start + 1, at + 1);
  }
  throw new Error(`${name} CTE does not close`);
};
const UNION_BOUND = "and c.organization_id in (select id from union_organizations) ";

describe("coordinator desk trends read member_cases in one unjoined step (#14603)", () => {
  it("applies after the desk trends migration and the KPI fix it follows", () => {
    const name = findMigrationName(SLUG);
    expect(name > "20261211041500_staff_desk_trends.sql").toBe(true);
    expect(name > "20261215120000").toBe(true);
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
    const rest = (text) => text.replace(/ tenant_cases as materialized \(.*?\) \), tenant as materialized \(.*?\) \),/, " ").replace(/ tenant as materialized \(.*?\) \),/, " ");
    expect(rest(latest)).not.toBe(latest);
    expect(rest(latest)).toBe(rest(predecessor));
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
const PREDECESSOR = "pg_temp.predecessor_coordinator_desk_trends";
const MUTANT = "pg_temp.mutant_coordinator_desk_trends";
const CASE_SET = "pg_temp.coordinator_desk_trends_case_set";
const CASE_AGG = "  select coalesce(pg_catalog.array_agg(b.id), '{}'::uuid[]) into case_ids from base b;\n";
// A definition under `name`; with `caseSet`, it returns the case ids it
// would hand to the history helper and stops there.
const twin = (source, name, { caseSet = false } = {}) => {
  expect(source).toContain(`${NAME}(`);
  expect(source).toContain(CASE_AGG);
  const renamed = source.replace(`${NAME}(`, `${name}(`);
  return caseSet ? renamed.replace(CASE_AGG, `${CASE_AGG}  return pg_catalog.to_jsonb(case_ids);\n`) : renamed;
};
const OTHER_UNIONS = 12;

live("coordinator desk trends scan member_cases once under any plan (#14603)", () => {
  let client;
  const id = Object.fromEntries([
    "ownerA", "ownerB", "coordinator", "advisor",
    "ownerASession", "ownerBSession", "coordinatorSession", "advisorSession",
    "org", "restrictedCase",
  ].map((key) => [key, randomUUID()]));
  const chapterA = `trends-once-a-${id.org}`;
  const chapterB = `trends-once-b-${id.org}`;
  const otherUnions = [];
  const q = (text, values = []) => client.query(text, values);

  const act = async (actor, session) => {
    await q("reset role");
    await q("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ role: "authenticated", sub: actor, session_id: session, aal: "aal2" }),
    ]);
    await q("set local role authenticated");
  };

  const caseReads = async () => (await q(
    `select coalesce(seq_scan, 0)::int as seq, (coalesce(seq_scan, 0) + coalesce(idx_scan, 0))::int as scans,
       (coalesce(seq_tup_read, 0) + coalesce(idx_tup_fetch, 0))::int as tuples
     from pg_stat_xact_all_tables where relid = 'public.member_cases'::regclass`,
  )).rows[0];
  const since = (before, after) => ({
    seq: after.seq - before.seq, scans: after.scans - before.scans, tuples: after.tuples - before.tuples,
  });

  // One call of `fn` as `actor` under `plan`: its payload, its member_cases
  // reads, the history helper's own reads of the same case set under the same
  // plan, and the case-set step's reads (the call's less the helper's).
  const call = async (fn, [actor, session], plan, caseSet = CASE_SET) => {
    await q("reset role");
    await q("savepoint trends_once_call");
    try {
      for (const [setting, value] of Object.entries(plan)) await q("select set_config($1, $2, true)", [setting, value]);
      await q("discard plans");
      const before = await caseReads();
      await act(actor, session);
      const payload = (await q(`select ${fn}('month', 12) as t`)).rows[0].t;
      await q("reset role");
      const read = since(before, await caseReads());
      await act(actor, session);
      const ids = (await q(`select ${caseSet}('month', 12) as ids`)).rows[0].ids;
      await q("reset role");
      const helperBefore = await caseReads();
      await q("select count(*) from private.staff_desk_case_trends($1::uuid[], $2, 'month', 12, now())", [ids, payload.timeZone]);
      const helper = since(helperBefore, await caseReads());
      const step = { seq: read.seq - helper.seq, scans: read.scans - helper.scans, tuples: read.tuples - helper.tuples };
      return { payload, ids: [...ids].sort(), read, helper, step };
    } finally {
      await q("reset role");
      await q("rollback to savepoint trends_once_call");
    }
  };

  beforeAll(async () => {
    client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "coordinator-desk-trends-scan-cases-once-proof",
    });
    await client.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    await q("set local lock_timeout = '15s'");
    const installed = (await q(`select pg_get_functiondef('${NAME}(text,integer)'::regprocedure) as def`)).rows[0].def;
    await q(twin(installed, CASE_SET, { caseSet: true }));
    // The predecessor, as 20261211041500 installed it, to compare with.
    await q(twin(predecessorSource(), PREDECESSOR));
    await q(twin(predecessorSource(), `${PREDECESSOR}_case_set`, { caseSet: true }));

    const people = [
      [id.ownerA, id.ownerASession, chapterA],
      [id.ownerB, id.ownerBSession, chapterB],
      [id.coordinator, id.coordinatorSession, chapterA],
      [id.advisor, id.advisorSession, chapterA],
    ];
    for (const [user, session] of people) {
      await q("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, `${user}@example.invalid`]);
      await q("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
      await q("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic trends-once factor','totp','verified',now(),now())", [randomUUID(), user]);
    }
    await q("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [id.org, `trends-once-${id.org}`, id.ownerA]);
    for (const [chapter, order] of [[chapterA, 9933], [chapterB, 9934]]) {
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
    await seed(id.ownerA, id.org, chapterA, 40, "TRENDS-ONCE-A-ACTIVE-", "active");
    await seed(id.ownerA, id.org, chapterA, 30, "TRENDS-ONCE-A-RESOLVED-", "resolved");
    await seed(id.ownerB, id.org, chapterB, 60, "TRENDS-ONCE-B-", "active");
    await q(
      `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,deadline,
         is_restricted,restriction_reason,restricted_at,restricted_by)
       values($1,$2,'TRENDS-ONCE-RESTRICTED','TRENDS-ONCE-RESTRICTED','other',$3,$4,'Step 4','Article 9','active',current_date + 1,
         true,'sensitive investigation',now(),$2)`,
      [id.restrictedCase, id.ownerA, id.org, chapterA],
    );
    // Many union organizations, each with a chapter and cases of its own, so
    // a scan per union organization is many scans.
    for (let n = 0; n < OTHER_UNIONS; n += 1) {
      const org = randomUUID();
      otherUnions.push(org);
      const owner = randomUUID();
      const chapter = `trends-once-other-${n}-${org}`;
      await q("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [owner, `${owner}@example.invalid`]);
      await q("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [org, `trends-once-other-${org}`, owner]);
      await q("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,$3)", [chapter, org, 9940 + n]);
      await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, owner]);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [owner, chapter]);
      await q("update public.member_profiles set chapter_id=$2 where id=$1", [owner, chapter]);
      await seed(owner, org, chapter, 20, `TRENDS-ONCE-OTHER-${n}-`, "active");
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
  const current = (payload, figure) => payload.figures[figure].history.at(-1);

  for (const [plan, settings] of Object.entries(PLANS)) {
    it(`scans member_cases once per call with ${plan}`, async () => {
      const unions = Number((await q("select count(*) from public.organizations o where o.kind = 'union'")).rows[0].count);
      expect(unions).toBeGreaterThan(OTHER_UNIONS);
      const rows = Number((await q("select count(*) from public.member_cases")).rows[0].count);
      for (const caller of [coordinator(), advisor()]) {
        const read = await call(NAME, caller, settings);
        expect(read.step.scans, `${plan}: case-set step scans of member_cases ${JSON.stringify(read)}`).toBe(1);
        expect(read.step.seq, `${plan}: case-set step sequential scans`).toBeLessThanOrEqual(1);
        expect(read.step.tuples, `${plan}: case-set step tuples read`).toBeLessThanOrEqual(rows + 2);
        // The history helper looks the admitted cases up in one step, by id:
        // at most one sequential scan. An index lookup of an id array can
        // count several btree scans on PostgreSQL 17 (one per primitive scan
        // of the array), which is why the helper is measured, not assumed.
        expect(read.helper.seq, `${plan}: helper sequential scans`).toBeLessThanOrEqual(1);
        expect(read.helper.scans, `${plan}: helper scans`).toBeGreaterThanOrEqual(1);
        expect(read.helper.tuples, `${plan}: helper tuples read`).toBeLessThanOrEqual(rows);
        expect(read.ids.length).toBeGreaterThan(0);
      }
    }, 120000);
  }

  // The mutant: the predecessor's tenant step, on the same fixture and plan,
  // scans member_cases once per union organization when the planner expects
  // about one union organization (the estimate behind the KPI read's CI
  // failures). That estimate depends on the organizations other proofs leave
  // behind, so the mutant reads this fixture's own union organizations (every
  // case it counts is in one of them) from a temporary table whose statistics
  // were taken while it held one row; every other byte is the predecessor's.
  it("catches the predecessor scanning member_cases once per union organization", async () => {
    const settings = PLANS["nested loop, no material, no index"];
    await q("reset role");
    await q("savepoint trends_once_mutant");
    try {
      await q("create temporary table trends_once_unions(id uuid) on commit drop");
      await q("insert into pg_temp.trends_once_unions values ($1)", [id.org]);
      await q("analyze pg_temp.trends_once_unions");
      await q("insert into pg_temp.trends_once_unions select unnest($1::uuid[])", [otherUnions]);
      const source = predecessorSource();
      const unionStep = "select o.id from public.organizations o\n    where private.organization_is_union(o.id)";
      expect(source).toContain(unionStep);
      const mutant = source.replace(unionStep, "select o.id from pg_temp.trends_once_unions o");
      await q(twin(mutant, MUTANT));
      await q(twin(mutant, `${MUTANT}_case_set`, { caseSet: true }));
      const unions = Number((await q("select count(*) from pg_temp.trends_once_unions")).rows[0].count);
      expect(unions).toBe(OTHER_UNIONS + 1);
      const rows = Number((await q("select count(*) from public.member_cases")).rows[0].count);
      const old = await call(MUTANT, coordinator(), settings, `${MUTANT}_case_set`);
      expect(old.step.seq, `predecessor sequential scans of member_cases ${JSON.stringify(old)}`).toBe(unions);
      expect(old.step.tuples).toBe(unions * rows);
      expect(old.payload).toEqual((await call(PREDECESSOR, coordinator(), {}, `${PREDECESSOR}_case_set`)).payload);
      const now = await call(NAME, coordinator(), settings);
      expect(now.step.seq).toBe(1);
      expect(now.step.tuples).toBeLessThanOrEqual(rows + 2);
      expect(now.ids).toEqual(old.ids);
      // The installed body with the same low estimate swapped in still reads
      // member_cases once: the split, not the estimate, keeps it to one scan.
      const installed = (await q(`select pg_get_functiondef('${NAME}(text,integer)'::regprocedure) as def`)).rows[0].def;
      expect(installed).toContain(unionStep);
      const fixed = installed.replace(unionStep, "select o.id from pg_temp.trends_once_unions o");
      await q(twin(fixed, `${MUTANT}_fixed`));
      await q(twin(fixed, `${MUTANT}_fixed_case_set`, { caseSet: true }));
      const split = await call(`${MUTANT}_fixed`, coordinator(), settings, `${MUTANT}_fixed_case_set`);
      expect(split.step.seq, `split body under the low estimate ${JSON.stringify(split)}`).toBe(1);
      expect(split.step.tuples).toBeLessThanOrEqual(rows + 2);
      expect(split.ids).toEqual(old.ids);
      expect(split.payload).toEqual(old.payload);
    } finally {
      await q("reset role");
      await q("rollback to savepoint trends_once_mutant");
    }
  }, 120000);

  it("returns the predecessor's payload and case set for every caller shape under every plan", async () => {
    const grant = randomUUID();
    const shapes = async (label) => {
      for (const [plan, settings] of Object.entries(PLANS)) {
        for (const caller of [coordinator(), advisor()]) {
          const now = await call(NAME, caller, settings);
          const before = await call(PREDECESSOR, caller, {}, `${PREDECESSOR}_case_set`);
          expect(now.payload, `${label} ${plan}`).toEqual(before.payload);
          expect(now.ids, `${label} ${plan} case set`).toEqual(before.ids);
        }
      }
    };
    await shapes("no grant");
    const plain = await call(NAME, coordinator(), {});
    expect(plain.ids).toHaveLength(70);
    expect(current(plain.payload, "openCases")).toBe(40);
    // #14655: the Advisor hat no longer adds the restricted
    // case on the Coordinator desk; the same person counts as the coordinator.
    const advised = await call(NAME, advisor(), {});
    expect(advised.ids).toHaveLength(70);
    expect(advised.ids).not.toContain(id.restrictedCase);
    expect(current(advised.payload, "openCases")).toBe(40);

    await q("reset role");
    await q(
      `insert into public.casework_access_grants(id,case_id,organization_id,chapter_id,grantee_user_id,granted_by,reason)
       values($1,$2,$3,$4,$5,$6,'escalation cover for the assigned coordinator')`,
      [grant, id.restrictedCase, id.org, chapterA, id.coordinator, id.ownerA],
    );
    await shapes("with grant");
    const granted = await call(NAME, coordinator(), {});
    expect(granted.ids).toHaveLength(71);
    expect(granted.ids).toContain(id.restrictedCase);
    await q("update public.casework_access_grants set revoked_at=now(), revoked_by=$2 where id=$1", [grant, id.ownerA]);
    await shapes("grant revoked");
    expect((await call(NAME, coordinator(), {})).ids).toHaveLength(70);
  }, 240000);

  it("still refuses a caller without the coordinator hat", async () => {
    await act(id.ownerA, id.ownerASession);
    await q("savepoint trends_once_refusal");
    await expect(q(`select ${NAME}('month', 12)`)).rejects.toMatchObject({ code: "42501" });
    await q("rollback to savepoint trends_once_refusal");
    await q("reset role");
  });
});

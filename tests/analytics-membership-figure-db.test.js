// @vitest-environment node
//
// BUG-UNIONGROUND-ADMIN-MEMBERSHIP-FIGURE-AND-EXPORT-NAMES-MISSING-20261224 (#15809)
//
// Analytics, Statistics, Membership never filled, because the snapshot sent no
// membership. This proves, on a disposable database with fictional people:
// 1. The migration changes the two reviewed bodies in one place each.
// 2. The total counts each active person once, rounded down to 5, and is held
//    back whenever it would give a small chapter's number by subtraction.
// 3. The page shows the figures, or the true reason, from the server's answer.
// 4. A plain member, another organization and a session without the second
//    step get nothing; every other key is what the predecessor returned.
// 5. The directory file names the Regional rep in English and Spanish.
// Everything runs in one transaction that is rolled back.

import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";
import { normalizeAnalyticsSnapshot } from "../src/features/analytics/dashboard.js";
import { buildOrganizationStatsSuite } from "../src/features/analytics/stats.js";
import { stripComments } from "./helpers/migration.js";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const FILE = readdirSync(new URL("../supabase/migrations/", import.meta.url))
  .find((name) => name.endsWith("_analytics_membership_figure_and_directory_regional_rep_name.sql"));
const MIGRATION = read(`../supabase/migrations/${FILE}`);
const ROLLBACK = read(`../supabase/rollback/${FILE}`);
const contract = JSON.parse(read("../scripts/db-contract.json"));
const SNAPSHOT = "public.get_organization_analytics_snapshot()";
const EXPORT = "public.export_member_directory_csv(uuid, text, text)";

function definition(sql, name) {
  const found = (sql.match(/^CREATE OR REPLACE FUNCTION [\s\S]*?\n\$function\$;?$/gm) || [])
    .filter((statement) => statement.startsWith(`CREATE OR REPLACE FUNCTION public.${name}(`));
  if (found.length !== 1) throw new Error(`expected one ${name} definition`);
  return found[0];
}

describe("membership figure and Regional rep name (#15809, static)", () => {
  const sql = stripComments(MIGRATION);

  it("replaces only the two reviewed bodies in one bounded transaction", () => {
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    expect(sql).toContain("is distinct from 'df8ed6585fb7b04471773eb91d10f26c'");
    expect(sql).toContain("is distinct from '85da58bd4bbfec171479bf228cb9ddba'");
    expect(sql.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(2);
    expect(sql).not.toMatch(/\b(grant |revoke |create policy|alter table|create index|drop )/i);
  });

  it("adds the membership key and the role's name, and changes nothing else", () => {
    const added = definition(MIGRATION, "get_organization_analytics_snapshot");
    const start = added.indexOf("    -- #15809");
    const end = added.indexOf("    'cases', coalesce((");
    expect(start).toBeGreaterThan(0);
    const before = definition(ROLLBACK, "get_organization_analytics_snapshot");
    expect(added.slice(0, start) + added.slice(end)).toBe(before);
    const named = "          when 'regional_rep' then case when spanish then 'Representante regional' else 'Regional rep' end\n";
    expect(definition(MIGRATION, "export_member_directory_csv").replace(named, "")).toBe(definition(ROLLBACK, "export_member_directory_csv"));
  });

  it("names every role an account can hold in the directory file", () => {
    const body = definition(MIGRATION, "export_member_directory_csv");
    for (const role of ["steward", "coordinator", "regional_rep", "advisor", "admin", "vp", "secretary", "records", "treasurer", "roster"]) {
      expect(body, role).toContain(`when '${role}' then`);
    }
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const prefix = "c1580900";
const id = (n) => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const org = { shown: id(9001), small: id(9002), pair: id(9003), tiny: id(9004), empty: id(9005) };
// Settled members joined 200 days ago, recent ones 10 days ago. Each admin is
// one more settled member of the first chapter of the organization.
const CHAPTERS = {
  "c15809-shown-one": { org: org.shown, settled: 60, recent: 32 },
  "c15809-shown-two": { org: org.shown, settled: 40, recent: 0 },
  "c15809-small-big": { org: org.small, settled: 50, recent: 0 },
  "c15809-small-ten": { org: org.small, settled: 10, recent: 0 },
  "c15809-pair-big": { org: org.pair, settled: 50, recent: 3 },
  "c15809-pair-a": { org: org.pair, settled: 14, recent: 0 },
  "c15809-pair-b": { org: org.pair, settled: 13, recent: 0 },
  "c15809-tiny-one": { org: org.tiny, settled: 19, recent: 0 },
  "c15809-empty-big": { org: org.empty, settled: 50, recent: 0 },
  "c15809-empty-none": { org: org.empty, settled: 0, recent: 0 },
};
const admin = { shown: 9101, small: 9102, pair: 9103, tiny: 9104, empty: 9105 };
const plainMember = 9201;
const regionalRep = 9202;

live("the snapshot sends the organization's membership behind the privacy minimum (#15809)", () => {
  let db;

  async function people(numbers, chapter, organization, joined) {
    const ids = numbers.map(id);
    await db.query(`insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous)
      select u, 'authenticated', 'authenticated', u || '@example.invalid', '{"provider":"email","providers":["email"]}', '{}', now(), now(), false, false from unnest($1::uuid[]) u`, [ids]);
    await db.query(`insert into public.member_profiles(id, first_name, full_name, initials, chapter_id, role_line, member_since, language,
        notification_prefs, dnd_enabled, quiet_hours_timezone, urgent_notifications_enabled, shortcut_keys, work_widget_order, created_at, updated_at)
      select u, 'Fixture', 'Fixture ' || right(u::text, 4), 'FX', $2, 'Member', 2020, 'en', '{}', false, 'UTC', true, '{}', '{}', now(), now() from unnest($1::uuid[]) u`, [ids, chapter]);
    await db.query("insert into public.organization_memberships(organization_id, user_id, status) select $2, u, 'active' from unnest($1::uuid[]) u", [ids, organization]);
    if (joined) await belong(numbers, chapter, joined);
  }

  const belong = (numbers, chapter, joined) => db.query(`insert into public.member_chapter_memberships(user_id, chapter_id, status, pinned, joined_at)
    select u, $2, 'active', true, now() - $3::interval from unnest($1::uuid[]) u`, [numbers.map(id), chapter, joined]);

  async function as(userNumber, statement, args = [], aal = "aal2") {
    await db.query("savepoint caller");
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({
        sub: id(userNumber), role: "authenticated", aal, session_id: id(80000 + userNumber),
      })]);
      await db.query("set local role authenticated");
      const { rows } = await db.query(statement, args);
      return { value: rows[0].value };
    } catch (error) {
      return { code: error.code, message: error.message };
    } finally {
      await db.query("rollback to savepoint caller");
    }
  }

  const readSnapshot = (userNumber, aal) => as(userNumber, "select public.get_organization_analytics_snapshot() - 'snapshotId' - 'generatedAt' as value", [], aal);
  const membership = async (name) => {
    const { value, message } = await readSnapshot(admin[name]);
    expect(message).toBeUndefined();
    return value.membership;
  };

  // Fixture writes inside a savepoint that is undone afterwards.
  async function having(change, work) {
    await db.query("savepoint having_change");
    try {
      await db.query("set local session_replication_role = replica");
      await change();
      await db.query("set local session_replication_role = origin");
      return await work();
    } finally {
      await db.query("rollback to savepoint having_change");
    }
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "analytics-membership-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '120s'");
    await db.query("set local session_replication_role = replica");
    for (const [name, value] of Object.entries(org)) {
      await db.query("insert into public.organizations(id, slug, name, status, kind) values ($1, $2, $2, 'active', 'union')", [value, `c15809-${name}`]);
    }
    let order = 15809;
    let next = 1;
    const range = (count) => Array.from({ length: count }, () => next++);
    for (const [chapter, { org: organization, settled, recent }] of Object.entries(CHAPTERS)) {
      await db.query(`insert into public.chapters(id, name, region, is_default, order_index, organization_id, slug)
        values ($1, $1, 'east', false, $2, $3, $1)`, [chapter, order++, organization]);
      if (settled) await people(range(settled), chapter, organization, "200 days");
      if (recent) await people(range(recent), chapter, organization, "10 days");
    }
    for (const [name, number] of Object.entries(admin)) {
      const home = Object.keys(CHAPTERS).find((chapter) => CHAPTERS[chapter].org === org[name]);
      await people([number], home, org[name], "200 days");
      await db.query("insert into public.organization_role_grants(organization_id, user_id, role, granted_by) values ($1, $2, 'admin', $2)", [org[name], id(number)]);
    }
    // Two of the hundreds: a plain member, and a Regional rep of the chapter.
    await people([plainMember, regionalRep], "c15809-shown-two", org.shown, "200 days");
    for (const table of ["member_roles", "member_role_chapters"]) {
      await db.query(`insert into public.${table}(user_id, role, chapter_id, granted_by) values ($1, 'regional_rep', 'c15809-shown-two', $1)`, [id(regionalRep)]);
    }
    await db.query("set local session_replication_role = origin");
    for (const n of [...Object.values(admin), plainMember]) {
      await db.query("insert into auth.sessions(id, user_id, created_at, updated_at, aal) values ($1, $2, now(), now(), 'aal2')", [id(80000 + n), id(n)]);
      await db.query("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, secret, created_at, updated_at) values ($1, $2, 'fixture', 'totp', 'verified', 'fixture', now(), now())", [id(70000 + n), id(n)]);
    }
  }, runnerTimeout(120_000));

  afterAll(async () => {
    await db?.query("rollback").catch(() => {});
    await db?.end();
  });

  it("installed the bodies the contract pins", async () => {
    await db.query("savepoint digests");
    await db.query("set local search_path = pg_catalog");
    const { rows } = await db.query(`select pg_catalog.md5(pg_catalog.pg_get_functiondef('${SNAPSHOT}'::regprocedure)) as snapshot,
      pg_catalog.md5(pg_catalog.pg_get_functiondef('${EXPORT}'::regprocedure)) as exporter`);
    await db.query("rollback to savepoint digests");
    const pin = (start) => contract.functions.find((row) => row.sig.startsWith(start)).bodyMd5;
    expect(rows[0]).toEqual({ snapshot: pin(SNAPSHOT), exporter: pin("public.export_member_directory_csv(") });
  });

  it("sends the rounded total and the new members when every chapter is shown", async () => {
    // 60 + 32 + 40 + the admin, the plain member and the rep = 135; 32 are new.
    expect(await membership("shown")).toEqual({ organizationId: org.shown, active: 135, newIn90: 30, suppressed: false });
  }, runnerTimeout(60_000));

  it("counts a person once, and only while active in a chapter", async () => {
    const twice = await having(
      () => belong(Array.from({ length: 30 }, (_, index) => index + 1), "c15809-shown-two", "10 days"),
      () => membership("shown"));
    // In two chapters, and joined the organization long ago: not new either.
    expect(twice).toMatchObject({ active: 135, newIn90: 30 });
    const left = await having(
      () => db.query("update public.member_chapter_memberships set status = 'revoked', revoked_at = now() where user_id = any($1::uuid[])", [Array.from({ length: 10 }, (_, index) => id(index + 1))]),
      () => membership("shown"));
    expect(left).toMatchObject({ active: 125, newIn90: 30 });
    const outside = await having(() => people([9301, 9302, 9303, 9304, 9305], "c15809-shown-two", org.shown, null), () => membership("shown"));
    expect(outside).toMatchObject({ active: 135 });
  }, runnerTimeout(60_000));

  it("does not rescan a large chapter for every member", async () => {
    // Measure row visits, not machine speed. Use the membership expression
    // from the pinned snapshot, supplying its three PL/pgSQL variables.
    const expression = MIGRATION.split("    'membership', (")[1].split("\n    ),\n    'cases'")[0];
    const size = 2000;
    const plan = await having(async () => {
      await belong(Array.from({ length: size }, (_, i) => 20000 + i), "c15809-tiny-one", "200 days");
      await db.query("analyze public.member_chapter_memberships, public.chapters");
    }, async () => {
      const { rows } = await db.query(`explain (analyze, timing off, format json)
        select (${expression}) from (values ($1::uuid, 25, now())) as inputs(org, privacy_threshold, generated)`, [org.tiny]);
      return rows[0]["QUERY PLAN"][0].Plan;
    });
    const nodes = [plan];
    for (const node of nodes) nodes.push(...(node.Plans ?? []));
    const visits = nodes.filter((node) => node["Relation Name"] === "member_chapter_memberships")
      .reduce((sum, node) => sum + node["Actual Rows"] * node["Actual Loops"], 0);
    expect(visits).toBeGreaterThanOrEqual(size);
    expect(visits).toBeLessThan(size * 20);
  });

  // Put the two published chapters on the same roster, varying how much
  // they overlap. The first person is the admin. Recent members are last.
  it.each([
    // A, B, both, new, published active, published new
    [50, 55, 50, 25, null, null], // all of A plus five more
    [54, 54, 30, 25, null, null], // 75 - 50 looks safe, but only 24 outside each
    [50, 55, 5, 25, null, null], // the sum minus the union reveals five shared
    [50, 50, 25, 25, 75, 25], // each exclusive group and their overlap clear the floor
    [50, 50, 0, 45, 100, null], // only five established members in the second chapter
    [50, 50, 0, 76, 100, null], // only 24 established members in the organization
    [50, 50, 0, 25, 100, 25],
  ])("checks both totals against chapter rosters (%i, %i, shared %i, recent %i)", async (a, b, both, recent, active, newIn90) => {
    const count = a + b - both;
    const roster = [admin.shown, ...Array.from({ length: count - 1 }, (_, i) => i + 1)];
    const first = "c15809-shown-one";
    const second = "c15809-shown-two";
    const { value } = await having(async () => {
      await db.query("delete from public.member_chapter_memberships where chapter_id = any($1)", [[first, second]]);
      for (const [chapter, start, end] of [[first, 0, a], [second, a - both, count]]) {
        await belong(roster.slice(start, Math.min(end, count - recent)), chapter, "200 days");
        await belong(roster.slice(Math.max(start, count - recent), end), chapter, "10 days");
      }
    }, () => readSnapshot(admin.shown));
    expect(value.chapters.map((row) => row.memberCount)).toEqual([a, b].map((n) => n - n % 5));
    expect(value.membership).toEqual({ organizationId: org.shown, active, newIn90, suppressed: active === null });
  });

  it("holds the total back when it would give one small chapter's number", async () => {
    expect(await membership("small")).toEqual({ organizationId: org.small, active: null, newIn90: null, suppressed: true });
    // An empty chapter reads like a small one, so nobody can tell them apart.
    expect(await membership("empty")).toMatchObject({ active: null, suppressed: true });
    expect(await membership("tiny")).toMatchObject({ active: null, suppressed: true });
  }, runnerTimeout(60_000));

  it("sends the total when the people in small chapters together reach the minimum", async () => {
    // 27 people in two small chapters; 54 in the big one. 3 new people stay hidden.
    expect(await membership("pair")).toEqual({ organizationId: org.pair, active: 80, newIn90: null, suppressed: false });
  }, runnerTimeout(60_000));

  it("does not let one person joining a small chapter change whether the total shows", async () => {
    const joined = await having(() => people([9401], "c15809-pair-a", org.pair, "1 day"), () => membership("pair"));
    expect(joined).toEqual(await membership("pair"));
    const alsoHidden = await having(() => people([9402], "c15809-small-ten", org.small, "1 day"), () => membership("small"));
    expect(alsoHidden).toEqual(await membership("small"));
  }, runnerTimeout(60_000));

  it("fills the page's Membership view from the server's answer, or keeps it hidden", async () => {
    const stats = async (name) => buildOrganizationStatsSuite(
      normalizeAnalyticsSnapshot((await readSnapshot(admin[name])).value, org[name]), { organizationId: org[name] });
    expect((await stats("shown")).membership).toMatchObject({ enoughData: true, active: 135, newIn90: 30 });
    const small = await stats("small");
    expect(small.membership).toMatchObject({ enoughData: false });
    expect(small.overview).toMatchObject({ casesSuppressed: true, memberBand: null });
  }, runnerTimeout(60_000));

  it("gives nothing to a plain member or a session without the second step, and only the caller's own organization", async () => {
    expect(await readSnapshot(plainMember)).toMatchObject({ code: "42501" });
    expect(await readSnapshot(admin.shown, "aal1")).toMatchObject({ code: "42501" });
    expect((await readSnapshot(admin.pair)).value.membership.organizationId).toBe(org.pair);
  }, runnerTimeout(60_000));

  it("returns every other key exactly as before", async () => {
    for (const name of ["shown", "pair"]) {
      const { membership: _added, ...now } = (await readSnapshot(admin[name])).value;
      const before = await having(() => db.query(definition(ROLLBACK, "get_organization_analytics_snapshot")), () => readSnapshot(admin[name]));
      expect(before.value).not.toHaveProperty("membership");
      expect(now).toEqual(before.value);
    }
  }, runnerTimeout(60_000));

  it("names the Regional rep in the directory file in both languages", async () => {
    for (const [locale, label] of [["en", "Regional rep"], ["es", "Representante regional"]]) {
      const { value, message } = await as(admin.shown, "select public.export_member_directory_csv($1, 'c15809-shown-one', $2) as value", [org.shown, locale]);
      expect(message).toBeUndefined();
      expect(value.csv).toContain(`"${label}"`);
      expect(value.csv).not.toContain("regional_rep");
    }
    expect(await as(plainMember, "select public.export_member_directory_csv($1, 'c15809-shown-two', 'en') as value", [org.shown])).toMatchObject({ code: "42501" });
    expect(await as(admin.pair, "select public.export_member_directory_csv($1, 'c15809-shown-one', 'en') as value", [org.shown])).toMatchObject({ code: "PT409" });
    expect(await as(admin.shown, "select public.export_member_directory_csv($1, 'c15809-shown-one', 'en') as value", [org.shown], "aal1")).toMatchObject({ code: "42501" });
  }, runnerTimeout(60_000));
});

// @vitest-environment node
//
// BUG-UNIONGROUND-ANALYTICS-STEWARD-COUNT-HELD-BEHIND-MEMBER-FLOOR-20261125 (#10095)
//
// Steward analytics withheld "Stewards" and "Open per steward" everywhere:
// public.get_organization_analytics_snapshot published a chapter's steward
// count only when the stewards themselves numbered at least the anonymity
// floor (25) and rounded it down to 5. 20261125160302 publishes the exact
// steward count whenever the chapter's member total, rounded down to 5 as
// memberCount publishes it, less its stewards reaches the floor, and null
// otherwise. Deciding on the rounded total keeps a single member joining or
// leaving inside a bucket from changing whether the count shows (#10104).
// This file proves, on a disposable database:
// 1. The migration replaces only the reviewed body (md5 727acceb...), and
//    differs from the live 20261123061000 body in the steward expression only.
// 2. 9 stewards with 30 other members (39, published as 35) publishes 9; 9
//    stewards with 10 or 20 others stays withheld; 27 stewards with 30 others
//    publishes 27, not 25 (no rounding); 10 stewards with 25 others (35)
//    publishes at the boundary; 9 stewards with 24 others (33) and with 25
//    others (34) give the same answer, withheld, since both publish 30.
// 3. The organization total the page shows (src/features/analytics/stats.js)
//    is the sum when every chapter publishes, and is withheld when one does
//    not.
// 4. Every other key, every member figure included, is exactly what the
//    predecessor (20261123061000, rebuilt in a savepoint) returns.
// Everything runs in one transaction that is rolled back.

import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";
import { normalizeAnalyticsSnapshot } from "../src/features/analytics/dashboard.js";
import { buildOrganizationStatsSuite } from "../src/features/analytics/stats.js";
import { stripComments } from "./helpers/migration.js";

const MIGRATION_FILE = "20261125160302_analytics_steward_count_without_member_floor.sql";
const MIGRATION = readFileSync(new URL(`../supabase/migrations/${MIGRATION_FILE}`, import.meta.url), "utf8");
const PREDECESSOR_FILE = readFileSync(new URL("../supabase/migrations/20261123061000_organization_analytics_snapshot_reads_cases_once.sql", import.meta.url), "utf8");
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
// The fingerprint this edition's file asks for; the live case rebuilds the predecessor and compares.
const PREDECESSOR_MD5 = MIGRATION.match(/'([0-9a-f]{32})'/)[1];
const SIG = "public.get_organization_analytics_snapshot()";

function snapshotStatement(text) {
  const found = (text.match(/^CREATE OR REPLACE FUNCTION [\s\S]*?\n\$function\$\n/gm) || [])
    .filter((statement) => statement.startsWith("CREATE OR REPLACE FUNCTION public.get_organization_analytics_snapshot("));
  if (found.length !== 1) throw new Error("expected one snapshot definition");
  return found[0];
}

// The steward expression, from its key to the next key, in either version.
const STEWARD_SEGMENT = /\n(?:\s*--[^\n]*\n)*\s*'stewardCount',[\s\S]*?'stewardCountSuppressed',[^\n]*\n(?:\s+or [^\n]*\n)?/;

describe("the steward count leaves the member floor (#10095)", () => {
  const sql = stripComments(MIGRATION);
  const installed = snapshotStatement(MIGRATION);
  const predecessor = snapshotStatement(PREDECESSOR_FILE);

  it("replaces only the reviewed snapshot in one bounded transaction", () => {
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    expect(sql.match(new RegExp(PREDECESSOR_MD5, "g"))).toHaveLength(2);
    expect(sql).toContain("'unreviewed predecessor: public.get_organization_analytics_snapshot()'");
    expect(sql).toContain("update private.account_lifecycle_trigger_review reviewed");
    expect(sql.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(1);
    expect(sql).not.toMatch(/\b(grant |revoke |create policy|alter table|create index|drop )/i);
  });

  it("differs from the live 20261123061000 body in the steward expression only", () => {
    const code = (text) => stripComments(text.replace(STEWARD_SEGMENT, "\n")).replace(/[ \t]+$/gm, "").replace(/\n{2,}/g, "\n");
    expect(code(installed)).toBe(code(predecessor));
    expect(installed).toContain(`'stewardCount', case when (pg_catalog.floor(member_totals.value / 5.0) * 5)::integer - steward_totals.value >= privacy_threshold
          then steward_totals.value::integer else null end,
        'stewardCountSuppressed', (pg_catalog.floor(member_totals.value / 5.0) * 5)::integer - steward_totals.value < privacy_threshold
`);
    // Never the exact member total: it would let a single join
    // or departure inside a rounding bucket change the answer.
    expect(stripComments(installed)).not.toContain("member_totals.value - steward_totals.value");
    // No floor on the stewards themselves: every comparison of the steward
    // total with the floor is the rounded other-members difference.
    expect(stripComments(installed)).not.toMatch(/(?<!\* 5\)::integer - )steward_totals\.value [<>]=? privacy_threshold/);
    expect(stripComments(installed)).not.toContain("pg_catalog.floor(steward_totals.value");
    // Every member figure keeps its floor and its rounding.
    for (const needle of [
      "'memberCount', case when member_totals.value >= privacy_threshold",
      "then (pg_catalog.floor(member_totals.value / 5.0) * 5)::integer else null end",
      "having pg_catalog.count(distinct cs.user_id) >= privacy_threshold",
    ]) expect(installed).toContain(needle);
  });

  it("pins the new body in the database contract", () => {
    const entry = contract.functions.find((row) => row.sig === SIG);
    expect(entry.bodyContains).toEqual(expect.arrayContaining([
      "'stewardCount', case when (pg_catalog.floor(member_totals.value / 5.0) * 5)::integer - steward_totals.value >= privacy_threshold",
    ]));
    expect(entry.bodyForbids).toEqual(expect.arrayContaining(["pg_catalog.floor(steward_totals.value", "case when member_totals.value - steward_totals.value"]));
    expect(entry.bodyMd5).not.toBe(PREDECESSOR_MD5);
    expect(entry.note).toContain("#10095 (20261125160302)");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

const prefix = "c10095e0";
const id = (n) => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const orgA = id(9001);
const orgB = id(9002);
// Stewards and other active members per chapter. Each nine chapter also holds
// its organization's admin, so it has 9 stewards and 30 other members (39).
const CHAPTERS = {
  "c10095-a-nine": { org: orgA, stewards: 9, others: 29 },
  "c10095-a-many": { org: orgA, stewards: 27, others: 30 },
  "c10095-b-nine": { org: orgB, stewards: 9, others: 29 },
  "c10095-b-ten": { org: orgB, stewards: 9, others: 10 },
  "c10095-b-twenty": { org: orgB, stewards: 9, others: 20 },
  "c10095-b-edge": { org: orgB, stewards: 9, others: 24 },
  "c10095-b-boundary": { org: orgB, stewards: 10, others: 25 },
};
const adminA = 9101;
const adminB = 9102;

live("the snapshot publishes exact steward counts behind the other-members floor (#10095)", () => {
  let db;

  async function act(userNumber) {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({
      sub: id(userNumber), role: "authenticated", aal: "aal2", session_id: id(800 + userNumber),
    })]);
    await db.query("set local role authenticated");
  }

  async function readSnapshot(userNumber) {
    await db.query("savepoint snapshot_read");
    try {
      await act(userNumber);
      const { rows } = await db.query("select public.get_organization_analytics_snapshot() - 'snapshotId' - 'generatedAt' as value");
      return rows[0].value;
    } finally {
      await db.query("rollback to savepoint snapshot_read");
      await db.query("reset role");
    }
  }

  async function withPredecessor(work) {
    await db.query("savepoint predecessor_body");
    try {
      await db.query(snapshotStatement(PREDECESSOR_FILE));
      return await work();
    } finally {
      await db.query("rollback to savepoint predecessor_body");
    }
  }

  async function definitionMd5() {
    await db.query("savepoint definition_md5");
    try {
      await db.query("set local search_path = pg_catalog");
      const { rows } = await db.query(`select pg_catalog.md5(pg_catalog.pg_get_functiondef('${SIG}'::regprocedure)) as md5`);
      return rows[0].md5;
    } finally {
      await db.query("rollback to savepoint definition_md5");
    }
  }

  // One more active (non-steward) member of a chapter, inside the caller's
  // savepoint, so a read can compare the state before and after a join.
  async function join(chapter, org) {
    const n = 9990;
    await db.query(`insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous)
      values ($1, 'authenticated', 'authenticated', $2, '{"provider":"email","providers":["email"]}', '{}', now(), now(), false, false)`, [id(n), `${prefix}-joiner@example.invalid`]);
    await db.query(`insert into public.member_profiles(id, first_name, full_name, initials, chapter_id, role_line, member_since, language,
        notification_prefs, dnd_enabled, quiet_hours_timezone, urgent_notifications_enabled, shortcut_keys, work_widget_order, created_at, updated_at)
      values ($1, 'Fixture', 'Fixture joiner', 'FJ', $2, 'Member', 2020, 'en', '{}', false, 'UTC', true, '{}', '{}', now(), now())`, [id(n), chapter]);
    await db.query("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [org, id(n)]);
    await db.query("insert into public.member_chapter_memberships(user_id, chapter_id, status, pinned, joined_at) values ($1, $2, 'active', true, now())", [id(n), chapter]);
  }

  const fixtureChapters = (value, org) => Object.fromEntries((value.chapters || [])
    .filter((chapter) => CHAPTERS[chapter.id]?.org === org)
    .map((chapter) => [chapter.id, chapter]));
  // #15809 added the membership key; its own proof covers it.
  const withoutStewardCounts = ({ membership: _membership, ...value }) => ({
    ...value,
    chapters: (value.chapters || []).map(({ stewardCount: _count, stewardCountSuppressed: _suppressed, ...chapter }) => chapter),
  });

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "analytics-steward-count-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '120s'");
    await db.query("set local session_replication_role = replica");
    await db.query(`insert into public.organizations(id, slug, name, status, kind) values
      ($1, 'c10095-a', 'Fixture A', 'active', 'union'), ($2, 'c10095-b', 'Fixture B', 'active', 'union')`, [orgA, orgB]);
    let order = 10095;
    let next = 1;
    for (const [chapter, { org, stewards, others }] of Object.entries(CHAPTERS)) {
      await db.query(`insert into public.chapters(id, name, region, is_default, order_index, organization_id, slug)
        values ($1, $1, 'east', false, $2, $3, $1)`, [chapter, order++, org]);
      const first = next;
      const last = next + stewards + others - 1;
      next = last + 1;
      const user = "('" + prefix + "-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid";
      await db.query(`insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous)
        select ${user}, 'authenticated', 'authenticated', '${prefix}-' || n || '@example.invalid', '{"provider":"email","providers":["email"]}', '{}', now(), now(), false, false
        from generate_series($1::int, $2::int) n`, [first, last]);
      await db.query(`insert into public.member_profiles(id, first_name, full_name, initials, chapter_id, role_line, member_since, language,
          notification_prefs, dnd_enabled, quiet_hours_timezone, urgent_notifications_enabled, shortcut_keys, work_widget_order, created_at, updated_at)
        select ${user}, 'Fixture', 'Fixture member ' || n, 'FX', $3, 'Member', 2020, 'en', '{}', false, 'UTC', true, '{}', '{}', now(), now()
        from generate_series($1::int, $2::int) n`, [first, last, chapter]);
      await db.query(`insert into public.organization_memberships(organization_id, user_id, status)
        select $3, ${user}, 'active' from generate_series($1::int, $2::int) n`, [first, last, org]);
      await db.query(`insert into public.member_chapter_memberships(user_id, chapter_id, status, pinned, joined_at)
        select ${user}, $3, 'active', true, now() from generate_series($1::int, $2::int) n`, [first, last, chapter]);
      for (const table of ["member_roles", "member_role_chapters"]) {
        await db.query(`insert into public.${table}(user_id, role, chapter_id, granted_by)
          select ${user}, 'steward', $3, ${user} from generate_series($1::int, $2::int) n on conflict do nothing`, [first, first + stewards - 1, chapter]);
      }
      // One case per member in the window, so the case groups have rows too.
      await db.query(`insert into public.member_cases(id, user_id, reference, title, case_type, organization_id, chapter_id, step, articles, status, deadline, is_restricted, created_at, updated_at)
        select gen_random_uuid(), ${user}, 'c10095-' || n, 'Fixture case ' || n, 'grievance', $3, $4, 'Step 2', 'Article 5', 'active', current_date + 10, false,
          date_trunc('month', now()) - interval '20 days', now()
        from generate_series($1::int, $2::int) n`, [first, last, org, chapter]);
    }
    for (const [n, org, home] of [[adminA, orgA, "c10095-a-nine"], [adminB, orgB, "c10095-b-nine"]]) {
      await db.query(`insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous)
        values ($1, 'authenticated', 'authenticated', $2, '{"provider":"email","providers":["email"]}', '{}', now(), now(), false, false)`, [id(n), `${prefix}-admin-${n}@example.invalid`]);
      await db.query(`insert into public.member_profiles(id, first_name, full_name, initials, chapter_id, role_line, member_since, language,
          notification_prefs, dnd_enabled, quiet_hours_timezone, urgent_notifications_enabled, shortcut_keys, work_widget_order, created_at, updated_at)
        values ($1, 'Fixture', 'Fixture admin', 'FA', $2, 'Member', 2020, 'en', '{}', false, 'UTC', true, '{}', '{}', now(), now())`, [id(n), home]);
      await db.query("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [org, id(n)]);
      // The snapshot needs the caller's active chapter membership: each admin
      // is one more (non-steward) member of its organization's nine chapter.
      await db.query("insert into public.member_chapter_memberships(user_id, chapter_id, status, pinned, joined_at) values ($1, $2, 'active', true, now())", [id(n), home]);
      await db.query("insert into public.organization_role_grants(organization_id, user_id, role, granted_by) values ($1, $2, 'admin', $2)", [org, id(n)]);
    }
    await db.query("set local session_replication_role = origin");
    for (const n of [adminA, adminB]) {
      await db.query("insert into auth.sessions(id, user_id, created_at, updated_at, aal) values ($1, $2, now(), now(), 'aal2')", [id(800 + n), id(n)]);
      await db.query("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, secret, created_at, updated_at) values ($1, $2, 'fixture', 'totp', 'verified', 'fixture', now(), now())", [id(700 + n), id(n)]);
    }
  }, runnerTimeout(120_000));

  afterAll(async () => {
    await db?.query("rollback").catch(() => {});
    await db?.end();
  });

  it("installed the new body over the reviewed predecessor (md5 before and after)", async () => {
    const after = await definitionMd5();
    const before = await withPredecessor(definitionMd5);
    console.info("get_organization_analytics_snapshot md5", JSON.stringify({ before, after }));
    expect(before).toBe(PREDECESSOR_MD5);
    expect(after).toBe(contract.functions.find((row) => row.sig === SIG).bodyMd5);
  });

  it("publishes the exact steward count when the other members reach the floor, and withholds it otherwise", async () => {
    const a = fixtureChapters(await readSnapshot(adminA), orgA);
    const b = fixtureChapters(await readSnapshot(adminB), orgB);
    expect(a["c10095-a-nine"]).toMatchObject({ stewardCount: 9, stewardCountSuppressed: false, memberCount: 35 });
    expect(a["c10095-a-many"]).toMatchObject({ stewardCount: 27, stewardCountSuppressed: false, memberCount: 55 });
    expect(b["c10095-b-nine"]).toMatchObject({ stewardCount: 9, stewardCountSuppressed: false });
    expect(b["c10095-b-ten"]).toMatchObject({ stewardCount: null, stewardCountSuppressed: true, memberCount: null });
    // 29 members publish as 25, but 20 others are under the floor.
    expect(b["c10095-b-twenty"]).toMatchObject({ stewardCount: null, stewardCountSuppressed: true, memberCount: 25 });
    // 35 members, 10 stewards: the rounded total leaves exactly the floor.
    expect(b["c10095-b-boundary"]).toMatchObject({ stewardCount: 10, stewardCountSuppressed: false, memberCount: 35 });
    // 33 members, 9 stewards: published as 30, 30 - 9 = 21, withheld.
    expect(b["c10095-b-edge"]).toMatchObject({ stewardCount: null, stewardCountSuppressed: true, memberCount: 30 });
    // The predecessor withheld the nines and rounded 27 down to 25.
    const before = fixtureChapters(await withPredecessor(() => readSnapshot(adminA)), orgA);
    expect(before["c10095-a-nine"]).toMatchObject({ stewardCount: null, stewardCountSuppressed: true });
    expect(before["c10095-a-many"]).toMatchObject({ stewardCount: 25, stewardCountSuppressed: false });
  }, runnerTimeout(60_000));

  it("gives the same answer for 33 and 34 members, so one member joining or leaving inside a bucket is not seen (#10104)", async () => {
    const before = fixtureChapters(await readSnapshot(adminB), orgB)["c10095-b-edge"];
    await db.query("savepoint one_more_member");
    let after;
    try {
      await db.query("set local session_replication_role = replica");
      await join("c10095-b-edge", orgB);
      await db.query("set local session_replication_role = origin");
      after = fixtureChapters(await readSnapshot(adminB), orgB)["c10095-b-edge"];
    } finally {
      await db.query("rollback to savepoint one_more_member");
    }
    expect(before).toMatchObject({ memberCount: 30, stewardCount: null, stewardCountSuppressed: true });
    expect(after).toEqual(before);
  }, runnerTimeout(60_000));

  it("gives the page an organization total only when every chapter publishes its count", async () => {
    const a = await readSnapshot(adminA);
    const b = await readSnapshot(adminB);
    // The page's own path: normalize the server snapshot, then build the stats.
    const totalA = buildOrganizationStatsSuite(normalizeAnalyticsSnapshot(a, orgA), { organizationId: orgA }).stewards;
    const totalB = buildOrganizationStatsSuite(normalizeAnalyticsSnapshot(b, orgB), { organizationId: orgB }).stewards;
    expect(totalA).toMatchObject({ suppressed: false, stewardCount: 36 });
    expect(totalB).toMatchObject({ suppressed: true, stewardCount: null });
  }, runnerTimeout(60_000));

  it("leaves every other key, every member figure included, exactly as the predecessor returns it", async () => {
    for (const admin of [adminA, adminB]) {
      const installed = await readSnapshot(admin);
      const previous = await withPredecessor(() => readSnapshot(admin));
      expect(withoutStewardCounts(installed)).toEqual(withoutStewardCounts(previous));
      expect(installed.cases.length).toBeGreaterThan(0);
    }
  }, runnerTimeout(60_000));
});

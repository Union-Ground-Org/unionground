// @vitest-environment node
//
// REQ-UG-CASEWORK-CONSOLE-54-CASE-DASHBOARDS-20260917.
//
// Static half: the five aggregates are definers with an empty search_path,
// PUBLIC/anon/service_role execute revoked, and none of them re-implements the
// visibility rule. Live half (REQUIRE_DB_REPAIR_PROOFS=1): the scope itself,
// against a real apply — tenant, restriction, assignee and role boundaries are
// behaviour no text pin can assert.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20260917142000_case_dashboard_aggregates.sql",
);
const sql = readFileSync(migrationPath, "utf8");

const aggregates = [
  "casework_dashboard_open_cases_by_step",
  "casework_dashboard_deadlines_due_soon",
  "casework_dashboard_overdue_deadlines",
  "casework_dashboard_open_cases_by_assignee",
  "casework_dashboard_median_days_per_step",
];

describe("case dashboard aggregates", () => {
  it("wraps the whole apply in one transaction", () => {
    // A migration must be one atomic unit; this keeps that contract readable
    // from the suite.
    const statements = sql.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
    expect(statements.trimStart().startsWith("begin;")).toBe(true);
    expect(statements.trimEnd().endsWith("commit;")).toBe(true);
  });

  it("ships every aggregate as an empty-search-path definer", () => {
    for (const name of aggregates) {
      const declaration = sql.slice(sql.indexOf(`create or replace function public.${name}(`));
      const header = declaration.slice(0, declaration.indexOf("as $function$"));
      expect(header, name).toMatch(/security definer/);
      expect(header, name).toMatch(/set search_path = ''/);
      expect(header, name).toMatch(/\bstable\b/);
    }
    for (const helper of ["casework_dashboard_require_staff", "casework_dashboard_open_cases"]) {
      const declaration = sql.slice(sql.indexOf(`create or replace function private.${helper}(`));
      const header = declaration.slice(0, declaration.indexOf("as $function$"));
      expect(header, helper).toMatch(/security definer/);
      expect(header, helper).toMatch(/set search_path = ''/);
    }
  });

  it("revokes PUBLIC, anon and service_role, then grants only authenticated", () => {
    for (const name of aggregates) {
      expect(sql).toContain(`revoke all on function public.${name}()\n  from public, anon, service_role;`);
      expect(sql).toContain(`grant execute on function public.${name}() to authenticated;`);
      expect(sql).toContain(`comment on function public.${name}() is`);
    }
    for (const helper of ["casework_dashboard_require_staff", "casework_dashboard_open_cases"]) {
      expect(sql).toContain(
        `revoke all on function private.${helper}()\n  from public, anon, authenticated, service_role;`,
      );
      expect(sql).not.toContain(`grant execute on function private.${helper}() to authenticated`);
    }
  });

  it("reuses the casework suite's own visibility helper instead of restating it", () => {
    // The whole security argument of a definer aggregate is that it narrows.
    // Re-deriving the restriction rule here would let the tiles and the RLS
    // policies drift, which is exactly how a restricted case leaks as a count.
    expect(sql).toContain("private.casework_staff_can_access(");
    expect(sql).not.toMatch(/is_restricted/);
    expect(sql).not.toMatch(/casework_access_grants/);
    // Tenant bound, on the staff gate, the open-case scope and the transition
    // scope alike: a tile that skipped it would count another organization.
    const body = sql.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
    expect(body.match(/private\.current_member_organization\(\)/g) ?? []).toHaveLength(3);
    expect(body.match(/private\.current_member_chapter\(\)/g) ?? []).toHaveLength(4);
  });

  it("adds no policy, table, or table grant", () => {
    expect(sql).not.toMatch(/create policy|alter policy|drop policy/i);
    expect(sql).not.toMatch(/create table|alter table/i);
    expect(sql).not.toMatch(/grant\s+(select|insert|update|delete)/i);
  });
});

describe("case dashboard scope reuse (#10332)", () => {
  const consolidation = stripComments(loadMigrationSql("casework_dashboard_aggregate_scope_reuse"));
  const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
  const boundScope = loadMigrationSql("large_chapters_read_and_notify_in_time"); // the latest bodies (#15743)

  it("checks its predecessors, reuses one open scope and keeps the legacy endpoints", () => {
    expect(consolidation).toContain("'c5b2c42fb570ca8d3ea4129add23c0b5'");
    expect(consolidation).toContain("the #10235 next-deadline schema must be installed first");
    expect(consolidation.match(/private\.casework_dashboard_open_cases\(\)/g)).toHaveLength(1);
    expect(consolidation.match(/private\.case_next_deadline\(c.id, c.deadline, c.time_zone\)/g)).toHaveLength(1);
    expect(consolidation).toContain("recent_cases as materialized");
    expect(consolidation).toContain("visible as materialized");
    for (const name of aggregates.filter((name) => name !== "casework_dashboard_median_days_per_step")) {
      expect(consolidation).not.toContain(`function public.${name}(`);
    }
    expect(consolidation).toContain("revoke all on function public.casework_dashboard_open_case_tiles() from public, anon, service_role;");
    expect(consolidation).toContain("grant execute on function public.casework_dashboard_open_case_tiles() to authenticated;");
  });

  function routineSource(sql, sig) {
    const start = sql.toLowerCase().indexOf(`function ${sig}`);
    expect(start, sig).toBeGreaterThan(-1);
    return sql.slice(start).split("$function$")[1];
  }

  it("pins the latest STABLE dashboard reads to their complete stored sources", () => {
    // #16153 asks about a shared case instead of its member, and changes nothing else.
    const original = loadMigrationSql("moved_member_case_counted_shared_and_restricted");
    const median = "public.casework_dashboard_median_days_per_step()";
    expect(routineSource(original, median)).toBe(routineSource(loadMigrationSql("casework_dashboard_aggregate_scope_reuse"), median)
      .replace("    where (recent_cases.in_chapter or public.staff_can_see_user(c.user_id, 'coordinator'))\n",
        "    -- #16153: a shared case, whichever chapter its member has open.\n    where (recent_cases.in_chapter or private.coordinator_covers_case(c))\n"));
    for (const [sig, sql, exec] of [
      [median, original, "authenticated"],
      ["public.casework_dashboard_open_case_tiles()", boundScope, "authenticated"],
      ["private.casework_dashboard_open_cases()", boundScope, ""],
    ]) {
      const sourceMd5 = createHash("md5").update(routineSource(sql, sig)).digest("hex");
      expect(contract.functions.find((entry) => entry.sig === sig)).toMatchObject({ secdef: true, exec, sourceMd5 });
      if (exec) expect(contract.functions.find((entry) => entry.sig === sig).volatility).toBe("s");
    }
  });

  it("keeps expensive permission and deadline work behind bounded candidate sets", () => {
    const scope = routineSource(boundScope, "private.casework_dashboard_open_cases()");
    const combined = routineSource(boundScope, "public.casework_dashboard_open_case_tiles()");
    const candidateSet = scope.slice(scope.indexOf("candidates as materialized"), scope.indexOf("from candidates c"));
    expect(candidateSet).toContain("c.organization_id = caller.organization_id");
    expect(candidateSet).toContain("c.chapter_id = caller.chapter_id");
    expect(candidateSet).toContain("select distinct g.case_id");
    expect(candidateSet).toMatch(/g\.grantee_user_id = caller\.user_id and g\.revoked_at is null/);
    expect(candidateSet).toMatch(/is not true/);
    expect(candidateSet).not.toMatch(/casework_staff_can_read|staff_can_see_user/);
    // The read rule is asked once, for the bounded candidates, and not once for every case.
    expect(scope).toContain("private.case_reads_for_caller(array(select candidates.id from candidates))");
    expect(scope).not.toMatch(/private\.casework_staff_can_read\(/);
    const deadlineInputs = combined.split("deadline_inputs as materialized (")[1].split("next_deadlines as materialized (")[0];
    expect(deadlineInputs).toMatch(/where c\.id = scoped\.case_id\s+limit 1/);
    expect(deadlineInputs).toContain("from private.case_reads_for_caller(array(select open_case.case_id from scoped open_case)) reading");
    expect(deadlineInputs).toContain("where reading.readable)");
    expect(combined).toMatch(/from deadline_inputs c\s+cross join lateral private\.case_next_deadline/);
  });
});

const live = process.env.REQUIRE_DB_REPAIR_PROOFS === "1" ? describe : describe.skip;
live("case dashboard aggregate scope (disposable database)", () => {
  it("bounds every tile by tenant, restriction, assignment and staff role", () => {
    const databaseUrl = assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    const result = execFileSync(
      process.execPath,
      ["scripts/verify-case-dashboard-aggregates-local.mjs"],
      {
        encoding: "utf8",
        timeout: 180000,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, SUPABASE_DB_URL: databaseUrl },
      },
    );
    const report = JSON.parse(result.trim());
    expect(report.status).toBe("passed");
    expect(report.checks).toHaveLength(13);
    // #14648: assigned cases are the default; an opened chapter shows its ordinary grievances.
    expect(report.checks).toContain("the default steward tiles stay assignee-scoped rather than widening to the chapter");
    expect(report.checks).toContain("a chapter that opens steward reading shows its ordinary grievances and keeps restricted cases private");
  }, 190000);
});

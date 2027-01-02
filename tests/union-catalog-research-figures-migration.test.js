// @vitest-environment node
// Record #12426 (REQ-UG-CATALOG-AGREEMENT-FIGURES-AND-DOCUMENT-FACTS-PROJECTION-20261204):
// the research_figures release table and the activation that applies,
// retires and counts it. Offline checks of the migration text; the
// disposable-stack proof is tests/union-catalog-research-figures-db.test.js.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const raw = loadMigrationSql("catalog_research_figures");
const code = stripComments(raw);
const predecessorSql = loadMigrationSql("catalog_country_aware_bodies");
// The text between the dollar quotes, which is what pg_proc.prosrc stores.
function prosrcOf(sql) {
  const start = sql.indexOf("create or replace function private.catalog_activate_release(p_label text)");
  const open = sql.indexOf("as $function$", start) + "as $function$".length;
  return sql.slice(open, sql.indexOf("$function$;", open));
}

describe("research figures migration", () => {
  it("is one bounded begin/commit unit that refuses an unreviewed activation predecessor", () => {
    expect(code.trimStart().startsWith("begin;")).toBe(true);
    expect(code.trimEnd().endsWith("commit;")).toBe(true);
    expect(code).toContain("set local lock_timeout = '5s';");
    expect(code).toContain("set local statement_timeout = '60s';");
    const pinned = createHash("md5").update(prosrcOf(predecessorSql)).digest("hex");
    expect(code).toContain(`is distinct from '${pinned}' then`);
    expect(code).toContain("raise exception 'unreviewed predecessor: private.catalog_activate_release(text)' using errcode = '55000';");
  });

  it("creates an operator-only table: RLS forced, no policy, no grant to any role", () => {
    expect(code).toContain("alter table private.catalog_research_figures enable row level security;");
    expect(code).toContain("alter table private.catalog_research_figures force row level security;");
    expect(code).toContain("revoke all on table private.catalog_research_figures from public, anon, authenticated, service_role;");
    expect(code).not.toMatch(/create policy/i);
    expect(code).not.toMatch(/^\s*grant\s/im);
    expect(code).not.toMatch(/create (or replace )?function public\./i);
  });

});

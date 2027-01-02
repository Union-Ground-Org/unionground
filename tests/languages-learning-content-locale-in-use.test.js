// @vitest-environment node
// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122 (#9520): a language
// that learning content still names cannot leave the registry, as the locale
// foreign keys already ensure for every other locale column. The behaviour is
// proved on a migrated database in tests/learning-content-db.test.js; this
// pins the shape.
import { describe, expect, it } from "vitest";
import { fnBody, loadMigrationSql } from "./helpers/migration.js";

const sql = loadMigrationSql("20261206104260_");
const statements = sql.replace(/--[^\n]*/g, "");

describe("the language-in-use guard for learning content", () => {
  it("installs only after the registry and the content check", () => {
    expect(statements).toContain("pg_catalog.to_regclass('private.languages') is null");
    expect(statements).toContain("pg_catalog.to_regprocedure('private.learning_payload_language_listed()') is null");
    expect(statements.indexOf("do $guard$")).toBeLessThan(statements.indexOf("create function private.language_learning_content_in_use("));
  });

  it("refuses removing or renaming a code that content names, with the foreign key's SQLSTATE", () => {
    const guard = fnBody(sql, "private.language_learning_content_in_use");
    expect(guard).toContain("if tg_op = 'UPDATE' and new.code = old.code then");
    expect(guard).toContain("where c.payload ->> 'locale' = old.code");
    expect(guard).toContain("using errcode = '23503'");
    expect(guard).toMatch(/security definer\s+set search_path = ''/);
    expect(statements).toContain("revoke all on function private.language_learning_content_in_use() from public, anon, authenticated, service_role;");
    expect(statements).toMatch(/create trigger languages_learning_content_locale_in_use\s+before delete or update of code on private\.languages\s+for each row execute function private\.language_learning_content_in_use\(\);/);
  });

  it("writes nothing and names the pair nowhere", () => {
    const guard = fnBody(sql, "private.language_learning_content_in_use");
    expect(guard).not.toMatch(/\b(insert|update|delete)\s+(into\s+|from\s+)?(public|private)\./i);
    expect(statements).not.toMatch(/\(\s*'en'\s*,\s*'es'\s*\)|array\[\s*'en'\s*,\s*'es'\s*\]/i);
  });
});

// @vitest-environment node
// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122 (#9520): the two
// refusals database step A held out ask the language registry. The behaviour
// is proved on a migrated database in tests/learning-content-db.test.js and
// tests/public-interest-stop-confirmation-db.test.js; this pins the shape.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fnBody, loadMigrationSql } from "./helpers/migration.js";

const sql = loadMigrationSql("20261206104200_");
const statements = sql.replace(/--[^\n]*/g, "");

describe("the refusals step A held out", () => {
  it("names the language pair nowhere except in its own description", () => {
    expect(statements).not.toMatch(/\(\s*'en'\s*,\s*'es'\s*\)|array\[\s*'en'\s*,\s*'es'\s*\]/i);
  });

  it("re-emits only after checking both reviewed predecessors and the registry", () => {
    expect(statements).toMatch(/"private\.learning_payload_valid\(jsonb\)": "[0-9a-f]{32}"/);
    expect(statements).toMatch(/"public\.submit_public_interest\(text, text, text, text, text, text, text, text\)": "[0-9a-f]{32}"/);
    expect(statements).toContain("to_regprocedure('private.is_language(text)') is null");
    expect(statements.indexOf("do $guard$")).toBeLessThan(statements.indexOf("create or replace function public.submit_public_interest("));
  });

  it("asks the registry in the public interest form's language test", () => {
    expect(fnBody(sql, "public.submit_public_interest")).toContain("or p_locale is null or not private.is_language(p_locale)");
  });

  it("keeps the CHECK function immutable and table-free, and checks the locale in a trigger", () => {
    const valid = fnBody(sql, "private.learning_payload_valid");
    expect(valid).toMatch(/language plpgsql immutable/);
    expect(valid).not.toMatch(/\bfrom\s+(?:public|private)\.|is_language/);
    expect(valid).toContain("jsonb_typeof(p->k) <> 'string'");
    const listed = fnBody(sql, "private.learning_payload_language_listed");
    expect(listed).toContain("not private.is_language(new.payload ->> 'locale')");
    expect(listed).toContain("using errcode = '22023'");
    expect(statements).toMatch(/create trigger learning_content_payload_language_listed\s+before insert or update of payload on private\.learning_content\s+for each row execute function private\.learning_payload_language_listed\(\);/);
  });
});

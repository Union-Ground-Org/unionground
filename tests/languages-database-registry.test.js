// @vitest-environment node
// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122 (#9520), database
// step A: private.languages is the database's checked mirror of the one list
// in src/lib/languages.js. It holds the same codes in the same order, and the
// column checks and refusals that named the pair now read it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SHIPPED_LANGUAGES } from "../src/lib/languages.js";

const MIGRATION = "supabase/migrations/20261206104040_languages_registry_and_record_translations.sql";
const sql = readFileSync(MIGRATION, "utf8");
const statements = sql.replace(/--[^\n]*/g, "");
// The statements outside routine bodies: what the migration itself runs.
const topLevel = statements.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, "$routine$");

describe("the database language registry", () => {
  it("seeds exactly the shipped languages, in the list order", () => {
    const seed = statements.match(/insert into private\.languages \(code, position\) values ([^;]+);/);
    expect(seed).not.toBeNull();
    const rows = [...seed[1].matchAll(/\('([a-z]+)', (\d+)\)/g)].map(([, code, position]) => [code, Number(position)]);
    expect(rows).toEqual(SHIPPED_LANGUAGES.map((code, index) => [code, index + 1]));
    expect(SHIPPED_LANGUAGES).toEqual(["en", "es"]);
  });

  it("names the pair nowhere except in its own description", () => {
    expect(statements).not.toMatch(/\(\s*'en'\s*,\s*'es'\s*\)|array\[\s*'en'\s*,\s*'es'\s*\]/i);
  });

  it("adds every foreign key NOT VALID and then validates it", () => {
    const added = [...statements.matchAll(/add constraint (\w+)\s+foreign key \([a-z_]+\) references private\.languages \(code\) not valid;/g)].map(([, name]) => name);
    const validated = [...statements.matchAll(/validate constraint (\w+);/g)].map(([, name]) => name);
    expect(added.length).toBe(17);
    expect(validated.sort()).toEqual([...added].sort());
  });

  it("never rewrites a source row: the translation backfill only inserts", () => {
    expect(topLevel).not.toMatch(/\bupdate\s+(?:only\s+)?(?:public|private)\./i);
    expect(topLevel).toMatch(/insert into private\.record_translations/);
  });
});

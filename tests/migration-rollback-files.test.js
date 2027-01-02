// @vitest-environment node
//
// Every migration merged after 20261220233000 needs a way back before it is
// applied to a hosted database: supabase/rollback/<the migration's own file
// name>, or a written reason below. Each rollback was run on a disposable
// database before it was committed; this only keeps the next one from being
// forgotten.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";

const AFTER = "20261220233000";

// "<stamp>_<name>.sql": "why it cannot be rolled back, and what an operator does instead"
const NO_ROLLBACK = {};

const list = (directory) => readdirSync(new URL(`../${directory}/`, import.meta.url))
  .filter((name) => /^\d{14}_.+\.sql$/.test(name) && name.slice(0, 14) > AFTER);
const migrations = list("supabase/migrations");
const rollbacks = list("supabase/rollback");

describe("a way back for every migration after 20261220233000", () => {
  it("has a rollback file or a written reason", () => {
    expect(migrations.length).toBeGreaterThan(0);
    const missing = migrations.filter((name) => !rollbacks.includes(name) && !(NO_ROLLBACK[name]?.trim().length >= 40));
    expect(missing, "Add supabase/rollback/<same file name>, or say in NO_ROLLBACK why there is none and what an operator does").toEqual([]);
  });

  it("names a merged migration in every rollback and reason, and never both", () => {
    expect([...rollbacks, ...Object.keys(NO_ROLLBACK)].filter((name) => !migrations.includes(name))).toEqual([]);
    expect(Object.keys(NO_ROLLBACK).filter((name) => rollbacks.includes(name))).toEqual([]);
  });

  it.each(rollbacks)("%s runs in one transaction with a short lock limit", (name) => {
    const sql = readFileSync(new URL(`../supabase/rollback/${name}`, import.meta.url), "utf8");
    expect(sourceTransactionProblem(sql)).toBeNull();
    expect(sql).toMatch(/^set local lock_timeout = '[1-5]s';$/m);
  });
});

// @vitest-environment node
// Upstream rewrote a role title in its stored rights lessons here. This edition's lessons
// use their own words and name no such role, so its migration is a no-op; the stored rows
// are still read for it.
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rightsLessonFallback } from "../src/data/rightsLabels.js";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const sql = stripComments(loadMigrationSql("rights_lessons_steward_titles"));
const LOWER_EN = /\b(?:a|your) steward\b/u;
const LOWER_ES = /\b(?:un|tu) delegad[oa]\b(?!\/)/u;

describe("rights lessons role titles migration contract", () => {
  it("changes nothing in this edition, whose lessons name no such role", () => {
    const text = sql.replace(/\s+/g, " ").trim();
    expect(text).toBe("begin; select 'not applicable: role titles in upstream rights lessons' as history_note; commit;");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("rights lessons role titles on an owned rollback database", () => {
  let db;
  const rows = async (query, args = []) => (await db.query(query, args)).rows;

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "rights-lessons-steward-titles-proof" });
    await db.connect(); await db.query("begin");
  });
  afterEach(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("stores every lesson with the role written as its title, in both languages", async () => {
    const lessons = await rows("select id, description, description_es, steps::text as steps, steps_es::text as steps_es from public.member_rights_lessons order by id");
    expect(lessons.map((lesson) => lesson.id)).toEqual(expect.arrayContaining(["harassment", "pip", "retaliation", "safety", "weingarten"]));
    for (const lesson of lessons) {
      expect(`${lesson.description} ${lesson.steps}`, lesson.id).not.toMatch(LOWER_EN);
      expect(`${lesson.description_es} ${lesson.steps_es}`, lesson.id).not.toMatch(LOWER_ES);
    }
  });

  it("keeps the Weingarten row and its missing-row fallback saying the same steps", async () => {
    const [row] = await rows("select steps, steps_es from public.member_rights_lessons where id='weingarten'");
    expect(row.steps).toEqual(rightsLessonFallback("en").steps);
    expect(row.steps_es).toEqual(rightsLessonFallback("es").steps);
  });

  it("holds no statement-level trigger that would take a global lock", async () => {
    expect(await rows(
      "select tgname from pg_catalog.pg_trigger where tgrelid='public.member_rights_lessons'::regclass and not tgisinternal and (tgtype & 1) = 0",
    )).toEqual([]);
  });
});

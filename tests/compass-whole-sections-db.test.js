// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { loadMigrationSql, fnBody } from "./helpers/migration.js";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

// BUG-UNIONGROUND-MESH-CONTRACT-WHOLE-SECTIONS-20261210 (#13774), the Compass
// part: each source is the whole record when it fits in 1,800 characters,
// otherwise its opening, ended at a sentence (else a word) end. This runs the
// shipping private.compass_section_snippet in an owned database.
const sql = loadMigrationSql("compass_whole_sections");

// The two round-1 scenarios of #13845: a long article whose answer is in its
// opening, with the question's words (or a word sharing their stem) only
// further on. The old query-aware cut jumped to the later sentence.
const VACATION_BODY = `Annual leave: each employee earns twelve days of paid leave a year, taken in full or half days. ${"Parking permits and building badges are issued by the facilities office. ".repeat(30)}This contract expires on June 30, 2027.`;
const SALARY_BODY = `The salary is thirty dollars per hour. ${"Annual leave follows the calendar. ".repeat(60)}Salaried employees follow the holiday schedule.`;

describe.skipIf(!process.env.SUPABASE_DB_URL)("Compass whole-section snippets (disposable PostgreSQL)", () => {
  let admin; let client; let database;
  beforeAll(async () => {
    const url = new URL(assertDisposableProofUrl(process.env.SUPABASE_DB_URL));
    admin = new pg.Client({ connectionString: url.toString() }); await admin.connect();
    database = `compass_whole_sections_${process.pid}_${Date.now()}`;
    await admin.query(`create database ${database} template template0`);
    url.pathname = `/${database}`;
    client = new pg.Client({ connectionString: url.toString() }); await client.connect();
    await client.query("create schema private");
    await client.query(fnBody(sql, "private.compass_section_snippet"));
  });
  afterAll(async () => {
    await client?.end();
    if (admin && database) await admin.query(`drop database if exists ${database}`);
    await admin?.end();
  });
  const snippet = async (text, cap = 1800) => (await client.query("select private.compass_section_snippet($1, $2) as s", [text, cap])).rows[0].s;

  it("returns a record that fits whole, and null for no text", async () => {
    const article = "Article 16 Out of Title Work. An employee assigned to a higher grade for more than thirty days is paid at the higher rate from the first day.";
    expect(await snippet(article)).toBe(article);
    expect(await snippet(null)).toBeNull();
  });

  it("keeps the opening of a long record, ended at a sentence end", async () => {
    const text = `Section 1 Work in a Higher Classification. An employee assigned to a higher grade is paid at the higher rate. ${"More language about other subjects. ".repeat(80)}`;
    const shown = await snippet(text);
    expect(text.startsWith(shown)).toBe(true);
    expect(shown.length).toBeLessThanOrEqual(1800);
    expect(shown.endsWith(".")).toBe(true);
  });

  it("keeps the answer in the opening when the question's words appear only later (#13845 round 1)", async () => {
    for (const body of [VACATION_BODY, SALARY_BODY]) {
      const shown = await snippet(body);
      expect(body.startsWith(shown)).toBe(true);
    }
    expect(await snippet(VACATION_BODY)).not.toContain("expires");
    expect(await snippet(SALARY_BODY)).not.toContain("Salaried");
  });

  it("never cuts inside a word or a figure", async () => {
    const text = Array.from({ length: 400 }, (_, i) => `Step ${i} pays $${(2000 + i).toFixed(2)}`).join(" ");
    const shown = await snippet(text);
    expect(text.startsWith(shown)).toBe(true);
    expect(text[shown.length]).toBe(" ");
    expect(shown.length).toBeGreaterThan(1700);
    expect(shown.length).toBeLessThanOrEqual(1800);
  });

  it("counts characters, not bytes or UTF-16 units, at the boundary", async () => {
    const exact = `${"a".repeat(1799)}😀`;
    expect(await snippet(exact)).toBe(exact);
    const over = `${"a ".repeat(900)}😀😀`;
    const shown = await snippet(over);
    expect([...shown].length).toBeLessThanOrEqual(1800);
    expect(over.startsWith(shown)).toBe(true);
  });
});

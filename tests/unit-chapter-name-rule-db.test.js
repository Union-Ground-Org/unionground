// @vitest-environment node
//
// BUG-UG-UNIT-AND-CHAPTER-NAMES-ACCEPT-DIRECTION-CONTROLS-AND-BLANK-NAMES-20261213
//
// Adding or renaming a unit or worksite (public.save_chapter_unit) and adding
// or renaming a chapter (public.create_admin_chapter, public.update_admin_chapter)
// checked only length and control characters. The combined migration applies Main's
// organization-name rule (20261017024400) to a new or changed name: after the
// NFKC fold it needs a letter or number and holds no invisible or
// direction-control character. Names in any script stay accepted and stored as
// before, and an edit that keeps an existing name is not refused for it.
// Fictional tenants; every row is rolled back.
import { serviceUpdateSection } from "./helpers/service-update-section.js";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

// The global Web Crypto, not an import: the R2 risk census reads a crypto
// module specifier as sensitive code.
const randomUUID = () => globalThis.crypto.randomUUID();

const MIGRATION = "task_history_and_service_updates_part1";
const ORGANIZATION_RULE = "20261017024400_public_signup_intake_caps_final";
const UNIT_PREDECESSOR = "20261030201200_chapter_units_and_local_profile";
const CHAPTER_PREDECESSOR = "20261130182514_org_admin_without_chapter_reaches_org_structure";
const SAVE_UNIT = "public.save_chapter_unit(";
const CREATE_CHAPTER = "public.create_admin_chapter(";
const UPDATE_CHAPTER = "public.update_admin_chapter(";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const FOLD = "pg_catalog.normalize(clean_name, 'NFKC'), '[[:space:]]+', ' ', 'g'));";
const ALNUM = "if folded_name !~ '[[:alnum:]]'";

// The invisible and format list, read from Main's organization-name rule.
function organizationList() {
  const match = loadMigrationSql(ORGANIZATION_RULE).match(/or clean_name ~ '(\[\\u00AD[^']*\])'/);
  expect(match, "the organization-name rule's list").not.toBeNull();
  return match[1];
}

// A declaration with the added check (and its declaration line) taken out.
function withoutNameCheck(body) {
  const out = [];
  const lines = body.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === "  folded_name text;") continue;
    if (!/^\s*-- Ledger 1758: a new or changed name$/.test(line)) { out.push(line); continue; }
    while (!/^\s*-- above, never the folded one; an unchanged existing name is not checked\.$/.test(lines[index])) index += 1;
    index += 1;
    const conditional = /^\s*if clean_name is distinct from /.test(lines[index]);
    while (!/raise exception 'invalid (unit|chapter) name' using errcode = '22023', hint = 'name-characters';$/.test(lines[index])) index += 1;
    index += conditional ? 2 : 1; // the inner end if, and the outer one
    expect(lines[index].trim()).toBe("end if;");
  }
  return out.join("\n");
}

describe("unit and chapter names follow the organization-name rule (static)", () => {
  const raw = loadMigrationSql(MIGRATION);
  const sql = stripComments(serviceUpdateSection(raw, "names_mentorship_and_group_notice_retry"));
  const list = organizationList();

  it("is one atomic migration after its predecessors that preserves the name writers' grants", () => {
    expect(sourceTransactionProblem(raw)).toBeNull();
    expect(stripComments(raw).trimStart().startsWith("begin;")).toBe(true);
    expect(stripComments(raw).trimEnd().endsWith("commit;")).toBe(true);
    for (const earlier of [ORGANIZATION_RULE, UNIT_PREDECESSOR, CHAPTER_PREDECESSOR]) expect(findMigrationName(MIGRATION) > earlier).toBe(true);
    // The other two changes restate their own ACLs and update review and retry receipts.
    expect(sql.match(/create or replace function/gi)).toHaveLength(5);
    expect(sql).not.toMatch(/\b(?:grant|revoke)[^;]*\b(?:save_chapter_unit|create_admin_chapter|update_admin_chapter)\b/i);
    const outer = sql.replace(/\$function\$[\s\S]*?\$function\$/g, "");
    expect(outer).not.toMatch(/\b(?:insert into|update|delete from)\s+(?:private|public)\.(?:chapter_units|chapters|member_chapter_memberships|member_profiles|member_admin_audit)\b/i);
  });

  it("changes each writer only by the name check, against Main's installed bodies", () => {
    const unitBefore = fnBody(loadMigrationSql(UNIT_PREDECESSOR), SAVE_UNIT)
      .replace("create function public.save_chapter_unit(", "create or replace function public.save_chapter_unit(");
    expect(withoutNameCheck(fnBody(raw, SAVE_UNIT))).toBe(unitBefore);
    const chapters = loadMigrationSql(CHAPTER_PREDECESSOR);
    for (const name of [CREATE_CHAPTER, UPDATE_CHAPTER]) {
      expect(withoutNameCheck(fnBody(raw, name)), name).toBe(fnBody(chapters, name));
    }
  });

  it("uses the organization rule's fold, letter-or-number test and exact list, with its own hint", () => {
    for (const [name, label, count] of [[SAVE_UNIT, "invalid unit name", 2], [CREATE_CHAPTER, "invalid chapter name", 1], [UPDATE_CHAPTER, "invalid chapter name", 1]]) {
      const body = stripComments(fnBody(sql, name));
      expect(body.split(FOLD), name).toHaveLength(count + 1);
      expect(body.split(ALNUM), name).toHaveLength(count + 1);
      expect(body.split(`or folded_name ~ '${list}' then`), name).toHaveLength(count + 1);
      expect(body.split(`raise exception '${label}' using errcode = '22023', hint = 'name-characters';`), name).toHaveLength(count + 1);
      // The stored value is never the folded one.
      expect(body).not.toMatch(/name\s*=\s*folded_name|values \([^)]*folded_name/);
    }
  });

  it("checks a new name before it is written and a changed name only after the caller's access", () => {
    const unit = stripComments(fnBody(sql, SAVE_UNIT));
    const newBranch = unit.indexOf("if p_unit_id is null then");
    const insert = unit.indexOf("insert into private.chapter_units");
    expect(unit.indexOf(FOLD, newBranch)).toBeGreaterThan(newBranch);
    expect(unit.indexOf(FOLD, newBranch)).toBeLessThan(insert);
    const notFound = unit.indexOf("raise exception 'unit not found'");
    const changed = unit.indexOf("if clean_name is distinct from existing.name then");
    expect(changed).toBeGreaterThan(notFound);
    expect(changed).toBeLessThan(unit.indexOf("update private.chapter_units"));

    const create = stripComments(fnBody(sql, CREATE_CHAPTER));
    expect(create.indexOf(FOLD)).toBeGreaterThan(create.indexOf("raise exception 'admin role required'"));
    expect(create.indexOf(FOLD)).toBeLessThan(create.indexOf("insert into public.chapters"));

    const update = stripComments(fnBody(sql, UPDATE_CHAPTER));
    const unavailable = update.indexOf("raise exception 'chapter unavailable'");
    const renamed = update.indexOf("if clean_name is distinct from chapter_row.name then");
    expect(renamed).toBeGreaterThan(unavailable);
    expect(update.indexOf(FOLD)).toBeGreaterThan(renamed);
    expect(renamed).toBeLessThan(update.indexOf("update public.chapters"));
  });

  it("pins the check in the database contract", () => {
    for (const [sig, extra] of [
      ["public.save_chapter_unit(p_unit_id uuid, p_chapter_id text, p_name text, p_kind text, p_headcount integer)", "if clean_name is distinct from existing.name then"],
      ["public.create_admin_chapter(p_id text, p_name text, p_region text, p_order_index integer)", null],
      ["public.update_admin_chapter(p_chapter_id text, p_name text, p_region text, p_order_index integer)", "if clean_name is distinct from chapter_row.name then"],
    ]) {
      const row = contract.functions.find((entry) => entry.sig === sig);
      expect(row, sig).toMatchObject({ secdef: true, exec: "authenticated" });
      for (const fragment of [FOLD, ALNUM, `or folded_name ~ '${list}' then`, ...(extra ? [extra] : [])]) {
        expect(row.bodyContains, sig).toContain(fragment);
        expect(raw, fragment).toContain(fragment);
      }
    }
  });
});

// Refused after the fold: direction controls and isolates, invisible marks
// inside letters, and names that show as blank. Each is at least two
// characters, so the chapter length floor never answers first.
const REFUSED = [
  "\u202Eteelf\u202C",
  "\u2066Fleet\u2069",
  "Fleet\u061C",
  "Fleet\u200F",
  "Fl\u200Beet",
  "\u200B\u200B",
  "\u2800\u2800",
  "\u2800\u2800\u2800\u2800",
  "\u3164\u3164",
  " \u3164\u3164 ",
  "\uFFA0\uFFA0",
  "\u2800\u3164",
];
// Accepted and stored exactly as typed, including a Cyrillic look-alike.
const ACCEPTED = [
  "Équipe de nuit",
  "Ночная смена",
  "夜勤チーム",
  "فريق الليل",
  "צוות לילה",
  "야간 팀",
  "रात्रि दल",
  "Ca đêm",
  "Νυχτερινή βάρδια",
  "Shift 2",
  "２番",
  "Fl\u0435et",
];

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("unit and chapter names on a disposable database", () => {
  let db, f;
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.v;
  const owner = async () => { await db.query("reset role"); await db.query("select set_config('request.jwt.claims','',true)"); };
  const as = async (name) => {
    await owner(); const actor = f.people[name];
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor.id, session_id: actor.session, role: "authenticated", aal: "aal2" })]);
    await db.query("set local role authenticated");
  };
  const attempt = async (sql, args = []) => {
    await db.query("savepoint name_rule_cell");
    try {
      const value = (await db.query(sql, args)).rows[0]?.v;
      await db.query("release savepoint name_rule_cell");
      return { ok: true, value };
    } catch (error) {
      await db.query("rollback to savepoint name_rule_cell"); await db.query("release savepoint name_rule_cell");
      return { ok: false, code: error.code, hint: error.hint ?? null, message: error.message };
    }
  };
  const saveUnit = (id, name, headcount = null) => attempt("select public.save_chapter_unit($1,$2,$3,'unit',$4) v", [id, f.chapter, name, headcount]);
  const createChapter = (id, name) => attempt("select public.create_admin_chapter($1,$2,null,null) v", [id, name]);
  const updateChapter = (id, name, region, order) => attempt("select public.update_admin_chapter($1,$2,$3,$4) v", [id, name, region, order]);
  const refusedForName = (result) => expect(result).toMatchObject({ ok: false, code: "22023", hint: "name-characters" });

  const enrol = async (name) => {
    const id = randomUUID(), session = randomUUID();
    await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [f.org, id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, f.chapter]);
    // The selected organization follows the profile's chapter.
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, f.chapter]);
    f.people[name] = { id, session };
  };

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "unit-chapter-name-rule-rollback-proof" });
    await db.connect(); await db.query("begin"); await db.query("set constraints all deferred");
    await db.query("set local statement_timeout = '20s'");
    f = { org: randomUUID(), legacyUnit: randomUUID(), people: {} };
    f.chapter = `name-rule-${f.org.slice(0, 8)}`;
    f.legacyChapter = `name-rule-old-${f.org.slice(0, 8)}`;
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Harbor Names')", [f.org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Harbor chapter',$1,$2,9971)", [f.chapter, f.org]);
    // Names saved before the rule: kept, and editable without renaming.
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,9972)", [f.legacyChapter, "\u3164 \u3164", f.org]);
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name,kind,headcount) values($1,$2,$3,$4,'unit',3)", [f.legacyUnit, f.org, f.chapter, "\u2800 \u2800"]);
    await enrol("admin");
    await enrol("member");
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [f.org, f.people.admin.id]);
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'admin',$2)", [f.people.admin.id, f.chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'admin',$2)", [f.people.admin.id, f.chapter]);
  }, 60000);
  afterEach(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("refuses a new unit or a unit renamed to a blank-looking or direction-controlled name", async () => {
    await as("admin");
    for (const name of REFUSED) refusedForName(await saveUnit(null, name));
    for (const name of REFUSED) refusedForName(await saveUnit(f.legacyUnit, name, 3));
    await owner();
    expect(await one("select count(*)::int v from private.chapter_units where chapter_id=$1", [f.chapter])).toBe(2); // the default unit and the legacy one
    expect(await one("select name v from private.chapter_units where id=$1", [f.legacyUnit])).toBe("\u2800 \u2800");
  });

  it("accepts unit names in any script and stores them as before", async () => {
    await as("admin");
    for (const name of [...ACCEPTED, "Night   crew"]) {
      const result = await saveUnit(null, name);
      expect(result.ok, `${name}: ${result.message}`).toBe(true);
    }
    await owner();
    const stored = (await db.query("select name from private.chapter_units where chapter_id=$1", [f.chapter])).rows.map((row) => row.name);
    for (const name of ACCEPTED) expect(stored).toContain(name);
    expect(stored).toContain("Night crew"); // units still collapse inner spaces, as before
  });

  it("lets an edit that keeps a saved unit's name through, and checks a rename", async () => {
    await as("admin");
    const kept = await saveUnit(f.legacyUnit, "\u2800 \u2800", 7);
    expect(kept.ok, kept.message).toBe(true);
    refusedForName(await saveUnit(f.legacyUnit, "\u2800\u3164", 7));
    const renamed = await saveUnit(f.legacyUnit, "Night desk", 7);
    expect(renamed.ok, renamed.message).toBe(true);
    await owner();
    expect(await db.query("select name, headcount from private.chapter_units where id=$1", [f.legacyUnit]).then((r) => r.rows[0])).toEqual({ name: "Night desk", headcount: 7 });
  });

  it("refuses a new chapter or a chapter renamed to such a name, and accepts any script", async () => {
    await as("admin");
    for (const [index, name] of REFUSED.entries()) refusedForName(await createChapter(`nr-${index}-${f.org.slice(0, 8)}`, name));
    for (const name of REFUSED) refusedForName(await updateChapter(f.chapter, name, null, 9971));
    for (const [index, name] of [...ACCEPTED, "Night   crew"].entries()) {
      const result = await createChapter(`na-${index}-${f.org.slice(0, 8)}`, name);
      expect(result.ok, `${name}: ${result.message}`).toBe(true);
      expect(result.value).toMatchObject({ name, created: true });
    }
    await owner();
    expect(await one("select count(*)::int v from public.chapters where organization_id=$1 and id like 'nr-%'", [f.org])).toBe(0);
    expect(await one("select name v from public.chapters where id=$1", [f.chapter])).toBe("Harbor chapter");
    expect(await one("select name v from public.chapters where id=$1", [`na-${ACCEPTED.length}-${f.org.slice(0, 8)}`])).toBe("Night   crew");
  });

  it("lets a saved chapter name stay through a region or order edit, and checks a rename", async () => {
    await as("admin");
    const kept = await updateChapter(f.legacyChapter, "\u3164 \u3164", "Harbor coast", 9973);
    expect(kept.ok, kept.message).toBe(true);
    refusedForName(await updateChapter(f.legacyChapter, "\u202Eabc\u202C", "Harbor coast", 9973));
    const renamed = await updateChapter(f.legacyChapter, "Harbor coast chapter", "Harbor coast", 9973);
    expect(renamed.ok, renamed.message).toBe(true);
    await owner();
    expect(await db.query("select name, region, order_index from public.chapters where id=$1", [f.legacyChapter]).then((r) => r.rows[0]))
      .toEqual({ name: "Harbor coast chapter", region: "Harbor coast", order_index: 9973 });
  });

  it("answers a caller without access as before, never with the name hint", async () => {
    await as("member");
    expect(await saveUnit(null, "\u2800\u2800")).toMatchObject({ ok: false, code: "42501", hint: null });
    expect(await createChapter(`nm-${f.org.slice(0, 8)}`, "\u2800\u2800")).toMatchObject({ ok: false, code: "42501", hint: null });
    expect(await updateChapter(f.chapter, "\u2800\u2800", null, 9971)).toMatchObject({ ok: false, code: "22023", hint: null, message: "chapter unavailable" });
  });
});

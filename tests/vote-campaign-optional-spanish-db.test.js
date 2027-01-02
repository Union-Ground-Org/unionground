// @vitest-environment node
//
// #9520 (REQ-UG-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122), campaign
// saves. A blank Spanish ballot or pulse title or choice is saved blank, never
// as a copy of the English, so an admin's later English correction is what
// Spanish readers see (they fall back to the current English). English stays
// required, typed Spanish keeps its bounds, and the per-language mirror keeps
// a Spanish row only for real Spanish.
import { serviceUpdateSection } from "./helpers/service-update-section.js";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const sql = loadMigrationSql("task_history_and_service_updates_part1");
const code = stripComments(serviceUpdateSection(sql, "keep_missing_spanish_blank_in_campaign_saves"));
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const SAVE_SIG = "public.save_vote_campaign_draft(p_kind text, p_campaign_id text, p_scope text, p_title_en text, p_title_es text, p_closes_at timestamp with time zone, p_quorum_target integer, p_body_en text, p_body_es text, p_options jsonb)";

describe("optional Spanish campaign save migration (static)", () => {
  it("passes the hosted transaction guard and replaces only the save, after pinning its reviewed predecessor", () => {
    expect(sourceTransactionProblem(sql)).toBeNull();
    expect([...code.matchAll(/create or replace function ([a-z_.]+)\(/gi)].map((match) => match[1].toLowerCase()))
      .toEqual(["public.save_vote_campaign_draft"]);
    expect(code).toContain("'f5c82eccd4520613ff3bd01f61a9854c'");
    expect(code.indexOf("$predecessor$")).toBeLessThan(code.search(/create or replace function/i));
  });

  it("rewrites no stored campaign row and keeps English required", () => {
    expect(code).not.toMatch(/\bupdate public\.member_(ballots|surveys|ballot_options|survey_options)\b(?! b\b| s\b)/i);
    expect(code).not.toMatch(/\balter table\b/i);
    expect(code).toContain("pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title_en, ''))) not between 3 and 160");
    expect(code).toContain("pg_catalog.char_length(pg_catalog.btrim(coalesce(option_row.value->>'labelEn', ''))) not between 1 and 160");
    expect(code.match(/title_es = pg_catalog\.btrim\(coalesce\(p_title_es, ''\)\)/g)).toHaveLength(2);
    expect(code.match(/pg_catalog\.btrim\(coalesce\(value->>'labelEs', ''\)\)/g)).toHaveLength(2);
  });

  it("pins the optional Spanish save in the database contract", () => {
    const entry = contract.functions.find((row) => row.sig === SAVE_SIG);
    expect(entry.bodyContains).toEqual(expect.arrayContaining([
      "title_es = pg_catalog.btrim(coalesce(p_title_es, ''))",
      "pg_catalog.btrim(coalesce(value->>'labelEs', ''))",
    ]));
    expect(entry.bodyForbids).toContain("pg_catalog.btrim(coalesce(p_title_es, ''))) not between 3 and 160");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("optional Spanish campaign saves on an owned rollback database", () => {
  let db, f;
  const owner = async () => { await db.query("reset role"); await db.query("select set_config('request.jwt.claims','',true)"); };
  const as = async (name) => {
    await owner(); const p = f.people[name];
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: p.id, session_id: p.session, role: "authenticated", aal: "aal2" })]);
    await db.query("set local role authenticated");
  };
  const attempt = async (query, args = []) => {
    await db.query("savepoint optional_spanish_attempt"); let error = null, value;
    try { value = (await db.query(query, args)).rows[0]?.v; } catch (caught) { error = caught; }
    await db.query(error ? "rollback to savepoint optional_spanish_attempt" : "release savepoint optional_spanish_attempt");
    if (error) await db.query("release savepoint optional_spanish_attempt");
    return error ? { refused: { code: error.code, message: error.message } } : { value };
  };
  const save = (kind, { id = null, titleEn = "Fictional shift vote", titleEs = "", options }) => attempt(
    "select public.save_vote_campaign_draft($1,$2,'chapter',$3,$4,now() + interval '7 days',$5,'Pick one','',$6::jsonb) v",
    [kind, id, titleEn, titleEs, kind === "ballot" ? 5 : null, JSON.stringify(options)],
  );
  const tables = (kind) => (kind === "ballot"
    ? { campaign: "member_ballots", option: "member_ballot_options", parent: "ballot_id" }
    : { campaign: "member_surveys", option: "member_survey_options", parent: "survey_id" });
  const stored = async (kind, id) => {
    await owner(); const t = tables(kind);
    const campaign = (await db.query(`select title, title_es from public.${t.campaign} where id=$1`, [id])).rows[0];
    const options = (await db.query(`select id, label, label_es from public.${t.option} where ${t.parent}=$1 order by order_index`, [id])).rows;
    const mirrored = (await db.query(
      "select source_table, field, value #>> '{}' as value from private.record_translations where language='es' and (source_table=$1 and source_id=$2 or source_table=$3 and source_id = any($4::text[])) order by source_table, value #>> '{}'",
      [`public.${t.campaign}`, id, `public.${t.option}`, options.map((row) => row.id)],
    )).rows.map((row) => `${row.source_table}.${row.field}=${row.value}`);
    return { campaign, options: options.map(({ label, label_es }) => ({ label, label_es })), mirrored };
  };
  const titleRefusal = { refused: { code: "22023", message: "both campaign titles are required" } };
  const optionRefusal = { refused: { code: "22023", message: "both option labels are required" } };

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "vote-campaign-optional-spanish-rollback-proof" });
    await db.connect(); await db.query("begin"); await db.query("set constraints all deferred");
    f = { org: randomUUID(), people: {} };
    f.chapter = "optional-spanish-" + f.org;
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Harbor Fictional Bilingual')", [f.org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9982)", [f.chapter, f.org]);
    for (const name of ["vp", "member"]) {
      const id = randomUUID(), session = randomUUID(); f.people[name] = { id, session };
      await db.query("insert into auth.users(id,email) values($1,$2)", [id, id + "@example.invalid"]);
      await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, f.chapter, "Fictional " + name]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [f.org, id]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, f.chapter]);
      if (name !== "member") {
        await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3)", [id, name, f.chapter]);
        await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [id, name, f.chapter]);
      }
    }
    await db.query("set constraints all immediate");
  });
  afterEach(async () => { await db?.query("rollback").catch(() => {}); await db?.end(); });

  it.each(["ballot", "pulse"])("saves a %s with blank Spanish blank, and an English correction stays the only text", async (kind) => {
    await as("vp");
    const created = await save(kind, { options: [{ labelEn: "Mornings", labelEs: "Mañanas" }, { labelEn: "Evenings", labelEs: "  " }, { labelEn: "Either" }] });
    expect(created.refused).toBeUndefined();
    const id = created.value.id;
    expect(await stored(kind, id)).toEqual({
      campaign: { title: "Fictional shift vote", title_es: "" },
      options: [{ label: "Mornings", label_es: "Mañanas" }, { label: "Evenings", label_es: "" }, { label: "Either", label_es: "" }],
      mirrored: [`public.${tables(kind).option}.label=Mañanas`],
    });

    // The editor reopens blank Spanish blank, and a corrected English never leaves an old copy behind.
    await as("vp");
    const listed = (await attempt("select public.get_staff_vote_campaigns() v")).value.campaigns.find((row) => row.id === id);
    expect(listed).toMatchObject({ titleEn: "Fictional shift vote", titleEs: "" });
    expect(listed.options.map((option) => option.labelEs)).toEqual(["Mañanas", "", ""]);
    expect((await save(kind, { id, titleEn: "Fictional shift-time vote", options: [{ labelEn: "Mornings", labelEs: "Mañanas" }, { labelEn: "Late evenings", labelEs: "" }] })).refused).toBeUndefined();
    expect((await stored(kind, id)).campaign).toEqual({ title: "Fictional shift-time vote", title_es: "" });
    expect((await stored(kind, id)).options).toEqual([{ label: "Mornings", label_es: "Mañanas" }, { label: "Late evenings", label_es: "" }]);

    // Real Spanish typed later is kept and mirrored; clearing it again removes the mirror row.
    await as("vp");
    expect((await save(kind, { id, titleEn: "Fictional shift-time vote", titleEs: " Votación de turnos ", options: [{ labelEn: "Mornings", labelEs: "Mañanas" }, { labelEn: "Late evenings", labelEs: "" }] })).refused).toBeUndefined();
    expect((await stored(kind, id)).campaign.title_es).toBe("Votación de turnos");
    expect((await stored(kind, id)).mirrored).toContain(`public.${tables(kind).campaign}.title=Votación de turnos`);
    await as("vp");
    await save(kind, { id, titleEn: "Fictional shift-time vote", titleEs: "", options: [{ labelEn: "Mornings", labelEs: "" }, { labelEn: "Late evenings", labelEs: "" }] });
    expect((await stored(kind, id)).mirrored).toEqual([]);
  });

  it("still requires English and keeps typed Spanish inside its bounds", async () => {
    await as("vp");
    const two = [{ labelEn: "Yes", labelEs: "" }, { labelEn: "No", labelEs: "" }];
    expect(await save("ballot", { titleEn: "  ", options: two })).toEqual(titleRefusal);
    expect(await save("ballot", { titleEs: "Sí", options: two })).toEqual(titleRefusal);
    expect(await save("pulse", { titleEs: "x".repeat(161), options: two })).toEqual(titleRefusal);
    expect(await save("pulse", { titleEs: "Votación\u0007", options: two })).toEqual(titleRefusal);
    expect(await save("ballot", { options: [{ labelEn: " ", labelEs: "Sí" }, { labelEn: "No" }] })).toEqual(optionRefusal);
    expect(await save("pulse", { options: [{ labelEn: "Yes", labelEs: "x".repeat(161) }, { labelEn: "No" }] })).toEqual(optionRefusal);
    expect(await save("pulse", { options: [{ labelEn: "Yes", labelEs: "S\u0007" }, { labelEn: "No" }] })).toEqual(optionRefusal);
    // A null Spanish title (an older caller) is stored blank too.
    const nullTitle = await attempt(
      "select public.save_vote_campaign_draft('pulse',null,'chapter','Fictional null Spanish',null,now() + interval '7 days',null,'','',$1::jsonb) v",
      [JSON.stringify(two)],
    );
    expect(nullTitle.refused).toBeUndefined();
    expect((await stored("pulse", nullTitle.value.id)).campaign).toEqual({ title: "Fictional null Spanish", title_es: "" });
  });

  it("still refuses a member", async () => {
    await as("member");
    expect((await save("pulse", { options: [{ labelEn: "Yes" }, { labelEn: "No" }] })).refused).toEqual({ code: "42501", message: "staff role required" });
  });
});

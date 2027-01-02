// #14962 (BUG-UNIONGROUND-COMPASS-SEARCH-READS-SLASH-TITLE-AS-ONE-TOKEN-20261219):
// Compass knowledge search read a Spanish inclusive slash title such as
// "Delegado/a" as one file-path token, so text saying "delegado" did not match
// it. The migration folds the "/a", "/as", "/o", "/os" and "/es" endings off a
// word in the question and in every searched text before to_tsvector.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const squash = (text) => text.replace(/\s+/g, " ").trim();
const raw = loadMigrationSql("compass_search_slash_titles");
const sql = squash(stripComments(raw));

describe("Compass slash titles migration (#14962)", () => {
  it("is one bounded transaction that checks the predecessor body", () => {
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    expect(sql).not.toContain("send_steward_reply");
    expect(sql).toContain("('public.search_member_kb(text,integer)', 'b879b1a3bac0653e68eee4e92d679755')");
    expect(sql).toContain("raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';");
  });

  it("folds every searched text and the question through private.compass_search_text", () => {
    const search = fnBody(raw, "public.search_member_kb");
    const vectors = search.match(/pg_catalog\.to_tsvector\(\s*\(select cfg from q\),\s*private\.compass_search_text\(/g) ?? [];
    expect(vectors).toHaveLength(6);
    expect(search.match(/pg_catalog\.to_tsvector\(\s*\(select cfg from q\),\s*coalesce/g)).toBeNull();
    const body = search.slice(search.indexOf("as $$"));
    expect(body.match(/p_query/g)).toHaveLength(9);
    expect(body).not.toMatch(/(?<!compass_search_text\()p_query/);
    expect(sql).toContain("create function private.compass_search_text(p_text text) returns text language sql immutable parallel safe set search_path = ''");
    expect(sql).toContain("revoke all on function private.compass_search_text(text) from public, anon;");
    expect(sql).toContain("grant execute on function private.compass_search_text(text) to authenticated;");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("Compass search reads slash titles as their words (#14962)", () => {
  let c;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "compass-slash-titles-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });
  beforeEach(async () => { await c.query("begin"); });
  afterEach(async () => { await c.query("rollback"); });

  const fold = async (text) => (await c.query("select private.compass_search_text($1) as r", [text])).rows[0].r;

  it("folds the inclusive endings and leaves dates, fractions and paths alone", async () => {
    expect(await fold("Mi Delegado/a me respondió")).toBe("Mi Delegado me respondió");
    expect(await fold("Delegados/as, Asesores/as y Administradores/as")).toBe("Delegados, Asesores y Administradores");
    expect(await fold("un/a Coordinador/a de quejas y Presidente/a")).toBe("un Coordinador de quejas y Presidente");
    expect(await fold("Due 12/31 or 1/2 of the pay; see docs/contract and and/or")).toBe("Due 12/31 or 1/2 of the pay; see docs/contract and and/or");
    expect(await fold(null)).toBeNull();
  });

  it("matches a document that says delegado when the question says Delegado/a, and the reverse", async () => {
    const match = async (doc, question) => (await c.query(
      "select to_tsvector('spanish', private.compass_search_text($1)) @@ plainto_tsquery('spanish', private.compass_search_text($2)) as r", [doc, question])).rows[0].r;
    expect(await match("Busca a tu delegado en Inicio", "mi Delegado/a")).toBe(true);
    expect(await match("Tu Delegado/a te ayuda con una queja", "delegado")).toBe(true);
    expect(await match("Los Delegados/as revisan el caso", "delegados")).toBe(true);
    // Main's behaviour, for the record: without the fold the slash title is one token.
    expect((await c.query("select to_tsvector('spanish', 'Tu Delegado/a te ayuda') @@ plainto_tsquery('spanish', 'delegado') as r")).rows[0].r).toBe(false);
  });

  it("finds a chapter library document through search_member_kb with either form", async () => {
    const suffix = randomUUID().slice(0, 8);
    const org = randomUUID();
    const chapter = `slash-${suffix}`;
    const user = randomUUID();
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Larkspur union')", [org, `slash-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98551)", [chapter, org]);
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user, `${user}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, user]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user, chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name='Proof member', language='es' where id=$1", [user, chapter]);
    const session = randomUUID();
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal1',now(),now())", [session, user]);
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: user, session_id: session, aal: "aal1" })]);
    // Only the search is under proof: write the fixture document without its write triggers.
    await c.query("set local session_replication_role = replica");
    await c.query(`insert into public.chapter_documents(chapter_id,title,document_type,summary,body,status,created_by,published_at)
      values ($1,'Guía de quejas','policy','Tu Delegado/a te acompaña en cada paso.','Habla con tu Delegado/a antes de firmar.','published',$2,now())`, [chapter, user]);
    await c.query("set local session_replication_role = origin");
    for (const question of ["¿Qué hace un delegado?", "¿Qué hace mi Delegado/a?"]) {
      const rows = (await c.query("select kind, title from public.search_member_kb($1, 6)", [question])).rows;
      expect(rows.filter((row) => row.kind === "document").map((row) => row.title), question).toContain("Guía de quejas");
    }
  });
});

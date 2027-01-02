// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const repair = loadMigrationSql("reconcile_public_spanish_translation_rows");
const rowReaders = loadMigrationSql("20261211061500_public_content_language_rows");
const legacyReaders = loadMigrationSql("public_event_group_time_zones");
const withinTransaction = (sql) => stripComments(sql).replace(/^\s*begin\s*;/i, "").replace(/commit\s*;\s*$/i, "");

describe("the public Spanish reconciliation boundary", () => {
  it("locks its source and sink, and changes only the Spanish projection", () => {
    const sql = stripComments(repair);
    expect(sql).toContain("private.record_translations in share row exclusive mode");
    expect(sql).toContain("t.language='es'");
    expect(sql).toContain("where private.record_translations.value is distinct from excluded.value");
    expect(sql).not.toMatch(/update public\.|delete from public\.|alter table|create (?:or replace )?function/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("registry → replica tidy → row readers → reconciliation", () => {
  let client;
  const org = randomUUID();
  const creator = randomUUID();
  const chapter = `upgrade-chapter-${org.slice(0, 8)}`;
  const event = `upgrade-event-${org.slice(0, 8)}`;

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout='60s'");
    await client.query("insert into auth.users(id,email) values($1,$2)", [creator, `${creator}@example.invalid`]);
    await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [org, `upgrade-${org}`, creator]);
    // Restore the actual predecessor readers, before #13980 activates rows.
    for (const name of ["get_public_site_content", "get_public_directory", "get_public_event_detail", "get_public_chapter_microsite"]) {
      await client.query(fnBody(legacyReaders, `public.${name}`));
    }
    await client.query("drop function private.record_translation_text(text,text,text,text,text)");
    await client.query("insert into private.languages(code,position) values('xx',3)");
    // Ordinary origin writes exercise the real registry mirror from step A.
    await client.query(`insert into public.public_site_records
      (id,kind,organization_id,title_en,title_es,body_en,body_es,region_en,region_es,is_published,published_at)
      values($1,'chapter',$2,'English chapter','Capítulo anterior','English chapter body','Cuerpo anterior','English region','Región anterior',true,now())`, [chapter, org]);
    await client.query(`insert into public.public_site_records
      (id,kind,organization_id,chapter_code,title_en,title_es,body_en,body_es,location_en,location_es,starts_at,ends_at,is_published,published_at)
      values($1,'meeting',$2,$3,'English event','Evento anterior','English event body','Cuerpo anterior','English hall','Sala anterior',now()-interval '1 hour',now()+interval '1 day',true,now())`, [event, org, chapter]);
    await client.query(`insert into public.public_chapter_sections
      (organization_id,chapter_code,slug,title_en,title_es,body_en,body_es,is_published,published_at)
      values($1,$2,'section','English section','Sección anterior','English section body','Cuerpo anterior',true,now())`, [org, chapter]);
    await client.query(`insert into public.public_chapter_pages
      (organization_id,chapter_code,section_slug,slug,title_en,title_es,body_en,body_es,is_published,published_at)
      values($1,$2,'section','page','English page','Página anterior','English page body','Cuerpo anterior',true,now())`, [org, chapter]);
    await client.query(`insert into private.record_translations(source_table,source_id,field,language,value) values
      ('public.public_site_records',$1,'title','xx','"Fixture language"'),
      ('private.platform_announcements',$1,'title','es','"Other area"')`, [event]);
  }, 120_000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("repairs stale, cleared and missing rows after the real upgrade without rewriting sources or other languages", async () => {
    const before = await client.query("select public.get_public_event_detail($1,'es') item", [event]);
    expect(before.rows[0].item.title).toBe("Evento anterior");
    // Historical tidyEvents suppressed the mirror during these updates.
    await client.query("set local session_replication_role=replica");
    await client.query("update public.public_site_records set title_es='Evento actual',body_es='Cuerpo actual',location_es='' where id=$1", [event]);
    await client.query("update public.public_site_records set region_es='Región actual' where id=$1", [chapter]);
    await client.query("update public.public_chapter_sections set body_es='Sección actual' where organization_id=$1", [org]);
    await client.query("update public.public_chapter_pages set body_es='Página actual' where organization_id=$1", [org]);
    await client.query("set local session_replication_role=origin");
    const legacy = await client.query("select public.get_public_event_detail($1,'es') item", [event]);
    expect(legacy.rows[0].item).toMatchObject({ title: "Evento actual", body: "Cuerpo actual", location: "" });
    // Apply the real #13980 migration, including its predecessor guards and
    // ON CONFLICT DO NOTHING backfill. This is the upgrade sequence defect.
    await client.query(withinTransaction(rowReaders));
    const stale = await client.query("select public.get_public_event_detail($1,'es') item", [event]);
    expect(stale.rows[0].item).toMatchObject({ title: "Evento anterior", body: "Cuerpo anterior", location: "Sala anterior" });
    await client.query("delete from private.record_translations where source_table='public.public_site_records' and source_id=$1 and field='body' and language='es'", [event]);
    const sourceSnapshot = async () => (await client.query(`select jsonb_build_object(
      'records',(select jsonb_agg(to_jsonb(s) order by id) from public.public_site_records s where organization_id=$1),
      'sections',(select jsonb_agg(to_jsonb(s) order by slug) from public.public_chapter_sections s where organization_id=$1),
      'pages',(select jsonb_agg(to_jsonb(s) order by slug) from public.public_chapter_pages s where organization_id=$1)) value`, [org])).rows[0].value;
    const sourceBefore = await sourceSnapshot();
    await client.query(withinTransaction(repair));
    const fixed = await client.query("select public.get_public_event_detail($1,'es') item", [event]);
    expect(fixed.rows[0].item).toMatchObject({ title: "Evento actual", body: "Cuerpo actual", location: "English hall" });
    const site = (await client.query("select public.get_public_chapter_microsite($1,'es') item", [chapter])).rows[0].item;
    expect(site.region).toBe("Región actual");
    expect(site.sections[0].body).toBe("Sección actual");
    expect(site.sections[0].pages[0].body).toBe("Página actual");
    expect(await sourceSnapshot()).toEqual(sourceBefore);
    expect((await client.query("select public.get_public_event_detail($1,'en') item", [event])).rows[0].item).toMatchObject({ title: "English event", body: "English event body", location: "English hall" });
    const retained = await client.query("select source_table,language,value from private.record_translations where source_id=$1 and (language='xx' or source_table='private.platform_announcements') order by source_table", [event]);
    expect(retained.rows).toEqual([
      { source_table: "private.platform_announcements", language: "es", value: "Other area" },
      { source_table: "public.public_site_records", language: "xx", value: "Fixture language" },
    ]);
    expect((await client.query("select count(*)::int n from private.record_translations where source_table='public.public_site_records' and source_id=$1 and field='location' and language='es'", [event])).rows[0].n).toBe(0);
    // No-op repeat: no physical rewrite of already-current translations.
    const rows = async () => (await client.query("select ctid::text tid,source_table,source_id,field,language,value from private.record_translations order by source_table,source_id,field,language")).rows;
    const first = await rows();
    await client.query(withinTransaction(repair));
    expect(await rows()).toEqual(first);
  }, 120_000);
});

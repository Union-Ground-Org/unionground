// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fnBody, loadMigrationSql } from "./helpers/migration.js";
import { offlinePostgres, postgresBin } from "./tamarack-postgres-helper.mjs";

// Two people edit one record of the campaign. The save names the version the
// person opened; when a colleague has saved since, the database refuses it and
// keeps the colleague's words. The save function is the shipped SQL; who may
// edit at all is proven elsewhere, so those helpers are stand-ins here.
const me = "11111111-1111-4111-8111-111111111111";
const organization = "22222222-2222-4222-8222-222222222222";
const sql = loadMigrationSql("event_poll_and_minutes_notices_in_portions");

describe.skipIf(!postgresBin)("a record a colleague saved first, in PostgreSQL", () => {
  let db;
  const query = async (text, args = []) => (await db.client.query(text, args)).rows;
  const save = async (id, title, expected, at = "2026-10-31T16:00:00Z") => (await query(
    "select public.save_scoped_institutional_record($1,'decision',$2,'What was decided',$3,'chapter','save',false,null,$4) saved", [id, title, at, expected]))[0].saved;
  const stored = async (id) => (await query("select title, version from public.chapter_records where id=$1", [id]))[0];

  beforeAll(async () => {
    db = await offlinePostgres({ durable: false });
    await query(`
      create schema private; create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select '${me}'::uuid $$;
      create function private.lock_case_graph(uuid[],uuid[]) returns void language sql as $$ select $$;
      create function private.mfa_satisfied() returns boolean language sql as $$ select true $$;
      create function private.current_member_organization() returns uuid language sql as $$ select '${organization}'::uuid $$;
      create function private.institutional_context(boolean) returns table(chapter_id text, organization_id uuid, caller_id uuid) language sql as $$ select 'campaign'::text, '${organization}'::uuid, '${me}'::uuid $$;
      create function private.chapter_record_manageable(text,uuid,uuid) returns boolean language sql as $$ select true $$;
      create function private.member_has_chapter_role(text,text[]) returns boolean language sql as $$ select true $$;
      create function private.chapter_organization_role_allowed(text,text[]) returns boolean language sql as $$ select true $$;
      create function private.chapter_member_contact_container_allowed(text,uuid,uuid) returns boolean language sql as $$ select true $$;
      create function private.can_read_chapter_contact_record(text) returns boolean language sql as $$ select true $$;
      create function private.chapter_records_member_allowed(text,uuid) returns boolean language sql as $$ select true $$;
      create table private.chapter_units(id uuid, chapter_id text);
      create table private.chapter_committees(id uuid, chapter_id text);
      create table public.chapter_records(id uuid primary key default gen_random_uuid(), chapter_id text, record_type text, title text, body text, occurred_at timestamptz,
        created_by uuid, lifecycle_status text, visibility text, version integer, published_at timestamptz, updated_at timestamptz, pinned_at timestamptz, gap_note text,
        archived_at timestamptz, access_unit_id uuid, access_committee_id uuid);
      create table public.chapter_record_versions(record_id uuid, chapter_id text, version integer, record_type text, title text, body text, occurred_at timestamptz,
        lifecycle_status text, visibility text, gap_note text, changed_by uuid, access_unit_id uuid, access_committee_id uuid, access_scope_captured boolean);
      create table public.meeting_attendance(record_id uuid, chapter_id text, user_id uuid, attendance_status text, recorded_by uuid);
    `);
    await query(fnBody(sql, "public.save_scoped_institutional_record"));
  }, 30000);
  afterAll(async () => { if (db) await db.close(); });
  beforeEach(async () => { await query("begin"); });
  afterEach(async () => { await query("rollback"); });

  it("refuses the older copy, keeps the colleague's words, and takes the save once the newer one was opened", async () => {
    const { id, version } = await save(null, "First words", null);
    expect(version).toBe(1);
    expect(await save(id, "The colleague's words", 1)).toMatchObject({ version: 2 });
    for (const expected of [1, null]) {
      await query("savepoint before_refusal");
      await expect(save(id, "My older copy", expected)).rejects.toMatchObject({ code: "PT409" });
      await query("rollback to savepoint before_refusal");
      expect(await stored(id)).toEqual({ title: "The colleague's words", version: 2 });
    }
    expect(await save(id, "My words on the newer copy", 2)).toMatchObject({ version: 3 });
    expect(await query("select version, title from public.chapter_record_versions order by version")).toEqual([
      { version: 1, title: "First words" }, { version: 2, title: "The colleague's words" }, { version: 3, title: "My words on the newer copy" },
    ]);
  });
});

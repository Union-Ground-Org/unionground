// @vitest-environment node
import { expect, it } from "vitest";
import { loadMigrationSql } from "./helpers/migration.js";
import { offlinePostgres, postgresBin } from "./tamarack-postgres-helper.mjs";

const definition = (migration, name) => loadMigrationSql(migration).match(
  new RegExp(`create (?:or replace )?function private\\.${name}\\([\\s\\S]*?\\$function\\$;`, "i"),
)?.[0];

it.skipIf(!postgresBin)("drafts a campaign meeting with its full local start and preserves the held zone", async () => {
  const db = await offlinePostgres();
  const query = (sql) => db.client.query(sql);
  try {
    await query(`
      create role authenticated;
      create schema private;
      create schema auth;
      create function auth.uid() returns uuid language sql as 'select null::uuid';
      create function private.lock_case_graph(uuid[], uuid[]) returns void language sql as 'select null::void';
      create table public.organizations (id uuid primary key, status text, time_zone text, zones_released boolean);
      create table public.chapters (id text primary key, organization_id uuid, time_zone text);
      create table private.chapter_units (id uuid, organization_id uuid, chapter_id text, time_zone text);
      create table public.member_events (
        id text primary key, title text, starts_at timestamptz, location text, chapter_id text,
        cancelled_at timestamptz, created_at timestamptz default now()
      );
      create table public.organization_live_polls (
        id uuid, organization_id uuid, chapter_id text, created_by uuid, results_visibility text, state text, closed_at timestamptz
      );
      create table private.automation_follow_up_state (singleton boolean, installed_at timestamptz);
      create table private.engagement_follow_ups (
        organization_id uuid, chapter_id text, source_kind text, source_id text, kind text, state text, title text, body text,
        unique (source_kind, source_id, kind)
      );
      create function private.organization_feature_enabled(uuid, text) returns boolean
      language sql as 'select case when $2 = ''features.governance.group_time_zones''
        then (select zones_released from public.organizations where id = $1)
        else $2 = ''features.automation.event_announcement_drafts'' end';
      ${definition("20261122203127", "group_time_zones_released")}
      ${definition("20261122203127", "group_time_zone")}
      ${definition("20261117121800", "engagement_follow_up_sweep")}
      revoke execute on function private.engagement_follow_up_sweep(integer) from public;
      insert into public.organizations values
        ('10000000-1111-1111-1111-111111111111', 'active', 'America/Chicago', true),
        ('20000000-2222-2222-2222-222222222222', 'active', 'America/Los_Angeles', false);
      insert into public.chapters values
        ('west', '10000000-1111-1111-1111-111111111111', 'America/Los_Angeles'),
        ('inherited', '10000000-1111-1111-1111-111111111111', null),
        ('held', '20000000-2222-2222-2222-222222222222', 'Europe/Berlin');
      insert into private.automation_follow_up_state values (true, now() - interval '1 day');
      insert into public.member_events (id, title, starts_at, location, chapter_id)
        select id, 'Contract meeting', '2090-07-15 00:30:00+00', 'Union hall', id from public.chapters;
      set time zone 'Asia/Kathmandu';
    `);
    await query(loadMigrationSql("event_announcement_draft_start_time"));
    const sweep = () => query("select private.engagement_follow_up_sweep(100) as result");
    expect((await sweep()).rows[0].result).toEqual({ drafts: 3, polls: 0 });
    expect((await sweep()).rows[0].result).toEqual({ drafts: 0, polls: 0 });
    const { rows } = await query("select chapter_id, state, title, body from private.engagement_follow_ups order by chapter_id");
    expect(rows.map(({chapter_id, body}) => [chapter_id, body.split("\n")[2]])).toEqual([
      ["held", "Starts: Jul 14, 2090, 8:30 PM (America/New_York)"],
      ["inherited", "Starts: Jul 14, 2090, 7:30 PM (America/Chicago)"],
      ["west", "Starts: Jul 14, 2090, 5:30 PM (America/Los_Angeles)"],
    ]);
    for (const row of rows) {
      expect(row).toMatchObject({ state: "draft", title: "Upcoming: Contract meeting" });
      expect(row.body).toContain("\nLocation: Union hall\n\nRSVP in the app under Events.");
    }
    expect((await query("show time zone")).rows[0].TimeZone).toBe("Asia/Kathmandu");
    expect((await query("select has_function_privilege('authenticated', 'private.engagement_follow_up_sweep(integer)', 'execute') as allowed")).rows[0].allowed).toBe(false);
  } finally {
    await db.close();
  }
}, 45_000);

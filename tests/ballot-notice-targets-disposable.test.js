// @vitest-environment node
import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fnBody, loadMigrationSql } from "./helpers/migration.js";
import { offlinePostgres, postgresBin } from "./tamarack-postgres-helper.mjs";

const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const signature = "private.notify_member(p_user_id uuid, p_key text, p_args jsonb, p_kind text)";
const definition = (migration, name) => loadMigrationSql(migration).match(
  new RegExp(`create or replace function private\\.${name}\\([\\s\\S]*?\\$function\\$;`, "i"),
)?.[0];

const reader = "10000000-1111-1111-1111-111111111111";
const voter = "20000000-2222-2222-2222-222222222222";

it.skipIf(!postgresBin)("stores the exact ballot only on eligible in-app notices, outside the copy", async () => {
  const db = await offlinePostgres();
  const sql = (statement, args) => db.client.query(statement, args);
  try {
    await sql(`
      create role authenticated;
      create role anon;
      create role service_role;
      create schema private;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as
        'select nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
      grant usage on schema auth to authenticated;
      create function private.current_member_chapter() returns text language sql as 'select null::text';
      create function private.lock_case_graph(uuid[], uuid[]) returns void language sql as 'select null::void';
      create table private.member_stress_ledger (user_id uuid);
      create table private.notification_copy (key text, lang text, title text, body text, primary key (key, lang));
      create table public.member_profiles(id uuid, language text, full_name text);
      create table public.member_notifications (
        user_id uuid, title text, body text, kind text not null, copy_key text, source_chapter_id text, read_at timestamptz,
        id uuid not null default gen_random_uuid()
      );
      alter table public.member_notifications enable row level security;
      create policy member_notifications_select_own on public.member_notifications for select to authenticated
        using (auth.uid() = user_id);
      grant select on public.member_notifications to authenticated;
      grant update (read_at) on public.member_notifications to authenticated;
      create table public.member_ballots (
        id text primary key, chapter_id text, created_by uuid, active boolean, closes_at timestamptz,
        opened_notice_sent_at timestamptz, closing_notice_sent_at timestamptz, results_notice_sent_at timestamptz, campaign_state text
      );
      create table public.member_ballot_receipts (ballot_id text, user_id uuid);
      create table private.fixture_recipients (chapter_id text, user_id uuid);
      create function private.ballot_notice_recipients(text, uuid) returns table(user_id uuid)
      language sql as 'select user_id from private.fixture_recipients where chapter_id = $1';
      create table private.account_lifecycle_trigger_review
        (kind text, schema_name text, table_name text, object_name text, definition_hash text);
      create function private.account_lifecycle_trigger_surface() returns setof private.account_lifecycle_trigger_review
        language sql as 'select * from private.account_lifecycle_trigger_review where false';
      create function private.account_lifecycle_referential_action_trigger_issues() returns setof text
        language sql as 'select ''not used'' where false';
      ${definition("20261005100000", "notify_member")}
      revoke execute on function private.notify_member(uuid,text,jsonb,text) from public;
      ${definition("20260925030300", "ballot_notice_sweep")}
      revoke execute on function private.ballot_notice_sweep() from public;

      insert into private.notification_copy values
        ('vote.opened', 'en', 'Voting is open', 'Open Voting.'),
        ('vote.closing', 'en', 'Voting closes soon', 'Open Voting.'),
        ('vote.results', 'en', 'Ballot results are in', 'Open Voting.'),
        ('vote.opened', 'es', 'La votación está abierta', 'Abre Votaciones.'),
        ('vote.closing', 'es', 'La votación cierra pronto', 'Abre Votaciones.'),
        ('vote.results', 'es', 'Resultados de la votación', 'Abre Votaciones.'),
        ('general.example', 'en', 'An update', 'An update from {name}.');
      insert into public.member_profiles values ('${reader}', 'en'), ('${voter}', 'es');
      insert into private.fixture_recipients values ('ch1', '${reader}'), ('ch1', '${voter}');
      insert into public.member_ballots(id,chapter_id,active,closes_at,campaign_state) values
        ('open-ballot', 'ch1', true, now() + interval '2 days', 'open'),
        ('closing-ballot', 'ch1', true, now() + interval '2 hours', 'open'),
        ('closed-ballot', 'ch1', false, now() - interval '1 hour', 'closed'),
        ('draft-ballot', 'ch1', false, now() - interval '1 hour', 'draft'),
        ('other-chapter', 'ch2', true, now() + interval '2 days', 'open');
      insert into public.member_ballot_receipts values ('closing-ballot', '${voter}');
      select private.notify_member('${reader}', 'vote.opened', '{}'::jsonb, 'votes');
    `);
    await sql(loadMigrationSql("20261128235509"));
    // #12677 re-emits notify_member with its null-recipient refusal ahead of the case-graph gate.
    await sql(fnBody(loadMigrationSql("20261206104020_"), "private.notify_member") + ";");
    // #15601 re-emits it to keep whom a notice names; a ballot notice names nobody.
    const names = loadMigrationSql("clear_deleted_account_notice_names");
    await sql("create table private.member_notification_named_accounts (notification_id uuid, account_id uuid, title text, body text)");
    await sql(fnBody(names, "private.deleted_account_label") + ";");
    await sql(fnBody(names, "private.notify_member") + ";");
    // #16459 lets a caller name a new case's chapter; ballot routing must stay intact.
    await sql(fnBody(loadMigrationSql("coordinator_queue_lists_every_covered_chapter"), "private.notify_member") + ";");
    const hashes = (await sql(`
      select md5(pg_get_functiondef(oid)) as "bodyMd5", md5(prosrc) as "sourceMd5"
      from pg_proc where oid = 'private.notify_member(uuid,text,jsonb,text)'::regprocedure
    `)).rows[0];
    expect(contract.functions.find((row) => row.sig === signature)).toMatchObject(hashes);
    await sql(`
      select private.ballot_notice_sweep();
      select private.ballot_notice_sweep();
      select private.notify_member('${reader}', 'general.example',
        '{"name":"your campaign","notice_ballot_id":"private"}'::jsonb, 'general');
    `);
    const memberView = await sql("select set_config('request.jwt.claim.sub', $1, false)", [reader]);
    expect(memberView.rowCount).toBe(1);
    await sql("set role authenticated");
    const rows = (await sql("select user_id, copy_key, body, notice_ballot_id from public.member_notifications")).rows;
    expect(rows.every((row) => row.user_id === reader)).toBe(true);
    expect(rows.map(({ copy_key, notice_ballot_id }) => [copy_key, notice_ballot_id])).toEqual(expect.arrayContaining([
      ["vote.opened", null], ["vote.opened", "open-ballot"], ["vote.opened", "closing-ballot"],
      ["vote.closing", "closing-ballot"], ["vote.results", "closed-ballot"], ["general.example", null],
    ]));
    expect(rows).toHaveLength(6);
    expect(rows.filter((row) => row.notice_ballot_id).every((row) => row.body === "Open Voting.")).toBe(true);
    expect(rows.find((row) => row.copy_key === "general.example")?.body).toBe("An update from your campaign.");
    await expect(sql("update public.member_notifications set notice_ballot_id = 'other'")).rejects.toMatchObject({ code: "42501" });
    await sql("reset role");
    expect((await sql("select count(*)::int as n from public.member_notifications where user_id = $1 and copy_key = 'vote.closing'", [voter])).rows[0].n).toBe(0);
    expect((await sql("select count(*)::int as n from public.member_notifications where user_id = $1 and copy_key = 'vote.results' and body = 'Abre Votaciones.'", [voter])).rows[0].n).toBe(1);
  } finally {
    await db.close();
  }
}, 120_000);

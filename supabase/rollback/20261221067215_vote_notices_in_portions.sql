-- Rollback for supabase/migrations/20261221067215_vote_notices_in_portions.sql
-- (PERF-UNIONGROUND-VOTE-NOTICE-TO-A-VERY-LARGE-CHAPTER-STOPS-ALL-VOTE-NOTICES-20261224, #15974).
--
-- Not a migration: it is never applied by the migration line. It puts the
-- former function and job command back, which tell everybody about a vote at
-- once. It refuses while a vote is half told, because the former function would
-- tell the first part again; the next run of the job finishes it.
-- After this file the migration applies again cleanly.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
       where oid = pg_catalog.to_regprocedure('private.ballot_notice_sweep()'))
     is distinct from '7ec6158e2e00719ae6569aceb327dfa0' then
    raise exception 'private.ballot_notice_sweep() is not the definition this migration installed' using errcode = '55000';
  end if;
end;
$predecessor$;

-- No run may start between this look and the end of the table.
lock table private.ballot_notice_progress in access exclusive mode;
do $half_told$
begin
  if exists (
    select 1 from private.ballot_notice_progress p join public.member_ballots bl on bl.id = p.ballot_id
    where p.told_through <> '' and (p.notice = 'vote.results' or (bl.active and bl.closes_at > pg_catalog.now()))
  ) then
    raise exception 'a vote is half told; let the job finish it first' using errcode = '55000';
  end if;
end;
$half_told$;

alter function private.ballot_notice_recipients(text, uuid) reset enable_nestloop;

do $job$
declare job_id bigint;
begin
  if pg_catalog.to_regnamespace('cron') is null then return; end if;
  select jobid into job_id from cron.job where jobname = 'ballot-notices-tick';
  if job_id is not null then
    perform cron.alter_job(job_id, command := ' select private.ballot_notice_sweep(); ');
  end if;
end;
$job$;

drop function private.ballot_notice_sweep;

create or replace function private.ballot_notice_sweep()
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Preserve the installed 20260907151000 case-graph lock preamble.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  b record;
  m record;
begin
  -- Ballot became open (new since the last tick; existing ballots were
  -- pre-stamped at migration time).
  for b in
    select bl.id, bl.chapter_id, bl.created_by from public.member_ballots bl
    where bl.active
      and bl.closes_at > now()
      and bl.opened_notice_sent_at is null
    for update skip locked
  loop
    update public.member_ballots set opened_notice_sent_at = now() where id = b.id;
    for m in
      select r.user_id from private.ballot_notice_recipients(b.chapter_id, b.created_by) r
    loop
      perform private.notify_member(m.user_id, 'vote.opened', pg_catalog.jsonb_build_object('notice_ballot_id', b.id), 'votes');
    end loop;
  end loop;

  -- Closes within a day: remind eligible members who have not voted yet.
  for b in
    select bl.id, bl.chapter_id, bl.created_by from public.member_ballots bl
    where bl.active
      and bl.closing_notice_sent_at is null
      and bl.closes_at > now()
      and bl.closes_at <= now() + interval '24 hours'
    for update skip locked
  loop
    update public.member_ballots set closing_notice_sent_at = now() where id = b.id;
    for m in
      select r.user_id from private.ballot_notice_recipients(b.chapter_id, b.created_by) r
      where not exists (
        select 1 from public.member_ballot_receipts rc
        where rc.ballot_id = b.id and rc.user_id = r.user_id
      )
    loop
      perform private.notify_member(m.user_id, 'vote.closing', pg_catalog.jsonb_build_object('notice_ballot_id', b.id), 'votes');
    end loop;
  end loop;

  -- Results publish the moment the tally gate opens (get_ballot_tally:
  -- inactive OR closes_at passed). Drafts are excluded: the tally refuses
  -- campaign_state = 'draft' rows, so announcing here would tell members
  -- results exist that neither the tally nor the member read policy will
  -- ever show, and would stamp results_notice_sent_at — permanently
  -- consuming the notice owed at the ballot's real close. Historic ballots
  -- were pre-stamped at migration time, so this only ever fires for a close
  -- that happened since.
  for b in
    select bl.id, bl.chapter_id, bl.created_by from public.member_ballots bl
    where bl.results_notice_sent_at is null
      and bl.campaign_state <> 'draft'
      and (not bl.active or bl.closes_at <= now())
    for update skip locked
  loop
    update public.member_ballots set results_notice_sent_at = now() where id = b.id;
    for m in
      select r.user_id from private.ballot_notice_recipients(b.chapter_id, b.created_by) r
    loop
      perform private.notify_member(m.user_id, 'vote.results', pg_catalog.jsonb_build_object('notice_ballot_id', b.id), 'votes');
    end loop;
  end loop;
end;
end;
$function$;

revoke all on function private.ballot_notice_sweep() from public, anon, authenticated, service_role;

comment on function private.ballot_notice_sweep() is
  'UB-SET-01 votes producer: opened / closing-within-24h / results sweeps. Every notice goes to private.ballot_notice_recipients, which bounds recipients to the ballot organization before any chapter targeting. Closing reminder skips receipt holders. Never touches member_ballot_choices.';

drop function private.send_ballot_notice_portion(text, text, uuid, text, timestamptz);
delete from private.account_lifecycle_trigger_review
where schema_name = 'private' and table_name = 'ballot_notice_progress';
drop table private.ballot_notice_progress;

do $assert_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the rollback';
  end if;
end;
$assert_lifecycle$;

notify pgrst, 'reload schema';

commit;

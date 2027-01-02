-- PERF-UNIONGROUND-VOTE-NOTICE-TO-A-VERY-LARGE-CHAPTER-STOPS-ALL-VOTE-NOTICES-20261224
-- (#15974; #15977 is the same fault.)
--
-- private.ballot_notice_sweep told everybody about every due vote of every
-- organization in one transaction. One vote for some 4,000 people (1,900 with
-- outgoing mail on) filled the lock table, everything was taken back, and the
-- next run failed the same way: no organization got a vote notice while that
-- vote was due. Below that size the message and case gate, in which every save
-- waits, was held for about 2 ms a person.
--
-- 1. A run gives each due vote one turn of at most 500 people, and opened,
--    closing and results notices 0.4 seconds each; the vote whose last turn is
--    longest ago comes first. private.ballot_notice_progress keeps how far a
--    vote has come, in the transaction that writes the notices: a run that
--    fails or is cut off takes both back, so the next one goes on there, tells
--    nobody twice and leaves nobody out. The vote is marked as told when nobody
--    is left.
-- 2. Each vote has its own exception block. One that fails keeps its reason in
--    that table and is tried again after 5 minutes, later once an hour; the
--    others go on. One that only waited too long for a lock is put aside for a
--    minute and does not count as failed.
-- 3. The job calls the function again until nothing is left, with a commit and
--    a pause as long as the turn took, so waiting saves get in between. It ends
--    after 60 turns or 90 seconds, because one statement of the job may run 120
--    seconds; the next run goes on. A turn waits at most 1 second for a lock.
--    One that cannot get the message and case gate is lost alone; after five in
--    a row the run ends. Such a run, and one in which a vote waited for a lock,
--    ends with the lock timeout's own message, so it stays recorded as deferred
--    (20261206093600), not as failed. While a vote that is still due has failed,
--    every run ends as failed after the others are told: the operator alert
--    comes, and it stays open until the vote is told. A cancelled turn also ends
--    the run.
-- 4. The sweep asks for the waiting list of #14781 (20261221072000): email and
--    push of these notices are made afterwards by the mail worker. Without that
--    migration the setting has no reader and they are made at once, as before.
-- 5. The list of a vote's people is now read once a turn. While the database's
--    statistics are old, as after a large import, PostgreSQL compared everybody
--    with everybody: 3 seconds at 5,000 people. The list no longer uses that
--    plan, and a turn has at least 0.2 seconds left once it has the list.
--
-- Unchanged: who is told, the wording, each person's settings, the hourly,
-- daily and weekly limits, and the job's schedule.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
       where oid = pg_catalog.to_regprocedure('private.ballot_notice_sweep()'))
     is distinct from 'af537e88430dd667625be2f7b0a71bd5' then
    raise exception 'unreviewed predecessor: private.ballot_notice_sweep()' using errcode = '55000';
  end if;
end;
$predecessor$;

create table private.ballot_notice_progress (
  ballot_id text not null references public.member_ballots(id) on delete cascade,
  notice text not null check (notice in ('vote.opened', 'vote.closing', 'vote.results')),
  told_through text not null default '',
  turn_at timestamptz not null default pg_catalog.clock_timestamp(),
  failures integer not null default 0 check (failures >= 0),
  last_error text check (pg_catalog.char_length(last_error) <= 300),
  failed_at timestamptz,
  waited_at timestamptz,
  next_try_at timestamptz not null default pg_catalog.now(),
  primary key (ballot_id, notice)
);
alter table private.ballot_notice_progress enable row level security;
alter table private.ballot_notice_progress force row level security;
revoke all on table private.ballot_notice_progress from public, anon, authenticated, service_role;
comment on table private.ballot_notice_progress is
  '#15974: a vote whose members are being told in portions. told_through is the place of the last person told, in the order of a hash of vote and person, so no person is named here. A vote that failed stays with its reason; waited_at says when a turn last gave up on a lock. The row goes when everybody is told.';

create trigger a00_case_graph_lock before insert or update or delete on private.ballot_notice_progress
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.ballot_notice_progress
for each row execute function private.lock_case_graph_row_keys('', '');

-- A later file that writes this function again has to keep the setting.
alter function private.ballot_notice_recipients(text, uuid) set enable_nestloop = 'off';

-- One turn of one vote. Returns true when people are left to tell.
create function private.send_ballot_notice_portion(
  p_ballot_id text, p_chapter_id text, p_created_by uuid, p_notice text, p_until timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  progress private.ballot_notice_progress;
  recipient record;
  told_through text;
  told integer := 0;
  stop_at timestamptz := p_until;
  failure text;
  lock_wait boolean := false;
begin
  select p.* into progress from private.ballot_notice_progress p
  where p.ballot_id = p_ballot_id and p.notice = p_notice;
  if progress.next_try_at > pg_catalog.clock_timestamp() then
    return false;
  end if;
  told_through := coalesce(progress.told_through, '');

  begin
    for recipient in
      select r.user_id, place.key
      from private.ballot_notice_recipients(p_chapter_id, p_created_by) r
      cross join lateral (
        select pg_catalog.md5(p_ballot_id || ':' || r.user_id::text) collate "C" as key
      ) place
      where place.key > told_through
        -- The closing reminder skips everybody who has voted meanwhile.
        and (p_notice <> 'vote.closing' or not exists (
          select 1 from public.member_ballot_receipts rc
          where rc.ballot_id = p_ballot_id and rc.user_id = r.user_id
        ))
      order by place.key
      limit 500
    loop
      -- However long the list took, the turn tells more than one person.
      if told = 0 then
        stop_at := greatest(p_until, pg_catalog.clock_timestamp() + interval '200 milliseconds');
      end if;
      perform private.notify_member(recipient.user_id, p_notice, pg_catalog.jsonb_build_object('notice_ballot_id', p_ballot_id), 'votes');
      told_through := recipient.key;
      told := told + 1;
      exit when pg_catalog.clock_timestamp() > stop_at;
    end loop;

    if told = 500 or (told > 0 and pg_catalog.clock_timestamp() > stop_at) then
      insert into private.ballot_notice_progress as p (ballot_id, notice, told_through)
      values (p_ballot_id, p_notice, told_through)
      on conflict (ballot_id, notice) do update
        set told_through = excluded.told_through, turn_at = excluded.turn_at, failures = 0, last_error = null;
      return true;
    end if;

    update public.member_ballots bl set
      opened_notice_sent_at = case when p_notice = 'vote.opened' then pg_catalog.now() else bl.opened_notice_sent_at end,
      closing_notice_sent_at = case when p_notice = 'vote.closing' then pg_catalog.now() else bl.closing_notice_sent_at end,
      results_notice_sent_at = case when p_notice = 'vote.results' then pg_catalog.now() else bl.results_notice_sent_at end
    where bl.id = p_ballot_id;
    delete from private.ballot_notice_progress p where p.ballot_id = p_ballot_id and p.notice = p_notice;
    return false;
  exception
    when lock_not_available then lock_wait := true;
    -- A turn that is cancelled must not come first again and again either.
    when query_canceled then failure := 'took too long (57014)';
    when others then failure := pg_catalog.left(sqlerrm || ' (' || sqlstate || ')', 300);
  end;

  -- The turn is taken back; told_through stays where the last good one ended.
  if lock_wait then
    insert into private.ballot_notice_progress as p (ballot_id, notice, waited_at, next_try_at)
    values (p_ballot_id, p_notice, pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp() + interval '1 minute')
    on conflict (ballot_id, notice) do update
      set turn_at = excluded.turn_at, waited_at = excluded.waited_at, next_try_at = excluded.next_try_at;
    return false;
  end if;
  raise warning 'vote notice % failed for vote %: %', p_notice, p_ballot_id, failure;
  insert into private.ballot_notice_progress as p (ballot_id, notice, failures, last_error, failed_at, next_try_at)
  values (p_ballot_id, p_notice, 1, failure, pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp() + interval '5 minutes')
  on conflict (ballot_id, notice) do update
    set turn_at = excluded.turn_at, failures = p.failures + 1, last_error = excluded.last_error, failed_at = excluded.failed_at,
        next_try_at = excluded.failed_at + least(p.failures + 1, 12) * interval '5 minutes';
  return false;
end;
end;
$function$;

revoke all on function private.send_ballot_notice_portion(text, text, uuid, text, timestamptz) from public, anon, authenticated, service_role;
comment on function private.send_ballot_notice_portion(text, text, uuid, text, timestamptz) is
  '#15974: tells the next people about one vote, at most 500 and until p_until, or for 0.2 seconds when reading the list took longer, and marks the vote as told when nobody is left. Recipients come only from private.ballot_notice_recipients, which bounds them to the ballot organization before any chapter targeting. Closing reminder skips receipt holders. Never touches member_ballot_choices.';

-- It now says whether people are left to tell, which needs a new return type.
drop function private.ballot_notice_sweep;

create or replace function private.ballot_notice_sweep()
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Preserve the installed 20260907151000 case-graph lock preamble.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  b record;
  turns_end timestamptz;
  delivery_setting text := pg_catalog.current_setting('private.notification_deliveries', true);
  people_left boolean := false;
begin
  -- Email and push go through the waiting list of #14781.
  perform pg_catalog.set_config('private.notification_deliveries', 'later', true);

  -- Each of the three gets its own time, so none keeps the others waiting.
  turns_end := pg_catalog.clock_timestamp() + interval '400 milliseconds';
  -- Ballot became open (new since the last tick; existing ballots were
  -- pre-stamped at migration time).
  for b in
    select bl.id, bl.chapter_id, bl.created_by from public.member_ballots bl
    where bl.active
      and bl.closes_at > now()
      and bl.opened_notice_sent_at is null
    order by (select p.turn_at from private.ballot_notice_progress p where p.ballot_id = bl.id and p.notice = 'vote.opened') nulls first
    for update skip locked
  loop
    if pg_catalog.clock_timestamp() > turns_end then people_left := true; exit; end if;
    people_left := private.send_ballot_notice_portion(b.id, b.chapter_id, b.created_by, 'vote.opened', turns_end) or people_left;
  end loop;

  turns_end := pg_catalog.clock_timestamp() + interval '400 milliseconds';
  -- Closes within a day: remind eligible members who have not voted yet.
  for b in
    select bl.id, bl.chapter_id, bl.created_by from public.member_ballots bl
    where bl.active
      and bl.closing_notice_sent_at is null
      and bl.closes_at > now()
      and bl.closes_at <= now() + interval '24 hours'
    order by (select p.turn_at from private.ballot_notice_progress p where p.ballot_id = bl.id and p.notice = 'vote.closing') nulls first
    for update skip locked
  loop
    if pg_catalog.clock_timestamp() > turns_end then people_left := true; exit; end if;
    people_left := private.send_ballot_notice_portion(b.id, b.chapter_id, b.created_by, 'vote.closing', turns_end) or people_left;
  end loop;

  turns_end := pg_catalog.clock_timestamp() + interval '400 milliseconds';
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
    order by (select p.turn_at from private.ballot_notice_progress p where p.ballot_id = bl.id and p.notice = 'vote.results') nulls first
    for update skip locked
  loop
    if pg_catalog.clock_timestamp() > turns_end then people_left := true; exit; end if;
    people_left := private.send_ballot_notice_portion(b.id, b.chapter_id, b.created_by, 'vote.results', turns_end) or people_left;
  end loop;

  perform pg_catalog.set_config('private.notification_deliveries', coalesce(delivery_setting, ''), true);
  return people_left;
end;
end;
$function$;

revoke all on function private.ballot_notice_sweep() from public, anon, authenticated, service_role;

comment on function private.ballot_notice_sweep() is
  'UB-SET-01 votes producer: opened / closing-within-24h / results sweeps, one portion of at most 500 people a vote and 0.4 seconds for each kind of notice (#15974). Returns true while people are left; the job commits and calls again. Never touches member_ballot_choices.';

do $job$
declare job_id bigint; old_command text;
begin
  if pg_catalog.to_regnamespace('cron') is null then return; end if;
  select jobid, command into job_id, old_command from cron.job where jobname = 'ballot-notices-tick';
  if job_id is null then return; end if;
  if pg_catalog.btrim(old_command) <> 'select private.ballot_notice_sweep();' then
    raise exception 'unreviewed command of ballot-notices-tick' using errcode = '55000';
  end if;
  perform cron.alter_job(job_id, command := $command$do $tick$
declare
  tick_started timestamptz := pg_catalog.clock_timestamp();
  turn_started timestamptz;
  people_left boolean;
  busy_turns integer := 0;
begin
  for turn in 1..60 loop
    turn_started := pg_catalog.clock_timestamp();
    -- The job's role has no limit of its own; a turn that waits holds the gate.
    perform pg_catalog.set_config('lock_timeout', '1s', true);
    begin
      people_left := private.ballot_notice_sweep();
      busy_turns := 0;
    exception when lock_not_available then
      -- Somebody else held the gate too long: only this turn is lost.
      people_left := true;
      busy_turns := busy_turns + 1;
    end;
    commit;
    exit when not people_left or busy_turns = 5
      or pg_catalog.clock_timestamp() > tick_started + interval '90 seconds'
      or exists (select 1 from private.ballot_notice_progress p where p.failed_at >= tick_started and p.last_error like '%(57014)');
    -- Every save waits while a turn runs, so leave the gate free as long.
    perform pg_catalog.pg_sleep(least(extract(epoch from pg_catalog.clock_timestamp() - turn_started), 1));
  end loop;
  if exists (
    select 1 from private.ballot_notice_progress p join public.member_ballots bl on bl.id = p.ballot_id
    where p.failures > 0 and (p.notice = 'vote.results') = (not bl.active or bl.closes_at <= pg_catalog.now())
  ) then
    raise exception 'vote notices failed; the reason stands in private.ballot_notice_progress';
  end if;
  if busy_turns > 0 or exists (select 1 from private.ballot_notice_progress p where p.waited_at >= tick_started) then
    raise exception 'canceling statement due to lock timeout' using errcode = '55P03';
  end if;
end
$tick$;$command$);
end;
$job$;

-- The new table's gates belong to the reviewed deletion triggers.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where schema_name = 'private' and table_name = 'ballot_notice_progress'
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $assert_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the vote notice progress table';
  end if;
end;
$assert_lifecycle$;

notify pgrst, 'reload schema';

commit;

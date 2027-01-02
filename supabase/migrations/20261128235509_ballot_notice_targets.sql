-- UX-UNIONGROUND-ONE-PLACE-HAS-SEVERAL-NAMES-ACROSS-RAIL-PAGE-PALETTE-AND-NOTICES-20261122 (#9527).
-- Keep the ballot identity on the recipient's in-app notice, separate from
-- the delivery title/body and the existing recipient and publication gates.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $reviewed_predecessors$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.notify_member(uuid,text,jsonb,text)'::regprocedure)
    is distinct from 'cecb4c57a8a8aee9820e58658810bb21'
  or (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.ballot_notice_sweep()'::regprocedure)
    is distinct from '5d06186e0e2f7295d4d68b016b10fc2e' then
    raise exception 'unreviewed ballot notice writer or sweep' using errcode = '55000';
  end if;
end;
$reviewed_predecessors$;

alter table public.member_notifications
  add column notice_ballot_id text
    constraint member_notifications_ballot_target_kind check (
      notice_ballot_id is null or (
        kind = 'votes' and copy_key is not null
        and copy_key in ('vote.opened', 'vote.closing', 'vote.results')
        and notice_ballot_id <> ''
      )
    );
comment on column public.member_notifications.notice_ballot_id is
  'Ballot reference on new sweep notices only. The app resolves it against the current reader ballot list; the reference is never interpolated into outbound copy.';
grant select (notice_ballot_id) on public.member_notifications to authenticated;

-- Keep the reservation out of the rendering arguments for every caller.
CREATE OR REPLACE FUNCTION private.notify_member(p_user_id uuid, p_key text, p_args jsonb DEFAULT '{}'::jsonb, p_kind text DEFAULT 'general'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  recipient_lang text;
  copy_row private.notification_copy;
  rendered_title text;
  rendered_body text;
  arg record;
begin
  if p_user_id is null then
    return;
  end if;

  if p_kind in ('deadlines', 'cases', 'forms', 'votes', 'events', 'tasks', 'appointments')
    and exists (
      select 1
      from private.member_stress_ledger l
      where l.user_id = p_user_id
    )
  then
    return;
  end if;

  select coalesce(p.language, 'en') into recipient_lang
  from public.member_profiles p where p.id = p_user_id;

  select * into copy_row
  from private.notification_copy c
  where c.key = p_key and c.lang = coalesce(recipient_lang, 'en');

  if copy_row.key is null then
    select * into copy_row
    from private.notification_copy c
    where c.key = p_key and c.lang = 'en';
  end if;

  if copy_row.key is null then
    raise exception 'unknown notification copy key: %', p_key;
  end if;

  rendered_title := copy_row.title;
  rendered_body := copy_row.body;

  for arg in select key, value from pg_catalog.jsonb_each_text(coalesce(p_args, '{}'::jsonb) - 'notice_ballot_id')
  loop
    rendered_title := pg_catalog.replace(rendered_title, '{' || arg.key || '}', arg.value);
    rendered_body := pg_catalog.replace(rendered_body, '{' || arg.key || '}', arg.value);
  end loop;

  insert into public.member_notifications (user_id, title, body, kind, copy_key, source_chapter_id, notice_ballot_id)
  values (p_user_id, rendered_title, rendered_body, p_kind, p_key, private.current_member_chapter(),
    case when p_kind = 'votes' and p_key in ('vote.opened', 'vote.closing', 'vote.results')
      then nullif(p_args ->> 'notice_ballot_id', '') end);
end;
end;
$function$;

revoke all on function private.notify_member(uuid, text, jsonb, text) from public, anon, authenticated, service_role;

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

update private.account_lifecycle_trigger_review review
set definition_hash = surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where surface.kind = review.kind
  and surface.schema_name = review.schema_name
  and surface.table_name = review.table_name
  and surface.object_name = review.object_name
  and review.kind = 'function'
  and review.schema_name = 'private'
  and review.table_name = ''
  and review.object_name = 'notify_member(p_user_id uuid, p_key text, p_args jsonb, p_kind text)';

do $assert_notify_member_trigger_review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the notification copy key';
  end if;
end
$assert_notify_member_trigger_review$;

notify pgrst, 'reload schema';

commit;

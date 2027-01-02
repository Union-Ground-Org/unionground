-- Clear deleted account notice names.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessors$
declare
  pin record;
begin
  for pin in select * from (values
    ('private.notify_member(uuid,text,jsonb,text)', 'e31c4a153ef5db9789ec86cd16f87d0a'),
    ('private.notify_appointment_steward(uuid,text,jsonb,text)', 'c95af55ea7a112643ad3ffc0c4d3a14e'),
    ('private.dispatch_due_here_reminders(integer)', '232c88a29036b7b409fc4eb504cc4828'),
    ('private.issue_new_member_starter_items(uuid,uuid,uuid)', '96fce8d2d8029bb397e4a4bf8f94c34f'),
    ('private.produce_channel_post_alerts(uuid)', '82b955dd5a4c741bec65d87d816e9e68'),
    ('private.clear_deleted_account_identity(uuid[],text[],timestamp with time zone)', '58161ca72ca21c62079270d9facf4498'),
    ('private.clear_deleted_account_identity_before_delete()', '18e1b5ddf19d32177df2cef564c5439b'),
    ('public.resend_member_invitation(uuid,text)', '6702cd368733bf0cd9b3487a5cb0d43c'),
    ('public.resend_organization_founder_invitation(uuid,text)', '5c204db648cf5878e3aec7508de64be0')
  ) as installed(signature, digest) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(pin.signature))) is distinct from pin.digest then
      raise exception 'unreviewed predecessor: %', pin.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

create table private.member_notification_named_accounts (
  notification_id uuid primary key references public.member_notifications(id) on delete cascade,
  account_id uuid not null,
  title text not null,
  body text not null
);
create index member_notification_named_accounts_account_idx on private.member_notification_named_accounts(account_id);
alter table private.member_notification_named_accounts enable row level security;
alter table private.member_notification_named_accounts force row level security;
revoke all on private.member_notification_named_accounts from public, anon, authenticated, service_role;
comment on table private.member_notification_named_accounts is
  '#15601: the account a notification names and the same text without the name. A row goes with its notification, or when the account is deleted and the notification has taken the text. account_id has no foreign key on purpose: past the first 5,000, rows outlive the account until the daily job has used them.';
create trigger a00_case_graph_lock before insert or update or delete on private.member_notification_named_accounts
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.member_notification_named_accounts
for each row execute function private.lock_case_graph_row_keys('', '');

create function private.deleted_account_label(p_lang text)
returns text language sql immutable set search_path = '' as $function$
  select case when p_lang = 'es' then 'Cuenta eliminada' else 'Deleted account' end;
$function$;
revoke all on function private.deleted_account_label(text) from public, anon, authenticated, service_role;
comment on function private.deleted_account_label(text) is
  '#15601: the words that stand where a deleted account''s name was, in the language the notification was written in.';

-- The answer to a suggestion to invite somebody was written in the transaction
-- that decided the suggestion, so the two times are equal. p_deleted: the person
-- had an account and deleted it; otherwise only the time for keeping the name ran
-- out. Call it while the suggestions still have the name.
create function private.clear_suggestion_notice_names(p_request_ids uuid[], p_deleted boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  update public.member_notifications n
  set body = overlay(n.body placing case
      when p_deleted then private.deleted_account_label(case when n.body like 'Your suggestion to invite %' then 'en' else 'es' end)
      when n.body like 'Your suggestion to invite %' then 'Someone' else 'Alguien' end
    from pg_catalog.strpos(n.body, ' ' || r.invitee_name || ' ') + 1 for pg_catalog.char_length(r.invitee_name))
  from public.member_requests r
  where r.id = any(p_request_ids) and r.invitee_name is not null
    and n.user_id = r.requester_user_id and n.created_at = r.decided_at
    and n.copy_key in ('requests.suggestion.approved', 'requests.suggestion.declined')
    and pg_catalog.strpos(n.body, ' ' || r.invitee_name || ' ') > 0;
end;
$function$;
revoke all on function private.clear_suggestion_notice_names(uuid[], boolean) from public, anon, authenticated, service_role;
comment on function private.clear_suggestion_notice_names(uuid[], boolean) is
  '#15601: takes the suggested person''s name out of the answer the member who suggested them received. No API role may execute it.';

-- p_account_id: the account being deleted; null: every account that no longer
-- exists. Returns how many notifications lost a name.
create function private.clear_deleted_account_notice_names(p_account_id uuid, p_limit integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  due uuid[];
begin
  if p_limit is null or p_limit not between 1 and 20000 then
    raise exception 'invalid notification limit' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[p_account_id], array[]::uuid[]);
  if p_account_id is not null then
    select pg_catalog.array_agg(picked.notification_id) into due from (
      select s.notification_id from private.member_notification_named_accounts s
      where s.account_id = p_account_id limit p_limit) picked;
  else
    select pg_catalog.array_agg(picked.notification_id) into due from (
      select s.notification_id from private.member_notification_named_accounts s
      where not exists (select 1 from auth.users u where u.id = s.account_id) limit p_limit) picked;
  end if;
  if due is null then return 0; end if;
  update public.member_notifications n
  set title = s.title, body = s.body
  from private.member_notification_named_accounts s
  where s.notification_id = any(due) and n.id = s.notification_id;
  delete from private.member_notification_named_accounts s where s.notification_id = any(due);
  return pg_catalog.cardinality(due);
end;
$function$;
revoke all on function private.clear_deleted_account_notice_names(uuid, integer) from public, anon, authenticated, service_role;
comment on function private.clear_deleted_account_notice_names(uuid, integer) is
  '#15601: replaces the text of notifications that name a deleted account with the same text without the name. Called when an account is deleted, and daily on union-ground-organization-retention for what is left. No API role may execute it.';

-- Notifications sent before this migration. The temporary table is dropped at
-- the end of the transaction.
create temporary table earlier_named_notices on commit drop as
with wording as (
  select c.lang, c.title, c.body from private.notification_copy c
  where pg_catalog.strpos(c.title || c.body, '{name}') > 0 or pg_catalog.strpos(c.title || c.body, '{member}') > 0
  union
  select * from (values
    ('en', 'A task was removed', '{name} deleted a task that was on your list.'),
    ('es', 'Se eliminó una tarea', '{name} eliminó una tarea que estaba en tu lista.'),
    ('en', 'A task is back on your list', '{name} restored a task that had been removed.'),
    ('es', 'Una tarea volvió a tu lista', '{name} restauró una tarea que había sido eliminada.'),
    ('en', 'Invitation suggestion not approved', 'Your suggestion to invite {name} to {chapter} was not approved.'),
    ('es', 'Sugerencia de invitación no aprobada', 'Tu sugerencia de invitar a {name} a {chapter} no fue aprobada.')
  ) earlier(lang, title, body)
), slot as (
  -- The name's place: the fixed text before it, and a pattern for the whole.
  select w.lang, w.title, w.body,
    pg_catalog.strpos(pg_catalog.replace(w.title, '{member}', '{name}'), '{name}') as in_title,
    pg_catalog.strpos(pg_catalog.replace(w.body, '{member}', '{name}'), '{name}') as in_body,
    parts.title_pattern, parts.body_pattern
  from wording w
  cross join lateral (
    select '^' || pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(w.title,
        '([.*+?^$()|\[\]\\])', '\\\1', 'g'), '\{(name|member)\}', '(.+?)'), '\{[a-z]+\}', '.+', 'g') || '$' as title_pattern,
      '^' || pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(w.body,
        '([.*+?^$()|\[\]\\])', '\\\1', 'g'), '\{(name|member)\}', '(.+?)'), '\{[a-z]+\}', '.+', 'g') || '$' as body_pattern
  ) parts
), candidate as (
  -- Most wordings have a fixed title or a fixed body, which finds them quickly.
  select n.id, s.lang, s.title, s.body from public.member_notifications n join slot s on n.title = s.title and n.body ~ s.body_pattern
  union
  select n.id, s.lang, s.title, s.body from public.member_notifications n join slot s on n.body = s.body and n.title ~ s.title_pattern
  union
  select n.id, s.lang, s.title, s.body from public.member_notifications n
  join slot s on pg_catalog.strpos(s.title, '{') > 0 and pg_catalog.strpos(s.body, '{') > 0 and n.title ~ s.title_pattern and n.body ~ s.body_pattern
), found as (
  select distinct on (n.id) n.id, n.user_id, n.created_at, n.copy_key, n.title, n.body, s.lang, s.in_title, s.in_body,
    pg_catalog.btrim(coalesce(case when s.in_title > 0 then (pg_catalog.regexp_match(n.title, s.title_pattern))[1] end,
      (pg_catalog.regexp_match(n.body, s.body_pattern))[1])) as name,
    coalesce(case when s.in_title > 0 then (pg_catalog.regexp_match(n.title, s.title_pattern))[1] end,
      (pg_catalog.regexp_match(n.body, s.body_pattern))[1]) as written
  from candidate c
  join slot s using (lang, title, body)
  join public.member_notifications n on n.id = c.id
  where n.message_reminder_id is null
    and (n.copy_key is null or n.copy_key in (select copy.key from private.notification_copy copy
      where pg_catalog.strpos(copy.title || copy.body, '{name}') > 0 or pg_catalog.strpos(copy.title || copy.body, '{member}') > 0))
  order by n.id, s.lang, s.title, s.body
)
select f.id, f.user_id, f.created_at, f.lang, f.title, f.body, f.in_title, f.in_body, f.name, f.written,
  coalesce(f.copy_key in ('requests.suggestion.approved', 'requests.suggestion.declined'), false) as is_suggestion,
  null::uuid as account_id, false as settled
from found f
where f.name not in ('Someone', 'Alguien', 'Deleted account', 'Cuenta eliminada', 'A member', 'A staff member', 'A steward',
  'Staff member', 'An Admin', 'A chapter member', 'Chapter member', 'Automation', 'Union Ground');
analyze pg_temp.earlier_named_notices;

-- A channel notification was written in the transaction of its post, so the two
-- times are equal, and the post still says whose it is: an account, or none
-- once that account was deleted.
update pg_temp.earlier_named_notices e set account_id = post.author_id, settled = true
from (
  select n.id, (pg_catalog.array_agg(p.author_id))[1] as author_id
  from pg_temp.earlier_named_notices e
  join public.member_notifications n on n.id = e.id
  join public.chapter_thread_posts p on p.thread_id = n.notice_channel_thread_id and p.created_at = n.created_at
  group by n.id having pg_catalog.count(distinct coalesce(p.author_id::text, '')) = 1
) post
where post.id = e.id;

-- The one account with that name: among those who share an organization with
-- the reader when there is one, else among all.
update pg_temp.earlier_named_notices e set account_id = holder.account_id
from (
  select same.id, case when pg_catalog.count(*) filter (where same.shared) = 1
      then (pg_catalog.array_agg(same.account_id) filter (where same.shared))[1]
    when pg_catalog.count(*) = 1 then (pg_catalog.array_agg(same.account_id))[1] end as account_id
  from (
    select e.id, p.id as account_id, exists (select 1 from public.organization_memberships reader
        join public.organization_memberships theirs on theirs.organization_id = reader.organization_id and theirs.user_id = p.id
        where reader.user_id = e.user_id) as shared
    from pg_temp.earlier_named_notices e
    join public.member_profiles p on pg_catalog.btrim(p.full_name) = e.name and p.id <> e.user_id
    join auth.users u on u.id = p.id and u.created_at <= e.created_at
    where not e.is_suggestion and not e.settled
  ) same
  group by same.id
) holder
where holder.id = e.id;

do $earlier$
declare
  named integer;
begin
  select pg_catalog.count(*) into named from pg_temp.earlier_named_notices;
  if named > 50000 then
    raise exception 'too many earlier notifications for one transaction: %', named using errcode = '55000',
      hint = 'Clear them in batches first; the writers and this table do not depend on it.';
  end if;
  -- The same text with other words where the name was.
  insert into private.member_notification_named_accounts (notification_id, account_id, title, body)
  select e.id, e.account_id,
    case when e.in_title > 0 then overlay(e.title placing private.deleted_account_label(e.lang) from e.in_title for pg_catalog.char_length(e.written)) else e.title end,
    case when e.in_body > 0 then overlay(e.body placing private.deleted_account_label(e.lang) from e.in_body for pg_catalog.char_length(e.written)) else e.body end
  from pg_temp.earlier_named_notices e
  where e.account_id is not null and not e.is_suggestion;
  -- A suggestion's answer keeps the name as long as the suggestion does. When
  -- #15592 has cleared the suggestion, or the post has no account any more, the
  -- account is known to be deleted.
  update public.member_notifications n
  set title = case when e.in_title > 0 then overlay(e.title placing word.used from e.in_title for pg_catalog.char_length(e.written)) else e.title end,
    body = case when e.in_body > 0 then overlay(e.body placing word.used from e.in_body for pg_catalog.char_length(e.written)) else e.body end
  from pg_temp.earlier_named_notices e
  left join public.member_requests answered on e.is_suggestion and answered.kind = 'invitation_suggestion'
    and answered.requester_user_id = e.user_id and answered.decided_at = e.created_at
  cross join lateral (
    -- Always the same word: the phone apps know the mentor notification by
    -- finding one name in both its title and its body.
    select case when answered.id is not null or e.settled then private.deleted_account_label(e.lang)
      when e.lang = 'es' then 'Alguien' else 'Someone' end as used
  ) word
  where n.id = e.id and e.account_id is null and answered.invitee_name is null;
end;
$earlier$;

CREATE OR REPLACE FUNCTION private.notify_member(p_user_id uuid, p_key text, p_args jsonb DEFAULT '{}'::jsonb, p_kind text DEFAULT 'general'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_user_id is null then
    return;
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  recipient_lang text;
  copy_row private.notification_copy;
  rendered_title text;
  rendered_body text;
  arg record;
  -- #15601: whom the text names, and the same text without the name.
  used_name text := coalesce(p_args ->> 'name', p_args ->> 'member');
  named_account uuid;
  nameless_title text;
  nameless_body text;
  nameless_value text;
  notice_id uuid;
begin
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
  nameless_title := copy_row.title;
  nameless_body := copy_row.body;

  for arg in select key, value from pg_catalog.jsonb_each_text(coalesce(p_args, '{}'::jsonb) - 'notice_ballot_id' - 'named_account_id')
  loop
    nameless_value := case when arg.key in ('name', 'member') then private.deleted_account_label(copy_row.lang) else arg.value end;
    nameless_title := pg_catalog.replace(nameless_title, '{' || arg.key || '}', nameless_value);
    nameless_body := pg_catalog.replace(nameless_body, '{' || arg.key || '}', nameless_value);
    rendered_title := pg_catalog.replace(rendered_title, '{' || arg.key || '}', arg.value);
    rendered_body := pg_catalog.replace(rendered_body, '{' || arg.key || '}', arg.value);
  end loop;

  insert into public.member_notifications (user_id, title, body, kind, copy_key, source_chapter_id, notice_ballot_id)
  values (p_user_id, rendered_title, rendered_body, p_kind, p_key, private.current_member_chapter(),
    case when p_kind = 'votes' and p_key in ('vote.opened', 'vote.closing', 'vote.results')
      then nullif(p_args ->> 'notice_ballot_id', '') end)
  returning id into notice_id;

  -- A writer that names somebody else than the person signed in says whom in
  -- named_account_id. Otherwise it is the signed-in person, when the name used
  -- is theirs: a stand-in ('Someone', 'Automation') names nobody.
  if used_name is not null then
    named_account := case when p_args ? 'named_account_id' then (p_args ->> 'named_account_id')::uuid
      else (select p.id from public.member_profiles p
        where p.id = (select auth.uid()) and pg_catalog.btrim(p.full_name) = pg_catalog.btrim(used_name)) end;
    if named_account is not null then
      insert into private.member_notification_named_accounts (notification_id, account_id, title, body)
      values (notice_id, named_account, nameless_title, nameless_body);
    end if;
  end if;
end;
end;
$function$;
revoke all on function private.notify_member(uuid,text,jsonb,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.notify_appointment_steward(p_user_id uuid, p_key text, p_args jsonb DEFAULT '{}'::jsonb, p_kind text DEFAULT 'appointments'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  actor uuid := (select auth.uid());
  coalesce_window constant interval := interval '7 days';
  open_window private.appointment_steward_notice_windows%rowtype;
  recipient_lang text;
  copy_row private.notification_copy;
  rendered_title text;
  rendered_body text;
  arg record;
  inserted_id uuid;
  nameless_title text;
  nameless_body text;
  nameless_value text;
begin
  if p_user_id is null
     or actor is null
     or actor = p_user_id
     or p_kind is distinct from 'appointments'
     or p_key not in (
       'appointment.booked.steward',
       'appointment.cancelled.steward',
       'appointment.rescheduled.steward'
     )
  then
    perform private.notify_member(p_user_id, p_key, p_args, p_kind);
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'appointment_steward_notice:' || p_user_id::text || ':' || actor::text, 0));

  delete from private.appointment_steward_notice_windows w
   where w.window_started_at <= pg_catalog.now() - coalesce_window;

  select w.* into open_window
    from private.appointment_steward_notice_windows w
   where w.steward_id = p_user_id and w.member_id = actor
   for update;

  if open_window.notification_id is not null then
    select coalesce(p.language, 'en') into recipient_lang
      from public.member_profiles p where p.id = p_user_id;
    select * into copy_row from private.notification_copy c
     where c.key = p_key and c.lang = coalesce(recipient_lang, 'en');
    if copy_row.key is null then
      select * into copy_row from private.notification_copy c
       where c.key = p_key and c.lang = 'en';
    end if;
    if copy_row.key is null then
      raise exception 'unknown notification copy key: %', p_key;
    end if;
    rendered_title := copy_row.title;
    rendered_body := copy_row.body;
    nameless_title := copy_row.title;
    nameless_body := copy_row.body;
    for arg in select key, value from pg_catalog.jsonb_each_text(coalesce(p_args, '{}'::jsonb))
    loop
      rendered_title := pg_catalog.replace(rendered_title, '{' || arg.key || '}', arg.value);
      rendered_body := pg_catalog.replace(rendered_body, '{' || arg.key || '}', arg.value);
      nameless_value := case when arg.key = 'name' then private.deleted_account_label(copy_row.lang) else arg.value end;
      nameless_title := pg_catalog.replace(nameless_title, '{' || arg.key || '}', nameless_value);
      nameless_body := pg_catalog.replace(nameless_body, '{' || arg.key || '}', nameless_value);
    end loop;

    update public.member_notifications n
       set title = rendered_title,
           body = rendered_body,
           read_at = null,
           created_at = pg_catalog.now()
     where n.id = open_window.notification_id
       and n.user_id = p_user_id;
    if found then
      update private.appointment_steward_notice_windows w
         set coalesced_actions = w.coalesced_actions + 1
       where w.steward_id = p_user_id and w.member_id = actor;
      -- #15601: the notice now reads differently; so does its text without the name.
      insert into private.member_notification_named_accounts (notification_id, account_id, title, body)
      values (open_window.notification_id, actor, nameless_title, nameless_body)
      on conflict (notification_id) do update
        set account_id = excluded.account_id, title = excluded.title, body = excluded.body;
      return;
    end if;
    -- The steward deleted the notice; start a new window below.
    delete from private.appointment_steward_notice_windows w
     where w.steward_id = p_user_id and w.member_id = actor;
  end if;

  perform private.notify_member(p_user_id, p_key, p_args, p_kind);
  -- notify_member returns nothing; this pair's advisory lock is held and each
  -- appointment RPC writes one steward-facing notice, so the newest
  -- appointments notice this transaction wrote for the steward is ours. None
  -- exists when notify_member dropped it (stress ledger).
  select n.id into inserted_id
    from public.member_notifications n
   where n.user_id = p_user_id
     and n.kind = 'appointments'
     and n.created_at = pg_catalog.now()
     and not exists (
       select 1 from private.appointment_steward_notice_windows w
        where w.notification_id = n.id
     )
   order by n.id desc
   limit 1;
  if inserted_id is not null then
    insert into private.appointment_steward_notice_windows (steward_id, member_id, notification_id)
    values (p_user_id, actor, inserted_id);
  end if;
end;
end;
$function$;
revoke all on function private.notify_appointment_steward(uuid,text,jsonb,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.dispatch_due_here_reminders(p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  reminder record;
  target_space uuid;
  space_chapter text;
  org uuid;
  author_name text;
  recipient uuid;
  preference_decision text;
  reached integer;
  suppressed integer;
  delivered_count integer := 0;
  failed_count integer := 0;
  delivery_error boolean := false;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid dispatch limit' using errcode = '22023';
  end if;
  begin
    for reminder in
      select due.*
      from public.member_message_reminders due
      where due.status = 'scheduled'
        and due.audience = 'here'
        and due.source_kind = 'space'
        and due.remind_at <= pg_catalog.now()
      order by due.remind_at, due.id
      limit p_limit
      for update skip locked
    loop
      begin
        target_space := case
          when reminder.source_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then reminder.source_ref::uuid end;
        select s.chapter_id, c.organization_id into space_chapter, org
        from public.chapter_spaces s
        join public.chapters c on c.id = s.chapter_id
        where s.id = target_space and s.archived_at is null;
        -- The switch and the creator's standing are re-checked at fire time:
        -- a creator who left the channel's staff no longer reaches it.
        if org is null
           or not private.organization_feature_enabled(org, 'features.messaging.remind_here')
           or not private.remind_here_staff_reads_space(reminder.owner_id, target_space) then
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
          failed_count := failed_count + 1;
          continue;
        end if;

        select coalesce(nullif(pg_catalog.btrim(p.full_name), ''), 'A steward') into author_name
        from public.member_profiles p where p.id = reminder.owner_id;
        author_name := coalesce(author_name, 'A steward');

        reached := 0;
        suppressed := 0;
        for recipient in
          select candidate.user_id
          from (
            select g.user_id from public.organization_role_grants g
            where g.organization_id = org
              and g.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
            union
            select rc.user_id from public.member_role_chapters rc
            where rc.chapter_id = space_chapter
              and rc.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
          ) candidate
          where private.remind_here_staff_reads_space(candidate.user_id, target_space)
          order by candidate.user_id
          limit 200
        loop
          preference_decision := private.channel_alert_decision(org, target_space, recipient, 'here');
          insert into private.channel_here_reminder_deliveries
            (reminder_id, recipient_id, delivery_status, suppression_reason)
          values (reminder.id, recipient,
            case when preference_decision = 'deliver' then 'delivered' else 'suppressed' end,
            case when preference_decision = 'deliver' then null else preference_decision end)
          on conflict (reminder_id, recipient_id) do nothing;
          if found then
            if preference_decision = 'deliver' then
              perform private.notify_member(
                recipient, 'reminder.here',
                pg_catalog.jsonb_build_object('name', author_name, 'named_account_id', reminder.owner_id), 'messages');
              reached := reached + 1;
            else
              suppressed := suppressed + 1;
            end if;
          end if;
        end loop;

        update public.member_message_reminders
        set status = 'delivered', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
        where id = reminder.id;

        insert into public.organization_audit_ledger (
          organization_id, domain, event_type, action, actor_user_id,
          entity_type, entity_id, idempotency_key, metadata
        ) values (
          org, 'messages', 'message.remind_here.delivered', 'send', reminder.owner_id,
          'message', reminder.id::text, extensions.gen_random_uuid(),
          pg_catalog.jsonb_build_object('sourceKind', 'space', 'sourceId', target_space::text,
            'deliveredCount', reached, 'suppressedCount', suppressed)
        );
        delivered_count := delivered_count + 1;
      exception when others then
        failed_count := failed_count + 1;
        delivery_error := true;
        raise warning 'here reminder delivery failed (%)', sqlstate;
        begin
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
        exception when others then
          null;
        end;
      end;
    end loop;
  exception when others then
    raise warning 'here reminder dispatch failed (%)', sqlstate;
    return pg_catalog.jsonb_build_object('delivered', 0, 'failed', 0, 'error', true);
  end;
  return pg_catalog.jsonb_build_object('delivered', delivered_count, 'failed', failed_count, 'error', delivery_error);
end;
end;
end;
$function$;
revoke all on function private.dispatch_due_here_reminders(integer) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.issue_new_member_starter_items(p_organization_id uuid, p_user_id uuid, p_added_by uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_organization_id is null or p_user_id is null then
    return false;
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  v_chapter text;
  v_chapter_name text;
  v_name text;
  v_lang text;
  v_checklist text;
  v_line text;
  v_workstream text;
  v_claims text;
  v_claim_sub text;
begin
  if not private.organization_feature_enabled(p_organization_id, 'features.guidance_onboarding.new_member_starter_items') then
    return false;
  end if;
  -- Resolve the member's active chapter before claiming issuance. A member
  -- without one can be retried after chapter assignment.
  select nullif(pg_catalog.btrim(p.full_name), ''), case when p.language = 'es' then 'es' else 'en' end, c.id, c.name
  into v_name, v_lang, v_chapter, v_chapter_name
  from public.member_profiles p
  left join public.chapters c on c.id = p.chapter_id and c.organization_id = p_organization_id
    and exists (select 1 from public.member_chapter_memberships m
      where m.user_id = p.id and m.chapter_id = c.id and m.status = 'active')
  where p.id = p_user_id;

  if v_chapter is null then
    return false;
  end if;
  -- Exactly one set per membership, claimed only when a task can be created.
  update public.organization_memberships
  set starter_items_issued_at = pg_catalog.clock_timestamp()
  where organization_id = p_organization_id and user_id = p_user_id
    and status = 'active' and starter_items_issued_at is null;
  if not found then
    return false;
  end if;

    -- The organization's own active onboarding steps become the checklist,
    -- within the task description bound.
    v_checklist := '';
    for v_line in
      select '- [ ] ' || pg_catalog.btrim(s.title) from public.organization_onboarding_steps s
      where s.organization_id = p_organization_id and s.active
      order by s.position, s.id limit 100
    loop
      exit when pg_catalog.char_length(v_checklist) + pg_catalog.char_length(v_line) + 1 > 2000;
      v_checklist := v_checklist || case when v_checklist = '' then '' else pg_catalog.chr(10) end || v_line;
    end loop;
    -- A task must name one of the chapter's workstreams. 'General' is the
    -- column default every chapter was given when workstreams were introduced
    -- (20260728221223); a chapter created since then that has none gets it
    -- here, exactly as that migration did, rather than a task that cannot be
    -- filed.
    select w.name into v_workstream from public.chapter_workstreams w
    where w.chapter_id = v_chapter and w.archived_at is null
    order by (w.name = 'General') desc, w.created_at, w.name
    limit 1;
    if v_workstream is null then
      insert into public.chapter_workstreams (chapter_id, name, created_by)
      values (v_chapter, 'General', null)
      on conflict (chapter_id, name) do nothing;
      v_workstream := 'General';
    end if;
    v_claims := pg_catalog.current_setting('request.jwt.claims', true);
    v_claim_sub := pg_catalog.current_setting('request.jwt.claim.sub', true);
    perform pg_catalog.set_config('request.jwt.claims',
      pg_catalog.jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);
    perform pg_catalog.set_config('request.jwt.claim.sub', p_user_id::text, true);
    insert into public.chapter_tasks (
      chapter_id, title, description, status, priority, workstream,
      assignee_id, start_date, due_date, progress, blocked, milestone, order_index, task_type
    ) values (
      v_chapter, case when v_lang = 'es' then 'Primeros pasos' else 'Get started' end,
      v_checklist, 'to_do', 'medium', v_workstream,
      p_user_id, null, null, 0, false, false, 0, 'general'
    );
    perform pg_catalog.set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    perform pg_catalog.set_config('request.jwt.claim.sub', coalesce(v_claim_sub, ''), true);
  -- The mentor prompt goes to the person who added the member, only while
  -- they are still an active member of the same organization.
  if p_added_by is not null and p_added_by <> p_user_id and v_name is not null and exists (
    select 1 from public.organization_memberships om
    where om.organization_id = p_organization_id and om.user_id = p_added_by and om.status = 'active'
  ) then
    perform private.notify_member(p_added_by, 'member.mentor_pairing',
      pg_catalog.jsonb_build_object('name', v_name, 'chapter', coalesce(v_chapter_name, ''), 'named_account_id', p_user_id), 'general');
  end if;
  return true;
end;

end;
$function$;
revoke all on function private.issue_new_member_starter_items(uuid,uuid,uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.produce_channel_post_alerts(p_post_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  post record;
  mentions_on boolean;
  here_on boolean;
  keywords_on boolean;
  levels_on boolean;
  here_live boolean;
  author_label text;
  candidate record;
  delivered integer;
  regional_id uuid;
  regional_title text;
  regional_body text;
  regional_key text;
  notice_id uuid;
  nameless_title text;
begin
  -- Notices are case-graph writes (member_notifications): enter the gate
  -- before the first row read, as every graph writer does.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  here_live := false;
  delivered := 0;
  select p.id, p.thread_id, p.author_id, p.body, p.body_es, p.mentioned_user_ids, p.created_at, p.author_name,
         t.space_id, s.chapter_id, c.organization_id,
         p.regional_notice_user_ids, s.visibility as space_visibility, s.name as space_name, s.name_es as space_name_es
    into post
  from public.chapter_thread_posts p
  join public.chapter_threads t on t.id = p.thread_id
  join public.chapter_spaces s on s.id = t.space_id and s.archived_at is null
  join public.chapters c on c.id = s.chapter_id
  where p.id = p_post_id and p.deleted_at is null;
  if post.id is null or post.organization_id is null then
    return 0;
  end if;

  mentions_on := private.organization_feature_enabled(post.organization_id, 'features.messaging.mentions');
  here_on := private.organization_feature_enabled(post.organization_id, 'features.messaging.here_mentions');
  keywords_on := private.organization_feature_enabled(post.organization_id, 'features.messaging.keyword_alerts');
  levels_on := private.organization_feature_enabled(post.organization_id, 'features.messaging.channel_notification_levels');

  -- @here: the message always posts; only the ping is rate-limited. One per
  -- author per channel per ten minutes; six per hour and twenty per day per
  -- author across the organization (old here-dispatch.ts cooldown + Patch2DA).
  -- A post's Spanish version counts like its original (body_es,
  -- REQ-UNIONGROUND-SPANISH-SPACES-AND-POSTS-20261030), for the ping and for
  -- the earlier pings that rate-limit it.
  if here_on and (private.channel_body_has_here(post.body) or private.channel_body_has_here(post.body_es)) then
    here_live := not exists (
      select 1 from public.chapter_thread_posts earlier
      join public.chapter_threads et on et.id = earlier.thread_id
      where earlier.author_id = post.author_id and earlier.id <> post.id
        and et.space_id = post.space_id
        and earlier.created_at >= post.created_at - interval '10 minutes'
        and earlier.created_at <= post.created_at
        and ((earlier.body ilike '%@here%' and private.channel_body_has_here(earlier.body))
          or (earlier.body_es ilike '%@here%' and private.channel_body_has_here(earlier.body_es)))
    );
    if here_live then
      here_live := (
        select pg_catalog.count(*) filter (where earlier.created_at >= post.created_at - interval '1 hour') < 6
          and pg_catalog.count(*) < 20
        from public.chapter_thread_posts earlier
        join public.chapter_threads et on et.id = earlier.thread_id
        join public.chapter_spaces es on es.id = et.space_id
        join public.chapters ec on ec.id = es.chapter_id and ec.organization_id = post.organization_id
        where earlier.author_id = post.author_id and earlier.id <> post.id
          and earlier.created_at >= post.created_at - interval '24 hours'
          and earlier.created_at <= post.created_at
          and ((earlier.body ilike '%@here%' and private.channel_body_has_here(earlier.body))
            or (earlier.body_es ilike '%@here%' and private.channel_body_has_here(earlier.body_es)))
      );
    end if;
  end if;

  author_label := coalesce(nullif(pg_catalog.btrim(post.author_name), ''), 'A chapter member');

  for candidate in
    with reasons(user_id, reason, priority) as (
      select m.id, 'mention'::text, 1
      from pg_catalog.unnest(case when mentions_on then post.mentioned_user_ids else '{}'::uuid[] end) m(id)
      union all
      select online.user_id, 'here', 2
      from (
        select presence.user_id
        from public.member_presence presence
        where here_live
          and presence.organization_id = post.organization_id
          and presence.status = 'online'
          and presence.last_seen_at >= pg_catalog.now() - interval '5 minutes'
          and presence.user_id <> post.author_id
          and private.channel_member_can_read_space(presence.user_id, post.space_id)
        order by presence.last_seen_at desc, presence.user_id
        limit 200
      ) online
      union all
      select s.user_id, 'keyword', 3
      from public.chapter_space_notification_settings s
      where keywords_on
        and s.organization_id = post.organization_id and s.space_id = post.space_id
        and pg_catalog.cardinality(s.keywords) > 0
        and (private.channel_keywords_match(post.body, s.keywords)
          or (post.body_es is not null and private.channel_keywords_match(post.body_es, s.keywords)))
      union all
      select s.user_id, 'post', 4
      from public.chapter_space_notification_settings s
      where levels_on
        and s.organization_id = post.organization_id and s.space_id = post.space_id
        and s.notification_level = 'all'
    )
    select distinct on (r.user_id) r.user_id, r.reason
    from reasons r
    where r.user_id is not null and r.user_id <> post.author_id
    order by r.user_id, r.priority
    limit 1000
  loop
    continue when not private.channel_member_can_read_space(candidate.user_id, post.space_id);
    continue when private.channel_alert_decision(post.organization_id, post.space_id, candidate.user_id, candidate.reason) <> 'deliver';
    insert into public.member_notifications
      (user_id, title, body, kind, copy_key, organization_id, source_chapter_id, notice_channel_thread_id)
    select candidate.user_id,
      pg_catalog.replace(copy.title, '{name}', author_label),
      pg_catalog.replace(copy.body, '{name}', author_label),
      'messages', copy.key, post.organization_id, post.chapter_id, post.thread_id
    from private.notification_copy copy
    left join public.member_profiles profile on profile.id = candidate.user_id
    where copy.key = 'channel.' || candidate.reason
      and copy.lang in (coalesce(profile.language, 'en'), 'en')
    order by (copy.lang = coalesce(profile.language, 'en')) desc
    limit 1
    returning id into notice_id;
    if notice_id is null then
      raise exception 'unknown notification copy key: channel.%', candidate.reason;
    end if;
    -- #15601: a keyword alert names nobody.
    insert into private.member_notification_named_accounts (notification_id, account_id, title, body)
    select notice_id, post.author_id,
      pg_catalog.replace(copy.title, '{name}', private.deleted_account_label(copy.lang)),
      pg_catalog.replace(copy.body, '{name}', private.deleted_account_label(copy.lang))
    from private.notification_copy copy
    left join public.member_profiles profile on profile.id = candidate.user_id
    where copy.key = 'channel.' || candidate.reason
      and copy.lang in (coalesce(profile.language, 'en'), 'en')
      and pg_catalog.strpos(copy.title || copy.body, '{name}') > 0
    order by (copy.lang = coalesce(profile.language, 'en')) desc
    limit 1;
    delivered := delivered + 1;
  end loop;

  -- #14987: a covered Regional rep mentioned in a
  -- whole-chapter channel gets a name-only notice: the author's name and the
  -- channel's name, never the post's words, and no channel target, so it
  -- opens nothing. Coverage is checked again now; the rep's mention settings
  -- and the notice preferences and limits of every notice still apply; and
  -- one author reaches one rep about one channel at most once in ten minutes.
  if mentions_on and post.space_visibility = 'chapter' then
    for regional_id in
      select distinct r.id from pg_catalog.unnest(coalesce(post.regional_notice_user_ids, '{}'::uuid[])) r(id)
      where r.id is not null and r.id <> post.author_id
      order by r.id
      limit 20
    loop
      continue when private.channel_member_can_read_space(regional_id, post.space_id);
      continue when not private.regional_rep_covers_chapter(regional_id, post.organization_id, post.chapter_id);
      continue when private.channel_alert_decision(post.organization_id, post.space_id, regional_id, 'mention') <> 'deliver';
      regional_key := null;
      select pg_catalog.replace(pg_catalog.replace(copy.title, '{name}', author_label), '{channel}',
          case when copy.lang = 'es' then coalesce(nullif(pg_catalog.btrim(post.space_name_es), ''), post.space_name)
            else post.space_name end),
        copy.body, copy.key,
        pg_catalog.replace(pg_catalog.replace(copy.title, '{name}', private.deleted_account_label(copy.lang)), '{channel}',
          case when copy.lang = 'es' then coalesce(nullif(pg_catalog.btrim(post.space_name_es), ''), post.space_name)
            else post.space_name end)
        into regional_title, regional_body, regional_key, nameless_title
      from private.notification_copy copy
      left join public.member_profiles profile on profile.id = regional_id
      where copy.key = 'channel.regional_mention'
        and copy.lang in (coalesce(profile.language, 'en'), 'en')
      order by (copy.lang = coalesce(profile.language, 'en')) desc
      limit 1;
      if regional_key is null then
        raise exception 'unknown notification copy key: channel.regional_mention';
      end if;
      -- #15112: one notice per author, rep and channel in ten minutes, by id:
      -- an earlier post by the same author in the same channel that kept this
      -- rep for a name-only notice. Same-named authors or channels do not share
      -- it, and a rename does not reset it.
      continue when exists (
        select 1 from public.chapter_thread_posts earlier
        join public.chapter_threads earlier_thread on earlier_thread.id = earlier.thread_id
        where earlier_thread.space_id = post.space_id
          and earlier.author_id = post.author_id
          and earlier.id <> post.id
          and regional_id = any(earlier.regional_notice_user_ids)
          and earlier.created_at >= post.created_at - interval '10 minutes'
          and earlier.created_at <= post.created_at);
      insert into public.member_notifications
        (user_id, title, body, kind, copy_key, organization_id, source_chapter_id)
      values (regional_id, regional_title, regional_body, 'messages', regional_key, post.organization_id, post.chapter_id)
      returning id into notice_id;
      insert into private.member_notification_named_accounts (notification_id, account_id, title, body)
      values (notice_id, post.author_id, nameless_title, regional_body);
      delivered := delivered + 1;
    end loop;
  end if;
  return delivered;
end;
$function$;
revoke all on function private.produce_channel_post_alerts(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.clear_deleted_account_identity(p_user_ids uuid[], p_emails text[], p_through timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(p_user_ids, array[]::uuid[]);
  -- #15601: other members' notifications that name the account. The daily job
  -- takes whatever is past the limit.
  perform private.clear_deleted_account_notice_names(gone.id, 5000)
  from (select distinct id from pg_catalog.unnest(p_user_ids) id where id is not null) gone;
  -- The answer to a suggestion names the person suggested. This comes before the
  -- suggestion loses the name.
  perform private.clear_suggestion_notice_names(coalesce(pg_catalog.array_agg(r.id), array[]::uuid[]), true)
  from public.member_requests r
  where r.kind = 'invitation_suggestion' and r.status <> 'pending'
    and r.invitee_email = any(p_emails) and r.created_at <= p_through;
  update public.member_invitations i
  set normalized_email = '', full_name = 'Deleted account', first_name = 'Deleted', initials = 'D',
    status = case when i.status in ('accepted', 'revoked') then i.status else 'superseded' end,
    token_hash = null, failure_code = null, learning_revoke_held_at = null
  where i.normalized_email <> ''
    and case
      when i.status = 'accepted' then i.auth_user_id = any(p_user_ids)
        or (i.auth_user_id is null and i.normalized_email = any(p_emails))
      when i.status in ('pending', 'accepting') then i.auth_user_id = any(p_user_ids)
        or (i.kind = 'reactivation' and i.normalized_email = any(p_emails))
      else i.normalized_email = any(p_emails) and i.created_at <= p_through
    end;
  update public.member_requests r
  set invitee_name = null, invitee_email = null, note = null
  where r.kind = 'invitation_suggestion' and r.status <> 'pending'
    and r.invitee_email = any(p_emails) and r.created_at <= p_through;
  update public.organization_import_rows row_item
  set normalized_data = '{}'::jsonb
  where row_item.normalized_data <> '{}'::jsonb
    and (row_item.normalized_data ->> '_resolved_member_id' = any(p_user_ids::text[])
      or pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'member_id')) = any(p_user_ids::text[])
      or (row_item.created_at <= p_through
        and pg_catalog.lower(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'email',
          row_item.normalized_data ->> 'member_email'))) = any(p_emails)));
end;
$function$;
revoke all on function private.clear_deleted_account_identity(uuid[],text[],timestamp with time zone) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.clear_deleted_account_identity_before_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  addresses text[];
begin
  perform private.lock_case_graph(array[old.id], array[]::uuid[]);
  -- An account being set up for an invitation is removed when that fails; the
  -- invitation is still open and keeps what it was sent with.
  if coalesce(old.raw_app_meta_data ->> 'union_ground_provisioning', '') = 'pending'
    and not exists (select 1 from public.member_invitations i where i.auth_user_id = old.id and i.status = 'accepted') then
    return old;
  end if;
  -- The address now, and the one each invitation bound to the account went to: a
  -- person may have changed it since, also when the last step of accepting never
  -- finished (#15627).
  select coalesce(pg_catalog.array_agg(distinct known.address), array[]::text[]) into addresses
  from (
    select pg_catalog.lower(pg_catalog.btrim(old.email::text)) as address
    union all
    select i.normalized_email from public.member_invitations i
    where i.auth_user_id = old.id
  ) known
  where known.address <> '' and not exists (
    select 1 from auth.users other
    where other.id <> old.id and pg_catalog.lower(pg_catalog.btrim(other.email::text)) = known.address
  );
  perform private.clear_deleted_account_identity(array[old.id], addresses, 'infinity'::timestamptz);
  return old;
end;
$function$;
revoke all on function private.clear_deleted_account_identity_before_delete() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.resend_member_invitation(p_invitation_id uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Installed Main carries this routine wrapped by the reviewed case-graph
  -- entry block of 20260907151000 (gate before declaration initializers);
  -- re-emitting it keeps that outer gate.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.require_member_invitation_manager_chapter();
  clean_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_token_hash, '')));
  old_row public.member_invitations%rowtype;
  new_row public.member_invitations%rowtype;
begin
  if caller is null
     or not (private.member_has_chapter_role(caller_chapter, array['admin'])
             or private.member_invitation_chapter_presided(caller_chapter)
             or private.advisor_reaches_chapter(caller_chapter)) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;
  if caller_chapter is null then
    raise exception 'invitation not permitted' using errcode = '42501';
  end if;
  if not private.consume_member_invitation_admin_limit(
    'admin:' || caller::text, 'resend-hour', private.organization_limit(private.current_member_organization(), 'limits.security.invitation_resend_admin_hourly'), interval '1 hour'
  ) then
    raise exception 'invitation rate limited' using errcode = 'P0001';
  end if;
  if clean_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid invitation request' using errcode = '22023';
  end if;

  -- An invitation of any chapter the caller administers in the selected
  -- organization; every other id gets the same no-op answer as a missing one.
  select * into old_row
  from public.member_invitations
  where id = p_invitation_id
    and (private.member_invitation_chapter_administrable(chapter_id)
         or (initial_role is null and kind = 'provision'
             and private.member_invitation_chapter_presided(chapter_id))
         -- #14661: an Advisor manages invitations they could have sent.
         or (kind = 'provision' and (initial_role is null or initial_role in ('steward','coordinator','advisor'))
             and private.advisor_reaches_chapter(chapter_id)))
  for update;
  if not found or old_row.status not in ('pending', 'delivery_failed', 'expired') or old_row.normalized_email = '' then
    return pg_catalog.jsonb_build_object('accepted', true, 'send', false);
  end if;
  if not private.consume_member_invitation_admin_limit(
    'invitation:' || old_row.id::text, 'invitation-resend-hour', private.organization_limit(private.current_member_organization(), 'limits.security.invitation_resend_per_invite_hourly'), interval '1 hour'
  ) then
    raise exception 'invitation rate limited' using errcode = 'P0001';
  end if;

  update public.member_invitations
  set status = 'superseded', token_hash = null, failure_code = null
  where id = old_row.id;

  insert into public.member_invitations
    (normalized_email, full_name, first_name, initials, chapter_id,
     initial_role, locale, token_hash, status, delivery_version, invited_by,
     replaces_id, expires_at, kind, source)
  values
    (old_row.normalized_email, old_row.full_name, old_row.first_name,
     old_row.initials, old_row.chapter_id, old_row.initial_role, old_row.locale,
     clean_hash, 'pending', old_row.delivery_version + 1, caller, old_row.id,
     clock_timestamp() + case when old_row.source = 'roster' then interval '7 days' else interval '15 minutes' end,
     old_row.kind, old_row.source)
  returning * into new_row;
  perform private.learning_journal_append('invitation_send', 'public.member_invitations', new_row.id::text);

  perform private.audit_member_invitation(
    new_row.id, new_row.chapter_id, caller, 'invite_resent',
    pg_catalog.jsonb_build_object('chapterId', new_row.chapter_id,
      'deliveryVersion', new_row.delivery_version,
      'replacesInvitationId', old_row.id)
  );

  return pg_catalog.jsonb_build_object(
    'accepted', true,
    'send', true,
    'invitationId', new_row.id,
    'deliveryVersion', new_row.delivery_version,
    'expiresAt', new_row.expires_at,
    'normalizedEmail', new_row.normalized_email,
    'fullName', new_row.full_name,
    'locale', new_row.locale,
    'source', new_row.source
  );
end;
end;
$function$;
revoke all on function public.resend_member_invitation(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.resend_member_invitation(uuid,text) to authenticated;

CREATE OR REPLACE FUNCTION public.resend_organization_founder_invitation(p_invitation_id uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  clean_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_token_hash, '')));
  org_id uuid;
  old_row public.member_invitations%rowtype;
  new_row public.member_invitations%rowtype;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if clean_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid founder invitation' using errcode = '22023';
  end if;

  select * into old_row
  from public.member_invitations
  where id = p_invitation_id and kind = 'founder' and invited_by is null
  for update;
  if not found or old_row.status not in ('pending', 'delivery_failed', 'expired') or old_row.normalized_email = '' then
    return pg_catalog.jsonb_build_object('status', 'unavailable', 'send', false);
  end if;

  -- Every operator-issued founder resend honors the platform stop ledger,
  -- including an accepting invitation whose acceptance failed after a stop.
  -- The graph gate already serializes this predicate with both stop paths.
  if exists (
    select 1 from private.public_interest_suppressions s
    where s.suppression_scope_hash = private.public_interest_suppression_scope(old_row.normalized_email)
  ) then
    return pg_catalog.jsonb_build_object('status', 'unavailable', 'send', false);
  end if;

  -- Once the organization has an administrator, the founder step is over:
  -- the administrator invites everyone else from the admin desk.
  select c.organization_id into org_id from public.chapters c where c.id = old_row.chapter_id;
  if exists (
    select 1 from public.organization_role_grants g
    where g.organization_id = org_id and g.role = 'admin'
  ) then
    return pg_catalog.jsonb_build_object('status', 'unavailable', 'send', false);
  end if;

  update public.member_invitations
  set status = 'superseded', token_hash = null, failure_code = null
  where id = old_row.id;

  insert into public.member_invitations
    (normalized_email, full_name, first_name, initials, chapter_id,
     initial_role, locale, token_hash, status, delivery_version, invited_by,
     replaces_id, expires_at, kind)
  values
    (old_row.normalized_email, old_row.full_name, old_row.first_name,
     old_row.initials, old_row.chapter_id, null, old_row.locale,
     clean_hash, 'pending', old_row.delivery_version + 1, null, old_row.id,
     pg_catalog.clock_timestamp() + interval '15 minutes', 'founder')
  returning * into new_row;

  perform private.audit_member_invitation(
    new_row.id, new_row.chapter_id, null, 'invite_resent',
    pg_catalog.jsonb_build_object('chapterId', new_row.chapter_id,
      'deliveryVersion', new_row.delivery_version,
      'replacesInvitationId', old_row.id)
  );

  return pg_catalog.jsonb_build_object(
    'status', 'invited',
    'send', true,
    'organizationId', org_id,
    'invitationId', new_row.id,
    'deliveryVersion', new_row.delivery_version,
    'expiresAt', new_row.expires_at,
    'normalizedEmail', new_row.normalized_email,
    'fullName', new_row.full_name,
    'locale', new_row.locale);
end;
end;
$function$;
revoke all on function public.resend_organization_founder_invitation(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.resend_organization_founder_invitation(uuid,text) to service_role;

-- An invitation whose details were removed keeps how it ended. It has no address,
-- so nothing can send it again.
alter table public.member_invitations drop constraint member_invitations_normalized_email_check;
alter table public.member_invitations add constraint member_invitations_normalized_email_check check (
  (normalized_email = '' and status in ('accepted', 'revoked', 'superseded', 'expired', 'delivery_failed') and token_hash is null)
  or (
    normalized_email = pg_catalog.lower(pg_catalog.btrim(normalized_email))
    and pg_catalog.char_length(normalized_email) between 3 and 254
    and normalized_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  )
);

alter table public.union_document_contributions
  add column notify_details_removed_at timestamptz,
  add column contact_removed_at timestamptz,
  alter column contact_name drop not null,
  alter column contact_role drop not null,
  alter column contact_email drop not null,
  drop constraint union_document_contributions_notify_shape,
  add constraint union_document_contributions_notify_shape check (
    case when notify_details_removed_at is null then
      (notify_via = 'email' and notify_phone is null and notify_mail_address is null)
      or (notify_via = 'text' and notify_phone is not null and notify_mail_address is null)
      or (notify_via = 'mail' and notify_mail_address is not null and notify_phone is null)
    else notify_phone is null and notify_mail_address is null end
  ),
  add constraint union_document_contributions_contact_shape check (
    case when contact_removed_at is null then contact_name is not null and contact_role is not null and contact_email is not null
    else contact_name is null and contact_role is null and contact_email is null and notify_phone is null and notify_mail_address is null end
  );
comment on column public.union_document_contributions.notify_details_removed_at is
  '#15601: when the phone number and mailing address were removed; notify_via still says how the person wanted to hear.';
comment on column public.union_document_contributions.contact_removed_at is
  '#15601: when every contact detail was removed, because the documents were declined or no usable file arrived.';

create function private.clear_expired_contact_details()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  batch integer;
  a_year_ago timestamptz;
  ninety_days_ago timestamptz;
  started timestamptz;
  due uuid[];
  taken integer;
  invitations integer;
  suggestions integer;
  notice_contacts integer;
  contributions integer;
  emails integer;
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  batch := 500;
  a_year_ago := pg_catalog.now() - interval '1 year';
  ninety_days_ago := pg_catalog.now() - interval '90 days';
  invitations := 0; suggestions := 0; notice_contacts := 0; contributions := 0; emails := 0;

  -- Invitations. Ended: past its last day, and when it was withdrawn or replaced
  -- after that, past that day too. One bound to an account is that account's.
  started := pg_catalog.clock_timestamp();
  loop
    due := array(select i.id from public.member_invitations i
      where i.normalized_email <> '' and i.status <> 'accepted' and i.auth_user_id is null
        and i.learning_revoke_held_at is null
        and i.expires_at < a_year_ago and coalesce(i.revoked_at, i.expires_at) < a_year_ago
        and not exists (select 1 from public.member_invitations later where later.replaces_id = i.id and later.created_at >= a_year_ago)
      order by i.expires_at, i.id limit batch for update skip locked);
    taken := pg_catalog.cardinality(due);
    exit when taken = 0;
    -- A link that ran out without anybody reading the list still says pending.
    -- Two old kinds cannot be called expired (their own rules refuse the write)
    -- and are closed as replaced.
    update public.member_invitations i
    set token_hash = null, failure_code = null, status = case
      when i.initial_role = 'regional_rep' or (i.initial_role = 'steward' and private.member_invitation_selected_unit(i.id, i.chapter_id) is null)
        then 'superseded' else 'expired' end
    where i.id = any(due) and i.status in ('pending', 'accepting');
    update public.member_invitations i
    set normalized_email = '', full_name = 'Name removed', first_name = 'Name', initials = 'N', failure_code = null
    where i.id = any(due);
    invitations := invitations + taken;
    exit when taken < batch or pg_catalog.clock_timestamp() - started > interval '3 seconds';
  end loop;

  started := pg_catalog.clock_timestamp();
  loop
    due := array(select r.id from public.member_requests r
      where r.kind = 'invitation_suggestion' and r.invitee_name is not null and r.decided_at < a_year_ago
        and (r.status = 'declined' or (r.status = 'approved'
          and not exists (select 1 from public.member_invitations i where i.normalized_email = r.invitee_email)
          and not exists (select 1 from auth.users u where pg_catalog.lower(pg_catalog.btrim(u.email::text)) = r.invitee_email)))
      order by r.decided_at, r.id limit batch for update skip locked);
    taken := pg_catalog.cardinality(due);
    exit when taken = 0;
    perform private.clear_suggestion_notice_names(due, false);
    update public.member_requests r set invitee_name = null, invitee_email = null, note = null where r.id = any(due);
    suggestions := suggestions + taken;
    exit when taken < batch or pg_catalog.clock_timestamp() - started > interval '3 seconds';
  end loop;

  -- Documents shared at /contribute.
  started := pg_catalog.clock_timestamp();
  loop
    due := array(select c.id from public.union_document_contributions c
      where c.contact_removed_at is null
        and ((c.status = 'declined' and c.status_changed_at < ninety_days_ago) or (c.status = 'pending' and c.created_at < ninety_days_ago))
      order by c.created_at, c.id limit batch for update skip locked);
    taken := pg_catalog.cardinality(due);
    exit when taken = 0;
    update public.union_document_contributions c
    set contact_name = null, contact_role = null, contact_email = null, notify_phone = null, notify_mail_address = null,
      contact_removed_at = pg_catalog.now(), notify_details_removed_at = coalesce(c.notify_details_removed_at, pg_catalog.now())
    where c.id = any(due);
    contributions := contributions + taken;
    exit when taken < batch or pg_catalog.clock_timestamp() - started > interval '3 seconds';
  end loop;
  started := pg_catalog.clock_timestamp();
  loop
    due := array(select c.id from public.union_document_contributions c
      where (c.notify_phone is not null or c.notify_mail_address is not null)
        and ((c.status = 'digitized' and c.status_changed_at < ninety_days_ago) or c.created_at < a_year_ago)
      order by c.created_at, c.id limit batch for update skip locked);
    taken := pg_catalog.cardinality(due);
    exit when taken = 0;
    update public.union_document_contributions c
    set notify_phone = null, notify_mail_address = null, notify_details_removed_at = pg_catalog.now()
    where c.id = any(due);
    notice_contacts := notice_contacts + taken;
    exit when taken < batch or pg_catalog.clock_timestamp() - started > interval '3 seconds';
  end loop;

  -- Emails to Stewards. The mail service states received_at; the later of the two
  -- times counts, so a wrong date cannot shorten the year.
  started := pg_catalog.clock_timestamp();
  loop
    due := array(select e.id from public.steward_email_intakes e
      where e.routed_case_id is null and greatest(e.received_at, e.created_at) < a_year_ago
      order by e.created_at, e.id limit batch for update skip locked);
    taken := pg_catalog.cardinality(due);
    exit when taken = 0;
    delete from public.steward_email_intakes e where e.id = any(due);
    emails := emails + taken;
    exit when taken < batch or pg_catalog.clock_timestamp() - started > interval '3 seconds';
  end loop;

  return pg_catalog.jsonb_build_object('invitations', invitations, 'suggestions', suggestions,
    'contributionContacts', contributions, 'noticeContacts', notice_contacts, 'stewardEmails', emails);
end;
$function$;
revoke all on function private.clear_expired_contact_details() from public, anon, authenticated, service_role;
comment on function private.clear_expired_contact_details() is
  '#15601 (owner, December 23, 2026, 1A 2B 3A): removes contact details past their end date: invitations nobody accepted and declined suggestions after 1 year; phone and mailing address of a document contributor 90 days after digitizing, 1 year at the latest, and all their details 90 days after declining or without a file; steward emails no case holds after 1 year. Runs daily on union-ground-organization-retention. No API role may execute it.';

-- Daily, on the existing monitored retention job, keeping its other work.
do $retention$
declare
  job_id bigint;
  old_command text;
begin
  if pg_catalog.to_regnamespace('cron') is not null then
    select jobid, command into job_id, old_command from cron.job
     where jobname = 'union-ground-organization-retention';
    if job_id is null then raise exception 'organization retention scheduler missing' using errcode = '55000'; end if;
    if pg_catalog.strpos(old_command, 'private.clear_deleted_account_notice_names(') = 0 then
      old_command := old_command || ' select private.clear_deleted_account_notice_names(null, 20000);';
    end if;
    if pg_catalog.strpos(old_command, 'private.clear_expired_contact_details(') = 0 then
      old_command := old_command || ' select private.clear_expired_contact_details();';
    end if;
    perform cron.alter_job(job_id, command := old_command);
  end if;
end;
$retention$;

insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'member_notification_named_accounts')
  or (s.kind = 'function' and s.schema_name = 'private' and s.object_name like any (array['notify\_member(%', 'notify\_appointment\_steward(%', 'dispatch\_due\_here\_reminders(%', 'issue\_new\_member\_starter\_items(%', 'produce\_channel\_post\_alerts(%', 'clear\_deleted\_account\_identity(%', 'clear\_deleted\_account\_identity\_before\_delete(%', 'clear\_deleted\_account\_notice\_names(%', 'deleted\_account\_label(%', 'clear\_suggestion\_notice\_names(%']))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;

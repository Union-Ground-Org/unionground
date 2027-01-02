-- REQ-UNIONGROUND-NATIVE-SENIORITY-LIST-AND-BID-RESULTS-WITH-AWARD-NOTICE-20261201 (#11244).
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid = pg_catalog.to_regprocedure('private.general_notice_outbound_topic(text)'))
    is distinct from '9c821144536eed9d4d5b1f8b61396888' then
    raise exception 'unreviewed predecessor: private.general_notice_outbound_topic(text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid = pg_catalog.to_regprocedure('public.record_chapter_bid(uuid, uuid, text)'))
    is distinct from '731b4fc8950f83cfe78263bb3a369722' then
    raise exception 'unreviewed predecessor: public.record_chapter_bid(uuid, uuid, text)' using errcode = '55000';
  end if;
end;
$preflight$;

alter table public.member_notifications
  add column notice_bid_window_id uuid
    constraint member_notifications_bid_target_kind check (
      notice_bid_window_id is null or (
        kind = 'general' and copy_key is not null and copy_key in ('bid.results.posted', 'bid.results.corrected')
      )
    );

comment on column public.member_notifications.notice_bid_window_id is
  'In-app routing only. A push carries its opaque delivery identifier, resolved by the recipient-bound bid reader.';

create unique index member_notifications_one_bid_post_per_recipient
  on public.member_notifications (notice_bid_window_id, user_id)
  where kind = 'general' and copy_key = 'bid.results.posted';

insert into private.notification_copy (key, lang, title, body) values
  ('bid.results.posted', 'en', 'Bid results posted', 'Open the round to see the results.'),
  ('bid.results.posted', 'es', 'Resultados de las pujas publicados', 'Abre la ronda para ver los resultados.'),
  ('bid.results.corrected', 'en', 'Your bid award was corrected', 'Open the round to see the updated result.'),
  ('bid.results.corrected', 'es', 'Se corrigió tu adjudicación', 'Abre la ronda para ver el resultado actualizado.');

-- Keep bid notices in the existing deadlines push preference and delivery
-- pipeline. The dispatcher sends no email variant for these keys.
create or replace function private.general_notice_outbound_topic(p_key text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case p_key
    when 'governance.leadership_claim.submitted' then 'deadlines'
    when 'workflow.reminder.task' then 'tasks'
    when 'workflow.reminder.event' then 'events'
    when 'bid.results.posted' then 'deadlines'
    when 'bid.results.corrected' then 'deadlines'
  end;
$function$;

-- Serialize bid recording with posting so a committed bid cannot miss the
-- notice selection and a later bid cannot cross the posted boundary.
CREATE OR REPLACE FUNCTION public.record_chapter_bid(p_window_id uuid, p_user_id uuid, p_choice text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid(), p_user_id], array[]::uuid[]);
  perform private.member_pin_require_full_session();

declare
  target private.chapter_bid_windows%rowtype;
  clean text := pg_catalog.btrim(coalesce(p_choice, ''));
  bid_id uuid;
  prior private.chapter_bid_entries%rowtype;
  cleared boolean := false;
begin
  select * into target from private.chapter_bid_windows w where w.id = p_window_id for share;
  if not found or not private.seniority_staff_can_manage(target.chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- Open by status and by the clock: no bid before the window opens or
  -- after it closes, even if nobody has marked it awarded yet.
  if target.status <> 'open' or pg_catalog.now() < target.opens_at or pg_catalog.now() >= target.closes_at then
    raise exception 'bid window is not open' using errcode = '22023', detail = 'bid_window_closed';
  end if;
  if not (private.chapter_seniority_member_allowed(target.chapter_id, p_user_id)
    or private.member_has_chapter_role(target.chapter_id, array['steward','coordinator'])
    or private.chapter_organization_role_allowed(target.chapter_id,array['steward','coordinator'])) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user_id is null or not private.seniority_chapter_member(target.chapter_id, p_user_id) then
    raise exception 'member of this chapter required' using errcode = '22023', detail = 'seniority_member_required';
  end if;
  if pg_catalog.char_length(clean) not between 1 and 200 then
    raise exception 'choice must be between 1 and 200 characters' using errcode = '22023';
  end if;

  -- The bid as it stands, locked: an award made for another choice no longer
  -- describes this bid.
  select * into prior from private.chapter_bid_entries b
  where b.window_id = target.id and b.user_id = p_user_id
  for update;
  cleared := prior.id is not null and prior.award is not null and prior.choice is distinct from clean;

  insert into private.chapter_bid_entries as b (window_id, user_id, choice)
  values (target.id, p_user_id, clean)
  on conflict (window_id, user_id) do update set
    choice = excluded.choice,
    recorded_at = pg_catalog.now(),
    award = case when b.choice is distinct from excluded.choice then null else b.award end,
    awarded_at = case when b.choice is distinct from excluded.choice then null else b.awarded_at end,
    award_reason = case when b.choice is distinct from excluded.choice then null else b.award_reason end
  returning b.id into bid_id;
  return pg_catalog.jsonb_build_object('id', bid_id, 'awardCleared', cleared);
end;
end;
$function$;

-- Both award writers take the case-graph locks before these updates. Keeping
-- notices in the write transaction makes rejection and retries atomic.
create function private.notice_bid_award_after_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target private.chapter_bid_windows%rowtype;
  notice_key text;
  corrected_user uuid;
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  if tg_table_name = 'chapter_bid_windows' then
    target := new;
    notice_key := 'bid.results.posted';
  else
    select * into target from private.chapter_bid_windows where id = new.window_id;
    if not found or target.status <> 'awarded' then return new; end if;
    corrected_user := new.user_id;
    notice_key := 'bid.results.corrected';
  end if;

  insert into public.member_notifications
    (user_id, title, body, kind, copy_key, organization_id, source_chapter_id, notice_bid_window_id)
  select b.user_id, copy.title, copy.body, 'general', notice_key, target.organization_id, target.chapter_id, target.id
  from private.chapter_bid_entries b
  join public.member_profiles p on p.id = b.user_id
  join private.notification_copy copy on copy.key = notice_key
    and copy.lang = case when p.language = 'es' then 'es' else 'en' end
  where b.window_id = target.id
    and (corrected_user is null or b.user_id = corrected_user)
    and private.seniority_chapter_member(target.chapter_id, b.user_id)
  order by b.user_id
  on conflict (notice_bid_window_id, user_id) where kind = 'general' and copy_key = 'bid.results.posted' do nothing;
  return new;
end;
$function$;

revoke all on function private.notice_bid_award_after_update() from public, anon, authenticated, service_role;

create trigger chapter_bid_window_posted_notice
after update of status on private.chapter_bid_windows
for each row when (new.status = 'awarded' and old.status is distinct from new.status)
execute function private.notice_bid_award_after_update();

create trigger chapter_bid_entry_corrected_notice
after update of award on private.chapter_bid_entries
for each row when (old.award is distinct from new.award and new.award_corrected_at is not null)
execute function private.notice_bid_award_after_update();

-- Resolve one specific round, including old rounds outside the first window
-- page. Stable reads share one snapshot with the web readers, so their
-- visibility, ordering, and names remain authoritative.
create function public.get_member_chapter_bid_window(
  p_window_id uuid default null,
  p_bid_offset integer default null,
  p_notice_id uuid default null,
  p_delivery_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  target private.chapter_bid_windows%rowtype;
  window_id uuid := p_window_id;
  notice_id uuid := p_notice_id;
  row_offset integer;
  result jsonb;
begin
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied()
     or pg_catalog.num_nonnulls(p_window_id, p_notice_id, p_delivery_id) <> 1 then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_delivery_id is not null then
    select d.notification_id into notice_id from public.member_notification_deliveries d
    where d.id = p_delivery_id and d.channel = 'push' and d.user_id = caller;
  end if;
  if notice_id is not null then
    select n.notice_bid_window_id into window_id
    from public.member_notifications n
    where n.id = notice_id and n.user_id = caller and n.kind = 'general'
      and n.copy_key in ('bid.results.posted', 'bid.results.corrected');
  end if;

  select * into target from private.chapter_bid_windows w
  where w.id = window_id and w.organization_id = private.current_member_organization();
  if not found or not private.seniority_chapter_member(target.chapter_id, caller) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select pg_catalog.count(*)::integer into row_offset from private.chapter_bid_windows other
  where other.chapter_id = target.chapter_id
    and (other.closes_at > target.closes_at or (other.closes_at = target.closes_at and other.id < target.id));
  result := public.list_member_chapter_bid_windows(target.chapter_id, 1, row_offset)
    || pg_catalog.jsonb_build_object('chapterId', target.chapter_id, 'nextOffset', null);
  if p_bid_offset is not null then
    result := result || pg_catalog.jsonb_build_object('extraBids',
      public.list_member_chapter_bid_window_bids(target.id, p_bid_offset, 100) -> 'bids');
  end if;
  return result;
end;
$function$;

revoke all on function public.get_member_chapter_bid_window(uuid, integer, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_member_chapter_bid_window(uuid, integer, uuid, uuid) to authenticated;

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (schema_name = 'public' and kind = 'function' and object_name = 'record_chapter_bid(p_window_id uuid, p_user_id uuid, p_choice text)')
   or (schema_name = 'private' and (
  (kind = 'function' and object_name in ('general_notice_outbound_topic(p_key text)', 'notice_bid_award_after_update()', 'seniority_chapter_member(p_chapter text, p_user uuid)'))
  or (kind = 'trigger' and object_name in ('chapter_bid_window_posted_notice', 'chapter_bid_entry_corrected_notice'))
))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';

commit;

-- REQ-UNIONGROUND-PULSE-CHARTING-REMAINING-20261218 (#14614): saved website
-- Pulse boards (project decision of project decision: one board in Pulse;
-- reorder, resize and pin; My reports stays separate) and sharing a board as
-- a copy (project decision and 2A, Tue Dec 22, 2026, 9:20 PM ET).
--
-- Built on #13551 item 3a: private.pulse_layouts holds one row per person,
-- chapter and hat (plus a frozen legacy row from before hats were separate),
-- and an SQL NULL entries row on a hat is an explicit reset over the legacy
-- row. This file keeps that meaning exactly:
--
-- 1. Three nullable columns on the hat rows: board (the website board,
--    {key, pinned, size?} over measure:<measure> and saved:<chart> keys; size
--    half or wide), share_id and shared_at (pick 1A). A legacy row holds
--    neither. A person shares one hat per chapter at a time.
-- 2. When a board or share needs a hat row that does not exist yet, the row
--    takes the legacy entries (or NULL when there is no legacy row), so the
--    phone shows exactly what it showed before. A row is removed only when it
--    holds no entries, board or share and no legacy row exists; otherwise a
--    NULL entries row stays the explicit reset 3a defines.
-- 3. public.save_pulse_layout (3a's body): a phone reset with no legacy row
--    keeps a board or share on the row instead of deleting it.
--    public.get_pulse_layout (3a's body): also says whether the hat is shared.
-- 4. public.get_pulse_board and public.save_pulse_board: the board for the
--    selected chapter and hat, with the caller, organization, selected
--    chapter, hat and assured-session checks the phone layout uses. Keys are
--    the hat's explorer measures (as pulse_chart_options lists them) and the
--    caller's own built charts that pulse_layout_options still offers.
--    Unknown, removed and unauthorized keys are refused alike, and a read
--    returns only offered keys. A Regional rep reads the standard board and
--    cannot save, reset or share (R7.5A project decision).
-- 5. Pick 1A: public.share_pulse_board shares or stops sharing this hat's
--    layouts (website board and phone layout) with the chapter; only an
--    active member of the chapter shares, and only something saved.
--    public.list_shared_pulse_boards gives the chapter's shares for one
--    surface, each cut to the keys the caller's own reads offer, so the
--    sharer's built charts, another hat's cards and anything the caller may
--    not place never travel. Using a share is an ordinary save of that copy,
--    which rechecks every key, so later changes by the sharer do not follow
--    and nobody's board changes unless they choose it. A sharer shows only
--    while an active member of the chapter, by the profile name the chapter
--    already sees on posts.
-- 6. Pick 2A: card widths stay a website setting; phone entries are unchanged.
-- 7. The account export carries the board and the share mark.
--
-- Presentation state only: card keys, order, pins, widths and a share mark,
-- never figures. Rollback before use: restore the three predecessor
-- definitions and the manifest columns, then drop the seven new functions,
-- the three indexes and the three columns.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
begin
  -- #13551 item 3a: 20261221015000_pulse_layouts_per_hat.sql.
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_pulse_layout(text,text)'::regprocedure)
    is distinct from 'e226f708e8f55a14c6a5d47807ff65c5' then
    raise exception 'unreviewed predecessor: public.get_pulse_layout(text,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.save_pulse_layout(text,jsonb,text)'::regprocedure)
    is distinct from '269d7754db69e5c16a926af6180277f0' then
    raise exception 'unreviewed predecessor: public.save_pulse_layout(text,jsonb,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.account_lifecycle_export_additional_domains(uuid)'::regprocedure)
    is distinct from '3c7f90740215c74e72bc249e5b978e83' then
    raise exception 'unreviewed predecessor: private.account_lifecycle_export_additional_domains(uuid)' using errcode = '55000';
  end if;
end;
$predecessor$;

-- Same envelope as the phone entries (array, 16 KiB, unique keys), with the
-- web key forms and an optional size. Fewer entries: 4 measures and 30 charts.
create function private.pulse_board_entries_valid(p_entries jsonb)
returns boolean language plpgsql immutable security invoker set search_path = '' as $function$
declare entry jsonb; keys text[] := array[]::text[];
begin
  if pg_catalog.jsonb_typeof(p_entries) is distinct from 'array'
    or pg_catalog.octet_length(p_entries::text) > 16384 then return false; end if;
  if pg_catalog.jsonb_array_length(p_entries) > 40 then return false; end if;
  for entry in select value from pg_catalog.jsonb_array_elements(p_entries) loop
    if pg_catalog.jsonb_typeof(entry) is distinct from 'object'
      or not (entry ?& array['key','pinned'])
      or (entry - array['key','pinned','size']) <> '{}'::jsonb
      or pg_catalog.jsonb_typeof(entry->'key') is distinct from 'string'
      or (entry->>'key') !~ '^(measure:[a-z_]{1,40}|saved:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'
      or pg_catalog.jsonb_typeof(entry->'pinned') is distinct from 'boolean'
      or (entry ? 'size' and (pg_catalog.jsonb_typeof(entry->'size') is distinct from 'string'
        or (entry->>'size') not in ('half','wide')))
      or (entry->>'key') = any(keys) then return false; end if;
    keys := pg_catalog.array_append(keys,entry->>'key');
  end loop;
  return true;
end;
$function$;
revoke all on function private.pulse_board_entries_valid(jsonb) from public,anon,authenticated,service_role;

-- The website's card keys: one per explorer measure the hat may chart (as in
-- public.pulse_chart_options), then the caller's own built charts that the
-- phone registry still offers (same ownership, chapter and spec rechecks).
-- Identifiers only: never runs a figures read.
create function private.pulse_board_options(p_chapter_id text,p_hat text)
returns text[] language plpgsql volatile security definer set search_path = '' as $function$
declare keys text[] := array['measure:my_actions','measure:published_actions','measure:meeting_turnout'];
begin
  if p_hat not in ('member','regional_rep') then
    keys := pg_catalog.array_append(keys,'measure:visible_cases');
  end if;
  return keys || array(select key from pg_catalog.unnest(private.pulse_layout_options(p_chapter_id,p_hat)) with ordinality o(key,n)
    where key like 'saved:%' order by n);
end;
$function$;
revoke all on function private.pulse_board_options(text,text) from public,anon,authenticated,service_role;

alter table private.pulse_layouts
  add column board jsonb constraint pulse_layouts_board_check check (board is null or private.pulse_board_entries_valid(board)),
  add column share_id uuid,
  add column shared_at timestamptz,
  add constraint pulse_layouts_share_pair check ((share_id is null) = (shared_at is null)),
  add constraint pulse_layouts_legacy_phone_only check (hat <> 'legacy' or (board is null and share_id is null));
comment on column private.pulse_layouts.board is 'The website Pulse board for this hat ({key, pinned, size?} over measure: and saved: keys); null when the person has no web board (#14614).';
comment on column private.pulse_layouts.share_id is 'Set while this hat''s layouts are shared with the chapter as a copy others may use (#14614, project decision); viewers name the share by it, never by the owner.';
comment on column private.pulse_layouts.shared_at is 'When this hat''s layouts were shared with the chapter; null while not shared.';
create unique index pulse_layouts_share_id_key on private.pulse_layouts(share_id) where share_id is not null;
create unique index pulse_layouts_one_share_per_person on private.pulse_layouts(owner_id,chapter_id) where share_id is not null;
create index pulse_layouts_shared_in_chapter on private.pulse_layouts(chapter_id,shared_at desc) where share_id is not null;

-- The phone layout a hat shows: its own row, else the legacy row (3a).
create function private.pulse_layout_shown(p_owner uuid,p_org uuid,p_chapter_id text,p_hat text)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select l.entries from private.pulse_layouts l
    where l.owner_id = p_owner and l.organization_id = p_org and l.chapter_id = p_chapter_id
      and l.hat in (p_hat,'legacy')
    order by (l.hat = p_hat) desc limit 1
$function$;
revoke all on function private.pulse_layout_shown(uuid,uuid,text,text) from public,anon,authenticated,service_role;


-- 3a's writer; only the reset without a legacy row changes (see 3).
CREATE OR REPLACE FUNCTION public.save_pulse_layout(p_chapter_id text, p_entries jsonb DEFAULT NULL::jsonb, p_hat text DEFAULT 'member'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; keys text[];
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- #15090: Pulse is read only for a Regional rep,
  -- its layout included.
  if p_hat = 'regional_rep' then
    raise exception 'Pulse is read-only for a Regional rep. Nothing was saved.' using errcode = '42501';
  end if;
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  -- A reset without a legacy row needs no stored override. With one, keep
  -- an explicit reset so the old layout cannot reappear under this hat.
  if p_entries is null and not exists (
    select 1 from private.pulse_layouts l
    where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id and l.hat = 'legacy'
  ) then
    -- #14614: a website board or a share on this hat's row stays; the row
    -- then reads as the standard phone set, as it would without a row.
    update private.pulse_layouts l set entries = null
      where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id and l.hat = p_hat
        and (l.board is not null or l.share_id is not null);
    delete from private.pulse_layouts l
      where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id and l.hat = p_hat
        and l.board is null and l.share_id is null;
    return;
  end if;
  if p_entries is not null and not private.pulse_layout_entries_valid(p_entries) then
    raise exception 'invalid layout' using errcode = '22023';
  end if;
  keys := private.pulse_layout_options(p_chapter_id,p_hat);
  if exists (select 1 from pg_catalog.jsonb_array_elements(p_entries) e
    where not ((e->>'key') = any(keys))) then
    -- Unknown, deleted, foreign-owned and currently unauthorized keys all
    -- receive the same refusal; stored chart existence is never disclosed.
    raise exception 'layout unavailable' using errcode = '42501';
  end if;
  insert into private.pulse_layouts(owner_id,organization_id,chapter_id,hat,entries)
    values(auth.uid(),org,p_chapter_id,p_hat,p_entries)
    on conflict(owner_id,chapter_id,hat) do update set entries = excluded.entries,organization_id = excluded.organization_id;
end;
$function$;

-- 3a's reader; only the shared flag is added (see 3).
create or replace function public.get_pulse_layout(p_chapter_id text,p_hat text default 'member')
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare org uuid; keys text[]; entries jsonb; customized boolean; shared boolean;
begin
  perform private.lock_case_graph_read();
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  keys := private.pulse_layout_options(p_chapter_id,p_hat);
  select l.entries into entries from private.pulse_layouts l
    where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id
      and p_hat <> 'regional_rep' and l.hat in (p_hat,'legacy')
    order by (l.hat = p_hat) desc limit 1;
  customized := entries is not null;
  -- #14614 (owner pick 1A): whether this hat's layouts are shared with the chapter.
  shared := p_hat <> 'regional_rep' and exists (select 1 from private.pulse_layouts l
    where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id
      and l.hat = p_hat and l.share_id is not null);
  return pg_catalog.jsonb_build_object('customized',customized,'shared',shared,
    'entries',coalesce((select pg_catalog.jsonb_agg(e.value order by e.ordinality)
      from pg_catalog.jsonb_array_elements(coalesce(entries,'[]'::jsonb)) with ordinality e(value,ordinality)
      where (e.value->>'key') = any(keys)),'[]'::jsonb),
    'options',pg_catalog.to_jsonb(keys));
end;
$function$;

create function public.get_pulse_board(p_chapter_id text,p_hat text default 'member')
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare org uuid; keys text[]; board jsonb; shared boolean;
begin
  perform private.lock_case_graph_read();
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  keys := private.pulse_board_options(p_chapter_id,p_hat);
  select l.board,l.share_id is not null into board,shared from private.pulse_layouts l
    where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id
      and p_hat <> 'regional_rep' and l.hat = p_hat;
  return pg_catalog.jsonb_build_object('customized',board is not null,'shared',coalesce(shared,false),
    'entries',coalesce((select pg_catalog.jsonb_agg(e.value order by e.ordinality)
      from pg_catalog.jsonb_array_elements(coalesce(board,'[]'::jsonb)) with ordinality e(value,ordinality)
      where (e.value->>'key') = any(keys)),'[]'::jsonb),
    'options',pg_catalog.to_jsonb(keys));
end;
$function$;

create function public.save_pulse_board(p_chapter_id text,p_entries jsonb default null,p_hat text default 'member')
returns void language plpgsql security definer set search_path = '' as $function$
declare org uuid; keys text[];
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_hat = 'regional_rep' then
    raise exception 'Pulse is read-only for a Regional rep. Nothing was saved.' using errcode = '42501';
  end if;
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  if p_entries is null then
    -- Reset: the phone layout and any share of this hat stay.
    update private.pulse_layouts l set board = null
      where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id and l.hat = p_hat;
    -- Remove the row only when it holds nothing and no legacy row exists; a
    -- NULL entries row over a legacy row is 3a's explicit reset and stays.
    delete from private.pulse_layouts l
      where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id
        and l.hat <> 'legacy' and l.entries is null and l.board is null and l.share_id is null
        and not exists (select 1 from private.pulse_layouts o
          where o.owner_id = auth.uid() and o.organization_id = org and o.chapter_id = p_chapter_id and o.hat = 'legacy');
    return;
  end if;
  if not private.pulse_board_entries_valid(p_entries) then
    raise exception 'invalid layout' using errcode = '22023';
  end if;
  keys := private.pulse_board_options(p_chapter_id,p_hat);
  if exists (select 1 from pg_catalog.jsonb_array_elements(p_entries) e
    where not ((e->>'key') = any(keys))) then
    raise exception 'layout unavailable' using errcode = '42501';
  end if;
  -- A new hat row starts from the legacy entries, so the phone is unchanged.
  insert into private.pulse_layouts(owner_id,organization_id,chapter_id,hat,entries,board)
    values(auth.uid(),org,p_chapter_id,p_hat,private.pulse_layout_shown(auth.uid(),org,p_chapter_id,'legacy'),p_entries)
    on conflict(owner_id,chapter_id,hat) do update set board = excluded.board,organization_id = excluded.organization_id;
end;
$function$;

create function public.share_pulse_board(p_chapter_id text,p_shared boolean,p_hat text default 'member')
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare org uuid;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_hat = 'regional_rep' then
    raise exception 'Pulse is read-only for a Regional rep. Nothing was shared.' using errcode = '42501';
  end if;
  if p_shared is null then
    raise exception 'invalid share' using errcode = '22023';
  end if;
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  if not p_shared then
    update private.pulse_layouts l set share_id = null,shared_at = null
      where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id and l.hat = p_hat;
    -- Remove the row only when it holds nothing and no legacy row exists; a
    -- NULL entries row over a legacy row is 3a's explicit reset and stays.
    delete from private.pulse_layouts l
      where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id
        and l.hat <> 'legacy' and l.entries is null and l.board is null and l.share_id is null
        and not exists (select 1 from private.pulse_layouts o
          where o.owner_id = auth.uid() and o.organization_id = org and o.chapter_id = p_chapter_id and o.hat = 'legacy');
    return pg_catalog.jsonb_build_object('shared',false);
  end if;
  if not exists (select 1 from public.member_chapter_memberships m
    where m.user_id = auth.uid() and m.chapter_id = p_chapter_id and m.status = 'active') then
    raise exception 'Only a member of this chapter can share a board with it.' using errcode = '42501';
  end if;
  if not exists (select 1 from private.pulse_layouts l
      where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id and l.hat = p_hat and l.board is not null)
    and private.pulse_layout_shown(auth.uid(),org,p_chapter_id,p_hat) is null then
    raise exception 'Save a board before sharing it.' using errcode = '22023';
  end if;
  -- One shared hat per person and chapter: sharing this one stops the others.
  update private.pulse_layouts l set share_id = null,shared_at = null
    where l.owner_id = auth.uid() and l.chapter_id = p_chapter_id and l.hat <> p_hat and l.share_id is not null;
  -- Remove the row only when it holds nothing and no legacy row exists; a
  -- NULL entries row over a legacy row is 3a's explicit reset and stays.
  delete from private.pulse_layouts l
    where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id
      and l.hat <> 'legacy' and l.entries is null and l.board is null and l.share_id is null
      and not exists (select 1 from private.pulse_layouts o
        where o.owner_id = auth.uid() and o.organization_id = org and o.chapter_id = p_chapter_id and o.hat = 'legacy');
  insert into private.pulse_layouts(owner_id,organization_id,chapter_id,hat,entries,share_id,shared_at)
    values(auth.uid(),org,p_chapter_id,p_hat,private.pulse_layout_shown(auth.uid(),org,p_chapter_id,'legacy'),
      pg_catalog.gen_random_uuid(),pg_catalog.now())
    on conflict(owner_id,chapter_id,hat) do update
      set share_id = coalesce(private.pulse_layouts.share_id,excluded.share_id),
        shared_at = coalesce(private.pulse_layouts.shared_at,excluded.shared_at),
        organization_id = excluded.organization_id;
  return pg_catalog.jsonb_build_object('shared',true);
end;
$function$;

create function public.list_shared_pulse_boards(p_chapter_id text,p_surface text,p_hat text default 'member')
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare org uuid; keys text[]; result jsonb;
begin
  perform private.lock_case_graph_read();
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_surface is null or p_surface not in ('web','phone') then
    raise exception 'invalid surface' using errcode = '22023';
  end if;
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  keys := case when p_surface = 'web' then private.pulse_board_options(p_chapter_id,p_hat)
    else private.pulse_layout_options(p_chapter_id,p_hat) end;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('share',s.share_id,'name',s.name,'entries',s.entries)
      order by s.shared_at desc,s.share_id),'[]'::jsonb)
    into result
    from (
      select l.share_id,l.shared_at,nullif(pg_catalog.btrim(p.full_name),'') as name,copy.entries
      from private.pulse_layouts l
      left join public.member_profiles p on p.id = l.owner_id
      cross join lateral (
        select pg_catalog.jsonb_agg(e.value order by e.ordinality) as entries
        from pg_catalog.jsonb_array_elements(coalesce(case when p_surface = 'web' then l.board else l.entries end,'[]'::jsonb))
          with ordinality e(value,ordinality)
        where (e.value->>'key') = any(keys)
      ) copy
      where l.organization_id = org and l.chapter_id = p_chapter_id and l.share_id is not null
        and l.owner_id <> auth.uid() and copy.entries is not null
        and exists (select 1 from public.member_chapter_memberships m
          where m.user_id = l.owner_id and m.chapter_id = p_chapter_id and m.status = 'active')
      order by l.shared_at desc,l.share_id
      limit 20
    ) s;
  return result;
end;
$function$;

revoke all on function public.get_pulse_board(text,text) from public,anon,authenticated,service_role;
revoke all on function public.save_pulse_board(text,jsonb,text) from public,anon,authenticated,service_role;
revoke all on function public.share_pulse_board(text,boolean,text) from public,anon,authenticated,service_role;
revoke all on function public.list_shared_pulse_boards(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.get_pulse_board(text,text) to authenticated;
grant execute on function public.save_pulse_board(text,jsonb,text) to authenticated;
grant execute on function public.share_pulse_board(text,boolean,text) to authenticated;
grant execute on function public.list_shared_pulse_boards(text,text,text) to authenticated;

update private.account_lifecycle_manifest
  set export_columns = array['owner_id','organization_id','chapter_id','hat','entries','board','share_id','shared_at']::text[],
      note = 'Caller-owned Pulse layouts by chapter and hat, including legacy layouts and explicit resets, and each hat''s website board and whether it is shared with the chapter. Account deletion cascades.',
      reviewed_at = date '2026-12-22'
  where schema_name = 'private' and table_name = 'pulse_layouts' and user_column = 'owner_id';

CREATE OR REPLACE FUNCTION private.account_lifecycle_export_additional_domains(p_caller uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'pulse_layouts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('owner_id',l.owner_id,'organization_id',l.organization_id,'chapter_id',l.chapter_id,'hat',l.hat,'entries',l.entries,'board',l.board,'share_id',l.share_id,'shared_at',l.shared_at) order by l.chapter_id,l.hat) from private.pulse_layouts l where l.owner_id=p_caller),'[]'::jsonb),
    'pulse_saved_charts', private.account_lifecycle_export_pulse_saved_charts(p_caller), 'chapter_bid_entries', private.account_lifecycle_export_chapter_bid_entries(p_caller), 'chapter_seniority_entries', private.account_lifecycle_export_chapter_seniority_entries(p_caller), 'chapter_channel_poll_votes', private.account_lifecycle_export_chapter_channel_poll_votes(p_caller), 'chapter_space_notification_settings', private.account_lifecycle_export_chapter_space_notification_settings(p_caller), 'chapter_task_watchers', private.account_lifecycle_export_chapter_task_watchers(p_caller), 'chapter_thread_posts', private.account_lifecycle_export_chapter_thread_posts(p_caller), 'chapter_threads', private.account_lifecycle_export_chapter_threads(p_caller), 'compass_message_briefings', private.account_lifecycle_export_compass_message_briefings(p_caller), 'compass_workspace_preferences', private.account_lifecycle_export_compass_workspace_preferences(p_caller), 'member_ballot_votes', private.account_lifecycle_export_member_ballot_votes(p_caller), 'member_broadcast_receipts', private.account_lifecycle_export_member_broadcast_receipts(p_caller), 'member_chapter_memberships', private.account_lifecycle_export_member_chapter_memberships(p_caller), 'member_emergency_checklists', private.account_lifecycle_export_member_emergency_checklists(p_caller), 'member_event_contact_links', private.account_lifecycle_export_member_event_contact_links(p_caller), 'member_event_contact_opt_ins', private.account_lifecycle_export_member_event_contact_opt_ins(p_caller), 'member_message_reactions', private.account_lifecycle_export_member_message_reactions(p_caller), 'member_message_reminders', private.account_lifecycle_export_member_message_reminders(p_caller), 'member_message_resources', private.account_lifecycle_export_member_message_resources(p_caller), 'member_profile_details', private.account_lifecycle_export_member_profile_details(p_caller), 'member_qa_votes', private.account_lifecycle_export_member_qa_votes(p_caller), 'member_report_preferences', private.account_lifecycle_export_member_report_preferences(p_caller), 'member_reward_tier_attainment', private.account_lifecycle_export_member_reward_tier_attainment(p_caller), 'member_saved_messages', private.account_lifecycle_export_member_saved_messages(p_caller), 'member_weekly_question_promotions', private.account_lifecycle_export_member_weekly_question_promotions(p_caller), 'member_weekly_question_supports', private.account_lifecycle_export_member_weekly_question_supports(p_caller), 'member_weekly_questions', private.account_lifecycle_export_member_weekly_questions(p_caller), 'organization_engagement_events', private.account_lifecycle_export_organization_engagement_events(p_caller), 'organization_live_poll_votes', private.account_lifecycle_export_organization_live_poll_votes(p_caller), 'organization_memberships', private.account_lifecycle_export_organization_memberships(p_caller), 'organization_pulse_events', private.account_lifecycle_export_organization_pulse_events(p_caller), 'steward_contact_preferences', private.account_lifecycle_export_steward_contact_preferences(p_caller), 'steward_private_reminders', private.account_lifecycle_export_steward_private_reminders(p_caller), 'compass_training_member_consents', private.account_lifecycle_export_compass_training_member_consents(p_caller), 'compass_training_samples', private.account_lifecycle_export_compass_training_samples(p_caller)
  ) || pg_catalog.jsonb_build_object(
    'chapter_unit_members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'unit_id',m.unit_id) order by m.chapter_id,m.unit_id) from private.chapter_unit_members m where m.user_id=p_caller),'[]'::jsonb),
    'chapter_committee_members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'committee_id',m.committee_id) order by m.chapter_id,m.committee_id) from private.chapter_committee_members m where m.user_id=p_caller),'[]'::jsonb),
    'organization_steward_unit_assignments',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('organization_id',m.organization_id,'user_id',m.user_id,'role',m.role,'chapter_id',m.chapter_id,'unit_id',m.unit_id,'legacy_chapter_coverage',m.legacy_chapter_coverage) order by m.chapter_id) from private.organization_steward_unit_assignments m where m.user_id=p_caller),'[]'::jsonb),
    'chapter_role_scopes',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'role',m.role,'unit_id',m.unit_id,'committee_id',m.committee_id,'legacy_chapter_coverage',m.legacy_chapter_coverage) order by m.chapter_id,m.role) from private.chapter_role_scopes m where m.user_id=p_caller),'[]'::jsonb)
  ) || jsonb_build_object('chapter_financial_requests',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'organization_id',r.organization_id,'chapter_id',r.chapter_id,'subject_id',r.subject_id,'kind',r.kind,'title',r.title,'description',r.description,'amount',r.amount,'currency',r.currency,'status',r.status,'decision_note',r.decision_note,'revision',r.revision,'created_at',r.created_at,'decided_at',r.decided_at) order by r.created_at,r.id) from private.chapter_financial_requests r where r.subject_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('member_referral_payouts_waiting', private.account_lifecycle_export_member_referral_payouts_waiting(p_caller))
  || pg_catalog.jsonb_build_object('member_message_archive_states', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('message_id',s.message_id,'state',s.state,'changed_at',s.changed_at) order by s.message_id) from private.member_message_archive_states s where s.viewer_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('app_feedback', private.account_lifecycle_export_app_feedback(p_caller))
  || pg_catalog.jsonb_build_object('member_kit_slot_choices', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('slot_id',c.slot_id,'version_id',c.version_id,'updated_at',c.updated_at) order by c.slot_id) from private.member_kit_slot_choices c where c.user_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('coordinator_people_current',private.account_lifecycle_export_coordinator_people_current(p_caller),'coordinator_people_history',private.account_lifecycle_export_coordinator_people_history(p_caller))
  || pg_catalog.jsonb_build_object('member_message_drafts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('place_kind',d.place_kind,'place_id',d.place_id,'organization_id',d.organization_id,'body',d.body,'created_at',d.created_at,'updated_at',d.updated_at) order by d.organization_id,d.place_kind,d.place_id) from private.member_message_drafts d where d.owner_id=p_caller and d.updated_at > pg_catalog.now() - interval '720 hours'),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('weekly_response', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('period_id',r.period_id,'workload',r.workload,'safety',r.safety) order by r.period_id) from private.weekly_response r join private.weekly_period p on p.id=r.period_id where r.author_id=p_caller and r.workload is not null and p.closes + interval '720 hours' > pg_catalog.statement_timestamp()),'[]'::jsonb))
  || pg_catalog.jsonb_build_object(
    'member_evidence_log_entries', private.account_lifecycle_export_member_evidence_log_entries(p_caller),
    'member_evidence_log_files', private.account_lifecycle_export_member_evidence_log_files(p_caller)
  )
  || pg_catalog.jsonb_build_object('case_filing_states', private.account_lifecycle_export_case_filing_states(p_caller))
  || pg_catalog.jsonb_build_object('platform_work_sessions', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',s.id,'entered_as',s.entered_as,'work_day',s.work_day,'started_at',s.started_at,'ended_at',s.ended_at,'typed_minutes',s.typed_minutes,'note',s.note) order by s.work_day,s.started_at,s.id) from private.platform_work_sessions s where s.user_id=p_caller and s.removed_at is null),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('steward_action_plans', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', p.id, 'organization_id', p.organization_id, 'chapter_id', p.chapter_id,
      'title', p.title, 'answers', p.answers, 'updated_at', p.updated_at
    ) order by p.updated_at, p.id)
    from private.steward_action_plans p where p.author_id = p_caller
  ), '[]'::jsonb))
  -- #14450: the caller's own photos, ordered by organization and chapter.
  || pg_catalog.jsonb_build_object('chapter_profile_photos', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'organization_id', p.organization_id, 'chapter_id', p.chapter_id,
      'pixels', replace(pg_catalog.encode(p.pixels, 'base64'), chr(10), '')
    ) order by p.organization_id, p.chapter_id)
    from private.chapter_profile_photos p where p.user_id = p_caller
  ), '[]'::jsonb))
  -- #14666 (owner answer 10A): each staff-only workplace issue that names the
  -- caller, with its title, date raised and status only.
  || pg_catalog.jsonb_build_object('chapter_workplace_issue_members', private.account_lifecycle_export_workplace_issues(p_caller))
  || pg_catalog.jsonb_build_object(
    'member_capacity_commitments', private.account_lifecycle_export_member_capacity_commitments(p_caller), 'member_learning_assignments', private.account_lifecycle_export_member_learning_assignments(p_caller), 'member_membership_periods', private.account_lifecycle_export_member_membership_periods(p_caller), 'member_onboarding_steps', private.account_lifecycle_export_member_onboarding_steps(p_caller), 'member_participation_completions', private.account_lifecycle_export_member_participation_completions(p_caller), 'member_participation_events', private.account_lifecycle_export_member_participation_events(p_caller), 'member_recognition_events', private.account_lifecycle_export_member_recognition_events(p_caller)
  );
$function$;
revoke all on function private.account_lifecycle_export_additional_domains(uuid) from public,anon,authenticated,service_role;

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'private'
  and s.object_name = 'account_lifecycle_export_additional_domains(p_caller uuid)'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;
commit;

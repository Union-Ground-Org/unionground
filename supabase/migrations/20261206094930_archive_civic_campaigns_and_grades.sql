-- #12411 (REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204), civic line,
-- first slice: an officer's "Delete" of a civic campaign or an official's grade
-- keeps the row as archived instead of removing it. The web and phone officer
-- desks delete straight through the table, and older phone builds keep doing so,
-- so the delete itself becomes the archive: a signed-in caller's delete that the
-- officer delete policy admits sets archived_at and removes nothing. A delete
-- with no signed-in user (service maintenance, seed reloads) still removes rows.
--
-- Archived rows leave every client read at once, because every civic view runs
-- as the caller (security_invoker) and the read policies now require
-- archived_at is null: member campaign lists, letters (the insert policy reads
-- campaigns through the same policy), grades, alignment and Compass, which only
-- reads an active campaign. Officers list them through
-- list_archived_civic_items and put them back through restore_civic_item,
-- which rechecks the officer's rights. An archived campaign becomes a draft and
-- an archived grade becomes unpublished, so a restore publishes, notifies and
-- sends nothing. A campaign with member letters is still refused (23503) by
-- civic_campaign_keep_letters, which fires first; the officer closes it instead.
-- Outbound member letters have no delete control, so they are not part of this.
begin;

set local lock_timeout = '5s';

-- The letter-keeping refusal must keep firing before the archive trigger.
do $review$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.civic_campaign_keep_letters()'::regprocedure))
    is distinct from '037cdaba483a73c46d2d88f1950797ed' then
    raise exception 'unreviewed predecessor: private.civic_campaign_keep_letters()' using errcode = '55000';
  end if;
end;
$review$;

alter table public.civic_campaigns add column archived_at timestamptz;
alter table public.civic_official_ratings add column archived_at timestamptz;

create index civic_campaigns_archive_page_idx
  on public.civic_campaigns (org_id, archived_at desc, id desc)
  where archived_at is not null;
create index civic_official_ratings_archive_page_idx
  on public.civic_official_ratings (org_id, archived_at desc, id desc)
  where archived_at is not null;

-- One current grade per official and cycle; archived grades do not block a new
-- one. The index keeps the constraint's name, which the web maps to "already
-- has a grade for that election cycle".
alter table public.civic_official_ratings
  drop constraint civic_official_ratings_org_id_official_key_cycle_key;
create unique index civic_official_ratings_org_id_official_key_cycle_key
  on public.civic_official_ratings (org_id, official_key, cycle)
  where archived_at is null;

-- Client reads and writes see only current rows.
alter policy civic_campaigns_read on public.civic_campaigns
  using (archived_at is null
    and ((status <> 'draft' and public.civic_is_org_member(org_id)) or public.civic_is_org_officer(org_id)));
alter policy civic_campaigns_officer_insert on public.civic_campaigns
  with check (archived_at is null and public.civic_is_org_officer(org_id));
alter policy civic_campaigns_officer_update on public.civic_campaigns
  using (archived_at is null and public.civic_is_org_officer(org_id))
  with check (archived_at is null and public.civic_is_org_officer(org_id));
alter policy civic_campaigns_officer_delete on public.civic_campaigns
  using (archived_at is null and public.civic_is_org_officer(org_id));

alter policy civic_official_ratings_read on public.civic_official_ratings
  using (archived_at is null
    and ((published and public.civic_is_org_member(org_id)) or public.civic_is_org_officer(org_id)));
alter policy civic_official_ratings_officer_insert on public.civic_official_ratings
  with check (archived_at is null and public.civic_is_org_officer(org_id));
alter policy civic_official_ratings_officer_update on public.civic_official_ratings
  using (archived_at is null and public.civic_is_org_officer(org_id))
  with check (archived_at is null and public.civic_is_org_officer(org_id));
alter policy civic_official_ratings_officer_delete on public.civic_official_ratings
  using (archived_at is null and public.civic_is_org_officer(org_id));

comment on policy civic_campaigns_read on public.civic_campaigns is
  '#12411: members read their own chapter''s published campaigns and officers of the chapter read all of its campaigns, archived ones excepted; officers list archived campaigns through list_archived_civic_items.';
comment on policy civic_campaigns_officer_insert on public.civic_campaigns is
  '#12411: only officers of the chapter create its campaigns, never already archived.';
comment on policy civic_campaigns_officer_update on public.civic_campaigns is
  '#12411: only officers of the chapter edit its current campaigns; archiving goes through the delete and restoring through restore_civic_item, never a direct update.';
comment on policy civic_campaigns_officer_delete on public.civic_campaigns is
  '#12411: only officers of the chapter delete its current campaigns; a signed-in delete archives the row (z90_civic_archive_instead_of_delete) after civic_campaign_keep_letters refuses one with member letters.';
comment on policy civic_official_ratings_read on public.civic_official_ratings is
  '#12411: members see their chapter''s published grades and officers all of its grades, archived ones excepted; officers list archived grades through list_archived_civic_items.';
comment on policy civic_official_ratings_officer_insert on public.civic_official_ratings is
  '#12411: only officers of the chapter grade officials for it, never already archived.';
comment on policy civic_official_ratings_officer_update on public.civic_official_ratings is
  '#12411: only officers of the chapter edit its current grades; archiving goes through the delete and restoring through restore_civic_item, never a direct update.';
comment on policy civic_official_ratings_officer_delete on public.civic_official_ratings is
  '#12411: only officers of the chapter delete its current grades; a signed-in delete archives the row (z90_civic_archive_instead_of_delete).';

-- The delete policy has already admitted the row (an officer of its chapter,
-- MFA). A signed-in delete archives it and skips the removal.
create function private.civic_archive_instead_of_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.uid()) is null then
    return old;
  end if;
  perform private.member_pin_require_full_session();
  if tg_table_name = 'civic_campaigns' then
    update public.civic_campaigns
    set archived_at = pg_catalog.now(), status = 'draft', updated_at = pg_catalog.now()
    where id = old.id and archived_at is null;
  elsif tg_table_name = 'civic_official_ratings' then
    update public.civic_official_ratings
    set archived_at = pg_catalog.now(), published = false, updated_at = pg_catalog.now()
    where id = old.id and archived_at is null;
  else
    raise exception 'civic archive trigger on an unexpected table' using errcode = '55000';
  end if;
  return null;
end;
$function$;
revoke all on function private.civic_archive_instead_of_delete() from public, anon, authenticated, service_role;

-- z90 sorts after civic_campaign_keep_letters, so a campaign with letters is
-- still refused before anything is archived.
create trigger z90_civic_archive_instead_of_delete
before delete on public.civic_campaigns
for each row execute function private.civic_archive_instead_of_delete();
create trigger z90_civic_archive_instead_of_delete
before delete on public.civic_official_ratings
for each row execute function private.civic_archive_instead_of_delete();

-- The account-lifecycle trigger review follows the new archive trigger on both
-- tables and every function it reaches (identity deletion still only clears
-- created_by and rated_by; the trigger archives only a signed-in delete).
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select surface.kind,surface.schema_name,surface.table_name,surface.object_name,surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where (surface.kind = 'trigger' and surface.schema_name = 'public'
        and surface.table_name in ('civic_campaigns', 'civic_official_ratings')
        and surface.object_name = 'z90_civic_archive_instead_of_delete')
   or (surface.kind = 'function' and surface.schema_name = 'private'
        and surface.object_name = 'civic_archive_instead_of_delete()')
on conflict(kind,schema_name,table_name,object_name)
do update set definition_hash=excluded.definition_hash;

-- An officer of the chapter puts an archived campaign (as a draft) or grade
-- (unpublished) back. Nothing is published, sent or notified.
create function public.restore_civic_item(p_kind text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target_org text;
  target_official text;
  target_cycle text;
begin
  perform private.member_pin_require_full_session();
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  if p_kind = 'campaign' then
    select c.org_id into target_org
    from public.civic_campaigns c
    where c.id = p_id and c.archived_at is not null
    for update;
  elsif p_kind = 'rating' then
    select r.org_id, r.official_key, r.cycle into target_org, target_official, target_cycle
    from public.civic_official_ratings r
    where r.id = p_id and r.archived_at is not null
    for update;
  else
    raise exception 'unknown civic archive kind' using errcode = '22023';
  end if;
  if target_org is null or not coalesce(public.civic_is_org_officer(target_org), false) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  if p_kind = 'campaign' then
    update public.civic_campaigns set archived_at = null, updated_at = pg_catalog.now() where id = p_id;
  else
    if exists (
      select 1 from public.civic_official_ratings r
      where r.org_id = target_org and r.official_key = target_official and r.cycle = target_cycle
        and r.archived_at is null
    ) then
      raise exception 'civic_grade_exists: this official already has a grade for that election cycle'
        using errcode = '23505', detail = 'civic_grade_exists';
    end if;
    update public.civic_official_ratings set archived_at = null, updated_at = pg_catalog.now() where id = p_id;
  end if;
  return pg_catalog.jsonb_build_object('restored', true, 'kind', p_kind, 'id', p_id);
end;
$function$;

-- One chapter's archived campaigns or grades, newest first, a bounded page at a
-- time, for that chapter's officers.
create function public.list_archived_civic_items(
  p_org text,
  p_kind text,
  p_after_archived_at timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  cap integer := greatest(1, least(coalesce(p_limit, 50), 200));
  result jsonb;
begin
  perform private.member_pin_require_full_session();
  if not coalesce(private.mfa_satisfied(), false) or not coalesce(public.civic_is_org_officer(p_org), false) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  if (p_after_archived_at is null) <> (p_after_id is null) then
    raise exception 'invalid cursor' using errcode = '22023';
  end if;
  if p_kind = 'campaign' then
    with page as materialized (
      select c.id, c.title, c.topic, c.archived_at
      from public.civic_campaigns c
      where c.org_id = p_org and c.archived_at is not null
        and (p_after_archived_at is null or (c.archived_at, c.id) < (p_after_archived_at, p_after_id))
      order by c.archived_at desc, c.id desc
      limit cap + 1
    )
    select pg_catalog.jsonb_build_object(
      'items', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', p.id, 'title', p.title, 'topic', p.topic, 'archivedAt', p.archived_at
        ) order by p.archived_at desc, p.id desc)
        from (select * from page order by archived_at desc, id desc limit cap) p
      ), '[]'::jsonb),
      'nextCursor', case when (select pg_catalog.count(*) from page) > cap then (
        select pg_catalog.jsonb_build_object('afterArchivedAt', p.archived_at, 'afterId', p.id)
        from page p order by p.archived_at desc, p.id desc offset cap - 1 limit 1
      ) end
    ) into result;
  elsif p_kind = 'rating' then
    with page as materialized (
      select r.id, r.official_name, r.office, r.cycle, r.grade, r.endorsed, r.archived_at,
        exists (
          select 1 from public.civic_official_ratings current_rating
          where current_rating.org_id = r.org_id and current_rating.official_key = r.official_key
            and current_rating.cycle = r.cycle and current_rating.archived_at is null
        ) as grade_in_use
      from public.civic_official_ratings r
      where r.org_id = p_org and r.archived_at is not null
        and (p_after_archived_at is null or (r.archived_at, r.id) < (p_after_archived_at, p_after_id))
      order by r.archived_at desc, r.id desc
      limit cap + 1
    )
    select pg_catalog.jsonb_build_object(
      'items', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', p.id, 'officialName', p.official_name, 'office', p.office, 'cycle', p.cycle,
          'grade', p.grade, 'endorsed', p.endorsed, 'archivedAt', p.archived_at, 'gradeInUse', p.grade_in_use
        ) order by p.archived_at desc, p.id desc)
        from (select * from page order by archived_at desc, id desc limit cap) p
      ), '[]'::jsonb),
      'nextCursor', case when (select pg_catalog.count(*) from page) > cap then (
        select pg_catalog.jsonb_build_object('afterArchivedAt', p.archived_at, 'afterId', p.id)
        from page p order by p.archived_at desc, p.id desc offset cap - 1 limit 1
      ) end
    ) into result;
  else
    raise exception 'unknown civic archive kind' using errcode = '22023';
  end if;
  return result;
end;
$function$;

revoke all on function public.restore_civic_item(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.list_archived_civic_items(text, text, timestamptz, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.restore_civic_item(text, uuid) to authenticated;
grant execute on function public.list_archived_civic_items(text, text, timestamptz, uuid, integer) to authenticated;

commit;

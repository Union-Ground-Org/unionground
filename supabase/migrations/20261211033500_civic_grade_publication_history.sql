-- #13851. Publication reasons and server-owned published grade history.
-- Keep earlier published assessments inside the existing chapter-owned row.
-- Its existing RLS, archive and lifecycle disposition also protect history.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.civic_official_ratings
  add column published_history jsonb not null default '[]'::jsonb,
  add column published_at timestamptz;

-- The last saved date is all that exists for grades published before this
-- change. Do not invent their original publication time or a missing reason.
update public.civic_official_ratings set published_at = updated_at where published;

create function private.civic_keep_published_grade_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  publication_changed boolean;
  reason_text text;
begin
  if tg_op = 'INSERT' then
    if new.published_history is distinct from '[]'::jsonb or new.published_at is not null then
      raise exception 'civic_rating_history_is_server_owned' using errcode = '42501';
    end if;
    publication_changed := new.published;
  else
    if new.published_history is distinct from old.published_history
       or new.published_at is distinct from old.published_at then
      raise exception 'civic_rating_history_is_server_owned' using errcode = '42501';
    end if;
    -- Once it has been published, history cannot be moved to a different
    -- chapter, official or cycle. A new cycle is a new rating, as in the UI.
    if (old.published or old.published_history <> '[]'::jsonb)
       and (new.org_id, new.official_key, new.cycle) is distinct from
           (old.org_id, old.official_key, old.cycle) then
      raise exception 'civic_rating_history_is_server_owned' using errcode = '42501';
    end if;
    publication_changed := (new.published, new.grade, new.rationale, new.endorsed)
      is distinct from (old.published, old.grade, old.rationale, old.endorsed);
  end if;

  -- Publication/archive writes for one assessment share a lock. In particular,
  -- an INSERT waiting for a concurrent archive must read that committed trail
  -- before it can claim the newly free partial-unique key.
  if tg_op = 'INSERT' or publication_changed then
    if (select auth.uid()) is not null then
      perform private.member_pin_require_full_session();
      if not public.civic_is_org_officer(new.org_id) then
        raise exception 'civic rating publication requires its chapter officer' using errcode = '42501';
      end if;
    elsif coalesce(pg_catalog.current_setting('role', true), 'none')
        not in ('none', 'postgres', 'service_role', 'supabase_admin') then
      raise exception 'civic rating publication requires authentication' using errcode = '42501';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'civic_grade_history:' || pg_catalog.jsonb_build_array(new.org_id, new.official_key, new.cycle)::text, 0));
  end if;

  -- Archived rows are intentionally hidden by RLS, even from officers. This
  -- private, non-callable definer trigger reads only this exact assessment,
  -- after the officer/MFA guard above. Carry its prior publications into a
  -- replacement, and merge again on publication so restoring an older row or
  -- moving an unpublished draft cannot bypass a later archived assessment.
  if tg_op = 'INSERT' or (new.published and publication_changed) then
    select coalesce(pg_catalog.jsonb_agg(snapshot.value order by
      (snapshot.value ->> 'published_at')::timestamptz, snapshot.value::text), '[]'::jsonb)
      into new.published_history
    from (
      select distinct prior.value
      from (
        select entry.value
        from public.civic_official_ratings archived
        cross join lateral pg_catalog.jsonb_array_elements(archived.published_history
          || case when archived.published then pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_build_object('grade', archived.grade, 'rationale', archived.rationale,
              'published_at', coalesce(archived.published_at, archived.updated_at))) else '[]'::jsonb end) entry
        where archived.org_id = new.org_id and archived.official_key = new.official_key
          and archived.cycle = new.cycle and archived.archived_at is not null
          and archived.id is distinct from new.id
        union all
        select entry.value from pg_catalog.jsonb_array_elements(new.published_history) entry
      ) prior
    ) snapshot;
  end if;

  -- Match JavaScript trim(), including nonbreaking spaces and the other
  -- Unicode whitespace a pasted reason can contain. This guards SQL/API
  -- writes as well as both clients. Legacy published rows are not rewritten:
  -- an unchanged row still permits lifecycle attribution maintenance, while
  -- its next publication/content edit must supply a reason.
  if new.published and publication_changed then
    reason_text := pg_catalog.btrim(coalesce(new.rationale, ''), ' '
      || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(11) || pg_catalog.chr(12) || pg_catalog.chr(13) || pg_catalog.chr(160) || pg_catalog.chr(5760) || pg_catalog.chr(8192) || pg_catalog.chr(8193) || pg_catalog.chr(8194) || pg_catalog.chr(8195) || pg_catalog.chr(8196) || pg_catalog.chr(8197) || pg_catalog.chr(8198) || pg_catalog.chr(8199) || pg_catalog.chr(8200) || pg_catalog.chr(8201) || pg_catalog.chr(8202) || pg_catalog.chr(8232) || pg_catalog.chr(8233) || pg_catalog.chr(8239) || pg_catalog.chr(8287) || pg_catalog.chr(12288) || pg_catalog.chr(65279));
    if reason_text = '' then
      raise exception 'civic_rating_reason_required' using errcode = '23514';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    if old.published and publication_changed then
      new.published_history := old.published_history || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('grade', old.grade, 'rationale', old.rationale,
          'published_at', coalesce(old.published_at, old.updated_at)));
    end if;
  end if;
  if new.published and publication_changed then
    new.published_at := pg_catalog.clock_timestamp();
  end if;
  return new;
end;
$function$;
revoke all on function private.civic_keep_published_grade_history() from public, anon, authenticated, service_role;

create trigger civic_keep_published_grade_history
before insert or update on public.civic_official_ratings
for each row execute function private.civic_keep_published_grade_history();

-- Append fields without replacing the original view's columns or grants.
-- Caller permissions and the ratings table's existing chapter RLS still apply.
create or replace view public.civic_member_official_ratings
with (security_invoker = on) as
select mo.user_id,
       r.org_id,
       mo.official_key,
       mo.full_name,
       mo.office,
       mo.party,
       mo.term_end,
       mo.level_rank,
       r.cycle,
       r.grade,
       r.endorsed,
       r.rationale,
       a.votes_with_union,
       a.votes_against_union,
       a.votes_missed,
       a.alignment_pct,
       r.published_history,
       r.published_at
from public.civic_member_officials_keyed mo
join public.civic_official_ratings r
       on r.official_key = mo.official_key and r.published
left join public.civic_official_alignment a
       on a.org_id = r.org_id and a.official_key = mo.official_key;

create or replace function private.civic_member_export(p_caller uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Same transaction entry as private.member_data_export_without_peer_contact:
  -- the case-graph gate first (re-entrant inside the exporter), then reads.
  perform private.lock_case_graph(array[p_caller], array[]::uuid[]);
  return pg_catalog.jsonb_build_object(
    'address', (
      select pg_catalog.jsonb_build_object(
        'fullName', address.full_name,
        'line1', address.line1,
        'line2', address.line2,
        'city', address.city,
        'state', address.state,
        'postalCode', address.postal_code,
        'consentVersion', address.consent_version,
        'consentedAt', address.consented_at,
        'lookupStatus', address.civic_lookup_status,
        'placesCheckedAt', address.places_checked_at,
        'updatedAt', address.updated_at)
      from public.civic_member_addresses address
      where address.user_id = p_caller),
    'districts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'ocdId', link.ocd_id,
        'mapVersion', link.map_version,
        'resolvedAt', link.resolved_at) order by link.ocd_id)
      from public.civic_user_districts link
      where link.user_id = p_caller), '[]'::jsonb),
    'quarantine', (
      select pg_catalog.jsonb_build_object(
        'reason', held.reason,
        'quarantinedAt', held.quarantined_at)
      from public.civic_quarantine held
      where held.user_id = p_caller),
    'places', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'geoid', user_place.geoid,
        'kind', place.kind,
        'name', place.name,
        'state', place.state,
        'resolvedAt', user_place.resolved_at) order by user_place.geoid)
      from public.civic_user_places user_place
      join public.civic_places place on place.geoid = user_place.geoid
      where user_place.user_id = p_caller), '[]'::jsonb),
    'messages', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', message.id,
        'campaignId', message.campaign_id,
        'campaignTitle', campaign.title,
        'officialName', message.official_name,
        'office', message.office,
        'channel', message.channel,
        'status', message.status,
        'subject', message.subject,
        'body', message.body,
        'draftedAt', message.drafted_at,
        'sentAt', message.sent_at) order by message.drafted_at, message.id)
      from public.civic_member_messages message
      join public.civic_campaigns campaign on campaign.id = message.campaign_id
      where message.user_id = p_caller), '[]'::jsonb),
    'localReports', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', report.id,
        'jurisdictionId', report.jurisdiction_id,
        'officialId', report.official_id,
        'note', report.note,
        'status', report.status,
        'createdAt', report.created_at,
        'resolvedAt', report.resolved_at) order by report.created_at, report.id)
      from public.civic_local_flags report
      where report.user_id = p_caller), '[]'::jsonb),
    'ratingsAuthored', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', rating.id,
        'chapterId', rating.org_id,
        'officialName', rating.official_name,
        'office', rating.office,
        'cycle', rating.cycle,
        'grade', rating.grade,
        'endorsed', rating.endorsed,
        'rationale', rating.rationale,
        'published', rating.published,
        'publishedAt', rating.published_at,
        'publishedHistory', rating.published_history,
        'createdAt', rating.created_at,
        'updatedAt', rating.updated_at) order by rating.created_at, rating.id)
      from public.civic_official_ratings rating
      where rating.rated_by = p_caller), '[]'::jsonb)
  );
end;
$function$;
revoke all on function private.civic_member_export(uuid) from public, anon, authenticated, service_role;

-- This trigger permits account-attribution updates without adding a revision;
-- deleting an account still leaves the chapter's published assessments intact.
-- The new officer-check dependency only reads authorization state; it adds no
-- lifecycle mutation or grant and is now reachable through this trigger.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where (surface.kind = 'trigger' and surface.schema_name = 'public'
       and surface.table_name = 'civic_official_ratings'
       and surface.object_name = 'civic_keep_published_grade_history')
   or (surface.kind = 'function' and surface.schema_name = 'private'
       and surface.object_name = 'civic_keep_published_grade_history()')
   or (surface.kind = 'function' and surface.schema_name = 'public'
       and surface.object_name = 'civic_is_org_officer(p_org text)')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;

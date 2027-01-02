-- #14087, project decision page 10 item 2A; tooling ledger 1674.
-- Existing fields only. Preserve invitation scope and civic publication history.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create or replace function public.get_member_invitations(p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.member_invitation_inviter_chapter_read();
  cap integer := greatest(1, least(coalesce(p_limit, 50), 100));
  chapter_name text;
  caller_org uuid;
  administrable text[];
  presided text[];
begin
  if caller is null
     or not (private.member_has_chapter_role(caller_chapter, array['admin'])
             or private.member_invitation_chapter_presided(caller_chapter)) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  select p.chapter_id, c.name, c.organization_id into caller_chapter, chapter_name, caller_org
  from public.member_profiles p
  join public.chapters c on c.id = p.chapter_id
  where p.id = caller;
  if caller_chapter is null or caller_org is null then
    raise exception 'invitation not permitted' using errcode = '42501';
  end if;

  -- Chapters the caller administers (every invitation, any starting access)
  -- and, separately, chapters the caller presides over without administering
  -- them (plain-member invitations only).
  select coalesce(pg_catalog.array_agg(c.id order by c.order_index, c.name, c.id), array[]::text[])
    into administrable
  from public.chapters c
  where c.organization_id = caller_org
    and private.member_invitation_chapter_administrable(c.id);
  select coalesce(pg_catalog.array_agg(c.id order by c.order_index, c.name, c.id), array[]::text[])
    into presided
  from public.chapters c
  where c.organization_id = caller_org
    and not (c.id = any(administrable))
    and private.member_invitation_chapter_presided(c.id);

  return pg_catalog.jsonb_build_object(
    'chapter', pg_catalog.jsonb_build_object('id', caller_chapter, 'name', chapter_name),
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', c.id, 'name', c.name,
          'grantsAccess', c.id = any(administrable))
        order by c.order_index, c.name, c.id)
      from public.chapters c
      where c.id = any(administrable) or c.id = any(presided)
    ), '[]'::jsonb),
    'items', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id,
        'kind', s.kind,
        'normalizedEmail', s.normalized_email,
        'fullName', s.full_name,
        'chapterId', s.chapter_id,
        'chapterName', s.chapter_name,
        'initialRole', s.initial_role,
        'locale', s.locale,
        'status', case when s.status = 'pending' and s.expires_at <= clock_timestamp()
                  then 'expired' else s.status end,
        'deliveryVersion', s.delivery_version,
        'replacesId', s.replaces_id,
        'expiresAt', s.expires_at,
        'createdAt', s.created_at,
        'acceptedAt', s.accepted_at,
        'revokedAt', s.revoked_at,
        -- #8171: who sent it. A member-sent invitation names its member, even
        -- after an administrator resent it.
        'source', s.source,
        'sentByMemberName', case when s.source = 'member' then (
          select p.full_name from public.member_profiles p
          where p.id = private.member_sent_invitation_sender(s.id)) end
      ) order by s.created_at desc, s.id)
      -- The cap applies per chapter to history, as it did when the desk saw one
      -- chapter; actionable rows are never pushed out by it.
      from pg_catalog.unnest(administrable || presided) as a(chapter_id)
      cross join lateral (
        select i.*, c.name as chapter_name
        from public.member_invitations i
        join public.chapters c on c.id = i.chapter_id
        where i.chapter_id = a.chapter_id and i.status <> 'superseded'
          and (a.chapter_id = any(administrable)
               or (i.initial_role is null and i.kind = 'provision'))
          -- Newest history up to the cap, plus every invitation still
          -- actionable (live, accepting or failed delivery): a roster import
          -- keeps hundreds live for 7 days, and each must stay revocable.
          and (i.id in (
                 select newest.id from public.member_invitations newest
                 where newest.chapter_id = a.chapter_id and newest.status <> 'superseded'
                   and (a.chapter_id = any(administrable)
                        or (newest.initial_role is null and newest.kind = 'provision'))
                 order by newest.created_at desc, newest.id
                 limit cap)
               or i.status in ('accepting', 'delivery_failed')
               or (i.status = 'pending' and i.expires_at > clock_timestamp()))
        order by i.created_at desc, i.id
      ) s
    ), '[]'::jsonb)
  );
end;
end;
$function$;

-- Archive/restore transitions share the assessment lock even on a draft.
create or replace function private.civic_keep_published_grade_history()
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
  if tg_op = 'INSERT' or publication_changed
     or new.archived_at is distinct from old.archived_at then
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

-- Refresh only the reviewed definitions changed in this migration.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash
from private.account_lifecycle_trigger_surface()
where kind='function' and (
  (schema_name='public' and object_name='get_member_invitations(p_limit integer)')
  or (schema_name='private' and object_name='civic_keep_published_grade_history()'))
on conflict(kind,schema_name,table_name,object_name)
do update set definition_hash=excluded.definition_hash;

commit;

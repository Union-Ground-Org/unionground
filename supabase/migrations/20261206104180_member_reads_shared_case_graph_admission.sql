-- Member reads shared case graph admission.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare
  previous record;
begin
  for previous in select * from (values
    ('public.get_free_cosmetics(uuid,text)', '43ab452c87bcf7b8442b206a4f0377a2'),
    ('public.get_member_invitations(integer)', '77d2434540ddfc2957be171ebc442cb0')
  ) as checked(signature, hash) loop
    if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(previous.signature)))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

create function private.member_invitation_inviter_chapter_read()
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  selected_chapter text;
  selected_org uuid;
  profile_chapter text;
  profile_org uuid;
begin
  if not private.lifecycle_read_admitted() then
    raise exception 'invitation read requires the shared read admission' using errcode = '55000';
  end if;
  caller := (select auth.uid());
  selected_chapter := private.current_member_chapter();
  select c.organization_id into selected_org
  from public.chapters c
  where c.id = selected_chapter;
  if caller is null
     or selected_chapter is null
     or selected_org is null
     or not (private.member_has_chapter_role(selected_chapter, array['admin'])
             or private.member_invitation_chapter_presided(selected_chapter)) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  select p.chapter_id, c.organization_id into profile_chapter, profile_org
  from public.member_profiles p
  join public.chapters c on c.id = p.chapter_id
  where p.id = caller;
  if profile_chapter is distinct from selected_chapter
     or profile_org is distinct from selected_org
     or not (private.member_has_chapter_role(profile_chapter, array['admin'])
             or private.member_invitation_chapter_presided(profile_chapter)) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  return profile_chapter;
end;
$function$;
revoke all on function private.member_invitation_inviter_chapter_read()
  from public, anon, authenticated, service_role;
comment on function private.member_invitation_inviter_chapter_read() is
  'the invitation readers'' chapter check, the same checks and refusals as private.require_member_invitation_inviter_chapter() without its locks; runs only inside private.lock_case_graph_read().';

-- public.get_free_cosmetics(uuid,text): from 20261127224931_free_cosmetics_grantor_display_name.sql; only the gate line changes.
create or replace function public.get_free_cosmetics(p_organization_id uuid, p_search text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; caller uuid := auth.uid(); can_grant boolean; result jsonb;
  directory_chapter text;
  can_read_directory boolean := false;
begin
  perform private.lock_case_graph_read();
  org := private.free_cosmetic_context();
  if org is distinct from p_organization_id then raise exception 'organization changed' using errcode='42501'; end if;
  can_grant := private.has_organization_role(org,array['admin']);
  -- A cosmetic history row alone does not authorize the actor's identity.
  -- Match get_admin_member_directory's organization, chapter and role checks.
  if private.current_member_organization() = org and not private.member_pin_session_restricted() then
    directory_chapter := private.current_member_chapter();
    can_read_directory := directory_chapter is not null
      and (can_grant or private.member_has_chapter_role(directory_chapter, array['admin'])
        or private.member_directory_officer(org, directory_chapter));
  end if;
  select jsonb_build_object('organizationId',org,'canGrant',can_grant,
    'items',coalesce((select jsonb_agg(jsonb_build_object('key',c.key,'kind',c.kind,
      'labelEn',c.label_en,'labelEs',c.label_es,'earned',a.id is not null,
      'selected',s.item_key=c.key) order by c.kind,c.key)
      from private.free_cosmetic_catalog c
      left join private.free_cosmetic_awards a on a.item_key=c.key and a.organization_id=org and a.user_id=caller
      left join private.free_cosmetic_selections s on s.item_key=c.key and s.organization_id=org and s.user_id=caller
      where c.retired_at is null),'[]'::jsonb),
    'history',coalesce((select jsonb_agg(to_jsonb(h) order by h."createdAt" desc,h.id) from (
      select a.id,a.user_id as "userId",a.item_key as "itemKey",a.granted_by as "grantedBy",
        a.source,a.reason,a.created_at as "createdAt",p.full_name as "memberName",
        case when can_read_directory and a.source = 'admin' then (
          select nullif(pg_catalog.btrim(g.full_name), '')
          from public.member_profiles g
          where g.id = a.granted_by
            and exists (
              select 1 from public.organization_memberships gm
              where gm.user_id = g.id and gm.organization_id = org
                and gm.status = 'active' and gm.revoked_at is null
            )
            and exists (
              select 1 from public.member_chapter_memberships cm
              join public.chapters gc on gc.id = cm.chapter_id and gc.organization_id = org
              where cm.user_id = g.id and cm.status = 'active'
                and (can_grant or gc.id = directory_chapter)
            )
        ) end as "grantorDisplayName"
      from private.free_cosmetic_awards a left join public.member_profiles p on p.id=a.user_id
      where a.organization_id=org and (a.user_id=caller or can_grant)
      order by a.created_at desc,a.id limit 100) h),'[]'::jsonb),
    'recipients',case when can_grant then coalesce((select jsonb_agg(to_jsonb(r) order by r.name,r.id) from (
      select m.user_id as id,coalesce(nullif(p.full_name,''),'Member') as name
      from public.organization_memberships m left join public.member_profiles p on p.id=m.user_id
      where m.organization_id=org and m.status='active' and m.revoked_at is null
        and (coalesce(p.full_name,'') ilike '%' || left(coalesce(p_search,''),100) || '%')
      order by name,m.user_id limit 100) r),'[]'::jsonb) else '[]'::jsonb end) into result;
  return result;
end;
$function$;

-- public.get_member_invitations(integer): from 20261111193500_member_sent_invitations.sql; only the gate line changes.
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

-- Refresh only the reviewed hashes of the functions changed or added here.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and (
  (schema_name='public' and pg_catalog.split_part(object_name,'(',1) in ('get_free_cosmetics','get_member_invitations'))
  or (schema_name='private' and pg_catalog.split_part(object_name,'(',1) = 'member_invitation_inviter_chapter_read'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
do $inventory$
begin
  if exists(select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;
notify pgrst, 'reload schema';
commit;

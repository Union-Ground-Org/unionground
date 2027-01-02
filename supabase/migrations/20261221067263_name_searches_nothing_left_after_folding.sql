-- BUG-UNIONGROUND-NAME-SEARCH-FOLLOWUPS-AFTER-16381-20261225 (#16383), third part.
-- Accents typed without a letter leave nothing once they come off, and a search
-- that took this for no search listed everybody the person may see anyway.
-- 20261221067242 repaired thirteen searches. Four more had the fault. Eight of
-- the thirteen, and the two intake searches of 20261221067170, still had it for
-- two accents with a space between them: the spaces came off before the accents
-- did and not after. Now what was typed stays
-- as typed whenever nothing else is left. No compared name has it, so it finds
-- nobody. A blank search still lists everybody.
-- In get_member_operations_directory one accent is one character, and one
-- character is refused there as before.
-- search_coordinator_people_candidates: only a comment, which promised a
-- coordinator of units more than the rule for the list gives.
-- Each function is its newest text with only those lines changed: who may
-- search, who is found by a letter, limits, pages and order stay. No table,
-- grant, owner, comment on an object or policy changes.
-- Rollback: supabase/rollback/20261221067263_name_searches_nothing_left_after_folding.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
declare
  changed text;
begin
  select reviewed.signature into changed
  from (values
    ('public.get_chapter_roster_office(text,text)', '5f96b42f92b3ea61d25a2a26f9b6d883'),
    ('public.get_member_operations_directory(text,text,uuid,integer)', 'e614ebf1826280f12388543c7352462f'),
    ('public.list_channel_mention_candidates(uuid,text,integer)', 'f7d4b0f58852337babdda4d153760a5a'),
    ('public.search_chapter_seniority_members(text,text)', '59414565a764945429d1da9e5c86bfd0'),
    ('public.list_approved_member_forms(text,timestamp with time zone,uuid,integer)', '52be1dae6f041b87c6071c3609899c62'),
    ('public.get_dues_workspace(text,text,date,uuid,integer,text)', '1c6afe4f0c2c6aac29f4f7b573aaab00'),
    ('public.list_cross_chapter_peers(text,integer,integer)', 'c8e1ec7f21fbc2a551fbe72ba732dc08'),
    ('public.list_member_handoffs_v2(text,text,timestamp with time zone,uuid,integer)', 'e2bba5a13ca6bd99f744464f1874e06f'),
    ('public.list_steward_conversations(text,text,timestamp with time zone,uuid,integer)', '0202e630e9e2d51fa6c7f3e585ae9dc0'),
    ('public.list_steward_forms(text,text,text,timestamp with time zone,uuid,integer)', '62c67eb62949669788e6c121894c7e1e'),
    ('public.list_steward_requests(text,text,text,timestamp with time zone,uuid,integer)', '3705ec12050589487440f136404cbbc8'),
    ('public.search_handoff_stewards(text)', 'f75b6e959e64db4f8d5120be42b7da8d'),
    ('public.search_coordinator_people_candidates(uuid,text)', '610617d352f77ef76f487e5d92203f8b'),
    ('public.list_intake_requests(uuid,uuid,text,text,text,timestamp with time zone,uuid,integer)', 'c7dd86d3a65ee8bf0c96d631937a5e32'),
    ('public.export_intake_requests(uuid,uuid,text,text,text)', '829c5855bcae3d8a1d77c9455ec253c3')
  ) reviewed(signature, body_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(reviewed.signature)
  where pg_catalog.md5(p.prosrc) is distinct from reviewed.body_md5
  order by 1 limit 1;
  if changed is not null then
    raise exception 'name search is not the reviewed text: %', changed using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION public.get_chapter_roster_office(p_chapter_id text, p_query text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  target_org uuid;
  enabled boolean;
  needle text := coalesce(nullif(pg_catalog.btrim(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')))), ''), pg_catalog.btrim(coalesce(p_query, '')));
begin
  select c.organization_id into target_org from public.chapters c where c.id = p_chapter_id;
  if (select auth.uid()) is null or target_org is null or not private.mfa_satisfied()
     or target_org is distinct from private.current_member_organization()
     or not (private.has_organization_role(target_org, array['admin'])
       or (p_chapter_id = private.current_member_chapter()
         and private.member_has_chapter_role(p_chapter_id, array['admin']))) then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if not private.roster_office_session() then
    raise exception 'second factor required' using errcode = '42501';
  end if;
  -- While the switch is off (held, or turned off by the organization) the
  -- office cannot be granted, so only people still holding it are listed,
  -- for an administrator to remove them.
  enabled := private.organization_feature_enabled(target_org, 'features.member_invitations.roster_office');
  if pg_catalog.char_length(needle) > 120 then
    raise exception 'invalid query' using errcode = '22023';
  end if;
  needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_');
  return pg_catalog.jsonb_build_object(
    'chapterId', p_chapter_id,
    'enabled', enabled,
    'holders', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', h.user_id, 'name', h.full_name) order by h.full_name, h.user_id)
      from (
        select rc.user_id, p.full_name
        from public.member_role_chapters rc
        join public.member_profiles p on p.id = rc.user_id
        join public.member_chapter_memberships m on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id and m.status = 'active'
        join public.organization_memberships om on om.user_id = rc.user_id and om.organization_id = target_org and om.status = 'active'
        where rc.chapter_id = p_chapter_id and rc.role = 'roster'
        order by p.full_name, rc.user_id
        limit 100
      ) h), '[]'::jsonb),
    'members', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', c.user_id, 'name', c.full_name) order by c.full_name, c.user_id)
      from (
        select m.user_id, p.full_name
        from public.member_chapter_memberships m
        join public.member_profiles p on p.id = m.user_id
        join public.organization_memberships om on om.user_id = m.user_id and om.organization_id = target_org and om.status = 'active'
        where enabled and m.chapter_id = p_chapter_id and m.status = 'active'
          and not exists (select 1 from public.member_role_chapters rc
            where rc.user_id = m.user_id and rc.chapter_id = p_chapter_id and rc.role = 'roster')
          and (needle = '' or private.fold_for_search(p.full_name) like '%' || needle || '%' escape '\')
        order by p.full_name, m.user_id
        limit 25
      ) c), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_member_operations_directory(p_query text DEFAULT NULL::text, p_after_name text DEFAULT NULL::text, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.require_member_operations_admin();
  needle text := coalesce(nullif(pg_catalog.btrim(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')))), ''), pg_catalog.btrim(coalesce(p_query, '')));
  cap integer := coalesce(p_limit, 25);
begin
  if cap not between 1 and 50 or (needle <> '' and pg_catalog.char_length(needle) < 2) then
    raise exception 'invalid directory request' using errcode = '22023';
  end if;
  if (p_after_name is null) <> (p_after_id is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_');
  return (
    with candidates as materialized (
      select profile.id, profile.full_name, profile.initials,
        located.chapter_id, located.chapter_name,
        private.organization_member_roles(profile.id, org, null) as roles,
        coalesce(operational.version, 0) as version,
        operational.updated_at,
        editor.full_name as updated_by_name,
        pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'memberNumber', operational.member_number, 'jobTitle', operational.job_title,
          'department', operational.department, 'workLocation', operational.work_location,
          'hireDate', operational.hire_date, 'membershipClass', operational.membership_class,
          'preferredLanguage', operational.preferred_language,
          'administrativeNotes', operational.administrative_notes
        )) as operational_profile
      from public.organization_memberships membership
      join public.member_profiles profile on profile.id = membership.user_id
      left join public.organization_member_operational_profiles operational
        on operational.organization_id = membership.organization_id and operational.member_user_id = membership.user_id
      left join public.member_profiles editor on editor.id = operational.updated_by
      left join lateral (
        select chapter.id as chapter_id, chapter.name as chapter_name
        from public.member_chapter_memberships chapter_membership
        join public.chapters chapter on chapter.id = chapter_membership.chapter_id and chapter.organization_id = org
        where chapter_membership.user_id = membership.user_id and chapter_membership.status = 'active'
        order by (chapter.id = profile.chapter_id) desc, chapter.order_index, chapter.id limit 1
      ) located on true
      where membership.organization_id = org and membership.status = 'active' and membership.revoked_at is null
        and (needle = '' or private.fold_for_search(profile.full_name) like '%' || needle || '%' escape '\')
        and (p_after_name is null or (profile.full_name, profile.id) > (p_after_name, p_after_id))
      order by profile.full_name, profile.id limit cap + 1
    ), page as (select * from candidates order by full_name, id limit cap)
    select pg_catalog.jsonb_build_object(
      'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'userId', page.id, 'fullName', page.full_name, 'initials', page.initials,
        'chapterId', page.chapter_id, 'chapterName', page.chapter_name, 'roles', page.roles,
        'version', page.version, 'profile', page.operational_profile,
        'updatedAt', page.updated_at, 'updatedByName', page.updated_by_name
      ) order by page.full_name, page.id) from page), '[]'::jsonb),
      'nextCursor', case when (select pg_catalog.count(*) from candidates) > cap then
        (select pg_catalog.jsonb_build_object('name', page.full_name, 'id', page.id)
         from page order by page.full_name desc, page.id desc limit 1) else null end
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_channel_mention_candidates(p_space_id uuid, p_query text DEFAULT NULL::text, p_limit integer DEFAULT 8)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  space public.chapter_spaces%rowtype;
  org uuid;
  needle text := coalesce(nullif(pg_catalog.btrim(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')))), ''), pg_catalog.btrim(coalesce(p_query, '')));
  cap integer := least(greatest(coalesce(p_limit, 8), 1), 10);
  staff boolean;
  ordinary jsonb;
  regional jsonb := '[]'::jsonb;
  ordinary_keep integer;
  regional_keep integer;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(needle) > 60 then
    raise exception 'query too long' using errcode = '22023';
  end if;
  org := private.channel_settings_target(p_space_id);
  select s.* into space from public.chapter_spaces s where s.id = p_space_id;
  if not private.organization_feature_enabled(org, 'features.messaging.mentions') then
    return '[]'::jsonb;
  end if;
  needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_');
  staff := public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']);
  ordinary := coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', picked.id, 'name', picked.name, 'initials', picked.initials) order by picked.name, picked.id)
    from (
      select p.id, coalesce(nullif(pg_catalog.btrim(p.full_name), ''), 'Chapter member') as name,
        coalesce(nullif(pg_catalog.btrim(p.initials), ''), '·') as initials
      from public.member_profiles p
      where p.id <> caller
        and (
          (staff and exists (
            select 1 from public.member_chapter_memberships cm
            where cm.user_id = p.id and cm.chapter_id = space.chapter_id and cm.status = 'active')
            and (
              p.id in (select private.staff_visible_member_ids(readable_role)
                from pg_catalog.unnest(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) readable_role)
              or p.id = space.created_by
              or exists (
                select 1 from public.chapter_space_members sm
                where sm.space_id = space.id and sm.user_id = p.id)))
          or exists (
            select 1 from public.chapter_thread_posts post
            join public.chapter_threads thread on thread.id = post.thread_id
            where thread.space_id = space.id and post.author_id = p.id and post.deleted_at is null)
          or exists (
            select 1 from private.member_roster_stewards_for_chapter(space.chapter_id) roster
            where roster.steward_id = p.id)
        )
        -- The name first: the rule is asked only about the people it finds.
        and case when needle = ''
          or private.fold_for_search(coalesce(p.full_name, '')) like needle || '%' escape '\'
          or private.fold_for_search(coalesce(p.full_name, '')) like '% ' || needle || '%' escape '\'
          then private.channel_member_can_read_space(p.id, space.id) else false end
      order by pg_catalog.lower(coalesce(p.full_name, '')), p.id
      limit cap
    ) picked
  ), '[]'::jsonb);
  -- #14987: in a whole-chapter channel, anyone who can
  -- post may also mention a Regional rep whose region covers the chapter; it
  -- gets the author's name and the channel's name only (nameOnly), never the
  -- message, and the composer tells the author so.
  if space.visibility = 'chapter' and space.archived_at is null then
    regional := coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', picked.id, 'name', picked.name, 'initials', picked.initials, 'nameOnly', true) order by picked.name, picked.id)
      from (
        select p.id, coalesce(nullif(pg_catalog.btrim(p.full_name), ''), 'Chapter member') as name,
          coalesce(nullif(pg_catalog.btrim(p.initials), ''), '·') as initials
        from public.member_profiles p
        where p.id <> caller
          and exists (select 1 from public.organization_role_grants g
            where g.organization_id = org and g.user_id = p.id and g.role = 'regional_rep')
          and (needle = ''
            or private.fold_for_search(coalesce(p.full_name, '')) like needle || '%' escape '\'
            or private.fold_for_search(coalesce(p.full_name, '')) like '% ' || needle || '%' escape '\')
          and not private.channel_member_can_read_space(p.id, space.id)
          and private.regional_rep_covers_chapter(p.id, org, space.chapter_id)
        order by pg_catalog.lower(coalesce(p.full_name, '')), p.id
        limit cap
      ) picked
    ), '[]'::jsonb);
  end if;
  -- #15112: keep room for covered Regional reps when more readers match than
  -- the limit (up to half the list, at least one), and give unused room to
  -- the other part. Readers come first, then the name-only reps. Every person
  -- offered is one prepare_chapter_post_mentions keeps: readers as mentions,
  -- covered reps who cannot read as name-only notices; the caller, who would
  -- be the post's author, is never offered.
  regional_keep := least(pg_catalog.jsonb_array_length(regional), greatest(1, cap / 2));
  ordinary_keep := least(pg_catalog.jsonb_array_length(ordinary), cap - regional_keep);
  regional_keep := least(pg_catalog.jsonb_array_length(regional), cap - ordinary_keep);
  return coalesce((
    select pg_catalog.jsonb_agg(entry.value order by entry.part, entry.ordinality)
    from (
      select 1 as part, value, ordinality from pg_catalog.jsonb_array_elements(ordinary) with ordinality
      where ordinality <= ordinary_keep
      union all
      select 2 as part, value, ordinality from pg_catalog.jsonb_array_elements(regional) with ordinality
      where ordinality <= regional_keep
    ) entry
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_chapter_seniority_members(p_chapter_id text, p_query text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  needle text := coalesce(nullif(pg_catalog.btrim(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')))), ''), pg_catalog.btrim(coalesce(p_query, '')));
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(needle) > 80 then
    raise exception 'query too long' using errcode = '22023';
  end if;
  return coalesce((
    with permitted_members as materialized (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = p_chapter_id and membership.status = 'active'
      and (select private.seniority_staff_can_manage(p_chapter_id))
      and (
        (select private.member_has_chapter_role(p_chapter_id, array['steward','coordinator']))
        or (select private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator']))
        or ((select private.has_organization_role((select private.current_mobile_staff_organization()),array['steward']))
          and private.organization_steward_scope_allows((select auth.uid()),p_chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['coordinator'])
)
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', found.user_id, 'name', found.name, 'listed', found.listed) order by found.name, found.user_id)
    from (
      select membership.user_id,
        coalesce(nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), ''), 'Member') as name,
        exists (select 1 from private.chapter_seniority_entries e
          where e.chapter_id = p_chapter_id and e.user_id = membership.user_id and e.archived_at is null) as listed
      from public.member_chapter_memberships membership
      join public.member_profiles profile on profile.id = membership.user_id
      where membership.chapter_id = p_chapter_id
        and membership.status = 'active'
        and private.seniority_chapter_member(p_chapter_id, membership.user_id)
        and membership.user_id in (select user_id from permitted_members)
        and (needle = '' or pg_catalog.strpos(private.fold_for_search(coalesce(profile.full_name, '')), needle) > 0)
      order by 2, 1
      limit 25
    ) found
  ), '[]'::jsonb);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_approved_member_forms(p_search text DEFAULT NULL::text, p_before_approved timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 50);
  needle text := coalesce(nullif(pg_catalog.btrim(private.fold_for_search(pg_catalog.btrim(coalesce(p_search, '')))), ''), nullif(pg_catalog.btrim(coalesce(p_search, '')), ''));
  pattern text;
  covered uuid[];
  candidate record;
  looked integer := 0;
  page uuid[] := array[]::uuid[];
  at_approved timestamptz;
  at_id uuid;
  more boolean := false;
  items jsonb;
begin
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if (p_before_approved is null) <> (p_before_id is null) or pg_catalog.char_length(needle) > 100 then
    raise exception 'invalid page' using errcode = '22023';
  end if;
  org := private.current_member_organization();
  pattern := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  -- Only to look at fewer forms. Whether a form is shown, the two checks of the official copy say.
  covered := array(select visible.id from private.steward_item_member_ids() visible(id)) || caller;
  for candidate in
    select f.id, f.artifact_approved_at as approved_at
    from public.member_forms f
    where f.user_id = any(covered) and f.status = 'approved' and f.artifact_digest is not null and f.artifact_approved_at is not null
      and (f.organization_id is null or f.organization_id = org)
      and (p_before_id is null or (f.artifact_approved_at, f.id) < (p_before_approved, p_before_id))
      and (pattern is null or exists (select 1 from public.member_profiles p where p.id = f.user_id and private.fold_for_search(p.full_name) like pattern))
    order by f.artifact_approved_at desc, f.id desc
  loop
    -- At most 200 forms are asked about in one call. A page can then be short, or empty, and still have a next one.
    if pg_catalog.cardinality(page) = page_limit or looked = 200 then more := true; exit; end if;
    looked := looked + 1;
    at_approved := candidate.approved_at;
    at_id := candidate.id;
    if public.can_access_form_filing(candidate.id) and exists (select 1 from public.member_forms f
        where f.id = candidate.id and private.member_form_actor_scope_and_identity_allowed(caller, f)
          -- The caller's own form too belongs to one union, and this list is the open union's.
          and private.item_in_open_union(f.user_id, f.organization_id, coalesce(f.submitted_at, f.created_at))) then
      page := page || candidate.id;
    end if;
  end loop;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', f.id, 'userId', f.user_id, 'memberName', member.full_name, 'memberInitials', member.initials,
      'templateKey', f.template_key, 'templateVersion', f.template_version,
      'templateScope', pg_catalog.to_jsonb(f)->>'template_scope',
      'approvedAt', f.artifact_approved_at, 'approvedByName', approver.full_name,
      -- The signature the official copy prints, and only its date.
      'signedAt', (select s.consented_at from private.member_form_signatures s
        where s.form_id = f.id and s.signer_kind = 'filer' and s.signer_user_id = f.user_id
          and s.signature_digest = f.filer_signature_digest and s.content_digest = f.content_digest))
      order by f.artifact_approved_at desc, f.id desc), '[]'::jsonb) into items
  from public.member_forms f
  left join public.member_profiles member on member.id = f.user_id
  left join public.member_profiles approver on approver.id = f.artifact_approved_by
  where f.id = any(page);
  return pg_catalog.jsonb_build_object('items', items,
    'next', case when more then pg_catalog.jsonb_build_object('approvedAt', at_approved, 'id', at_id) end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_dues_workspace(p_query text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_due_on date DEFAULT NULL::date, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 25, p_selected_hat text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.dues_require_financial_hat(p_selected_hat);
  query_value text := coalesce(nullif(pg_catalog.btrim(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')))), ''), nullif(pg_catalog.btrim(coalesce(p_query, '')), ''));
  limit_value integer := least(greatest(coalesce(p_limit, 25), 1), 100);
begin
  if query_value is not null and pg_catalog.char_length(query_value) > 120 then
    raise exception 'dues search too long' using errcode = '22023';
  end if;
  if p_status is not null
     and p_status not in ('open', 'partial', 'overdue', 'paid', 'waived') then
    raise exception 'invalid dues status' using errcode = '22023';
  end if;
  return (
    with calculated as (
      select obligation.*, batch.title as assessment_title, subject.user_id,
        coalesce(profile.full_name, 'Member') as member_label,
        coalesce((
          select sum(case event.event_kind
            when 'payment' then event.amount_cents
            when 'waiver' then event.amount_cents
            when 'credit_adjustment' then event.amount_cents
            when 'debit_adjustment' then -event.amount_cents
            else 0 end)
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as settled_cents,
        coalesce((
          select sum(event.amount_cents) filter (where event.event_kind = 'payment')
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as paid_cents,
        coalesce((
          select sum(event.amount_cents) filter (where event.event_kind = 'waiver')
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as waived_cents,
        coalesce((
          select sum(case event.event_kind
            when 'credit_adjustment' then -event.amount_cents
            when 'debit_adjustment' then event.amount_cents
            else 0 end)
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as adjustment_cents
      from public.dues_obligations obligation
      join public.dues_assessment_batches batch
        on batch.organization_id = obligation.organization_id
       and batch.id = obligation.batch_id
      join public.dues_member_subjects subject
        on subject.organization_id = obligation.organization_id
       and subject.id = obligation.member_subject_id
      left join public.member_profiles profile on profile.id = subject.user_id
      where obligation.organization_id = org
    ), classified as (
      select *, case
        when issued_cents - settled_cents <= 0
          and waived_cents > 0 and paid_cents = 0 then 'waived'
        when issued_cents - settled_cents <= 0 then 'paid'
        when paid_cents > 0 or waived_cents > 0
          or adjustment_cents < 0 then 'partial'
        when due_on < private.local_day(time_zone) then 'overdue'
        else 'open'
      end as standing
      from calculated
    ), filtered as (
      select * from classified
      where (p_due_on is null or due_on = p_due_on)
        and (p_status is null or standing = p_status)
        and (query_value is null
          or private.fold_for_search(member_label) like '%' || query_value || '%' escape '\'
          or private.fold_for_search(assessment_title) like '%' || query_value || '%' escape '\')
    ), page as (
      select * from filtered
      where p_after_id is null or id > p_after_id
      order by id
      limit limit_value + 1
    ), visible as (
      select * from page order by id limit limit_value
    )
    select pg_catalog.jsonb_build_object(
      'state', 'ready',
      'staff', true,
      'summary', pg_catalog.jsonb_build_object(
        'outstandingCents', coalesce((
          select sum(greatest(issued_cents - settled_cents, 0)) from classified
        ), 0),
        'overdueCents', coalesce((
          select sum(greatest(issued_cents - settled_cents, 0))
          from classified where due_on < private.local_day(time_zone)
        ), 0),
        'collectedCents', coalesce((select sum(paid_cents) from classified), 0),
        'memberCount', (select count(distinct member_subject_id) from classified)
      ),
      'obligations', pg_catalog.jsonb_build_object(
        'items', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', id,
            'memberSubjectId', member_subject_id,
            'memberLabel', member_label,
            'assessmentTitle', assessment_title,
            'issuedCents', issued_cents,
            'settledCents', settled_cents,
            'balanceCents', greatest(issued_cents - settled_cents, 0),
            'dueOn', due_on,
            'standing', standing,
            'chapterId', chapter_id
          ) order by id) from visible
        ), '[]'::jsonb),
        'nextCursor', case
          when (select count(*) from page) > limit_value
          then (select id from visible order by id desc limit 1)
          else null
        end
      ),
      'chapters', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', chapter.id, 'name', chapter.name
        ) order by chapter.name)
        from public.chapters chapter
        where chapter.organization_id = org
      ), '[]'::jsonb),
      'provider', private.dues_provider_projection(org)
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_cross_chapter_peers(p_query text DEFAULT NULL::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  needle text := coalesce(nullif(pg_catalog.btrim(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')))), ''), nullif(pg_catalog.btrim(coalesce(p_query, '')), ''));
  page jsonb;
  more boolean;
begin
  if caller is null or not private.mfa_satisfied()
     or private.current_member_organization() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(coalesce(needle, '')) > 80
     or p_offset is null or p_offset not between 0 and 100000
     or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'list page unavailable' using errcode = '22023';
  end if;

  -- Name, display title and chapter only: no contact detail, membership data
  -- or casework travels through this list. Ordered by name, then id. One row
  -- past the page is read only to say whether there is another; rows are
  -- numbered within the page, so at most p_limit are returned.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'id', person.user_id,
           'name', person.name,
           'title', person.title,
           'chapters', pg_catalog.to_jsonb(person.chapters),
           'levels', pg_catalog.to_jsonb(person.levels)
         ) order by person.name, person.user_id) filter (where person.position <= p_limit), '[]'::jsonb),
         pg_catalog.count(*) > p_limit
    into page, more
  from (
    select fetched.*, pg_catalog.row_number() over (order by fetched.name, fetched.user_id) as position
    from (
      select found.*
      from (
        select peer.user_id,
          private.member_peer_profile_label(peer.user_id) ->> 'name' as name,
          -- Shown beside the name only; access is the level above.
          (pg_catalog.array_agg(nullif(pg_catalog.btrim(membership.display_title), '') order by peer.chapter_name, peer.chapter_id)
            filter (where nullif(pg_catalog.btrim(membership.display_title), '') is not null))[1] as title,
          pg_catalog.array_agg(distinct peer.chapter_name) as chapters,
          pg_catalog.array_agg(distinct peer.role) as levels
        from private.cross_chapter_reachable_peers(caller) peer
        join public.member_chapter_memberships membership
          on membership.user_id = peer.user_id and membership.chapter_id = peer.chapter_id
        group by peer.user_id
      ) found
      where needle is null
         or pg_catalog.strpos(private.fold_for_search(found.name), needle) > 0
         or exists (select 1 from pg_catalog.unnest(found.chapters) chapter(name) where pg_catalog.strpos(private.fold_for_search(chapter.name), needle) > 0)
      order by found.name, found.user_id
      offset p_offset
      limit p_limit + 1
    ) fetched
  ) person;

  return pg_catalog.jsonb_build_object(
    'available', exists (select 1 from private.cross_chapter_peer_caller_levels(caller)),
    'levels', coalesce((
      select pg_catalog.jsonb_agg(distinct mine.role)
      from private.cross_chapter_peer_caller_levels(caller) mine), '[]'::jsonb),
    'muted', exists (select 1 from private.cross_chapter_peer_mutes mute where mute.user_id = caller),
    'peers', page,
    'nextOffset', case when more then p_offset + p_limit end
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_member_handoffs_v2(p_query text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_before_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_w2_selected_organization();
  actor uuid := (select auth.uid());
  needle text := coalesce(nullif(pg_catalog.btrim(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')))), ''), nullif(pg_catalog.btrim(coalesce(p_query, '')), ''));
  cap integer := coalesce(p_limit, 20);
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  -- #15783: a chapter Steward reads the handoffs they are part of; the row
  -- test below (private.mi1_w2_handoff_visible) gives them no other.
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
     and not private.member_handoff_chapter_steward(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if cap not between 1 and 50 or (p_status is not null and p_status not in ('pending','acknowledged','declined','cancelled'))
     or (p_before_created_at is null) <> (p_before_id is null) or pg_catalog.char_length(coalesce(needle, '')) > 100 then
    raise exception 'invalid handoff list request' using errcode = '22023';
  end if;
  return (
    with candidates as materialized (
      select handoff.*, member.full_name as member_name,
        coalesce(from_profile.full_name, 'Unassigned') as from_name,
        to_profile.full_name as to_name
      from public.member_handoffs handoff
      join public.member_profiles member on member.id = handoff.member_user_id
      left join public.member_profiles from_profile on from_profile.id = handoff.from_steward_id
      join public.member_profiles to_profile on to_profile.id = handoff.to_steward_id
      where handoff.organization_id = org and private.mi1_w2_handoff_visible(org, handoff)
        and (p_status is null or handoff.status = p_status)
        and (needle is null or private.fold_for_search(member.full_name) like '%' || needle || '%' or private.fold_for_search(to_profile.full_name) like '%' || needle || '%')
        and (p_before_created_at is null or (handoff.created_at, handoff.id) < (p_before_created_at, p_before_id))
      order by handoff.created_at desc, handoff.id desc limit cap + 1
    ), page as (select * from candidates order by created_at desc, id desc limit cap)
    select pg_catalog.jsonb_build_object(
      'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', page.id, 'memberId', page.member_user_id, 'memberName', page.member_name,
        'fromStewardId', page.from_steward_id, 'fromStewardName', page.from_name,
        'toStewardId', page.to_steward_id, 'toStewardName', page.to_name,
        'direction', case when page.to_steward_id = actor then 'incoming' when page.initiated_by = actor or page.from_steward_id = actor then 'outgoing' else 'overseen' end,
        'status', page.status, 'note', page.note, 'createdAt', page.created_at,
        'acknowledgedAt', page.acknowledged_at, 'resolvedAt', page.resolved_at,
        -- The same test the accept makes, so no action is offered that it refuses.
        'canAcknowledge', page.status = 'pending' and page.to_steward_id = actor and exists (
          select 1 from private.member_handoff_stewards(org, page.chapter_id) receiver
          where receiver.steward_id = actor),
        'canDecline', page.status = 'pending' and page.to_steward_id = actor,
        'canCancel', page.status = 'pending' and (
          page.initiated_by = actor or private.mi1_w2_handoff_can_oversee(org)
        )
      ) order by page.created_at desc, page.id desc) from page), '[]'::jsonb),
      'nextCursor', case when (select pg_catalog.count(*) from candidates) > cap then
        (select pg_catalog.jsonb_build_object('createdAt', page.created_at, 'id', page.id)
         from page order by page.created_at, page.id limit 1) else null end
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_steward_conversations(p_filter text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_after_updated timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, user_id uuid, title text, updated_at timestamp with time zone, member_name text, member_initials text, last_body text, last_sender_kind text, last_created_at timestamp with time zone, message_count bigint, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  needle text := coalesce(nullif(pg_catalog.btrim(private.fold_for_search(trim(coalesce(p_search, '')))), ''), nullif(trim(coalesce(p_search, '')), ''));
  pattern text;
  total bigint;
begin
  if (select auth.uid()) is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_filter not in ('all', 'awaiting') then
    raise exception 'unknown thread filter' using errcode = '22023';
  end if;
  if (p_after_id is null) <> (p_after_updated is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  pattern := case when needle is null then null
    else '%' || replace(replace(replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  -- "Awaiting reply" is a property of the latest message, so the count has to
  -- evaluate the same latest-message subquery the page does — counting rows
  -- the page would not serve is exactly the KPI drift this wave removes.
  select count(*) into total
  from public.member_conversations c
  where (pattern is null
      or private.fold_for_search(c.title) like pattern
      or exists (
        select 1 from public.member_profiles pr
        where pr.id = c.user_id and private.fold_for_search(pr.full_name) like pattern)
      or c.user_id in (select away.member_id from private.steward_item_members_away() away where private.fold_for_search(away.full_name) like pattern))
    and (p_filter = 'all' or (
      select m.sender_kind from public.member_messages m
      where m.conversation_id = c.id and m.learning_removal_held_at is null
      order by m.created_at desc, m.id desc
      limit 1) = 'member');

  return query
  select c.id, c.user_id, c.title, c.updated_at,
         coalesce(pr.full_name, away.full_name), coalesce(pr.initials, away.initials),
         last.body, last.sender_kind, last.created_at,
         (select count(*) from public.member_messages mc where mc.conversation_id = c.id and mc.learning_removal_held_at is null),
         total
  from public.member_conversations c
  left join public.member_profiles pr on pr.id = c.user_id
  -- #15944: the name beside an item of this union while the member has another union open.
  left join private.steward_item_members_away() away on away.member_id = c.user_id
  left join lateral (
    select m.body, m.sender_kind, m.created_at
    from public.member_messages m
    where m.conversation_id = c.id and m.learning_removal_held_at is null
    order by m.created_at desc, m.id desc
    limit 1
  ) last on true
  where (pattern is null
      or private.fold_for_search(c.title) like pattern
      or exists (
        select 1 from public.member_profiles p2
        where p2.id = c.user_id and private.fold_for_search(p2.full_name) like pattern)
      or c.user_id in (select found.member_id from private.steward_item_members_away() found where private.fold_for_search(found.full_name) like pattern))
    and (p_filter = 'all' or last.sender_kind = 'member')
    and (p_after_id is null or (c.updated_at, c.id) < (p_after_updated, p_after_id))
  order by c.updated_at desc, c.id desc
  limit page_limit;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_steward_forms(p_status text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'oldest'::text, p_after_submitted timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, user_id uuid, template_key text, template_version integer, status text, answers jsonb, step integer, submitted_at timestamp with time zone, member_name text, member_initials text, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  needle text := coalesce(nullif(pg_catalog.btrim(private.fold_for_search(trim(coalesce(p_search, '')))), ''), nullif(trim(coalesce(p_search, '')), ''));
  pattern text;
begin
  if (select auth.uid()) is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_status not in ('all', 'submitted', 'in_review') then
    raise exception 'unknown status filter' using errcode = '22023';
  end if;
  if p_sort not in ('oldest', 'newest') then
    raise exception 'unknown sort' using errcode = '22023';
  end if;
  pattern := case when needle is null then null
    else '%' || replace(replace(replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  -- #16383: which open forms the caller may read is worked out once for the
  -- list, by private.steward_open_forms_for_caller, and counted here. The rows
  -- shown still come through the caller's own form and profile policies.
  return query
  with visible_forms as materialized (
    select f.id, f.user_id, f.submitted_at
    from private.steward_open_forms_for_caller(p_status) f
    where (pattern is null or exists(select 1 from public.member_profiles search_profile
        where search_profile.id=f.user_id and private.fold_for_search(search_profile.full_name) like pattern)
        or f.user_id in (select found.member_id from private.steward_item_members_away() found where private.fold_for_search(found.full_name) like pattern))
  ), totals as (select count(*) as count from visible_forms),
  page as (
    select f.* from visible_forms f
    where p_after_id is null
      or (p_after_submitted is not null and (
        (p_sort='oldest' and f.submitted_at>p_after_submitted)
        or (p_sort is distinct from 'oldest' and f.submitted_at<p_after_submitted)
        or (f.submitted_at=p_after_submitted and (
          (p_sort='oldest' and f.id>p_after_id) or (p_sort is distinct from 'oldest' and f.id<p_after_id)))
        or f.submitted_at is null))
      or (p_after_submitted is null and f.submitted_at is null and (
        (p_sort='oldest' and f.id>p_after_id) or (p_sort is distinct from 'oldest' and f.id<p_after_id)))
    order by case when p_sort='oldest' then f.submitted_at end asc nulls last,
      case when p_sort is distinct from 'oldest' then f.submitted_at end desc nulls last,
      case when p_sort='oldest' then f.id end asc,
      case when p_sort is distinct from 'oldest' then f.id end desc
    limit page_limit
  )
  select f.id,f.user_id,f.template_key,f.template_version,f.status,f.answers,
    f.step::integer,f.submitted_at,coalesce(pr.full_name,away.full_name),coalesce(pr.initials,away.initials),totals.count
  from page shown join public.member_forms f on f.id=shown.id cross join totals left join public.member_profiles pr on pr.id=f.user_id
    -- #15944: the name beside an item of this union while the member has another union open.
    left join private.steward_item_members_away() away on away.member_id=f.user_id
  order by case when p_sort='oldest' then f.submitted_at end asc nulls last,
    case when p_sort is distinct from 'oldest' then f.submitted_at end desc nulls last,
    case when p_sort='oldest' then f.id end asc,
    case when p_sort is distinct from 'oldest' then f.id end desc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_steward_requests(p_status text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'newest'::text, p_after_created timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 100)
 RETURNS TABLE(id uuid, user_id uuid, lesson_id text, status text, created_at timestamp with time zone, member_name text, member_initials text, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 100), 1), 100);
  needle text := coalesce(nullif(pg_catalog.btrim(private.fold_for_search(trim(coalesce(p_search, '')))), ''), nullif(trim(coalesce(p_search, '')), ''));
  pattern text;
  total bigint;
begin
  if (select auth.uid()) is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_status not in ('all', 'open', 'requested', 'acknowledged', 'closed') then
    raise exception 'unknown status filter' using errcode = '22023';
  end if;
  if p_sort not in ('newest', 'oldest') then
    raise exception 'unknown sort' using errcode = '22023';
  end if;
  if (p_after_id is null) <> (p_after_created is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  pattern := case when needle is null then null
    else '%' || replace(replace(replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  select count(*) into total
  from public.member_steward_requests r
  where (p_status = 'all'
      or (p_status = 'open' and r.status <> 'closed')
      or r.status = p_status)
    and (pattern is null or exists (
      select 1 from public.member_profiles pr
      where pr.id = r.user_id and private.fold_for_search(pr.full_name) like pattern)
      or r.user_id in (select away.member_id from private.steward_item_members_away() away where private.fold_for_search(away.full_name) like pattern));

  if p_sort = 'newest' then
    return query
    select r.id, r.user_id, r.lesson_id, r.status, r.created_at,
           coalesce(pr.full_name, away.full_name), coalesce(pr.initials, away.initials), total
    from public.member_steward_requests r
    left join public.member_profiles pr on pr.id = r.user_id
    -- #15944: the name beside an item of this union while the member has another union open.
    left join private.steward_item_members_away() away on away.member_id = r.user_id
    where (p_status = 'all'
        or (p_status = 'open' and r.status <> 'closed')
        or r.status = p_status)
      and (pattern is null or exists (
        select 1 from public.member_profiles p2
        where p2.id = r.user_id and private.fold_for_search(p2.full_name) like pattern)
        or r.user_id in (select found.member_id from private.steward_item_members_away() found where private.fold_for_search(found.full_name) like pattern))
      and (p_after_id is null or (r.created_at, r.id) < (p_after_created, p_after_id))
    order by r.created_at desc, r.id desc
    limit page_limit;
  else
    return query
    select r.id, r.user_id, r.lesson_id, r.status, r.created_at,
           coalesce(pr.full_name, away.full_name), coalesce(pr.initials, away.initials), total
    from public.member_steward_requests r
    left join public.member_profiles pr on pr.id = r.user_id
    -- #15944: the name beside an item of this union while the member has another union open.
    left join private.steward_item_members_away() away on away.member_id = r.user_id
    where (p_status = 'all'
        or (p_status = 'open' and r.status <> 'closed')
        or r.status = p_status)
      and (pattern is null or exists (
        select 1 from public.member_profiles p2
        where p2.id = r.user_id and private.fold_for_search(p2.full_name) like pattern)
        or r.user_id in (select found.member_id from private.steward_item_members_away() found where private.fold_for_search(found.full_name) like pattern))
      and (p_after_id is null or (r.created_at, r.id) > (p_after_created, p_after_id))
    order by r.created_at asc, r.id asc
    limit page_limit;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_handoff_stewards(p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_w2_selected_organization();
  needle text := coalesce(nullif(pg_catalog.btrim(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')))), ''), nullif(pg_catalog.btrim(coalesce(p_query, '')), ''));
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.mi1_w2_handoff_can_initiate(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if needle is not null and pg_catalog.char_length(needle) > 100 then
    raise exception 'search is too long' using errcode = '22023';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', p.id,
      'displayName', coalesce(nullif(p.full_name, ''), p.first_name)
    ) order by p.full_name, p.id)
    from (
      select profile.id, profile.full_name, profile.first_name
      -- #15783: the Stewards of the caller's selected chapter too, and never
      -- the caller: a handoff goes to another person.
      from private.member_handoff_stewards(org, private.current_member_chapter()) receiver
      join public.member_profiles profile on profile.id = receiver.steward_id
      where receiver.steward_id is distinct from (select auth.uid())
        and (
          needle is null
          or pg_catalog.strpos(private.fold_for_search(profile.full_name), needle) > 0
          or pg_catalog.strpos(private.fold_for_search(profile.first_name), needle) > 0
        )
      order by profile.full_name, profile.id
      limit 20
    ) p
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_coordinator_people_candidates(p_list uuid, p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  needle text;
  person record;
  found jsonb := '[]'::jsonb;
  everyone boolean;
begin
  perform private.lock_case_graph_read();
  perform private.coordinator_people_admit(false);
  if not private.coordinator_people_list_allowed(p_list) then
    raise exception 'people access refused' using errcode = '42501';
  end if;

  -- Trim the same whitespace as the picker's String.trim(), before folding case.
  needle := pg_catalog.btrim(p_query,
    pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(11) || pg_catalog.chr(12) || pg_catalog.chr(13)
    || pg_catalog.chr(32) || pg_catalog.chr(160) || pg_catalog.chr(5760)
    || pg_catalog.chr(8192) || pg_catalog.chr(8193) || pg_catalog.chr(8194) || pg_catalog.chr(8195)
    || pg_catalog.chr(8196) || pg_catalog.chr(8197) || pg_catalog.chr(8198) || pg_catalog.chr(8199)
    || pg_catalog.chr(8200) || pg_catalog.chr(8201) || pg_catalog.chr(8202)
    || pg_catalog.chr(8232) || pg_catalog.chr(8233) || pg_catalog.chr(8239)
    || pg_catalog.chr(8287) || pg_catalog.chr(12288) || pg_catalog.chr(65279));
  needle := private.fold_for_search(needle);
  if needle is null or pg_catalog.char_length(needle) not between 2 and 100 then
    raise exception 'query must be 2 to 100 characters' using errcode = '22023';
  end if;
  needle := pg_catalog.lower(needle);

  -- #16383: the rule was asked about everybody with the name. It admits only
  -- active members of the list's chapter. It is asked in name order, until the
  -- list is full, and still decides about each person offered. A coordinator of
  -- units or committees alone is refused above; the people those name would
  -- count only if the rule for the list let such a coordinator in.
  select private.regional_chapter_covers(l.organization_id, l.chapter_id)
      or private.role_covers_unlisted((select auth.uid()), l.chapter_id, 'coordinator')
    into everyone
  from private.coordinator_people_lists l where l.id = p_list;
  for person in
    select p.id, p.full_name, ch.name as chapter_name
    from private.coordinator_people_lists l
    join public.chapters ch on ch.organization_id = l.organization_id and ch.id = l.chapter_id
    join public.organization_memberships om on om.organization_id = l.organization_id and om.status = 'active'
    join public.member_profiles p on p.id = om.user_id
    where l.id = p_list and l.archived_at is null
      and exists (select 1 from public.member_chapter_memberships m
        where m.user_id = p.id and m.chapter_id = l.chapter_id and m.status = 'active')
      and (everyone or p.id in (select private.role_listed_people((select auth.uid()), l.chapter_id, 'coordinator')))
      -- Literal substring: %, _ and backslash are ordinary input.
      and pg_catalog.strpos(private.fold_for_search(p.full_name), needle) > 0
    order by p.full_name, p.id
  loop
    if private.coordinator_people_target_allowed(p_list, person.id) then
      found := found || pg_catalog.jsonb_build_object(
        'userId', person.id, 'fullName', person.full_name, 'chapterName', person.chapter_name);
      exit when pg_catalog.jsonb_array_length(found) = 20;
    end if;
  end loop;
  return found;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_intake_requests(p_operator_user_id uuid, p_operator_session_id uuid, p_kind text, p_status text, p_search text, p_before timestamp with time zone, p_before_id uuid, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  search_text text;
  pattern text;
  page_size integer := coalesce(p_limit, 50);
  requests_json jsonb;
  fetched integer;
  total integer;
  has_more boolean;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.intake_review_require_operator(p_operator_user_id, p_operator_session_id);
  search_text := private.intake_review_filters(p_kind, p_status, p_search);
  if page_size not between 1 and 100 then
    raise exception 'invalid page size' using errcode = '22023';
  end if;
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'cursor needs both parts' using errcode = '22023';
  end if;
  pattern := case when search_text is null then null
    else '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
      coalesce(nullif(pg_catalog.btrim(private.fold_for_search(search_text)), ''), search_text), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  -- One statement, one snapshot: the page and whether an older page exists.
  select coalesce(pg_catalog.jsonb_agg(private.intake_review_row(r) order by r.last_submitted_at desc, r.id), '[]'::jsonb)
  into requests_json
  from (
    select s.*
    from public.public_interest_submissions s
    where s.organization_id is null
      and (p_kind is null or private.intake_review_kind(s.source) = p_kind)
      and (p_status is null or s.status = p_status)
      and (pattern is null
        or private.fold_for_search(s.email) like pattern
        or private.fold_for_search(coalesce(s.name, '')) like pattern
        or private.fold_for_search(coalesce(s.organization_name, '')) like pattern
        or s.campaign_code = pg_catalog.lower(search_text))
      and (p_before is null
        or s.last_submitted_at < p_before
        or (s.last_submitted_at = p_before and s.id > p_before_id))
    order by s.last_submitted_at desc, s.id
    limit page_size + 1
  ) r;

  fetched := pg_catalog.jsonb_array_length(requests_json);
  has_more := fetched > page_size;
  if has_more then
    requests_json := requests_json - page_size;
  end if;
  total := pg_catalog.jsonb_array_length(requests_json);

  insert into private.intake_review_events (action, actor_user_id, kind_filter, status_filter, searched, row_count)
  values ('list', p_operator_user_id, p_kind, p_status, search_text is not null, total);

  return pg_catalog.jsonb_build_object(
    'requests', requests_json,
    'hasMore', has_more,
    'cursorSubmittedAt', case when total > 0 then requests_json -> (total - 1) -> 'lastSubmittedAt' end,
    'cursorId', case when total > 0 then requests_json -> (total - 1) -> 'id' end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.export_intake_requests(p_operator_user_id uuid, p_operator_session_id uuid, p_kind text, p_status text, p_search text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  search_text text;
  pattern text;
  rows_json jsonb;
  fetched integer;
  total integer;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.intake_review_require_operator(p_operator_user_id, p_operator_session_id);
  search_text := private.intake_review_filters(p_kind, p_status, p_search);
  pattern := case when search_text is null then null
    else '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
      coalesce(nullif(pg_catalog.btrim(private.fold_for_search(search_text)), ''), search_text), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  select coalesce(pg_catalog.jsonb_agg(private.intake_review_row(r) order by r.last_submitted_at desc, r.id), '[]'::jsonb)
  into rows_json
  from (
    select s.*
    from public.public_interest_submissions s
    where s.organization_id is null
      and (p_kind is null or private.intake_review_kind(s.source) = p_kind)
      and (p_status is null or s.status = p_status)
      and (pattern is null
        or private.fold_for_search(s.email) like pattern
        or private.fold_for_search(coalesce(s.name, '')) like pattern
        or private.fold_for_search(coalesce(s.organization_name, '')) like pattern
        or s.campaign_code = pg_catalog.lower(search_text))
    order by s.last_submitted_at desc, s.id
    limit 5001
  ) r;

  fetched := pg_catalog.jsonb_array_length(rows_json);
  if fetched > 5000 then
    rows_json := rows_json - 5000;
  end if;
  total := pg_catalog.jsonb_array_length(rows_json);

  insert into private.intake_review_events (action, actor_user_id, kind_filter, status_filter, searched, row_count)
  values ('export', p_operator_user_id, p_kind, p_status, search_text is not null, total);

  return pg_catalog.jsonb_build_object('requests', rows_json, 'truncated', fetched > 5000);
end;
$function$;

notify pgrst, 'reload schema';
commit;

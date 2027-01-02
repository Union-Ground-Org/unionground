-- #14659: a Regional rep's reach is limited to its assigned region (owner
-- pick 12A), with the project decision ( project decision,
-- items 1 to 3): role and region stay two steps (A1); a chapter-level Regional
-- rep grant is refused from a chapter role change and from an invitation's
-- starting access (B1); an Advisor with assigned groups assigns a region only
-- at or below one of them (C1). The Neuro Map is limited to the region. Every
-- function below is redefined from its catalog definition at current Main
-- (after 20261218221000).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $predecessors$
begin

  if md5(pg_get_functiondef('public.set_member_chapter_role(uuid, text, text, boolean)'::regprocedure)) is distinct from 'd6b5239cd358ca9f9de74c3d384c9aec' then
    raise exception 'unreviewed predecessor: public.set_member_chapter_role(uuid, text, text, boolean)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.create_member_invitation(text, text, text, text, text, text, uuid)'::regprocedure)) is distinct from '168591e48a14ba92dedd35802ec6deae' then
    raise exception 'unreviewed predecessor: public.create_member_invitation(text, text, text, text, text, text, uuid)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.set_organization_group_role_anchor(uuid, uuid, text, uuid, boolean)'::regprocedure)) is distinct from 'e3df7292bd031507188e2dfbcca69e27' then
    raise exception 'unreviewed predecessor: public.set_organization_group_role_anchor(uuid, uuid, text, uuid, boolean)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.get_organization_intelligence_snapshot(text)'::regprocedure)) is distinct from '1b5441e3f87bee60e31a6d043e81a3cf' then
    raise exception 'unreviewed predecessor: public.get_organization_intelligence_snapshot(text)' using errcode='55000';
  end if;

end;
$predecessors$;

CREATE OR REPLACE FUNCTION public.set_member_chapter_role(p_user_id uuid, p_chapter_id text, p_role text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid(),p_user_id],array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target_org uuid;
  org_admin boolean;
  role_key text := p_user_id::text || ':' || p_role || ':' || p_chapter_id;
  before_state jsonb;
  role_rows integer := 0;
  changed boolean := false;
begin
  if caller is null then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('steward', 'organizer', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp', 'secretary', 'records', 'treasurer', 'roster') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  select c.organization_id into target_org
  from public.chapters c
  where c.id = p_chapter_id;
  if target_org is null then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  -- #14531: the roster office is granted and revoked only from a full session
  -- at aal2 with a second factor, and granted only while its switch is on
  -- (held means it does not exist).
  if p_role = 'roster' then
    perform private.member_pin_require_full_session();
    if not private.roster_office_session() then
      raise exception 'second factor required' using errcode = '42501';
    end if;
    if coalesce(p_enabled, false)
       and not private.organization_feature_enabled(target_org, 'features.member_invitations.roster_office') then
      raise exception 'unknown role' using errcode = '22023';
    end if;
  end if;

  -- #14659: a Regional rep is given a region, never a
  -- chapter. Granting the chapter role is refused before any lock or write;
  -- removing an old chapter grant still works.
  if p_role='regional_rep' and p_enabled is distinct from false then
    raise exception 'A Regional rep is given a region by an Advisor or admin, not a chapter. Nothing was changed.' using errcode='22023';
  end if;
  if p_role='regional_rep' then
    perform private.require_region_manager(target_org,p_role);
    if p_user_id=caller or p_enabled is null then
      raise exception 'another active member required' using errcode='42501';
    end if;
  end if;
  -- Reject implausible callers without letting them wait on an admin lock.
  org_admin := (private.has_organization_role(target_org, array['admin']) or (p_role='regional_rep' and private.has_organization_role(target_org, array['advisor'])));
  if not org_admin and p_chapter_id is distinct from private.current_member_chapter() then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  if not org_admin and not (private.member_has_chapter_role(p_chapter_id, array['admin']) or (p_role in ('secretary','records','treasurer') and private.member_has_chapter_role(p_chapter_id,array['vp']))) then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || target_org::text, 509));

  -- All authoritative authorization and target-membership checks occur after
  -- the tenant authorization lock. This prevents a queued chapter-admin grant
  -- from restoring authority revoked by the transaction ahead of it.
  org_admin := (private.has_organization_role(target_org, array['admin']) or (p_role='regional_rep' and private.has_organization_role(target_org, array['advisor'])));
  if not org_admin and p_chapter_id is distinct from private.current_member_chapter() then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  if not org_admin and not (private.member_has_chapter_role(p_chapter_id, array['admin']) or (p_role in ('secretary','records','treasurer') and private.member_has_chapter_role(p_chapter_id,array['vp']))) then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.member_chapter_memberships m
    where m.user_id = p_user_id and m.chapter_id = p_chapter_id and m.status = 'active'
  ) then
    raise exception 'active chapter membership required' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.organization_memberships om
    where om.user_id = p_user_id and om.organization_id = target_org and om.status = 'active'
  ) then
    raise exception 'active organization membership required' using errcode = '22023';
  end if;
  if p_role='steward' and coalesce(p_enabled,false) then
    raise exception 'steward requires an explicit chapter unit; use set_member_access_role' using errcode='22023';
  end if;
  before_state := private.learning_membership_state('public.member_role_chapters', role_key);

  if coalesce(p_enabled, false) then
    insert into public.member_roles (user_id, role, granted_by, chapter_id)
    values (p_user_id, p_role, caller, p_chapter_id)
    on conflict (user_id, role) do nothing;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    insert into public.member_role_chapters (user_id, role, chapter_id, granted_by)
    values (p_user_id, p_role, p_chapter_id, caller)
    on conflict (user_id, role, chapter_id) do nothing;
    get diagnostics role_rows = row_count;
    changed := changed or role_rows > 0;
  else
    if p_role = 'admin' and p_user_id = caller and p_chapter_id = private.current_member_chapter() then
      raise exception 'an admin cannot remove the active admin role from this session' using errcode = '22023';
    end if;
    delete from public.member_role_chapters
    where user_id = p_user_id and role = p_role and chapter_id = p_chapter_id;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    -- #8311: drop or repoint a legacy role row whose chapter lost the role.
    perform private.reconcile_legacy_member_roles(p_user_id, p_role);
  end if;

  insert into public.member_admin_audit (actor, action, target_user, detail)
  values (caller, case when coalesce(p_enabled, false) then 'grant_role' else 'revoke_role' end,
    p_user_id, pg_catalog.jsonb_build_object('role', p_role, 'chapterId', p_chapter_id, 'changed', changed));
  if coalesce(pg_catalog.current_setting('sg.learning_role_scope_writer', true), '') <> '1' then
    if coalesce(p_enabled, false) then
      perform private.learning_membership_journal('chapter_role_grant', 'public.member_role_chapters', role_key, before_state);
    else
      perform private.learning_membership_journal('chapter_role_revoke', 'public.member_role_chapters', role_key, before_state);
    end if;
  end if;
  return pg_catalog.jsonb_build_object(
    'userId', p_user_id, 'chapterId', p_chapter_id, 'role', p_role,
    'enabled', coalesce(p_enabled, false));
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_member_invitation(p_email text, p_full_name text, p_chapter_id text, p_initial_role text, p_locale text, p_token_hash text, p_unit_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.require_member_invitation_inviter_chapter();
  target_chapter text := pg_catalog.btrim(coalesce(p_chapter_id, ''));
  clean_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  clean_name text := pg_catalog.btrim(coalesce(p_full_name, ''));
  clean_role text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_initial_role, ''))), '');
  clean_locale text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_locale, '')));
  clean_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_token_hash, '')));
  name_parts text[];
  clean_first text;
  clean_initials text;
  invitation_row public.member_invitations%rowtype;
  as_admin boolean;
begin
  if caller is null
     or not (private.member_has_chapter_role(caller_chapter, array['admin'])
             or private.member_invitation_chapter_presided(caller_chapter)) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  -- An admin may invite into any chapter they administer in the selected
  -- organization. A chapter President may invite only into a chapter they
  -- preside over, and only as a plain member (owner decision, October 4,
  -- 2026). The desk gate above already holds the organization-role lock.
  as_admin := private.member_invitation_chapter_administrable(target_chapter);
  if not as_admin and (clean_role is not null
     or not private.member_invitation_chapter_presided(target_chapter)) then
    raise exception 'invitation not permitted' using errcode = '42501';
  end if;

  if clean_role is not null and (coalesce(auth.jwt()->>'aal','')<>'aal2' or not private.has_second_factor(caller)) then raise exception 'two-step sign-in required for starting access' using errcode='42501'; end if;

  -- #14659: no Regional rep starting access.
  if clean_role='regional_rep' then
    raise exception 'A Regional rep is given a region by an Advisor or admin, not a chapter. Nothing was changed.' using errcode='22023';
  end if;
  if clean_role='steward' and p_unit_id is null then
    raise exception 'steward invitation requires a chapter unit' using errcode='22023';
  end if;
  if p_unit_id is not null and not exists(select 1 from private.chapter_units
      where id=p_unit_id and chapter_id=target_chapter and organization_id=private.current_member_organization()) then
    raise exception 'unit outside invitation chapter' using errcode='42501';
  end if;
  -- Count before duplicate/existing-account branches. Those branches must not
  -- be a free unbounded address-probing endpoint.
  if not private.consume_member_invitation_admin_limit(
    'admin:' || caller::text, 'create-hour', private.organization_limit(private.current_member_organization(), 'limits.security.invitation_admin_hourly'), interval '1 hour'
  ) or not private.consume_member_invitation_admin_limit(
    'chapter:' || target_chapter, 'chapter-day', private.organization_limit(private.current_member_organization(), 'limits.security.invitation_chapter_daily'), interval '1 day'
  ) then
    raise exception 'invitation rate limited' using errcode = 'P0001';
  end if;

  if pg_catalog.char_length(clean_email) not between 3 and 254
     or clean_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or pg_catalog.char_length(clean_name) not between 2 and 120
     or clean_name ~ '[[:cntrl:]]'
     or clean_hash !~ '^[0-9a-f]{64}$'
     or clean_locale not in ('en', 'es')
     or (clean_role is not null and clean_role not in ('steward', 'organizer', 'coordinator', 'regional_rep', 'advisor', 'vp', 'admin', 'secretary', 'records', 'treasurer')) then
    raise exception 'invalid invitation request' using errcode = '22023';
  end if;

  name_parts := pg_catalog.regexp_split_to_array(clean_name, '[[:space:]]+');
  clean_first := name_parts[1];
  clean_initials := pg_catalog.upper(
    pg_catalog.left(clean_first, 1)
    || case when pg_catalog.array_length(name_parts, 1) > 1
       then pg_catalog.left(name_parts[pg_catalog.array_length(name_parts, 1)], 1)
       else '' end
  );

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-invitation-email:' || clean_email, 509)
  );

  perform private.expire_member_invitation_email(clean_email);

  if exists (
    select 1 from auth.users u
    where pg_catalog.lower(pg_catalog.btrim(coalesce(u.email, ''))) = clean_email
  ) or exists (
    select 1 from public.member_invitations i
    where i.normalized_email = clean_email and i.status in ('pending', 'accepting')
  ) then
    return pg_catalog.jsonb_build_object('accepted', true, 'send', false);
  end if;

  insert into public.member_invitations
    (normalized_email, full_name, first_name, initials, chapter_id,
     initial_role, locale, token_hash, status, delivery_version, invited_by,
     expires_at)
  values
    (clean_email, clean_name, clean_first, clean_initials, target_chapter,
     clean_role, clean_locale, clean_hash, 'pending', 1, caller,
     clock_timestamp() + interval '15 minutes')
  returning * into invitation_row;
  if p_unit_id is not null then
    insert into private.member_invitation_units(invitation_id,unit_id) values(invitation_row.id,p_unit_id);
  end if;
  perform private.learning_journal_append('invitation_send', 'public.member_invitations', invitation_row.id::text);

  perform private.audit_member_invitation(
    invitation_row.id, target_chapter, caller, 'invite_requested',
    pg_catalog.jsonb_build_object('chapterId', target_chapter,
      'initialRole', clean_role, 'locale', clean_locale,
      'deliveryVersion', invitation_row.delivery_version)
  );

  return pg_catalog.jsonb_build_object(
    'accepted', true,
    'send', true,
    'invitationId', invitation_row.id,
    'deliveryVersion', invitation_row.delivery_version,
    'expiresAt', invitation_row.expires_at
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_organization_group_role_anchor(p_organization_id uuid, p_user_id uuid, p_role text, p_group_id uuid, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  changed integer;
begin
  -- #14654 (r9o1): only the Regional rep role is assigned a region here. The
  -- steward, coordinator, advisor and President roles never were (the website
  -- sends only regional_rep), and a steward anchor would grant whole-chapter
  -- steward coverage around the unit-required steward rule. Removing an
  -- assignment still works for those roles (#14809 gate r1o4), so a row the
  -- 175000 version wrote can be cleaned up; only adding one is refused.
  if p_role is distinct from 'regional_rep' and p_enabled is distinct from false then
    raise exception 'Only the Regional rep role can be assigned a region. Nothing was changed.' using errcode='22023';
  end if;
  perform private.lock_case_graph(array[auth.uid(),p_user_id],array[]::uuid[]);
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,p_role);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:' || p_organization_id::text,509));
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,p_role);
  if p_enabled is null or p_user_id=(select auth.uid()) or not exists (
    select 1 from public.organization_role_grants r
    join public.organization_memberships m using (organization_id,user_id)
    join private.organization_groups g on g.organization_id=r.organization_id
    where r.organization_id=p_organization_id and r.user_id=p_user_id and r.role=p_role
      and m.status='active' and g.id=p_group_id
      and (not p_enabled or (g.parent_id is not null and
        (p_role <> 'regional_rep' or (g.chapter_id is null and g.unit_id is null))))
  ) then raise exception 'active role and eligible group required' using errcode='42501'; end if;
  -- #14659: an Advisor (not an admin) who holds
  -- assigned advisor groups assigns a region only at or below one of them;
  -- an Advisor with none may assign any region in the organization.
  if p_enabled and not private.has_organization_role(p_organization_id,array['admin'])
    and exists(select 1 from private.organization_group_steward_roots own
      where own.organization_id=p_organization_id and own.user_id=(select auth.uid()) and own.role='advisor')
    and not exists(
      with recursive up as (
        select g.id,g.parent_id from private.organization_groups g
        where g.organization_id=p_organization_id and g.id=p_group_id
        union
        select g.id,g.parent_id from up join private.organization_groups g
          on g.organization_id=p_organization_id and g.id=up.parent_id
      )
      select 1 from up join private.organization_group_steward_roots own
        on own.organization_id=p_organization_id and own.group_id=up.id
       and own.user_id=(select auth.uid()) and own.role='advisor')
  then raise exception 'That region is outside the groups you advise. Choose a region at or below one of them. Nothing was changed.' using errcode='42501'; end if;
  if p_enabled then
    insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id)
    values(p_organization_id,p_user_id,p_role,p_group_id) on conflict do nothing;
  else
    delete from private.organization_group_steward_roots
    where organization_id=p_organization_id and user_id=p_user_id and role=p_role and group_id=p_group_id;
  end if;
  get diagnostics changed = row_count;
  if changed>0 then
    perform private.mi1_write_tenant_audit(p_organization_id,'group_role_anchor_changed',
      jsonb_build_object('userId',p_user_id,'role',p_role,'entityType','group','entityId',p_group_id,
        'action',case when p_enabled then 'assign' else 'remove' end));
  end if;
  return jsonb_build_object('changed',changed>0);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_organization_intelligence_snapshot(p_selected_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_require_selected_organization();
  neuro_on boolean;
  region_chapters text[] := array[]::text[];
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if p_selected_hat not in ('steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp')
     or not private.has_organization_role(org, array[p_selected_hat]) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- REQ-UNIONGROUND-NEURO-MAP-ORGANIZATION-SWITCH-20261112: with the Neuro Map
  -- switched off no relationship graph and no topic progress leave the server.
  neuro_on := private.organization_feature_enabled(org, 'features.intelligence.neuro_map') is true;
  -- #14659: under the Regional rep hat the Neuro
  -- Map names, links and topic progress cover only members active in a
  -- chapter the rep's assigned region covers; with no region, none.
  if p_selected_hat = 'regional_rep' then
    region_chapters := coalesce(array(select c.id from public.chapters c
      where c.organization_id = org and private.regional_chapter_covers(org, c.id)), array[]::text[]);
  end if;
  return pg_catalog.jsonb_build_object(
    'organizationId', org,
    'generatedAt', pg_catalog.now(),
    'neuroMapEnabled', neuro_on,
    'chartNodes', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', n.id, 'chapterId', n.chapter_id, 'chartKind', n.chart_kind,
        'nodeKind', n.node_kind, 'parentId', n.parent_id, 'label', n.label,
        'subtitle', n.subtitle, 'positionX', n.position_x, 'positionY', n.position_y,
        'sortOrder', n.sort_order,
        -- REQ-UNIONGROUND-TENANT-ORG-CHART-BASELINE-20261030: the stored seat
        -- state the editor changes, and the provenance it was judged against.
        'vacant', n.vacant, 'seatStatus', n.seat_status,
        'seatStatusReviewedOn', n.seat_status_reviewed_on,
        'sourceLabel', n.source_label, 'sourceAsOf', n.source_as_of
      ) order by n.chart_kind, n.sort_order, n.label, n.id)
      from (
        select scoped.*
        from public.organization_chart_nodes scoped
        where scoped.organization_id = org
        order by scoped.chart_kind, scoped.sort_order, scoped.label, scoped.id
        limit 5000
      ) n
    ), '[]'::jsonb),
    'relationshipNodes', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', scoped.user_id, 'label', scoped.full_name, 'chapterId', scoped.own_chapter_id,
        'roleLabel', p.role_line
      ) order by scoped.full_name, scoped.user_id)
      from (
        select m.user_id, profile.full_name, own_chapter.id as own_chapter_id
        from public.organization_memberships m
        join public.member_profiles profile on profile.id = m.user_id
        -- #8368: the selected chapter only when it belongs to this organization.
        left join public.chapters own_chapter
          on own_chapter.id = profile.chapter_id and own_chapter.organization_id = org
        where neuro_on and m.organization_id = org and m.status = 'active'
          and (p_selected_hat <> 'regional_rep' or exists (select 1 from public.member_chapter_memberships cm
            where cm.user_id = m.user_id and cm.status = 'active' and cm.chapter_id = any(region_chapters)))
        order by profile.full_name, m.user_id
        limit 5000
      ) scoped
      join public.member_profiles p on p.id = scoped.user_id
    ), '[]'::jsonb),
    'relationships', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', r.id, 'sourceId', r.source_user_id, 'targetId', r.target_user_id,
        'kind', r.relationship_kind, 'strength', r.strength
      ) order by r.updated_at desc, r.id)
      from (
        select scoped.*
        from public.organization_relationships scoped
        where neuro_on and scoped.organization_id = org
          and (p_selected_hat <> 'regional_rep' or exists (select 1 from public.member_chapter_memberships cm
            where cm.user_id = scoped.source_user_id and cm.status = 'active' and cm.chapter_id = any(region_chapters)))
          and (p_selected_hat <> 'regional_rep' or exists (select 1 from public.member_chapter_memberships cm
            where cm.user_id = scoped.target_user_id and cm.status = 'active' and cm.chapter_id = any(region_chapters)))
        order by scoped.updated_at desc, scoped.id
        limit 5000
      ) r
    ), '[]'::jsonb),
    'topicProgress', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'memberId', t.member_user_id, 'topicKey', t.topic_key,
        'topicLabel', t.topic_label, 'state', t.progress_state,
        'progress', t.progress
      ) order by t.topic_label, t.member_user_id)
      from (
        select scoped.*
        from public.organization_topic_progress scoped
        where neuro_on and scoped.organization_id = org
          and (p_selected_hat <> 'regional_rep' or exists (select 1 from public.member_chapter_memberships cm
            where cm.user_id = scoped.member_user_id and cm.status = 'active' and cm.chapter_id = any(region_chapters)))
        order by scoped.topic_label, scoped.member_user_id
        limit 5000
      ) t
    ), '[]'::jsonb),
    'timeline', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', e.id, 'chapterId', e.chapter_id, 'kind', e.event_kind,
        'title', e.title, 'detail', e.detail, 'effectiveOn', e.effective_on,
        'endedOn', e.ended_on, 'amountCents', e.amount_cents,
        'amountBasis', e.amount_basis, 'sourceLabel', e.source_label,
        'sourceAsOf', e.source_as_of
      ) order by e.effective_on desc, e.id desc)
      from (
        select scoped.*
        from public.organization_timeline_events scoped
        where scoped.organization_id = org
        order by scoped.effective_on desc, scoped.id desc
        limit 5000
      ) e
    ), '[]'::jsonb)
  );
end;
$function$;

-- Refresh the lifecycle trigger receipts of any redefined function the
-- account-lifecycle trigger surface reaches; add none.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'public.set_member_chapter_role(uuid, text, text, boolean)'::regprocedure,
     'public.create_member_invitation(text, text, text, text, text, text, uuid)'::regprocedure,
     'public.set_organization_group_role_anchor(uuid, uuid, text, uuid, boolean)'::regprocedure,
     'public.get_organization_intelligence_snapshot(text)'::regprocedure)
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;

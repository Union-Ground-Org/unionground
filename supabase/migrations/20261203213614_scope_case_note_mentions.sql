-- #9307: chapter staff can be mentioned only when the case falls within
-- their current scope and identity permissions. Keep the picker and write
-- check in sync. Preserve caller authorization, ACLs and note behavior.
begin;
set local search_path = pg_catalog, public;

do $check_predecessors$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_case_note_mention_candidates(uuid)'::regprocedure)) is distinct from '45c67052355dfe5b025a9b78537abe77' then
    raise exception 'unreviewed predecessor: public.list_case_note_mention_candidates(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.casework_add_case_note(uuid,text,uuid[])'::regprocedure)) is distinct from '23661b110a402c361748a02275121cd2' then
    raise exception 'unreviewed predecessor: public.casework_add_case_note(uuid,text,uuid[])' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.actor_role_covers_member(uuid,text,text,uuid,boolean)'::regprocedure)) is distinct from '9697b44091d72ea445067ad755892e27' then
    raise exception 'unreviewed authorization source: private.actor_role_covers_member(uuid,text,text,uuid,boolean)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.actor_case_scope_and_identity_allowed(uuid,public.member_cases)'::regprocedure)) is distinct from '68f51651a507c5fbbea71aabbbb63993' then
    raise exception 'unreviewed authorization source: private.actor_case_scope_and_identity_allowed(uuid,public.member_cases)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.organization_steward_scope_allows(uuid,text,uuid)'::regprocedure)) is distinct from '14ded807e4a8fdd6d78361380315fef6' then
    raise exception 'unreviewed authorization source: private.organization_steward_scope_allows(uuid,text,uuid)' using errcode = '55000';
  end if;
end;
$check_predecessors$;

-- Recipient eligibility uses the current case scope and role checks.
-- Only the role check's MFA predicate differs: the author cannot attest
-- to the recipient's key from the author's own request session.
CREATE OR REPLACE FUNCTION private.case_note_mention_role_covers_member(p_actor uuid, p_chapter text, p_role text, p_target uuid, p_grievance boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select exists(select 1 from public.chapters c
    join public.organizations organization on organization.id=c.organization_id and organization.status='active'
    join public.organization_memberships actor_org on actor_org.organization_id=c.organization_id and actor_org.user_id=p_actor and actor_org.status='active'
    left join public.organization_memberships target_org on target_org.organization_id=c.organization_id and target_org.user_id=p_target and target_org.status='active'
    left join public.member_chapter_memberships target on target.chapter_id=c.id and target.user_id=p_target and target.status='active'
    where c.id=p_chapter
      and private.steward_reader_second_factor(p_actor, c.organization_id)
      and (p_target is null or (target_org.user_id is not null and target.user_id is not null)) and (
      exists(select 1 from public.organization_role_grants r
        where r.organization_id=c.organization_id and r.user_id=p_actor and r.role=p_role
          and (p_role<>'steward' or exists (
            -- The outer query already checked active organization and target
            -- memberships and the recipient's MFA. Check the organization
            -- steward assignment without applying the caller's MFA again.
            select 1 from private.steward_assignment_scopes(p_actor,c.id) scope
            where scope.user_id=p_actor and scope.chapter_id=c.id and scope.role='steward'
              and (scope.legacy_chapter_coverage or (p_target is not null
                and private.chapter_unit_has_member(scope.unit_id,scope.chapter_id,p_target))))))
      or exists(select 1 from public.member_role_chapters r
        join public.member_chapter_memberships actor on actor.user_id=r.user_id and actor.chapter_id=r.chapter_id and actor.status='active'
        left join (select * from private.steward_assignment_scopes(p_actor,null) where not legacy_chapter_coverage) scope on scope.user_id=r.user_id and scope.chapter_id=r.chapter_id and scope.role=r.role
        where r.user_id=p_actor and r.chapter_id=c.id and r.role=p_role and (
          scope.user_id is null
          or private.chapter_unit_has_member(scope.unit_id,c.id,p_target)
          or exists(select 1 from private.chapter_committees committee
            join private.chapter_committee_members m on m.committee_id=committee.id and m.chapter_id=committee.chapter_id
            where committee.id=scope.committee_id and committee.chapter_id=c.id and m.user_id=p_target
              and committee.starts_on<=private.chapter_local_day(committee.chapter_id) and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id))
              and (not p_grievance or committee.grievance_access))))))
  );
end;
$function$;
revoke all on function private.case_note_mention_role_covers_member(uuid, text, text, uuid, boolean) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.case_note_mention_scope_and_identity_allowed(p_actor uuid, p_case public.member_cases)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  -- Existing unscoped, unmarked cases keep their established read cost. CASE
  -- makes the expensive role composition conditional even under SQL planning.
  select coalesce(case when p_case.user_id=p_actor then true
    -- #8589 re-final and stage 148: an organization steward grant with no
    -- assignment in the case's chapter (one created after the backfill) is not
    -- coverage there, unless a live case-access chapter role, a higher
    -- organization role or an explicit grant to this case reaches it.
    when private.organization_steward_unassigned(p_actor,p_case.chapter_id)
      and not exists(select 1 from public.casework_access_grants access_grant
        where access_grant.case_id=p_case.id and access_grant.grantee_user_id=p_actor and access_grant.revoked_at is null) then false
    when not exists(select 1 from (select * from private.steward_assignment_scopes(p_actor,null) where not legacy_chapter_coverage) s where s.user_id=p_actor)
      and not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=p_case.id) then true
    else (
    (not exists(select 1 from (select * from private.steward_assignment_scopes(p_actor,null) where not legacy_chapter_coverage) s where s.user_id=p_actor)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'steward',p_case.user_id,true)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'coordinator',p_case.user_id,true)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'advisor',p_case.user_id,true)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'admin',p_case.user_id,true)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'vp',p_case.user_id,true)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'steward',null,true)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'coordinator',null,true)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'advisor',null,true)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'admin',null,true)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'vp',null,true))
    -- A separate chapter-wide grant continues to cover retained cases whose
    -- owner no longer has a live membership. Scoped grants never cover null.
    and (not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=p_case.id)
      or (p_case.steward_user_id=p_actor and (private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'steward',p_case.user_id,true) or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'steward',null,true)))
      or (p_case.coordinator_user_id=p_actor and (private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'coordinator',p_case.user_id,true) or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'coordinator',null,true)))
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'advisor',p_case.user_id,true)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'admin',p_case.user_id,true)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'vp',p_case.user_id,true)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'advisor',null,true)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'admin',null,true)
      or private.case_note_mention_role_covers_member(p_actor,p_case.chapter_id,'vp',null,true))) end,false)
  );
end;
$function$;
revoke all on function private.case_note_mention_scope_and_identity_allowed(uuid, public.member_cases) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.list_case_note_mention_candidates(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_case public.member_cases%rowtype;
  v_chapter text;
begin
  perform private.casework_require_mfa();
  if not private.casework_staff_can_read(p_case_id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  select * into strict v_case from public.member_cases where id = p_case_id;
  -- #8311: the case's own stored chapter, never its owner's selected one.
  v_chapter := v_case.chapter_id;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', eligible.user_id,
      'fullName', eligible.full_name,
      'roles', eligible.roles
    ) order by eligible.full_name, eligible.user_id)
    from (
      select staff.user_id, p.full_name, pg_catalog.to_jsonb(staff.roles) as roles
      from (
        select candidate.user_id,
               array(select held.role from pg_catalog.unnest(private.chapter_staff_roles(candidate.user_id, v_chapter)) held(role)
                     where held.role in ('steward', 'coordinator') order by held.role) as roles
        from (
          select rc.user_id from public.member_role_chapters rc
          where rc.chapter_id = v_chapter and rc.role in ('steward', 'coordinator')
          union
          select r.user_id from public.member_roles r
          where r.chapter_id = v_chapter and r.role in ('steward', 'coordinator')
          union
          select g.user_id from public.organization_role_grants g
          join public.chapters ch on ch.id = v_chapter and ch.organization_id = g.organization_id
          where g.role in ('steward', 'coordinator')
        ) candidate
      ) staff
      join public.member_profiles p on p.id = staff.user_id
      where pg_catalog.cardinality(staff.roles) > 0
        and private.case_note_mention_scope_and_identity_allowed(staff.user_id, v_case)
      order by p.full_name, staff.user_id
      limit 200
    ) eligible
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_add_case_note(p_case_id uuid, p_body text, p_mention_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  v_case public.member_cases%rowtype;
  v_chapter text;
  v_body text;
  v_mentions uuid[];
  v_mention_count integer;
  v_inserted public.member_case_updates%rowtype;
  v_actor text;
  v_recipient uuid;
begin
  -- Case graph gate first, before any declaration initializer, authorization
  -- read or row acquisition: this routine writes member_case_updates and
  -- member_notifications, both of which sit inside the account/case graph.
  perform private.lock_case_graph(array[(select auth.uid())], array[p_case_id]);
  v_body := pg_catalog.btrim(coalesce(p_body, ''));
  v_case := private.coordinator_case_for_update(p_case_id);
  if pg_catalog.char_length(v_body) not between 1 and 4000 then
    raise exception 'note must be 1-4000 characters' using errcode = '22023';
  end if;

  -- Self-mentions are dropped rather than rejected: a coordinator typing their
  -- own name is not an error, it is just not a notification.
  select pg_catalog.array_agg(distinct candidate.id) into v_mentions
  from pg_catalog.unnest(coalesce(p_mention_ids, '{}'::uuid[])) as candidate(id)
  where candidate.id is not null and candidate.id <> (select auth.uid());
  v_mentions := coalesce(v_mentions, '{}'::uuid[]);
  v_mention_count := coalesce(pg_catalog.array_length(v_mentions, 1), 0);
  if v_mention_count > 10 then
    raise exception 'a note mentions at most 10 people' using errcode = '22023';
  end if;

  -- #8311: the case's own stored chapter, never its owner's selected one.
  v_chapter := v_case.chapter_id;
  if exists (
    select 1
    from pg_catalog.unnest(v_mentions) as mention(id)
    where not exists (
      select 1
      where private.chapter_staff_roles(mention.id, v_chapter) && array['steward', 'coordinator']
        and private.case_note_mention_scope_and_identity_allowed(mention.id, v_case)
    )
  ) then
    raise exception 'mentioned person is outside the case chapter' using errcode = '23514';
  end if;

  insert into public.member_case_updates(case_id, user_id, body, mentioned_user_ids)
  values (v_case.id, v_case.user_id, v_body, v_mentions)
  returning * into v_inserted;

  insert into public.coordinator_case_audit(case_id, user_id, actor_id, action, after_value)
  values (v_case.id, v_case.user_id, (select auth.uid()), 'note_added',
    pg_catalog.jsonb_build_object('updateId', v_inserted.id, 'body', v_inserted.body, 'mentionCount', v_mention_count));

  insert into public.casework_audit_events(
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
    'note_added', 'case_update', v_inserted.id,
    pg_catalog.jsonb_build_object('mentionCount', v_mention_count));

  if v_mention_count > 0 then
    select coalesce(p.full_name, 'A staff member') into v_actor
    from public.member_profiles p where p.id = (select auth.uid());
    foreach v_recipient in array v_mentions loop
      perform private.notify_member(v_recipient, 'case.note.mention',
        pg_catalog.jsonb_build_object('name', coalesce(v_actor, 'A staff member')), 'cases');
    end loop;
    insert into public.casework_audit_events(
      organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
      'note_mentioned', 'case_update', v_inserted.id,
      pg_catalog.jsonb_build_object('mentionCount', v_mention_count));
  end if;

  perform private.learning_journal_append('case_note_add', 'public.member_case_updates', v_inserted.id::text, null,
    private.learning_fingerprint(private.learning_case_note_state(v_inserted.id)), null, '{}'::jsonb);
  return pg_catalog.jsonb_build_object(
    'id', v_inserted.id, 'caseId', v_inserted.case_id, 'body', v_inserted.body,
    'mentionedUserIds', pg_catalog.to_jsonb(v_mentions), 'createdAt', v_inserted.created_at);
end;
end;
$function$;

notify pgrst, 'reload schema';

commit;

-- REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (Refs #12411).
-- Organization analytics layouts: delete_organization_analytics_layout now
-- archives the layout (archived_at) and keeps its saved name, scope, chapter
-- and chart spec. The owner, or an organization admin for chapter and
-- organization layouts, lists archived layouts and restores one after the
-- same checks a save makes today. Restore only clears the archive marker:
-- it publishes, sends, schedules and grants nothing. Archived layouts stay
-- out of the analytics workspace, the save path's edit lookup and its
-- creation bounds, and a direct table read sees only live layouts. Account
-- erasure still removes every layout of the erased owner (owner_user_id
-- on delete cascade), archived or not.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- Fail before any write if Main changed under this migration: the three replaced
-- definitions must be the reviewed installed ones (pg_get_functiondef md5).
do $review$
declare
  r record;
  new_signature text;
begin
  for r in select * from (values
    ('public.get_organization_analytics_workspace()', 'f5c462fc977e7da65a7721c114d649f5'),
    ('public.save_organization_analytics_layout(uuid,text,text,text,jsonb,uuid)', '9eca1259ee450a76219b49fc906d00e2'),
    ('public.delete_organization_analytics_layout(uuid,uuid)', '2b7e65ee98e85b157492b4eb0586270c')
  ) as reviewed(signature, definition_md5) loop
    if pg_catalog.to_regprocedure(r.signature) is null
       or pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(r.signature)))
          is distinct from r.definition_md5 then
      raise exception 'unreviewed predecessor: %', r.signature using errcode = '55000';
    end if;
  end loop;
  foreach new_signature in array array[
    'public.list_archived_organization_analytics_layouts(timestamptz,uuid)',
    'public.restore_organization_analytics_layout(uuid,uuid)'
  ] loop
    if pg_catalog.to_regprocedure(new_signature) is not null then
      raise exception 'new function already exists: %', new_signature using errcode = '55000';
    end if;
  end loop;
  if exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = 'public.organization_analytics_layouts'::regclass
      and a.attname = 'archived_at' and not a.attisdropped
  ) then
    raise exception 'organization_analytics_layouts.archived_at already exists' using errcode = '55000';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid = 'public.organization_analytics_layout_events'::regclass
      and c.conname = 'organization_analytics_layout_events_action_check'
      and pg_catalog.pg_get_constraintdef(c.oid) like '%''deleted''%'
      and pg_catalog.pg_get_constraintdef(c.oid) not like '%''archived''%'
  ) then
    raise exception 'unreviewed organization_analytics_layout_events action check' using errcode = '55000';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid = 'private.organization_analytics_idempotency_receipts'::regclass
      and c.conname = 'organization_analytics_idempotency_receipts_operation_check'
      and pg_catalog.pg_get_constraintdef(c.oid) like '%''delete_layout''%'
      and pg_catalog.pg_get_constraintdef(c.oid) not like '%''restore_layout''%'
  ) then
    raise exception 'unreviewed organization_analytics_idempotency_receipts operation check' using errcode = '55000';
  end if;
end;
$review$;

-- null = live. No archived_by column: the content-free layout history
-- (organization_analytics_layout_events) already records who archived and
-- who restored, so this adds no account reference to the case graph.
alter table public.organization_analytics_layouts
  add column archived_at timestamptz;

comment on column public.organization_analytics_layouts.archived_at is
  'When the layout was archived (null = live). Archived layouts keep their content, stay out of the workspace and the creation bounds, and are listed and restored only through their RPCs (#12411).';

create index organization_analytics_layouts_archived_idx
  on public.organization_analytics_layouts (organization_id, archived_at desc, id desc)
  where archived_at is not null;

alter table public.organization_analytics_layout_events
  drop constraint organization_analytics_layout_events_action_check,
  add constraint organization_analytics_layout_events_action_check
    check (action in ('created', 'updated', 'deleted', 'archived', 'restored'));

alter table private.organization_analytics_idempotency_receipts
  drop constraint organization_analytics_idempotency_receipts_operation_check,
  add constraint organization_analytics_idempotency_receipts_operation_check
    check (operation in ('save_layout', 'delete_layout', 'restore_layout'));

create policy organization_analytics_layouts_active_only
  on public.organization_analytics_layouts
  as restrictive for select to authenticated
  using (archived_at is null);

comment on policy organization_analytics_layouts_active_only on public.organization_analytics_layouts is
  'Direct layout reads see live layouts only. Archived layouts are read through list_archived_organization_analytics_layouts (#12411).';

-- The newest workspace reader (20261202154322), verbatim except that its
-- layout list skips archived layouts.
CREATE OR REPLACE FUNCTION public.get_organization_analytics_workspace()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
declare
  org uuid := private.mi1_require_selected_organization();
  generated timestamptz := pg_catalog.now();
  privacy_threshold integer := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  health_threshold integer := private.organization_limit(org, 'limits.analytics.chapter_health_cohort_floor');
  actor uuid := (select auth.uid());
  may_read_unassigned boolean;
  scoped_actor boolean;
  default_steward_chapters text[];
  org_case_reader boolean;
  staff_chapters text[];
  roster_limited boolean;
  roster_chapters text[];
begin
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if org is null then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Necessary candidate condition only, never an authorization result.
  -- Deliberately retain roles in ANY tenant/chapter (including inactive or
  -- otherwise unusable grants): false positives still reach the shared final
  -- predicate. All current organization, chapter and legacy role sources are
  -- included. Assignment is checked per case below.
  may_read_unassigned := exists (
    select 1 from public.organization_role_grants g
    where g.user_id = actor
      and g.role = any(array['coordinator','advisor','admin','vp'])
  ) or exists (
    select 1 from public.member_role_chapters g
    where g.user_id = actor
      and g.role = any(array['coordinator','advisor','admin','vp'])
  ) or exists (
    select 1 from public.member_roles g
    where g.user_id = actor
      and g.role = any(array['coordinator','advisor','admin','vp'])
  );

  -- Cached ordinary-steward authorization. The enclosing roster query
  -- already proves the target's active chapter and organization memberships.
  -- Scoped actors, private identities and legacy exceptions use the oracle.
  scoped_actor := exists(select 1 from (select * from private.steward_assignment_scopes(actor,null) where not legacy_chapter_coverage) scope where scope.user_id=actor);
  default_steward_chapters := array(
        select ch.id from public.chapters ch
        left join private.chapter_access_policies target_policy on target_policy.chapter_id=ch.id
        where ch.organization_id=org
          and coalesce(target_policy.steward_grievances,true)
          and (not private.staff_mfa_required(ch.organization_id) or private.has_second_factor(actor))
          and (private.chapter_organization_role_allowed(ch.id,array['steward'])
            or private.member_has_chapter_role(ch.id,array['steward'])
            or exists(select 1 from public.member_role_chapters r
              join public.chapters source on source.id=r.chapter_id and source.organization_id=ch.organization_id
              join public.member_chapter_memberships source_member on source_member.chapter_id=r.chapter_id and source_member.user_id=r.user_id and source_member.status='active'
              join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
              where r.user_id=actor and r.role='steward' and private.member_has_chapter_role(r.chapter_id,array['steward'])))
      );

  -- BUG-UNIONGROUND-SAMPLE-ANALYTICS-PANELS-TIME-OUT-20261030: for an
  -- organization advisor, administrator or leader, every per-case clause of
  -- private.casework_staff_can_access except the chapter staff-role test is
  -- already met by that organization role, so the per-case call (about 16 ms
  -- each at demo scale, one per active case) reduces to membership in
  -- the chapters where private.actor_has_chapter_staff_role holds. Both are
  -- read once here, after lock_case_graph_read, with the same helpers and
  -- arguments the shared predicate uses; every other caller keeps the shared
  -- predicate per case.
  -- Scoped access: the shortcut applies only to an unscoped actor and a case
  -- with no identity privacy, where private.case_scope_and_identity_allowed
  -- is already true; every other case keeps the read oracle below.
  org_case_reader := private.has_organization_role(org, array['advisor','admin','vp']);
  -- #8589 rounds 1-2: a caller admitted only by an organization steward
  -- grant sees named members only where an assignment covers them: whole
  -- chapters for steward carry-over and for live, unscoped chapter-level
  -- higher roles; otherwise the unit, default-unit or committee members of
  -- each scoped steward, coordinator or advisor assignment; and themselves.
  roster_limited := not private.has_organization_role(org, array['coordinator','advisor','admin','vp']);
  roster_chapters := array(
    select scope.chapter_id from private.steward_assignment_scopes(actor,null) scope
    where roster_limited and scope.role='steward' and scope.legacy_chapter_coverage
    union
    select grant_row.chapter_id from public.member_role_chapters grant_row
    join public.chapters chapter on chapter.id=grant_row.chapter_id and chapter.organization_id=org
    join public.member_chapter_memberships membership on membership.user_id=grant_row.user_id
      and membership.chapter_id=grant_row.chapter_id and membership.status='active'
    where roster_limited and grant_row.user_id=actor and grant_row.role=any(array['coordinator','advisor','admin','vp'])
      and not exists(select 1 from private.chapter_role_scopes scope
        where scope.user_id=grant_row.user_id and scope.chapter_id=grant_row.chapter_id and scope.role=grant_row.role));
  select coalesce(pg_catalog.array_agg(c.id), array[]::text[]) into staff_chapters
  from public.chapters c
  where c.organization_id = org
    and private.actor_has_chapter_staff_role(actor, c.id);

  perform private.mi1_write_tenant_audit(org, 'analytics_snapshot_read', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'surface', 'analytics_parity_workspace'
  ));

  return pg_catalog.jsonb_build_object(
    'organizationId', org,
    'generatedAt', generated,
    'privacyThreshold', privacy_threshold,
    'chapterHealthFloor', health_threshold,
    'members', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org,
        'id', m.user_id::text || ':' || m.chapter_id,
        'name', p.full_name,
        'chapterId', c.id,
        'chapterName', c.name,
        'participationScore', case when privacy.shown then least(100, activity.event_count * 10) end,
        'profileReadiness', case when privacy.shown then
          (case when pg_catalog.char_length(pg_catalog.btrim(p.full_name)) >= 2 then 50 else 0 end) + 50 end,
        'followThrough', case when privacy.shown then least(100, activity.follow_count * 20) end,
        'overallScore', case when privacy.shown then pg_catalog.round((
          least(100, activity.event_count * 10)
          + ((case when pg_catalog.char_length(pg_catalog.btrim(p.full_name)) >= 2 then 50 else 0 end) + 50)
          + least(100, activity.follow_count * 20)
        )::numeric / 3) end,
        'scoreHidden', not privacy.shown,
        'attention', case
          when cases.overdue_cases > 0 then 'urgent'
          when not privacy.shown then null
          when activity.event_count = 0 then 'support'
          when activity.event_count < 5 then 'watch'
          else 'steady'
        end,
        'activeCases', cases.active_cases,
        'overdueCases', cases.overdue_cases,
        'lastActivityAt', case when privacy.shown then activity.last_activity end
      ) order by c.name, p.full_name, m.user_id)
      from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id and c.organization_id = org
      join public.organization_memberships om
        on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
      join public.member_profiles p on p.id = m.user_id
      -- #6774: a member who hides their Pulse score keeps their row; only the
      -- activity-derived fields are withheld, and their activity is not read.
      cross join lateral (select p.pulse_score_visible or m.user_id = actor as shown) privacy
      cross join lateral (
        select
          pg_catalog.count(*)::integer as event_count,
          pg_catalog.count(*) filter (
            where e.event_type in ('authorized_contact', 'survey_response', 'event_rsvp')
              and e.occurred_at >= generated - interval '90 days'
          )::integer as follow_count,
          pg_catalog.max(e.occurred_at) as last_activity
        from public.organization_engagement_events e
        where privacy.shown
          and e.organization_id = org
          and e.user_id = m.user_id
          -- Preserve train 2a participation semantics: page views are telemetry.
          and e.event_type <> 'page_view'
          and e.occurred_at >= generated - interval '180 days'
      ) activity
      cross join lateral (
        select
          pg_catalog.count(*) filter (where cs.status = 'active')::integer as active_cases,
          pg_catalog.count(*) filter (
            where cs.status = 'active' and cs.deadline < private.local_day(cs.time_zone, generated)
          )::integer as overdue_cases
        from public.member_cases cs
        where cs.organization_id = org
          and cs.chapter_id = c.id
          and cs.user_id = m.user_id
          and cs.status = 'active'
          and case
            when org_case_reader and not scoped_actor
              and cs.chapter_id = any(staff_chapters)
              and (may_read_unassigned or cs.steward_user_id=actor or cs.coordinator_user_id=actor
                or cs.chapter_id=any(default_steward_chapters))
              and not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=cs.id)
            then true
            when not scoped_actor and not cs.is_restricted and cs.user_id<>actor
              and cs.chapter_id=any(default_steward_chapters)
              and not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=cs.id)
            then true
            else case when may_read_unassigned or cs.steward_user_id=actor or cs.coordinator_user_id=actor
                or cs.chapter_id=any(default_steward_chapters)
              then private.casework_staff_can_read(cs.id) else false end
          end
      ) cases
      where m.status = 'active'
        and (not roster_limited or m.user_id = actor or m.chapter_id = any(roster_chapters)
          or exists(select 1 from (
              select steward_scope.unit_id,steward_scope.committee_id
              from private.steward_assignment_scopes(actor,m.chapter_id) steward_scope
              where steward_scope.role='steward' and not steward_scope.legacy_chapter_coverage and steward_scope.chapter_id=m.chapter_id
              union all
              select role_scope.unit_id,role_scope.committee_id
              from private.chapter_role_scopes role_scope
              join public.member_role_chapters grant_row on grant_row.user_id=role_scope.user_id
                and grant_row.chapter_id=role_scope.chapter_id and grant_row.role=role_scope.role
              join public.member_chapter_memberships membership on membership.user_id=role_scope.user_id
                and membership.chapter_id=role_scope.chapter_id and membership.status='active'
              where role_scope.user_id=actor and role_scope.chapter_id=m.chapter_id
                and role_scope.role=any(array['coordinator','advisor'])) scope
            where ((scope.unit_id is not null and (
                  exists(select 1 from private.chapter_unit_members physical
                    where physical.unit_id=scope.unit_id and physical.chapter_id=m.chapter_id and physical.user_id=m.user_id)
                  or (exists(select 1 from private.chapter_units unit
                      where unit.id=scope.unit_id and unit.chapter_id=m.chapter_id and unit.is_default)
                    and not exists(select 1 from private.chapter_unit_members physical
                      where physical.user_id=m.user_id and physical.chapter_id=m.chapter_id))))
                or (scope.committee_id is not null and exists(select 1 from private.chapter_committees committee
                  join private.chapter_committee_members member on member.committee_id=committee.id and member.chapter_id=committee.chapter_id
                  where committee.id=scope.committee_id and committee.chapter_id=m.chapter_id and member.user_id=m.user_id
                    and committee.starts_on<=private.chapter_local_day(committee.chapter_id) and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id)))))))
    ), '[]'::jsonb),
    'chapterHealth', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org,
        'chapterId', c.id,
        'chapterName', c.name,
        'memberCount', totals.member_count,
        'protected', totals.member_count < health_threshold
          or (latest.id is not null and latest.member_count < health_threshold),
        'score', case when totals.member_count >= health_threshold and latest.member_count >= health_threshold
          then latest.score else null end,
        'drivers', case when totals.member_count >= health_threshold and latest.member_count >= health_threshold
          then pg_catalog.jsonb_build_object(
            'participation', latest.participation,
            'caseTimeliness', latest.case_timeliness,
            'stewardCapacity', latest.steward_capacity,
            'trainingCoverage', latest.training_coverage,
            'communicationReach', latest.communication_reach,
            'governanceReadiness', latest.governance_readiness
          ) else null end,
        'trend', case when totals.member_count >= health_threshold then coalesce(trend.points, '[]'::jsonb) else '[]'::jsonb end
      ) order by c.name)
      from public.chapters c
      cross join lateral (
        select pg_catalog.count(*)::integer as member_count
        from public.member_chapter_memberships m
        join public.organization_memberships om
          on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
        where m.chapter_id = c.id and m.status = 'active'
      ) totals
      left join lateral (
        select s.* from public.chapter_health_snapshots s
        where s.chapter_id = c.id order by s.measured_on desc limit 1
      ) latest on true
      left join lateral (
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'measuredOn', history.measured_on, 'score', history.score
        ) order by history.measured_on) as points
        from (
          select s.measured_on, s.score
          from public.chapter_health_snapshots s
          where s.chapter_id = c.id and s.member_count >= health_threshold
          order by s.measured_on desc limit 36
        ) history
      ) trend on true
      where c.organization_id = org
    ), '[]'::jsonb),
    'datasets', coalesce((
      select pg_catalog.jsonb_agg(dataset.value order by dataset.sort_key)
      from (
        select 0 as sort_key, pg_catalog.jsonb_build_object(
          'organizationId', org,
          'id', 'organization:chapter-health',
          'label', 'Chapter health',
          'description', 'Latest protected chapter health score.',
          'scope', 'organization',
          'chapterId', null,
          'rows', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'label', qualified.name, 'value', qualified.score
          ) order by qualified.name), '[]'::jsonb)
        ) as value
        from (
          select c.name, latest.score
          from public.chapters c
          cross join lateral (
            select pg_catalog.count(*)::integer as member_count
            from public.member_chapter_memberships m
            join public.organization_memberships om
              on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
            where m.chapter_id = c.id and m.status = 'active'
          ) totals
          join lateral (
            select s.score, s.member_count from public.chapter_health_snapshots s
            where s.chapter_id = c.id order by s.measured_on desc limit 1
          ) latest on true
          where c.organization_id = org and totals.member_count >= health_threshold
            and latest.member_count >= health_threshold
        ) qualified
        union all
        select 100 + c.order_index, pg_catalog.jsonb_build_object(
          'organizationId', org,
          'id', 'chapter:' || c.id || ':health-trend',
          'label', c.name || ' health trend',
          'description', 'Protected chapter score history.',
          'scope', 'chapter',
          'chapterId', c.id,
          'rows', coalesce((
            select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'label', s.measured_on::text, 'value', s.score
            ) order by s.measured_on)
            from public.chapter_health_snapshots s
            where s.chapter_id = c.id and s.member_count >= greatest(privacy_threshold, health_threshold)
          ), '[]'::jsonb)
        )
        from public.chapters c
        where c.organization_id = org
          and (select pg_catalog.count(*) from public.member_chapter_memberships m
               join public.organization_memberships om
                 on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
               where m.chapter_id = c.id and m.status = 'active') >= privacy_threshold
      ) dataset
    ), '[]'::jsonb),
    'layouts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', l.id,
        'organizationId', l.organization_id,
        'name', l.name,
        'scope', l.scope,
        'chapterId', l.chapter_id,
        'spec', l.spec,
        'canEdit', l.owner_user_id = (select auth.uid())
          or private.has_organization_role(org, array['admin']),
        'updatedAt', l.updated_at
      ) order by l.updated_at desc)
      from public.organization_analytics_layouts l
      where l.organization_id = org
        and l.archived_at is null
        and (
          (l.scope = 'personal' and l.owner_user_id = (select auth.uid()))
          or l.scope in ('chapter', 'organization')
        )
    ), '[]'::jsonb)
  );
end;
end;
$function$;

-- The newest save (20261203094230), verbatim except that its edit lookup,
-- its update and its creation bounds see live layouts only. An archived
-- layout's id is treated like a missing one: it is never edited in place.
CREATE OR REPLACE FUNCTION public.save_organization_analytics_layout(p_layout_id uuid, p_name text, p_scope text, p_chapter_id text, p_spec jsonb, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  org uuid := private.mi1_require_selected_organization();
  target_id uuid := coalesce(p_layout_id, extensions.gen_random_uuid());
  request_hash text;
  prior private.organization_analytics_idempotency_receipts%rowtype;
  existing public.organization_analytics_layouts%rowtype;
  result jsonb;
  action_name text := 'created';
  owner_layout_limit constant integer := 50;
  organization_layout_limit constant integer := 500;
begin
  if caller is null or org is null or p_idempotency_key is null then
    raise exception 'authentication, organization, and idempotency key required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_scope not in ('personal', 'chapter', 'organization')
    or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_name, ''))) not between 1 and 80
    or coalesce(p_name, '') ~ '[[:cntrl:]]'
    or not private.analytics_layout_spec_valid(p_spec)
    or (p_scope = 'chapter') is distinct from (p_chapter_id is not null)
  then
    raise exception 'invalid analytics layout' using errcode = '22023';
  end if;
  if p_scope = 'chapter' and not exists (
    select 1 from public.chapters c where c.id = p_chapter_id and c.organization_id = org
  ) then
    raise exception 'chapter is outside selected organization' using errcode = '42501';
  end if;
  if p_scope = 'organization'
    and not private.has_organization_role(org, array['coordinator', 'admin', 'vp'])
  then
    raise exception 'organization sharing requires leadership role' using errcode = '42501';
  end if;
  if (p_spec ->> 'datasetId') = 'organization:chapter-health' then
    null;
  elsif (p_spec ->> 'datasetId') ~ '^chapter:[A-Za-z0-9_-]{1,40}:health-trend$' then
    if not exists (
      select 1
      from public.chapters c
      where c.id = pg_catalog.split_part(p_spec ->> 'datasetId', ':', 2)
        and c.organization_id = org
        and (
          select pg_catalog.count(*)
          from public.member_chapter_memberships m
          join public.organization_memberships om
            on om.organization_id = org
           and om.user_id = m.user_id
           and om.status = 'active'
          where m.chapter_id = c.id and m.status = 'active'
        ) >= 25
    ) then
      raise exception 'analytics dataset is unavailable' using errcode = '22023';
    end if;
  else
    raise exception 'analytics dataset is unavailable' using errcode = '22023';
  end if;
  if p_scope = 'chapter'
    and (p_spec ->> 'datasetId') like 'chapter:%'
    and pg_catalog.split_part(p_spec ->> 'datasetId', ':', 2) is distinct from p_chapter_id
  then
    raise exception 'chapter layout dataset does not match chapter' using errcode = '22023';
  end if;

  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.jsonb_build_object(
    'layoutId', p_layout_id, 'name', pg_catalog.btrim(p_name), 'scope', p_scope,
    'chapterId', p_chapter_id, 'spec', p_spec
  )::text, 'sha256'), 'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(caller::text || p_idempotency_key::text, 0));
  delete from private.organization_analytics_idempotency_receipts r
  where r.user_id = caller
    and r.created_at < pg_catalog.now() - interval '30 days';
  select * into prior from private.organization_analytics_idempotency_receipts r
  where r.user_id = caller and r.idempotency_key = p_idempotency_key;
  if found then
    if prior.operation is distinct from 'save_layout' or prior.request_hash is distinct from request_hash then
      raise exception 'idempotency key reused with different request' using errcode = '22023';
    end if;
    return prior.response;
  end if;

  if p_layout_id is not null and not exists (
    select 1 from public.organization_analytics_layouts l where l.id = p_layout_id and l.organization_id = org and l.archived_at is null
  ) then
    target_id := private.scoped_operation_key('analytics-layout', org::text, p_layout_id, org, null);
  end if;

  if p_layout_id is not null then
    select * into existing from public.organization_analytics_layouts l where l.id = target_id and l.organization_id = org and l.archived_at is null for update;
    if found then
      if existing.organization_id is distinct from org
        or (existing.owner_user_id is distinct from caller
          and not private.has_organization_role(org, array['admin']))
      then
        raise exception 'not authorized' using errcode = '42501';
      end if;
      action_name := 'updated';
    end if;
  end if;

  if action_name = 'updated' then
    update public.organization_analytics_layouts l set
      scope = p_scope,
      chapter_id = p_chapter_id,
      name = pg_catalog.btrim(p_name),
      spec = p_spec,
      updated_at = pg_catalog.now()
    where l.id = target_id
      and l.organization_id = org
      and l.archived_at is null;
  else
    -- Creation bounds: serialize creates per organization so concurrent saves
    -- cannot overshoot, then refuse once either documented limit is met. The
    -- idempotent replay above returns first, so a retried save of a layout
    -- that was already created is never refused.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('organization_analytics_layouts:' || org::text, 0)
    );
    if (
      select pg_catalog.count(*) from public.organization_analytics_layouts l
      where l.organization_id = org and l.owner_user_id = caller and l.archived_at is null
    ) >= owner_layout_limit then
      raise exception 'analytics layout limit reached: 50 per person per organization' using errcode = '54000';
    end if;
    if (
      select pg_catalog.count(*) from public.organization_analytics_layouts l
      where l.organization_id = org and l.archived_at is null
    ) >= organization_layout_limit then
      raise exception 'analytics layout limit reached: 500 per organization' using errcode = '54000';
    end if;
    -- An archived layout keeps its row, so the id an earlier save derived for
    -- this one may already be taken by an archived layout: a new one then
    -- takes a fresh id instead of colliding with it.
    if exists (select 1 from public.organization_analytics_layouts l where l.id = target_id) then
      target_id := extensions.gen_random_uuid();
    end if;
    insert into public.organization_analytics_layouts (
      id, organization_id, owner_user_id, scope, chapter_id, name, spec
    ) values (
      target_id, org, caller, p_scope, p_chapter_id, pg_catalog.btrim(p_name), p_spec
    );
  end if;

  insert into public.organization_analytics_layout_events (
    organization_id, layout_id, actor_user_id, action, scope, chapter_id
  ) values (org, target_id, caller, action_name, p_scope, p_chapter_id);

  result := pg_catalog.jsonb_build_object(
    'id', target_id,
    'organizationId', org,
    'name', pg_catalog.btrim(p_name),
    'scope', p_scope,
    'chapterId', p_chapter_id,
    'spec', p_spec,
    'canEdit', true
  );
  insert into private.organization_analytics_idempotency_receipts (
    user_id, idempotency_key, operation, request_hash, response
  ) values (caller, p_idempotency_key, 'save_layout', request_hash, result);
  return result;
end;
end;
$function$;

-- The delete RPC keeps its signature, checks, idempotency receipts and
-- refusals, and archives instead of deleting. An already archived layout is
-- refused like a missing one. The receipt still answers deleted: true for
-- clients that read it (src/lib/mi1AnalyticsWiring.js), plus archived: true.
CREATE OR REPLACE FUNCTION public.delete_organization_analytics_layout(p_layout_id uuid, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  org uuid := private.mi1_require_selected_organization();
  request_hash text;
  prior private.organization_analytics_idempotency_receipts%rowtype;
  existing public.organization_analytics_layouts%rowtype;
  result jsonb;
begin
  if caller is null or org is null or p_layout_id is null or p_idempotency_key is null then
    raise exception 'authentication, organization, layout, and idempotency key required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  request_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.jsonb_build_object('layoutId', p_layout_id)::text, 'sha256'
  ), 'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(caller::text || p_idempotency_key::text, 0));
  delete from private.organization_analytics_idempotency_receipts r
  where r.user_id = caller
    and r.created_at < pg_catalog.now() - interval '30 days';
  select * into prior from private.organization_analytics_idempotency_receipts r
  where r.user_id = caller and r.idempotency_key = p_idempotency_key;
  if found then
    if prior.operation is distinct from 'delete_layout' or prior.request_hash is distinct from request_hash then
      raise exception 'idempotency key reused with different request' using errcode = '22023';
    end if;
    return prior.response;
  end if;

  select * into existing from public.organization_analytics_layouts l
  where l.id = p_layout_id and l.organization_id = org and l.archived_at is null for update;
  if not found or (
    existing.owner_user_id is distinct from caller
    and not private.has_organization_role(org, array['admin'])
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Archive: the row and its saved content stay; only the marker changes.
  update public.organization_analytics_layouts l
     set archived_at = pg_catalog.now()
   where l.id = p_layout_id
     and l.organization_id = org
     and l.archived_at is null;
  insert into public.organization_analytics_layout_events (
    organization_id, layout_id, actor_user_id, action, scope, chapter_id
  ) values (org, p_layout_id, caller, 'archived', existing.scope, existing.chapter_id);
  result := pg_catalog.jsonb_build_object('id', p_layout_id, 'deleted', true, 'archived', true);
  insert into private.organization_analytics_idempotency_receipts (
    user_id, idempotency_key, operation, request_hash, response
  ) values (caller, p_idempotency_key, 'delete_layout', request_hash, result);
  return result;
end;
end;
$function$;

-- The archive list: the caller's own archived layouts, and an organization
-- admin's view of archived chapter and organization layouts. Another
-- person's personal layout is listed only to its owner. Newest archived
-- first, 50 a page, with a keyset cursor.
create function public.list_archived_organization_analytics_layouts(
  p_before timestamptz default null,
  p_before_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  org uuid := private.mi1_require_selected_organization();
  is_admin boolean;
  layouts jsonb := '[]'::jsonb;
  has_more boolean := false;
  next_before timestamptz := null;
  next_before_id uuid := null;
begin
  if caller is null or org is null then
    raise exception 'authentication and organization required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid archive cursor' using errcode = '22023';
  end if;
  is_admin := private.has_organization_role(org, array['admin']);

  with page as materialized (
    select l.id, l.archived_at,
      pg_catalog.row_number() over (order by l.archived_at desc, l.id desc) as rn
    from public.organization_analytics_layouts l
    where l.organization_id = org
      and l.archived_at is not null
      and (l.owner_user_id = caller or (is_admin and l.scope <> 'personal'))
      and (p_before is null or (l.archived_at, l.id) < (p_before, p_before_id))
    order by l.archived_at desc, l.id desc
    limit 51
  ),
  trimmed as (
    select id, archived_at, rn from page where rn <= 50
  ),
  last_row as (
    select archived_at, id from trimmed order by rn desc limit 1
  )
  select
    coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', l.id,
        'organizationId', l.organization_id,
        'name', l.name,
        'scope', l.scope,
        'chapterId', l.chapter_id,
        'spec', l.spec,
        'canEdit', true,
        'updatedAt', l.updated_at,
        'archivedAt', l.archived_at
      ) order by t.rn)
      from trimmed t
      join public.organization_analytics_layouts l on l.id = t.id
    ), '[]'::jsonb),
    exists (select 1 from page where rn > 50),
    (select lr.archived_at from last_row lr),
    (select lr.id from last_row lr)
  into layouts, has_more, next_before, next_before_id;

  return pg_catalog.jsonb_build_object(
    'organizationId', org,
    'layouts', layouts,
    'hasMore', has_more,
    'nextBefore', case when has_more then next_before else null end,
    'nextBeforeId', case when has_more then next_before_id else null end
  );
end;
end;
$function$;

-- Restore rechecks, against the layout as stored, what a save of it would
-- check today: the caller's organization role, owner (or organization admin
-- for a chapter or organization layout), the name rules, the chart spec, the
-- chapter still in the organization, the leadership role organization sharing
-- needs, the dataset still available, and the 50-per-person and
-- 500-per-organization live layout bounds under the creation lock. It only
-- clears archived_at.
create function public.restore_organization_analytics_layout(
  p_layout_id uuid,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  org uuid := private.mi1_require_selected_organization();
  request_hash text;
  prior private.organization_analytics_idempotency_receipts%rowtype;
  existing public.organization_analytics_layouts%rowtype;
  result jsonb;
  owner_layout_limit constant integer := 50;
  organization_layout_limit constant integer := 500;
begin
  if caller is null or org is null or p_layout_id is null or p_idempotency_key is null then
    raise exception 'authentication, organization, layout, and idempotency key required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  request_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.jsonb_build_object('layoutId', p_layout_id)::text, 'sha256'
  ), 'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(caller::text || p_idempotency_key::text, 0));
  delete from private.organization_analytics_idempotency_receipts r
  where r.user_id = caller
    and r.created_at < pg_catalog.now() - interval '30 days';
  select * into prior from private.organization_analytics_idempotency_receipts r
  where r.user_id = caller and r.idempotency_key = p_idempotency_key;
  if found then
    if prior.operation is distinct from 'restore_layout' or prior.request_hash is distinct from request_hash then
      raise exception 'idempotency key reused with different request' using errcode = '22023';
    end if;
    return prior.response;
  end if;

  -- The save path's creation lock, so the bounds below cannot be overshot by
  -- a concurrent save or restore.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization_analytics_layouts:' || org::text, 0)
  );
  select * into existing from public.organization_analytics_layouts l
  where l.id = p_layout_id and l.organization_id = org and l.archived_at is not null for update;
  if not found or (
    existing.owner_user_id is distinct from caller
    and (existing.scope = 'personal' or not private.has_organization_role(org, array['admin']))
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if existing.scope not in ('personal', 'chapter', 'organization')
    or pg_catalog.char_length(pg_catalog.btrim(coalesce(existing.name, ''))) not between 1 and 80
    or coalesce(existing.name, '') ~ '[[:cntrl:]]'
    or not private.analytics_layout_spec_valid(existing.spec)
    or (existing.scope = 'chapter') is distinct from (existing.chapter_id is not null)
  then
    raise exception 'invalid analytics layout' using errcode = '22023';
  end if;
  if existing.scope = 'chapter' and not exists (
    select 1 from public.chapters c where c.id = existing.chapter_id and c.organization_id = org
  ) then
    raise exception 'chapter is outside selected organization' using errcode = '42501';
  end if;
  if existing.scope = 'organization'
    and not private.has_organization_role(org, array['coordinator', 'admin', 'vp'])
  then
    raise exception 'organization sharing requires leadership role' using errcode = '42501';
  end if;
  if (existing.spec ->> 'datasetId') = 'organization:chapter-health' then
    null;
  elsif (existing.spec ->> 'datasetId') ~ '^chapter:[A-Za-z0-9_-]{1,40}:health-trend$' then
    if not exists (
      select 1
      from public.chapters c
      where c.id = pg_catalog.split_part(existing.spec ->> 'datasetId', ':', 2)
        and c.organization_id = org
        and (
          select pg_catalog.count(*)
          from public.member_chapter_memberships m
          join public.organization_memberships om
            on om.organization_id = org
           and om.user_id = m.user_id
           and om.status = 'active'
          where m.chapter_id = c.id and m.status = 'active'
        ) >= 25
    ) then
      raise exception 'analytics dataset is unavailable' using errcode = '22023';
    end if;
  else
    raise exception 'analytics dataset is unavailable' using errcode = '22023';
  end if;
  if existing.scope = 'chapter'
    and (existing.spec ->> 'datasetId') like 'chapter:%'
    and pg_catalog.split_part(existing.spec ->> 'datasetId', ':', 2) is distinct from existing.chapter_id
  then
    raise exception 'chapter layout dataset does not match chapter' using errcode = '22023';
  end if;
  if (
    select pg_catalog.count(*) from public.organization_analytics_layouts l
    where l.organization_id = org and l.owner_user_id = existing.owner_user_id and l.archived_at is null
  ) >= owner_layout_limit then
    raise exception 'analytics layout limit reached: 50 per person per organization' using errcode = '54000';
  end if;
  if (
    select pg_catalog.count(*) from public.organization_analytics_layouts l
    where l.organization_id = org and l.archived_at is null
  ) >= organization_layout_limit then
    raise exception 'analytics layout limit reached: 500 per organization' using errcode = '54000';
  end if;

  update public.organization_analytics_layouts l
     set archived_at = null
   where l.id = existing.id
     and l.organization_id = org
     and l.archived_at is not null;
  insert into public.organization_analytics_layout_events (
    organization_id, layout_id, actor_user_id, action, scope, chapter_id
  ) values (org, existing.id, caller, 'restored', existing.scope, existing.chapter_id);

  result := pg_catalog.jsonb_build_object(
    'id', existing.id,
    'organizationId', org,
    'name', existing.name,
    'scope', existing.scope,
    'chapterId', existing.chapter_id,
    'spec', existing.spec,
    'canEdit', true,
    'updatedAt', existing.updated_at,
    'restored', true
  );
  insert into private.organization_analytics_idempotency_receipts (
    user_id, idempotency_key, operation, request_hash, response
  ) values (caller, p_idempotency_key, 'restore_layout', request_hash, result);
  return result;
end;
end;
$function$;

revoke all on function public.get_organization_analytics_workspace() from public, anon, authenticated, service_role;
revoke all on function public.save_organization_analytics_layout(uuid, text, text, text, jsonb, uuid) from public, anon, authenticated, service_role;
revoke all on function public.delete_organization_analytics_layout(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.list_archived_organization_analytics_layouts(timestamptz, uuid) from public, anon, authenticated, service_role;
revoke all on function public.restore_organization_analytics_layout(uuid, uuid) from public, anon, authenticated, service_role;

grant execute on function public.get_organization_analytics_workspace() to authenticated;
grant execute on function public.save_organization_analytics_layout(uuid, text, text, text, jsonb, uuid) to authenticated;
grant execute on function public.delete_organization_analytics_layout(uuid, uuid) to authenticated;
grant execute on function public.list_archived_organization_analytics_layouts(timestamptz, uuid) to authenticated;
grant execute on function public.restore_organization_analytics_layout(uuid, uuid) to authenticated;

comment on function public.delete_organization_analytics_layout(uuid, uuid) is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): the owner, or an organization admin, archives a live analytics layout in the selected organization instead of deleting it; content is kept, history records archived, exact retry receipts.';
comment on function public.list_archived_organization_analytics_layouts(timestamptz, uuid) is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): analytics staff list the archived layouts they may restore in the selected organization (their own; an organization admin also sees chapter and organization layouts), newest archived first, 50 a page.';
comment on function public.restore_organization_analytics_layout(uuid, uuid) is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): restores an archived analytics layout after rechecking role, ownership, name, spec, chapter, organization sharing, dataset and the live layout bounds; clears archived_at only, history records restored, exact retry receipts.';

-- Keep any reviewed trigger-reachable definition current (a no-op unless the
-- account lifecycle trigger surface reaches one of these functions).
insert into private.account_lifecycle_trigger_review
  (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function' and schema_name = 'public'
  and pg_catalog.split_part(object_name, '(', 1) in (
    'get_organization_analytics_workspace',
    'save_organization_analytics_layout',
    'delete_organization_analytics_layout',
    'list_archived_organization_analytics_layouts',
    'restore_organization_analytics_layout'
  )
on conflict (kind, schema_name, table_name, object_name) do update
  set definition_hash = excluded.definition_hash;

do $verify$
declare
  signature text;
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after analytics layout archive';
  end if;
  foreach signature in array array[
    'public.get_organization_analytics_workspace()',
    'public.save_organization_analytics_layout(uuid,text,text,text,jsonb,uuid)',
    'public.delete_organization_analytics_layout(uuid,uuid)',
    'public.list_archived_organization_analytics_layouts(timestamptz,uuid)',
    'public.restore_organization_analytics_layout(uuid,uuid)'
  ] loop
    if not pg_catalog.has_function_privilege('authenticated', pg_catalog.to_regprocedure(signature), 'EXECUTE')
       or pg_catalog.has_function_privilege('anon', pg_catalog.to_regprocedure(signature), 'EXECUTE')
       or not (select p.prosecdef from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(signature)) then
      raise exception 'analytics layout archive grant or definer check failed: %', signature;
    end if;
  end loop;
  if not exists (
    select 1 from pg_catalog.pg_policy p
    where p.polrelid = 'public.organization_analytics_layouts'::regclass
      and p.polname = 'organization_analytics_layouts_active_only'
      and not p.polpermissive
  ) then
    raise exception 'analytics layout active-only policy missing';
  end if;
  if pg_catalog.strpos((
       select p.prosrc from pg_catalog.pg_proc p
       where p.oid = 'public.get_organization_analytics_workspace()'::regprocedure), 'l.archived_at is null') = 0 then
    raise exception 'analytics workspace still reads archived layouts';
  end if;
end;
$verify$;

notify pgrst, 'reload schema';

commit;

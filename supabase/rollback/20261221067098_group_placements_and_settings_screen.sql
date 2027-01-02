-- Rollback for supabase/migrations/20261221067098_group_placements_and_settings_screen.sql (#9491).
-- Restores the 6 replaced functions and the manifest row, and removes the new functions and the trigger.
-- Placements people were given stay: every reader of private.organization_group_members knew them before.
-- The audit check goes back only while no group_placement_changed entry exists; that ledger is never rewritten, so
-- with entries in it the check keeps the wider list, which allows everything the older one did.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

-- The inventory of every trigger and function takes long (about 23 seconds on
-- SAMPLE), so it is read here, before this file locks anything people use.
do $inventory$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete before the rollback' using errcode = '55000';
  end if;
end;
$inventory$;

select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

do $guard$
declare
  reviewed record;
  dependents text;
begin
  for reviewed in select * from (values
    ('private.release_placements_below_unit(uuid,uuid)', '64160d2ae39943cc6306e87c743c3a16'),
    ('private.group_setting_sources(uuid,uuid)', '6ea67cff86516b95a9885e089a0a45d5'),
    ('private.group_placement_officer(text,text)', 'ecb36a1faf255d1622ae5f79b39a8dd5'),
    ('private.group_placement_candidates(uuid,uuid)', '5a9af69fd4e05636bc093e84d671f801'),
    ('public.get_group_placements(text,uuid,uuid,text,integer,integer)', 'a12823977c57352a7dbbef7807a0e9a0'),
    ('public.set_group_placement(text,uuid,uuid,uuid,uuid)', '5c2aa28367cf83f4af8042ae418155ac'),
    ('private.record_ended_group_assignment()', '156af49813f7eda187c33279fbee1803'),
    ('public.list_nested_organization_group_children(uuid,uuid,integer)', 'fc8477adcd1be31c43a2f9084ac59efa'),
    ('private.place_chapter_unit_member()', 'b9c0cc142067060e0347487f80e0f5b0'),
    ('private.remember_unit_organization_group()', '18acb4f053f5e3449890dfaa74fd7364'),
    ('private.mirror_unit_organization_group()', 'c39031ad0978f2c92a82cc8e8557aaac'),
    ('private.account_lifecycle_export_additional_domains(uuid)', '2a7c32ea6fe054b71472ea69e56296a1'),
    ('public.get_organization_group_settings(text,uuid,uuid)', '5c8ed54b7b26b80bf547f8474dac352f')
  ) as installed(signature, body_hash) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature))
        is distinct from reviewed.body_hash then
      raise exception 'not the definition this migration installed: %', reviewed.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(con.oid)) from pg_catalog.pg_constraint con
      where con.conrelid = 'public.organization_audit_events'::regclass and con.conname = 'organization_audit_events_event_type_check')
    not in ('746762d12b3c76631f4c7317f5d7df81') then
    raise exception 'not the check this migration installed: organization_audit_events_event_type_check' using errcode = '55000';
  end if;
  -- Nothing outside this migration may still name what is dropped next.
  select pg_catalog.string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into dependents
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private')
    and p.prosrc ~ '\m(release_placements_below_unit|group_setting_sources|group_placement_officer|group_placement_candidates|get_group_placements|set_group_placement|record_ended_group_assignment)\M'
    and p.oid <> all (array[
      'private.release_placements_below_unit(uuid,uuid)',
      'private.group_setting_sources(uuid,uuid)',
      'private.group_placement_officer(text,text)',
      'private.group_placement_candidates(uuid,uuid)',
      'public.get_group_placements(text,uuid,uuid,text,integer,integer)',
      'public.set_group_placement(text,uuid,uuid,uuid,uuid)',
      'private.record_ended_group_assignment()',
      'public.list_nested_organization_group_children(uuid,uuid,integer)',
      'private.place_chapter_unit_member()',
      'private.remember_unit_organization_group()',
      'private.mirror_unit_organization_group()',
      'private.account_lifecycle_export_additional_domains(uuid)',
      'public.get_organization_group_settings(text,uuid,uuid)'
    ]::regprocedure[]::oid[]);
  if dependents is not null then
    raise exception 'still used by a later migration: %', dependents using errcode = '55000';
  end if;
end;
$guard$;

-- public.list_nested_organization_group_children(uuid,uuid,integer)
CREATE OR REPLACE FUNCTION public.list_nested_organization_group_children(p_parent_id uuid DEFAULT NULL::uuid, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_mobile_staff_organization();
  anchors uuid[];
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  empty_page constant jsonb := '{"items":[],"hasMore":false}'::jsonb;
  page jsonb;
begin
  if caller is null or org is null
    or not coalesce(private.mfa_satisfied(), false)
    or coalesce(private.member_pin_session_restricted(), true) then
    raise exception 'verified organization session required' using errcode = '42501';
  end if;

  -- Each assigned group counts only while its hat is a current role grant.
  select coalesce(pg_catalog.array_agg(distinct scope.group_id), '{}'::uuid[]) into anchors
  from private.organization_group_steward_roots scope
  join public.organizations tenant on tenant.id = scope.organization_id and tenant.kind = 'union'
  where scope.organization_id = org and scope.user_id = caller
    and scope.role = any (array['steward', 'coordinator', 'advisor', 'vp'])
    and (private.has_organization_role(org, array[scope.role])
      -- #9491 (10A): a Coordinator or President who holds the role in a chapter browses the groups assigned to them.
      or (scope.chapter_id is not null
        and (not private.staff_mfa_required(org) or private.has_second_factor(caller))
        and exists (select 1 from private.live_group_assignments(caller, scope.role) live
          where live.organization_id = org and live.group_id = scope.group_id)));
  if pg_catalog.cardinality(anchors) = 0 then
    return empty_page;
  end if;

  if p_parent_id is not null and not exists (
    with recursive ancestors as (
      select node.id, node.parent_id
      from private.organization_groups node
      where node.organization_id = org and node.id = p_parent_id
      union
      select parent.id, parent.parent_id
      from ancestors child
      join private.organization_groups parent on parent.organization_id = org and parent.id = child.parent_id
    )
    select 1 from ancestors where id = any (anchors)
  ) then
    return empty_page;
  end if;

  with candidates as (
    select node.id, node.name, node.kind, case when p_parent_id is not null then node.parent_id end as parent_id
    from private.organization_groups node
    where node.organization_id = org
      and case when p_parent_id is null then node.id = any (anchors) else node.parent_id = p_parent_id end
      and (p_after_id is null or node.id > p_after_id)
    order by node.id
    limit page_limit + 1
  ), numbered as (
    select candidates.*, pg_catalog.row_number() over (order by id) as position from candidates
  )
  select pg_catalog.jsonb_build_object(
    'items', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', id, 'parentId', parent_id, 'name', name, 'kind', kind
    ) order by id) filter (where position <= page_limit), '[]'::jsonb),
    'hasMore', count(*) > page_limit
  ) into page from numbered;
  return page;
end;
$function$;

-- private.place_chapter_unit_member()
CREATE OR REPLACE FUNCTION private.place_chapter_unit_member()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  unit_group uuid;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if tg_op <> 'INSERT' and (tg_op = 'DELETE' or (old.unit_id, old.user_id) is distinct from (new.unit_id, new.user_id)) then
    delete from private.organization_group_members m
    using private.chapter_units u, private.organization_groups g
    where u.id = old.unit_id
      and ((not u.is_default and g.unit_id = u.id) or (u.is_default and g.chapter_id = u.chapter_id))
      and m.organization_id = g.organization_id and m.group_id = g.id and m.user_id = old.user_id;
  end if;
  if tg_op <> 'DELETE' then
    unit_group := private.chapter_unit_organization_group(new.unit_id);
    if unit_group is not null then
      insert into private.organization_group_members as m (organization_id, group_id, user_id, chapter_id)
      select g.organization_id, g.id, new.user_id, new.chapter_id
      from private.organization_groups g
      join private.chapter_units u on u.id = new.unit_id
      where g.id = unit_group
        and ((not u.is_default and g.unit_id = u.id) or (u.is_default and g.chapter_id = u.chapter_id))
      on conflict (organization_id, group_id, user_id) do update
        set chapter_id = private.organization_group_chapter(m.organization_id, m.group_id)
        where m.chapter_id is distinct from private.organization_group_chapter(m.organization_id, m.group_id);
    end if;
  end if;
  return null;
end;
$function$;

-- private.remember_unit_organization_group()
CREATE OR REPLACE FUNCTION private.remember_unit_organization_group()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  insert into private.organization_group_archived_units (unit_id, organization_id, group_id)
  select old.id, g.organization_id, g.id
  from private.organization_groups g
  where g.unit_id = old.id and g.organization_id = old.organization_id
  on conflict (unit_id) do update
    set organization_id = excluded.organization_id, group_id = excluded.group_id, archived_at = pg_catalog.now();
  return old;
end;
$function$;

-- private.mirror_unit_organization_group()
CREATE OR REPLACE FUNCTION private.mirror_unit_organization_group()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if tg_op = 'INSERT' then
    update private.organization_groups g set unit_id = new.id
    from private.organization_group_archived_units a
    where a.unit_id = new.id and g.organization_id = a.organization_id and g.id = a.group_id
      and g.organization_id = new.organization_id and g.unit_id is null and g.chapter_id is null;
    delete from private.organization_group_archived_units a where a.unit_id = new.id;
  end if;
  perform private.sync_unit_organization_group(new.id, false);
  return null;
end;
$function$;

-- private.account_lifecycle_export_additional_domains(uuid)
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
  || pg_catalog.jsonb_build_object('member_kit_slot_choices', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('slot_id',c.slot_id,'version_id',c.version_id,'updated_at',c.updated_at,'home_glass',c.home_glass,'home_motion_reset',c.home_motion_reset) order by c.slot_id) from private.member_kit_slot_choices c where c.user_id=p_caller),'[]'::jsonb))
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

-- public.get_organization_group_settings(text,uuid,uuid)
CREATE OR REPLACE FUNCTION public.get_organization_group_settings(p_selected_hat text, p_expected_organization_id uuid, p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.current_mobile_staff_organization();
  own jsonb;
begin
  if (select auth.uid()) is null or org is null or p_selected_hat is distinct from 'admin'
    or p_expected_organization_id is distinct from org or not coalesce(private.mfa_satisfied(), false)
    or coalesce(private.member_pin_session_restricted(), true)
    or not coalesce(private.has_organization_role(org, array['admin']), false)
    or not exists (select 1 from public.organizations tenant where tenant.id = org and tenant.kind = 'union') then
    raise exception 'verified organization administrator required' using errcode = '42501';
  end if;
  if not private.unit_settings_released(org) then return pg_catalog.jsonb_build_object('released', false); end if;
  if not private.group_above_chapters(org, p_group_id) then
    raise exception 'group unavailable in the organization' using errcode = '42501';
  end if;
  select node.setting_defaults into own from private.organization_groups node
  where node.organization_id = org and node.id = p_group_id;
  return pg_catalog.jsonb_build_object('released', true, 'groupId', p_group_id, 'defaults', coalesce(own, '{}'::jsonb));
end;
$function$;

drop trigger organization_group_assignment_ended on private.organization_group_steward_roots;
drop function private.record_ended_group_assignment();
drop function public.set_group_placement(text, uuid, uuid, uuid, uuid);
drop function public.get_group_placements(text, uuid, uuid, text, integer, integer);
drop function private.group_placement_candidates(uuid, uuid);
drop function private.group_placement_officer(text, text);
drop function private.group_setting_sources(uuid, uuid);
drop function private.release_placements_below_unit(uuid, uuid);

update private.account_lifecycle_manifest
set export_disposition = 'excluded_with_reason',
    export_projection = null,
    export_projection_version = null,
    export_domain = null,
    export_columns = null,
    exclusion_reason = 'Placement source. Every placement in a unit or chapter group is also a private.chapter_unit_members row, which the subject already exports; no other placement has a writer yet. Removed with the account or the chapter membership.',
    note = null
where schema_name = 'private' and table_name = 'organization_group_members' and user_column = 'user_id';

-- The account-lifecycle review names functions and triggers. This file writes the
-- rows of its own objects directly, with the hashes that
-- private.account_lifecycle_trigger_surface() gives them: a second reading of the
-- whole inventory here would hold the group assignments for as long as it takes.
do $lifecycle$
declare
  changed integer;
begin
  delete from private.account_lifecycle_trigger_review
   where (kind = 'function' and table_name = '' and schema_name in ('public', 'private')
       and pg_catalog.split_part(object_name, '(', 1) in ('release_placements_below_unit', 'group_setting_sources', 'group_placement_officer', 'group_placement_candidates', 'get_group_placements', 'set_group_placement', 'record_ended_group_assignment'))
     or (kind = 'trigger' and table_name = 'organization_group_steward_roots' and object_name = 'organization_group_assignment_ended');
  -- Keep the review current for the three replaced functions it names.
  update private.account_lifecycle_trigger_review reviewed
     set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
    from pg_catalog.pg_proc p
   where reviewed.kind = 'function' and reviewed.table_name = ''
     and p.oid = any (array[
       'public.list_nested_organization_group_children(uuid,uuid,integer)',
       'private.place_chapter_unit_member()',
       'private.remember_unit_organization_group()',
       'private.mirror_unit_organization_group()',
       'private.account_lifecycle_export_additional_domains(uuid)',
       'public.get_organization_group_settings(text,uuid,uuid)'
     ]::regprocedure[]::oid[])
     and reviewed.schema_name = p.pronamespace::regnamespace::text
     and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';
  get diagnostics changed = row_count;
  if changed <> 3 then
    raise exception 'account lifecycle trigger review is incomplete after the rollback' using errcode = '55000';
  end if;
end;
$lifecycle$;

do $events$
begin
  if exists (select 1 from public.organization_audit_events where event_type = 'group_placement_changed') then
    return;
  end if;
  alter table public.organization_audit_events
    drop constraint organization_audit_events_event_type_check,
    add constraint organization_audit_events_event_type_check CHECK ((event_type = ANY (ARRAY['first_organization_bootstrap'::text, 'organization_membership_granted'::text, 'organization_membership_revoked'::text, 'organization_role_granted'::text, 'group_role_anchor_changed'::text, 'organization_role_revoked'::text, 'staff_mfa_policy_changed'::text, 'qa_question_asked'::text, 'qa_official_replied'::text, 'qa_follow_up_replied'::text, 'qa_answer_accepted'::text, 'qa_answer_unaccepted'::text, 'qa_vote_toggled'::text, 'qa_edited'::text, 'qa_deleted'::text, 'analytics_snapshot_read'::text, 'analytics_export_requested'::text, 'pay_scale_grade_upserted'::text, 'pay_scale_step_upserted'::text, 'integration_provider_changed'::text, 'integration_webhook_changed'::text, 'integration_api_key_changed'::text, 'organization_job_acknowledged'::text, 'organization_job_retry_requested'::text, 'survey_draft_saved'::text, 'survey_published'::text, 'survey_closed'::text, 'survey_reopened'::text, 'survey_session_saved'::text, 'survey_session_submitted'::text, 'case_deadline_extension_requested'::text, 'case_deadline_change_reviewed'::text, 'case_deadline_applied'::text, 'case_checklist_patched'::text, 'case_step_advanced'::text, 'case_restriction_toggled'::text, 'case_restriction_access_changed'::text, 'case_alert_acknowledged'::text, 'case_alert_escalated'::text, 'case_reminder_created'::text, 'case_reminder_disposed'::text, 'knowledge_file_uploaded'::text, 'knowledge_file_reviewed'::text, 'knowledge_file_published_to_catalog'::text, 'knowledge_file_downloaded'::text, 'knowledge_source_retried'::text, 'knowledge_source_chunks_cleared'::text, 'contract_clause_created'::text, 'contract_clause_updated'::text, 'contract_clause_retired'::text, 'contract_clause_restored'::text, 'member_access_recorded'::text, 'knowledge_collection_changed'::text, 'knowledge_collection_item_changed'::text, 'knowledge_revision_restored'::text, 'knowledge_ingest_authorized'::text, 'google_drive_operation_authorized'::text, 'member_handoff_initiated'::text, 'member_handoff_acknowledged'::text, 'member_handoff_declined'::text, 'member_handoff_cancelled'::text, 'member_profile_updated'::text, 'member_profiles_bulk_updated'::text, 'welcome_campaign_saved'::text, 'welcome_messages_queued'::text, 'member_operations_import_committed'::text, 'dues_assessment_issued'::text, 'dues_manual_payment_recorded'::text, 'dues_credit_event_applied'::text, 'dues_reminder_queued'::text, 'dues_financial_identity_selected'::text, 'dues_financial_identity_provisioned'::text, 'dues_stripe_connected'::text, 'dues_stripe_oauth_deferred'::text, 'dues_stripe_oauth_failed'::text, 'dues_checkout_attention_resolved'::text, 'dues_stripe_oauth_recovery_required'::text, 'organization_export_completed'::text, 'public_interest_leads_read'::text, 'dues_stripe_disconnect_requested'::text, 'dues_stripe_disconnected'::text, 'dues_stripe_disconnect_attention'::text, 'chapter_space_controls_updated'::text, 'survey_reminders_queued'::text, 'survey_privacy_floor_changed'::text, 'survey_operations_configured'::text, 'survey_task_updated'::text, 'survey_response_review_updated'::text, 'pulse_prompt_saved'::text, 'weekly_question_reviewed'::text, 'weekly_question_policy_saved'::text, 'weekly_question_selection_run'::text, 'live_poll_saved'::text, 'live_poll_transitioned'::text, 'member_operations_import_discarded'::text, 'welcome_campaign_step_saved'::text, 'welcome_member_enrolled'::text, 'welcome_enrollment_transitioned'::text, 'member_economics_items_imported'::text, 'member_economics_item_status_changed'::text, 'coordinator_people.setup_changed'::text, 'coordinator_people.current_changed'::text, 'coordinator_people.list_archived'::text, 'coordinator_people.archive_policy_changed'::text, 'coordinator_people.archive_hold_placed'::text, 'coordinator_people.archive_hold_released'::text, 'member_offboarded'::text, 'bulk_role_change'::text, 'steward_away_pending'::text, 'steward_away_accepted'::text, 'steward_away_cancelled'::text, 'steward_away_declined'::text])));
end;
$events$;

notify pgrst, 'reload schema';
commit;

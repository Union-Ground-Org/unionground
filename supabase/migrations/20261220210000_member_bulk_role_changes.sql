-- #14683 slice B: one confirmation for up to
-- 50 people. Audit children and the summary share one operation id.
-- ACCESS EXCLUSIVE on organization_audit_events for one check validation.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = '';

do $predecessors$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(con.oid)) from pg_catalog.pg_constraint con
      where con.conrelid = 'public.organization_audit_events'::regclass
        and con.conname = 'organization_audit_events_event_type_check')
     is distinct from 'cb68a8fbfaf8d68b77355a04d8a1b57b' then
    raise exception 'unreviewed constraint: organization_audit_events_event_type_check' using errcode = '55000';
  end if;
end;
$predecessors$;

alter table public.organization_audit_events drop constraint organization_audit_events_event_type_check,
  add constraint organization_audit_events_event_type_check CHECK ((event_type = ANY (ARRAY['first_organization_bootstrap'::text, 'organization_membership_granted'::text, 'organization_membership_revoked'::text, 'organization_role_granted'::text, 'group_role_anchor_changed'::text, 'organization_role_revoked'::text, 'staff_mfa_policy_changed'::text, 'qa_question_asked'::text, 'qa_official_replied'::text, 'qa_follow_up_replied'::text, 'qa_answer_accepted'::text, 'qa_answer_unaccepted'::text, 'qa_vote_toggled'::text, 'qa_edited'::text, 'qa_deleted'::text, 'analytics_snapshot_read'::text, 'analytics_export_requested'::text, 'pay_scale_grade_upserted'::text, 'pay_scale_step_upserted'::text, 'integration_provider_changed'::text, 'integration_webhook_changed'::text, 'integration_api_key_changed'::text, 'organization_job_acknowledged'::text, 'organization_job_retry_requested'::text, 'survey_draft_saved'::text, 'survey_published'::text, 'survey_closed'::text, 'survey_reopened'::text, 'survey_session_saved'::text, 'survey_session_submitted'::text, 'case_deadline_extension_requested'::text, 'case_deadline_change_reviewed'::text, 'case_deadline_applied'::text, 'case_checklist_patched'::text, 'case_step_advanced'::text, 'case_restriction_toggled'::text, 'case_restriction_access_changed'::text, 'case_alert_acknowledged'::text, 'case_alert_escalated'::text, 'case_reminder_created'::text, 'case_reminder_disposed'::text, 'knowledge_file_uploaded'::text, 'knowledge_file_reviewed'::text, 'knowledge_file_published_to_catalog'::text, 'knowledge_file_downloaded'::text, 'knowledge_source_retried'::text, 'knowledge_source_chunks_cleared'::text, 'contract_clause_created'::text, 'contract_clause_updated'::text, 'contract_clause_retired'::text, 'contract_clause_restored'::text, 'member_access_recorded'::text, 'knowledge_collection_changed'::text, 'knowledge_collection_item_changed'::text, 'knowledge_revision_restored'::text, 'knowledge_ingest_authorized'::text, 'google_drive_operation_authorized'::text, 'member_handoff_initiated'::text, 'member_handoff_acknowledged'::text, 'member_handoff_declined'::text, 'member_handoff_cancelled'::text, 'member_profile_updated'::text, 'member_profiles_bulk_updated'::text, 'welcome_campaign_saved'::text, 'welcome_messages_queued'::text, 'member_operations_import_committed'::text, 'dues_assessment_issued'::text, 'dues_manual_payment_recorded'::text, 'dues_credit_event_applied'::text, 'dues_reminder_queued'::text, 'dues_financial_identity_selected'::text, 'dues_financial_identity_provisioned'::text, 'dues_stripe_connected'::text, 'dues_stripe_oauth_deferred'::text, 'dues_stripe_oauth_failed'::text, 'dues_checkout_attention_resolved'::text, 'dues_stripe_oauth_recovery_required'::text, 'organization_export_completed'::text, 'public_interest_leads_read'::text, 'dues_stripe_disconnect_requested'::text, 'dues_stripe_disconnected'::text, 'dues_stripe_disconnect_attention'::text, 'chapter_space_controls_updated'::text, 'survey_reminders_queued'::text, 'survey_privacy_floor_changed'::text, 'survey_operations_configured'::text, 'survey_task_updated'::text, 'survey_response_review_updated'::text, 'pulse_prompt_saved'::text, 'weekly_question_reviewed'::text, 'weekly_question_policy_saved'::text, 'weekly_question_selection_run'::text, 'live_poll_saved'::text, 'live_poll_transitioned'::text, 'member_operations_import_discarded'::text, 'welcome_campaign_step_saved'::text, 'welcome_member_enrolled'::text, 'welcome_enrollment_transitioned'::text, 'member_economics_items_imported'::text, 'member_economics_item_status_changed'::text, 'coordinator_people.setup_changed'::text, 'coordinator_people.current_changed'::text, 'coordinator_people.list_archived'::text, 'coordinator_people.archive_policy_changed'::text, 'coordinator_people.archive_hold_placed'::text, 'coordinator_people.archive_hold_released'::text, 'member_offboarded'::text, 'bulk_role_change'::text])));

-- Same caller gate as member_offboarding_organization, without its target
-- restrictions: self changes follow the single-role rules, and membership
-- failures belong to the individual row.
create function public.preview_bulk_role_changes(p_changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_mobile_staff_organization();
  approval boolean;
  item record;
  held boolean;
  reason text;
  decisions jsonb := '[]'::jsonb;
  prior jsonb;
  state jsonb;
begin
  if caller is null or org is null or not private.mfa_satisfied()
     or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(p_changes) is distinct from 'array' or p_changes = '[]'::jsonb then
    raise exception 'role changes required' using errcode = '22023';
  end if;
  if (select pg_catalog.count(distinct x."userId")
      from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid)) > 50 then
    raise exception 'at most 50 people per confirmation' using errcode = '22023';
  end if;
  approval := private.two_person_rule_on(org);

  for item in
    select x.*, pg_catalog.count(*) over (partition by x."userId", x.scope, x."chapterId", x.role) as copies
    from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid, scope text, "chapterId" text, role text, action text)
    order by x."userId", x.scope, x."chapterId", x.role, x.action
  loop
    if item."userId" is null then
      raise exception 'person required' using errcode = '22023';
    end if;
    reason := null;
    if item.scope is null or item.scope not in ('organization', 'chapter')
       or (item.scope = 'chapter') <> (item."chapterId" is not null)
       or item.action is null or item.action not in ('add', 'remove') then
      reason := 'invalid scope or action';
    elsif item.copies > 1 then
      reason := 'one change per role and scope';
    elsif item.role is null or not (
      item.role in ('steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp')
      or (item.scope = 'chapter' and item.role in ('secretary', 'records', 'treasurer', 'roster'))
    ) then
      reason := 'unknown role';
    elsif not exists (select 1 from public.organization_memberships m
      where m.organization_id = org and m.user_id = item."userId" and m.status = 'active') then
      reason := 'active organization membership required';
    elsif item.scope = 'chapter' and not private.member_offboarding_live_member(org, item."chapterId", item."userId") then
      reason := 'active chapter membership required';
    elsif item.role = 'roster' and not private.roster_office_session() then
      reason := 'second factor required';
    elsif item.role = 'roster' and item.action = 'add'
       and not private.organization_feature_enabled(org, 'features.member_invitations.roster_office') then
      reason := 'unknown role';
    elsif item.role = 'steward' and item.action = 'add' then
      reason := 'steward access requires a chapter and unit';
    elsif item.role = 'regional_rep' and item.scope = 'chapter' and item.action = 'add' then
      reason := 'a regional rep requires a region, not a chapter';
    elsif item.role = 'regional_rep' and item."userId" = caller then
      reason := 'another active member required';
    elsif item.role = 'regional_rep' then
      begin
        perform private.require_region_manager(org, item.role);
      exception when insufficient_privilege then
        reason := 'organization role management required';
      end;
    elsif item.role = 'admin' and item.action = 'remove' and item."userId" = caller
          and item."chapterId" = private.current_member_chapter() then
      reason := 'an admin cannot remove the active admin role from this session';
    end if;

    if reason is null then
      if item.scope = 'organization' then
        held := exists (select 1 from public.organization_role_grants g
          where g.organization_id = org and g.user_id = item."userId" and g.role = item.role);
        if not held and item.role = 'steward' and exists (
          select 1 from public.member_role_chapters r join public.chapters c on c.id = r.chapter_id
          where c.organization_id = org and r.user_id = item."userId" and r.role = 'steward'
        ) then
          reason := 'remove steward access in its chapter';
        end if;
      else
        held := exists (select 1 from public.member_role_chapters r
          where r.chapter_id = item."chapterId" and r.user_id = item."userId" and r.role = item.role);
      end if;
      if approval and item.role = 'admin' and item.action = 'add' and not held then
        reason := 'needs a second Admin''s approval';
      end if;
    end if;
    decisions := decisions || pg_catalog.jsonb_build_object(
      'userId', item."userId", 'role', item.role, 'scope', item.scope,
      'chapterId', item."chapterId", 'action', item.action,
      'status', case when reason is not null then 'refused'
                     when held = (item.action = 'add') then 'unchanged' else 'change' end,
      'reason', case when reason is not null then reason
                     when held = (item.action = 'add') then 'already so' end);
  end loop;

  -- A refused person cannot supply a successor in another chapter. Propagate
  -- refusals until stable (each round drops at least one proposed change).
  loop
    prior := decisions;
    with rows_in as (
      select value as row_data, ordinality as pos, value ->> 'userId' as person,
             value ->> 'chapterId' as chapter, value ->> 'status' as status
      from pg_catalog.jsonb_array_elements(prior) with ordinality
    ), admins as (
      select chapter, pg_catalog.sum(case when row_data ->> 'action' = 'add' then 1 else -1 end) as delta
      from rows_in where status = 'change' and row_data ->> 'role' = 'admin' group by chapter
    ), blocked as (
      select a.chapter from admins a where a.delta + case when a.chapter is null then
        (select pg_catalog.count(*) from public.organization_role_grants g
         join public.organization_memberships m on m.organization_id = g.organization_id and m.user_id = g.user_id
         where g.organization_id = org and g.role = 'admin' and m.status = 'active')
      else
        (select pg_catalog.count(*) from public.member_role_chapters r
         where r.chapter_id = a.chapter and r.role = 'admin'
           and private.member_offboarding_live_member(org, a.chapter, r.user_id))
      end <= 0
    )
    select pg_catalog.jsonb_agg(case
      when x.status <> 'change' then x.row_data
      when x.row_data ->> 'role' = 'admin' and x.row_data ->> 'action' = 'remove'
        and exists (select 1 from blocked b where b.chapter is not distinct from x.chapter)
        then x.row_data || pg_catalog.jsonb_build_object('status', 'refused', 'reason',
          case when x.chapter is null then 'cannot remove the last organization admin'
               else 'cannot remove the last chapter admin' end)
      when exists (select 1 from rows_in y where y.person = x.person and y.status = 'refused')
        then x.row_data || pg_catalog.jsonb_build_object('status', 'refused', 'reason', 'another change for this person was refused')
      else x.row_data end order by x.pos)
    into decisions from rows_in x;
    exit when decisions = prior;
  end loop;
  state := pg_catalog.jsonb_build_object('organizationId', org, 'actorId', caller, 'rows', decisions);
  return state || pg_catalog.jsonb_build_object('fingerprint', pg_catalog.md5(state::text));
end;
$function$;
revoke all on function public.preview_bulk_role_changes(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.preview_bulk_role_changes(jsonb) to authenticated;

create function public.apply_bulk_role_changes(p_changes jsonb, p_expected text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_mobile_staff_organization();
  people uuid[];
  chapter text;
  plan jsonb;
  operation uuid := extensions.gen_random_uuid();
  failed jsonb := '{}'::jsonb;
  phase text;
  person uuid;
  item record;
  role_key text;
  before_state jsonb;
  failure text;
  results jsonb;
  counts jsonb;
begin
  if caller is null or org is null or not private.mfa_satisfied()
     or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(p_changes) is distinct from 'array' or p_changes = '[]'::jsonb then
    raise exception 'role changes required' using errcode = '22023';
  end if;
  select pg_catalog.array_agg(distinct x."userId") into people
    from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid);
  if pg_catalog.cardinality(people) > 50 then
    raise exception 'at most 50 people per confirmation' using errcode = '22023';
  end if;
  perform private.lock_case_graph(people, array[]::uuid[]);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:' || org::text, 509));
  for chapter in
    select distinct c.id from pg_catalog.jsonb_to_recordset(p_changes) x("chapterId" text)
    join public.chapters c on c.id = x."chapterId" and c.organization_id = org order by c.id
  loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('chapter-last-admin:' || chapter, 509));
  end loop;

  -- Reauthorize under the locks. Only execute the canonical preview rows.
  plan := public.preview_bulk_role_changes(p_changes);
  if (plan ->> 'organizationId')::uuid is distinct from org
     or plan ->> 'fingerprint' is distinct from p_expected then
    raise exception 'roles changed; preview again' using detail = 'bulk_role_change:preview_again';
  end if;

  -- A savepoint per person per phase. If a mixed person's *removal* fails,
  -- roll back the attempt including their earlier grants, and replay without
  -- them under the same locks. Each restart permanently excludes a person.
  loop
    begin
      foreach phase in array array['add', 'remove'] loop
        for person in
          select distinct x."userId" from pg_catalog.jsonb_to_recordset(plan -> 'rows')
            x("userId" uuid, status text, action text)
          where x.status = 'change' and x.action = phase and not (failed ? x."userId"::text)
          order by x."userId"
        loop
          begin
            for item in
              select x.* from pg_catalog.jsonb_to_recordset(plan -> 'rows')
                x("userId" uuid, status text, action text, scope text, "chapterId" text, role text)
              where x."userId" = person and x.status = 'change' and x.action = phase
            loop
              if item.scope = 'organization' then
                role_key := org::text || ':' || person::text || ':' || item.role;
                before_state := private.learning_membership_state('public.organization_role_grants', role_key);
                if phase = 'add' then
                  insert into public.organization_role_grants (organization_id, user_id, role, granted_by)
                  values (org, person, item.role, caller);
                else
                  -- A proposed replacement may have failed its savepoint.
                  if item.role = 'admin' and not exists (
                    select 1 from public.organization_role_grants g
                    join public.organization_memberships m on m.organization_id = g.organization_id and m.user_id = g.user_id
                    where g.organization_id = org and g.role = 'admin' and g.user_id <> person and m.status = 'active'
                  ) then
                    raise exception 'cannot remove the last organization admin' using errcode = '22023';
                  end if;
                  delete from public.organization_role_grants g
                  where g.organization_id = org and g.user_id = person and g.role = item.role;
                end if;
                insert into public.organization_audit_events
                  (organization_id, event_type, actor_user_id, idempotency_key, metadata)
                values (org, case when phase = 'add' then 'organization_role_granted' else 'organization_role_revoked' end,
                  caller, extensions.gen_random_uuid(), pg_catalog.jsonb_build_object(
                    'organizationId', org, 'userId', person, 'role', item.role, 'operationId', operation));
                if phase = 'add' then
                  perform private.learning_membership_journal('organization_role_grant',
                    'public.organization_role_grants', role_key, before_state);
                else
                  perform private.learning_membership_journal('organization_role_revoke',
                    'public.organization_role_grants', role_key, before_state);
                end if;
              else
                role_key := person::text || ':' || item.role || ':' || item."chapterId";
                before_state := private.learning_membership_state('public.member_role_chapters', role_key);
                if phase = 'add' then
                  insert into public.member_roles (user_id, role, granted_by, chapter_id)
                  values (person, item.role, caller, item."chapterId") on conflict (user_id, role) do nothing;
                  insert into public.member_role_chapters (user_id, role, chapter_id, granted_by)
                  values (person, item.role, item."chapterId", caller);
                else
                  delete from public.member_role_chapters r
                  where r.user_id = person and r.role = item.role and r.chapter_id = item."chapterId";
                  perform private.reconcile_legacy_member_roles(person, item.role);
                end if;
                insert into public.member_admin_audit (actor, action, target_user, detail)
                values (caller, case when phase = 'add' then 'grant_role' else 'revoke_role' end, person,
                  pg_catalog.jsonb_build_object('role', item.role, 'chapterId', item."chapterId",
                    'changed', true, 'operationId', operation));
                if phase = 'add' then
                  perform private.learning_membership_journal('chapter_role_grant',
                    'public.member_role_chapters', role_key, before_state);
                else
                  perform private.learning_membership_journal('chapter_role_revoke',
                    'public.member_role_chapters', role_key, before_state);
                end if;
              end if;
            end loop;
            set constraints public.z97_chapter_keeps_an_admin immediate;
            set constraints public.z97_chapter_keeps_an_admin deferred;
          exception when integrity_constraint_violation or insufficient_privilege or invalid_parameter_value or raise_exception then
            failure := case when sqlerrm in ('cannot remove the last organization admin', 'cannot remove the last chapter admin')
              then sqlerrm else 'role change blocked; review this person and retry' end;
            failed := failed || pg_catalog.jsonb_build_object(person::text, failure);
            if phase = 'remove' and exists (
              select 1 from pg_catalog.jsonb_to_recordset(plan -> 'rows') x("userId" uuid, status text, action text)
              where x."userId" = person and x.status = 'change' and x.action = 'add'
            ) then
              raise exception 'retry without mixed person' using errcode = 'UB001';
            end if;
          end;
        end loop;
      end loop;
      exit;
    exception when sqlstate 'UB001' then
      continue;
    end;
  end loop;

  with outcomes as (
    select x."userId" as id,
      pg_catalog.count(*) filter (where x.status = 'change' and not (failed ? x."userId"::text)) as changed,
      coalesce(failed ->> x."userId"::text,
        pg_catalog.min(x.reason) filter (where x.status = 'refused' and x.reason <> 'another change for this person was refused')) as refusal
    from pg_catalog.jsonb_to_recordset(plan -> 'rows') x("userId" uuid, status text, reason text)
    group by x."userId"
  )
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', id, 'changed', changed > 0, 'retry', refusal is not null,
      'reason', case when changed = 0 then coalesce(refusal, 'already so') end) order by id),
    pg_catalog.jsonb_build_object('people', pg_catalog.count(*), 'changed', pg_catalog.count(*) filter (where changed > 0),
      'refused', pg_catalog.count(*) filter (where refusal is not null), 'rolesChanged', pg_catalog.sum(changed))
  into results, counts from outcomes;

  insert into public.organization_audit_events (organization_id, event_type, actor_user_id, idempotency_key, metadata)
  values (org, 'bulk_role_change', caller, operation,
    pg_catalog.jsonb_build_object('organizationId', org, 'operationId', operation, 'counts', counts));
  return pg_catalog.jsonb_build_object('organizationId', org, 'operationId', operation, 'counts', counts, 'results', results);
end;
end;
$function$;
revoke all on function public.apply_bulk_role_changes(jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.apply_bulk_role_changes(jsonb, text) to authenticated;

notify pgrst, 'reload schema';
commit;

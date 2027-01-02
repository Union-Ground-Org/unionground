-- #14683 (REQ-UNIONGROUND-OFFICER-OFFBOARDING-AND-BULK-ROLE-CHANGES-20261218),
-- slice A: offboarding one departing officer in one confirm.
--
-- Built on the recommended options of the owner page for #14683 (questions
-- 1-4, option A each): the person keeps their membership; every open case,
-- open task and covered member is given to a person the Admin chose, or
-- nothing happens; every sign-in session ends; pending invitations they sent
-- that grant a staff role or Admin are revoked, plain member invitations are
-- kept.
--
-- - public.preview_member_offboarding(p_user_id) lists, for an Admin of the
--   selected organization (two-step sign-in), everything the person holds in
--   that organization: organization roles, chapter roles and offices with
--   their unit or committee, steward unit assignments, regions, open cases
--   where they are the steward or the coordinator, open tasks assigned to
--   them, members they cover, pending invitations they sent (each marked
--   revoke or keep), the number of sign-in sessions, whether SCIM manages
--   them (a note only), what blocks offboarding (the last organization
--   Admin, the last live Admin of a chapter, a running learning period) and
--   a fingerprint of all of it except the session count.
-- - public.offboard_member(p_user_id, p_plan, p_expected) does it in one
--   transaction. It takes the case-graph gate and the exclusive Auth
--   bookkeeping lock first (it ends Auth sessions, as SCIM deprovisioning
--   does), then the tenant role lock and the chapter last-Admin locks, and
--   recomputes the preview under them: a different fingerprint answers
--   "preview again" and changes nothing. A blocked item refuses. p_plan
--   must name a person for every open case role, task and covered member,
--   and nothing else; each named person is checked the way the single-item
--   paths check them (case and coverage scope through
--   private.actor_role_covers_member, a task assignee through an active
--   membership in the task's chapter). Then cases are reassigned with the
--   assignment audit row public.assign_member_case writes, tasks get their
--   assignee list with the person replaced (as set_chapter_task_assignees
--   writes it; the task triggers audit and broadcast it), coverage moves to
--   the named steward, staff and Admin invitations are revoked with their
--   invitation audit row, every role in the organization is removed (chapter
--   roles and offices, whose unit and committee scopes cascade, then the
--   legacy role rows and the organization grants, whose steward units and
--   regions cascade, as SCIM deprovisioning removes them) with one role
--   audit row each, and every Auth and PIN session ends. The membership is
--   kept. One organization_audit_events row 'member_offboarded' carries the
--   operation id and the counts; every child audit row carries the operation
--   id too.
-- - Successors are never granted here. A chapter whose last live Admin is
--   the person stays blocked until another member is made its Admin through
--   the existing grant (and, when it is released, the second-Admin rule of
--   #14660). z97_chapter_keeps_an_admin stays the backstop at commit.
-- - Offboarding is refused while the organization's learning period runs:
--   ended sessions cannot be undone, so it is never a practice action.
-- - Gate round 1 on #15150, repaired here:
--   r1o1: a task in a chapter other than the Admin's selected one was
--   refused by private.prepare_chapter_task, whose new primary assignee had
--   to have the Admin's chapter selected. The trigger is re-emitted with one
--   change: for the one task offboarding names in the transaction-local
--   setting sg.offboarding_task, the new primary assignee must be a live
--   member of the task's own chapter instead. Every other write keeps the
--   own-chapter rule.
--   r1o2: coverage of a member who is no longer a live member of that
--   chapter (nothing deletes it when a membership ends) could take no
--   successor. It is listed apart and deleted; an open case whose member
--   left its chapter has the person's role on it cleared, with the
--   assignment audit row.
--   r2o1: a chapter budget office (member_chapter_memberships.budget_office)
--   still gave budget access. It is listed and cleared, with the
--   chapter_budget_office ledger row set_chapter_budget_office writes. The
--   same sweep found two more grants that would outlive the roles: open
--   restricted-case access grants (revoked, with their casework audit row)
--   and a pending claim to lead an inactive chapter, which a scheduled job
--   would grant (rejected, with its notice).
--   r1o3/r2o2: pending handoffs to or from the person are listed and
--   cancelled, with the member_handoff_cancelled audit row.
--
-- Locks: ACCESS EXCLUSIVE on public.organization_audit_events for the two
-- constraint swaps (one validation scan each); private.prepare_chapter_task
-- is replaced and five functions are created; none is run.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = '';

do $predecessors$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(con.oid)) from pg_catalog.pg_constraint con
      where con.conrelid = 'public.organization_audit_events'::regclass
        and con.conname = 'organization_audit_events_event_type_check')
     is distinct from '1e6e8f3474bb4eb4412cbfaf82859322' then
    raise exception 'unreviewed constraint: organization_audit_events_event_type_check' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(con.oid)) from pg_catalog.pg_constraint con
      where con.conrelid = 'public.organization_audit_events'::regclass
        and con.conname = 'organization_audit_events_metadata_keys')
     is distinct from '002bff354f7e02933caffc87e74b453e' then
    raise exception 'unreviewed constraint: organization_audit_events_metadata_keys' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.prepare_chapter_task()'::regprocedure))
     is distinct from '75539d3156e2fca79c704d31480ffc09' then
    raise exception 'unreviewed predecessor: private.prepare_chapter_task()' using errcode = '55000';
  end if;
end;
$predecessors$;

alter table public.organization_audit_events drop constraint organization_audit_events_event_type_check,
  add constraint organization_audit_events_event_type_check CHECK ((event_type = ANY (ARRAY['first_organization_bootstrap'::text, 'organization_membership_granted'::text, 'organization_membership_revoked'::text, 'organization_role_granted'::text, 'group_role_anchor_changed'::text, 'organization_role_revoked'::text, 'staff_mfa_policy_changed'::text, 'qa_question_asked'::text, 'qa_official_replied'::text, 'qa_follow_up_replied'::text, 'qa_answer_accepted'::text, 'qa_answer_unaccepted'::text, 'qa_vote_toggled'::text, 'qa_edited'::text, 'qa_deleted'::text, 'analytics_snapshot_read'::text, 'analytics_export_requested'::text, 'pay_scale_grade_upserted'::text, 'pay_scale_step_upserted'::text, 'integration_provider_changed'::text, 'integration_webhook_changed'::text, 'integration_api_key_changed'::text, 'organization_job_acknowledged'::text, 'organization_job_retry_requested'::text, 'survey_draft_saved'::text, 'survey_published'::text, 'survey_closed'::text, 'survey_reopened'::text, 'survey_session_saved'::text, 'survey_session_submitted'::text, 'case_deadline_extension_requested'::text, 'case_deadline_change_reviewed'::text, 'case_deadline_applied'::text, 'case_checklist_patched'::text, 'case_step_advanced'::text, 'case_restriction_toggled'::text, 'case_restriction_access_changed'::text, 'case_alert_acknowledged'::text, 'case_alert_escalated'::text, 'case_reminder_created'::text, 'case_reminder_disposed'::text, 'knowledge_file_uploaded'::text, 'knowledge_file_reviewed'::text, 'knowledge_file_published_to_catalog'::text, 'knowledge_file_downloaded'::text, 'knowledge_source_retried'::text, 'knowledge_source_chunks_cleared'::text, 'contract_clause_created'::text, 'contract_clause_updated'::text, 'contract_clause_retired'::text, 'contract_clause_restored'::text, 'member_access_recorded'::text, 'knowledge_collection_changed'::text, 'knowledge_collection_item_changed'::text, 'knowledge_revision_restored'::text, 'knowledge_ingest_authorized'::text, 'google_drive_operation_authorized'::text, 'member_handoff_initiated'::text, 'member_handoff_acknowledged'::text, 'member_handoff_declined'::text, 'member_handoff_cancelled'::text, 'member_profile_updated'::text, 'member_profiles_bulk_updated'::text, 'welcome_campaign_saved'::text, 'welcome_messages_queued'::text, 'member_operations_import_committed'::text, 'dues_assessment_issued'::text, 'dues_manual_payment_recorded'::text, 'dues_credit_event_applied'::text, 'dues_reminder_queued'::text, 'dues_financial_identity_selected'::text, 'dues_financial_identity_provisioned'::text, 'dues_stripe_connected'::text, 'dues_stripe_oauth_deferred'::text, 'dues_stripe_oauth_failed'::text, 'dues_checkout_attention_resolved'::text, 'dues_stripe_oauth_recovery_required'::text, 'organization_export_completed'::text, 'public_interest_leads_read'::text, 'dues_stripe_disconnect_requested'::text, 'dues_stripe_disconnected'::text, 'dues_stripe_disconnect_attention'::text, 'chapter_space_controls_updated'::text, 'survey_reminders_queued'::text, 'survey_privacy_floor_changed'::text, 'survey_operations_configured'::text, 'survey_task_updated'::text, 'survey_response_review_updated'::text, 'pulse_prompt_saved'::text, 'weekly_question_reviewed'::text, 'weekly_question_policy_saved'::text, 'weekly_question_selection_run'::text, 'live_poll_saved'::text, 'live_poll_transitioned'::text, 'member_operations_import_discarded'::text, 'welcome_campaign_step_saved'::text, 'welcome_member_enrolled'::text, 'welcome_enrollment_transitioned'::text, 'member_economics_items_imported'::text, 'member_economics_item_status_changed'::text, 'coordinator_people.setup_changed'::text, 'coordinator_people.current_changed'::text, 'coordinator_people.list_archived'::text, 'coordinator_people.archive_policy_changed'::text, 'coordinator_people.archive_hold_placed'::text, 'coordinator_people.archive_hold_released'::text, 'member_offboarded'::text])));

alter table public.organization_audit_events drop constraint organization_audit_events_metadata_keys,
  add constraint organization_audit_events_metadata_keys CHECK (((metadata - ARRAY['organizationId'::text, 'chapterId'::text, 'slug'::text, 'name'::text, 'role'::text, 'userId'::text, 'status'::text, 'requireStaffMfa'::text, 'requireMemberMfa'::text, 'questionId'::text, 'replyId'::text, 'targetKind'::text, 'voted'::text, 'kind'::text, 'surface'::text, 'exportFormat'::text, 'rowCount'::text, 'suppressedCount'::text, 'expiresAt'::text, 'grade'::text, 'stepNumber'::text, 'effectiveOn'::text, 'action'::text, 'provider'::text, 'host'::text, 'events'::text, 'entityType'::text, 'entityId'::text, 'fromStatus'::text, 'toStatus'::text, 'fromRole'::text, 'toRole'::text, 'eventType'::text, 'domain'::text, 'jobName'::text, 'runId'::text, 'remediation'::text, 'outcome'::text, 'count'::text, 'fieldsChanged'::text, 'reasonCode'::text, 'exportType'::text, 'cadence'::text, 'surveyId'::text, 'sessionId'::text, 'privacyMinResponses'::text, 'caseId'::text, 'fromStep'::text, 'toStep'::text, 'previousDeadline'::text, 'newDeadline'::text, 'alertId'::text, 'reminderId'::text, 'restricted'::text, 'fileId'::text, 'sourceId'::text, 'category'::text, 'library'::text, 'reviewStatus'::text, 'indexStatus'::text, 'byteSize'::text, 'handoffId'::text, 'fromStewardId'::text, 'toStewardId'::text, 'clauseId'::text, 'article'::text, 'collectionId'::text, 'visibility'::text, 'scope'::text, 'itemKind'::text, 'itemId'::text, 'included'::text, 'articleId'::text, 'restoredRevisionId'::text, 'restoredFromVersion'::text, 'newVersion'::text, 'accountEmail'::text, 'fields'::text, 'version'::text, 'campaignId'::text, 'batchId'::text, 'scopeKind'::text, 'eligibleCount'::text, 'amountCents'::text, 'obligationId'::text, 'receiptNumber'::text, 'eventKind'::text, 'channel'::text, 'attemptId'::text, 'selectedHat'::text, 'requestedBy'::text, 'reservationId'::text, 'resolution'::text, 'evidenceReference'::text, 'reason'::text, 'failureClass'::text, 'publishedPreserved'::text, 'publishedCandidatesStaged'::text, 'publishedRetirementsStaged'::text, 'staleCandidatesCleared'::text, 'draftsRetired'::text, 'oauthStateFinalized'::text, 'resumedRecordedExchange'::text, 'spaceId'::text, 'postingMode'::text, 'slowModeSeconds'::text, 'approvalsRequired'::text, 'taskId'::text, 'reviewId'::text, 'promptId'::text, 'pollId'::text, 'operationId'::text, 'counts'::text]) = '{}'::jsonb));

-- r1o1 (#15150): the task trigger, the latest definition
-- (20260910045839) with one change. When public.offboard_member names the
-- task it is updating in sg.offboarding_task, a new primary assignee is
-- accepted as a live member of the task's own chapter instead of only a
-- member whose selected chapter is the Admin's. Every other path is
-- byte-for-byte what it was.
create or replace function private.prepare_chapter_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Preserve the installed lifecycle -> case-graph -> tenant lock order.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  caller_name text;
  resolved_assignee_name text;
  previous_assignee uuid;
  automation_insert boolean := false;
  automation_update boolean := false;
  automation_effect public.organization_automation_effects%rowtype;
  automation_run public.organization_automation_runs%rowtype;
  automation_definition public.organization_automation_definitions%rowtype;
  expected_title text;
  offboarding boolean := false;
begin
  -- ON DELETE SET NULL updates are nested trigger writes. They may still see
  -- stale ambient JWT claims for the identity being deleted, so trigger depth
  -- participates in the gate. Match only the exact FK-detach shape: no
  -- business field may change and identities only stay unchanged or become
  -- NULL. This runs before user-edit normalization, notification, and audit.
  if (caller is null or pg_catalog.pg_trigger_depth() > 1)
     and tg_op = 'UPDATE'
     and (pg_catalog.to_jsonb(new) - array[
       'created_by', 'updated_by', 'assignee_id', 'assignee_name', 'deleted_by'
     ]::text[]) = (pg_catalog.to_jsonb(old) - array[
       'created_by', 'updated_by', 'assignee_id', 'assignee_name', 'deleted_by'
     ]::text[])
     and (new.created_by is null or new.created_by is not distinct from old.created_by)
     and (new.updated_by is null or new.updated_by is not distinct from old.updated_by)
     and (new.assignee_id is null or new.assignee_id is not distinct from old.assignee_id)
     and (new.deleted_by is null or new.deleted_by is not distinct from old.deleted_by)
     and (
       new.created_by is distinct from old.created_by
       or new.updated_by is distinct from old.updated_by
       or new.assignee_id is distinct from old.assignee_id
       or new.deleted_by is distinct from old.deleted_by
     ) then
    if new.assignee_id is null and new.assignee_id is distinct from old.assignee_id then
      new.assignee_name := '';
    else
      new.assignee_name := old.assignee_name;
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    select e.* into automation_effect
    from public.organization_automation_effects e
    where e.planned_task_id = new.id
      and e.status = 'pending'
    for update of e;

    if found then
      select r.* into strict automation_run
      from public.organization_automation_runs r
      where r.id = automation_effect.run_id
        and r.organization_id = automation_effect.organization_id
        and r.definition_id = automation_effect.definition_id
        and r.status = 'in_progress';

      select d.* into strict automation_definition
      from public.organization_automation_definitions d
      where d.id = automation_effect.definition_id
        and d.organization_id = automation_effect.organization_id
        and d.version = automation_run.definition_version
        and d.action_kind = 'create_standard_task';

      if not exists (
        select 1 from public.chapters ch
        where ch.id = automation_effect.chapter_id
          and ch.organization_id = automation_effect.organization_id
      ) then
        raise exception 'automation effect chapter is outside the organization'
          using errcode = '42501';
      end if;

      automation_insert := true;
      caller := automation_run.initiated_by;
      caller_chapter := automation_effect.chapter_id;
      caller_name := 'Automation';
      expected_title := case automation_definition.trigger_kind
        when 'overdue_task' then 'Review overdue work'
        when 'case_deadline' then 'Prepare for a case deadline'
        when 'unassigned_case' then 'Assign case ownership'
        else 'Review connected work'
      end;
    end if;
  end if;

  if tg_op = 'UPDATE' then
    select e.* into automation_effect from public.organization_automation_effects e
    join public.organization_automation_runs r on r.id=e.run_id and r.organization_id=e.organization_id and r.status='in_progress'
    join public.organization_automation_definitions d on d.id=e.definition_id and (d.version=r.definition_version or e.rollback_target is not null) and d.schema_version=2
    where e.task_id=new.id and e.status='pending' and e.action_kind in ('assign_task','raise_task_priority')
    and e.source_kind='task' and e.source_id=new.id::text and e.chapter_id=new.chapter_id
    and (to_jsonb(new)-array['assignee_id','priority'])=(to_jsonb(old)-array['assignee_id','priority'])
    and case e.action_kind when 'assign_task' then new.assignee_id::text is not distinct from coalesce(e.rollback_target,e.after_value)->>'assigneeId' and new.priority=old.priority
    else new.priority=coalesce(e.rollback_target,e.after_value)->>'priority' and new.assignee_id is not distinct from old.assignee_id end
    for update of e;
    if found then
      select d.* into strict automation_definition from public.organization_automation_definitions d where d.id=automation_effect.definition_id;
      if not private.automation_v2_operator(coalesce(caller,automation_definition.updated_by),automation_effect.organization_id) then
        raise exception 'automation authority unavailable' using errcode='42501';
      end if;
      caller:=coalesce(caller,automation_definition.updated_by);
      caller_chapter:=automation_effect.chapter_id;
      caller_name:='Automation';
      automation_update:=true;
    end if;
  end if;

  if caller is null and not automation_insert and not automation_update then
    raise exception 'authentication required';
  end if;

  if not automation_insert and not automation_update then
    select p.chapter_id, p.full_name
      into caller_chapter, caller_name
    from public.member_profiles p
    where p.id = caller;
  end if;

  -- #14683: offboarding a departing officer hands their task to a live
  -- member of the task's own chapter, whatever chapter the Admin has
  -- selected. It names the one task it updates in a transaction-local
  -- setting and clears it after that statement. Only the new primary
  -- assignee check reads the task's chapter; the chapter, creator and
  -- number stay immutable below, and no insert takes this path.
  if tg_op = 'UPDATE' and caller is not null and not automation_update
     and coalesce(pg_catalog.current_setting('sg.offboarding_task', true), '') = new.id::text then
    offboarding := true;
    caller_chapter := new.chapter_id;
  end if;

  if caller_chapter is null then
    raise exception 'member chapter required';
  end if;

  new.title := pg_catalog.btrim(new.title);
  new.description := pg_catalog.btrim(new.description);
  new.workstream := pg_catalog.btrim(new.workstream);

  if automation_insert and (
    new.title is distinct from expected_title
    or new.description <> ''
    or new.chapter_id is distinct from caller_chapter
    or new.status <> 'to_do'
    or new.priority is distinct from automation_definition.task_priority
    or new.workstream <> 'General'
    or new.assignee_id is not null
    or new.start_date is not null
    or new.due_date is not null
    or new.progress <> 0
    or new.blocked
    or new.milestone
    or new.task_type <> 'general'
  ) then
    raise exception 'automation task shape rejected' using errcode = '23514';
  end if;

  if new.assignee_id is null then
    new.assignee_name := '';
  elsif tg_op = 'INSERT'
     or new.assignee_id is distinct from old.assignee_id then
    select p.full_name
      into resolved_assignee_name
    from public.member_profiles p
    where p.id = new.assignee_id
      and case when offboarding then exists (
          select 1
          from public.member_chapter_memberships m
          join public.chapters c on c.id = m.chapter_id
          join public.organization_memberships om
            on om.organization_id = c.organization_id and om.user_id = m.user_id and om.status = 'active'
          where m.user_id = new.assignee_id and m.chapter_id = new.chapter_id and m.status = 'active')
        else p.chapter_id = caller_chapter end;

    if resolved_assignee_name is null then
      raise exception 'assignee must be a member of your chapter'
        using errcode = '22023';
    end if;
    new.assignee_name := pg_catalog.btrim(resolved_assignee_name);
  elsif coalesce(pg_catalog.current_setting('sg.refresh_names', true), '') = '1' then
    new.assignee_name := pg_catalog.btrim(new.assignee_name);
  else
    new.assignee_name := old.assignee_name;
  end if;

  if tg_op = 'INSERT' then
    new.chapter_id := caller_chapter;
    new.created_by := caller;
    new.created_at := pg_catalog.now();
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('chapter_tasks.task_number:' || caller_chapter, 0));

    insert into private.chapter_task_number_counters (chapter_id, last_number)
    select caller_chapter, coalesce(pg_catalog.max(t.task_number), 0)
    from public.chapter_tasks t
    where t.chapter_id = caller_chapter
    on conflict (chapter_id) do nothing;

    update private.chapter_task_number_counters c
       set last_number = c.last_number + 1
     where c.chapter_id = caller_chapter
     returning c.last_number into new.task_number;
  elsif new.chapter_id is distinct from old.chapter_id
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at
     or new.task_number is distinct from old.task_number then
    raise exception 'task ownership fields are immutable';
  end if;

  new.updated_by := caller;
  new.updated_at := pg_catalog.now();

  if new.status = 'done' then
    new.progress := 100;
    new.done_at := case when tg_op = 'UPDATE' then coalesce(old.done_at, pg_catalog.now()) else pg_catalog.now() end;
  else
    if tg_op = 'UPDATE' and old.done_at is not null
       and new.progress = 100 and old.progress = 100 then
      new.progress := 99;
    end if;
    new.done_at := null;
  end if;

  -- Preserve normal in-app assignment notices; the transaction-bound receipt
  -- guard in enqueue_notification_deliveries suppresses only external transport.
  previous_assignee := case when tg_op = 'UPDATE' then old.assignee_id else null end;
  if new.assignee_id is distinct from previous_assignee then
    if new.assignee_id is not null and new.assignee_id <> caller then
      perform private.notify_member(
        new.assignee_id, 'task.assigned',
        pg_catalog.jsonb_build_object('name', coalesce(caller_name, 'Someone')), 'tasks');
    end if;
    if previous_assignee is not null and previous_assignee <> caller then
      perform private.notify_member(
        previous_assignee, 'task.unassigned',
        pg_catalog.jsonb_build_object('name', coalesce(caller_name, 'Someone')), 'tasks');
    end if;
  end if;
  return new;
end;
end;
$function$;

-- The caller's organization, after the checks both entry points share: an
-- Admin of the selected organization with a satisfied second factor, not
-- offboarding themselves, naming a person with an active membership there.
-- A person of another organization gets the same answer as a missing one.
create function private.member_offboarding_organization(p_user_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_mobile_staff_organization();
begin
  if caller is null or org is null or not private.mfa_satisfied()
     or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'person required' using errcode = '22023';
  end if;
  if p_user_id = caller then
    raise exception 'you cannot offboard yourself' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.organization_memberships om
    where om.organization_id = org and om.user_id = p_user_id and om.status = 'active'
  ) then
    raise exception 'active organization membership required' using errcode = '22023';
  end if;
  return org;
end;
$function$;
revoke all on function private.member_offboarding_organization(uuid) from public, anon, authenticated, service_role;

-- Whether someone is a live member of a chapter of the organization: an
-- active organization membership and an active chapter membership, the two
-- private.actor_role_covers_member requires of the member a steward or
-- coordinator is assigned to.
create function private.member_offboarding_live_member(p_organization_id uuid, p_chapter_id text, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
      select 1 from public.organization_memberships om
      where om.organization_id = p_organization_id and om.user_id = p_user_id and om.status = 'active')
    and exists (
      select 1 from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id and c.organization_id = p_organization_id
      where m.chapter_id = p_chapter_id and m.user_id = p_user_id and m.status = 'active');
$function$;
revoke all on function private.member_offboarding_live_member(uuid, text, uuid) from public, anon, authenticated, service_role;

-- What the person holds in one organization, in a canonical order, so the
-- md5 of its text is the preview's fingerprint. Volatile, as is the
-- preview that returns it: the learning-period check reads the clock
-- through private.learning_period_running, which is volatile. The session count is not in
-- it: every session ends, and a new sign-in must not force a new preview.
create function private.member_offboarding_state(p_organization_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  state jsonb;
begin
  select pg_catalog.jsonb_build_object(
    'organizationId', p_organization_id,
    'userId', p_user_id,
    'fullName', (select p.full_name from public.member_profiles p where p.id = p_user_id),
    'organizationRoles', coalesce((
      select pg_catalog.jsonb_agg(g.role order by g.role)
      from public.organization_role_grants g
      where g.organization_id = p_organization_id and g.user_id = p_user_id), '[]'::jsonb),
    'chapterRoles', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'chapterId', r.chapter_id, 'role', r.role, 'unitId', s.unit_id, 'committeeId', s.committee_id)
        order by r.chapter_id, r.role)
      from public.member_role_chapters r
      join public.chapters c on c.id = r.chapter_id and c.organization_id = p_organization_id
      left join private.chapter_role_scopes s
        on s.user_id = r.user_id and s.chapter_id = r.chapter_id and s.role = r.role
      where r.user_id = p_user_id), '[]'::jsonb),
    'stewardUnits', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('chapterId', a.chapter_id, 'unitId', a.unit_id)
        order by a.chapter_id)
      from private.organization_steward_unit_assignments a
      where a.organization_id = p_organization_id and a.user_id = p_user_id), '[]'::jsonb),
    'regions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('groupId', g.group_id, 'role', g.role)
        order by g.group_id)
      from private.organization_group_steward_roots g
      where g.organization_id = p_organization_id and g.user_id = p_user_id), '[]'::jsonb),
    'cases', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'caseId', mc.id, 'chapterId', mc.chapter_id, 'reference', mc.reference,
          'steward', mc.steward_user_id is not distinct from p_user_id,
          'coordinator', mc.coordinator_user_id is not distinct from p_user_id)
        order by mc.id)
      from public.member_cases mc
      where mc.organization_id = p_organization_id and mc.status = 'active' and mc.learning_undone_at is null
        and (mc.steward_user_id = p_user_id or mc.coordinator_user_id = p_user_id)
        and private.member_offboarding_live_member(p_organization_id, mc.chapter_id, mc.user_id)), '[]'::jsonb),
    -- An open case whose member is no longer a live member of its chapter
    -- can take no successor (private.actor_role_covers_member refuses every
    -- one), so the person's role on it is cleared.
    'staleCases', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'caseId', mc.id, 'chapterId', mc.chapter_id, 'reference', mc.reference,
          'steward', mc.steward_user_id is not distinct from p_user_id,
          'coordinator', mc.coordinator_user_id is not distinct from p_user_id)
        order by mc.id)
      from public.member_cases mc
      where mc.organization_id = p_organization_id and mc.status = 'active' and mc.learning_undone_at is null
        and (mc.steward_user_id = p_user_id or mc.coordinator_user_id = p_user_id)
        and not private.member_offboarding_live_member(p_organization_id, mc.chapter_id, mc.user_id)), '[]'::jsonb),
    'tasks', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'taskId', t.id, 'chapterId', t.chapter_id, 'title', t.title, 'status', t.status)
        order by t.id)
      from public.chapter_tasks t
      join public.chapters c on c.id = t.chapter_id and c.organization_id = p_organization_id
      where t.deleted_at is null and t.status <> 'done'
        and (t.assignee_id = p_user_id or exists (
          select 1 from public.chapter_task_assignments a where a.task_id = t.id and a.assignee_id = p_user_id))), '[]'::jsonb),
    'coverage', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'chapterId', r.chapter_id, 'memberUserId', r.member_user_id, 'memberName', p.full_name)
        order by r.chapter_id, r.member_user_id)
      from public.member_steward_relationships r
      left join public.member_profiles p on p.id = r.member_user_id
      where r.organization_id = p_organization_id and r.steward_user_id = p_user_id
        and private.member_offboarding_live_member(p_organization_id, r.chapter_id, r.member_user_id)), '[]'::jsonb),
    -- Coverage of someone who is no longer a live member of that chapter is
    -- left over (nothing deletes it when a membership ends) and is removed.
    'staleCoverage', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'chapterId', r.chapter_id, 'memberUserId', r.member_user_id)
        order by r.chapter_id, r.member_user_id)
      from public.member_steward_relationships r
      where r.organization_id = p_organization_id and r.steward_user_id = p_user_id
        and not private.member_offboarding_live_member(p_organization_id, r.chapter_id, r.member_user_id)), '[]'::jsonb),
    -- Pending handoffs to or from the person: the person could still accept
    -- one, and one they started would replace the successor named here.
    'handoffs', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'handoffId', h.id, 'chapterId', h.chapter_id, 'memberUserId', h.member_user_id,
          'fromStewardId', h.from_steward_id, 'toStewardId', h.to_steward_id)
        order by h.id)
      from public.member_handoffs h
      where h.organization_id = p_organization_id and h.status = 'pending'
        and (h.to_steward_id = p_user_id or h.from_steward_id = p_user_id)), '[]'::jsonb),
    'invitations', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'invitationId', i.id, 'chapterId', i.chapter_id, 'fullName', i.full_name,
          'initialRole', i.initial_role, 'status', i.status,
          'action', case when i.initial_role is null then 'keep' else 'revoke' end)
        order by i.id)
      from public.member_invitations i
      join public.chapters c on c.id = i.chapter_id and c.organization_id = p_organization_id
      where i.invited_by = p_user_id and i.status in ('pending', 'accepting')), '[]'::jsonb),
    -- A chapter budget office rides on the membership row
    -- (private.chapter_budget_context reads it) and is cleared.
    'budgetOffices', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('chapterId', m.chapter_id, 'office', m.budget_office)
        order by m.chapter_id)
      from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id and c.organization_id = p_organization_id
      where m.user_id = p_user_id and m.budget_office is not null), '[]'::jsonb),
    -- Open access grants to restricted cases: they read only with a staff
    -- role, which offboarding removes, and are revoked so a later role does
    -- not bring them back.
    'caseAccess', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('grantId', g.id, 'caseId', g.case_id, 'chapterId', g.chapter_id)
        order by g.id)
      from public.casework_access_grants g
      where g.organization_id = p_organization_id and g.grantee_user_id = p_user_id and g.revoked_at is null), '[]'::jsonb),
    -- A pending claim to lead an inactive chapter: the scheduled job would
    -- grant it after its waiting period, so it is rejected.
    'leadershipClaims', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('claimId', l.id, 'chapterId', l.chapter_id)
        order by l.id)
      from public.chapter_leadership_claims l
      where l.organization_id = p_organization_id and l.claimant_user_id = p_user_id and l.status = 'pending'), '[]'::jsonb),
    'scimManaged', exists (
      select 1 from public.scim_users su
      where su.organization_id = p_organization_id and su.auth_user_id = p_user_id),
    'blocked', coalesce((
      select pg_catalog.jsonb_agg(b.item order by b.reason, b.chapter_id nulls first)
      from (
        select 'learning_period'::text reason, null::text chapter_id,
          pg_catalog.jsonb_build_object('reason', 'learning_period') item
        where private.learning_period_running(p_organization_id) is not null
        union all
        -- One rule for the organization's last Admin: Admin grants held with
        -- an active membership, as SCIM deprovisioning counts them.
        select 'last_organization_admin', null,
          pg_catalog.jsonb_build_object('reason', 'last_organization_admin')
        where exists (
            select 1 from public.organization_role_grants g
            join public.organization_memberships m
              on m.organization_id = g.organization_id and m.user_id = g.user_id and m.status = 'active'
            where g.organization_id = p_organization_id and g.user_id = p_user_id and g.role = 'admin')
          and (
            select pg_catalog.count(*) from public.organization_role_grants g
            join public.organization_memberships m
              on m.organization_id = g.organization_id and m.user_id = g.user_id and m.status = 'active'
            where g.organization_id = p_organization_id and g.role = 'admin') <= 1
        union all
        -- The only live Admin of a chapter (an Admin row with an active
        -- chapter membership), as z97_chapter_keeps_an_admin decides it.
        select 'last_chapter_admin', r.chapter_id,
          pg_catalog.jsonb_build_object('reason', 'last_chapter_admin', 'chapterId', r.chapter_id)
        from public.member_role_chapters r
        join public.member_chapter_memberships m
          on m.user_id = r.user_id and m.chapter_id = r.chapter_id and m.status = 'active'
        join public.chapters c on c.id = r.chapter_id and c.organization_id = p_organization_id
        where r.user_id = p_user_id and r.role = 'admin'
          and not exists (
            select 1
            from public.member_role_chapters other_admin
            join public.member_chapter_memberships other_membership
              on other_membership.user_id = other_admin.user_id
             and other_membership.chapter_id = other_admin.chapter_id
             and other_membership.status = 'active'
            where other_admin.chapter_id = r.chapter_id and other_admin.role = 'admin'
              and other_admin.user_id <> p_user_id)
      ) b), '[]'::jsonb)
  ) into state;
  return state;
end;
$function$;
revoke all on function private.member_offboarding_state(uuid, uuid) from public, anon, authenticated, service_role;

create function public.preview_member_offboarding(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  org uuid;
  state jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  org := private.member_offboarding_organization(p_user_id);
  state := private.member_offboarding_state(org, p_user_id);
  return state || pg_catalog.jsonb_build_object(
    'sessions', (select pg_catalog.count(*) from auth.sessions s where s.user_id = p_user_id),
    'fingerprint', pg_catalog.md5(state::text));
end;
$function$;
revoke all on function public.preview_member_offboarding(uuid) from public, anon, authenticated, service_role;
grant execute on function public.preview_member_offboarding(uuid) to authenticated;

create function public.offboard_member(p_user_id uuid, p_plan jsonb, p_expected text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform pg_catalog.pg_advisory_xact_lock(509, 701);
  perform private.lock_case_graph(array[p_user_id], array[]::uuid[]);
declare
  caller uuid;
  caller_name text;
  org uuid;
  plan jsonb;
  state jsonb;
  operation uuid;
  item jsonb;
  entry jsonb;
  successor uuid;
  successor_label text;
  chapter_row record;
  case_row public.member_cases%rowtype;
  task_row public.chapter_tasks%rowtype;
  before_value jsonb;
  after_value jsonb;
  old_ids uuid[];
  new_ids uuid[];
  invitation_row public.member_invitations%rowtype;
  role_row record;
  cases_moved integer := 0;
  tasks_moved integer := 0;
  coverage_moved integer := 0;
  invitations_revoked integer := 0;
  invitations_kept integer := 0;
  chapter_roles integer := 0;
  organization_roles integer := 0;
  sessions_ended integer := 0;
  cases_unassigned integer := 0;
  coverage_removed integer := 0;
  handoffs_cancelled integer := 0;
  budget_offices integer := 0;
  case_access_revoked integer := 0;
  claims_rejected integer := 0;
  counts jsonb;
begin
  caller := (select auth.uid());
  if not private.mfa_satisfied() then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  org := private.member_offboarding_organization(p_user_id);

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || org::text, 509));
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-chapter:' || p_user_id::text, 0));
  -- Re-derive and reauthorize under the tenant lock, as the role paths do.
  if private.member_offboarding_organization(p_user_id) is distinct from org then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  -- The guard's own per-chapter locks, in chapter order, serialise the
  -- last-Admin check below with a commit-time check of the same chapter.
  for chapter_row in
    select r.chapter_id
    from public.member_role_chapters r
    join public.chapters c on c.id = r.chapter_id
    where r.user_id = p_user_id and r.role = 'admin' and c.organization_id = org
    order by r.chapter_id
  loop
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('chapter-last-admin:' || chapter_row.chapter_id, 509));
  end loop;

  state := private.member_offboarding_state(org, p_user_id);
  if p_expected is null or pg_catalog.md5(state::text) is distinct from p_expected then
    raise exception 'this person''s roles or work changed since the preview: preview again'
      using errcode = 'P0001', detail = 'offboarding:preview_again';
  end if;
  item := state -> 'blocked' -> 0;
  if item ->> 'reason' = 'learning_period' then
    raise exception 'offboarding is not available while the learning period runs' using errcode = '55000';
  elsif item ->> 'reason' = 'last_organization_admin' then
    raise exception 'cannot remove the last organization admin' using errcode = '22023';
  elsif item ->> 'reason' = 'last_chapter_admin' then
    raise exception 'cannot remove the last chapter admin'
      using errcode = '23514', detail = 'chapter:' || (item ->> 'chapterId'),
            hint = 'Make another member of this chapter an Admin first.';
  elsif item is not null then
    raise exception 'offboarding blocked' using errcode = '22023';
  end if;

  -- The plan names a person for every open case role, task and covered
  -- member, and nothing this person does not hold.
  plan := coalesce(p_plan, '{}'::jsonb);
  if pg_catalog.jsonb_typeof(plan) <> 'object' or (plan - array['cases', 'tasks', 'coverage']) <> '{}'::jsonb
     or pg_catalog.jsonb_typeof(coalesce(plan -> 'cases', '[]'::jsonb)) <> 'array'
     or pg_catalog.jsonb_typeof(coalesce(plan -> 'tasks', '[]'::jsonb)) <> 'array'
     or pg_catalog.jsonb_typeof(coalesce(plan -> 'coverage', '[]'::jsonb)) <> 'array' then
    raise exception 'offboarding plan must name cases, tasks and coverage' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(coalesce(plan -> 'cases', '[]'::jsonb)) e
    where not exists (select 1 from pg_catalog.jsonb_array_elements(state -> 'cases') s where s ->> 'caseId' = e ->> 'caseId'))
  or exists (
    select 1 from pg_catalog.jsonb_array_elements(coalesce(plan -> 'tasks', '[]'::jsonb)) e
    where not exists (select 1 from pg_catalog.jsonb_array_elements(state -> 'tasks') s where s ->> 'taskId' = e ->> 'taskId'))
  or exists (
    select 1 from pg_catalog.jsonb_array_elements(coalesce(plan -> 'coverage', '[]'::jsonb)) e
    where not exists (select 1 from pg_catalog.jsonb_array_elements(state -> 'coverage') s
      where s ->> 'chapterId' = e ->> 'chapterId' and s ->> 'memberUserId' = e ->> 'memberUserId')) then
    raise exception 'offboarding plan names an item this person does not hold' using errcode = '22023';
  end if;

  operation := extensions.gen_random_uuid();
  caller_name := coalesce((select p.full_name from public.member_profiles p where p.id = caller), 'Staff member');

  -- Cases: the write and the assignment audit row of public.assign_member_case.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'cases') loop
    select e.value into entry from pg_catalog.jsonb_array_elements(plan -> 'cases') e
    where e ->> 'caseId' = item ->> 'caseId' limit 1;
    if entry is null then
      raise exception 'every open case needs a new steward or coordinator'
        using errcode = '22023', detail = 'case:' || (item ->> 'caseId');
    end if;
    select c.* into case_row from public.member_cases c where c.id = (item ->> 'caseId')::uuid for update;
    before_value := pg_catalog.jsonb_build_object(
      'stewardUserId', case_row.steward_user_id, 'stewardName', case_row.steward_name,
      'coordinatorUserId', case_row.coordinator_user_id, 'coordinatorName', case_row.coordinator_name);
    after_value := before_value;
    if (item ->> 'steward')::boolean then
      successor := nullif(entry ->> 'stewardUserId', '')::uuid;
      if successor is null or successor = p_user_id
         or not private.actor_role_covers_member(successor, case_row.chapter_id, 'steward', case_row.user_id, true) then
        raise exception 'steward is outside case scope or lacks role'
          using errcode = '23514', detail = 'case:' || case_row.id;
      end if;
      select p.full_name into successor_label from public.member_profiles p where p.id = successor;
      after_value := after_value || pg_catalog.jsonb_build_object('stewardUserId', successor, 'stewardName', successor_label);
    end if;
    if (item ->> 'coordinator')::boolean then
      successor := nullif(entry ->> 'coordinatorUserId', '')::uuid;
      if successor is null or successor = p_user_id
         or not private.actor_role_covers_member(successor, case_row.chapter_id, 'coordinator', case_row.user_id, true) then
        raise exception 'coordinator is outside case scope or lacks role'
          using errcode = '23514', detail = 'case:' || case_row.id;
      end if;
      select p.full_name into successor_label from public.member_profiles p where p.id = successor;
      after_value := after_value || pg_catalog.jsonb_build_object('coordinatorUserId', successor, 'coordinatorName', successor_label);
    end if;
    update public.member_cases set
      steward_user_id = (after_value ->> 'stewardUserId')::uuid, steward_name = after_value ->> 'stewardName',
      coordinator_user_id = (after_value ->> 'coordinatorUserId')::uuid, coordinator_name = after_value ->> 'coordinatorName',
      assigned_at = pg_catalog.now()
    where id = case_row.id;
    insert into public.member_case_assignment_audit
      (case_id, actor_id, actor_name, before_assignment, after_assignment)
    values (case_row.id, caller, caller_name, before_value, after_value);
    cases_moved := cases_moved + 1;
  end loop;

  -- An open case whose member left its chapter: the person's role on it is
  -- cleared, as public.assign_member_case clears a role named as null, with
  -- the same assignment audit row.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'staleCases') loop
    select c.* into case_row from public.member_cases c where c.id = (item ->> 'caseId')::uuid for update;
    before_value := pg_catalog.jsonb_build_object(
      'stewardUserId', case_row.steward_user_id, 'stewardName', case_row.steward_name,
      'coordinatorUserId', case_row.coordinator_user_id, 'coordinatorName', case_row.coordinator_name);
    after_value := before_value;
    if (item ->> 'steward')::boolean then
      after_value := after_value || '{"stewardUserId": null, "stewardName": null}'::jsonb;
    end if;
    if (item ->> 'coordinator')::boolean then
      after_value := after_value || '{"coordinatorUserId": null, "coordinatorName": null}'::jsonb;
    end if;
    update public.member_cases set
      steward_user_id = (after_value ->> 'stewardUserId')::uuid, steward_name = after_value ->> 'stewardName',
      coordinator_user_id = (after_value ->> 'coordinatorUserId')::uuid, coordinator_name = after_value ->> 'coordinatorName',
      assigned_at = case when after_value ->> 'stewardUserId' is null and after_value ->> 'coordinatorUserId' is null
        then null else pg_catalog.now() end
    where id = case_row.id;
    insert into public.member_case_assignment_audit
      (case_id, actor_id, actor_name, before_assignment, after_assignment)
    values (case_row.id, caller, caller_name, before_value, after_value);
    cases_unassigned := cases_unassigned + 1;
  end loop;

  -- Tasks: the person is replaced in the assignee list, which is written the
  -- way public.set_chapter_task_assignees writes it.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'tasks') loop
    select e.value into entry from pg_catalog.jsonb_array_elements(plan -> 'tasks') e
    where e ->> 'taskId' = item ->> 'taskId' limit 1;
    if entry is null then
      raise exception 'every open task needs a new assignee'
        using errcode = '22023', detail = 'task:' || (item ->> 'taskId');
    end if;
    select t.* into task_row from public.chapter_tasks t
    where t.id = (item ->> 'taskId')::uuid and t.deleted_at is null for update;
    successor := nullif(entry ->> 'assigneeUserId', '')::uuid;
    if successor is null or successor = p_user_id or not exists (
      select 1 from public.member_chapter_memberships m
      join public.organization_memberships om
        on om.user_id = m.user_id and om.organization_id = org and om.status = 'active'
      where m.user_id = successor and m.chapter_id = task_row.chapter_id and m.status = 'active') then
      raise exception 'assignee must be a member of the task''s chapter'
        using errcode = '22023', detail = 'task:' || task_row.id;
    end if;
    select coalesce(pg_catalog.array_agg(a.assignee_id order by a.position), '{}') into old_ids
    from public.chapter_task_assignments a where a.task_id = task_row.id;
    if pg_catalog.cardinality(old_ids) = 0 and task_row.assignee_id is not null then
      old_ids := array[task_row.assignee_id];
    end if;
    select coalesce(pg_catalog.array_agg(d.assignee_id order by d.first_position), '{}') into new_ids
    from (
      select u.assignee_id, pg_catalog.min(u.ordinality) as first_position
      from pg_catalog.unnest(pg_catalog.array_replace(old_ids, p_user_id, successor)) with ordinality as u(assignee_id, ordinality)
      where u.assignee_id is not null
      group by u.assignee_id
    ) d;
    delete from public.chapter_task_assignments a where a.task_id = task_row.id;
    insert into public.chapter_task_assignments (task_id, chapter_id, assignee_id, position, assigned_by)
    select task_row.id, task_row.chapter_id, ids.assignee_id, ids.ordinality - 1, caller
    from pg_catalog.unnest(new_ids) with ordinality as ids(assignee_id, ordinality);
    -- The task trigger resolves the display name, audits, broadcasts and
    -- notifies a new primary assignee. sg.offboarding_task names this one
    -- task, so private.prepare_chapter_task checks the new primary assignee
    -- against the task's own chapter, not the Admin's selected chapter.
    perform pg_catalog.set_config('sg.setting_task_assignees', '1', true);
    perform pg_catalog.set_config('sg.offboarding_task', task_row.id::text, true);
    update public.chapter_tasks set assignee_id = new_ids[1] where id = task_row.id;
    perform pg_catalog.set_config('sg.offboarding_task', '', true);
    perform pg_catalog.set_config('sg.setting_task_assignees', '', true);
    if successor is distinct from new_ids[1] and not (successor = any(old_ids)) and successor <> caller then
      perform private.notify_member(successor, 'task.assigned',
        pg_catalog.jsonb_build_object('name', caller_name), 'tasks');
    end if;
    tasks_moved := tasks_moved + 1;
  end loop;

  -- Pending handoffs to or from the person are cancelled first, with the
  -- audit row a cancelled handoff writes, so none can undo the plan below.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'handoffs') loop
    update public.member_handoffs
    set status = 'cancelled', acknowledged_at = null, resolved_at = pg_catalog.now()
    where id = (item ->> 'handoffId')::uuid and status = 'pending';
    if not found then
      continue;
    end if;
    insert into public.organization_audit_events (
      organization_id, event_type, actor_user_id, idempotency_key, metadata
    ) values (
      org, 'member_handoff_cancelled', caller, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('organizationId', org, 'chapterId', item ->> 'chapterId',
        'userId', item ->> 'memberUserId', 'status', 'cancelled', 'handoffId', item ->> 'handoffId',
        'fromStewardId', item ->> 'fromStewardId', 'toStewardId', item ->> 'toStewardId',
        'operationId', operation));
    handoffs_cancelled := handoffs_cancelled + 1;
  end loop;

  -- Left-over coverage of someone no longer a live member of the chapter.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'staleCoverage') loop
    delete from public.member_steward_relationships
    where organization_id = org and chapter_id = item ->> 'chapterId'
      and member_user_id = (item ->> 'memberUserId')::uuid and steward_user_id = p_user_id;
    coverage_removed := coverage_removed + 1;
  end loop;

  -- Coverage moves straight to the named steward: the Admin is the
  -- authority here, so there is no accept step.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'coverage') loop
    select e.value into entry from pg_catalog.jsonb_array_elements(plan -> 'coverage') e
    where e ->> 'chapterId' = item ->> 'chapterId' and e ->> 'memberUserId' = item ->> 'memberUserId' limit 1;
    if entry is null then
      raise exception 'every covered member needs a new steward'
        using errcode = '22023', detail = 'member:' || (item ->> 'memberUserId');
    end if;
    successor := nullif(entry ->> 'stewardUserId', '')::uuid;
    if successor is null or successor = p_user_id or successor = (item ->> 'memberUserId')::uuid
       or not private.actor_role_covers_member(successor, item ->> 'chapterId', 'steward', (item ->> 'memberUserId')::uuid, false) then
      raise exception 'steward does not cover this member'
        using errcode = '23514', detail = 'member:' || (item ->> 'memberUserId');
    end if;
    update public.member_steward_relationships
    set steward_user_id = successor, updated_at = pg_catalog.clock_timestamp()
    where organization_id = org and chapter_id = item ->> 'chapterId'
      and member_user_id = (item ->> 'memberUserId')::uuid and steward_user_id = p_user_id;
    coverage_moved := coverage_moved + 1;
  end loop;

  -- Invitations they sent: a staff or Admin starting role stops working; a
  -- plain member invitation is kept.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'invitations') loop
    if item ->> 'action' <> 'revoke' then
      invitations_kept := invitations_kept + 1;
      continue;
    end if;
    update public.member_invitations
    set status = 'revoked', token_hash = null, revoked_at = pg_catalog.clock_timestamp(),
        failure_code = null, learning_revoke_held_at = null
    where id = (item ->> 'invitationId')::uuid and status in ('pending', 'accepting')
    returning * into invitation_row;
    if not found then
      continue;
    end if;
    perform private.audit_member_invitation(
      invitation_row.id, invitation_row.chapter_id, caller, 'invite_revoked',
      pg_catalog.jsonb_build_object('chapterId', invitation_row.chapter_id,
        'deliveryVersion', invitation_row.delivery_version, 'source', 'offboarding', 'operationId', operation));
    invitations_revoked := invitations_revoked + 1;
  end loop;

  -- Chapter budget offices, with the ledger row set_chapter_budget_office
  -- writes; the membership itself is kept.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'budgetOffices') loop
    update public.member_chapter_memberships set budget_office = null
    where user_id = p_user_id and chapter_id = item ->> 'chapterId' and budget_office is not null;
    insert into public.organization_audit_ledger
      (organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata)
    values (org, 'administration', 'chapter_budget_office', 'revoke', caller, 'membership', p_user_id::text,
      extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('chapterId', item ->> 'chapterId', 'fromRole', item ->> 'office', 'toRole', null,
        'reasonCode', 'offboarding', 'operation', operation));
    budget_offices := budget_offices + 1;
  end loop;

  -- Open restricted-case access grants, with the casework audit row a
  -- revoke writes.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'caseAccess') loop
    update public.casework_access_grants set revoked_at = pg_catalog.now(), revoked_by = caller
    where id = (item ->> 'grantId')::uuid and revoked_at is null;
    insert into public.casework_audit_events
      (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (org, item ->> 'chapterId', (item ->> 'caseId')::uuid, caller, 'access_revoked', 'casework_access_grant',
      (item ->> 'grantId')::uuid, pg_catalog.jsonb_build_object('granteeUserId', p_user_id, 'operationId', operation));
    case_access_revoked := case_access_revoked + 1;
  end loop;

  -- Pending leadership claims, rejected as public.reject_chapter_leadership_claim
  -- rejects one, with its notice to the claimant.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'leadershipClaims') loop
    update public.chapter_leadership_claims
    set status = 'rejected', decided_at = pg_catalog.now(), decided_by = caller, decision_note = null
    where id = (item ->> 'claimId')::uuid and organization_id = org and status = 'pending';
    if not found then
      continue;
    end if;
    perform private.notify_member(p_user_id, 'governance.leadership_claim.rejected',
      pg_catalog.jsonb_build_object('chapter', coalesce(
        (select c.name from public.chapters c where c.id = item ->> 'chapterId'), item ->> 'chapterId')), 'general');
    claims_rejected := claims_rejected + 1;
  end loop;

  -- Roles: chapter roles and offices first (their unit and committee scopes
  -- cascade), the legacy rows, then the organization grants (their steward
  -- units and regions cascade), as SCIM deprovisioning removes them.
  for role_row in
    delete from public.member_role_chapters r
    using public.chapters c
    where c.id = r.chapter_id and c.organization_id = org and r.user_id = p_user_id
    returning r.chapter_id, r.role
  loop
    insert into public.member_admin_audit (actor, action, target_user, detail)
    values (caller, 'revoke_role', p_user_id, pg_catalog.jsonb_build_object(
      'role', role_row.role, 'chapterId', role_row.chapter_id, 'changed', true, 'operationId', operation));
    chapter_roles := chapter_roles + 1;
  end loop;
  perform private.reconcile_legacy_member_roles(p_user_id, null, org);
  for role_row in
    delete from public.organization_role_grants g
    where g.organization_id = org and g.user_id = p_user_id
    returning g.role
  loop
    insert into public.organization_audit_events (
      organization_id, event_type, actor_user_id, idempotency_key, metadata
    ) values (
      org, 'organization_role_revoked', caller, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('organizationId', org::text, 'userId', p_user_id::text,
        'role', role_row.role, 'operationId', operation));
    organization_roles := organization_roles + 1;
  end loop;
  delete from public.member_roles r
  where r.user_id = p_user_id and r.chapter_id is null
    and not exists (select 1 from public.organization_role_grants g
      join public.organization_memberships m on m.organization_id = g.organization_id and m.user_id = g.user_id and m.status = 'active'
      where g.user_id = r.user_id and g.role = r.role);

  -- Every sign-in session ends; the membership is kept.
  delete from auth.sessions where user_id = p_user_id;
  get diagnostics sessions_ended = row_count;
  delete from private.member_pin_sessions where user_id = p_user_id;

  counts := pg_catalog.jsonb_build_object(
    'cases', cases_moved, 'tasks', tasks_moved, 'coverage', coverage_moved,
    'invitationsRevoked', invitations_revoked, 'invitationsKept', invitations_kept,
    'chapterRoles', chapter_roles, 'organizationRoles', organization_roles, 'sessions', sessions_ended,
    'casesUnassigned', cases_unassigned, 'coverageRemoved', coverage_removed, 'handoffsCancelled', handoffs_cancelled,
    'budgetOffices', budget_offices, 'caseAccessRevoked', case_access_revoked,
    'leadershipClaimsRejected', claims_rejected);
  insert into public.organization_audit_events (
    organization_id, event_type, actor_user_id, idempotency_key, metadata
  ) values (
    org, 'member_offboarded', caller, operation,
    pg_catalog.jsonb_build_object('organizationId', org::text, 'userId', p_user_id::text,
      'operationId', operation, 'counts', counts));

  return pg_catalog.jsonb_build_object(
    'organizationId', org, 'userId', p_user_id, 'operationId', operation,
    'offboarded', true, 'counts', counts);
end;
end;
$function$;
revoke all on function public.offboard_member(uuid, jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.offboard_member(uuid, jsonb, text) to authenticated;

-- The task trigger's new definition enters the account lifecycle trigger
-- dependency graph it was already part of; nothing else joins it.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function' and schema_name = 'private' and table_name = '' and object_name = 'prepare_chapter_task()'
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $assert_offboarding_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the offboarding task path: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_offboarding_lifecycle$;

notify pgrst, 'reload schema';
commit;

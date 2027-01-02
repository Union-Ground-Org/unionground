-- #14556: Regional rep, advisor delegation and Civic ownership (3B).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $predecessors$
begin

  if (select md5(pg_get_constraintdef(oid)) from pg_constraint where conrelid='private.app_feedback'::regclass and conname='app_feedback_role_check') is distinct from 'fd0896b62b97fb0b8386fdbf5e99665f' then
    raise exception 'unreviewed constraint: app_feedback_role_check' using errcode='55000';
  end if;

  if (select md5(pg_get_constraintdef(oid)) from pg_constraint where conrelid='public.member_invitations'::regclass and conname='member_invitations_initial_role_check') is distinct from 'eb9dd1a33efbf6158b64c9cfde774a6e' then
    raise exception 'unreviewed constraint: member_invitations_initial_role_check' using errcode='55000';
  end if;

  if (select md5(pg_get_constraintdef(oid)) from pg_constraint where conrelid='public.member_role_chapters'::regclass and conname='member_role_chapters_role_check') is distinct from '3e456ae32ee8f99efd46a9dac3ec9a50' then
    raise exception 'unreviewed constraint: member_role_chapters_role_check' using errcode='55000';
  end if;

  if (select md5(pg_get_constraintdef(oid)) from pg_constraint where conrelid='public.member_roles'::regclass and conname='member_roles_role_check') is distinct from '3e456ae32ee8f99efd46a9dac3ec9a50' then
    raise exception 'unreviewed constraint: member_roles_role_check' using errcode='55000';
  end if;

  if (select md5(pg_get_constraintdef(oid)) from pg_constraint where conrelid='public.organization_audit_events'::regclass and conname='organization_audit_events_event_type_check') is distinct from 'b5b92cbbcbf297c3fd58bf5bad4dca07' then
    raise exception 'unreviewed constraint: organization_audit_events_event_type_check' using errcode='55000';
  end if;

  if (select md5(pg_get_constraintdef(oid)) from pg_constraint where conrelid='private.organization_group_steward_roots'::regclass and conname='organization_group_steward_roots_role_check') is distinct from '4c8adc76a6bdfe5561bbfda2c8d726ea' then
    raise exception 'unreviewed constraint: organization_group_steward_roots_role_check' using errcode='55000';
  end if;

  if (select md5(pg_get_constraintdef(oid)) from pg_constraint where conrelid='public.organization_page_views'::regclass and conname='organization_page_views_hat_check') is distinct from '57d4aeb1b0a31088763c338ba8677d33' then
    raise exception 'unreviewed constraint: organization_page_views_hat_check' using errcode='55000';
  end if;

  if (select md5(pg_get_constraintdef(oid)) from pg_constraint where conrelid='public.organization_role_grants'::regclass and conname='organization_role_grants_role_check') is distinct from '9f2c9ba78a43252034041010d5556faa' then
    raise exception 'unreviewed constraint: organization_role_grants_role_check' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('private.coordinator_people_list_allowed(uuid)'::regprocedure)) is distinct from '5ae16724c0d926e4a4dd8205a019a944' then
    raise exception 'unreviewed predecessor: private.coordinator_people_list_allowed(uuid)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('private.coordinator_people_target_allowed(uuid, uuid)'::regprocedure)) is distinct from '92adabce64efdb60c5f73a2bd4c1bd7e' then
    raise exception 'unreviewed predecessor: private.coordinator_people_target_allowed(uuid, uuid)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('private.notice_group_publisher_allows(uuid, uuid)'::regprocedure)) is distinct from 'edf26dbff0eb0febf6a5fe4e824514d0' then
    raise exception 'unreviewed predecessor: private.notice_group_publisher_allows(uuid, uuid)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.civic_campaign_stats_for_org(text)'::regprocedure)) is distinct from '2376d6f9518c76ef9b191bbc133aa92b' then
    raise exception 'unreviewed predecessor: public.civic_campaign_stats_for_org(text)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.civic_member_officials_for_org(text)'::regprocedure)) is distinct from 'ec5b6b37aa8422918d43b018243e82cf' then
    raise exception 'unreviewed predecessor: public.civic_member_officials_for_org(text)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.civic_member_place_counts(text)'::regprocedure)) is distinct from '5117c60cab52114c57b622b20bbc17c2' then
    raise exception 'unreviewed predecessor: public.civic_member_place_counts(text)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.civic_is_org_officer(text)'::regprocedure)) is distinct from '4eec13571d51d9a41a9a14d688fbe01c' then
    raise exception 'unreviewed predecessor: public.civic_is_org_officer(text)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.civic_my_orgs()'::regprocedure)) is distinct from 'd29022a03875d9ddfe6cf1e633665e54' then
    raise exception 'unreviewed predecessor: public.civic_my_orgs()' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.create_member_invitation(text, text, text, text, text, text, uuid)'::regprocedure)) is distinct from 'a07bf43ad1e608c651d165008c2b936c' then
    raise exception 'unreviewed predecessor: public.create_member_invitation(text, text, text, text, text, text, uuid)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.get_my_app_feedback_context(uuid, text, text)'::regprocedure)) is distinct from 'c244f9b8c76d12b46b779439bd2f910e' then
    raise exception 'unreviewed predecessor: public.get_my_app_feedback_context(uuid, text, text)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.get_organization_analytics_snapshot()'::regprocedure)) is distinct from 'c4ef5acc9e1e97a6db4fcde6415c1744' then
    raise exception 'unreviewed predecessor: public.get_organization_analytics_snapshot()' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.get_organization_analytics_workspace()'::regprocedure)) is distinct from '888b43ad60f869b70c584aad327fa67c' then
    raise exception 'unreviewed predecessor: public.get_organization_analytics_workspace()' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.get_organization_intelligence_snapshot(text)'::regprocedure)) is distinct from '58ffe496664f1d990c45fbcd8af89e0e' then
    raise exception 'unreviewed predecessor: public.get_organization_intelligence_snapshot(text)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.record_workspace_page_view(text, text, uuid)'::regprocedure)) is distinct from 'b9f43fb9b45fb04a6546325bd7b675f3' then
    raise exception 'unreviewed predecessor: public.record_workspace_page_view(text, text, uuid)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.set_member_chapter_role(uuid, text, text, boolean)'::regprocedure)) is distinct from 'e050a2a6e8f52ba1607b932dc14599b5' then
    raise exception 'unreviewed predecessor: public.set_member_chapter_role(uuid, text, text, boolean)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.set_member_organization_role(uuid, text, boolean)'::regprocedure)) is distinct from '03f7abbc2a3d6ff52af93a61c54c4d20' then
    raise exception 'unreviewed predecessor: public.set_member_organization_role(uuid, text, boolean)' using errcode='55000';
  end if;

end;
$predecessors$;

alter table private.app_feedback drop constraint app_feedback_role_check,
  add constraint app_feedback_role_check CHECK ((role = ANY (ARRAY['member'::text, 'steward'::text, 'organizer'::text, 'coordinator'::text, 'regional_rep'::text, 'advisor'::text, 'admin'::text, 'vp'::text, 'secretary'::text, 'records'::text, 'treasurer'::text])));

alter table public.member_invitations drop constraint member_invitations_initial_role_check,
  add constraint member_invitations_initial_role_check CHECK (((initial_role IS NULL) OR (initial_role = ANY (ARRAY['steward'::text, 'organizer'::text, 'coordinator'::text, 'regional_rep'::text, 'advisor'::text, 'admin'::text, 'vp'::text, 'secretary'::text, 'records'::text, 'treasurer'::text]))));

alter table public.member_role_chapters drop constraint member_role_chapters_role_check,
  add constraint member_role_chapters_role_check CHECK ((role = ANY (ARRAY['steward'::text, 'organizer'::text, 'coordinator'::text, 'regional_rep'::text, 'advisor'::text, 'admin'::text, 'vp'::text, 'secretary'::text, 'records'::text, 'treasurer'::text])));

alter table public.member_roles drop constraint member_roles_role_check,
  add constraint member_roles_role_check CHECK ((role = ANY (ARRAY['steward'::text, 'organizer'::text, 'coordinator'::text, 'regional_rep'::text, 'advisor'::text, 'admin'::text, 'vp'::text, 'secretary'::text, 'records'::text, 'treasurer'::text])));

alter table public.organization_audit_events drop constraint organization_audit_events_event_type_check,
  add constraint organization_audit_events_event_type_check CHECK ((event_type = ANY (ARRAY['first_organization_bootstrap'::text, 'organization_membership_granted'::text, 'organization_membership_revoked'::text, 'organization_role_granted'::text, 'group_role_anchor_changed'::text, 'organization_role_revoked'::text, 'staff_mfa_policy_changed'::text, 'qa_question_asked'::text, 'qa_official_replied'::text, 'qa_follow_up_replied'::text, 'qa_answer_accepted'::text, 'qa_answer_unaccepted'::text, 'qa_vote_toggled'::text, 'qa_edited'::text, 'qa_deleted'::text, 'analytics_snapshot_read'::text, 'analytics_export_requested'::text, 'pay_scale_grade_upserted'::text, 'pay_scale_step_upserted'::text, 'integration_provider_changed'::text, 'integration_webhook_changed'::text, 'integration_api_key_changed'::text, 'organization_job_acknowledged'::text, 'organization_job_retry_requested'::text, 'survey_draft_saved'::text, 'survey_published'::text, 'survey_closed'::text, 'survey_reopened'::text, 'survey_session_saved'::text, 'survey_session_submitted'::text, 'case_deadline_extension_requested'::text, 'case_deadline_change_reviewed'::text, 'case_deadline_applied'::text, 'case_checklist_patched'::text, 'case_step_advanced'::text, 'case_restriction_toggled'::text, 'case_restriction_access_changed'::text, 'case_alert_acknowledged'::text, 'case_alert_escalated'::text, 'case_reminder_created'::text, 'case_reminder_disposed'::text, 'knowledge_file_uploaded'::text, 'knowledge_file_reviewed'::text, 'knowledge_file_published_to_catalog'::text, 'knowledge_file_downloaded'::text, 'knowledge_source_retried'::text, 'knowledge_source_chunks_cleared'::text, 'contract_clause_created'::text, 'contract_clause_updated'::text, 'contract_clause_retired'::text, 'contract_clause_restored'::text, 'member_access_recorded'::text, 'knowledge_collection_changed'::text, 'knowledge_collection_item_changed'::text, 'knowledge_revision_restored'::text, 'knowledge_ingest_authorized'::text, 'google_drive_operation_authorized'::text, 'member_handoff_initiated'::text, 'member_handoff_acknowledged'::text, 'member_handoff_declined'::text, 'member_handoff_cancelled'::text, 'member_profile_updated'::text, 'member_profiles_bulk_updated'::text, 'welcome_campaign_saved'::text, 'welcome_messages_queued'::text, 'member_operations_import_committed'::text, 'dues_assessment_issued'::text, 'dues_manual_payment_recorded'::text, 'dues_credit_event_applied'::text, 'dues_reminder_queued'::text, 'dues_financial_identity_selected'::text, 'dues_financial_identity_provisioned'::text, 'dues_stripe_connected'::text, 'dues_stripe_oauth_deferred'::text, 'dues_stripe_oauth_failed'::text, 'dues_checkout_attention_resolved'::text, 'dues_stripe_oauth_recovery_required'::text, 'organization_export_completed'::text, 'public_interest_leads_read'::text, 'dues_stripe_disconnect_requested'::text, 'dues_stripe_disconnected'::text, 'dues_stripe_disconnect_attention'::text, 'chapter_space_controls_updated'::text, 'survey_reminders_queued'::text, 'survey_privacy_floor_changed'::text, 'survey_operations_configured'::text, 'survey_task_updated'::text, 'survey_response_review_updated'::text, 'pulse_prompt_saved'::text, 'weekly_question_reviewed'::text, 'weekly_question_policy_saved'::text, 'weekly_question_selection_run'::text, 'live_poll_saved'::text, 'live_poll_transitioned'::text, 'member_operations_import_discarded'::text, 'welcome_campaign_step_saved'::text, 'welcome_member_enrolled'::text, 'welcome_enrollment_transitioned'::text, 'member_economics_items_imported'::text, 'member_economics_item_status_changed'::text, 'coordinator_people.setup_changed'::text, 'coordinator_people.current_changed'::text, 'coordinator_people.list_archived'::text, 'coordinator_people.archive_policy_changed'::text, 'coordinator_people.archive_hold_placed'::text, 'coordinator_people.archive_hold_released'::text])));

alter table private.organization_group_steward_roots drop constraint organization_group_steward_roots_role_check,
  add constraint organization_group_steward_roots_role_check CHECK ((role = ANY (ARRAY['steward'::text, 'coordinator'::text, 'regional_rep'::text, 'advisor'::text, 'vp'::text])));

alter table public.organization_page_views drop constraint organization_page_views_hat_check,
  add constraint organization_page_views_hat_check CHECK ((hat = ANY (ARRAY['member'::text, 'steward'::text, 'coordinator'::text, 'regional_rep'::text, 'advisor'::text, 'admin'::text, 'vp'::text])));

alter table public.organization_role_grants drop constraint organization_role_grants_role_check,
  add constraint organization_role_grants_role_check CHECK ((role = ANY (ARRAY['steward'::text, 'coordinator'::text, 'regional_rep'::text, 'advisor'::text, 'admin'::text, 'vp'::text])));

-- The organization grant is the parent of an anchor (ON DELETE CASCADE).
-- A chapter-only grant is never a substitute for this assignment.
create function private.regional_group_covers(p_org uuid, p_group uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  with recursive ancestors as (
    select id,parent_id from private.organization_groups where organization_id=p_org and id=p_group
    union
    select g.id,g.parent_id from ancestors a join private.organization_groups g
      on g.organization_id=p_org and g.id=a.parent_id
  )
  select coalesce(p_org=private.current_member_organization()
    and private.has_organization_role(p_org,array['regional_rep'])
    and not private.member_pin_session_restricted()
    and private.mfa_satisfied() and (select auth.jwt()->>'aal')='aal2'
    and exists (
      select 1 from ancestors a
      join private.organization_group_steward_roots r on r.organization_id=p_org and r.group_id=a.id
      join public.organizations o on o.id=p_org and o.kind='union' and o.status='active'
      where r.user_id=(select auth.uid()) and r.role='regional_rep' and a.parent_id is not null
    ),false);
$function$;

-- A sub-chapter anchor cannot authorize the chapter's organizing list.
create function private.regional_chapter_covers(p_org uuid,p_chapter text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists(select 1 from private.organization_groups g
    where g.organization_id=p_org and g.chapter_id=p_chapter and g.unit_id is null
      and private.regional_group_covers(p_org,g.id));
$function$;

create function private.require_region_manager(p_org uuid,p_role text)
returns void language plpgsql stable security definer set search_path = '' as $function$
begin
  perform private.member_pin_require_full_session();
  if (select auth.uid()) is null or (select auth.jwt()->>'role') is distinct from 'authenticated'
    or (select auth.jwt()->>'aal') is distinct from 'aal2' or private.mfa_satisfied() is not true
    or p_org is null or p_org is distinct from private.current_mobile_staff_organization()
    or not exists(select 1 from public.organizations where id=p_org and kind='union' and status='active')
    or p_role is null or p_role not in ('regional_rep','steward','coordinator','advisor','vp')
    or (private.has_organization_role(p_org,array['admin']) is not true
      and (p_role <> 'regional_rep' or private.has_organization_role(p_org,array['advisor']) is not true))
  then raise exception 'organization role management required' using errcode='42501'; end if;
end;
$function$;

-- The regional picker intentionally stays narrow even on a multi-role account.
create function public.list_regional_notice_groups()
returns jsonb language sql stable security definer set search_path = '' as $function$
  select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'kind',g.kind,
    'parentId',g.parent_id,'chapterId',private.organization_group_chapter(g.organization_id,g.id))
    order by g.name,g.id),'[]'::jsonb)
  from private.organization_groups g
  where (select private.mfa_satisfied()) and g.organization_id=private.current_member_organization()
    and g.parent_id is not null and g.chapter_id is null and g.unit_id is null
    and private.regional_group_covers(g.organization_id,g.id);
$function$;



revoke all on function private.regional_group_covers(uuid,uuid) from public, anon, authenticated, service_role;

revoke all on function private.regional_chapter_covers(uuid,text) from public, anon, authenticated, service_role;

revoke all on function private.require_region_manager(uuid,text) from public, anon, authenticated, service_role;

revoke all on function public.list_regional_notice_groups() from public, anon, authenticated, service_role;

grant execute on function public.list_regional_notice_groups() to authenticated;

create function public.set_organization_group_role_anchor(
  p_organization_id uuid,p_user_id uuid,p_role text,p_group_id uuid,p_enabled boolean
) returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  changed integer;
begin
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

create function public.list_organization_group_role_anchors(p_organization_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  is_admin boolean;
begin
  perform private.lock_case_graph_read();
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,'regional_rep');
  is_admin := private.has_organization_role(p_organization_id,array['admin']);
  return jsonb_build_object(
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'kind',g.kind,
      'parent',parent.name) order by g.name,g.id)
      from private.organization_groups g join private.organization_groups parent
        on parent.organization_id=g.organization_id and parent.id=g.parent_id
      where g.organization_id=p_organization_id and g.chapter_id is null and g.unit_id is null),'[]'::jsonb),
    'grants', coalesce((select jsonb_agg(jsonb_build_object('userId',r.user_id,'name',p.full_name,'role',r.role,
      'groups',coalesce((select jsonb_agg(a.group_id order by a.group_id)
        from private.organization_group_steward_roots a where a.organization_id=r.organization_id
        and a.user_id=r.user_id and a.role=r.role),'[]'::jsonb)) order by p.full_name,r.user_id,r.role)
      from public.organization_role_grants r join public.organization_memberships m using(organization_id,user_id)
      join public.member_profiles p on p.id=r.user_id
      where r.organization_id=p_organization_id and m.status='active'
        and (r.role='regional_rep' or (is_admin and r.role in ('steward','coordinator','advisor','vp')))),'[]'::jsonb)
  );
end;
$function$;



revoke all on function public.set_organization_group_role_anchor(uuid,uuid,text,uuid,boolean) from public, anon, authenticated, service_role;

grant execute on function public.set_organization_group_role_anchor(uuid,uuid,text,uuid,boolean) to authenticated;

revoke all on function public.list_organization_group_role_anchors(uuid) from public, anon, authenticated, service_role;

grant execute on function public.list_organization_group_role_anchors(uuid) to authenticated;

-- A bounded lookup, not a directory download. Do not expose contact details.
create function public.search_regional_rep_candidates(p_organization_id uuid,p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,'regional_rep');
  if char_length(trim(coalesce(p_name,''))) not between 3 and 120 then
    raise exception 'enter at least three characters' using errcode='22023';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('userId',m.id,'name',m.full_name))
    from (select p.id,p.full_name from public.organization_memberships om
      join public.member_profiles p on p.id=om.user_id
      where om.organization_id=p_organization_id and om.status='active' and p.id<>(select auth.uid())
        and strpos(lower(p.full_name),lower(trim(p_name)))>0
        and not exists(select 1 from public.organization_role_grants r
          where r.organization_id=om.organization_id and r.user_id=p.id and r.role='regional_rep')
      order by p.full_name,p.id limit 25) m),'[]'::jsonb);
end;
$function$;



revoke all on function public.search_regional_rep_candidates(uuid,text) from public, anon, authenticated, service_role;

grant execute on function public.search_regional_rep_candidates(uuid,text) to authenticated;

CREATE OR REPLACE FUNCTION private.coordinator_people_list_allowed(p_list uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from private.coordinator_people_lists l
    join public.organizations o on o.id=l.organization_id and o.status='active'
    where l.id=p_list and l.archived_at is null and l.organization_id=private.current_member_organization()
      and (private.has_organization_role(l.organization_id,array['coordinator'])
        or private.member_has_chapter_role(l.chapter_id,array['coordinator'])
        or private.regional_chapter_covers(l.organization_id,l.chapter_id)));
$function$;

CREATE OR REPLACE FUNCTION private.coordinator_people_target_allowed(p_list uuid, p_member uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from private.coordinator_people_lists l
    where l.id=p_list and l.archived_at is null
      and l.organization_id=private.current_member_organization()
      and (private.actor_role_covers_member((select auth.uid()),l.chapter_id,'coordinator',p_member,false)
        or (private.regional_chapter_covers(l.organization_id,l.chapter_id)
          and exists(select 1 from public.member_chapter_memberships m
            join public.organization_memberships o on o.user_id=m.user_id and o.organization_id=l.organization_id
            where m.chapter_id=l.chapter_id and m.user_id=p_member and m.status='active' and o.status='active'))));
$function$;

CREATE OR REPLACE FUNCTION private.notice_group_publisher_allows(p_organization_id uuid, p_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select auth.uid()) is not null
    and not private.member_pin_session_restricted()
    and p_organization_id = private.current_member_organization()
    and exists (
      select 1 from private.organization_groups g
      join public.organizations tenant on tenant.id = g.organization_id
        and tenant.kind = 'union' and tenant.status = 'active'
      where g.organization_id = p_organization_id and g.id = p_group_id
        and g.parent_id is not null and g.chapter_id is null and g.unit_id is null)
    and (private.has_organization_role(p_organization_id, array['admin','vp'])
      or private.regional_group_covers(p_organization_id,p_group_id)), false);
$function$;

CREATE OR REPLACE FUNCTION public.civic_is_org_officer(p_org text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null
    and p_org is not null
    and (select private.mfa_satisfied())
    -- The host tenant rule (private.current_member_organization): a chapter
    -- counts only while its organization is active and the caller's
    -- organization membership is active. A suspended or archived organization
    -- takes its chapters' civic access with it.
    and exists (
      select 1
      from public.chapters chapter
      join public.organizations organization
        on organization.id = chapter.organization_id
       and organization.status = 'active'
      join public.organization_memberships organization_membership
        on organization_membership.organization_id = organization.id
       and organization_membership.user_id = (select auth.uid())
       and organization_membership.status = 'active'
      where chapter.id = p_org
    )
    and exists (
      select 1
      from public.chapters target_chapter
      where target_chapter.id = p_org
        and (
          (
            target_chapter.organization_id is not null
            and target_chapter.organization_id = (select private.current_mobile_staff_organization())
            and private.has_organization_role(target_chapter.organization_id,
              array['vp', 'regional_rep', 'admin']::text[])
          )
          or private.member_has_chapter_staff_grant(target_chapter.id,
            array['vp', 'regional_rep', 'admin']::text[])
        )
    );
$function$;

-- #14556 (3B): the Civic officer readers count a Regional rep's covered
-- chapter members; every gate, floor and other cohort is unchanged.
CREATE OR REPLACE FUNCTION public.civic_campaign_stats_for_org(p_org text)
 RETURNS TABLE(campaign_id uuid, messages_sent bigint, messages_drafted bigint, members_participating bigint, officials_contacted bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.mfa_satisfied()) or not public.civic_is_org_officer(p_org) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  if not private.chapter_belongs_to_union(p_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  return query
    with visible_members as materialized (
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('admin') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('vp') member(user_id)
    -- #14556 (3B): a Regional rep reads the members of a chapter its region
    -- anchor covers, or of the one chapter it holds a chapter-only Regional
    -- rep grant in (set_member_chapter_role or an invitation's starting
    -- access, r3s1), and no other chapter's. The grant row is read directly:
    -- member_has_chapter_role would also admit an organization grant for
    -- every chapter.
    union select member.user_id from public.civic_org_member_ids(p_org) member(user_id)
     where private.regional_chapter_covers(
       (select chapter.organization_id from public.chapters chapter where chapter.id = p_org), p_org)
        or exists (
          select 1 from public.member_role_chapters grant_row
          join public.member_chapter_memberships membership
            on membership.user_id = grant_row.user_id and membership.chapter_id = grant_row.chapter_id
           and membership.status = 'active'
          where grant_row.user_id = (select auth.uid()) and grant_row.chapter_id = p_org
            and grant_row.role = 'regional_rep')
)
    select campaign.id,
      pg_catalog.count(message.id) filter (where message.status = 'sent'),
      pg_catalog.count(message.id) filter (where message.status = 'drafted'),
      pg_catalog.count(distinct message.user_id) filter (where message.status = 'sent'),
      pg_catalog.count(distinct message.official_key) filter (where message.status = 'sent')
    from public.civic_campaigns campaign
    left join public.civic_member_messages message
      on message.campaign_id = campaign.id
     and message.user_id in (select user_id from visible_members)
    where campaign.org_id = p_org
    group by campaign.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.civic_member_officials_for_org(p_org text)
 RETURNS TABLE(official_key text, full_name text, office text, party text, state text, district_name text, level_rank integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.mfa_satisfied()) or not public.civic_is_org_officer(p_org) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  return query
  with visible_members as materialized (
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('admin') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('vp') member(user_id)
    -- #14556 (3B): a Regional rep reads the members of a chapter its region
    -- anchor covers, or of the one chapter it holds a chapter-only Regional
    -- rep grant in (set_member_chapter_role or an invitation's starting
    -- access, r3s1), and no other chapter's. The grant row is read directly:
    -- member_has_chapter_role would also admit an organization grant for
    -- every chapter.
    union select member.user_id from public.civic_org_member_ids(p_org) member(user_id)
     where private.regional_chapter_covers(
       (select chapter.organization_id from public.chapters chapter where chapter.id = p_org), p_org)
        or exists (
          select 1 from public.member_role_chapters grant_row
          join public.member_chapter_memberships membership
            on membership.user_id = grant_row.user_id and membership.chapter_id = grant_row.chapter_id
           and membership.status = 'active'
          where grant_row.user_id = (select auth.uid()) and grant_row.chapter_id = p_org
            and grant_row.role = 'regional_rep')
), eligible as (
    -- Only officials that at least three of the chapter's members share: a
    -- row's presence must not point at the district of one or two members.
    select k.official_key
    from public.civic_member_officials_keyed k
    where k.user_id in (select public.civic_org_member_ids(p_org))
      and k.user_id in (select user_id from visible_members)
      and k.official_key is not null
    group by k.official_key
    having count(distinct k.user_id) >= 3
  )
  select distinct on (o.official_key)
         o.official_key, o.full_name, o.office, o.party, o.state, o.district_name, o.level_rank
  from public.civic_member_officials_keyed o
  join eligible on eligible.official_key = o.official_key
  where o.user_id in (select public.civic_org_member_ids(p_org))
      and o.user_id in (select user_id from visible_members)
  order by o.official_key, o.resolved_at desc nulls last;
end;
$function$;

CREATE OR REPLACE FUNCTION public.civic_member_place_counts(p_org text)
 RETURNS TABLE(geoid text, kind text, name text, state text, members bigint, entered_by text, officials bigint, own_jurisdiction_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.mfa_satisfied()) or not public.civic_is_org_officer(p_org) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  return query
  with visible_members as materialized (
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('admin') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('vp') member(user_id)
    -- #14556 (3B): a Regional rep reads the members of a chapter its region
    -- anchor covers, or of the one chapter it holds a chapter-only Regional
    -- rep grant in (set_member_chapter_role or an invitation's starting
    -- access, r3s1), and no other chapter's. The grant row is read directly:
    -- member_has_chapter_role would also admit an organization grant for
    -- every chapter.
    union select member.user_id from public.civic_org_member_ids(p_org) member(user_id)
     where private.regional_chapter_covers(
       (select chapter.organization_id from public.chapters chapter where chapter.id = p_org), p_org)
        or exists (
          select 1 from public.member_role_chapters grant_row
          join public.member_chapter_memberships membership
            on membership.user_id = grant_row.user_id and membership.chapter_id = grant_row.chapter_id
           and membership.status = 'active'
          where grant_row.user_id = (select auth.uid()) and grant_row.chapter_id = p_org
            and grant_row.role = 'regional_rep')
)
  select place.geoid, place.kind, place.name, place.state,
         count(distinct user_place.user_id),
         (select public.civic_org_display_name(entry.org_id)
            from public.civic_local_jurisdictions entry
           where entry.place_geoid = place.geoid and entry.archived_at is null
             and (entry.org_id = p_org or entry.shared)
           order by (entry.org_id = p_org) desc, entry.reviewed_at desc
           limit 1),
         (select count(*)
            from public.civic_local_officials official
            join public.civic_local_jurisdictions entry on entry.id = official.jurisdiction_id
           where entry.place_geoid = place.geoid and official.is_current
             and official.archived_at is null and entry.archived_at is null
             and (entry.org_id = p_org or entry.shared)),
         (select entry.id
            from public.civic_local_jurisdictions entry
           where entry.place_geoid = place.geoid and entry.org_id = p_org and entry.archived_at is null)
  from public.civic_user_places user_place
  join public.civic_places place on place.geoid = user_place.geoid
  where user_place.user_id in (select public.civic_org_member_ids(p_org))
    and user_place.user_id in (select user_id from visible_members)
  group by place.geoid, place.kind, place.name, place.state
  -- A place with fewer than 25 members is left out entirely: returning the
  -- place while hiding its count would still say where a small group of members lives.
  having count(distinct user_place.user_id) >= 25
  order by count(distinct user_place.user_id) desc, place.name;
end;
$function$;

CREATE OR REPLACE FUNCTION public.civic_my_orgs()
 RETURNS TABLE(org_id text, org_name text, role text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with caller as (
    select profile.id as user_id, profile.chapter_id
    from public.member_profiles profile
    where profile.id = (select auth.uid())
      and (select private.mfa_satisfied())
  ), memberships as (
    -- Only chapters whose organization is active and where the caller's
    -- organization membership is active, as the host's tenant rule requires.
    select candidate.chapter_id
    from (
      select membership.chapter_id
      from caller
      join public.member_chapter_memberships membership
        on membership.user_id = caller.user_id
       and membership.status = 'active'
      union
      select caller.chapter_id from caller where caller.chapter_id is not null
    ) candidate
    join public.chapters chapter on chapter.id = candidate.chapter_id
    join public.organizations organization
      on organization.id = chapter.organization_id
     and organization.status = 'active'
    join public.organization_memberships organization_membership
      on organization_membership.organization_id = organization.id
     and organization_membership.user_id = (select caller.user_id from caller)
     and organization_membership.status = 'active'
  ), candidates as (
    select chapter.id, chapter.name,
           (chapter.id in (select memberships.chapter_id from memberships)) as own,
           (chapter.id is not distinct from caller.chapter_id) as selected
    from caller
    join public.chapters chapter
      on chapter.id in (select memberships.chapter_id from memberships)
      or (
        chapter.organization_id is not distinct from (select private.current_member_organization())
        and (
          exists (
            select 1 from public.organization_role_grants organization_role
            where organization_role.user_id = caller.user_id
              and organization_role.role in ('vp', 'regional_rep', 'admin'))
          or exists (
            select 1 from public.member_role_chapters chapter_role
            where chapter_role.user_id = caller.user_id
              and chapter_role.role in ('vp', 'regional_rep', 'admin'))
          or exists (
            select 1 from public.member_roles legacy_role
            where legacy_role.user_id = caller.user_id
              and legacy_role.role in ('vp', 'regional_rep', 'admin'))
        )
      )
  ), resolved as (
    select candidate.id, candidate.name, candidate.own, candidate.selected,
           public.civic_is_org_officer(candidate.id) as officer
    from candidates candidate
  )
  select resolved.id, resolved.name, case when resolved.officer then 'officer' else 'member' end
  from resolved
  where resolved.own or resolved.officer
  order by resolved.selected desc, resolved.own desc, resolved.name, resolved.id;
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

CREATE OR REPLACE FUNCTION public.get_my_app_feedback_context(p_organization_id uuid DEFAULT NULL::uuid, p_chapter_id text DEFAULT NULL::text, p_role text DEFAULT 'member'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  organization uuid;
  union_name text;
  reply_name text;
  reply_email text;
begin
  caller := private.app_feedback_sender_caller();
  if not coalesce((select r.enabled from private.app_feedback_release r where r.singleton), false) then
    return pg_catalog.jsonb_build_object('released', false);
  end if;
  perform private.lock_case_graph_read();
  organization := coalesce(p_organization_id, private.current_mobile_staff_organization());
  if organization is null or not private.is_organization_member(organization)
    or p_role is null or p_role not in ('member','steward','organizer','coordinator','regional_rep','advisor','admin','vp','secretary','records','treasurer') then
    raise exception 'active organization and role required' using errcode = '42501';
  end if;
  if p_role <> 'member' and not (
    private.has_organization_role(organization, array[p_role])
    or (p_chapter_id is not null and exists (
      select 1 from public.chapters c where c.id = p_chapter_id and c.organization_id = organization
    ) and private.member_has_chapter_role(p_chapter_id, array[p_role]))
  ) then
    raise exception 'active organization and role required' using errcode = '42501';
  end if;
  select o.name into union_name from public.organizations o where o.id = organization and o.status = 'active';
  if coalesce(pg_catalog.length(pg_catalog.btrim(union_name)), 0) not between 1 and 200 then
    raise exception 'organization context unavailable' using errcode = '22023';
  end if;
  select nullif(pg_catalog.btrim(p.full_name), '') into reply_name from public.member_profiles p where p.id = caller;
  select nullif(pg_catalog.btrim(u.email), '') into reply_email from auth.users u where u.id = caller;
  return pg_catalog.jsonb_build_object('released', true, 'context', pg_catalog.jsonb_build_object(
    'role', p_role, 'union', union_name, 'replyName', reply_name, 'replyEmail', reply_email));
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_organization_analytics_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
  if not private.organization_is_union(private.mi1_require_staff_organization()) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
declare
  org uuid := private.mi1_require_staff_organization();
  generated timestamptz := pg_catalog.now();
  period_end timestamptz := pg_catalog.date_trunc('month', generated);
  period_start timestamptz := pg_catalog.date_trunc('month', generated) - interval '6 months';
  privacy_threshold integer := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  attendance_start timestamptz := generated - interval '180 days';
  result jsonb;
  snapshot_id uuid := extensions.gen_random_uuid();
  published_rows integer;
  withheld_rows integer;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- The caller's readable cases in the window, read once (#9556). The four
  -- case reads below keep their own filters over this set.
  with readable as materialized (
    select r.* from private.organization_analytics_readable_cases(org, period_start, period_end) r
  )
  select pg_catalog.jsonb_build_object(
    'organizationId', org,
    'generatedAt', generated,
    'privacyThreshold', privacy_threshold,
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', c.id, 'label', c.name,
        'memberCount', case when member_totals.value >= privacy_threshold
          then (pg_catalog.floor(member_totals.value / 5.0) * 5)::integer else null end,
        'memberCountSuppressed', member_totals.value < privacy_threshold,
        -- #10095: stewards are named officers whom members and staff
        -- already read on rosters, so their count carries no floor of its own
        -- and is exact. The other active members stay behind the floor, judged
        -- on the member total rounded down to 5 (the figure memberCount
        -- publishes), never the exact one: the count is published only when
        -- that rounded total less the stewards is at least privacy_threshold.
        -- So every member total in the published bucket leaves at least the
        -- floor of other members, and one member joining or leaving inside a
        -- bucket never changes whether the count shows.
        'stewardCount', case when (pg_catalog.floor(member_totals.value / 5.0) * 5)::integer - steward_totals.value >= privacy_threshold
          then steward_totals.value::integer else null end,
        'stewardCountSuppressed', (pg_catalog.floor(member_totals.value / 5.0) * 5)::integer - steward_totals.value < privacy_threshold
      ) order by c.name, c.id)
      from public.chapters c
      cross join lateral (
        select pg_catalog.count(*) as value from public.member_chapter_memberships m
        where m.chapter_id = c.id and m.status = 'active'
      ) member_totals
      cross join lateral (
        select pg_catalog.count(distinct rc.user_id) as value
        from public.member_role_chapters rc
        join public.member_chapter_memberships m
          on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id and m.status = 'active'
        where rc.chapter_id = c.id and rc.role = 'steward'
      ) steward_totals
      where c.organization_id = org
    ), '[]'::jsonb),
    'cases', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'chapterId', counted.chapter_id, 'status', counted.status,
        'step', counted.step_bucket, 'workplaceKey', counted.case_type,
        'count', (pg_catalog.floor(counted.person_count / 5.0) * 5)::integer
      ) order by counted.chapter_id, counted.status, counted.case_type, counted.step_bucket)
      from (
        select cs.chapter_id, cs.status,
          case when cs.step in ('Intake', 'intake') then 0 else 2 end as step_bucket,
          cs.case_type, pg_catalog.count(distinct cs.user_id) as person_count
        from readable cs
        where cs.organization_id = org and cs.chapter_id is not null
          and cs.created_at >= period_start and cs.created_at < period_end
        group by cs.chapter_id, cs.status, step_bucket, cs.case_type
        having pg_catalog.count(distinct cs.user_id) >= privacy_threshold
      ) counted
    ), '[]'::jsonb),
    -- OPS-UG-ANALYTICS-READ-SIDE-SHIPPED-BUT-NOTHING-IN-PRODUCTION-WRITES-ORGANIZATION-ENGAGEMENT-EVENTS-20260921
    -- (owner ruling 2026-09-25, AUTHENTICATED PAGE-VIEW PRODUCER):
    -- public.record_workspace_page_view fills organization_page_views and
    -- writes one page_view engagement event per (person, path, minute). A
    -- (path, hat, day) total is published, rounded down to 5, only when it is
    -- itself at least privacy_threshold and at least privacy_threshold
    -- distinct people viewed that path that day (the page_view events carry
    -- the path before '|'), so a request total never stands in for a small
    -- person cohort.
    'usageViews', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'path', v.path, 'hat', v.hat, 'day', v.day,
        'count', (pg_catalog.floor(v.view_count / 5.0) * 5)::integer
      ) order by v.day, v.path, v.hat)
      from public.organization_page_views v
      where v.organization_id = org
        and v.day > ((generated - interval '30 days') at time zone 'UTC')::date
        and v.day <= (generated at time zone 'UTC')::date
        and v.view_count >= privacy_threshold
        and (
          select pg_catalog.count(distinct e.user_id)
          from public.organization_engagement_events e
          where e.organization_id = org and e.event_type = 'page_view'
            and e.occurred_at >= (v.day::timestamp at time zone 'UTC')
            and e.occurred_at < ((v.day + 1)::timestamp at time zone 'UTC')
            and pg_catalog.split_part(e.source_id, '|', 1) = v.path
        ) >= privacy_threshold
    ), '[]'::jsonb),
    'usageWindows', (
      select pg_catalog.jsonb_build_object(
        'organizationId', org,
        -- Distinct people with any engagement event (page views included) in
        -- the last day / 7 days / 30 days, rounded down to 5. Nested windows
        -- permit complement differencing, so an outer window is published only
        -- when the people it adds over the nearest published inner window also
        -- clear the floor.
        'dau', case when windows.dau_ok then (pg_catalog.floor(windows.dau / 5.0) * 5)::integer else null end,
        'wau', case when windows.wau_ok then (pg_catalog.floor(windows.wau / 5.0) * 5)::integer else null end,
        'mau', case when windows.mau_ok then (pg_catalog.floor(windows.mau / 5.0) * 5)::integer else null end,
        'suppressed', pg_catalog.jsonb_build_object(
          'dau', not windows.dau_ok,
          'wau', not windows.wau_ok,
          'mau', not windows.mau_ok
        )
      ) from (
        select gated.dau, gated.wau, gated.mau, gated.dau_ok, gated.wau_ok,
          gated.mau >= privacy_threshold
            and case
              when gated.wau_ok then gated.mau - gated.wau >= privacy_threshold
              when gated.dau_ok then gated.mau - gated.dau >= privacy_threshold
              else true
            end as mau_ok
        from (
          select counted.dau, counted.wau, counted.mau,
            counted.dau >= privacy_threshold as dau_ok,
            counted.wau >= privacy_threshold
              and (counted.dau < privacy_threshold or counted.wau - counted.dau >= privacy_threshold) as wau_ok
          from (
            select
              pg_catalog.count(distinct user_id) filter (where occurred_at >= generated - interval '1 day') as dau,
              pg_catalog.count(distinct user_id) filter (where occurred_at >= generated - interval '7 days') as wau,
              pg_catalog.count(distinct user_id) filter (where occurred_at >= generated - interval '30 days') as mau
            from public.organization_engagement_events where organization_id = org
          ) counted
        ) gated
      ) windows
    ),
    'series', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'chapterId', c.id,
        'openCases', case when case_totals.value >= privacy_threshold and case_totals.minimum_cell >= privacy_threshold
          then (pg_catalog.floor(case_totals.value / 5.0) * 5)::integer else null end,
        'openCasesSuppressed', case_totals.value < privacy_threshold or case_totals.minimum_cell < privacy_threshold,
        -- Share of recorded roster slots marked present over 180 days; guests
        -- are not on the roster. Published only when both the attending and
        -- the non-attending cohorts clear the person floor, so the rate cannot
        -- disclose a small absent cohort by complement.
        'attendanceRate', case when attendance_totals.present_people >= privacy_threshold
          and attendance_totals.missed_people >= privacy_threshold
          and attendance_totals.roster_rows > 0
          then pg_catalog.round(100.0 * attendance_totals.present_rows / attendance_totals.roster_rows, 0)
          else null end,
        -- Mean per-member engagement score (the client taxonomy's caps and
        -- weights, 180 days) over the chapter's active members.
        'engagementMean', case when engagement_totals.members >= privacy_threshold
          then pg_catalog.round(engagement_totals.mean_score, 1) else null end,
        -- Page-view totals are not person-level, so chapter portal use is the
        -- rounded 30-day distinct-person cohort of active members seen online.
        'usageViews', case when usage_totals.value >= privacy_threshold
          then (pg_catalog.floor(usage_totals.value / 5.0) * 5)::integer else null end
      ) order by c.id)
      from public.chapters c
      cross join lateral (
        select totals.value, minima.minimum_cell
        from (
          select pg_catalog.count(distinct cs.user_id) as value
          from readable cs
          where cs.organization_id = org and cs.chapter_id = c.id and cs.status = 'active'
            and cs.created_at >= period_start and cs.created_at < period_end
        ) totals
        cross join (
          select coalesce(pg_catalog.min(cell.cell_people), 0) as minimum_cell
          from (
            select pg_catalog.count(distinct cs.user_id) as cell_people
            from readable cs
            where cs.organization_id = org and cs.chapter_id = c.id and cs.status = 'active'
              and cs.created_at >= period_start and cs.created_at < period_end
            group by cs.case_type, case when cs.step in ('Intake', 'intake') then 0 else 2 end
          ) cell
        ) minima
      ) case_totals
      cross join lateral (
        select
          pg_catalog.count(distinct ma.user_id) filter (where ma.attendance_status = 'present') as present_people,
          pg_catalog.count(distinct ma.user_id) filter (where ma.attendance_status <> 'present') as missed_people,
          pg_catalog.count(*) as roster_rows,
          pg_catalog.count(*) filter (where ma.attendance_status = 'present') as present_rows
        from public.meeting_attendance ma
        join public.chapter_records r on r.id = ma.record_id and r.chapter_id = ma.chapter_id
        where ma.chapter_id = c.id
          and ma.attendance_status in ('present', 'absent', 'excused')
          and r.lifecycle_status <> 'archived'
          and r.occurred_at >= attendance_start and r.occurred_at <= generated
      ) attendance_totals
      cross join lateral (
        select pg_catalog.count(*) as members,
          coalesce(pg_catalog.avg(coalesce(scored.score, 0)), 0) as mean_score
        from public.member_chapter_memberships m
        left join (
          select per_type.user_id,
            least(100, pg_catalog.sum(least(per_type.event_count::numeric / weights.cap, 1) * weights.weight)) as score
          from (
            select e.user_id, e.event_type, pg_catalog.count(*) as event_count
            from public.organization_engagement_events e
            where e.organization_id = org and e.chapter_id = c.id
              and e.occurred_at >= generated - interval '180 days'
            group by e.user_id, e.event_type
          ) per_type
          join (values
            ('meeting_check_in', 10, 30),
            ('qa_contribution', 15, 25),
            ('poll_vote', 5, 10),
            ('survey_response', 3, 10),
            ('event_rsvp', 8, 15),
            ('authorized_contact', 5, 10)
          ) as weights(event_type, cap, weight) on weights.event_type = per_type.event_type
          group by per_type.user_id
        ) scored on scored.user_id = m.user_id
        where m.chapter_id = c.id and m.status = 'active'
      ) engagement_totals
      cross join lateral (
        select pg_catalog.count(distinct p.user_id) as value
        from public.member_presence p
        join public.member_chapter_memberships m
          on m.user_id = p.user_id and m.chapter_id = c.id and m.status = 'active'
        where p.organization_id = org and p.last_seen_at >= generated - interval '30 days'
      ) usage_totals
      where c.organization_id = org
    ), '[]'::jsonb),
    'heatmapPoints', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'kind', 'grievance', 'rowKey', counted.chapter_id,
        'colKey', counted.case_type,
        'count', (pg_catalog.floor(counted.person_count / 5.0) * 5)::integer
      ) order by counted.chapter_id, counted.case_type)
      from (
        with scoped as (
          select cs.user_id, cs.chapter_id, cs.case_type, cs.status,
            case when cs.step in ('Intake', 'intake') then 0 else 2 end as step_bucket
          from readable cs
          where cs.organization_id = org and cs.chapter_id is not null
            and cs.created_at >= period_start and cs.created_at < period_end
        ), totals as (
          select scoped.chapter_id, scoped.case_type,
            pg_catalog.count(distinct scoped.user_id) as person_count
          from scoped group by scoped.chapter_id, scoped.case_type
        ), minima as (
          select cells.chapter_id, cells.case_type, pg_catalog.min(cells.cell_people) as minimum_cell
          from (
            select scoped.chapter_id, scoped.case_type, scoped.status, scoped.step_bucket,
              pg_catalog.count(distinct scoped.user_id) as cell_people
            from scoped
            group by scoped.chapter_id, scoped.case_type, scoped.status, scoped.step_bucket
          ) cells
          group by cells.chapter_id, cells.case_type
        )
        select totals.chapter_id, totals.case_type, totals.person_count
        from totals join minima using (chapter_id, case_type)
        where totals.person_count >= privacy_threshold and minima.minimum_cell >= privacy_threshold
      ) counted
    ), '[]'::jsonb),
    'engagementCounts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'chapterId', counted.chapter_id,
        'eventType', counted.event_type,
        'count', (pg_catalog.floor(counted.person_count / 5.0) * 5)::integer
      ) order by counted.chapter_id, counted.event_type)
      from (
        select e.chapter_id, e.event_type, pg_catalog.count(distinct e.user_id) as person_count
        from public.organization_engagement_events e
        where e.organization_id = org
          and e.event_type <> 'page_view'
          and e.occurred_at >= generated - interval '180 days'
        group by e.chapter_id, e.event_type
        having pg_catalog.count(distinct e.user_id) >= privacy_threshold
      ) counted
    ), '[]'::jsonb),
    'engagementHistogram', pg_catalog.jsonb_build_object(
      'organizationId', org, 'privacyThreshold', privacy_threshold
    ),
    -- One row per recorded meeting in the last 180 days (newest 200). Counts
    -- are distinct people (one attendance row per record and member), rounded
    -- down to 5 and withheld below the person floor. The roster (rsvpGoing) is
    -- published only when the non-attending cohort also clears the floor, so
    -- rsvpGoing minus checkIns cannot disclose a small absent cohort.
    'attendanceEvents', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'id', counted.record_id, 'chapterId', counted.chapter_id,
        'startsAt', counted.occurred_at,
        'checkIns', case when counted.present_people >= privacy_threshold
          then (pg_catalog.floor(counted.present_people / 5.0) * 5)::integer else null end,
        'rsvpGoing', case when counted.present_people >= privacy_threshold
          and counted.roster_people - counted.present_people >= privacy_threshold
          then (pg_catalog.floor(counted.roster_people / 5.0) * 5)::integer else null end
      ) order by counted.occurred_at desc, counted.record_id)
      from (
        select r.id as record_id, r.chapter_id, r.occurred_at,
          pg_catalog.count(*) filter (where ma.attendance_status = 'present') as present_people,
          pg_catalog.count(*) filter (where ma.attendance_status in ('present', 'absent', 'excused')) as roster_people
        from public.chapter_records r
        join public.chapters c on c.id = r.chapter_id and c.organization_id = org
        join public.meeting_attendance ma on ma.record_id = r.id and ma.chapter_id = r.chapter_id
        where r.lifecycle_status <> 'archived'
          and r.occurred_at >= attendance_start and r.occurred_at <= generated
        group by r.id, r.chapter_id, r.occurred_at
        order by r.occurred_at desc, r.id
        limit 200
      ) counted
    ), '[]'::jsonb),
    'attendanceCohorts', pg_catalog.jsonb_build_object(
      'organizationId', org, 'firstTime', null, 'repeat', null, 'suppressed', true
    )
  ) into result;
  -- Server-derived export counts for this issued snapshot: every published
  -- row, and the rows that carry at least one withheld (null) measure.
  select pg_catalog.count(*)::integer,
    (pg_catalog.count(*) filter (where exists (
      select 1 from pg_catalog.jsonb_each(published.value) field
      where field.value = 'null'::jsonb
    )))::integer
  into published_rows, withheld_rows
  from pg_catalog.jsonb_array_elements(
    (result -> 'chapters') || (result -> 'cases') || (result -> 'series')
      || (result -> 'heatmapPoints') || (result -> 'engagementCounts')
      || (result -> 'attendanceEvents')
  ) published;
  result := result || pg_catalog.jsonb_build_object('snapshotId', snapshot_id);
  perform private.mi1_write_tenant_audit(org, 'analytics_snapshot_read', pg_catalog.jsonb_build_object(
    'organizationId', org, 'surface', 'organization_analytics_snapshot',
    'entityId', snapshot_id, 'rowCount', published_rows, 'suppressedCount', withheld_rows
  ));
  return result;
end;
end;
$function$;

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
  steward_roster_chapters text[];
begin
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if org is null then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp']) then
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
  -- #13809: stewardship is independent of any higher role the actor also holds.
  steward_roster_chapters := array(
    select scope.chapter_id from private.steward_assignment_scopes(actor,null) scope
    where scope.role='steward' and scope.legacy_chapter_coverage
    union
    select anchor.chapter_id from private.group_anchor_chapters(actor) anchor
    where anchor.organization_id=org);
  roster_chapters := array(
    select scope.chapter_id from private.steward_assignment_scopes(actor,null) scope
    where roster_limited and scope.role='steward' and scope.legacy_chapter_coverage
    union
    -- #9491 S3: chapters a Steward group anchor reaches count as carry-over chapters.
    select anchor.chapter_id from private.group_anchor_chapters(actor) anchor
    where roster_limited and anchor.organization_id=org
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
      -- Count the entire active chapter, not the actor's roster, unit, committee
      -- or search result. Aggregate datasets and their floors below are unchanged.
      with chapter_populations as materialized (
        select membership.chapter_id, pg_catalog.count(*) as active_members
        from public.member_chapter_memberships membership
        join public.chapters chapter on chapter.id=membership.chapter_id and chapter.organization_id=org
        join public.organization_memberships organization_member
          on organization_member.organization_id=org and organization_member.user_id=membership.user_id
          and organization_member.status='active'
        where membership.status='active'
        group by membership.chapter_id
      ), named_steward_scopes as materialized (
        select scope.chapter_id, scope.unit_id, scope.committee_id
        from private.steward_assignment_scopes(actor,null) scope
        where scope.role='steward' and not scope.legacy_chapter_coverage
      )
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
      join chapter_populations population on population.chapter_id=m.chapter_id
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

        and (population.active_members <= 25
          or m.chapter_id = any(steward_roster_chapters)
          or exists(select 1 from (
              select steward_scope.unit_id,steward_scope.committee_id
              from named_steward_scopes steward_scope
              where steward_scope.chapter_id=m.chapter_id
            ) scope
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
                    and committee.starts_on<=private.chapter_local_day(committee.chapter_id) and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id))))))
        )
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

CREATE OR REPLACE FUNCTION public.get_organization_intelligence_snapshot(p_selected_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_require_selected_organization();
  neuro_on boolean;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if p_selected_hat not in ('steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp')
     or not private.has_organization_role(org, array[p_selected_hat]) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- REQ-UNIONGROUND-NEURO-MAP-ORGANIZATION-SWITCH-20261112: with the Neuro Map
  -- switched off no relationship graph and no topic progress leave the server.
  neuro_on := private.organization_feature_enabled(org, 'features.intelligence.neuro_map') is true;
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

CREATE OR REPLACE FUNCTION public.record_workspace_page_view(p_page text, p_hat text DEFAULT 'member'::text, p_organization_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_lifecycle_telemetry(auth.uid(), null);
declare
  caller uuid := (select auth.uid());
  org uuid := private.engagement_selected_organization();
  moment timestamptz := pg_catalog.now();
  page_key text := pg_catalog.btrim(coalesce(p_page, ''));
  recorded_hat text := 'member';
  minute_key text := pg_catalog.to_char(moment at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI');
  recent integer;
  inserted boolean := false;
begin
  if caller is null or org is null or not private.is_organization_member(org) then
    raise exception 'active organization membership required' using errcode = '42501';
  end if;
  if not private.organization_is_union(org) then
    return pg_catalog.jsonb_build_object('recorded', false);
  end if;
  if p_organization_id is not null and p_organization_id is distinct from org then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(page_key) < 1 or pg_catalog.char_length(page_key) > 100
     or page_key !~ '^/[A-Za-z0-9/_.:-]*$' then
    raise exception 'invalid page key' using errcode = '22023';
  end if;
  if p_hat in ('steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp')
     and private.has_organization_role(org, array[p_hat]) then
    recorded_hat := p_hat;
  end if;

  select pg_catalog.count(*) into recent
  from public.organization_engagement_events e
  where e.user_id = caller and e.event_type = 'page_view'
    and e.occurred_at >= moment - interval '1 minute';
  if recent >= 30 then
    return pg_catalog.jsonb_build_object('recorded', false, 'refusal', 'rate-limited');
  end if;

  insert into public.organization_engagement_events
    (organization_id, user_id, chapter_id, event_type, source_id, occurred_at)
  values (org, caller, private.current_member_chapter(), 'page_view', page_key || '|' || minute_key, moment)
  on conflict (organization_id, user_id, event_type, source_id) do nothing;
  inserted := found;
  if inserted then
    insert into public.organization_page_views (organization_id, path, hat, day, view_count)
    values (org, page_key, recorded_hat, (moment at time zone 'UTC')::date, 1)
    on conflict (organization_id, path, hat, day) do update
      set view_count = public.organization_page_views.view_count + 1;
  end if;
  return pg_catalog.jsonb_build_object('recorded', inserted);
end;
end;
$function$;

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
  if p_role is null or p_role not in ('steward', 'organizer', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp', 'secretary', 'records', 'treasurer') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  select c.organization_id into target_org
  from public.chapters c
  where c.id = p_chapter_id;
  if target_org is null then
    raise exception 'chapter outside admin scope' using errcode = '42501';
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

CREATE OR REPLACE FUNCTION public.set_member_organization_role(p_user_id uuid, p_role text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid()), p_user_id], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  locked_org uuid := private.current_mobile_staff_organization();
  target_org uuid;
  changed integer := 0;
  role_key text;
  before_state jsonb;
begin
  if caller is null or locked_org is null then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  if p_role='regional_rep' then
    perform private.require_region_manager(locked_org,p_role);
    if p_user_id=caller or p_enabled is null then
      raise exception 'another active member required' using errcode='42501';
    end if;
  end if;
  if not (private.has_organization_role(locked_org, array['admin']) or (p_role='regional_rep' and private.has_organization_role(locked_org, array['advisor']))) then
    raise exception 'organization admin required' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || locked_org::text, 509));

  -- Re-derive and reauthorize under the lock. In particular, a self-regrant
  -- queued behind revocation cannot reuse its pre-lock admin authority.
  target_org := private.current_mobile_staff_organization();
  if target_org is distinct from locked_org
     or not (private.has_organization_role(locked_org, array['admin']) or (p_role='regional_rep' and private.has_organization_role(locked_org, array['advisor']))) then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.organization_memberships om
    where om.organization_id = locked_org
      and om.user_id = p_user_id
      and om.status = 'active'
  ) then
    raise exception 'active organization membership required' using errcode = '22023';
  end if;

  if p_role='steward' and coalesce(p_enabled,false) then
    raise exception 'steward access requires a chapter and unit' using errcode='22023';
  end if;
  target_org := locked_org;
  role_key := target_org::text || ':' || p_user_id::text || ':' || p_role;
  before_state := private.learning_membership_state('public.organization_role_grants', role_key);

  if coalesce(p_enabled, false) then
    insert into public.organization_role_grants
      (organization_id, user_id, role, granted_by)
    values (target_org, p_user_id, p_role, caller)
    on conflict (organization_id, user_id, role) do nothing;
    get diagnostics changed = row_count;
  else
    if p_role = 'admin'
       and exists (
         select 1 from public.organization_role_grants g
         where g.organization_id = target_org
           and g.user_id = p_user_id
           and g.role = 'admin'
       )
       and (
         select pg_catalog.count(*)
         from public.organization_role_grants g
         where g.organization_id = target_org and g.role = 'admin'
       ) <= 1 then
      raise exception 'cannot remove the last organization admin' using errcode = '22023';
    end if;

    delete from public.organization_role_grants g
    where g.organization_id = target_org
      and g.user_id = p_user_id
      and g.role = p_role;
    get diagnostics changed = row_count;
    -- #8589 round 1: a chapter steward grant (with its unit) is removed where
    -- it was given; never report "no change" while that access remains.
    if p_role = 'steward' and changed = 0 and exists (
      select 1 from public.member_role_chapters grant_row
      join public.chapters chapter on chapter.id = grant_row.chapter_id and chapter.organization_id = target_org
      where grant_row.user_id = p_user_id and grant_row.role = 'steward') then
      raise exception 'steward access is granted per chapter: remove it under Roles, units and committees' using errcode = '22023';
    end if;
  end if;

  if changed > 0 then
    insert into public.organization_audit_events (
      organization_id, event_type, actor_user_id, idempotency_key, metadata
    ) values (
      target_org,
      case when coalesce(p_enabled, false)
        then 'organization_role_granted'
        else 'organization_role_revoked'
      end,
      caller,
      extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object(
        'organizationId', target_org::text,
        'userId', p_user_id::text,
        'role', p_role
      )
    );
    if coalesce(p_enabled, false) then
      perform private.learning_membership_journal('organization_role_grant', 'public.organization_role_grants', role_key, before_state);
    else
      perform private.learning_membership_journal('organization_role_revoke', 'public.organization_role_grants', role_key, before_state);
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'organizationId', target_org,
    'userId', p_user_id,
    'role', p_role,
    'enabled', coalesce(p_enabled, false),
    'changed', changed > 0
  );
end;
end;
$function$;

-- Only these three routines enter the lifecycle trigger dependency graph.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash
from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and (schema_name,object_name) in (
  ('public','set_member_organization_role(p_user_id uuid, p_role text, p_enabled boolean)'),
  ('public','civic_is_org_officer(p_org text)'),
  ('private','require_region_manager(p_org uuid, p_role text)'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;

commit;

-- #14450: an optional photo belongs to a person in one chapter. Only a
-- 256 x 256 RGB raster crosses the database boundary, never a file or URL.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.account_lifecycle_export_additional_domains(uuid)'::regprocedure)
    is distinct from '33125b4007da5908b0c70d8dd06bed8c' then
    raise exception 'unreviewed chapter photo export predecessor' using errcode = '55000';
  end if;
end;
$preflight$;

create table private.chapter_profile_photos (
  user_id uuid not null references auth.users(id) on delete cascade,
  chapter_id text not null,
  organization_id uuid not null,
  pixels bytea check (octet_length(pixels) = 196608),
  primary key (user_id, chapter_id),
  foreign key (user_id, chapter_id) references public.member_chapter_memberships(user_id, chapter_id)
    on update cascade on delete cascade
);
alter table private.chapter_profile_photos enable row level security;
alter table private.chapter_profile_photos force row level security;
revoke all on table private.chapter_profile_photos from public, anon, authenticated, service_role;

create trigger a00_case_graph_lock before insert or update or delete on private.chapter_profile_photos
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.chapter_profile_photos
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');

-- #14450, choice 1A. Revocation keeps the membership row, so the FK's
-- delete cascade alone cannot prevent the photo returning on rejoin.
create function private.erase_revoked_chapter_photo()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  delete from private.chapter_profile_photos
  where user_id = new.user_id and chapter_id = new.chapter_id;
  return new;
end;
$function$;
revoke all on function private.erase_revoked_chapter_photo() from public, anon, authenticated, service_role;

create trigger erase_revoked_chapter_photo
after update of status, revoked_at on public.member_chapter_memberships
for each row when (old.revoked_at is null and new.revoked_at is not null)
execute function private.erase_revoked_chapter_photo();

create function private.chapter_photo_context(p_chapter_id text, p_viewer_id uuid)
returns uuid language plpgsql stable security definer set search_path = '' as $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
begin
  perform private.member_pin_require_full_session();
  if caller is null or caller is distinct from p_viewer_id then
    raise exception 'photo unavailable' using errcode = '42501';
  end if;
  if private.is_shared_demo_persona_user(caller) or private.user_is_demo_persona(caller) then
    raise exception 'demo photo unavailable' using errcode = '42501';
  end if;
  org := private.current_member_organization();
  if org is null or p_chapter_id is null or p_chapter_id is distinct from private.current_member_chapter()
    or not private.is_organization_member(org)
    or not private.member_peer_in_scope(caller, 'chapter', p_chapter_id)
    or not exists (
      select 1 from public.member_chapter_memberships cm
      join public.chapters ch on ch.id = cm.chapter_id
      where cm.user_id = caller and cm.chapter_id = p_chapter_id and ch.organization_id = org
        and cm.status = 'active' and cm.revoked_at is null
    ) then
    raise exception 'photo unavailable' using errcode = '42501';
  end if;

  return org;
end;
$function$;
revoke all on function private.chapter_photo_context(text,uuid) from public, anon, authenticated, service_role;

-- Only self, a named steward on the current roster, or the other person
-- identified by the server in an authorized conversation.
create function public.chapter_profile_photo(
  p_chapter_id text, p_viewer_id uuid, p_user_id uuid, p_conversation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  caller uuid;
  org uuid;
  subject uuid;
  raster bytea;
  dismissed boolean;
begin
  perform private.member_pin_require_full_session();
  perform private.lock_case_graph_read();
  if not private.mfa_satisfied() then raise exception 'photo unavailable' using errcode = '42501'; end if;
  caller := auth.uid();
  org := private.chapter_photo_context(p_chapter_id, p_viewer_id);
  if p_conversation_id is not null and p_user_id is not null then
    raise exception 'invalid photo request' using errcode = '22023';
  end if;
  if p_conversation_id is not null then
    select case when c.user_low = caller then c.user_high else c.user_low end into subject
    from public.member_peer_conversations c
    where c.id = p_conversation_id and c.scope = 'chapter' and c.chapter_id = p_chapter_id
      and caller in (c.user_low, c.user_high)
      and private.member_peer_conversation_state(c.id, caller) = 'open';
    if subject is null then
      select case when c.user_id = caller then c.steward_user_id else c.user_id end into subject
      from public.member_conversations c
      join public.member_profiles mp on mp.id = c.user_id and mp.chapter_id = p_chapter_id
      where c.id = p_conversation_id and c.organization_id = org
        and ((c.user_id = caller and c.steward_user_id in
          (select s.steward_id from private.member_roster_stewards_for_chapter(p_chapter_id) s))
          or (c.user_id <> caller and c.user_id in (select private.staff_visible_member_ids('steward'))
            and private.can_actor_send_private_message(caller, c.id, 'steward')));
    end if;
  elsif p_user_id is null or p_user_id = caller then
    subject := caller;
  elsif exists (select 1 from private.member_roster_stewards_for_chapter(p_chapter_id) s
                where s.steward_id = p_user_id) then
    subject := p_user_id;
  end if;

  if subject is null or not private.member_peer_in_scope(subject, 'chapter', p_chapter_id) or not exists (
    select 1 from public.member_chapter_memberships cm
    join public.organization_memberships om on om.user_id = cm.user_id and om.organization_id = org
    where cm.user_id = subject and cm.chapter_id = p_chapter_id
      and cm.status = 'active' and cm.revoked_at is null
      and om.status = 'active' and om.revoked_at is null
  ) then
    raise exception 'photo unavailable' using errcode = '42501';
  end if;

  select p.pixels, p.user_id = caller into raster, dismissed
  from private.chapter_profile_photos p
  where p.user_id = subject and p.chapter_id = p_chapter_id and p.organization_id = org;
  return pg_catalog.jsonb_build_object(
    'pixels', replace(pg_catalog.encode(raster, 'base64'), chr(10), ''),
    'skipped', coalesce(dismissed, false)
  );
end;
$function$;

-- There is no target argument. An empty row remembers dismissal, never
-- the removed photo. Skipping cannot overwrite a concurrent save.
create function public.set_chapter_profile_photo(
  p_action text, p_chapter_id text, p_viewer_id uuid, p_pixels bytea
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  caller uuid;
  org uuid;
begin
  if auth.uid() is null or auth.uid() is distinct from p_viewer_id then
    raise exception 'photo unavailable' using errcode = '42501';
  end if;
  -- bytea is parsed before entry. Reject malformed requests without
  -- decoding a file or waiting on unrelated account and case writes.
  if p_chapter_id is null or btrim(p_chapter_id) = '' or char_length(p_chapter_id) > 128
    or p_action is null or p_action not in ('save','skip','remove')
    or (p_action = 'save') is distinct from (p_pixels is not null) then
    raise exception 'invalid photo request' using errcode = '22023';
  end if;
  if octet_length(p_pixels) <> 196608 then
    raise exception 'invalid photo' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'photo unavailable' using errcode = '42501'; end if;
  caller := auth.uid();
  org := private.chapter_photo_context(p_chapter_id, p_viewer_id);
  insert into private.chapter_profile_photos as old (user_id, chapter_id, organization_id, pixels)
  values (caller, p_chapter_id, org, p_pixels)
  on conflict (user_id, chapter_id) do update
    set pixels = excluded.pixels, organization_id = excluded.organization_id
    where p_action <> 'skip' or old.organization_id <> excluded.organization_id;
  return public.chapter_profile_photo(p_chapter_id, caller, caller, null);
end;
$function$;

revoke all on function public.chapter_profile_photo(text,uuid,uuid,uuid) from public, anon, authenticated, service_role;
revoke all on function public.set_chapter_profile_photo(text,text,uuid,bytea) from public, anon, authenticated, service_role;
grant execute on function public.chapter_profile_photo(text,uuid,uuid,uuid) to authenticated;
grant execute on function public.set_chapter_profile_photo(text,text,uuid,bytea) to authenticated;

insert into private.account_lifecycle_manifest
 (schema_name,table_name,user_column,delete_disposition,export_disposition,export_projection,
  export_inventory_basis,export_projection_version,export_domain,export_columns,note,reviewed_at)
values ('private','chapter_profile_photos','user_id','cascade','included','additional_domains',
 'auth_user_fk',1,'additionalDomains.chapter_profile_photos',array['organization_id','chapter_id','pixels']::text[],
 'Only the caller''s own 256 x 256 sRGB pixels as base64, or null for a dismissed prompt. Account deletion cascades.',date '2026-12-16');

CREATE OR REPLACE FUNCTION private.account_lifecycle_export_additional_domains(p_caller uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'pulse_layouts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('owner_id',l.owner_id,'organization_id',l.organization_id,'chapter_id',l.chapter_id,'entries',l.entries) order by l.chapter_id) from private.pulse_layouts l where l.owner_id=p_caller),'[]'::jsonb),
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
  || pg_catalog.jsonb_build_object('member_kit_slot_choices', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('slot_id',c.slot_id,'version_id',c.version_id,'updated_at',c.updated_at) order by c.slot_id) from private.member_kit_slot_choices c where c.user_id=p_caller),'[]'::jsonb))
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
  || pg_catalog.jsonb_build_object(
    'member_capacity_commitments', private.account_lifecycle_export_member_capacity_commitments(p_caller), 'member_learning_assignments', private.account_lifecycle_export_member_learning_assignments(p_caller), 'member_membership_periods', private.account_lifecycle_export_member_membership_periods(p_caller), 'member_onboarding_steps', private.account_lifecycle_export_member_onboarding_steps(p_caller), 'member_participation_completions', private.account_lifecycle_export_member_participation_completions(p_caller), 'member_participation_events', private.account_lifecycle_export_member_participation_events(p_caller), 'member_recognition_events', private.account_lifecycle_export_member_recognition_events(p_caller)
  );
$function$;
revoke all on function private.account_lifecycle_export_additional_domains(uuid) from public, anon, authenticated, service_role;

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash
from private.account_lifecycle_trigger_surface()
where (schema_name = 'private' and table_name = 'chapter_profile_photos')
   or (kind = 'trigger' and schema_name = 'public' and table_name = 'member_chapter_memberships'
     and object_name = 'erase_revoked_chapter_photo')
   or (kind = 'function' and schema_name = 'private'
     and object_name in ('account_lifecycle_export_additional_domains(p_caller uuid)',
       'erase_revoked_chapter_photo()',
       'chapter_photo_context(p_chapter_id text, p_viewer_id uuid)'))
   or (kind = 'function' and schema_name = 'public'
     and object_name in ('chapter_profile_photo(p_chapter_id text, p_viewer_id uuid, p_user_id uuid, p_conversation_id uuid)',
       'set_chapter_profile_photo(p_action text, p_chapter_id text, p_viewer_id uuid, p_pixels bytea)'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;

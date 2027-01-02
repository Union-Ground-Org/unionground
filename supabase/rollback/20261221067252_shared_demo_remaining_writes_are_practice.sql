-- Undo of #16388: takes these paths off the practice list and brings the profile
-- rule of 20261221067226 back word for word.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.demo_request_audit()'::pg_catalog.regprocedure))
       is distinct from '15d0a1412a30a77b6a70e02c3d14f31e'
     or pg_catalog.md5(pg_catalog.pg_get_functiondef('private.guard_shared_demo_personal_data_write()'::pg_catalog.regprocedure))
       is distinct from '2d1cd2ac7b4ca89e1383dd429c59f99d'
     or (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
         where p.oid = 'public.retain_compass_training_pair(uuid,uuid,text,text,text,text)'::pg_catalog.regprocedure)
       is distinct from '8ce6c68f9d3e10c68bee641177973da9' then
    raise exception 'unreviewed shared demo request, profile or training definition' using errcode = '55000';
  end if;
end;
$preflight$;

delete from private.shared_demo_practice_calls as p using (values
  ('/rpc/add_chapter_task_comment'),
  ('/rpc/add_my_case_update'),
  ('/rpc/begin_member_case_file_upload'),
  ('/rpc/casework_add_bargaining_event'),
  ('/rpc/casework_add_bargaining_proposal'),
  ('/rpc/casework_create_bargaining_workspace'),
  ('/rpc/casework_create_checklist_template'),
  ('/rpc/casework_submit_retaliation_report'),
  ('/rpc/casework_withdraw_retaliation_report'),
  ('/rpc/claim_reward_for_organization'),
  ('/rpc/complete_staff_onboarding_step'),
  ('/rpc/create_member_event_model'),
  ('/rpc/create_my_case_reminder'),
  ('/rpc/create_organization_group'),
  ('/rpc/open_member_case'),
  ('/rpc/request_admin_approval'),
  ('/rpc/request_chapter_connection_handshake'),
  ('/rpc/request_chapter_handshake'),
  ('/rpc/respond_contextual_pulse'),
  ('/rpc/save_case_settlement'),
  ('/rpc/save_chapter_connection_profile'),
  ('/rpc/save_chapter_contact_log'),
  ('/rpc/save_chapter_unit_settings'),
  ('/rpc/save_configured_workload_log'),
  ('/rpc/save_learning_content'),
  ('/rpc/save_my_report_preferences'),
  ('/rpc/save_organization_chart_node'),
  ('/rpc/save_organization_timeline_event'),
  ('/rpc/save_organization_topic_progress'),
  ('/rpc/save_pulse_chart'),
  ('/rpc/save_pulse_chart_note'),
  ('/rpc/save_pulse_layout'),
  ('/rpc/save_unit_settings'),
  ('/rpc/save_unit_workload_log'),
  ('/rpc/send_conversation_named_item'),
  ('/rpc/set_channel_keyword_alerts'),
  ('/rpc/set_organization_group_settings'),
  ('/rpc/set_organization_setting'),
  ('/rpc/submit_problem_report'),
  ('/rpc/update_chapter_task_content'),
  ('/rpc/coordinator_log_case_contact_with')
) as added(path) where p.path = added.path;

drop trigger guard_shared_demo_profile_insert on public.member_profiles;

create or replace function private.guard_shared_demo_personal_data_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target_user uuid;
  shared_target boolean;
begin
  if coalesce(pg_catalog.current_setting('union_ground.shared_demo_persona_maintenance', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_table_name = 'member_profiles' then
    target_user := case when tg_op = 'DELETE' then old.id else new.id end;
  else
    target_user := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  end if;
  shared_target := private.is_shared_demo_persona_user(target_user);

  if not shared_target then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  -- Shared personas may still change ordinary notification settings. The names,
  -- the line about their work and a setting under a name of one's own are words
  -- a later visitor would find (#16388).
  if tg_table_name = 'member_profiles' then
    if tg_op = 'UPDATE'
       and (new.first_name is distinct from old.first_name
         or new.full_name is distinct from old.full_name
         or new.initials is distinct from old.initials
         or new.role_line is distinct from old.role_line
         or (new.notification_prefs is distinct from old.notification_prefs and case pg_catalog.jsonb_typeof(new.notification_prefs)
           when 'object' then exists (
             select 1 from pg_catalog.jsonb_each(new.notification_prefs) as chosen(name, choice)
             where pg_catalog.jsonb_typeof(chosen.choice) <> 'boolean'
               or chosen.name <> all (array['deadlines', 'cases', 'forms', 'votes', 'events', 'tasks', 'appointments',
                 'workload', 'dues', 'messages', 'announcements', 'surveys', 'welcome', 'onboarding']))
           else true end)) then
      raise exception 'shared demo profile names are practice only'
        using errcode = '42501', hint = 'shared-demo-practice-only';
    end if;
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_table_name = 'member_reward_grants' then
    -- Claiming a shippable reward first creates the grant, then fills its
    -- address. Let the address-less grant exist only long enough for that
    -- second statement to be refused and roll the whole transaction back.
    if tg_op = 'INSERT' and new.shipping_address is null then
      return new;
    end if;
    if tg_op = 'UPDATE' and new.shipping_address is not distinct from old.shipping_address then
      return new;
    end if;
  end if;

  raise exception 'shared demo personal data writes are practice only'
    using errcode = '42501', hint = 'shared-demo-practice-only';
end;
$function$;

delete from private.account_lifecycle_trigger_review
where kind = 'trigger' and schema_name = 'public' and table_name = 'member_profiles'
  and object_name = 'guard_shared_demo_profile_insert';
update private.account_lifecycle_trigger_review
set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef('private.guard_shared_demo_personal_data_write()'::pg_catalog.regprocedure))
where kind = 'function' and schema_name = 'private' and object_name = 'guard_shared_demo_personal_data_write()';

commit;

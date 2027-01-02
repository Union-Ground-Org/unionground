-- #16388: a shared demo visitor's own choices, messages and files are practice.
-- Page views and the two automatic pulse checks carry no visitor input.
-- So is the membership year on a shared profile. The last path below belongs to
-- a call that a later file brings (#15869). It is listed ahead of it, so the
-- call is practice from its first day, whichever of the two files goes first.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.demo_request_audit()'::pg_catalog.regprocedure))
       is distinct from '15d0a1412a30a77b6a70e02c3d14f31e'
     or pg_catalog.md5(pg_catalog.pg_get_functiondef('private.guard_shared_demo_personal_data_write()'::pg_catalog.regprocedure))
       is distinct from '0ed5c85f4e9b818f9bea77067b7e2647'
     or (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
         where p.oid = 'public.retain_compass_training_pair(uuid,uuid,text,text,text,text)'::pg_catalog.regprocedure)
       is distinct from '8ce6c68f9d3e10c68bee641177973da9' then
    raise exception 'unreviewed shared demo request, profile or training definition' using errcode = '55000';
  end if;
end;
$preflight$;

insert into private.shared_demo_practice_calls (path) values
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
  ('/rpc/coordinator_log_case_contact_with');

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
  -- the membership year, the line about their work and a setting under a name of one's own are words
  -- a later visitor would find (#16388).
  if tg_table_name = 'member_profiles' then
    -- Signup supplies names without a signed-in visitor. For a new row
    -- allow only the neutral role, and only listed settings as on UPDATE.
    if (tg_op = 'INSERT' and (new.role_line is distinct from 'Member'
          or ((select auth.uid()) is not null and
            (new.first_name <> 'Member' or new.full_name <> 'Member' or new.initials <> 'M'
              or new.member_since is not null))))
       or (tg_op = 'UPDATE' and
          (new.first_name is distinct from old.first_name
           or new.full_name is distinct from old.full_name
           or new.initials is distinct from old.initials
           or new.role_line is distinct from old.role_line
           or new.member_since is distinct from old.member_since))
       or ((tg_op = 'INSERT' or new.notification_prefs is distinct from old.notification_prefs)
         and case pg_catalog.jsonb_typeof(new.notification_prefs)
           when 'object' then exists (
             select 1 from pg_catalog.jsonb_each(new.notification_prefs) as chosen(name, choice)
             where pg_catalog.jsonb_typeof(chosen.choice) <> 'boolean'
               or chosen.name <> all (array['deadlines', 'cases', 'forms', 'votes', 'events', 'tasks', 'appointments',
                 'workload', 'dues', 'messages', 'announcements', 'surveys', 'welcome', 'onboarding']))
           else true end) then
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

-- AFTER checks only rows actually inserted. An upsert of an existing
-- profile still goes through the original BEFORE UPDATE guard.
create trigger guard_shared_demo_profile_insert
after insert on public.member_profiles
for each row execute function private.guard_shared_demo_personal_data_write();

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select 'function', 'private', '', p.proname || '()', pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
from pg_catalog.pg_proc p
where p.oid = 'private.guard_shared_demo_personal_data_write()'::pg_catalog.regprocedure
union all
select 'trigger', 'public', 'member_profiles', t.tgname::text, pg_catalog.md5(pg_catalog.pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text)
from pg_catalog.pg_trigger t
where t.tgrelid = 'public.member_profiles'::pg_catalog.regclass and t.tgname = 'guard_shared_demo_profile_insert'
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;

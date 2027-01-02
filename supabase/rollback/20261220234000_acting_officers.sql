-- Rollback for supabase/migrations/20261220234000_acting_officers.sql (#14682).
-- Removes acting officers: the appointments table, its views, the functions
-- its screens call and its closing triggers. The 57 readers get their earlier
-- bodies back.
-- It refuses while private.acting_officer_terms holds any row. Each row is an
-- appointment an admin made and the chapter's record of it, ended ones included.
-- Never delete them to get past this: leave the migration in place and repair
-- forward. It also refuses while anything newer still reads the officer views.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
lock table private.acting_officer_terms in access exclusive mode;

do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('private.account_lifecycle_staff_can_see_chapter(text,text)', '92a797363b0af1bb8bbf54dba04799f8'),
    ('private.acting_officer_context(text,boolean)', 'dafc1e47f63267da2c24a0e04cd88c7f'),
    ('private.actor_has_chapter_staff_role(uuid,text)', 'edbed39ef9405f3f85f98bff2ab68050'),
    ('private.actor_role_covers_member(uuid,text,text,uuid,boolean)', '7063a5b516930a8415f61352b9a64503'),
    ('private.automation_route_effect(uuid)', '72f0f8b7e07c6de6da3eb75587775ba4'),
    ('private.automation_v2_case_visible(uuid,uuid,uuid)', 'c42b16d067824584a2a89dea8f528d93'),
    ('private.automation_v3_actor_is_author(uuid,uuid)', '9f4f174c8de488529201ceaac5ec0ba5'),
    ('private.automation_v3_appointment_supervisor(uuid,uuid,text)', 'bd8d0a32295393608b83b7f1e9f97a59'),
    ('private.automation_v3_source_visible(uuid,uuid,text,text)', '46b2445aa97b25ef15eebf96a9e8dc3c'),
    ('private.caller_unit_limited_in_chapter(text)', '99c1835f0fddb0bf242fb5ddeeacc6dc'),
    ('private.can_read_restricted_case(uuid,uuid)', '21c767fa1607961c149f4e26ed6fa17e'),
    ('private.case_note_mention_role_covers_member(uuid,text,text,uuid,boolean)', '6ed39f82b724ecad4d36414e32cd2b4b'),
    ('private.casework_reminder_owner_can_read(uuid,uuid)', '41c708dee29b0be86ba460bf9640a314'),
    ('private.channel_member_can_read_space(uuid,uuid)', '7b4c7715a3971054dd64d72d1d3d4cd5'),
    ('private.chapter_budget_context(uuid,text)', '33884d9fecce066e46606f2dc468ca71'),
    ('private.chapter_notice_scope_allowed(text,uuid,uuid)', '4f9ff6d4a56b4e3f183bbd5f84d87174'),
    ('private.chapter_office_role_present(text,text)', '4e61e3b2dc5b4fa3c78fec325439114f'),
    ('private.chapter_officer_can(text,text)', '213e97a0de35e2dc80c98dbf40abf856'),
    ('private.chapter_officer_can_for_scope(text,text,uuid,uuid)', '1f958e5ec2d42a99413f3a0bfca2828c'),
    ('private.chapter_role_scope_expired(uuid,text,text)', '40b56db4bdc5bce9d2abbb309cef1a2f'),
    ('private.chapter_staff_roles(uuid,text)', '90759fc028c9619e427ecb85f86900ef'),
    ('private.close_acting_officer_terms()', '23abc8e0dcd688677c11350080c7b1ad'),
    ('private.cross_chapter_peer_holders(uuid,text)', 'ff324754f99213b921e3b492ba4d9b93'),
    ('private.event_checkin_staff(text)', '1a7d0357400f268bd03b2e7bf7cbc679'),
    ('private.member_access_actor_role(uuid,uuid)', '1a6d6916cce0d76a9e220bc868085211'),
    ('private.member_has_chapter_role(text,text[])', 'fda3c2b0ac1be7321005fb328c4f304c'),
    ('private.member_has_chapter_staff_grant(text,text[])', '07be79cbc81b08ebfb99bb78e582dc5d'),
    ('private.member_invitation_chapter_presided(text)', '415b646a5919346b525475eb97da42c8'),
    ('private.member_peer_staff_eligible(uuid,text)', '4f8631ab8e443a33ae27b2b6745406e0'),
    ('private.member_pin_ineligibility(uuid)', '246d3043ec0acd75ba4bf4981080d1c0'),
    ('private.member_request_recipients(text,uuid,text)', '85979aecc8803d5f78c1c7a5f602437f'),
    ('private.organization_analytics_readable_cases(uuid,timestamp with time zone,timestamp with time zone)', '952e117267f16d7d438372f9a4381754'),
    ('private.organization_coordination_document_allows(uuid)', 'a93c989c42fb7c6375dfbe1ba73fd030'),
    ('private.organization_steward_unassigned(uuid,text)', '38985e59ce77af5a473d1d74761c1951'),
    ('private.remind_here_staff_reads_space(uuid,uuid)', 'bc0adb86869bf1ceb856324abb65efa8'),
    ('private.staff_visible_chapter_scope(text)', '78ad6983d8e9c647458377d16a887a0f'),
    ('private.staff_visible_member_ids(text)', '91d30bd83be65b4ba9b435ac2fc2c385'),
    ('private.steward_assignment_scopes(uuid,text)', '7bdde4e434703602e450d166317df3ab'),
    ('private.unit_staff_capability_allows(text,uuid,text)', 'fe0f5c35dafe4b9be67f471bc771523b'),
    ('private.unit_staff_member_capability_allows(text,uuid,text)', '0043cf40787ffe03de8ded480b9aec7f'),
    ('private.workload_rebalancing(text)', 'a0a78bbec3259f1ebfa00c701e135680'),
    ('public.civic_my_orgs()', '3549a84a1e39fb63b752b582db0cc05e'),
    ('public.convert_chapter_task_to_template(uuid,text,jsonb)', 'aa7e5092790f9121d887af0e2af94d31'),
    ('public.create_chapter_task_from_template(text,text,text,jsonb)', '1833eeb1fa9353d678f7651f2432dec5'),
    ('public.end_acting_officer(text,uuid)', 'deb50e8e81ae82d668ca28eaa6219922'),
    ('public.get_chapter_budget_access(uuid,text,integer)', 'ccd8d904abc67b31c1dc7e3872957f88'),
    ('public.get_chapter_office_access()', 'ab83cf9c38094ea4527434a17413b610'),
    ('public.get_my_chapter_memberships()', '9aad43cf6bcc0eb4515bfba58ab65f3c'),
    ('public.get_my_mobile_staff_scope()', '48b61a1060d005368f7f57a7c83ed95d'),
    ('public.get_organization_analytics_workspace()', '52c958c689e71dc15cf11b74a99fe0f3'),
    ('public.get_staff_mfa_standing()', '3604a9ace1d35292c42a51927fdea227'),
    ('public.list_acting_officers(text,boolean)', '3e86d4d37a4db8891eaa4fc5798a1989'),
    ('public.list_case_note_mention_candidates(uuid)', 'e1f1b9bde8a965c32755ab1786520521'),
    ('public.list_contract_clause_grievance_counts()', '576ad1bfc16483d6ee019460480ad93d'),
    ('public.member_has_role(text[])', '55921f1cd86b4937e4f414709bc0045b'),
    ('public.name_acting_officer(text,uuid,uuid,text,text,date,date)', '16730c9039ccae225f8870c1e61bacdb'),
    ('public.offboard_member(uuid,jsonb,text)', '1c831d78e0df046fd3cf4aadd18e420d'),
    ('public.record_member_access_event(uuid,uuid,text,text,text)', '23d9bf046314a61c1e753e278d34f567'),
    ('public.staff_can_see_user(uuid,text)', 'aab04397d50392486ad0c361de4998ca'),
    ('public.submit_member_request(text,text,text,text,text)', '0aeccedbbea4c1c972fe58e156277997'),
    ('public.switch_my_chapter(text)', 'cdb3cf7864b54c9e93468df218e49d7e'),
    ('public.update_chapter_task_template_details(uuid,jsonb,text,boolean)', 'cf6d2f4b1c4ccb5ca2074919cc66ff3c')
  ) as installed(signature, definition_hash) loop
    if (select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid = to_regprocedure(reviewed.signature))
       is distinct from reviewed.definition_hash then
      raise exception 'not the definition this migration installed: %', reviewed.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
  if exists (select 1 from private.acting_officer_terms) then
    raise exception 'officer appointments are recorded; keep them and repair forward' using errcode = '55000';
  end if;
end;
$guard$;

-- In these readers the migration changed only the two names below. Put the real
-- grant tables back and require the exact earlier source: each hash is the
-- predecessor the migration itself pinned.
do $restore$
declare
  reader record;
  target regprocedure;
begin
  for reader in select * from (values
    ('private.account_lifecycle_staff_can_see_chapter(text,text)', '2a652c3b5304b81729e35779e83a8fc6'),
    ('private.actor_has_chapter_staff_role(uuid,text)', 'c6204a34b91ea55aee18602aea283473'),
    ('private.actor_role_covers_member(uuid,text,text,uuid,boolean)', '412f37cf10446e0227a520ff742b65a4'),
    ('private.automation_route_effect(uuid)', 'bb1b058ae5f03c5d00f9141a735940ba'),
    ('private.automation_v2_case_visible(uuid,uuid,uuid)', '7ff406de1f7cfeae890949ddad788e62'),
    ('private.automation_v3_actor_is_author(uuid,uuid)', '9116540d84853b2d8582400a4bc7a3e9'),
    ('private.automation_v3_appointment_supervisor(uuid,uuid,text)', '965b10ce7dd12768ed7c58f7d7657b75'),
    ('private.automation_v3_source_visible(uuid,uuid,text,text)', 'd768c45c04633b4b3214e893abcd05e1'),
    ('private.caller_unit_limited_in_chapter(text)', '7f920700ba024357e3c95aae63cff062'),
    ('private.can_read_restricted_case(uuid,uuid)', 'df9049a161ef8a564e21a188dbb02a61'),
    ('private.case_note_mention_role_covers_member(uuid,text,text,uuid,boolean)', '55fadbc893003b8321d3d13a58c4baff'),
    ('private.channel_member_can_read_space(uuid,uuid)', 'f0f34768558c7a12d6ef44de43030ec3'),
    ('private.chapter_budget_context(uuid,text)', '05fc8f346aa6a41a9be888d87839c800'),
    ('private.chapter_notice_scope_allowed(text,uuid,uuid)', '4741d50dbe20fa7a23157c8e98bf09b3'),
    ('private.chapter_office_role_present(text,text)', '199edfabfe9e6e6bf10700e371997e73'),
    ('private.chapter_officer_can(text,text)', '766376b48d0bcbadc5d88886b5c728e3'),
    ('private.chapter_officer_can_for_scope(text,text,uuid,uuid)', 'a6ef15d190aaede90cd760d07c0a999a'),
    ('private.chapter_role_scope_expired(uuid,text,text)', '284dfa95518c043fcf974bd6d7da9b64'),
    ('private.chapter_staff_roles(uuid,text)', '58b24ddea1983e7edac4549d7c1099a2'),
    ('private.cross_chapter_peer_holders(uuid,text)', '549b9e1ddcd0ae1db8981332c23cff24'),
    ('private.event_checkin_staff(text)', '58ed1306dd59e4f3f473663a8c60260c'),
    ('private.member_access_actor_role(uuid,uuid)', 'e7bcd8e9eb57c5ccd3160483e9c55137'),
    ('private.member_has_chapter_role(text,text[])', '85b5bb9105f411e395a8c98008d61c92'),
    ('private.member_has_chapter_staff_grant(text,text[])', 'c43f245fee4d302c5785ef66b3037b45'),
    ('private.member_invitation_chapter_presided(text)', 'd58832984fe9d22e0453875e9e4b0719'),
    ('private.member_peer_staff_eligible(uuid,text)', '7f1b78ea1ba91845b23574e271179167'),
    ('private.member_pin_ineligibility(uuid)', '53ff9e3ddbf4689a3a77e559e94c4de3'),
    ('private.member_request_recipients(text,uuid,text)', '32dba880531e89eee0eaa0375451b663'),
    ('private.organization_analytics_readable_cases(uuid,timestamp with time zone,timestamp with time zone)', 'd4d56fdccb4838dc05c4e77abe987622'),
    ('private.organization_coordination_document_allows(uuid)', 'be987c14a53cb2821408894e072b5d2e'),
    ('private.organization_steward_unassigned(uuid,text)', '2c759c754d9d250fc2910144c19e85e5'),
    ('private.remind_here_staff_reads_space(uuid,uuid)', '338aaa1dd5a7e39eb9479b21c2faea60'),
    ('private.staff_visible_chapter_scope(text)', 'e90c05052046b2c64fe37b17d448bb7f'),
    ('private.staff_visible_member_ids(text)', '61590bc0e0005d4c9c78d81c5af702c5'),
    ('private.steward_assignment_scopes(uuid,text)', '16116e019f11f06c3fb190a6aaaa2d7d'),
    ('private.unit_staff_capability_allows(text,uuid,text)', '95458f2d79e0434a8983015f4b33586a'),
    ('private.unit_staff_member_capability_allows(text,uuid,text)', 'e61133614b1622efec68befda9b83834'),
    ('private.workload_rebalancing(text)', 'e4b1b633c9ba55a9b7fa5a5287c85f3b'),
    ('public.civic_my_orgs()', '2ec551b2319134e8e626a57423ba315c'),
    ('public.get_chapter_budget_access(uuid,text,integer)', 'adb6e1eea215a9c1a1de99017791e6a9'),
    ('public.get_chapter_office_access()', '445c0532f1c5d2c00ae5600e79942515'),
    ('public.get_my_chapter_memberships()', 'cd201dee9d85619aa7425fd5dd34fbe3'),
    ('public.get_my_mobile_staff_scope()', '85d64678e906f8f100d26e716301a48f'),
    ('public.get_organization_analytics_workspace()', '07a813c402601d92f59b2c24b7d6246d'),
    ('public.get_staff_mfa_standing()', '334c8449c773af10543612bdc7e2fb3a'),
    ('public.list_case_note_mention_candidates(uuid)', '634fb854f1b7762e8c12bf98e6487240'),
    ('public.list_contract_clause_grievance_counts()', '1943a0d1c8f2ced56ae35c8236f69c25'),
    ('public.member_has_role(text[])', '7739df09ee14ee4c67ec8da2ee67152b'),
    ('public.record_member_access_event(uuid,uuid,text,text,text)', 'c3fc27418711c60294c5d6852c8648cf'),
    ('public.staff_can_see_user(uuid,text)', 'd256115e71fd0df958e186d55973db14'),
    ('public.submit_member_request(text,text,text,text,text)', 'b4fcd14ca8ecb9f1be5b8550080474a0'),
    ('public.switch_my_chapter(text)', '531de99d5694b1818516970e610fef21')
  ) as reviewed(signature, source_hash) loop
    target := to_regprocedure(reader.signature);
    execute replace(replace(pg_get_functiondef(target),
      'private.effective_chapter_roles', 'public.member_role_chapters'),
      'private.effective_chapter_scopes', 'private.chapter_role_scopes');
    if (select md5(p.prosrc) from pg_proc p where p.oid = target) is distinct from reader.source_hash then
      raise exception 'not the earlier body: %', reader.signature using errcode = '55000';
    end if;
  end loop;
end;
$restore$;

CREATE OR REPLACE FUNCTION private.casework_reminder_owner_can_read(p_owner uuid, p_case_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with org_staff as (
    select c.id as case_id,
      exists (
        select 1
        from public.organizations o
        join public.organization_memberships m
          on m.organization_id = o.id and m.user_id = p_owner and m.status = 'active'
        join public.organization_role_grants g
          on g.organization_id = o.id and g.user_id = p_owner and g.role in ('advisor', 'admin', 'vp')
        where o.id = c.organization_id
          and o.status = 'active'
          and (not private.staff_mfa_required(o.id) or private.has_second_factor(p_owner))
      ) as elevated,
      exists (
        select 1
        from public.organizations o
        join public.organization_memberships m
          on m.organization_id = o.id and m.user_id = p_owner and m.status = 'active'
        join public.organization_role_grants g
          on g.organization_id = o.id and g.user_id = p_owner and g.role in ('admin', 'vp')
        where o.id = c.organization_id
          and o.status = 'active'
          and (not private.staff_mfa_required(o.id) or private.has_second_factor(p_owner))
      ) as restriction_elevated
    from public.member_cases c
    where c.id = p_case_id and c.learning_undone_at is null and private.actor_case_scope_and_identity_allowed(p_owner,c)
  )
  select p_owner is not null and exists (
    select 1
    from public.member_cases c
    join org_staff s on s.case_id = c.id
    where c.id = p_case_id and c.learning_undone_at is null and private.actor_case_scope_and_identity_allowed(p_owner,c)
      and (
        c.user_id = p_owner
        or (
          c.organization_id is not null
          and c.chapter_id is not null
          and private.actor_has_chapter_staff_role(p_owner, c.chapter_id)
          and (
            c.steward_user_id = p_owner
            or c.coordinator_user_id = p_owner
            or s.elevated
            or exists (
              select 1
              from public.member_roles r
              join public.member_profiles target on target.id = c.user_id
              where r.user_id = p_owner
                and r.role = 'coordinator'
                and (
                  r.chapter_id is null
                  or exists (
                    select 1
                    from public.member_role_chapters rc
                    join public.member_chapter_memberships cm
                      on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id
                    where rc.user_id = r.user_id
                      and rc.role = r.role
                      and rc.chapter_id = target.chapter_id
                      and cm.status = 'active'
                  )
                )
            )
          )
          and (
            not c.is_restricted
            or c.steward_user_id = p_owner
            or c.coordinator_user_id = p_owner
            or s.restriction_elevated
            or exists (
              select 1
              from public.casework_access_grants ag
              where ag.case_id = c.id
                and ag.grantee_user_id = p_owner
                and ag.revoked_at is null
            )
          )
        )
      )
  );
$function$;

CREATE OR REPLACE FUNCTION public.convert_chapter_task_to_template(p_task_id uuid, p_template_key text, p_fields jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  locked_caller_role text;
  locked_reviewer_role text;
  selected_template private.chapter_task_template_catalog%rowtype;
  initial_step private.chapter_task_template_flow_steps%rowtype;
  target_task public.chapter_tasks%rowtype;
  checklist_body text := '';
  scheduled_value date;
  start_value time;
  end_value time;
  venue_value text;
  review_value text;
  reviewer_value uuid;
  contact_value text;
  follow_up_value date;
  category_value text;
  source_value text;
  occurred_value date;
  severity_value text;
  task_start date;
  task_due date;
  converted_task public.chapter_tasks%rowtype;
  inserted_detail public.chapter_task_template_details%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  -- The held profile and one held effective staff grant, so a revoke or
  -- chapter move cannot race the write. member_has_role accepts an
  -- organization grant of the caller's chapter or a chapter grant, and
  -- grantMemberRole writes organization grants only, so those are held first;
  -- a legacy role row still counts (gate round 4, r4s2).
  select p.chapter_id into caller_chapter
  from public.member_profiles p
  where p.id = caller
  for share of p;
  select org_role.role into locked_caller_role
  from public.organization_role_grants org_role
  join public.chapters caller_chapter_row on caller_chapter_row.organization_id = org_role.organization_id
  where caller_chapter_row.id = caller_chapter
    and org_role.user_id = caller
    and org_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
  order by org_role.role
  limit 1
  for share of org_role;
  if locked_caller_role is null then
    select chapter_role.role into locked_caller_role
    from public.member_role_chapters chapter_role
    where chapter_role.user_id = caller
      and chapter_role.chapter_id = caller_chapter
      and chapter_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
    order by chapter_role.role
    limit 1
    for share of chapter_role;
  end if;
  if locked_caller_role is null then
    select staff_role.role into locked_caller_role
    from public.member_roles staff_role
    where staff_role.user_id = caller
      and staff_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
      and (staff_role.chapter_id is null or staff_role.chapter_id = caller_chapter)
    order by (staff_role.chapter_id = caller_chapter) desc, staff_role.role
    limit 1
    for share of staff_role;
  end if;
  if caller_chapter is null or locked_caller_role is null then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  -- One live task of the caller's own chapter, held for the conversion.
  select t.* into target_task
  from public.chapter_tasks t
  where t.id = p_task_id
    and t.chapter_id = caller_chapter
    and t.deleted_at is null
  for update of t;
  if target_task.id is null then
    raise exception 'task unavailable' using errcode = '22023';
  end if;
  if target_task.task_type <> 'general'
     or exists (select 1 from public.chapter_task_template_details d where d.task_id = target_task.id) then
    raise exception 'specialized task conversion unavailable' using errcode = '22023';
  end if;

  select c.* into selected_template
  from private.chapter_task_template_catalog c
  where c.template_key = p_template_key and c.active;
  if selected_template.template_key is null then
    raise exception 'template unavailable' using errcode = '22023';
  end if;

  if pg_catalog.jsonb_typeof(coalesce(p_fields, 'null'::jsonb)) <> 'object'
     or exists (
       select 1 from pg_catalog.jsonb_object_keys(p_fields) submitted(field_key)
       where not exists (
         select 1 from private.chapter_task_template_fields f
         where f.template_key = selected_template.template_key
           and f.field_key = submitted.field_key
       )
     )
     or exists (
       select 1 from private.chapter_task_template_fields f
       where f.template_key = selected_template.template_key and f.required
         and (not p_fields ? f.field_key or nullif(btrim(p_fields ->> f.field_key), '') is null)
     ) then
    raise exception 'template fields invalid' using errcode = '22023';
  end if;

  begin
    if selected_template.template_key = 'meeting_event' then
      if pg_catalog.jsonb_typeof(p_fields->'scheduled_on') <> 'string'
         or (p_fields->>'scheduled_on') !~ '^\d{4}-\d{2}-\d{2}$'
         or pg_catalog.jsonb_typeof(p_fields->'venue_mode') <> 'string' then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      scheduled_value := (p_fields->>'scheduled_on')::date;
      venue_value := p_fields->>'venue_mode';
      if venue_value not in ('in_person','phone','video','hybrid') then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      if nullif(p_fields->>'starts_at', '') is not null then
        if pg_catalog.jsonb_typeof(p_fields->'starts_at') <> 'string'
           or (p_fields->>'starts_at') !~ '^\d{2}:\d{2}$' then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        start_value := (p_fields->>'starts_at')::time;
      end if;
      if nullif(p_fields->>'ends_at', '') is not null then
        if pg_catalog.jsonb_typeof(p_fields->'ends_at') <> 'string'
           or (p_fields->>'ends_at') !~ '^\d{2}:\d{2}$' then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        end_value := (p_fields->>'ends_at')::time;
      end if;
      if end_value is not null and (start_value is null or end_value <= start_value) then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      task_start := scheduled_value;
      task_due := scheduled_value;
    elsif selected_template.template_key = 'review_approval' then
      review_value := p_fields->>'review_kind';
      if pg_catalog.jsonb_typeof(p_fields->'review_kind') <> 'string'
         or review_value not in ('document','publication','decision','other') then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      if nullif(p_fields->>'reviewer_id', '') is not null then
        if pg_catalog.jsonb_typeof(p_fields->'reviewer_id') <> 'string' then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        reviewer_value := (p_fields->>'reviewer_id')::uuid;
        locked_reviewer_role := null;
        -- The reviewer is eligible exactly as the offered reviewer roster
        -- offers it (actor_has_chapter_staff_role), and its profile and one
        -- effective grant are held through the write (gate round 4, r4s2).
        perform 1 from public.member_profiles p
          where p.id = reviewer_value and p.chapter_id = caller_chapter
          for share of p;
        if found and private.actor_has_chapter_staff_role(reviewer_value, caller_chapter) then
          select org_role.role into locked_reviewer_role
            from public.organization_role_grants org_role
            join public.chapters reviewer_chapter on reviewer_chapter.organization_id = org_role.organization_id
            where reviewer_chapter.id = caller_chapter
              and org_role.user_id = reviewer_value
              and org_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
            order by org_role.role
            limit 1
            for share of org_role;
          if locked_reviewer_role is null then
            select chapter_role.role into locked_reviewer_role
              from public.member_role_chapters chapter_role
              where chapter_role.user_id = reviewer_value
                and chapter_role.chapter_id = caller_chapter
                and chapter_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
              order by chapter_role.role
              limit 1
              for share of chapter_role;
          end if;
          if locked_reviewer_role is null then
            select reviewer_role.role into locked_reviewer_role
              from public.member_roles reviewer_role
              where reviewer_role.user_id = reviewer_value
                and reviewer_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
                and (reviewer_role.chapter_id is null or reviewer_role.chapter_id = caller_chapter)
              order by (reviewer_role.chapter_id = caller_chapter) desc, reviewer_role.role
              limit 1
              for share of reviewer_role;
          end if;
        end if;
        if locked_reviewer_role is null then
          raise exception 'reviewer must belong to this chapter' using errcode = '22023';
        end if;
      end if;
    elsif selected_template.template_key = 'member_follow_up' then
      contact_value := p_fields->>'contact_method';
      if pg_catalog.jsonb_typeof(p_fields->'contact_method') <> 'string'
         or contact_value not in ('phone','email','in_person','message','other')
         or pg_catalog.jsonb_typeof(p_fields->'follow_up_on') <> 'string'
         or (p_fields->>'follow_up_on') !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      follow_up_value := (p_fields->>'follow_up_on')::date;
      task_due := follow_up_value;
    elsif selected_template.template_key = 'document_request' then
      category_value := p_fields->>'record_category';
      source_value := p_fields->>'record_source';
      if pg_catalog.jsonb_typeof(p_fields->'record_category') <> 'string'
         or category_value not in ('workplace_record','policy','correspondence','other')
         or pg_catalog.jsonb_typeof(p_fields->'record_source') <> 'string'
         or source_value not in ('member','employer','union','third_party') then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
    elsif selected_template.template_key = 'issue_incident' then
      severity_value := p_fields->>'incident_severity';
      if pg_catalog.jsonb_typeof(p_fields->'occurred_on') <> 'string'
         or (p_fields->>'occurred_on') !~ '^\d{4}-\d{2}-\d{2}$'
         or pg_catalog.jsonb_typeof(p_fields->'incident_severity') <> 'string'
         or severity_value not in ('low','medium','high','urgent') then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      occurred_value := (p_fields->>'occurred_on')::date;
      task_start := occurred_value;
    end if;
  exception
    when invalid_text_representation or datetime_field_overflow then
      raise exception 'template fields invalid' using errcode = '22023';
  end;

  select s.* into initial_step
  from private.chapter_task_template_flow_steps s
  where s.template_key = selected_template.template_key
  order by s.position
  limit 1;

  select coalesce(pg_catalog.string_agg('- [ ] ' || item.label_en, pg_catalog.chr(10) order by item.position), '')
    into checklist_body
  from private.chapter_task_template_checklist_items item
  where item.template_key = selected_template.template_key;

  perform pg_catalog.set_config('sg.converting_template_task', '1', true);
  update public.chapter_tasks t
  set task_type = selected_template.template_key,
      description = case when pg_catalog.btrim(coalesce(t.description, '')) = '' then checklist_body else t.description end,
      -- A date the task already has is kept. A missing one is filled from the
      -- template only when it stays ordered against the kept one
      -- (chapter_tasks_dates_ordered); otherwise it stays empty, and the
      -- template's own date is still in its details row.
      start_date = case
        when t.start_date is not null then t.start_date
        when t.due_date is null or task_start <= t.due_date then task_start
      end,
      due_date = case
        when t.due_date is not null then t.due_date
        when t.start_date is null or task_due >= t.start_date then task_due
      end,
      updated_by = caller
  where t.id = target_task.id
  returning t.* into converted_task;
  perform pg_catalog.set_config('sg.converting_template_task', '', true);

  insert into public.chapter_task_template_details (
    task_id, chapter_id, template_key, flow_step,
    scheduled_on, starts_at, ends_at, venue_mode,
    review_kind, reviewer_id, contact_method, follow_up_on,
    record_category, record_source, occurred_on, incident_severity,
    created_by, updated_by
  ) values (
    converted_task.id, converted_task.chapter_id, selected_template.template_key, initial_step.step_key,
    scheduled_value, start_value, end_value, venue_value,
    review_value, reviewer_value, contact_value, follow_up_value,
    category_value, source_value, occurred_value, severity_value,
    caller, caller
  ) returning * into inserted_detail;

  return pg_catalog.jsonb_build_object(
    'task', pg_catalog.to_jsonb(converted_task),
    'details', pg_catalog.to_jsonb(inserted_detail)
  );
end;
end
$function$;

CREATE OR REPLACE FUNCTION public.create_chapter_task_from_template(p_template_key text, p_title text, p_workstream text, p_fields jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  locked_caller_role text;
  locked_reviewer_role text;
  selected_template private.chapter_task_template_catalog%rowtype;
  initial_step private.chapter_task_template_flow_steps%rowtype;
  clean_workstream text;
  checklist_body text := '';
  scheduled_value date;
  start_value time;
  end_value time;
  venue_value text;
  review_value text;
  reviewer_value uuid;
  contact_value text;
  follow_up_value date;
  category_value text;
  source_value text;
  occurred_value date;
  severity_value text;
  task_start date;
  task_due date;
  inserted_task public.chapter_tasks%rowtype;
  inserted_detail public.chapter_task_template_details%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- Preserve the organization policy that requires an enrolled, verified
  -- second factor before any staff grant is effective. The scoped row lock
  -- below is still required to keep that effective grant stable through the
  -- write; member_has_role is the policy gate, not a substitute for the lock.
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 1 and 160 then
    raise exception 'task title invalid' using errcode = '22023';
  end if;

  -- The held profile and one held effective staff grant, so a revoke or
  -- chapter move cannot race the write. The staff check above accepts an
  -- organization grant of the caller's chapter or a chapter grant, and role
  -- grants are now written as organization grants, so those are held first;
  -- a legacy role row still counts (#8391).
  select p.chapter_id into caller_chapter
  from public.member_profiles p
  where p.id = caller
  for share of p;
  select org_role.role into locked_caller_role
  from public.organization_role_grants org_role
  join public.chapters caller_chapter_row on caller_chapter_row.organization_id = org_role.organization_id
  where caller_chapter_row.id = caller_chapter
    and org_role.user_id = caller
    and org_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
  order by org_role.role
  limit 1
  for share of org_role;
  if locked_caller_role is null then
    select chapter_role.role into locked_caller_role
    from public.member_role_chapters chapter_role
    where chapter_role.user_id = caller
      and chapter_role.chapter_id = caller_chapter
      and chapter_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
    order by chapter_role.role
    limit 1
    for share of chapter_role;
  end if;
  if locked_caller_role is null then
    select staff_role.role into locked_caller_role
    from public.member_roles staff_role
    where staff_role.user_id = caller
      and staff_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
      and (staff_role.chapter_id is null or staff_role.chapter_id = caller_chapter)
    order by (staff_role.chapter_id = caller_chapter) desc, staff_role.role
    limit 1
    for share of staff_role;
  end if;
  if caller_chapter is null or locked_caller_role is null then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  select c.* into selected_template
  from private.chapter_task_template_catalog c
  where c.template_key = p_template_key and c.active;
  if selected_template.template_key is null then
    raise exception 'template unavailable' using errcode = '22023';
  end if;

  select w.name into clean_workstream
  from public.chapter_workstreams w
  where w.chapter_id = caller_chapter and w.archived_at is null
    and lower(w.name) = lower(btrim(coalesce(p_workstream, '')))
  order by w.id
  limit 1
  for share of w;
  if clean_workstream is null then
    raise exception 'workstream unavailable' using errcode = '22023';
  end if;

  if pg_catalog.jsonb_typeof(coalesce(p_fields, 'null'::jsonb)) <> 'object'
     or exists (
       select 1 from pg_catalog.jsonb_object_keys(p_fields) submitted(field_key)
       where not exists (
         select 1 from private.chapter_task_template_fields f
         where f.template_key = selected_template.template_key
           and f.field_key = submitted.field_key
       )
     )
     or exists (
       select 1 from private.chapter_task_template_fields f
       where f.template_key = selected_template.template_key and f.required
         and (not p_fields ? f.field_key or nullif(btrim(p_fields ->> f.field_key), '') is null)
     ) then
    raise exception 'template fields invalid' using errcode = '22023';
  end if;

  begin
    if selected_template.template_key = 'meeting_event' then
      if pg_catalog.jsonb_typeof(p_fields->'scheduled_on') <> 'string'
         or (p_fields->>'scheduled_on') !~ '^\d{4}-\d{2}-\d{2}$'
         or pg_catalog.jsonb_typeof(p_fields->'venue_mode') <> 'string' then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      scheduled_value := (p_fields->>'scheduled_on')::date;
      venue_value := p_fields->>'venue_mode';
      if venue_value not in ('in_person','phone','video','hybrid') then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      if nullif(p_fields->>'starts_at', '') is not null then
        if pg_catalog.jsonb_typeof(p_fields->'starts_at') <> 'string'
           or (p_fields->>'starts_at') !~ '^\d{2}:\d{2}$' then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        start_value := (p_fields->>'starts_at')::time;
      end if;
      if nullif(p_fields->>'ends_at', '') is not null then
        if pg_catalog.jsonb_typeof(p_fields->'ends_at') <> 'string'
           or (p_fields->>'ends_at') !~ '^\d{2}:\d{2}$' then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        end_value := (p_fields->>'ends_at')::time;
      end if;
      if end_value is not null and (start_value is null or end_value <= start_value) then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      task_start := scheduled_value;
      task_due := scheduled_value;
    elsif selected_template.template_key = 'review_approval' then
      review_value := p_fields->>'review_kind';
      if pg_catalog.jsonb_typeof(p_fields->'review_kind') <> 'string'
         or review_value not in ('document','publication','decision','other') then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      if nullif(p_fields->>'reviewer_id', '') is not null then
        if pg_catalog.jsonb_typeof(p_fields->'reviewer_id') <> 'string' then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        reviewer_value := (p_fields->>'reviewer_id')::uuid;
        locked_reviewer_role := null;
        -- The reviewer is eligible exactly as the offered reviewer roster
        -- offers it (actor_has_chapter_staff_role), and its profile and one
        -- effective grant are held through the write.
        perform 1 from public.member_profiles p
          where p.id = reviewer_value and p.chapter_id = caller_chapter
          for share of p;
        if found and private.actor_has_chapter_staff_role(reviewer_value, caller_chapter) then
          select org_role.role into locked_reviewer_role
            from public.organization_role_grants org_role
            join public.chapters reviewer_chapter on reviewer_chapter.organization_id = org_role.organization_id
            where reviewer_chapter.id = caller_chapter
              and org_role.user_id = reviewer_value
              and org_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
            order by org_role.role
            limit 1
            for share of org_role;
          if locked_reviewer_role is null then
            select chapter_role.role into locked_reviewer_role
              from public.member_role_chapters chapter_role
              where chapter_role.user_id = reviewer_value
                and chapter_role.chapter_id = caller_chapter
                and chapter_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
              order by chapter_role.role
              limit 1
              for share of chapter_role;
          end if;
          if locked_reviewer_role is null then
            select reviewer_role.role into locked_reviewer_role
              from public.member_roles reviewer_role
              where reviewer_role.user_id = reviewer_value
                and reviewer_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
                and (reviewer_role.chapter_id is null or reviewer_role.chapter_id = caller_chapter)
              order by (reviewer_role.chapter_id = caller_chapter) desc, reviewer_role.role
              limit 1
              for share of reviewer_role;
          end if;
        end if;
        if locked_reviewer_role is null then
          raise exception 'reviewer must belong to this chapter' using errcode = '22023';
        end if;
      end if;
    elsif selected_template.template_key = 'member_follow_up' then
      contact_value := p_fields->>'contact_method';
      if pg_catalog.jsonb_typeof(p_fields->'contact_method') <> 'string'
         or contact_value not in ('phone','email','in_person','message','other')
         or pg_catalog.jsonb_typeof(p_fields->'follow_up_on') <> 'string'
         or (p_fields->>'follow_up_on') !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      follow_up_value := (p_fields->>'follow_up_on')::date;
      task_due := follow_up_value;
    elsif selected_template.template_key = 'document_request' then
      category_value := p_fields->>'record_category';
      source_value := p_fields->>'record_source';
      if pg_catalog.jsonb_typeof(p_fields->'record_category') <> 'string'
         or category_value not in ('workplace_record','policy','correspondence','other')
         or pg_catalog.jsonb_typeof(p_fields->'record_source') <> 'string'
         or source_value not in ('member','employer','union','third_party') then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
    elsif selected_template.template_key = 'issue_incident' then
      severity_value := p_fields->>'incident_severity';
      if pg_catalog.jsonb_typeof(p_fields->'occurred_on') <> 'string'
         or (p_fields->>'occurred_on') !~ '^\d{4}-\d{2}-\d{2}$'
         or pg_catalog.jsonb_typeof(p_fields->'incident_severity') <> 'string'
         or severity_value not in ('low','medium','high','urgent') then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      occurred_value := (p_fields->>'occurred_on')::date;
      task_start := occurred_value;
    end if;
  exception
    when invalid_text_representation or datetime_field_overflow then
      raise exception 'template fields invalid' using errcode = '22023';
  end;

  select s.* into initial_step
  from private.chapter_task_template_flow_steps s
  where s.template_key = selected_template.template_key
  order by s.position
  limit 1;

  select coalesce(pg_catalog.string_agg('- [ ] ' || item.label_en, pg_catalog.chr(10) order by item.position), '')
    into checklist_body
  from private.chapter_task_template_checklist_items item
  where item.template_key = selected_template.template_key;

  perform pg_catalog.set_config('sg.creating_template_task', '1', true);
  insert into public.chapter_tasks (
    chapter_id, title, description, status, priority, workstream,
    assignee_name, start_date, due_date, task_type, created_by, updated_by
  ) values (
    caller_chapter, btrim(p_title), checklist_body, selected_template.default_status,
    selected_template.default_priority, clean_workstream, '', task_start, task_due,
    selected_template.template_key, caller, caller
  ) returning * into inserted_task;

  insert into public.chapter_task_template_details (
    task_id, chapter_id, template_key, flow_step,
    scheduled_on, starts_at, ends_at, venue_mode,
    review_kind, reviewer_id, contact_method, follow_up_on,
    record_category, record_source, occurred_on, incident_severity,
    created_by, updated_by
  ) values (
    inserted_task.id, inserted_task.chapter_id, selected_template.template_key, initial_step.step_key,
    scheduled_value, start_value, end_value, venue_value,
    review_value, reviewer_value, contact_value, follow_up_value,
    category_value, source_value, occurred_value, severity_value,
    caller, caller
  ) returning * into inserted_detail;

  perform private.notify_chapter_task_template_change(
    inserted_task.id, caller, selected_template.notification_copy_key
  );

  perform private.learning_task_journal('task_create', inserted_task.id, null);
  return pg_catalog.jsonb_build_object(
    'task', pg_catalog.to_jsonb(inserted_task),
    'details', pg_catalog.to_jsonb(inserted_detail)
  );
end;
end
$function$;

CREATE OR REPLACE FUNCTION public.offboard_member(p_user_id uuid, p_plan jsonb, p_expected text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

CREATE OR REPLACE FUNCTION public.update_chapter_task_template_details(p_task_id uuid, p_fields jsonb, p_next_flow_step text, p_apply_recommended_status boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  locked_caller_role text;
  locked_reviewer_role text;
  task_row public.chapter_tasks%rowtype;
  detail_row public.chapter_task_template_details%rowtype;
  target_step private.chapter_task_template_flow_steps%rowtype;
  scheduled_value date;
  start_value time;
  end_value time;
  venue_value text;
  review_value text;
  reviewer_value uuid;
  contact_value text;
  follow_up_value date;
  category_value text;
  source_value text;
  occurred_value date;
  severity_value text;
  changed_flow boolean := false;
  old_flow_step text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  select p.chapter_id into caller_chapter
  from public.member_profiles p
  where p.id = caller
  for share of p;
  select t.* into task_row
  from public.chapter_tasks t
  join public.chapter_task_template_details d on d.task_id = t.id and d.chapter_id = t.chapter_id
  where t.id = p_task_id and t.deleted_at is null
    and t.chapter_id = caller_chapter
  for update of t, d;
  if task_row.id is null then
    raise exception 'task unavailable' using errcode = '22023';
  end if;
  -- One held effective staff grant for the task's chapter (the task row is
  -- limited to the caller's chapter above), held in the same order as task
  -- creation from a template: organization grant, chapter grant, legacy row.
  select org_role.role into locked_caller_role
  from public.organization_role_grants org_role
  join public.chapters caller_chapter_row on caller_chapter_row.organization_id = org_role.organization_id
  where caller_chapter_row.id = caller_chapter
    and org_role.user_id = caller
    and org_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
  order by org_role.role
  limit 1
  for share of org_role;
  if locked_caller_role is null then
    select chapter_role.role into locked_caller_role
    from public.member_role_chapters chapter_role
    where chapter_role.user_id = caller
      and chapter_role.chapter_id = caller_chapter
      and chapter_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
    order by chapter_role.role
    limit 1
    for share of chapter_role;
  end if;
  if locked_caller_role is null then
    select staff_role.role into locked_caller_role
    from public.member_roles staff_role
    where staff_role.user_id = caller
      and staff_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
      and (staff_role.chapter_id is null or staff_role.chapter_id = caller_chapter)
    order by (staff_role.chapter_id = caller_chapter) desc, staff_role.role
    limit 1
    for share of staff_role;
  end if;
  if locked_caller_role is null then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  select d.* into detail_row
  from public.chapter_task_template_details d
  where d.task_id = task_row.id;
  old_flow_step := detail_row.flow_step;

  scheduled_value := detail_row.scheduled_on;
  start_value := detail_row.starts_at;
  end_value := detail_row.ends_at;
  venue_value := detail_row.venue_mode;
  review_value := detail_row.review_kind;
  reviewer_value := detail_row.reviewer_id;
  contact_value := detail_row.contact_method;
  follow_up_value := detail_row.follow_up_on;
  category_value := detail_row.record_category;
  source_value := detail_row.record_source;
  occurred_value := detail_row.occurred_on;
  severity_value := detail_row.incident_severity;

  if pg_catalog.jsonb_typeof(coalesce(p_fields, 'null'::jsonb)) <> 'object'
     or exists (
       select 1 from pg_catalog.jsonb_object_keys(p_fields) submitted(field_key)
       where not exists (
         select 1 from private.chapter_task_template_fields f
         where f.template_key = detail_row.template_key and f.field_key = submitted.field_key
       )
     ) then
    raise exception 'template fields invalid' using errcode = '22023';
  end if;

  begin
    if detail_row.template_key = 'meeting_event' then
      if p_fields ? 'scheduled_on' then
        if pg_catalog.jsonb_typeof(p_fields->'scheduled_on') <> 'string'
           or (p_fields->>'scheduled_on') !~ '^\d{4}-\d{2}-\d{2}$' then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        scheduled_value := (p_fields->>'scheduled_on')::date;
      end if;
      if p_fields ? 'venue_mode' then
        if pg_catalog.jsonb_typeof(p_fields->'venue_mode') <> 'string'
           or (p_fields->>'venue_mode') not in ('in_person','phone','video','hybrid') then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        venue_value := p_fields->>'venue_mode';
      end if;
      if p_fields ? 'starts_at' then
        if p_fields->'starts_at' = 'null'::jsonb or nullif(p_fields->>'starts_at', '') is null then
          start_value := null;
        elsif pg_catalog.jsonb_typeof(p_fields->'starts_at') <> 'string'
              or (p_fields->>'starts_at') !~ '^\d{2}:\d{2}$' then
          raise exception 'template fields invalid' using errcode = '22023';
        else
          start_value := (p_fields->>'starts_at')::time;
        end if;
      end if;
      if p_fields ? 'ends_at' then
        if p_fields->'ends_at' = 'null'::jsonb or nullif(p_fields->>'ends_at', '') is null then
          end_value := null;
        elsif pg_catalog.jsonb_typeof(p_fields->'ends_at') <> 'string'
              or (p_fields->>'ends_at') !~ '^\d{2}:\d{2}$' then
          raise exception 'template fields invalid' using errcode = '22023';
        else
          end_value := (p_fields->>'ends_at')::time;
        end if;
      end if;
      if end_value is not null and (start_value is null or end_value <= start_value) then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
    elsif detail_row.template_key = 'review_approval' then
      if p_fields ? 'review_kind' then
        if pg_catalog.jsonb_typeof(p_fields->'review_kind') <> 'string'
           or (p_fields->>'review_kind') not in ('document','publication','decision','other') then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        review_value := p_fields->>'review_kind';
      end if;
      if p_fields ? 'reviewer_id' then
        if p_fields->'reviewer_id' = 'null'::jsonb or nullif(p_fields->>'reviewer_id', '') is null then
          reviewer_value := null;
        elsif pg_catalog.jsonb_typeof(p_fields->'reviewer_id') <> 'string' then
          raise exception 'template fields invalid' using errcode = '22023';
        else
          reviewer_value := (p_fields->>'reviewer_id')::uuid;
        end if;
        locked_reviewer_role := null;
        if reviewer_value is not null then
          -- The reviewer is eligible exactly as the offered reviewer roster
          -- offers it (actor_has_chapter_staff_role), and its profile and one
          -- effective grant are held through the write (gate round 4, r4s2).
          perform 1 from public.member_profiles p
            where p.id = reviewer_value and p.chapter_id = caller_chapter
            for share of p;
          if found and private.actor_has_chapter_staff_role(reviewer_value, caller_chapter) then
            select org_role.role into locked_reviewer_role
              from public.organization_role_grants org_role
              join public.chapters reviewer_chapter on reviewer_chapter.organization_id = org_role.organization_id
              where reviewer_chapter.id = caller_chapter
                and org_role.user_id = reviewer_value
                and org_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
              order by org_role.role
              limit 1
              for share of org_role;
            if locked_reviewer_role is null then
              select chapter_role.role into locked_reviewer_role
                from public.member_role_chapters chapter_role
                where chapter_role.user_id = reviewer_value
                  and chapter_role.chapter_id = caller_chapter
                  and chapter_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
                order by chapter_role.role
                limit 1
                for share of chapter_role;
            end if;
            if locked_reviewer_role is null then
              select reviewer_role.role into locked_reviewer_role
                from public.member_roles reviewer_role
                where reviewer_role.user_id = reviewer_value
                  and reviewer_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
                  and (reviewer_role.chapter_id is null or reviewer_role.chapter_id = caller_chapter)
                order by (reviewer_role.chapter_id = caller_chapter) desc, reviewer_role.role
                limit 1
                for share of reviewer_role;
            end if;
          end if;
        end if;
        if reviewer_value is not null and locked_reviewer_role is null then
          raise exception 'reviewer must belong to this chapter' using errcode = '22023';
        end if;
      end if;
    elsif detail_row.template_key = 'member_follow_up' then
      if p_fields ? 'contact_method' then
        if pg_catalog.jsonb_typeof(p_fields->'contact_method') <> 'string'
           or (p_fields->>'contact_method') not in ('phone','email','in_person','message','other') then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        contact_value := p_fields->>'contact_method';
      end if;
      if p_fields ? 'follow_up_on' then
        if pg_catalog.jsonb_typeof(p_fields->'follow_up_on') <> 'string'
           or (p_fields->>'follow_up_on') !~ '^\d{4}-\d{2}-\d{2}$' then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        follow_up_value := (p_fields->>'follow_up_on')::date;
      end if;
    elsif detail_row.template_key = 'document_request' then
      if p_fields ? 'record_category' then
        if pg_catalog.jsonb_typeof(p_fields->'record_category') <> 'string'
           or (p_fields->>'record_category') not in ('workplace_record','policy','correspondence','other') then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        category_value := p_fields->>'record_category';
      end if;
      if p_fields ? 'record_source' then
        if pg_catalog.jsonb_typeof(p_fields->'record_source') <> 'string'
           or (p_fields->>'record_source') not in ('member','employer','union','third_party') then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        source_value := p_fields->>'record_source';
      end if;
    elsif detail_row.template_key = 'issue_incident' then
      if p_fields ? 'occurred_on' then
        if pg_catalog.jsonb_typeof(p_fields->'occurred_on') <> 'string'
           or (p_fields->>'occurred_on') !~ '^\d{4}-\d{2}-\d{2}$' then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        occurred_value := (p_fields->>'occurred_on')::date;
      end if;
      if p_fields ? 'incident_severity' then
        if pg_catalog.jsonb_typeof(p_fields->'incident_severity') <> 'string'
           or (p_fields->>'incident_severity') not in ('low','medium','high','urgent') then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        severity_value := p_fields->>'incident_severity';
      end if;
    end if;
  exception
    when invalid_text_representation or datetime_field_overflow then
      raise exception 'template fields invalid' using errcode = '22023';
  end;

  if p_next_flow_step is not null and p_next_flow_step <> detail_row.flow_step then
    select s.* into target_step
    from private.chapter_task_template_flow_steps s
    where s.template_key = detail_row.template_key and s.step_key = p_next_flow_step;
    if target_step.step_key is null
       or not (target_step.predecessor_keys @> array[detail_row.flow_step]) then
      raise exception 'template flow transition invalid' using errcode = '22023';
    end if;
    changed_flow := true;
  end if;

  update public.chapter_task_template_details set
    flow_step = case when changed_flow then target_step.step_key else detail_row.flow_step end,
    scheduled_on = scheduled_value,
    starts_at = start_value,
    ends_at = end_value,
    venue_mode = venue_value,
    review_kind = review_value,
    reviewer_id = reviewer_value,
    contact_method = contact_value,
    follow_up_on = follow_up_value,
    record_category = category_value,
    record_source = source_value,
    occurred_on = occurred_value,
    incident_severity = severity_value,
    updated_by = caller,
    updated_at = now()
  where task_id = task_row.id
  returning * into detail_row;

  update public.chapter_tasks set
    start_date = case
      when detail_row.template_key = 'meeting_event' then scheduled_value
      when detail_row.template_key = 'issue_incident' then occurred_value
      else null
    end,
    due_date = case
      when detail_row.template_key = 'meeting_event' then scheduled_value
      when detail_row.template_key = 'member_follow_up' then follow_up_value
      else null
    end,
    updated_by = caller
  where id = task_row.id;

  if changed_flow then
    if coalesce(p_apply_recommended_status, false) then
      update public.chapter_tasks
      set status = target_step.recommended_status, updated_by = caller
      where id = task_row.id;
    end if;
  end if;

  if changed_flow then
    insert into public.chapter_task_activity (
      task_id, chapter_id, actor_id, action, from_value, to_value
    ) values (
      task_row.id, task_row.chapter_id, caller, 'template_flow_changed',
      old_flow_step, target_step.step_key
    );
    perform private.notify_chapter_task_template_change(
      task_row.id, caller, 'task.template.flow_changed'
    );
  end if;

  select t.* into task_row from public.chapter_tasks t where t.id = task_row.id;
  -- Recorded, not undoable: the template's own steps are not reversed in this slice.
  perform private.learning_journal_append('task_template_update', 'public.chapter_tasks', task_row.id::text);
  return pg_catalog.jsonb_build_object(
    'task', pg_catalog.to_jsonb(task_row),
    'details', pg_catalog.to_jsonb(detail_row)
  );
end;
end
$function$;

-- Nothing outside this migration may still name what is dropped next.
do $dependents$
declare
  dependents text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into dependents
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosrc ~ '\m(acting_officer_terms|acting_officer_audit|acting_officer_sources|active_acting_officers|effective_chapter_roles|effective_chapter_scopes|acting_officer_context|close_acting_officer_terms|list_acting_officers|name_acting_officer|end_acting_officer)\M'
    and p.oid <> all (array[
      'private.acting_officer_context(text,boolean)',
      'private.close_acting_officer_terms()',
      'public.end_acting_officer(text,uuid)',
      'public.list_acting_officers(text,boolean)',
      'public.name_acting_officer(text,uuid,uuid,text,text,date,date)'
    ]::regprocedure[]::oid[]);
  if dependents is not null then
    raise exception 'still used by a later migration: %', dependents using errcode = '55000';
  end if;
end;
$dependents$;

drop trigger close_acting_officer_terms on public.member_role_chapters restrict;
drop trigger close_acting_officer_terms on private.chapter_role_scopes restrict;
drop trigger close_acting_officer_terms on public.member_chapter_memberships restrict;
drop trigger close_acting_officer_terms on public.organization_memberships restrict;

drop function private.acting_officer_context(text,boolean) restrict;
drop function private.close_acting_officer_terms() restrict;
drop function public.end_acting_officer(text,uuid) restrict;
drop function public.list_acting_officers(text,boolean) restrict;
drop function public.name_acting_officer(text,uuid,uuid,text,text,date,date) restrict;

drop view private.effective_chapter_scopes restrict;
drop view private.effective_chapter_roles restrict;
drop view private.active_acting_officers restrict;
drop view private.acting_officer_sources restrict;
drop view private.acting_officer_audit restrict;
drop table private.acting_officer_terms restrict;

do $review$
declare
  affected integer;
begin
  delete from private.account_lifecycle_manifest
  where schema_name = 'private' and table_name = 'acting_officer_terms' and user_column in ('officer_id', 'user_id', 'named_by', 'ended_by');
  get diagnostics affected = row_count;
  if affected <> 4 then
    raise exception 'unexpected account lifecycle manifest' using errcode = '55000';
  end if;
  delete from private.account_lifecycle_trigger_review
  where (kind, schema_name, table_name, object_name) in (
    ('function', 'private', '', 'close_acting_officer_terms()'),
    ('trigger', 'private', 'acting_officer_terms', 'a00_case_graph_lock'),
    ('trigger', 'private', 'acting_officer_terms', 'z99_case_graph_keys'),
    ('trigger', 'private', 'chapter_role_scopes', 'close_acting_officer_terms'),
    ('trigger', 'public', 'member_chapter_memberships', 'close_acting_officer_terms'),
    ('trigger', 'public', 'member_role_chapters', 'close_acting_officer_terms'),
    ('trigger', 'public', 'organization_memberships', 'close_acting_officer_terms')
  );
  get diagnostics affected = row_count;
  if affected <> 7 then
    raise exception 'unexpected trigger review rows' using errcode = '55000';
  end if;
  update private.account_lifecycle_trigger_review r set definition_hash = s.definition_hash
  from private.account_lifecycle_trigger_surface() s
  where (r.kind, r.schema_name, r.table_name, r.object_name) = (s.kind, s.schema_name, s.table_name, s.object_name)
    and (s.kind, s.schema_name, s.table_name, s.object_name) in (
      ('function', 'private', '', 'actor_has_chapter_staff_role(p_actor uuid, p_chapter text)'),
      ('function', 'private', '', 'actor_role_covers_member(p_actor uuid, p_chapter text, p_role text, p_target uuid, p_grievance boolean)'),
      ('function', 'private', '', 'automation_v3_actor_is_author(p_actor uuid, p_org uuid)'),
      ('function', 'private', '', 'channel_member_can_read_space(p_user_id uuid, p_space_id uuid)'),
      ('function', 'private', '', 'chapter_office_role_present(p_chapter text, p_capability text)'),
      ('function', 'private', '', 'chapter_officer_can_for_scope(p_chapter text, p_capability text, p_unit uuid, p_committee uuid)'),
      ('function', 'private', '', 'chapter_officer_can(p_chapter text, p_capability text)'),
      ('function', 'private', '', 'chapter_role_scope_expired(p_user uuid, p_chapter text, p_role text)'),
      ('function', 'private', '', 'chapter_staff_roles(p_user_id uuid, p_chapter_id text)'),
      ('function', 'private', '', 'member_access_actor_role(p_organization_id uuid, p_actor uuid)'),
      ('function', 'private', '', 'member_has_chapter_role(p_chapter_id text, p_roles text[])'),
      ('function', 'private', '', 'member_has_chapter_staff_grant(p_chapter_id text, p_roles text[])'),
      ('function', 'private', '', 'organization_steward_unassigned(p_actor uuid, p_chapter text)'),
      ('function', 'private', '', 'steward_assignment_scopes(p_actor uuid, p_chapter text)'),
      ('function', 'private', '', 'unit_staff_capability_allows(p_chapter text, p_unit uuid, p_capability text)'),
      ('function', 'public', '', 'convert_chapter_task_to_template(p_task_id uuid, p_template_key text, p_fields jsonb)'),
      ('function', 'public', '', 'get_my_mobile_staff_scope()'),
      ('function', 'public', '', 'member_has_role(p_roles text[])'),
      ('function', 'public', '', 'staff_can_see_user(p_target uuid, p_role text)')
    );
  get diagnostics affected = row_count;
  if affected <> 19 then
    raise exception 'unexpected trigger review rows' using errcode = '55000';
  end if;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the rollback' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;

-- Member file openings leave an entry.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

-- The former checks, or this file's own, which its undo leaves standing where
-- entries of the new kinds exist. Anybody else's words stop the file.
do $predecessor$
declare
  pin record;
begin
  for pin in select * from (values
    ('member_access_events_action_check', array['00140eb010cd42fadb6061cd78b3ee2c', 'cc90fe0b8a7a8ceba84160892f98abe4']),
    ('member_access_events_entity_type_check', array['4c76bcc97c402610458deb8b5b440eb1', 'd76bf01283d05b0ead40193025dd0364']),
    ('member_access_events_actor_role_bounded', array['dfdde2026619e24b357d10f4005ef53c', '705b26ccbd1f7d046983a02e205ec7eb'])
  ) as pins(name, digests) loop
    if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(con.oid)) = any (pin.digests) from pg_catalog.pg_constraint con
        where con.conrelid = 'public.member_access_events'::regclass and con.conname = pin.name) is not true then
      raise exception 'unreviewed constraint: %', pin.name using errcode = '55000';
    end if;
  end loop;
end;
$predecessor$;

alter table public.member_access_events
  drop constraint member_access_events_action_check,
  drop constraint member_access_events_entity_type_check,
  drop constraint member_access_events_actor_role_bounded,
  add constraint member_access_events_action_check check (action in (
    'viewed_profile', 'viewed_case', 'updated_profile', 'updated_case', 'granted_role', 'revoked_role',
    'viewed_form', 'opened_case_file', 'opened_form_file', 'opened_pay_proof_file')),
  add constraint member_access_events_entity_type_check check (entity_type in (
    'member', 'case', 'role_grant', 'form', 'case_file', 'form_file', 'pay_proof_file')),
  add constraint member_access_events_actor_role_bounded check (
    actor_role in ('steward', 'coordinator', 'advisor', 'admin', 'vp', 'member'));

create function public.record_member_file_opening(p_kind text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  subject uuid;
  org uuid;
  assigned uuid;
  role text;
  opened_action text;
  saved uuid;
begin
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  -- A restricted PIN session is asked to step up, as by the file itself.
  if private.member_pin_session_restricted() then
    raise exception 'step-up required' using errcode = '42501';
  end if;

  if p_kind = 'case_file' then
    opened_action := 'opened_case_file';
    select c.user_id, coalesce(c.organization_id, private.item_union(c.user_id, null, c.created_at)), c.steward_user_id
      into subject, org, assigned
    from public.member_case_files f join public.member_cases c on c.id = f.case_id
    where f.id = p_id and private.can_read_member_case_object(f.bucket_id, f.object_name);
  elsif p_kind = 'form_file' then
    opened_action := 'opened_form_file';
    -- A shared draft goes by the union recorded with the share.
    select f.user_id, coalesce(
        case when f.organization_id is null then (select share.organization_id from private.member_draft_steward_shares share
          where share.form_id = f.id and share.steward_id = caller and private.member_draft_shared_to_caller(f)) end,
        private.item_union(f.user_id, f.organization_id, coalesce(f.submitted_at, f.created_at)))
      into subject, org
    from public.member_form_files ff join public.member_forms f on f.id = ff.form_id
    where ff.id = p_id and private.can_read_member_form_object(ff.bucket_id, ff.object_name);
  elsif p_kind = 'pay_proof_file' then
    opened_action := 'opened_pay_proof_file';
    select e.user_id, e.organization_id into subject, org
    from public.member_evidence_log_files f
    join public.member_evidence_log_entries e on e.id = f.entry_id and e.organization_id = f.organization_id
    where f.id = p_id and private.can_read_member_evidence_log_object(f.bucket_id, f.object_name);
  elsif p_kind = 'form' then
    opened_action := 'viewed_form';
    -- A Steward reads by the same rule that names the union here. A co-signer
    -- of an unsent form does not: with no union recorded they are told one only
    -- where its member has a single one.
    select f.user_id, coalesce(
        case when f.organization_id is null then (select share.organization_id from private.member_draft_steward_shares share
          where share.form_id = f.id and share.steward_id = caller and private.member_draft_shared_to_caller(f)) end,
        case when f.organization_id is not null
            or not public.caller_is_accepted_cosigner(f.id)
            or (f.status not in ('draft', 'returned') and private.steward_reads_form(f.id))
            or (select pg_catalog.count(*) from public.organization_memberships membership where membership.user_id = f.user_id) = 1
          then private.item_union(f.user_id, f.organization_id, coalesce(f.submitted_at, f.created_at)) end)
      into subject, org
    from public.member_forms f
    where f.id = p_id
      and (f.user_id = caller
        or (f.status <> 'archived' and private.member_form_scope_and_identity_allowed(f)
          and (
            -- member_forms_select: every chapter of the open union where the
            -- caller is a Steward, not only the chapter they have open.
            (f.status in ('submitted', 'in_review')
              and f.user_id in (select private.steward_item_member_ids())
              and (f.organization_id is null or f.organization_id = private.current_member_organization())
              and (f.user_id in (select private.members_of_open_union_only())
                or private.item_in_open_union(f.user_id, f.organization_id, coalesce(f.submitted_at, f.created_at))))
            or private.member_draft_shared_to_caller(f)
            or (f.template_key = 'alliance_grievance' and public.caller_is_accepted_cosigner(f.id))
            -- An approved form leaves the row rule; its official copy has its own.
            or (f.status = 'approved' and public.can_access_form_filing(f.id)))));
  else
    raise exception 'invalid kind' using errcode = '22023';
  end if;
  -- One answer for what does not exist and for what the caller may not read.
  if subject is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if subject = caller then
    return pg_catalog.jsonb_build_object('ok', true, 'recorded', false);
  end if;
  -- #14734: a shared demo persona's openings stay in the visit.
  if private.is_shared_demo_persona_user(caller) then
    return pg_catalog.jsonb_build_object('ok', true, 'recorded', false, 'practice', true);
  end if;

  -- Never a guess, and never the reader's own union: an entry tells a union
  -- about its member and cannot be corrected later. Where nothing says which
  -- union an item belongs to, nothing is written and nothing opens.
  if org is null then
    raise exception 'no union to record this opening in' using errcode = '55000';
  end if;
  -- The role in the member's union. An office the reader holds only in another
  -- union is never named: an entry cannot be corrected later.
  role := coalesce(private.member_access_actor_role(org, caller),
    case when assigned = caller then 'steward' end,
    'member');
  -- Everything up to here, and a repeat, is answered without the case lock:
  -- only an entry that is due waits for it, as every write to this table must.
  -- It lets one writer in at a time, and the second look comes after it, so two
  -- openings at the same moment are one entry as well.
  for look in 1..2 loop
    select e.id into saved
    from public.member_access_events e
    where e.organization_id = org and e.subject_user_id = subject and e.actor_user_id = caller
      and e.action = opened_action and e.entity_id = p_id::text
      and e.occurred_at > pg_catalog.now() - interval '10 minutes'
    order by e.occurred_at desc
    limit 1;
    exit when saved is not null or look = 2;
    perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  end loop;
  if saved is null then
    insert into public.member_access_events (
      organization_id, subject_user_id, actor_user_id, actor_role, action, entity_type, entity_id
    ) values (org, subject, caller, role, opened_action, p_kind, p_id::text)
    returning id into saved;
    -- The audit writer accepts only the session's own union.
    if org = private.current_mobile_staff_organization() then
      perform private.mi1_write_tenant_audit(org, 'member_access_recorded', pg_catalog.jsonb_build_object(
        'organizationId', org,
        'userId', subject,
        'action', opened_action,
        'entityType', p_kind,
        'entityId', p_id::text
      ));
    end if;
  end if;
  return pg_catalog.jsonb_build_object('ok', true, 'recorded', true, 'id', saved);
end;
$function$;

revoke all on function public.record_member_file_opening(text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.record_member_file_opening(text, uuid) to authenticated;
comment on function public.record_member_file_opening(text, uuid) is
  '#15959: asked before a member''s file is fetched or a handed-in form is shown. Answers only somebody who may read it and writes the entry of the member''s access history (case_file, form_file, pay_proof_file, form); none for the member''s own opening or a shared demo persona. Repeats within ten minutes are one entry.';

notify pgrst, 'reload schema';
commit;

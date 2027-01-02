-- #14682. project decision, picks 1A/2A/3A. A term adds authority to
-- the acting member, never a login, permanent role or case assignment.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

create table private.acting_officer_terms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  chapter_id text not null,
  role text not null check (role in ('vp','coordinator')),
  officer_id uuid references auth.users(id) on delete set null,
  user_id uuid references auth.users(id) on delete set null,
  unit_id uuid,
  committee_id uuid,
  zone text not null,
  starts_on date not null,
  through_on date not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  named_by uuid references auth.users(id) on delete set null,
  named_at timestamptz not null default statement_timestamp(),
  ended_at timestamptz,
  ended_by uuid references auth.users(id) on delete set null,
  end_reason text,
  check (officer_id <> user_id and starts_at < ends_at and starts_on <= through_on),
  check (num_nonnulls(unit_id,committee_id) <= 1 and (role='coordinator' or (unit_id is null and committee_id is null))),
  foreign key (organization_id,chapter_id) references public.chapters(organization_id,id) on update cascade on delete cascade
);
alter table private.acting_officer_terms enable row level security;
alter table private.acting_officer_terms force row level security;
revoke all on private.acting_officer_terms from public, anon, authenticated, service_role;
create index acting_officer_grantee on private.acting_officer_terms(user_id,chapter_id,role,ends_at) where ended_at is null;
create index acting_officer_source on private.acting_officer_terms(officer_id,chapter_id,role,ends_at) where ended_at is null;
create index acting_officer_chapter on private.acting_officer_terms(organization_id,chapter_id,ends_at);

-- The stored pair of effective instants is the audit record. Read each
-- event only after its boundary; cancellation before start earns no start.
-- No expiry worker, clock tick, or subsequent sign-in is needed.
create view private.acting_officer_audit as
select t.id term_id, t.organization_id, t.chapter_id, t.user_id, t.officer_id,
       t.role, e.event, e.effective_at, e.actor, e.reason
from private.acting_officer_terms t
cross join lateral (values
  ('start', t.starts_at, t.named_by, 'appointment'),
  (case when t.ended_at <= t.starts_at then 'cancel' else 'end' end,
   coalesce(t.ended_at,t.ends_at), t.ended_by, coalesce(t.end_reason,'expired'))
) e(event,effective_at,actor,reason)
where e.effective_at <= statement_timestamp()
  and (e.event <> 'start' or t.ended_at is null or t.ended_at > t.starts_at);
revoke all on private.acting_officer_audit from public, anon, authenticated, service_role;

-- Never project through another term. Check both memberships and the
-- original exact grant on every read. No scope row means chapter-wide.
create view private.acting_officer_sources as
select r.user_id officer_id, r.role, r.chapter_id, c.organization_id,
       s.unit_id, s.committee_id, coalesce(u.name, k.name) scope_name,
       private.group_time_zone(c.organization_id,c.id,s.unit_id) zone,
       pg_catalog.md5(pg_catalog.jsonb_build_array(r.granted_at at time zone 'UTC',
         s.unit_id,s.committee_id,private.group_time_zone(c.organization_id,c.id,s.unit_id))::text) version
from public.member_role_chapters r
join public.chapters c on c.id=r.chapter_id
join public.organizations o on o.id=c.organization_id and o.status='active'
left join private.chapter_role_scopes s on s.user_id=r.user_id and s.chapter_id=r.chapter_id and s.role=r.role
left join private.chapter_units u on u.id=s.unit_id and u.chapter_id=c.id
left join private.chapter_committees k on k.id=s.committee_id and k.chapter_id=c.id
where r.role in ('coordinator','vp')
  and private.member_offboarding_live_member(c.organization_id,c.id,r.user_id);

create view private.active_acting_officers as
select t.*
from private.acting_officer_terms t
join private.acting_officer_sources s using(organization_id,chapter_id,officer_id,role)
where t.ended_at is null and t.starts_at <= statement_timestamp() and statement_timestamp() < t.ends_at
  and s.unit_id is not distinct from t.unit_id and s.committee_id is not distinct from t.committee_id
  and private.member_offboarding_live_member(t.organization_id,t.chapter_id,t.user_id)
  and not exists(select 1 from public.member_role_chapters r
    where r.chapter_id=t.chapter_id and r.user_id=t.user_id and r.role=t.role);

create view private.effective_chapter_roles as
select user_id, role, chapter_id, granted_at, granted_by from public.member_role_chapters
union all
select user_id, role, chapter_id, starts_at, named_by from private.active_acting_officers;

create view private.effective_chapter_scopes as
select user_id,chapter_id,role,unit_id,committee_id,legacy_chapter_coverage from private.chapter_role_scopes
union all
select user_id,chapter_id,role,unit_id,committee_id,false from private.active_acting_officers
where unit_id is not null or committee_id is not null;

revoke all on private.acting_officer_sources, private.active_acting_officers,
  private.effective_chapter_roles, private.effective_chapter_scopes from public, anon, authenticated, service_role;

-- Loss or replacement of either side ends coverage for good. A later
-- rejoin, re-grant or scope change must not resurrect an old appointment.
create function private.close_acting_officer_terms()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare
  affected uuid;
  chapter text;
  org uuid;
  affected_role text;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if tg_table_name='organization_memberships' then
    if tg_op='UPDATE' and new.status=old.status and new.user_id=old.user_id and new.organization_id=old.organization_id then return null; end if;
    affected := old.user_id;
    org := old.organization_id;
  elsif tg_table_name='member_chapter_memberships' then
    if tg_op='UPDATE' and new.status=old.status and new.user_id=old.user_id and new.chapter_id=old.chapter_id then return null; end if;
    affected := old.user_id;
    chapter := old.chapter_id;
  elsif tg_op='INSERT' then
    affected := new.user_id;
    chapter := new.chapter_id;
    affected_role := new.role;
  else
    affected := old.user_id;
    chapter := old.chapter_id;
    affected_role := old.role;
  end if;
  update private.acting_officer_terms t
    set ended_at=statement_timestamp(), ended_by=auth.uid(), end_reason='membership_or_role_changed'
    where t.ended_at is null and t.ends_at>statement_timestamp()
      and affected in (t.user_id,t.officer_id)
      and (chapter is null or chapter=t.chapter_id) and (org is null or org=t.organization_id)
      and (affected_role is null or affected_role=t.role);
  return null;
end;
$function$;
revoke all on function private.close_acting_officer_terms() from public, anon, authenticated, service_role;
create trigger close_acting_officer_terms after insert or update of user_id,role,chapter_id or delete
  on public.member_role_chapters for each row execute function private.close_acting_officer_terms();
create trigger close_acting_officer_terms after insert or update or delete
  on private.chapter_role_scopes for each row execute function private.close_acting_officer_terms();
create trigger close_acting_officer_terms after update of status,user_id,chapter_id or delete
  on public.member_chapter_memberships for each row execute function private.close_acting_officer_terms();
create trigger close_acting_officer_terms after update of status,user_id,organization_id or delete
  on public.organization_memberships for each row execute function private.close_acting_officer_terms();

create function private.acting_officer_context(p_chapter_id text, p_manage boolean)
returns uuid language plpgsql stable security definer set search_path = '' as $function$
declare
  org uuid := private.current_member_organization();
begin
  perform private.require_member_session();
  perform private.member_pin_require_full_session();
  if auth.uid() is null or auth.jwt()->>'role' is distinct from 'authenticated'
     or org is null or p_manage is null or private.mfa_satisfied() is not true
     or not exists (select 1 from public.chapters c where c.id=p_chapter_id and c.organization_id=org)
     or (case when p_manage then
        private.has_organization_role(org,array['admin']) or
          (p_chapter_id=private.current_member_chapter() and private.member_has_chapter_role(p_chapter_id,array['admin']))
       else p_chapter_id=private.current_member_chapter()
         and private.member_offboarding_live_member(org,p_chapter_id,auth.uid()) end) is not true then
    raise exception 'chapter access required' using errcode='42501';
  end if;
  return org;
end;
$function$;
revoke all on function private.acting_officer_context(text,boolean) from public, anon, authenticated, service_role;

create function public.list_acting_officers(p_chapter_id text, p_manage boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  org uuid;
begin
  if auth.uid() is null or auth.jwt()->>'role' is distinct from 'authenticated' then
    raise exception 'sign in required' using errcode='42501';
  end if;
  perform private.lock_case_graph_read();
  if private.mfa_satisfied() is not true then
    raise exception 'sign in required' using errcode='42501';
  end if;
  org := private.acting_officer_context(p_chapter_id,p_manage);
  return pg_catalog.jsonb_build_object(
    'chapterId',p_chapter_id,
    'officers',case when p_manage then coalesce((
      select jsonb_agg(jsonb_build_object('id',s.officer_id,'name',p.full_name,
        'role',s.role,'scope',s.scope_name,'version',s.version,'zone',s.zone,
        'today',(statement_timestamp() at time zone s.zone)::date)
        order by s.role,p.full_name,s.officer_id)
      from private.acting_officer_sources s join public.member_profiles p on p.id=s.officer_id
      where s.organization_id=org and s.chapter_id=p_chapter_id
    ),'[]'::jsonb) else '[]'::jsonb end,
    'terms',coalesce((
      select jsonb_agg(jsonb_build_object('name',p.full_name,'role',t.role,
        'from',t.starts_on,'through',t.through_on,'zone',t.zone,'until',t.ends_at,
        'active',t.starts_at<=statement_timestamp())
        || case when p_manage then jsonb_build_object('id',t.id,'officer',inc.full_name)
                else '{}'::jsonb end order by t.starts_at,t.id)
      from private.acting_officer_terms t
      join public.member_profiles p on p.id=t.user_id
      join public.member_profiles inc on inc.id=t.officer_id
      where t.organization_id=org and t.chapter_id=p_chapter_id and t.ended_at is null
        and t.ends_at>statement_timestamp()
        and (p_manage or exists(select 1 from private.active_acting_officers a where a.id=t.id))
    ),'[]'::jsonb));
end;
$function$;
revoke all on function public.list_acting_officers(text,boolean) from public, anon, authenticated, service_role;
grant execute on function public.list_acting_officers(text,boolean) to authenticated;

create function public.name_acting_officer(p_chapter_id text,p_officer_id uuid,p_user_id uuid,
    p_role text,p_version text,p_start date,p_through date)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  org uuid;
  src private.acting_officer_sources%rowtype;
  first_at timestamptz;
  last_at timestamptz;
  term uuid;
begin
  if auth.uid() is null or auth.jwt()->>'role' is distinct from 'authenticated' then
    raise exception 'sign in required' using errcode='42501';
  end if;
  perform private.lock_case_graph(array[auth.uid(),p_officer_id,p_user_id],array[]::uuid[]);
  if private.mfa_satisfied() is not true then
    raise exception 'sign in required' using errcode='42501';
  end if;
  org := private.acting_officer_context(p_chapter_id,true);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:'||org::text,509));
  perform private.acting_officer_context(p_chapter_id,true);
  select * into src from private.acting_officer_sources s where s.organization_id=org
    and s.chapter_id=p_chapter_id and s.officer_id=p_officer_id and s.role=p_role;
  if not found or src.version is distinct from p_version then
    raise exception 'officer changed' using errcode='22023',hint='officer-changed';
  end if;
  if p_user_id in (auth.uid(),p_officer_id) or
      not private.member_offboarding_live_member(org,p_chapter_id,p_user_id) then
    raise exception 'another active member required' using errcode='22023',hint='other-member';
  end if;
  if exists(select 1 from public.member_role_chapters r where r.user_id=p_user_id
            and r.role=p_role and r.chapter_id=p_chapter_id)
     or exists(select 1 from public.organization_role_grants g where g.user_id=p_user_id
            and g.role=p_role and g.organization_id=org) then
    raise exception 'member already holds role' using errcode='22023',hint='already-held';
  end if;
  if p_start is null or p_through is null or not isfinite(p_start) or not isfinite(p_through)
      or p_start < (statement_timestamp() at time zone src.zone)::date
      or p_start > p_through or p_through > date '9999-12-31' then
    raise exception 'invalid dates' using errcode='22023',hint='invalid-dates';
  end if;
  first_at := greatest(clock_timestamp(), p_start::timestamp at time zone src.zone);
  last_at := (p_through+1)::timestamp at time zone src.zone;
  if first_at >= last_at then
    raise exception 'invalid dates' using errcode='22023',hint='invalid-dates';
  end if;

  select id into term from private.acting_officer_terms t
  where t.chapter_id=p_chapter_id and t.organization_id=org and t.role=p_role
    and t.user_id=p_user_id and t.officer_id=p_officer_id and t.named_by=auth.uid()
    and t.starts_on=p_start and t.through_on=p_through and t.ended_at is null;
  if found then return jsonb_build_object('id',term); end if;
  if exists(select 1 from private.acting_officer_terms t
      where t.chapter_id=p_chapter_id and t.role=p_role and t.ended_at is null
        and (t.user_id=p_user_id or t.officer_id=p_officer_id)
        and t.starts_at<last_at and first_at<t.ends_at) then
    raise exception 'overlapping term' using errcode='22023',hint='overlap';
  end if;
  insert into private.acting_officer_terms(organization_id,chapter_id,role,officer_id,user_id,
      unit_id,committee_id,zone,starts_on,through_on,starts_at,ends_at,named_by)
    values(org,p_chapter_id,p_role,p_officer_id,p_user_id,src.unit_id,src.committee_id,
      src.zone,p_start,p_through,first_at,last_at,auth.uid()) returning id into term;
  return jsonb_build_object('id',term);
end;
$function$;
revoke all on function public.name_acting_officer(text,uuid,uuid,text,text,date,date) from public, anon, authenticated, service_role;
grant execute on function public.name_acting_officer(text,uuid,uuid,text,text,date,date) to authenticated;

create function public.end_acting_officer(p_chapter_id text,p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare org uuid;
begin
  if auth.uid() is null or auth.jwt()->>'role' is distinct from 'authenticated' then
    raise exception 'sign in required' using errcode='42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if private.mfa_satisfied() is not true then
    raise exception 'sign in required' using errcode='42501';
  end if;
  org := private.acting_officer_context(p_chapter_id,true);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:'||org::text,509));
  perform private.acting_officer_context(p_chapter_id,true);
  update private.acting_officer_terms set ended_at=clock_timestamp(),ended_by=auth.uid(),end_reason='admin'
    where id=p_id and chapter_id=p_chapter_id and organization_id=org
      and ended_at is null and ends_at>clock_timestamp();
  if not found then
    raise exception 'appointment changed' using errcode='22023',hint='officer-changed';
  end if;
  return jsonb_build_object('id',p_id);
end;
$function$;
revoke all on function public.end_acting_officer(text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.end_acting_officer(text,uuid) to authenticated;

create trigger a00_case_graph_lock before insert or update or delete on private.acting_officer_terms
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.acting_officer_terms
for each row execute function private.lock_case_graph_row_keys('{ended_by},{named_by},{officer_id},{user_id}', '');

insert into private.account_lifecycle_manifest
  (schema_name,table_name,user_column,delete_disposition,export_disposition,export_inventory_basis,exclusion_reason,note)
select 'private','acting_officer_terms',col,'pseudonymize','excluded_with_reason','auth_user_fk',
  'Chapter office and administrative audit history, not personal case assignments or message content.',
  'On account deletion the identity is removed and the chapter keeps the dated term.'
from unnest(array['officer_id','user_id','named_by','ended_by']) col;

-- Redirect only these installed authorization reads. Permanent role writes,
-- removals, invitations, recovery, assignments and grants still inspect the
-- real grant tables. Pin each predecessor so this cannot silently rewrite
-- a new reader or a changed writer.
do $acting$
declare
  entry record;
  target regprocedure;
begin
  for entry in select * from (values
    ('private.account_lifecycle_staff_can_see_chapter(text,text)','2a652c3b5304b81729e35779e83a8fc6'),
    ('private.actor_has_chapter_staff_role(uuid,text)','c6204a34b91ea55aee18602aea283473'),
    ('private.actor_role_covers_member(uuid,text,text,uuid,boolean)','412f37cf10446e0227a520ff742b65a4'),
    ('private.automation_route_effect(uuid)','bb1b058ae5f03c5d00f9141a735940ba'),
    ('private.automation_v2_case_visible(uuid,uuid,uuid)','7ff406de1f7cfeae890949ddad788e62'),
    ('private.automation_v3_actor_is_author(uuid,uuid)','9116540d84853b2d8582400a4bc7a3e9'),
    ('private.automation_v3_appointment_supervisor(uuid,uuid,text)','965b10ce7dd12768ed7c58f7d7657b75'),
    ('private.automation_v3_source_visible(uuid,uuid,text,text)','d768c45c04633b4b3214e893abcd05e1'),
    ('private.caller_unit_limited_in_chapter(text)','7f920700ba024357e3c95aae63cff062'),
    ('private.can_read_restricted_case(uuid,uuid)','df9049a161ef8a564e21a188dbb02a61'),
    ('private.case_note_mention_role_covers_member(uuid,text,text,uuid,boolean)','55fadbc893003b8321d3d13a58c4baff'),
    ('private.casework_reminder_owner_can_read(uuid,uuid)','39b1ec144da3886ae0f30c1105852eaa'),
    ('private.channel_member_can_read_space(uuid,uuid)','f0f34768558c7a12d6ef44de43030ec3'),
    ('private.chapter_budget_context(uuid,text)','05fc8f346aa6a41a9be888d87839c800'),
    ('private.chapter_notice_scope_allowed(text,uuid,uuid)','4741d50dbe20fa7a23157c8e98bf09b3'),
    ('private.chapter_office_role_present(text,text)','199edfabfe9e6e6bf10700e371997e73'),
    ('private.chapter_officer_can(text,text)','766376b48d0bcbadc5d88886b5c728e3'),
    ('private.chapter_officer_can_for_scope(text,text,uuid,uuid)','a6ef15d190aaede90cd760d07c0a999a'),
    ('public.get_chapter_office_access()','445c0532f1c5d2c00ae5600e79942515'),
    ('private.chapter_role_scope_expired(uuid,text,text)','284dfa95518c043fcf974bd6d7da9b64'),
    ('private.chapter_staff_roles(uuid,text)','58b24ddea1983e7edac4549d7c1099a2'),
    ('private.cross_chapter_peer_holders(uuid,text)','549b9e1ddcd0ae1db8981332c23cff24'),
    ('private.event_checkin_staff(text)','58ed1306dd59e4f3f473663a8c60260c'),
    ('private.member_access_actor_role(uuid,uuid)','e7bcd8e9eb57c5ccd3160483e9c55137'),
    ('private.member_has_chapter_role(text,text[])','85b5bb9105f411e395a8c98008d61c92'),
    ('private.member_has_chapter_staff_grant(text,text[])','c43f245fee4d302c5785ef66b3037b45'),
    ('private.member_invitation_chapter_presided(text)','d58832984fe9d22e0453875e9e4b0719'),
    ('private.member_peer_staff_eligible(uuid,text)','7f1b78ea1ba91845b23574e271179167'),
    ('private.member_pin_ineligibility(uuid)','53ff9e3ddbf4689a3a77e559e94c4de3'),
    ('private.member_request_recipients(text,uuid,text)','32dba880531e89eee0eaa0375451b663'),
    ('private.organization_analytics_readable_cases(uuid,timestamp with time zone,timestamp with time zone)','d4d56fdccb4838dc05c4e77abe987622'),
    ('private.organization_coordination_document_allows(uuid)','be987c14a53cb2821408894e072b5d2e'),
    ('private.organization_steward_unassigned(uuid,text)','2c759c754d9d250fc2910144c19e85e5'),
    ('private.remind_here_staff_reads_space(uuid,uuid)','338aaa1dd5a7e39eb9479b21c2faea60'),
    ('private.staff_visible_chapter_scope(text)','e90c05052046b2c64fe37b17d448bb7f'),
    ('private.staff_visible_member_ids(text)','61590bc0e0005d4c9c78d81c5af702c5'),
    ('private.steward_assignment_scopes(uuid,text)','16116e019f11f06c3fb190a6aaaa2d7d'),
    ('private.unit_staff_capability_allows(text,uuid,text)','95458f2d79e0434a8983015f4b33586a'),
    ('private.unit_staff_member_capability_allows(text,uuid,text)','e61133614b1622efec68befda9b83834'),
    ('private.workload_rebalancing(text)','e4b1b633c9ba55a9b7fa5a5287c85f3b'),
    ('public.civic_my_orgs()','2ec551b2319134e8e626a57423ba315c'),
    ('public.convert_chapter_task_to_template(uuid,text,jsonb)','c8fcf606394c3d8c593dd657bfe7b210'),
    ('public.create_chapter_task_from_template(text,text,text,jsonb)','03e34ea2eadbfb7fce1fb90eed35597c'),
    ('public.get_chapter_budget_access(uuid,text,integer)','adb6e1eea215a9c1a1de99017791e6a9'),
    ('public.get_my_chapter_memberships()','cd201dee9d85619aa7425fd5dd34fbe3'),
    ('public.get_my_mobile_staff_scope()','85d64678e906f8f100d26e716301a48f'),
    ('public.get_organization_analytics_workspace()','07a813c402601d92f59b2c24b7d6246d'),
    ('public.get_staff_mfa_standing()','334c8449c773af10543612bdc7e2fb3a'),
    ('public.list_case_note_mention_candidates(uuid)','634fb854f1b7762e8c12bf98e6487240'),
    ('public.list_contract_clause_grievance_counts()','1943a0d1c8f2ced56ae35c8236f69c25'),
    ('public.member_has_role(text[])','7739df09ee14ee4c67ec8da2ee67152b'),
    ('public.offboard_member(uuid,jsonb,text)','86d500cf0433acceac9a7077b4eeb79f'),
    ('public.record_member_access_event(uuid,uuid,text,text,text)','c3fc27418711c60294c5d6852c8648cf'),
    ('public.staff_can_see_user(uuid,text)','d256115e71fd0df958e186d55973db14'),
    ('public.submit_member_request(text,text,text,text,text)','b4fcd14ca8ecb9f1be5b8550080474a0'),
    ('public.switch_my_chapter(text)','531de99d5694b1818516970e610fef21'),
    ('public.update_chapter_task_template_details(uuid,jsonb,text,boolean)','a7bdaa397407d88eca6d9d3c4f2da081')
  ) as reviewed(signature,source_hash)
  loop
    target := pg_catalog.to_regprocedure(entry.signature);
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid=target)
        is distinct from entry.source_hash then
      raise exception 'unreviewed officer reader: %',entry.signature;
    end if;
  end loop;
end;
$acting$;

CREATE OR REPLACE FUNCTION private.account_lifecycle_staff_can_see_chapter(p_target_chapter text, p_role text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$

  select case
    when (select auth.uid()) is null or p_target_chapter is null or p_role is null then false
    when not (select private.mfa_satisfied()) then false
    else exists (
      select 1
      from public.chapters target_chapter
      where target_chapter.id = p_target_chapter
        and (
          (
            target_chapter.organization_id is not null
            and target_chapter.organization_id = (select private.current_member_organization())
            and (
              private.has_organization_role(target_chapter.organization_id, array[p_role])
              or private.member_has_chapter_role(target_chapter.id, array[p_role])
            )
          )
          or (
            target_chapter.organization_id is null
            and (select private.current_member_organization()) is null
            and exists (
              select 1
              from public.member_profiles caller_profile
              left join public.chapters caller_chapter
                on caller_chapter.id = caller_profile.chapter_id
              where caller_profile.id = (select auth.uid())
                and (caller_chapter.id is null or caller_chapter.organization_id is null)
            )
            and (
              not (select private.staff_mfa_required())
              or (select private.has_second_factor((select auth.uid())))
            )
            and exists (
              select 1
              from public.member_roles r
              where r.user_id = (select auth.uid())
                and r.role = p_role
                and (
                  r.chapter_id is null
                  or exists (
                    select 1
                    from private.effective_chapter_roles rc
                    join public.member_chapter_memberships m
                      on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id
                    join public.chapters mapped on mapped.id = rc.chapter_id
                    where rc.user_id = r.user_id
                      and rc.role = r.role
                      and rc.chapter_id = p_target_chapter
                      and mapped.organization_id is null
                      and m.status = 'active'
                  )
                )
            )
          )
        )
    )
  end;
$function$;

CREATE OR REPLACE FUNCTION private.actor_has_chapter_staff_role(p_actor uuid, p_chapter text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select exists (
    select 1
    from public.chapters c
    where c.id = p_chapter
      and (
        (
          c.organization_id is not null
          and exists (
            select 1
            from public.organizations o
            where o.id = c.organization_id
              and o.status = 'active'
          )
          and exists (
            select 1
            from public.organization_memberships om
            where om.organization_id = c.organization_id
              and om.user_id = p_actor
              and om.status = 'active'
          )
          and (
            exists (
              select 1 from public.organization_role_grants g
              where g.organization_id = c.organization_id
                and g.user_id = p_actor
                and g.role = any(array['steward','coordinator','advisor','admin','vp'])
            )
            or exists (
              select 1
              from private.effective_chapter_roles rc
              join public.member_chapter_memberships cm
                on cm.user_id = rc.user_id
               and cm.chapter_id = rc.chapter_id
               and cm.status = 'active'
              where rc.user_id = p_actor
                and rc.chapter_id = c.id
                and rc.role = any(array['steward','coordinator','advisor','admin','vp'])
            )
          )
          and (
            not private.staff_mfa_required(c.organization_id)
            or private.has_second_factor(p_actor)
          )
        )
        or (
          c.organization_id is null
          and exists (
            select 1
            from public.member_profiles actor_profile
            left join public.chapters actor_chapter
              on actor_chapter.id = actor_profile.chapter_id
            where actor_profile.id = p_actor
              and (actor_chapter.id is null or actor_chapter.organization_id is null)
          )
          and exists (
            select 1
            from public.member_roles r
            where r.user_id = p_actor
              and r.role = any(array['steward','coordinator','advisor','admin','vp'])
              and (r.chapter_id is null or r.chapter_id = c.id)
          )
          and (
            not private.staff_mfa_required()
            or private.has_second_factor(p_actor)
          )
        )
      )
  )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.actor_role_covers_member(p_actor uuid, p_chapter text, p_role text, p_target uuid, p_grievance boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select exists(select 1 from public.chapters c
    join public.organizations organization on organization.id=c.organization_id and organization.status='active'
    join public.organization_memberships actor_org on actor_org.organization_id=c.organization_id and actor_org.user_id=p_actor and actor_org.status='active'
    left join public.organization_memberships target_org on target_org.organization_id=c.organization_id and target_org.user_id=p_target and target_org.status='active'
    left join public.member_chapter_memberships target on target.chapter_id=c.id and target.user_id=p_target and target.status='active'
    where c.id=p_chapter
      and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor(p_actor))
      and (p_target is null or (target_org.user_id is not null and target.user_id is not null)) and (
      exists(select 1 from public.organization_role_grants r where r.organization_id=c.organization_id and r.user_id=p_actor and r.role=p_role and (p_role<>'steward' or private.organization_steward_scope_allows(p_actor,c.id,p_target)))
      or exists(select 1 from private.effective_chapter_roles r
        join public.member_chapter_memberships actor on actor.user_id=r.user_id and actor.chapter_id=r.chapter_id and actor.status='active'
        left join (select * from private.steward_assignment_scopes(p_actor,null) where not legacy_chapter_coverage) scope on scope.user_id=r.user_id and scope.chapter_id=r.chapter_id and scope.role=r.role
        where r.user_id=p_actor and r.chapter_id=c.id and r.role=p_role and (
          scope.user_id is null
          or private.chapter_unit_has_member(scope.unit_id,c.id,p_target)
          or exists(select 1 from private.chapter_committees committee
            join private.chapter_committee_members m on m.committee_id=committee.id and m.chapter_id=committee.chapter_id
            where committee.id=scope.committee_id and committee.chapter_id=c.id and m.user_id=p_target
              and committee.starts_on<=private.chapter_local_day(committee.chapter_id) and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id))
              and (not p_grievance or committee.grievance_access))))))
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.automation_route_effect(p_effect_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  ef public.organization_automation_effects%rowtype;
  def public.organization_automation_definitions%rowtype;
  rule public.organization_automation_routing_rules%rowtype;
  routed_case uuid;
  recipient uuid;
  sent integer := 0;
begin
  select e.* into ef
  from public.organization_automation_effects e
  where e.id = p_effect_id and e.status = 'created' and e.action_kind = 'create_standard_task';
  if ef.id is null
     or not private.organization_feature_enabled(ef.organization_id, 'features.automation.alert_routing') then
    return 0;
  end if;
  select d.* into def
  from public.organization_automation_definitions d
  where d.id = ef.definition_id and d.organization_id = ef.organization_id;
  if def.id is null
     or def.trigger_kind not in ('overdue_task', 'case_deadline', 'unassigned_case', 'stale_member_contact') then
    return 0;
  end if;

  -- First active enabled rule: chapter rules before organization rules, then
  -- sort order and name (old lib/notifications/alert-routing.ts resolveAlertRoute).
  select r.* into rule
  from public.organization_automation_routing_rules r
  where r.organization_id = ef.organization_id
    and r.archived_at is null
    and r.enabled
    and r.event_kind = def.trigger_kind
    and (
      r.chapter_id is null
      or (
        r.chapter_id = ef.chapter_id
        and exists (
          select 1 from public.chapters ch
          where ch.id = r.chapter_id and ch.organization_id = ef.organization_id
        )
      )
    )
    and (r.match_priorities is null or ef.task_priority = any (r.match_priorities))
  order by (r.chapter_id is null), r.sort_order, pg_catalog.lower(r.name), r.id
  limit 1;
  if rule.id is null then
    return 0;
  end if;

  if ef.source_kind = 'case' then
    routed_case := ef.source_id::uuid;
  end if;

  for recipient in
    select distinct candidate.user_id
    from (
      select t.assignee_id as user_id
      from public.chapter_tasks t
      where rule.route_to = 'source_owner' and ef.source_kind = 'task' and t.id::text = ef.source_id
      union all
      select a.assignee_id
      from public.chapter_task_assignments a
      where rule.route_to = 'source_owner' and ef.source_kind = 'task' and a.task_id::text = ef.source_id
      union all
      select coalesce(c.steward_user_id, c.coordinator_user_id)
      from public.member_cases c
      where rule.route_to = 'source_owner' and c.id = routed_case
      union all
      select g.user_id
      from private.effective_chapter_roles g
      join public.member_chapter_memberships cm
        on cm.user_id = g.user_id and cm.chapter_id = g.chapter_id and cm.status = 'active'
      where g.chapter_id = ef.chapter_id
        and g.role = any (case rule.route_to
          when 'chapter_stewards' then array['steward']
          when 'chapter_admins' then array['admin', 'vp']
          when 'coordinators' then array['coordinator']
          else array[]::text[] end)
      union all
      select g.user_id
      from public.organization_role_grants g
      where g.organization_id = ef.organization_id
        and g.role = any (case rule.route_to
          when 'chapter_stewards' then array['steward']
          when 'chapter_admins' then array['admin', 'vp']
          when 'coordinators' then array['coordinator']
          else array[]::text[] end)
    ) candidate
    where candidate.user_id is not null
      and exists (
        select 1 from public.organization_memberships m
        where m.organization_id = ef.organization_id and m.user_id = candidate.user_id and m.status = 'active'
      )
      -- Only people who could already open the source are told about it.
      and private.actor_has_chapter_staff_role(candidate.user_id, ef.chapter_id)
      and (routed_case is null or private.automation_v2_case_visible(candidate.user_id, ef.organization_id, routed_case))
    order by candidate.user_id
    limit 20
  loop
    -- In-app only ('general' is outside the external delivery vocabulary),
    -- like the old routed notifications.
    perform private.notify_member(recipient, 'automation.routed', '{}'::jsonb, 'general');
    sent := sent + 1;
  end loop;
  return sent;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.automation_v2_case_visible(p_actor uuid, p_org uuid, p_case uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select 1 from public.member_cases c
 join public.member_profiles subject on subject.id=c.user_id
 join public.chapters ch on ch.id=subject.chapter_id and ch.organization_id=p_org
 where c.id=p_case and c.learning_undone_at is null and c.organization_id=p_org and private.actor_case_scope_and_identity_allowed(p_actor,c)
 and (c.user_id=p_actor or
   (c.steward_user_id=p_actor and exists(select 1 from private.effective_chapter_roles g where g.user_id=p_actor and g.chapter_id=c.chapter_id and g.role='steward')) or
   exists(select 1 from public.organization_role_grants g where g.user_id=p_actor and g.organization_id=p_org and g.role='coordinator') or
   exists(select 1 from private.effective_chapter_roles g join public.member_chapter_memberships m on m.user_id=g.user_id and m.chapter_id=g.chapter_id and m.status='active' where g.user_id=p_actor and g.chapter_id=subject.chapter_id and g.role='coordinator')));
$function$;

CREATE OR REPLACE FUNCTION private.automation_v3_actor_is_author(p_actor uuid, p_org uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_actor is not null
    and exists (
      select 1
      from public.organizations o
      join public.organization_memberships m
        on m.organization_id = o.id
       and m.user_id = p_actor
       and m.status = 'active'
      where o.id = p_org
        and o.status = 'active'
        and (not private.staff_mfa_required(o.id) or private.has_second_factor(p_actor))
        and (
          exists (
            select 1 from public.organization_role_grants g
            where g.organization_id = o.id
              and g.user_id = p_actor
              and g.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
          )
          or exists (
            select 1
            from private.effective_chapter_roles r
            join public.chapters ch on ch.id = r.chapter_id and ch.organization_id = o.id
            join public.member_chapter_memberships cm
              on cm.user_id = r.user_id and cm.chapter_id = r.chapter_id and cm.status = 'active'
            where r.user_id = p_actor
              and r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
          )
        )
    );
$function$;

CREATE OR REPLACE FUNCTION private.automation_v3_appointment_supervisor(p_actor uuid, p_org uuid, p_chapter text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_actor is not null and exists (
    select 1
    from public.member_profiles p
    join public.chapters c on c.id = p.chapter_id and c.organization_id = p_org
    where p.id = p_actor
      and (p_chapter is null or p.chapter_id = p_chapter)
      and (
        exists (
          select 1 from public.organization_role_grants g
          where g.organization_id = p_org and g.user_id = p_actor and g.role in ('coordinator', 'advisor', 'admin')
        )
        or exists (
          select 1 from private.effective_chapter_roles g
          where g.user_id = p_actor and g.chapter_id = c.id and g.role in ('coordinator', 'advisor', 'admin')
        )
      )
      and private.actor_has_chapter_staff_role(p_actor, c.id)
  );
$function$;

CREATE OR REPLACE FUNCTION private.automation_v3_source_visible(p_actor uuid, p_org uuid, p_kind text, p_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.automation_v3_actor_is_author(p_actor, p_org) and exists (
    select 1
    from (
      select t.id::text id, t.chapter_id, 'task'::text kind
      from public.chapter_tasks t where t.deleted_at is null
      union all
      select c.id::text, c.chapter_id, 'case'
      from public.member_cases c
      where c.organization_id = p_org and private.automation_v2_case_visible(p_actor, p_org, c.id)
      union all
      select d.id::text, d.chapter_id, 'casework_deadline'
      from public.casework_deadlines d
      where d.organization_id = p_org and private.automation_v2_case_visible(p_actor, p_org, d.case_id)
      union all
      select c.id::text, c.chapter_id, 'checklist'
      from public.casework_checklists c
      where c.organization_id = p_org and private.automation_v2_case_visible(p_actor, p_org, c.case_id)
      union all
      select a.id::text, a.chapter_id, 'appointment'
      from public.member_appointments a
      where exists (
        select 1 from public.organization_memberships m
        where m.organization_id = p_org and m.user_id = a.user_id and m.status = 'active'
      )
      and exists (
        select 1 from public.organization_memberships m
        where m.organization_id = p_org and m.user_id = a.steward_id and m.status = 'active'
      )
      -- Keep the V2 selected-chapter supervisor route: broadening the author
      -- class must not let organization staff without appointment supervision
      -- (for example a President) read another member's appointment context.
      and exists (select 1 from public.member_profiles p where p.id = p_actor and p.chapter_id = a.chapter_id)
      and (
        a.user_id = p_actor
        or (a.steward_id = p_actor and exists (
          select 1 from private.effective_chapter_roles g
          where g.user_id = p_actor and g.chapter_id = a.chapter_id and g.role = 'steward'
        ))
        or exists (
          select 1 from public.organization_role_grants g
          where g.organization_id = p_org and g.user_id = p_actor and g.role in ('coordinator', 'advisor', 'admin')
        )
        or exists (
          select 1 from private.effective_chapter_roles g
          where g.user_id = p_actor and g.chapter_id = a.chapter_id and g.role in ('coordinator', 'advisor', 'admin')
        )
      )
      union all
      select e.id, e.chapter_id, 'event' from public.member_events e
    ) source
    join public.chapters chapter on chapter.id = source.chapter_id and chapter.organization_id = p_org
    where source.kind = p_kind
      and source.id = p_id
      and private.actor_has_chapter_staff_role(p_actor, chapter.id)
  );
$function$;

CREATE OR REPLACE FUNCTION private.caller_unit_limited_in_chapter(p_chapter text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
      select 1 from private.effective_chapter_scopes scope
      where scope.user_id = (select auth.uid()) and scope.chapter_id = p_chapter)
    and not private.member_has_chapter_role(p_chapter, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
    and not coalesce(private.has_organization_role(
      (select chapter.organization_id from public.chapters chapter where chapter.id = p_chapter),
      array['steward', 'coordinator', 'advisor', 'admin', 'vp']), false);
$function$;

CREATE OR REPLACE FUNCTION private.can_read_restricted_case(p_organization_id uuid, p_case_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null
    and p_organization_id is not null
    and p_case_id is not null
    and private.is_organization_member(p_organization_id)
    and exists (
      select 1 from public.member_cases mc
      where mc.id = p_case_id and mc.learning_undone_at is null and mc.organization_id = p_organization_id
        and (
          private.has_organization_role(p_organization_id, array['admin', 'vp'])
          or (
            mc.steward_user_id = (select auth.uid())
            and (
              private.has_organization_role(p_organization_id, array['steward'])
              or exists (
                select 1 from private.effective_chapter_roles rc
                where rc.user_id = (select auth.uid()) and rc.chapter_id = mc.chapter_id
                  and rc.role = 'steward'
              )
            )
          )
          or private.has_organization_role(p_organization_id, array['coordinator'])
          or exists (
            select 1 from private.effective_chapter_roles rc
            where rc.user_id = (select auth.uid()) and rc.chapter_id = mc.chapter_id
              and rc.role = 'coordinator'
          )
        )
        and (
          not mc.is_restricted
          or mc.steward_user_id = (select auth.uid())
          or mc.coordinator_user_id = (select auth.uid())
          or private.has_organization_role(p_organization_id, array['admin', 'vp'])
          or exists (
            select 1 from public.casework_access_grants g
            where g.case_id = mc.id and g.organization_id = mc.organization_id
              and g.grantee_user_id = (select auth.uid()) and g.revoked_at is null
          )
        )
    )
$function$;

CREATE OR REPLACE FUNCTION private.case_note_mention_role_covers_member(p_actor uuid, p_chapter text, p_role text, p_target uuid, p_grievance boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select exists(select 1 from public.chapters c
    join public.organizations organization on organization.id=c.organization_id and organization.status='active'
    join public.organization_memberships actor_org on actor_org.organization_id=c.organization_id and actor_org.user_id=p_actor and actor_org.status='active'
    left join public.organization_memberships target_org on target_org.organization_id=c.organization_id and target_org.user_id=p_target and target_org.status='active'
    left join public.member_chapter_memberships target on target.chapter_id=c.id and target.user_id=p_target and target.status='active'
    where c.id=p_chapter
      and private.steward_reader_second_factor(p_actor, c.organization_id)
      and (p_target is null or (target_org.user_id is not null and target.user_id is not null)) and (
      exists(select 1 from public.organization_role_grants r
        where r.organization_id=c.organization_id and r.user_id=p_actor and r.role=p_role
          and (p_role<>'steward' or exists (
            -- The outer query already checked active organization and target
            -- memberships and the recipient's MFA. Check the organization
            -- steward assignment without applying the caller's MFA again.
            select 1 from private.steward_assignment_scopes(p_actor,c.id) scope
            where scope.user_id=p_actor and scope.chapter_id=c.id and scope.role='steward'
              and (scope.legacy_chapter_coverage or (p_target is not null
                and private.chapter_unit_has_member(scope.unit_id,scope.chapter_id,p_target))))
            -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
            or private.group_anchor_covers(p_actor,'steward',c.id,null)))
      or exists(select 1 from private.effective_chapter_roles r
        join public.member_chapter_memberships actor on actor.user_id=r.user_id and actor.chapter_id=r.chapter_id and actor.status='active'
        left join (select * from private.steward_assignment_scopes(p_actor,null) where not legacy_chapter_coverage) scope on scope.user_id=r.user_id and scope.chapter_id=r.chapter_id and scope.role=r.role
        where r.user_id=p_actor and r.chapter_id=c.id and r.role=p_role and (
          scope.user_id is null
          or private.chapter_unit_has_member(scope.unit_id,c.id,p_target)
          or exists(select 1 from private.chapter_committees committee
            join private.chapter_committee_members m on m.committee_id=committee.id and m.chapter_id=committee.chapter_id
            where committee.id=scope.committee_id and committee.chapter_id=c.id and m.user_id=p_target
              and committee.starts_on<=private.chapter_local_day(committee.chapter_id) and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id))
              and (not p_grievance or committee.grievance_access))))))
  );
end;
$function$;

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
              from private.active_acting_officers live
              -- The member can select another chapter without moving this case.
              where live.user_id = p_owner and live.role = 'coordinator'
                and live.chapter_id = c.chapter_id and live.organization_id = c.organization_id
                and private.actor_role_covers_member(p_owner, c.chapter_id, 'coordinator', c.user_id, true)
            )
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
                    from private.effective_chapter_roles rc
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

CREATE OR REPLACE FUNCTION private.channel_member_can_read_space(p_user_id uuid, p_space_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_user_id is not null and exists (
    select 1
    from public.chapter_spaces s
    join public.chapters c on c.id = s.chapter_id
    join public.organizations o on o.id = c.organization_id and o.status = 'active'
    join public.organization_memberships om
      on om.organization_id = c.organization_id and om.user_id = p_user_id and om.status = 'active'
    join public.member_chapter_memberships cm
      on cm.chapter_id = s.chapter_id and cm.user_id = p_user_id and cm.status = 'active'
    where s.id = p_space_id
      and s.archived_at is null
      and (
        s.visibility = 'chapter'
        or s.created_by = p_user_id
        or exists (
          select 1 from public.chapter_space_members sm
          where sm.space_id = s.id and sm.user_id = p_user_id
        )
        or (
          s.visibility = 'staff'
          and (
            exists (
              select 1 from public.organization_role_grants g
              where g.organization_id = c.organization_id and g.user_id = p_user_id
                and g.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
            )
            or exists (
              select 1 from private.effective_chapter_roles rc
              where rc.user_id = p_user_id and rc.chapter_id = s.chapter_id
                and rc.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
            )
          )
          and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor(p_user_id))
        )
      )
  );
$function$;

CREATE OR REPLACE FUNCTION private.chapter_budget_context(p_expected_org uuid, p_expected_chapter text)
 RETURNS TABLE(organization_id uuid, chapter_id text, can_read boolean, can_assign boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
  caller uuid := (select auth.uid());
begin
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied()
     or org is null or chapter is null
     or (private.staff_mfa_required(org) and not private.has_second_factor(caller))
     or org is distinct from p_expected_org or chapter is distinct from p_expected_chapter
     or not exists (select 1 from public.organizations o where o.id = org and o.status = 'active')
     or not exists (select 1 from public.chapters c where c.id = chapter and c.organization_id = org)
     or not exists (select 1 from public.organization_memberships m where m.user_id = caller and m.organization_id = org and m.status = 'active')
     or not exists (select 1 from public.member_chapter_memberships m where m.user_id = caller and m.chapter_id = chapter and m.status = 'active') then
    raise exception 'budget context required' using errcode = '42501';
  end if;
  return query select org, chapter,
    (private.chapter_finance_can(chapter,'finance_records') or exists (select 1 from private.effective_chapter_roles r where r.user_id = caller and r.chapter_id = chapter and r.role = 'vp')
     or exists (select 1 from public.member_chapter_memberships m where m.user_id = caller and m.chapter_id = chapter and m.status = 'active' and m.budget_office is not null)),
    exists (select 1 from private.effective_chapter_roles r where r.user_id = caller and r.chapter_id = chapter and r.role = 'admin');
end;
$function$;

CREATE OR REPLACE FUNCTION private.chapter_notice_scope_allowed(p_chapter text, p_unit uuid, p_committee uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null
    and private.mfa_satisfied() and not private.member_pin_session_restricted()
    and not (p_unit is not null and p_committee is not null)
    and exists (
      select 1 from public.chapters chapter
      where chapter.id=p_chapter
        and chapter.organization_id=private.current_member_organization()
        and private.is_organization_member(chapter.organization_id)
        and (p_unit is null or exists (
          select 1 from private.chapter_units unit
          where unit.id=p_unit and unit.chapter_id=p_chapter))
        and (p_committee is null or exists (
          select 1 from private.chapter_committees committee
          where committee.id=p_committee and committee.chapter_id=p_chapter
            and committee.starts_on<=(select private.chapter_local_day(p_chapter))
            and (committee.ends_on is null or committee.ends_on>=(select private.chapter_local_day(p_chapter)))))
        and (
          private.chapter_access_leadership(p_chapter)
          or (
            private.chapter_office_role_present(p_chapter,'notices')
            and exists (
              select 1 from private.effective_chapter_roles grant_row
              join private.chapter_role_capabilities capability
                on capability.role=grant_row.role and capability.capability='notices'
              left join private.chapter_role_settings setting
                on setting.chapter_id=grant_row.chapter_id and setting.role=grant_row.role
               and setting.capability='notices'
              where grant_row.user_id=(select auth.uid()) and grant_row.chapter_id=p_chapter
                and coalesce(setting.enabled,true)
                -- #7667: in a unit, that unit's delegated notices switch narrows the role.
                and private.unit_capability_enabled(p_chapter,p_unit,grant_row.role,'notices')
                -- project decision: only steward offices require
                -- a container; an unscoped enabled office keeps Main's reach.
                and (grant_row.role<>'steward' or p_unit is not null or p_committee is not null)
                and (
                  exists (
                    select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) scope
                    where scope.user_id=grant_row.user_id and scope.chapter_id=grant_row.chapter_id
                      and scope.role=grant_row.role
                      and ((p_unit is not null and scope.unit_id=p_unit)
                        or (p_committee is not null and scope.committee_id=p_committee)))
                  or (grant_row.role<>'steward' and not exists (
                    select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) scope
                    where scope.user_id=grant_row.user_id and scope.chapter_id=grant_row.chapter_id
                      and scope.role=grant_row.role))
                )
            )
          )
          -- #7664: an organization steward grant reaches only the unit it is
          -- assigned to in this chapter, under the chapter's steward notices
          -- setting, never the whole chapter or organization.
          or (
            p_unit is not null and p_committee is null
            and private.has_organization_role(chapter.organization_id,array['steward'])
            and exists (
              select 1 from private.organization_steward_unit_assignments assignment
              join private.chapter_role_capabilities capability
                on capability.role=assignment.role and capability.capability='notices'
              left join private.chapter_role_settings setting
                on setting.chapter_id=assignment.chapter_id and setting.role=assignment.role
               and setting.capability='notices'
              where assignment.user_id=(select auth.uid()) and assignment.chapter_id=p_chapter
                and assignment.organization_id=chapter.organization_id and assignment.unit_id=p_unit
                and coalesce(setting.enabled,true)
                and private.unit_capability_enabled(p_chapter,p_unit,assignment.role,'notices')
            )
          )
        )
    );
$function$;

CREATE OR REPLACE FUNCTION private.chapter_office_role_present(p_chapter text, p_capability text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.chapter_officer_can(p_chapter,p_capability) or (
    (select auth.uid()) is not null and private.mfa_satisfied() and not private.member_pin_session_restricted()
    and exists(select 1 from public.chapters c
      join public.member_chapter_memberships m on m.chapter_id=c.id and m.user_id=(select auth.uid()) and m.status='active'
      join public.organization_memberships om on om.organization_id=c.organization_id and om.user_id=m.user_id and om.status='active'
      join private.effective_chapter_roles r on r.user_id=m.user_id and r.chapter_id=m.chapter_id
      join private.effective_chapter_scopes scope on scope.user_id=r.user_id and scope.chapter_id=r.chapter_id and scope.role=r.role
      left join private.chapter_committees committee on committee.id=scope.committee_id and committee.chapter_id=scope.chapter_id
      join private.chapter_role_capabilities cap on cap.role=r.role and cap.capability=p_capability
      left join private.chapter_role_settings setting on setting.chapter_id=c.id and setting.role=r.role and setting.capability=cap.capability
      where c.id=p_chapter and c.organization_id=private.current_member_organization()
        and coalesce(setting.enabled,true)
        and (scope.unit_id is not null or (committee.starts_on<=(select private.chapter_local_day(p_chapter)) and (committee.ends_on is null or committee.ends_on>=(select private.chapter_local_day(p_chapter)))))
        and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid())))));
$function$;

CREATE OR REPLACE FUNCTION private.chapter_officer_can(p_chapter text, p_capability text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null and private.mfa_satisfied() and not private.member_pin_session_restricted()
    and exists (select 1 from public.chapters c
      where c.id=p_chapter and c.organization_id=private.current_member_organization()
        and exists(select 1 from public.member_chapter_memberships m where m.user_id=(select auth.uid()) and m.chapter_id=c.id and m.status='active')
        and exists(select 1 from public.organization_memberships m where m.user_id=(select auth.uid()) and m.organization_id=c.organization_id and m.status='active')
        and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid())))
        and (private.has_organization_role(c.organization_id,array['admin'])
          or private.member_has_chapter_role(c.id,array['admin','vp'])
          or exists(select 1 from private.chapter_role_capabilities cap
            join private.effective_chapter_roles r on r.role=cap.role and r.chapter_id=c.id and r.user_id=(select auth.uid())
            left join private.chapter_role_settings setting on setting.chapter_id=c.id and setting.role=cap.role and setting.capability=cap.capability
            where cap.capability=p_capability and coalesce(setting.enabled,true)
              and not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s where s.user_id=r.user_id and s.chapter_id=r.chapter_id and s.role=r.role))));
$function$;

CREATE OR REPLACE FUNCTION private.chapter_officer_can_for_scope(p_chapter text, p_capability text, p_unit uuid, p_committee uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(((p_unit is null or (p_committee is null
      and exists(select 1 from private.chapter_units u where u.id=p_unit and u.chapter_id=p_chapter)))
    and (
      (private.chapter_officer_can(p_chapter,p_capability) and (
        p_unit is null or private.has_organization_role(private.current_member_organization(),array['admin'])
        or private.member_has_chapter_role(p_chapter,array['admin','vp'])
        or exists(select 1 from private.chapter_role_capabilities cap
          join private.effective_chapter_roles r on r.role=cap.role and r.chapter_id=p_chapter and r.user_id=auth.uid()
          where cap.capability=p_capability
            and private.effective_unit_settings(p_chapter,p_unit)->'capabilities'->(cap.role||':'||p_capability)='true'::jsonb
            and not exists(select 1 from private.steward_assignment_scopes(auth.uid(),p_chapter) s where s.user_id=r.user_id and s.chapter_id=r.chapter_id and s.role=r.role))))
      or (private.chapter_office_role_present(p_chapter,p_capability)
        and exists(select 1 from private.effective_chapter_scopes scope
          join private.chapter_role_capabilities cap on cap.role=scope.role and cap.capability=p_capability
          left join private.chapter_role_settings setting on setting.chapter_id=scope.chapter_id and setting.role=cap.role and setting.capability=cap.capability
          where scope.user_id=auth.uid() and scope.chapter_id=p_chapter and coalesce(setting.enabled,true)
            and ((p_unit is not null and scope.unit_id=p_unit
              and private.effective_unit_settings(p_chapter,p_unit)->'capabilities'->(cap.role||':'||p_capability)='true'::jsonb)
              or (p_committee is not null and p_unit is null and scope.committee_id=p_committee and exists(
                select 1 from private.chapter_committees c where c.id=p_committee and c.chapter_id=p_chapter
                  and c.starts_on<=(select private.chapter_local_day(p_chapter)) and (c.ends_on is null or c.ends_on>=(select private.chapter_local_day(p_chapter)))))))))),false);
$function$;

CREATE OR REPLACE FUNCTION public.get_chapter_office_access()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare chapter text:=private.current_member_chapter();
begin
  if chapter is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then raise exception 'chapter context required' using errcode='42501'; end if;
  return pg_catalog.jsonb_build_object('chapterId',chapter,
    'records',private.chapter_office_role_present(chapter,'records'),
    'documents',private.chapter_office_role_present(chapter,'documents'),
    'notices',(private.chapter_notice_scope_allowed(chapter,null,null) or exists (select 1 from private.steward_assignment_scopes((select auth.uid()),chapter) notice_scope where private.chapter_notice_scope_allowed(chapter,notice_scope.unit_id,notice_scope.committee_id))),
    'unscopedNotices',private.chapter_notice_scope_allowed(chapter,null,null),
    'coordinatorUnscopedNotices',private.chapter_notice_scope_allowed(chapter,null,null)
      and exists (
        select 1 from private.effective_chapter_roles r
        where r.user_id=(select auth.uid()) and r.chapter_id=chapter and r.role='coordinator'
          and not exists (select 1 from private.chapter_role_settings setting
            where setting.chapter_id=r.chapter_id and setting.role=r.role
              and setting.capability='notices' and not setting.enabled)
          and not exists (select 1 from private.effective_chapter_scopes s
            where s.chapter_id=r.chapter_id and s.user_id=r.user_id and s.role=r.role)),
    'unscopedRecords',private.chapter_officer_can(chapter,'records'),
    'unscopedDocuments',private.chapter_officer_can(chapter,'documents'),
    'scopes',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('role',s.role,'unitId',s.unit_id,'committeeId',s.committee_id,'name',coalesce(u.name,c.name),
      'records',exists(select 1 from private.chapter_role_capabilities cap where cap.role=s.role and cap.capability='records' and not exists(select 1 from private.chapter_role_settings setting where setting.chapter_id=chapter and setting.role=s.role and setting.capability='records' and not setting.enabled)),
      'notices',(s.role<>'coordinator' or (
        private.unit_capability_enabled(chapter,s.unit_id,s.role,'notices')
        and private.chapter_notice_scope_allowed(chapter,s.unit_id,s.committee_id)))
        and exists(select 1 from private.chapter_role_capabilities cap where cap.role=s.role and cap.capability='notices' and not exists(select 1 from private.chapter_role_settings setting where setting.chapter_id=chapter and setting.role=s.role and setting.capability='notices' and not setting.enabled)),
      'documents',exists(select 1 from private.chapter_role_capabilities cap where cap.role=s.role and cap.capability='documents' and not exists(select 1 from private.chapter_role_settings setting where setting.chapter_id=chapter and setting.role=s.role and setting.capability='documents' and not setting.enabled))))
      from private.effective_chapter_scopes s left join private.chapter_units u on u.id=s.unit_id left join private.chapter_committees c on c.id=s.committee_id
      where s.user_id=(select auth.uid()) and s.chapter_id=chapter
        and (s.committee_id is null or (c.starts_on<=private.chapter_local_day(c.chapter_id) and (c.ends_on is null or c.ends_on>=private.chapter_local_day(c.chapter_id))))),'[]'::jsonb)
      -- #7664: an organization steward's assigned unit is a notice audience
      -- only; it carries no chapter records or documents office.
      || coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('role',a.role,'unitId',a.unit_id,'committeeId',null,'name',u.name,
        'records',false,'notices',private.chapter_notice_scope_allowed(chapter,a.unit_id,null),'documents',false))
      from private.organization_steward_unit_assignments a join private.chapter_units u on u.id=a.unit_id and u.chapter_id=a.chapter_id
      where a.user_id=(select auth.uid()) and a.chapter_id=chapter
        and private.has_organization_role(a.organization_id,array['steward'])),'[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION private.chapter_role_scope_expired(p_user uuid, p_chapter text, p_role text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from private.effective_chapter_scopes scope
    join private.chapter_committees committee
      on committee.id = scope.committee_id and committee.chapter_id = scope.chapter_id
    where scope.user_id = p_user and scope.chapter_id = p_chapter and scope.role = p_role
      and not (committee.starts_on <= (select private.chapter_local_day(p_chapter)) and (committee.ends_on is null or committee.ends_on >= (select private.chapter_local_day(p_chapter))))
  );
$function$;

CREATE OR REPLACE FUNCTION private.chapter_staff_roles(p_user_id uuid, p_chapter_id text)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Chapter roles count only while the person is also an active, unrevoked
  -- member of the chapter's organization (a chapter with no organization has
  -- none to check), as private.member_stewards_for_chapter required before.
  with tenant_member as (
    select 1
    from public.chapters c
    where c.id = p_chapter_id
      and (c.organization_id is null or exists (
        select 1 from public.organization_memberships om
        where om.organization_id = c.organization_id
          and om.user_id = p_user_id
          and om.status = 'active'
          and om.revoked_at is null))
  )
  select coalesce(array_agg(distinct scoped.role order by scoped.role), array[]::text[])
  from (
    select rc.role
    from private.effective_chapter_roles rc
    join public.member_chapter_memberships cm
      on cm.user_id = rc.user_id
     and cm.chapter_id = rc.chapter_id
     and cm.status = 'active'
    where rc.user_id = p_user_id
      and rc.chapter_id = p_chapter_id
      and exists (select 1 from tenant_member)
    union
    -- A legacy role row counts only for its own chapter, while the person is
    -- an active member there (never "no chapter" or another chapter).
    select r.role
    from public.member_roles r
    join public.member_chapter_memberships cm
      on cm.user_id = r.user_id
     and cm.chapter_id = r.chapter_id
     and cm.status = 'active'
    where r.user_id = p_user_id
      and r.chapter_id = p_chapter_id
      and exists (select 1 from tenant_member)
    union
    select g.role
    from public.organization_role_grants g
    join public.organization_memberships om
      on om.organization_id = g.organization_id
     and om.user_id = g.user_id
     and om.status = 'active'
     and om.revoked_at is null
    join public.chapters c
      on c.id = p_chapter_id
     and c.organization_id = g.organization_id
    join public.organizations o
      on o.id = g.organization_id
     and o.status = 'active'
    where g.user_id = p_user_id
  ) scoped
$function$;

CREATE OR REPLACE FUNCTION private.cross_chapter_peer_holders(p_org uuid, p_role text)
 RETURNS TABLE(user_id uuid, chapter_id text, chapter_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- The joins first, materialized, so the per-person access checks below run
  -- once per candidate whatever join order the planner picks; under a nested
  -- loop they otherwise ran once per pair of candidates.
  with candidate as materialized (
    select rc.user_id, rc.role, chapter.id as chapter_id, chapter.name as chapter_name
    from private.effective_chapter_roles rc
    join public.chapters chapter on chapter.id = rc.chapter_id and chapter.organization_id = p_org
    join public.organizations organization on organization.id = p_org and organization.status = 'active'
    join public.organization_memberships om
      on om.user_id = rc.user_id and om.organization_id = p_org and om.status = 'active'
    join public.member_chapter_memberships cm
      on cm.user_id = rc.user_id and cm.chapter_id = chapter.id and cm.status = 'active'
    join auth.users account on account.id = rc.user_id
    where rc.role = p_role
      and (select p_role = any(private.cross_chapter_peer_levels(p_org)))
      and account.deleted_at is null
      and coalesce(account.banned_until, '-infinity'::timestamptz) <= pg_catalog.now()
  )
  select rc.user_id, rc.chapter_id, rc.chapter_name
  from candidate rc
  where not private.chapter_role_scope_expired(rc.user_id, rc.chapter_id, rc.role)
    and not exists (select 1 from private.member_mfa_recovery_locks recovery where recovery.user_id = rc.user_id)
    and (not (select private.staff_mfa_required(p_org)) or private.has_second_factor(rc.user_id)
      -- As in private.member_peer_staff_eligible: the caller's key assurance
      -- must belong to the current JWT (has_second_factor checks that), and
      -- anyone else may count only their own live verified-key session.
      or (rc.user_id is distinct from (select auth.uid())
        and exists (select 1 from private.verified_key_sessions key_session
          where key_session.user_id = rc.user_id
            and private.verified_key_session(rc.user_id, key_session.session_id))))
$function$;

CREATE OR REPLACE FUNCTION private.event_checkin_staff(p_chapter_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_chapter_id is not null
    and private.current_member_chapter() is not distinct from p_chapter_id
    and (
      -- Match the grant the scan locks, even for a legacy chapter where
      -- member_has_role alone could accept an unscoped fallback row.
      (public.member_has_role(array['advisor', 'admin']) and (
        exists (
          select 1 from private.effective_chapter_roles r
          where r.user_id = (select auth.uid()) and r.chapter_id = p_chapter_id
            and r.role in ('advisor', 'admin')
        ) or exists (
          select 1 from public.organization_role_grants g
          join public.chapters c on c.organization_id = g.organization_id
          where g.user_id = (select auth.uid()) and c.id = p_chapter_id
            and g.role in ('advisor', 'admin')
        )
      ))
      or (public.member_has_role(array['steward']) and exists (
        select 1 from public.member_roles r
        where r.user_id = (select auth.uid()) and r.role = 'steward'
          and (r.chapter_id = p_chapter_id or r.chapter_id is null)
      ))
    );
$function$;

CREATE OR REPLACE FUNCTION private.member_access_actor_role(p_organization_id uuid, p_actor uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select held.role
  from (
    select grant_row.role
    from public.organization_role_grants grant_row
    where grant_row.organization_id = p_organization_id and grant_row.user_id = p_actor
    union all
    select rc.role
    from private.effective_chapter_roles rc
    join public.chapters chapter_row
      on chapter_row.id = rc.chapter_id and chapter_row.organization_id = p_organization_id
    join public.member_chapter_memberships m
      on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id and m.status = 'active'
    where rc.user_id = p_actor
  ) held
  where held.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
  order by case held.role
    when 'admin' then 1 when 'vp' then 2 when 'coordinator' then 3 when 'advisor' then 4 else 5 end
  limit 1;
$function$;

CREATE OR REPLACE FUNCTION private.member_has_chapter_role(p_chapter_id text, p_roles text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select (select auth.uid()) is not null
    and (select private.mfa_satisfied())
    and exists (
    select 1
    from public.chapters c
    where c.id = p_chapter_id
      and (
        (
          c.organization_id is not null
          and c.organization_id = (select private.current_member_organization())
          and exists (
            select 1
            from public.organization_memberships om
            where om.user_id = (select auth.uid())
              and om.organization_id = c.organization_id
              and om.status = 'active'
          )
          and exists (
            select 1
            from public.member_chapter_memberships m
            where m.user_id = (select auth.uid())
              and m.chapter_id = c.id
              and m.status = 'active'
          )
          and (
            not private.staff_mfa_required(c.organization_id)
            or private.has_second_factor((select auth.uid()))
          )
          and (
            private.chapter_organization_role_allowed(c.id,p_roles)
            or exists (
              select 1
              from private.effective_chapter_roles rc
              join public.member_chapter_memberships m
                on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id
              where rc.user_id = (select auth.uid())
                and rc.role = any(p_roles)
                and not exists(select 1 from (select * from private.steward_assignment_scopes((select auth.uid()),null) where not legacy_chapter_coverage) scope where scope.user_id=rc.user_id and scope.chapter_id=rc.chapter_id and scope.role=rc.role)
                and rc.chapter_id = c.id
                and m.status = 'active'
            )
          )
        )
        or (
          c.organization_id is null
          and (select private.current_member_organization()) is null
          and public.member_has_role(p_roles)
          and exists (
            select 1
            from public.member_roles r
            where r.user_id = (select auth.uid())
              and r.role = any(p_roles)
              and (
                r.chapter_id is null
                or exists (
                  select 1
                  from private.effective_chapter_roles rc
                  join public.member_chapter_memberships m
                    on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id
                  where rc.user_id = r.user_id
                    and rc.role = r.role
                    and not exists(select 1 from (select * from private.steward_assignment_scopes((select auth.uid()),null) where not legacy_chapter_coverage) scope where scope.user_id=rc.user_id and scope.chapter_id=rc.chapter_id and scope.role=rc.role)
                    and rc.chapter_id = p_chapter_id
                    and m.status = 'active'
                )
              )
          )
        )
      )
  )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.member_has_chapter_staff_grant(p_chapter_id text, p_roles text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select (select auth.uid()) is not null
    and (select private.mfa_satisfied())
    and exists (
    select 1
    from public.chapters c
    where c.id = p_chapter_id
      and (
        (
          c.organization_id is not null
          and c.organization_id = (select private.current_member_organization())
          and exists (
            select 1
            from public.organization_memberships om
            where om.user_id = (select auth.uid())
              and om.organization_id = c.organization_id
              and om.status = 'active'
          )
          and exists (
            select 1
            from public.member_chapter_memberships m
            where m.user_id = (select auth.uid())
              and m.chapter_id = c.id
              and m.status = 'active'
          )
          and (
            not private.staff_mfa_required(c.organization_id)
            or private.has_second_factor((select auth.uid()))
          )
          and (
            private.has_organization_role(c.organization_id, p_roles)
            or exists (
              select 1
              from private.effective_chapter_roles rc
              join public.member_chapter_memberships m
                on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id
              where rc.user_id = (select auth.uid())
                and rc.role = any(p_roles)
                and not private.chapter_role_scope_expired(rc.user_id, rc.chapter_id, rc.role)
                and rc.chapter_id = c.id
                and m.status = 'active'
            )
          )
        )
        or (
          c.organization_id is null
          and (select private.current_member_organization()) is null
          and public.member_has_role(p_roles)
          and exists (
            select 1
            from public.member_roles r
            where r.user_id = (select auth.uid())
              and r.role = any(p_roles)
              and (
                r.chapter_id is null
                or exists (
                  select 1
                  from private.effective_chapter_roles rc
                  join public.member_chapter_memberships m
                    on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id
                  where rc.user_id = r.user_id
                    and rc.role = r.role
                    and not private.chapter_role_scope_expired(rc.user_id, rc.chapter_id, rc.role)
                    and rc.chapter_id = p_chapter_id
                    and m.status = 'active'
                )
              )
          )
        )
      )
  )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.member_invitation_chapter_presided(p_chapter_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (
    private.member_has_chapter_role(p_chapter_id, array['vp'])
    and exists (
      select 1
      from public.member_profiles p
      join public.chapters selected on selected.id = p.chapter_id
      join public.chapters target on target.id = p_chapter_id
      join private.effective_chapter_roles rc
        on rc.user_id = p.id and rc.chapter_id = target.id and rc.role = 'vp'
      where p.id = (select auth.uid())
        and selected.organization_id is not null
        and target.organization_id = selected.organization_id
    )
  ) or exists (
    select 1
    from public.member_profiles p
    join public.chapters selected on selected.id = p.chapter_id
    join public.chapters target on target.id = p_chapter_id
    where p.id = (select auth.uid())
      and selected.organization_id is not null
      and target.organization_id = selected.organization_id
      and private.has_organization_role(target.organization_id, array['vp'])
  );
$function$;

CREATE OR REPLACE FUNCTION private.member_peer_staff_eligible(p_user_id uuid, p_chapter_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.member_profiles profile
    join auth.users account on account.id = profile.id
    join public.chapters chapter on chapter.id = profile.chapter_id
    join public.organizations organization on organization.id = chapter.organization_id and organization.status = 'active'
    join public.organization_memberships om on om.user_id = profile.id and om.organization_id = organization.id and om.status = 'active'
    join public.member_chapter_memberships cm on cm.user_id = profile.id and cm.chapter_id = chapter.id and cm.status = 'active'
    where profile.id = p_user_id and chapter.id = p_chapter_id
      and account.deleted_at is null and coalesce(account.banned_until, '-infinity'::timestamptz) <= now()
      and not exists (select 1 from private.member_mfa_recovery_locks recovery where recovery.user_id = profile.id)
      and (
        exists (select 1 from public.organization_role_grants grant_row where grant_row.user_id = profile.id
          and grant_row.organization_id = organization.id and grant_row.role in ('steward','organizer','coordinator','advisor','admin','vp'))
        or exists (select 1 from private.effective_chapter_roles grant_row where grant_row.user_id = profile.id
          and grant_row.chapter_id = chapter.id and grant_row.role in ('steward','organizer','coordinator','advisor','admin','vp'))
      )
      and (not private.staff_mfa_required(organization.id) or private.has_second_factor(profile.id)
        -- The caller's key assurance must belong to the current JWT. A peer
        -- has no caller JWT here, so only that peer may use its own live key.
        or (profile.id is distinct from (select auth.uid())
          and exists (select 1 from private.verified_key_sessions key_session where key_session.user_id = profile.id
            and private.verified_key_session(profile.id, key_session.session_id))))
  );
$function$;

CREATE OR REPLACE FUNCTION private.member_pin_ineligibility(p_user_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_user_id is null or not exists (
    select 1 from auth.users u
    where u.id = p_user_id
      and u.deleted_at is null
      and u.email_confirmed_at is not null
      and u.email is not null
      and (u.banned_until is null or u.banned_until <= pg_catalog.now())
      and not coalesce(u.is_anonymous, false)
  ) or exists (
    select 1 from private.member_account_deletions d
    where d.subject_hash = private.member_lifecycle_subject_hash(p_user_id)
      and d.status in ('authorized', 'processing')
  ) then
    return 'account_unavailable';
  end if;
  if exists (select 1 from public.organization_role_grants g where g.user_id = p_user_id)
    or exists (select 1 from public.member_roles r where r.user_id = p_user_id)
    or exists (select 1 from private.effective_chapter_roles rc where rc.user_id = p_user_id)
    or exists (select 1 from private.platform_operators o where o.user_id = p_user_id and o.revoked_at is null)
    or exists (select 1 from private.compass_platform_operators o where o.user_id = p_user_id and o.revoked_at is null)
    or exists (select 1 from private.learning_platform_editors e where e.user_id = p_user_id) then
    return 'staff_role';
  end if;
  -- Before the two-step check: off or held, PIN sign-in names no other cause.
  if exists (
    select 1 from public.organization_memberships m
    join public.organizations o on o.id = m.organization_id and o.status = 'active'
    where m.user_id = p_user_id and m.status = 'active'
      and not private.organization_feature_enabled(m.organization_id, 'features.security.member_pin_signin')
  ) then
    return 'disabled_by_organization';
  end if;
  if exists (select 1 from auth.mfa_factors f where f.user_id = p_user_id and f.status = 'verified') then
    return 'mfa_enrolled';
  end if;
  if not exists (
    select 1 from public.organization_memberships m
    join public.organizations o on o.id = m.organization_id and o.status = 'active'
    where m.user_id = p_user_id and m.status = 'active'
  ) then
    return 'no_organization';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION private.member_request_recipients(p_kind text, p_organization_id uuid, p_chapter_id text)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select grant_row.user_id
  from public.organization_role_grants grant_row
  join public.organization_memberships membership
    on membership.organization_id = grant_row.organization_id
   and membership.user_id = grant_row.user_id
   and membership.status = 'active'
  where grant_row.organization_id = p_organization_id
    and (grant_row.role = 'admin' or (p_kind = 'invitation_suggestion' and grant_row.role = 'vp'))
  union
  select role_row.user_id
  from private.effective_chapter_roles role_row
  join public.member_chapter_memberships chapter_membership
    on chapter_membership.user_id = role_row.user_id
   and chapter_membership.chapter_id = role_row.chapter_id
   and chapter_membership.status = 'active'
  join public.organization_memberships membership
    on membership.organization_id = p_organization_id
   and membership.user_id = role_row.user_id
   and membership.status = 'active'
  where role_row.chapter_id = p_chapter_id
    and (role_row.role = 'admin' or (p_kind = 'invitation_suggestion' and role_row.role = 'vp'));
$function$;

CREATE OR REPLACE FUNCTION private.organization_analytics_readable_cases(p_organization uuid, p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS SETOF public.member_cases
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid;
  org_is_caller_org boolean;
  org_reader boolean;
  org_restricted_reader boolean;
  caller_has_scopes boolean;
  coordinator_capable boolean;
  grievance_mfa_ok boolean := false;
  local_breadth boolean := false;
  case_chapters text[];
  staff_chapters text[];
  unassigned_chapters text[];
  scope_null_chapters text[];
  steward_possible text[];
  coordinator_possible text[];
  advisor_possible text[];
  admin_possible text[];
  vp_possible text[];
  grievance_open_chapters text[] := '{}'::text[];
  grievance_cover_chapters text[] := '{}'::text[];
begin
  -- chapter_case_staff_readable requires private.mfa_satisfied(), which is
  -- false without a caller.
  if caller is null or not coalesce(private.mfa_satisfied(), false) then
    return;
  end if;
  caller_org := private.current_member_organization();
  org_is_caller_org := coalesce(p_organization = caller_org, false);
  -- has_organization_role(c.organization_id, ...) with c.organization_id = p_organization.
  org_reader := coalesce(private.has_organization_role(p_organization, array['advisor', 'admin', 'vp']), false);
  org_restricted_reader := coalesce(private.has_organization_role(p_organization, array['admin', 'vp']), false);
  -- The scope test private.actor_case_scope_and_identity_allowed makes, verbatim.
  caller_has_scopes := exists(select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) s where s.user_id=caller);

  select coalesce(pg_catalog.array_agg(distinct c.chapter_id), '{}'::text[])
    into case_chapters
  from public.member_cases c
  where c.organization_id = p_organization and c.chapter_id is not null
    and c.created_at >= p_from and c.created_at < p_to;

  -- Per chapter, the same helper calls the wrapper makes for every case there.
  select coalesce(pg_catalog.array_agg(x.id) filter (where private.actor_has_chapter_staff_role(caller, x.id)), '{}'::text[]),
    coalesce(pg_catalog.array_agg(x.id) filter (where private.organization_steward_unassigned(caller, x.id)), '{}'::text[]),
    coalesce(pg_catalog.array_agg(x.id) filter (where
      private.actor_role_covers_member(caller, x.id, 'steward', null, true)
      or private.actor_role_covers_member(caller, x.id, 'coordinator', null, true)
      or private.actor_role_covers_member(caller, x.id, 'advisor', null, true)
      or private.actor_role_covers_member(caller, x.id, 'admin', null, true)
      or private.actor_role_covers_member(caller, x.id, 'vp', null, true)), '{}'::text[])
    into staff_chapters, unassigned_chapters, scope_null_chapters
  from pg_catalog.unnest(case_chapters) x(id);

  -- private.actor_role_covers_member(caller, chapter, role, ...) is false
  -- unless the chapter exists and the caller holds the role there by an
  -- organization grant or a chapter role row. Only those chapters call it.
  select coalesce(pg_catalog.array_agg(ch.id) filter (where possible.steward), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.coordinator), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.advisor), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.admin), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.vp), '{}'::text[])
    into steward_possible, coordinator_possible, advisor_possible, admin_possible, vp_possible
  from public.chapters ch
  cross join lateral (
    select
      pg_catalog.bool_or(held.role = 'steward') as steward,
      pg_catalog.bool_or(held.role = 'coordinator') as coordinator,
      pg_catalog.bool_or(held.role = 'advisor') as advisor,
      pg_catalog.bool_or(held.role = 'admin') as admin,
      pg_catalog.bool_or(held.role = 'vp') as vp
    from (
      select g.role from public.organization_role_grants g
      where g.organization_id = ch.organization_id and g.user_id = caller
      union all
      select r.role from private.effective_chapter_roles r
      where r.chapter_id = ch.id and r.user_id = caller
    ) held
  ) possible
  where ch.id = any (case_chapters);

  -- public.staff_can_see_user(target, 'coordinator') needs, for a caller with
  -- an organization, a coordinator role reaching a chapter of that
  -- organization or a coordinator assignment scope.
  coordinator_capable := caller_org is null
    or exists(select 1 from public.chapters ch
      where ch.organization_id = caller_org
        and (private.chapter_organization_role_allowed(ch.id, array['coordinator'])
          or private.member_has_chapter_role(ch.id, array['coordinator'])))
    or exists(select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope
      where scope.user_id = caller and scope.role = 'coordinator');

  -- private.chapter_grievance_steward_scope: the caller-only and chapter-only
  -- parts. Its chapter must belong to the caller's organization.
  if caller_org is not null then
    grievance_mfa_ok := coalesce(not private.staff_mfa_required(caller_org) or private.has_second_factor(caller), false);
    local_breadth := exists(select 1 from private.effective_chapter_roles r
      join public.chapters source on source.id=r.chapter_id and source.organization_id=caller_org
      join public.member_chapter_memberships m on m.chapter_id=r.chapter_id and m.user_id=r.user_id and m.status='active'
      join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
      where r.user_id=caller and r.role='steward'
        and private.member_has_chapter_role(r.chapter_id,array['steward']));
    select coalesce(pg_catalog.array_agg(ch.id) filter (where open_chapter.allowed), '{}'::text[]),
      coalesce(pg_catalog.array_agg(ch.id) filter (where not open_chapter.allowed and ch.id = any (steward_possible)), '{}'::text[])
      into grievance_open_chapters, grievance_cover_chapters
    from public.chapters ch
    cross join lateral (
      select coalesce(private.chapter_organization_role_allowed(ch.id, array['steward'])
        or private.member_has_chapter_role(ch.id, array['steward'])
        or local_breadth, false) as allowed
    ) open_chapter
    where ch.id = any (case_chapters) and ch.organization_id = caller_org;
  end if;

  return query
  select c.*
  from public.member_cases c
  where c.organization_id = p_organization and c.chapter_id is not null
    and c.created_at >= p_from and c.created_at < p_to
    and c.learning_undone_at is null
    and case
      when c.user_id = caller then true
      -- private.case_scope_and_identity_allowed(c): casework_staff_can_access
      -- and, for an unrestricted case, member_case_row_visible both require it.
      when not (case
        when c.chapter_id = any (unassigned_chapters)
          and not exists(select 1 from public.casework_access_grants access_grant
            where access_grant.case_id=c.id and access_grant.grantee_user_id=caller and access_grant.revoked_at is null)
          then false
        when not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=c.id) then (case
          when not caller_has_scopes then true
          when c.chapter_id = any (scope_null_chapters) then true
          when c.chapter_id = any (steward_possible) and private.actor_role_covers_member(caller,c.chapter_id,'steward',c.user_id,true) then true
          when c.chapter_id = any (coordinator_possible) and private.actor_role_covers_member(caller,c.chapter_id,'coordinator',c.user_id,true) then true
          when c.chapter_id = any (advisor_possible) and private.actor_role_covers_member(caller,c.chapter_id,'advisor',c.user_id,true) then true
          when c.chapter_id = any (admin_possible) and private.actor_role_covers_member(caller,c.chapter_id,'admin',c.user_id,true) then true
          when c.chapter_id = any (vp_possible) and private.actor_role_covers_member(caller,c.chapter_id,'vp',c.user_id,true) then true
          else false
        end)
        else private.actor_case_scope_and_identity_allowed(caller, c)
      end) then false
      -- private.casework_staff_can_access, first branch.
      when c.chapter_id = any (staff_chapters)
        and (case
          when c.steward_user_id = caller or c.coordinator_user_id = caller or org_reader then true
          when coordinator_capable then public.staff_can_see_user(c.user_id, 'coordinator')
          else false
        end)
        and (not c.is_restricted or c.steward_user_id = caller or c.coordinator_user_id = caller
          or org_restricted_reader or private.casework_actor_has_active_grant(c.id))
        then true
      -- private.casework_staff_can_access, second branch.
      when org_is_caller_org
        and c.chapter_id = any (coordinator_possible)
        and private.actor_role_covers_member(caller, c.chapter_id, 'coordinator', c.user_id, true)
        and (not c.is_restricted or c.coordinator_user_id = caller or private.casework_actor_has_active_grant(c.id))
        then true
      -- private.casework_staff_can_read, grievance branch, with
      -- private.chapter_grievance_steward_scope(c.chapter_id, c.user_id).
      when c.user_id <> caller
        and not c.is_restricted
        and org_is_caller_org
        and coalesce((select policy.steward_grievances from private.chapter_access_policies policy where policy.chapter_id = c.chapter_id), true)
        and grievance_mfa_ok
        and (c.chapter_id = any (grievance_open_chapters)
          or (c.chapter_id = any (grievance_cover_chapters)
            and private.actor_role_covers_member(caller, c.chapter_id, 'steward', c.user_id, true)))
        and exists(select 1 from public.organization_memberships om
          where om.organization_id = caller_org and om.user_id = c.user_id and om.status = 'active')
        and exists(select 1 from public.member_chapter_memberships cm
          where cm.chapter_id = c.chapter_id and cm.user_id = c.user_id and cm.status = 'active')
        then true
      else false
    end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.organization_coordination_document_allows(p_document uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select auth.uid()) is not null and exists(select 1 from public.chapter_documents d
    join public.chapters c on c.id=d.chapter_id
    where d.id=p_document and c.organization_id=(select private.current_member_organization())
      and ((d.access_unit_id is null and d.access_committee_id is null)
        or private.has_organization_role(c.organization_id,array['coordinator','advisor','admin','vp'])
        or private.member_has_chapter_role(d.chapter_id,array['coordinator','advisor','admin','vp'])
        or private.chapter_officer_can_for_scope(d.chapter_id,'documents',d.access_unit_id,d.access_committee_id)
        -- Carry-over chapter coverage, from either assignment source, and a
        -- chapter-wide steward role are chapter-wide routes: no unit switch
        -- narrows them, whatever other office the person holds in a unit
        -- (gate stage 195 r1s1, r2s1).
        or exists(select 1 from private.steward_assignment_scopes((select auth.uid()),d.chapter_id) s
          where s.role='steward' and s.legacy_chapter_coverage)
        -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
        or private.group_anchor_covers((select auth.uid()),'steward',d.chapter_id,null)
        or exists(select 1 from private.effective_chapter_roles r
          join public.member_chapter_memberships m on m.user_id=r.user_id and m.chapter_id=r.chapter_id and m.status='active'
          where r.user_id=(select auth.uid()) and r.chapter_id=d.chapter_id and r.role='steward'
            and not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),d.chapter_id) s
              where s.role='steward' and not s.legacy_chapter_coverage))
        -- A steward assigned to this unit needs the unit's documents switch on.
        or (d.access_unit_id is not null
          and exists(select 1 from private.steward_assignment_scopes((select auth.uid()),d.chapter_id) s
            where s.role='steward' and not s.legacy_chapter_coverage and s.unit_id=d.access_unit_id)
          and private.unit_staff_capability_allows(d.chapter_id,d.access_unit_id,'documents')))),false);
$function$;

CREATE OR REPLACE FUNCTION private.organization_steward_unassigned(p_actor uuid, p_chapter text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select exists(select 1 from public.organization_role_grants grant_row join public.chapters chapter on chapter.organization_id=grant_row.organization_id
      where chapter.id=p_chapter and grant_row.user_id=p_actor and grant_row.role='steward')
    and not exists(select 1 from private.steward_assignment_scopes(p_actor,p_chapter) scope
      where scope.user_id=p_actor and scope.chapter_id=p_chapter and scope.role='steward')
    -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
    and not private.group_anchor_covers(p_actor,'steward',p_chapter,null)
    and not exists(select 1 from public.organization_role_grants grant_row join public.chapters chapter on chapter.organization_id=grant_row.organization_id
      where chapter.id=p_chapter and grant_row.user_id=p_actor and grant_row.role=any(array['coordinator','advisor','admin','vp']))
    and not exists(select 1 from private.effective_chapter_roles grant_row
      join public.member_chapter_memberships membership on membership.user_id=grant_row.user_id
        and membership.chapter_id=grant_row.chapter_id and membership.status='active'
      where grant_row.user_id=p_actor and grant_row.chapter_id=p_chapter
        and grant_row.role=any(array['steward','coordinator','advisor','admin','vp']))
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.remind_here_staff_reads_space(p_user_id uuid, p_space_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_user_id is not null and exists (
    select 1
    from public.chapter_spaces s
    join public.chapters c on c.id = s.chapter_id
    join public.organizations o on o.id = c.organization_id and o.status = 'active'
    join public.organization_memberships om
      on om.organization_id = c.organization_id and om.user_id = p_user_id and om.status = 'active'
    join public.member_chapter_memberships cm
      on cm.chapter_id = s.chapter_id and cm.user_id = p_user_id and cm.status = 'active'
    where s.id = p_space_id
      and s.archived_at is null
      and (
        exists (
          select 1 from public.organization_role_grants g
          where g.organization_id = c.organization_id and g.user_id = p_user_id
            and g.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
        )
        or exists (
          select 1 from private.effective_chapter_roles rc
          where rc.user_id = p_user_id and rc.chapter_id = s.chapter_id
            and rc.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
        )
      )
      and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor(p_user_id))
      and (
        s.visibility in ('chapter', 'staff')
        or s.created_by = p_user_id
        or exists (
          select 1 from public.chapter_space_members sm
          where sm.space_id = s.id and sm.user_id = p_user_id
        )
      )
  );
$function$;

CREATE OR REPLACE FUNCTION private.staff_visible_chapter_scope(p_role text)
 RETURNS SETOF text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select target_chapter.id
  from public.chapters target_chapter
  where (select auth.uid()) is not null
    and p_role is not null
    and (select private.mfa_satisfied())
    -- A necessary condition for EVERY branch below, hoisted so a caller who
    -- holds the hat nowhere never reads public.chapters at all. Each branch
    -- reaches p_role only through private.has_organization_role (a row in
    -- public.organization_role_grants), private.member_has_chapter_role (that
    -- same table, or a row in private.effective_chapter_roles), or the legacy
    -- public.member_roles arm, so an empty answer to all three is an empty
    -- scope. Adding a necessary condition narrows nothing; it is here because
    -- most callers hold no staff hat and this is three index probes against
    -- (user_id, role) primary keys instead of a scan of every chapter.
    and (select
          exists (
            select 1 from public.member_roles role_probe
            where role_probe.user_id = (select auth.uid()) and role_probe.role = p_role
          )
          or exists (
            select 1 from private.effective_chapter_roles chapter_probe
            where chapter_probe.user_id = (select auth.uid()) and chapter_probe.role = p_role
          )
          or exists (
            select 1 from public.organization_role_grants organization_probe
            where organization_probe.user_id = (select auth.uid()) and organization_probe.role = p_role
          ))
    and (
      (
        target_chapter.organization_id is not null
        and target_chapter.organization_id = (select private.current_member_organization())
        and (
          -- The conjunct immediately above makes target_chapter.organization_id
          -- and private.current_member_organization() the same value, so this
          -- is staff_can_see_user's call with its argument written as the
          -- caller-only expression it is equal to. That turns a call per
          -- chapter into one InitPlan for the statement.
          (select private.has_organization_role((select private.current_member_organization()), array[p_role]))
          or private.member_has_chapter_role(target_chapter.id, array[p_role])
        )
      )
      or (
        target_chapter.organization_id is null
        and (select private.current_member_organization()) is null
        and exists (
          select 1
          from public.member_profiles caller_profile
          left join public.chapters caller_chapter
            on caller_chapter.id = caller_profile.chapter_id
          where caller_profile.id = (select auth.uid())
            and (caller_chapter.id is null or caller_chapter.organization_id is null)
        )
        and (
          not (select private.staff_mfa_required())
          or (select private.has_second_factor((select auth.uid())))
        )
        and exists (
          select 1
          from public.member_roles r
          where r.user_id = (select auth.uid())
            and r.role = p_role
            and (
              r.chapter_id is null
              or exists (
                select 1
                from private.effective_chapter_roles rc
                join public.member_chapter_memberships m
                  on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id
                join public.chapters mapped on mapped.id = rc.chapter_id
                where rc.user_id = r.user_id
                  and rc.role = r.role
                  and rc.chapter_id = target_chapter.id
                  and mapped.organization_id is null
                  and m.status = 'active'
              )
            )
        )
      )
    );
$function$;

CREATE OR REPLACE FUNCTION private.staff_visible_member_ids(p_role text)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_role is null or p_role not in ('steward','coordinator','advisor','admin','vp') then return; end if;
  return query
  with caller as materialized (
    select
      (select auth.uid()) as uid,
      (select private.current_member_organization()) as organization_id
  ),
  organization_role as materialized (
    select case when caller.uid is not null and p_role is not null
      and caller.organization_id is not null and (select private.mfa_satisfied())
      then private.has_organization_role(caller.organization_id, array[p_role])
      else false end as allowed
    from caller
  ),
  visible_chapters as materialized (
    select chapter.id
    from public.chapters chapter
    cross join caller
    cross join organization_role
    where caller.uid is not null
      and p_role is not null
      and (select private.mfa_satisfied())
      and (
        (
          chapter.organization_id is not null
          and chapter.organization_id = caller.organization_id
          and (
            (organization_role.allowed and (p_role<>'steward' or private.organization_steward_scope_allows(caller.uid,chapter.id,null)))
            or private.member_has_chapter_role(
              chapter.id,
              array[p_role]
            )
          )
        )
        or (
          chapter.organization_id is null
          and caller.organization_id is null
          and exists (
            select 1
            from public.member_profiles caller_profile
            left join public.chapters caller_chapter
              on caller_chapter.id = caller_profile.chapter_id
            where caller_profile.id = caller.uid
              and (
                caller_chapter.id is null
                or caller_chapter.organization_id is null
              )
          )
          and (
            not (select private.staff_mfa_required())
            or (select private.has_second_factor(caller.uid))
          )
          and exists (
            select 1
            from public.member_roles role_grant
            where role_grant.user_id = caller.uid
              and role_grant.role = p_role
              and (
                role_grant.chapter_id is null
                or exists (
                  select 1
                  from private.effective_chapter_roles role_chapter
                  join public.member_chapter_memberships membership
                    on membership.user_id = role_chapter.user_id
                   and membership.chapter_id = role_chapter.chapter_id
                  join public.chapters mapped_chapter
                    on mapped_chapter.id = role_chapter.chapter_id
                  where role_chapter.user_id = role_grant.user_id
                    and role_chapter.role = role_grant.role
                    and role_chapter.chapter_id = chapter.id
                    and mapped_chapter.organization_id is null
                    and membership.status = 'active'
                )
              )
          )
        )
      )
  )
  select profile.id
  from public.member_profiles profile
  where profile.chapter_id = any (array(select visible_chapters.id from visible_chapters))
    or profile.id in (select private.chapter_scoped_member_ids(p_role));
end;
$function$;

CREATE OR REPLACE FUNCTION private.steward_assignment_scopes(p_actor uuid, p_chapter text DEFAULT NULL::text)
 RETURNS TABLE(user_id uuid, chapter_id text, role text, unit_id uuid, committee_id uuid, legacy_chapter_coverage boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return query
  select s.user_id,s.chapter_id,s.role,s.unit_id,s.committee_id,s.legacy_chapter_coverage from private.effective_chapter_scopes s where s.user_id=p_actor and (p_chapter is null or s.chapter_id=p_chapter)
  union all
  select s.user_id,s.chapter_id,s.role,s.unit_id,null::uuid,s.legacy_chapter_coverage from private.organization_steward_unit_assignments s where s.user_id=p_actor and (p_chapter is null or s.chapter_id=p_chapter);
end;
$function$;

CREATE OR REPLACE FUNCTION private.unit_staff_capability_allows(p_chapter text, p_unit uuid, p_capability text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_unit is null or private.unit_settings_held()
    or not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      where s.unit_id=p_unit and not s.legacy_chapter_coverage)
    or exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      join private.chapter_role_capabilities cap on cap.role=s.role and cap.capability=p_capability
      left join private.chapter_role_settings setting on setting.chapter_id=p_chapter
        and setting.role=cap.role and setting.capability=cap.capability
      where s.unit_id=p_unit and not s.legacy_chapter_coverage and coalesce(setting.enabled,true)
        and private.unit_capability_enabled(p_chapter,p_unit,s.role,p_capability))
    or private.member_has_chapter_role(p_chapter,array['coordinator','advisor','admin','vp'])
    or exists(select 1 from private.effective_chapter_roles r
      join public.member_chapter_memberships m on m.user_id=r.user_id and m.chapter_id=r.chapter_id and m.status='active'
      where r.user_id=(select auth.uid()) and r.chapter_id=p_chapter and r.role='steward'
        and not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
          where s.role='steward' and not s.legacy_chapter_coverage))
    -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
    or private.group_anchor_covers((select auth.uid()),'steward',p_chapter,null);
$function$;

CREATE OR REPLACE FUNCTION private.unit_staff_member_capability_allows(p_chapter text, p_target uuid, p_capability text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.unit_settings_held()
    or not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      where s.unit_id is not null and not s.legacy_chapter_coverage)
    or exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      join private.chapter_role_capabilities cap on cap.role=s.role and cap.capability=p_capability
      left join private.chapter_role_settings setting on setting.chapter_id=p_chapter
        and setting.role=cap.role and setting.capability=cap.capability
      where s.unit_id is not null and not s.legacy_chapter_coverage and coalesce(setting.enabled,true)
        and private.chapter_unit_has_member(s.unit_id,p_chapter,p_target)
        and private.unit_capability_enabled(p_chapter,s.unit_id,s.role,p_capability))
    or exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      join private.chapter_role_capabilities cap on cap.role=s.role and cap.capability=p_capability
      left join private.chapter_role_settings setting on setting.chapter_id=p_chapter
        and setting.role=cap.role and setting.capability=cap.capability
      join private.chapter_committees committee on committee.id=s.committee_id and committee.chapter_id=p_chapter
      join private.chapter_committee_members cm on cm.committee_id=committee.id and cm.chapter_id=committee.chapter_id
      where s.unit_id is null and cm.user_id=p_target and coalesce(setting.enabled,true)
        and committee.starts_on<=(select private.chapter_local_day(p_chapter)) and (committee.ends_on is null or committee.ends_on>=(select private.chapter_local_day(p_chapter))))
    or private.member_has_chapter_role(p_chapter,array['coordinator','advisor','admin','vp'])
    or exists(select 1 from private.effective_chapter_roles r
      join public.member_chapter_memberships m on m.user_id=r.user_id and m.chapter_id=r.chapter_id and m.status='active'
      where r.user_id=(select auth.uid()) and r.chapter_id=p_chapter and r.role='steward'
        and not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
          where s.role='steward' and not s.legacy_chapter_coverage))
    -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
    or private.group_anchor_covers((select auth.uid()),'steward',p_chapter,null);
$function$;

CREATE OR REPLACE FUNCTION private.workload_rebalancing(p_chapter text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with chapter_scope as materialized (
    select c.organization_id, private.caller_unit_limited_in_chapter(p_chapter) as unit_limited
    from public.chapters c
    where c.id = p_chapter
  ), steward_roster as materialized (
    select distinct p.id as steward_id, p.full_name
    from public.member_profiles p
    cross join chapter_scope
    where p.chapter_id = p_chapter
      -- A steward limited to some units sees itself, the chapter-wide and
      -- organization-wide stewards and the stewards whose unit or committee
      -- scope overlaps its own. An
      -- organization-wide staff grant wins over a unit scope left from before
      -- it was granted.
      and (not chapter_scope.unit_limited
        or p.id = (select auth.uid())
        or exists (
          select 1 from public.organization_role_grants broad
          join public.organization_memberships membership
            on membership.user_id = broad.user_id and membership.organization_id = broad.organization_id
           and membership.status = 'active'
          where broad.user_id = p.id and broad.organization_id = chapter_scope.organization_id
            and broad.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp']))
        -- #9043: a chapter-wide staff grant in this chapter (a role row with no
        -- unit or committee scope for that role, as
        -- private.member_has_chapter_role reads it) wins over a unit steward
        -- scope too.
        or exists (
          select 1 from private.effective_chapter_roles chapter_grant
          join public.member_chapter_memberships chapter_membership
            on chapter_membership.user_id = chapter_grant.user_id
           and chapter_membership.chapter_id = chapter_grant.chapter_id
           and chapter_membership.status = 'active'
          where chapter_grant.user_id = p.id and chapter_grant.chapter_id = p_chapter
            and chapter_grant.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
            and not exists (
              select 1 from private.effective_chapter_scopes grant_scope
              where grant_scope.user_id = chapter_grant.user_id
                and grant_scope.chapter_id = chapter_grant.chapter_id
                and grant_scope.role = chapter_grant.role))
        or not exists (
          select 1 from private.effective_chapter_scopes steward_scope
          where steward_scope.user_id = p.id and steward_scope.chapter_id = p_chapter
            and steward_scope.role = 'steward')
        or exists (
          select 1 from private.effective_chapter_scopes steward_scope
          join private.effective_chapter_scopes caller_scope
            on caller_scope.user_id = (select auth.uid()) and caller_scope.chapter_id = p_chapter
           and (steward_scope.unit_id = caller_scope.unit_id or steward_scope.committee_id = caller_scope.committee_id)
          where steward_scope.user_id = p.id and steward_scope.chapter_id = p_chapter
            and steward_scope.role = 'steward'))
      and (
        (
          chapter_scope.organization_id is not null
          and private.organization_member_roles(
            p.id,
            chapter_scope.organization_id,
            p_chapter
          ) ? 'steward'
        )
        or (
          chapter_scope.organization_id is null
          and exists (
            select 1
            from public.member_roles legacy_role
            where legacy_role.user_id = p.id
              and legacy_role.role = 'steward'
              and (legacy_role.chapter_id is null or legacy_role.chapter_id = p_chapter)
          )
        )
      )
    order by p.full_name, p.id
    limit 50
  ), counts as (
    select s.steward_id, s.full_name,
      pg_catalog.count(c.id)::integer as active,
      pg_catalog.count(c.id) filter (
        where c.deadline between private.local_day(c.time_zone, pg_catalog.now()) and private.local_day(c.time_zone, pg_catalog.now()) + 6)::integer as due_soon,
      pg_catalog.count(c.id) filter (where c.deadline < private.local_day(c.time_zone, pg_catalog.now()))::integer as overdue
    from steward_roster s
    left join public.member_cases c on c.steward_user_id = s.steward_id
      and c.status = 'active' and c.learning_undone_at is null
      and not private.organization_is_platform(c.organization_id)
      and exists (
        select 1 from public.member_profiles owner
        where owner.id = c.user_id and owner.chapter_id = p_chapter)
      -- and counts only the cases of members it may see.
      and (not (select scope.unit_limited from chapter_scope scope) or private.caller_may_see_member(c.user_id))
    group by s.steward_id, s.full_name
  ), mean as (
    select coalesce(pg_catalog.avg(active), 0) as avg_active from counts
  ), ranked_high as (
    select c.*, pg_catalog.row_number() over (order by active desc, overdue desc, steward_id) as rn
    from counts c, mean m where c.active >= pg_catalog.ceil(m.avg_active)::integer + 2
  ), ranked_low as (
    select c.*, pg_catalog.row_number() over (order by active asc, overdue asc, steward_id) as rn
    from counts c, mean m where c.active <= greatest(pg_catalog.floor(m.avg_active)::integer - 1, 0)
  ), suggestions as (
    select h.steward_id as from_id, h.full_name as from_name,
      l.steward_id as to_id, l.full_name as to_name,
      least(greatest((h.active - l.active) / 2, 1), 10)::integer as review_count,
      h.active as from_active, l.active as to_active
    from ranked_high h join ranked_low l using (rn)
    where h.steward_id <> l.steward_id
    order by h.active desc, l.active asc, h.steward_id, l.steward_id
    limit 10
  )
  select pg_catalog.jsonb_build_object(
    'stewards', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', c.steward_id, 'name', c.full_name, 'activeCases', c.active,
      'dueSoon', c.due_soon, 'overdue', c.overdue) order by c.full_name, c.steward_id) from counts c), '[]'::jsonb),
    'suggestions', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'fromUserId', s.from_id, 'fromName', s.from_name,
      'toUserId', s.to_id, 'toName', s.to_name,
      'reviewCount', s.review_count, 'fromActiveCases', s.from_active,
      'toActiveCases', s.to_active) order by s.from_active desc, s.from_id) from suggestions s), '[]'::jsonb)
  );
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
            select 1 from private.effective_chapter_roles chapter_role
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
  -- a legacy role row still counts.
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

    select t.role into locked_caller_role from private.acting_officer_terms t
    join private.active_acting_officers live on live.id=t.id
    where t.user_id=caller and t.chapter_id=caller_chapter
    order by t.role limit 1 for share of t;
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
            select t.role into locked_reviewer_role
            from private.acting_officer_terms t
            join private.active_acting_officers live on live.id=t.id
            where t.user_id=reviewer_value and t.chapter_id=caller_chapter
            order by t.role limit 1 for share of t;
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

    select t.role into locked_caller_role from private.acting_officer_terms t
    join private.active_acting_officers live on live.id=t.id
    where t.user_id=caller and t.chapter_id=caller_chapter
    order by t.role limit 1 for share of t;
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
            select t.role into locked_reviewer_role
            from private.acting_officer_terms t
            join private.active_acting_officers live on live.id=t.id
            where t.user_id=reviewer_value and t.chapter_id=caller_chapter
            order by t.role limit 1 for share of t;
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

CREATE OR REPLACE FUNCTION public.get_chapter_budget_access(p_expected_org uuid, p_expected_chapter text, p_page integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ctx record;
  people jsonb := '[]'::jsonb;
  caller uuid := (select auth.uid());
  chapter text := private.current_member_chapter();
begin
  -- This mount-time capability probe reveals nothing to ordinary members.
  -- Only callers with a chapter grant or explicit office need staff step-up.
  if not exists (select 1 from public.organization_role_grants g
      where g.user_id=caller and g.organization_id=private.current_member_organization() and g.role='admin')
     and not exists (select 1 from private.effective_chapter_roles r
      where r.user_id = caller and r.chapter_id = chapter and r.role in ('vp', 'admin', 'treasurer'))
     and not exists (select 1 from public.member_chapter_memberships m
      where m.user_id = caller and m.chapter_id = chapter and m.status = 'active' and m.budget_office is not null) then
    return pg_catalog.jsonb_build_object('canRead', false, 'canAssign', false, 'members', people);
  end if;
  perform private.member_pin_require_full_session();
  if not private.mfa_satisfied() then raise exception 'MFA required' using errcode = '42501'; end if;
  select * into ctx from private.chapter_budget_context(p_expected_org, p_expected_chapter);
  if p_page is null or p_page < 0 or p_page > 10000 then raise exception 'invalid page' using errcode = '22023'; end if;
  if ctx.can_assign then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', m.user_id, 'name', p.full_name, 'office', m.budget_office) order by m.user_id), '[]'::jsonb)
    into people from (select cm.user_id, cm.budget_office from public.member_chapter_memberships cm
      join public.organization_memberships om on om.user_id = cm.user_id and om.organization_id = ctx.organization_id and om.status = 'active'
      where cm.chapter_id = ctx.chapter_id and cm.status = 'active'
      order by cm.user_id limit 21 offset p_page * 20) m
      join public.member_profiles p on p.id = m.user_id;
  end if;
  return pg_catalog.jsonb_build_object('canRead', ctx.can_read, 'canAssign', ctx.can_assign, 'members', people,
    'legacyRead',exists(select 1 from private.effective_chapter_roles r where r.user_id=caller and r.chapter_id=chapter and r.role='vp') or exists(select 1 from public.member_chapter_memberships m where m.user_id=caller and m.chapter_id=chapter and m.status='active' and m.budget_office is not null));
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_chapter_memberships()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.require_member_session();
  return (
  select coalesce(
    nullif((
      select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'chapterId', c.id,
          'name', c.name,
          'region', c.region,
          'selected', c.id = p.chapter_id,
          'pinned', m.pinned,
          'lastSelectedAt', m.last_selected_at,
          'joinedAt', m.joined_at,
          'organizationId', c.organization_id,
          'roles', coalesce((
            select pg_catalog.jsonb_agg(scoped_role.role order by scoped_role.role)
            from (
              select rc.role
              from private.effective_chapter_roles rc
              where rc.user_id = m.user_id and rc.chapter_id = m.chapter_id
              union
              select g.role
              from public.organization_role_grants g
              where g.user_id = m.user_id
                and c.organization_id is not null
                and g.organization_id = c.organization_id
              union
              select r.role
              from public.member_roles r
              where r.user_id = m.user_id
                and r.chapter_id is null
                and c.organization_id is null
            ) scoped_role
          ), '[]'::jsonb),
          'organizationRoles', coalesce((
            select pg_catalog.jsonb_agg(g.role order by g.role)
            from public.organization_role_grants g
            where g.user_id = m.user_id
              and c.organization_id is not null
              and g.organization_id = c.organization_id
          ), '[]'::jsonb),
          'chapterRoles', coalesce((
            select pg_catalog.jsonb_agg(rc.role order by rc.role)
            from private.effective_chapter_roles rc
            where rc.user_id = m.user_id and rc.chapter_id = m.chapter_id
          ), '[]'::jsonb)
        ) order by m.pinned desc, m.last_selected_at desc nulls last, c.name
      ), '[]'::jsonb)
      from public.member_profiles p
      join public.member_chapter_memberships m
        on m.user_id = p.id and m.status = 'active'
      join public.chapters c on c.id = m.chapter_id
      where p.id = (select auth.uid())
        and private.mfa_satisfied()
        and (
          (
            c.organization_id is not null
            and exists (
              select 1
              from public.organization_memberships om
              join public.organizations o
                on o.id = om.organization_id
               and o.status = 'active'
              where om.user_id = p.id
                and om.organization_id = c.organization_id
                and om.status = 'active'
            )
            and (
              private.current_member_organization() is null
              or c.organization_id = private.current_member_organization()
            )
          )
          or (
            c.organization_id is null
            and private.current_member_organization() is null
            and not exists (
              select 1
              from public.organization_memberships om
              join public.organizations o
                on o.id = om.organization_id
               and o.status = 'active'
              where om.user_id = p.id
                and om.status = 'active'
            )
          )
        )
    ), '[]'::jsonb),
    (
      select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'chapterId', null,
          'name', o.name,
          'region', null,
          'selected', true,
          'pinned', false,
          'lastSelectedAt', null,
          'joinedAt', om.created_at,
          'organizationId', o.id,
          'roles', coalesce((
            select pg_catalog.jsonb_agg(g.role order by g.role)
            from public.organization_role_grants g
            where g.user_id = om.user_id and g.organization_id = o.id
          ), '[]'::jsonb),
          'organizationRoles', coalesce((
            select pg_catalog.jsonb_agg(g.role order by g.role)
            from public.organization_role_grants g
            where g.user_id = om.user_id and g.organization_id = o.id
          ), '[]'::jsonb),
          'chapterRoles', '[]'::jsonb
        )
      ), '[]'::jsonb)
      from public.organization_memberships om
      join public.organizations o
        on o.id = om.organization_id and o.status = 'active'
      where om.user_id = (select auth.uid())
        and om.status = 'active'
        and private.mfa_satisfied()
        and private.current_member_organization() is null
        and not exists (
          select 1
          from public.member_chapter_memberships cm
          where cm.user_id = om.user_id and cm.status = 'active'
        )
        and (
          select pg_catalog.count(*)
          from public.organization_memberships peer
          join public.organizations peer_org
            on peer_org.id = peer.organization_id and peer_org.status = 'active'
          where peer.user_id = om.user_id and peer.status = 'active'
        ) = 1
    ),
    '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_mobile_staff_scope()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  selected_organization_id uuid := private.current_mobile_staff_organization();
  selected_chapter_id text := private.current_member_chapter();
  roles jsonb := '[]'::jsonb;
  chapter_roles jsonb := '[]'::jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authenticated session required' using errcode = '42501';
  end if;
  if (
       (
         selected_organization_id is not null
         and private.staff_mfa_required(selected_organization_id)
       )
       or (
         selected_organization_id is null
         and private.staff_mfa_required()
       )
     )
     and not private.has_second_factor(caller) then
    return pg_catalog.jsonb_build_object(
      'organizationId', selected_organization_id,
      'roles', roles,
      'chapterRoles', chapter_roles,
      'staffAuthorized', false
    );
  end if;
  select coalesce(pg_catalog.jsonb_agg(role_grant.role order by role_grant.role), '[]'::jsonb)
  into roles
  from public.organization_role_grants role_grant
  join public.organization_memberships membership
    on membership.organization_id = role_grant.organization_id
   and membership.user_id = role_grant.user_id
   and membership.status = 'active'
  where role_grant.organization_id = selected_organization_id
    and role_grant.user_id = caller;

  -- Chapter roles remain valid for active legacy chapters that predate the
  -- organization model. For organization-backed chapters, bind the selected
  -- chapter to the same active organization resolved above.
  select coalesce(pg_catalog.jsonb_agg(role_chapter.role order by role_chapter.role), '[]'::jsonb)
  into chapter_roles
  from private.effective_chapter_roles role_chapter
  join public.member_chapter_memberships membership
    on membership.user_id = role_chapter.user_id
   and membership.chapter_id = role_chapter.chapter_id
   and membership.status = 'active'
  join public.chapters chapter
    on chapter.id = role_chapter.chapter_id
  left join public.organizations organization
    on organization.id = chapter.organization_id
  where role_chapter.user_id = caller
    and role_chapter.chapter_id = selected_chapter_id
    and (
      (chapter.organization_id is null and selected_organization_id is null)
      or (
        chapter.organization_id = selected_organization_id
        and organization.status = 'active'
      )
    );

  return pg_catalog.jsonb_build_object(
    'organizationId', selected_organization_id,
    'roles', roles,
    'chapterRoles', chapter_roles,
    'staffAuthorized', (
      pg_catalog.jsonb_array_length(roles) > 0
      or pg_catalog.jsonb_array_length(chapter_roles) > 0
    ),
    -- The floors the server holds for this organization's aggregates, so the
    -- phone's leader screens withhold exactly what the web withholds. No
    -- organization, no floor: the phone then withholds every figure.
    'privacyFloor', case when selected_organization_id is not null
      then private.organization_limit(selected_organization_id, 'limits.analytics.anonymity_floor') end,
    'chapterHealthFloor', case when selected_organization_id is not null
      then private.organization_limit(selected_organization_id, 'limits.analytics.chapter_health_cohort_floor') end
  );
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
  org_restricted_reader boolean;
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
    select 1 from private.effective_chapter_roles g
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
            or exists(select 1 from private.effective_chapter_roles r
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
  org_restricted_reader := private.has_organization_role(org, array['admin','vp']);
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
    select grant_row.chapter_id from private.effective_chapter_roles grant_row
    join public.chapters chapter on chapter.id=grant_row.chapter_id and chapter.organization_id=org
    join public.member_chapter_memberships membership on membership.user_id=grant_row.user_id
      and membership.chapter_id=grant_row.chapter_id and membership.status='active'
    where roster_limited and grant_row.user_id=actor and grant_row.role=any(array['coordinator','advisor','admin','vp'])
      and not exists(select 1 from private.effective_chapter_scopes scope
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
              and (not cs.is_restricted or org_restricted_reader)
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
              from private.effective_chapter_scopes role_scope
              join private.effective_chapter_roles grant_row on grant_row.user_id=role_scope.user_id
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

CREATE OR REPLACE FUNCTION public.get_staff_mfa_standing()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  policy_org uuid := private.current_member_organization();
  holds_role boolean;
  enrolled boolean;
  required boolean;
begin
  if caller is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  perform private.require_member_session();

  required := case
    when policy_org is null then private.staff_mfa_required()
    else private.staff_mfa_required(policy_org)
  end;
  enrolled := private.has_second_factor(caller);

  if policy_org is not null then
    holds_role := exists (
      select 1
      from public.organization_memberships om
      where om.organization_id = policy_org
        and om.user_id = caller
        and om.status = 'active'
        and (
          exists (
            select 1 from public.organization_role_grants g
            where g.organization_id = policy_org and g.user_id = caller
          )
          or exists (
            select 1
            from private.effective_chapter_roles rc
            join public.chapters c
              on c.id = rc.chapter_id and c.organization_id = policy_org
            join public.member_chapter_memberships cm
              on cm.user_id = rc.user_id
             and cm.chapter_id = rc.chapter_id
             and cm.status = 'active'
            where rc.user_id = caller
          )
        )
    );
  else
    holds_role := exists (
      select 1
      from public.member_roles r
      join public.member_profiles p on p.id = r.user_id
      left join public.chapters c on c.id = p.chapter_id
      where r.user_id = caller
        and (c.id is null or c.organization_id is null)
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'requireStaffMfa', required,
    'holdsStaffRole', holds_role,
    'enrolled', enrolled,
    'assured', private.mfa_satisfied(),
    'blocked', required and holds_role and not enrolled
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_case_note_mention_candidates(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_case public.member_cases%rowtype;
  v_chapter text;
begin
  perform private.casework_require_mfa();
  if not private.casework_staff_can_read(p_case_id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  select * into strict v_case from public.member_cases where id = p_case_id;
  -- #8311: the case's own stored chapter, never its owner's selected one.
  v_chapter := v_case.chapter_id;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', eligible.user_id,
      'fullName', eligible.full_name,
      'roles', eligible.roles
    ) order by eligible.full_name, eligible.user_id)
    from (
      select staff.user_id, p.full_name, pg_catalog.to_jsonb(staff.roles) as roles
      from (
        select candidate.user_id,
               array(select held.role from pg_catalog.unnest(private.chapter_staff_roles(candidate.user_id, v_chapter)) held(role)
                     where held.role in ('steward', 'coordinator') order by held.role) as roles
        from (
          select rc.user_id from private.effective_chapter_roles rc
          where rc.chapter_id = v_chapter and rc.role in ('steward', 'coordinator')
          union
          select r.user_id from public.member_roles r
          where r.chapter_id = v_chapter and r.role in ('steward', 'coordinator')
          union
          select g.user_id from public.organization_role_grants g
          join public.chapters ch on ch.id = v_chapter and ch.organization_id = g.organization_id
          where g.role in ('steward', 'coordinator')
        ) candidate
      ) staff
      join public.member_profiles p on p.id = staff.user_id
      where pg_catalog.cardinality(staff.roles) > 0
        and private.case_note_mention_scope_and_identity_allowed(staff.user_id, v_case)
      order by p.full_name, staff.user_id
      limit 200
    ) eligible
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_contract_clause_grievance_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  org uuid := private.mi1_require_selected_organization();
  v_actor uuid := (select auth.uid());
  staff boolean;
  steward_hat boolean;
  coordinator_chapters text[];
  staff_organization uuid;
  organization_officer boolean;
  granted_cases uuid[];
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.is_organization_member(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- A platform organization's per-article case counts are platform results.
  if private.organization_is_platform(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  -- Same clause visibility as public.list_contract_clauses.
  staff := private.has_organization_role(
    org,
    array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  );

  -- Caller-only inputs of the member_cases SELECT policies, resolved once.
  -- mfa_assurance is already satisfied by the gate above.
  steward_hat := coalesce(public.member_has_role(array['steward']), false);
  coordinator_chapters := array(select private.staff_visible_chapter_scope('coordinator'));
  staff_organization := private.current_mobile_staff_organization();
  organization_officer := coalesce(
    private.has_organization_role(staff_organization, array['admin', 'vp']),
    false
  );
  granted_cases := array(
    select g.case_id
    from public.casework_access_grants g
    where g.grantee_user_id = v_actor
      and g.revoked_at is null
  );

  -- Each visible case's articles are normalized and split into tokens ONCE,
  -- then joined to the caller-visible clause articles on equality. The
  -- 20260925110500 body re-ran the regexp_replace for every (clause, case)
  -- pair as a LIKE join filter, so its cost grew with clauses x cases.
  return coalesce((
    with actor_scope as materialized (
    select
      exists(select 1 from (select * from private.steward_assignment_scopes(v_actor,null) where not legacy_chapter_coverage) s where s.user_id=v_actor) as has_scoped_grants,
      -- #8589 stage 148: chapters where the organization steward grant is the
      -- caller's only steward authority take the shared case oracle.
      array(select ch.id from public.chapters ch
        where ch.organization_id=org
          and private.organization_steward_unassigned(v_actor,ch.id)) as unassigned_chapters,
      array(
        select ch.id from public.chapters ch
        left join private.chapter_access_policies target_policy on target_policy.chapter_id=ch.id
        where ch.organization_id=org
          and coalesce(target_policy.steward_grievances,true)
          and (not private.staff_mfa_required(ch.organization_id) or private.has_second_factor(v_actor))
          and (private.chapter_organization_role_allowed(ch.id,array['steward'])
            or private.member_has_chapter_role(ch.id,array['steward'])
            or exists(select 1 from private.effective_chapter_roles r
              join public.chapters source on source.id=r.chapter_id and source.organization_id=ch.organization_id
              join public.member_chapter_memberships actor on actor.chapter_id=r.chapter_id and actor.user_id=r.user_id and actor.status='active'
              join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
              where r.user_id=v_actor and r.role='steward' and private.member_has_chapter_role(r.chapter_id,array['steward'])))
      ) as default_steward_chapters
    ), visible_cases as (
      select cs.id,
             ',' || pg_catalog.regexp_replace(
               pg_catalog.lower(pg_catalog.btrim(cs.articles)),
               '[[:space:]]*[,;/]+[[:space:]]*',
               ',',
               'g'
             ) || ',' as line
      from public.member_cases cs
      left join public.member_profiles case_owner
        on coordinator_chapters <> '{}'::text[]
       and case_owner.id = cs.user_id
      where cs.organization_id = org
        and cs.articles is not null
        and pg_catalog.btrim(cs.articles) <> ''
        and case when (select s.has_scoped_grants from actor_scope s)
          or cs.chapter_id=any((select s.unassigned_chapters from actor_scope s)::text[])
          or exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=cs.id)
        then private.chapter_case_readable(cs)
        else (
          cs.user_id = v_actor
          or (cs.steward_user_id = v_actor and steward_hat)
          or (case_owner.chapter_id = any(coordinator_chapters) and (
            not cs.is_restricted or cs.coordinator_user_id = v_actor
            or (cs.organization_id = staff_organization and organization_officer)
            or cs.id = any(granted_cases)))
          or (not cs.is_restricted
            and cs.chapter_id=any((select s.default_steward_chapters from actor_scope s)::text[])
            and exists(select 1 from public.member_chapter_memberships member
              join public.organization_memberships om on om.user_id=member.user_id and om.organization_id=org and om.status='active'
              where member.user_id=cs.user_id and member.chapter_id=cs.chapter_id and member.status='active'))
        ) end

    ),
    case_articles as (
      select v.id as case_id, token.article
      from visible_cases v
      cross join lateral pg_catalog.unnest(
        pg_catalog.string_to_array(pg_catalog.btrim(v.line, ','), ',')
      ) as token(article)
      where token.article <> ''
    ),
    -- Counted per token before the clause join and materialized, so the join
    -- only ever sees distinct tokens: the planner cannot rescan member_cases
    -- (or re-run the regexp) once per clause article when statistics are thin.
    token_counts as materialized (
      select ca.article, pg_catalog.count(distinct ca.case_id)::integer as n
      from case_articles ca
      group by ca.article
    ),
    visible_articles as (
      select distinct pg_catalog.lower(pg_catalog.btrim(c.article)) as article
      from public.contract_clauses c
      where c.organization_id = org
        and (staff or c.status = 'published')
    )
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'article', counts.article,
      'count', counts.n
    ) order by counts.article)
    from (
      select a.article, t.n
      from visible_articles a
      join token_counts t on t.article = a.article
    ) counts
  ), '[]'::jsonb);
end;

end;
$function$;

CREATE OR REPLACE FUNCTION public.member_has_role(p_roles text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select case
    when (select auth.uid()) is null then false
    when not (select private.mfa_satisfied()) then false
    when not exists (
      select 1
      from public.member_profiles p
      join public.chapters selected on selected.id = p.chapter_id
      join public.organizations selected_org
        on selected_org.id = selected.organization_id
       and selected_org.status = 'active'
      join public.member_chapter_memberships cm
        on cm.user_id = p.id
       and cm.chapter_id = selected.id
       and cm.status = 'active'
      join public.organization_memberships om
        on om.user_id = p.id
       and om.organization_id = selected.organization_id
       and om.status = 'active'
      where p.id = (select auth.uid())
        and selected.organization_id is not null
        and (
          exists (
            select 1
            from public.organization_role_grants organization_role
            where organization_role.organization_id = selected.organization_id
              and organization_role.user_id = p.id
              and organization_role.role = any(p_roles)
          )
          or exists (
            select 1
            from private.effective_chapter_roles chapter_role
            where chapter_role.user_id = p.id
              and chapter_role.chapter_id = selected.id
              and chapter_role.role = any(p_roles)
          )
        )
    ) and not exists (
      select 1
      from public.member_profiles p
      left join public.chapters selected on selected.id = p.chapter_id
      join public.member_roles legacy_role
        on legacy_role.user_id = p.id
       and legacy_role.role = any(p_roles)
      where p.id = (select auth.uid())
        and (select private.current_member_organization()) is null
        and (selected.id is null or selected.organization_id is null)
        and (
          legacy_role.chapter_id is null
          or exists (
            select 1
            from private.effective_chapter_roles chapter_role
            join public.member_chapter_memberships membership
              on membership.user_id = chapter_role.user_id
             and membership.chapter_id = chapter_role.chapter_id
            join public.chapters mapped on mapped.id = chapter_role.chapter_id
            where chapter_role.user_id = legacy_role.user_id
              and chapter_role.role = legacy_role.role
              and mapped.organization_id is null
              and membership.status = 'active'
              and chapter_role.chapter_id = p.chapter_id
          )
        )
    ) then false
    when not (select private.staff_mfa_required()) then true
    else (select private.has_second_factor((select auth.uid())))
  end
  );
end;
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

  update private.acting_officer_terms set ended_at=clock_timestamp(),ended_by=caller,end_reason='offboarded'
    where organization_id=org and p_user_id in (user_id,officer_id)
      and ended_at is null and ends_at>clock_timestamp();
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

CREATE OR REPLACE FUNCTION public.record_member_access_event(p_expected_organization_id uuid, p_subject_user_id uuid, p_action text, p_entity_type text, p_entity_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_require_expected_selected_organization(p_expected_organization_id);
  caller uuid := (select auth.uid());
  selected_chapter text := private.current_member_chapter();
  role text;
  saved public.member_access_events%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  -- #14598: a staff case write records its own updated_case entry in the
  -- write's transaction. A released phone build still sends one after the
  -- write; answer it with the entry this caller already has on record instead
  -- of a second. #14895 (r5o1 of the #14658 gate): this runs before the hat
  -- and role refusals, for a well-formed updated_case on a case only, so a
  -- write the trigger recorded is never reported back to the phone as refused.
  -- #14989: a shared demo persona skips this guard and gets #14734's practice
  -- answer below, as it did before #14895, even with an entry of its own.
  if p_action = 'updated_case'
    and p_entity_type = 'case'
    and p_subject_user_id is not null
    and p_subject_user_id is distinct from caller
    and p_entity_id is not null
    and pg_catalog.char_length(p_entity_id) between 1 and 80
    and not private.is_shared_demo_persona_user(caller)
  then
    select e.* into saved
    from public.member_access_events e
    where e.organization_id = org
      and e.subject_user_id = p_subject_user_id
      and e.actor_user_id = caller
      and e.action = 'updated_case'
      and e.entity_type = 'case'
      and e.entity_id = p_entity_id
      and e.occurred_at > pg_catalog.now() - interval '10 minutes'
    order by e.occurred_at desc
    limit 1;
    if saved.id is not null then
      return pg_catalog.jsonb_build_object('ok', true, 'id', saved.id, 'organizationId', org);
    end if;
  end if;
  if not (
    private.has_organization_role(
      org,
      array['steward', 'coordinator', 'advisor', 'admin', 'vp']
    )
    or (
      selected_chapter is not null
      and exists (
        select 1
        from public.chapters chapter
        where chapter.id = selected_chapter
          and chapter.organization_id = org
      )
      and private.member_has_chapter_staff_grant(
        selected_chapter,
        array['steward', 'coordinator', 'advisor', 'admin', 'vp']
      )
    )
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_subject_user_id is null or p_subject_user_id is not distinct from caller then
    raise exception 'cannot record self access' using errcode = '22023';
  end if;
  if p_action is null or p_action not in ('viewed_profile', 'viewed_case', 'updated_profile', 'updated_case') then
    raise exception 'invalid action' using errcode = '22023';
  end if;
  if p_entity_type is null or p_entity_type not in ('member', 'case') then
    raise exception 'invalid entity' using errcode = '22023';
  end if;
  if (p_action in ('viewed_profile', 'updated_profile') and p_entity_type <> 'member')
    or (p_action in ('viewed_case', 'updated_case') and p_entity_type <> 'case')
    or (p_entity_id is not null and pg_catalog.char_length(p_entity_id) not between 1 and 80)
    or (p_entity_type = 'case' and p_entity_id is null)
  then
    raise exception 'invalid entity' using errcode = '22023';
  end if;
  if not exists (
    select 1
    from public.organization_memberships membership
    where membership.organization_id = org
      and membership.user_id = p_subject_user_id
      and membership.status = 'active'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select hat.role into role
  from (
    select r.role
    from public.organization_role_grants r
    where r.organization_id = org
      and r.user_id = caller
    union
    select rc.role
    from private.effective_chapter_roles rc
    join public.chapters chapter
      on chapter.id = rc.chapter_id
     and chapter.organization_id = org
    join public.member_chapter_memberships m
      on m.user_id = rc.user_id
     and m.chapter_id = rc.chapter_id
     and m.status = 'active'
    where rc.user_id = caller
      and rc.chapter_id = selected_chapter
  ) hat
  where hat.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
    and public.staff_can_see_user(p_subject_user_id, hat.role)
  order by case hat.role
    when 'admin' then 1
    when 'vp' then 2
    when 'coordinator' then 3
    when 'advisor' then 4
    when 'steward' then 5
    else 6
  end
  limit 1;
  if role is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- #14734: a shared SAMPLE demo persona's case entry stays in the visit, as
  -- the website's desks already keep it. The checks above still ran; answer
  -- as recorded and write nothing (no entry, no tenant audit row), so the
  -- shared account's history gains nothing and a released phone build, which
  -- opens a case only after its entry answers, still opens the seeded case.
  if p_entity_type = 'case' and private.is_shared_demo_persona_user(caller) then
    return pg_catalog.jsonb_build_object('ok', true, 'id', null, 'organizationId', org, 'practice', true);
  end if;
  insert into public.member_access_events (
    organization_id, subject_user_id, actor_user_id, actor_role, action, entity_type, entity_id
  ) values (
    org, p_subject_user_id, caller, role, p_action, p_entity_type, nullif(p_entity_id, '')
  )
  returning * into saved;
  perform private.mi1_write_tenant_audit(org, 'member_access_recorded', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'userId', p_subject_user_id,
    'action', p_action,
    'entityType', p_entity_type,
    'entityId', nullif(p_entity_id, '')
  ));
  return pg_catalog.jsonb_build_object('ok', true, 'id', saved.id, 'organizationId', org);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.staff_can_see_user(p_target uuid, p_role text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select case
    when (select auth.uid()) is null or p_target is null or p_role is null or p_role not in ('steward','coordinator','advisor','admin','vp') then false
    when not (select private.mfa_satisfied()) then false
    else exists (
      select 1
      from public.member_profiles target
      join public.chapters target_chapter on target_chapter.id = target.chapter_id
      where target.id = p_target
        and (
          (
            target_chapter.organization_id is not null
            and target_chapter.organization_id = (select private.current_member_organization())
            and (
              (private.chapter_organization_role_allowed(target_chapter.id,array[p_role]) or (p_role='steward' and private.organization_steward_scope_allows((select auth.uid()),target_chapter.id,p_target)))
              or private.member_has_chapter_role(target_chapter.id, array[p_role])
              or exists(select 1 from (select * from private.steward_assignment_scopes((select auth.uid()),null) where not legacy_chapter_coverage) scope where scope.user_id=(select auth.uid()) and scope.role=p_role and private.chapter_scoped_role_allows(scope.chapter_id,p_role,p_target,false))
              -- #9491 S3: the detail twin of private.chapter_scoped_member_ids' anchor arm.
              or (p_role='steward' and exists(select 1 from private.group_anchor_chapters((select auth.uid())) anchor
                where anchor.organization_id=target_chapter.organization_id
                  and private.chapter_scoped_role_allows(anchor.chapter_id,'steward',p_target,false)))
            )
          )
          or (
            target_chapter.organization_id is null
            and (select private.current_member_organization()) is null
            and exists (
              select 1
              from public.member_profiles caller_profile
              left join public.chapters caller_chapter
                on caller_chapter.id = caller_profile.chapter_id
              where caller_profile.id = (select auth.uid())
                and (caller_chapter.id is null or caller_chapter.organization_id is null)
            )
            and (
              not (select private.staff_mfa_required())
              or (select private.has_second_factor((select auth.uid())))
            )
            and exists (
              select 1
              from public.member_roles r
              where r.user_id = (select auth.uid())
                and r.role = p_role
                and (
                  r.chapter_id is null
                  or exists (
                    select 1
                    from private.effective_chapter_roles rc
                    join public.member_chapter_memberships m
                      on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id
                    join public.chapters mapped on mapped.id = rc.chapter_id
                    where rc.user_id = r.user_id
                      and rc.role = r.role
                      and rc.chapter_id = target.chapter_id
                      and mapped.organization_id is null
                      and m.status = 'active'
                  )
                )
            )
          )
        )
    )
  end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.submit_member_request(p_kind text, p_invitee_name text DEFAULT NULL::text, p_invitee_email text DEFAULT NULL::text, p_requested_role text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
  clean_kind text := pg_catalog.btrim(coalesce(p_kind, ''));
  clean_name text := nullif(pg_catalog.btrim(coalesce(p_invitee_name, '')), '');
  clean_email text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_invitee_email, ''))), '');
  clean_role text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_requested_role, ''))), '');
  clean_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  saved public.member_requests%rowtype;
  recipient uuid;
  chapter_name text;
  requester_name text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if org is null or chapter is null or not exists (
    select 1
    from public.chapters c
    join public.organization_memberships om
      on om.organization_id = c.organization_id and om.user_id = caller and om.status = 'active'
    join public.member_chapter_memberships cm
      on cm.chapter_id = c.id and cm.user_id = caller and cm.status = 'active'
    where c.id = chapter and c.organization_id = org
  ) then
    raise exception 'active membership required' using errcode = '42501';
  end if;
  if clean_kind not in ('invitation_suggestion', 'access_request') then
    raise exception 'unknown request kind' using errcode = '22023';
  end if;
  if clean_note is not null and (pg_catalog.char_length(clean_note) > 500
     or clean_note ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]') then
    raise exception 'invalid note' using errcode = '22023';
  end if;
  if clean_kind = 'invitation_suggestion' then
    if clean_name is null or pg_catalog.char_length(clean_name) not between 2 and 120 or clean_name ~ '[[:cntrl:]]' then
      raise exception 'invalid name' using errcode = '22023';
    end if;
    if clean_email is null or pg_catalog.char_length(clean_email) not between 3 and 254
       or clean_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
      raise exception 'invalid email' using errcode = '22023';
    end if;
    clean_role := null;
  else
    if clean_role is null or clean_role not in ('steward', 'coordinator', 'advisor') then
      raise exception 'unknown role' using errcode = '22023';
    end if;
    if exists (
      select 1 from private.effective_chapter_roles rc
      where rc.user_id = caller and rc.chapter_id = chapter and rc.role = clean_role
    ) then
      raise exception 'role already held' using errcode = '22023';
    end if;
    clean_name := null;
    clean_email := null;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-request:' || caller::text, 509));
  -- The same open request from the same person is one request, before any
  -- limit: a retried submission is answered the same way.
  if exists (
    select 1 from public.member_requests r
    where r.requester_user_id = caller and r.chapter_id = chapter and r.kind = clean_kind
      and r.status = 'pending'
      and r.invitee_email is not distinct from clean_email
      and r.requested_role is not distinct from clean_role
  ) then
    return pg_catalog.jsonb_build_object('accepted', true);
  end if;
  if (select pg_catalog.count(*) from public.member_requests r
      where r.requester_user_id = caller and r.status = 'pending') >= 10
     or (select pg_catalog.count(*) from public.member_requests r
         where r.requester_user_id = caller and r.created_at > pg_catalog.now() - interval '24 hours') >= 10 then
    raise exception 'request limit reached' using errcode = '54000';
  end if;

  insert into public.member_requests (
    organization_id, chapter_id, kind, requester_user_id, invitee_name, invitee_email, requested_role, note
  ) values (
    org, chapter, clean_kind, caller, clean_name, clean_email, clean_role, clean_note
  )
  on conflict do nothing
  returning * into saved;

  -- The same pending suggestion or request from the same person is one
  -- request: the answer is the same either way.
  if saved.id is null then
    return pg_catalog.jsonb_build_object('accepted', true);
  end if;

  select c.name into chapter_name from public.chapters c where c.id = chapter;
  select coalesce(p.full_name, 'A member') into requester_name from public.member_profiles p where p.id = caller;
  for recipient in select * from private.member_request_recipients(clean_kind, org, chapter) loop
    if recipient <> caller then
      perform private.notify_member(recipient,
        case clean_kind when 'invitation_suggestion' then 'requests.invitation_suggested' else 'requests.access_requested' end,
        pg_catalog.jsonb_build_object('member', coalesce(requester_name, 'A member'), 'chapter', coalesce(chapter_name, chapter)),
        'general');
    end if;
  end loop;

  return pg_catalog.jsonb_build_object('accepted', true, 'request', private.member_request_json(saved));
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.switch_my_chapter(p_chapter_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  target public.member_chapter_memberships%rowtype;
  chapter_name text;
  target_org uuid;
  current_org uuid;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_chapter_id is null or p_chapter_id = '' then
    raise exception 'chapter required' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-chapter:' || caller::text, 0));
  select * into target
  from public.member_chapter_memberships m
  where m.user_id = caller and m.chapter_id = p_chapter_id and m.status = 'active'
  for update;
  if not found then
    raise exception 'chapter unavailable' using errcode = '42501';
  end if;

  select c.organization_id, c.name into target_org, chapter_name
  from public.chapters c
  where c.id = target.chapter_id;
  current_org := private.current_member_organization();
  if target_org is not null then
    if not exists (
      select 1
      from public.organization_memberships om
      join public.organizations o
        on o.id = om.organization_id
       and o.status = 'active'
      where om.organization_id = target_org
        and om.user_id = caller
        and om.status = 'active'
    ) then
      raise exception 'chapter unavailable' using errcode = '42501';
    end if;
    if current_org is not null and current_org is distinct from target_org then
      raise exception 'foreign chapter switching denied' using errcode = '42501';
    end if;
  elsif current_org is not null then
    raise exception 'foreign chapter switching denied' using errcode = '42501';
  end if;

  update public.member_profiles set chapter_id = target.chapter_id where id = caller;
  update public.member_chapter_memberships
  set last_selected_at = pg_catalog.clock_timestamp()
  where user_id = caller and chapter_id = target.chapter_id;

  return pg_catalog.jsonb_build_object(
    'chapterId', target.chapter_id,
    'name', chapter_name,
    'organizationId', target_org,
    'roles', coalesce((
      select pg_catalog.jsonb_agg(scoped_role.role order by scoped_role.role)
      from (
        select rc.role
        from private.effective_chapter_roles rc
        where rc.user_id = caller and rc.chapter_id = target.chapter_id
        union
        select g.role
        from public.organization_role_grants g
        where g.user_id = caller
          and target_org is not null
          and g.organization_id = target_org
      ) scoped_role
    ), '[]'::jsonb)
  );
end;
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

    select t.role into locked_caller_role from private.acting_officer_terms t
    join private.active_acting_officers live on live.id=t.id
    where t.user_id=caller and t.chapter_id=caller_chapter
    order by t.role limit 1 for share of t;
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
              select t.role into locked_reviewer_role
              from private.acting_officer_terms t
              join private.active_acting_officers live on live.id=t.id
              where t.user_id=reviewer_value and t.chapter_id=caller_chapter
              order by t.role limit 1 for share of t;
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

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash
from private.account_lifecycle_trigger_surface()
where (kind='trigger' and ((table_name='acting_officer_terms' and schema_name='private')
    or object_name='close_acting_officer_terms'))
  or (kind='function' and schema_name in ('private','public') and split_part(object_name,'(',1) in (
    'acting_officer_context','close_acting_officer_terms','list_acting_officers','name_acting_officer','end_acting_officer',
    'account_lifecycle_staff_can_see_chapter',
    'actor_has_chapter_staff_role',
    'actor_role_covers_member',
    'automation_route_effect',
    'automation_v2_case_visible',
    'automation_v3_actor_is_author',
    'automation_v3_appointment_supervisor',
    'automation_v3_source_visible',
    'caller_unit_limited_in_chapter',
    'can_read_restricted_case',
    'case_note_mention_role_covers_member',
    'casework_reminder_owner_can_read',
    'channel_member_can_read_space',
    'chapter_budget_context',
    'chapter_notice_scope_allowed',
    'chapter_office_role_present',
    'chapter_officer_can',
    'chapter_officer_can_for_scope',
    'get_chapter_office_access',
    'chapter_role_scope_expired',
    'chapter_staff_roles',
    'civic_my_orgs',
    'convert_chapter_task_to_template',
    'create_chapter_task_from_template',
    'cross_chapter_peer_holders',
    'event_checkin_staff',
    'get_chapter_budget_access',
    'get_my_chapter_memberships',
    'get_my_mobile_staff_scope',
    'get_organization_analytics_workspace',
    'get_staff_mfa_standing',
    'list_case_note_mention_candidates',
    'list_contract_clause_grievance_counts',
    'member_access_actor_role',
    'member_has_chapter_role',
    'member_has_chapter_staff_grant',
    'member_has_role',
    'member_invitation_chapter_presided',
    'member_peer_staff_eligible',
    'member_pin_ineligibility',
    'member_request_recipients',
    'organization_analytics_readable_cases',
    'organization_coordination_document_allows',
    'organization_steward_unassigned',
    'record_member_access_event',
    'remind_here_staff_reads_space',
    'staff_can_see_user',
    'staff_visible_chapter_scope',
    'staff_visible_member_ids',
    'steward_assignment_scopes',
    'submit_member_request',
    'switch_my_chapter',
    'unit_staff_capability_allows',
    'unit_staff_member_capability_allows',
    'update_chapter_task_template_details',
    'workload_rebalancing',
    'offboard_member'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;

do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'unreviewed account lifecycle changes: %',
      (select string_agg(i.schema_name||'.'||i.table_name||'.'||i.trigger_name,', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$review$;
commit;

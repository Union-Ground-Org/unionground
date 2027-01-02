-- Two records in one file: their functions have nothing in common, and the second
-- part changes three functions that the first only calls.
-- Rollback: supabase/rollback/20261221067268_role_changes_and_first_steward_notices.sql
--
-- PART 1
-- BUG-UNIONGROUND-ROLE-CHANGE-NOT-TOLD-TO-THE-PERSON-20261224 (#15796, Refs #15811)
--
-- A person who is given a role or a region, whose role changes, or who loses one
-- is told, in the transaction that changes it. The notice names the role or the
-- region, the chapter or organization, and who did it. Until now only a role
-- request, a leadership claim and an Admin made alone told the person.
--
-- One notice for each person and change: several roles in one confirmation, an
-- offboarding and a learning-period undo each send one. A save that changes
-- nothing sends none, and nobody is told about their own action. An approved role
-- request sends this notice, which names the role, instead of the one that does
-- not. The notices are kind 'general', like the other notices about roles: a line
-- in Notifications, no email and no push.
--
-- Access history (public.list_my_access_history) returns the role, the place and
-- the region that its entries always held, and the changes of region.
-- Built on the text of 20261221067250 (#15912), whose "byCaseAccess" and neutral
-- "staff" stay as they are. That file has to be on first.
--
-- With #16112, line 4: when an officer is offboarded, each role they hold on the
-- case of a member who moved to another chapter goes to a successor if somebody
-- else covers the case (20261221034050), and is cleared only when nobody does.
-- Until now it was cleared without asking for anybody. The answer and
-- the audit row say how many open cases nobody holds afterwards; the answer names
-- one only to an Admin who can open it, and never a restricted one.
--
-- public.set_member_organization_role refuses a person of the shared demo who gives or
-- takes away the Regional rep role: practice only, before anything is written and
-- without a notice, as 20261221067058 does for a region (Refs #16464). In a bulk change
-- (public.apply_bulk_role_changes) that person gets nothing and cannot be tried again;
-- everybody else's change goes through. Every other role stays as it is in the demo.
-- Still open there: a demo Admin who offboards an ordinary Regional rep
-- (public.offboard_member) ends that role with the others.
--
-- No table, trigger or index changes. An acting officer's term that ends by its
-- date, or because a role or membership changed, sends nothing: the first is no
-- transaction, the second runs in a trigger.
--
-- No row of a member, a case or a notice changes, no table is locked,
-- and signatures, owners and grants of the replaced functions stay as they are.
-- Goes in behind restricted_cases_and_case_assignment_answers:
-- it extends its private.learning_undo_case_assignment by one line (#15957), asks
-- its private.case_on_own_list, and keeps what it closed in
-- private.member_offboarding_state (#16158).
--
-- PART 2
-- UX-UNIONGROUND-WEB-GRIEVANCE-PAGES-SMALL-WORD-FAULTS-20261225 (Refs #15869), word fault 3
--
-- A member read "There is a change of Steward on your case" also when their case
-- got its first Steward. That notice has its own key and words now,
-- case.steward_first. A case that lost its Steward and gets another one reads the
-- same: it has a Steward now. One Steward after another stays a change, and so
-- does a case that is left without one.
--
-- A save that gives one case of a member its first Steward and changes another's
-- sends the one notice for several changes, whichever case comes first.
--
-- Two functions know the member's notice by its key and learn the second one:
-- * private.notify_case_assignments answers the save. Without this the page would
--   ask the coordinator to tell a member who has the notice already.
-- * private.merge_case_member_notices puts one notice in the place of several of
--   one save, for example a macro that assigns a Steward and writes a note.
--
-- It stands on the text of private.notify_case_assignments of the file named in
-- part 1. The website knows the key (#16729). No table, trigger, grant or row of a case changes.
--
-- To part 1 of the file named in part 1: private.casework_reminder_owner_can_read
-- also decides whom a report about a post in a case's thread reaches
-- (private.channel_report_reaches). A test for the whole union's coordinator is
-- added with this file; the function does not change.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.set_member_access_role(uuid,text,text,boolean,uuid,uuid)', '70a9f4f1d2a60016f874d331b4cb7d82'),
    ('public.set_member_chapter_role(uuid,text,text,boolean)', '640aea2a0cf8a3b7affa02c72b6d71c4'),
    ('public.set_member_organization_role(uuid,text,boolean)', '6c8893989f7a969f615214caaa3edb94'),
    ('public.apply_bulk_role_changes(jsonb,text)', 'a8e8f885bfe0f966de5e354fa191e4d5'),
    ('public.offboard_member(uuid,jsonb,text)', 'e933f3a050261b9eb87a19603a18786d'),
    ('public.decide_member_request(uuid,text,uuid)', '3d146d589eb83f537e21ef7c5a51b78d'),
    ('public.set_organization_group_role_anchor(uuid,uuid,text,uuid,boolean)', '94969be4d4c780323ef137bb9bf8a333'),
    ('public.name_acting_officer(text,uuid,uuid,text,text,date,date)', '2f5ca440178b8a8f44ac59e0d8129f9b'),
    ('public.end_acting_officer(text,uuid)', 'b0dd73f6fb0c0f465711a75082b39fe4'),
    ('public.list_my_access_history(integer)', '6c12e6e09aa6bef6e11883250aead025'),
    ('private.learning_undo_chapter_role(text,jsonb)', '7de77c0a4e6af7f224ccc60b7388404b'),
    ('private.learning_undo_organization_role(text,jsonb)', '2e3a2ef5e6c23aaf0166c432ef5440ef'),
    ('private.member_offboarding_state(uuid,uuid)', '46fc7a5287856097a4772abf0964e339'),
    ('private.learning_undo_case_assignment(text,jsonb)', 'ddf0fef5f8da5374b400d6d0149ca79a')
  ) v(signature, digest) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature)) is distinct from reviewed.digest then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('private.notify_member_of_case_steward()', 'a75703532168255636e22de75a0a02f4'),
    ('private.notify_case_assignments(jsonb,uuid[])', '6a0648e20ec0e5aafc9c0dab03e66f64'),
    ('private.merge_case_member_notices(uuid)', 'da0fa8447e2bcee663c01df916a68487')
  ) v(signature, digest) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature)) is distinct from reviewed.digest then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

-- PART 1: a person is told about their roles (#15796, line 4 of #16112)

insert into private.notification_copy (key, lang, title, body) values
  ('role.given', 'en', 'You now have the {role} role in {place}', '{name} gave you this role. Access history on the website shows every change to your roles.'),
  ('role.given', 'es', 'Ahora tienes el rol de {role} en {place}', '{name} te dio este rol. El Historial de acceso del sitio web muestra cada cambio en tus roles.'),
  ('role.given.regional_rep', 'en', 'You now have the {role} role in {place}', '{name} gave you this role. An Advisor or an Admin assigns your region.'),
  ('role.given.regional_rep', 'es', 'Ahora tienes el rol de {role} en {place}', '{name} te dio este rol. Quien tenga el rol de Asesor/a o Administrador/a asigna tu región.'),
  ('role.changed', 'en', 'Your {role} role in {place} changed', '{name} changed what it covers. It now covers {scope}.'),
  ('role.changed', 'es', 'Cambió tu rol de {role} en {place}', '{name} cambió su alcance. Ahora cubre {scope}.'),
  ('role.ended', 'en', 'Your {role} role in {place} has ended', '{name} ended it. You are still a member. An Admin can tell you more.'),
  ('role.ended', 'es', 'Terminó tu rol de {role} en {place}', '{name} le puso fin. Sigues siendo miembro. Quien tenga el rol de Administrador/a puede decirte más.'),
  ('role.all_ended', 'en', 'Your staff roles in {place} have ended', '{name} ended them. You are still a member. An Admin can tell you more.'),
  ('role.all_ended', 'es', 'Terminaron tus roles de personal en {place}', '{name} les puso fin. Sigues siendo miembro. Quien tenga el rol de Administrador/a puede decirte más.'),
  ('role.several', 'en', 'Several of your roles in {place} changed', '{name} changed them. Access history on the website shows each one.'),
  ('role.several', 'es', 'Cambiaron varios de tus roles en {place}', '{name} los cambió. El Historial de acceso del sitio web muestra cada uno.'),
  ('role.region_given', 'en', 'You now cover {region} as {role}', '{name} gave you this region in {place}. Access history on the website shows every change to your roles.'),
  ('role.region_given', 'es', 'Ahora cubres {region} como {role}', '{name} te asignó esta región en {place}. El Historial de acceso del sitio web muestra cada cambio en tus roles.'),
  ('role.region_ended', 'en', 'You no longer cover {region} as {role}', '{name} took this region in {place} from you. An Admin can tell you more.'),
  ('role.region_ended', 'es', 'Ya no cubres {region} como {role}', '{name} te quitó esta región en {place}. Quien tenga el rol de Administrador/a puede decirte más.'),
  ('role.acting_given', 'en', 'You are named acting {role} in {place}', '{name} named you. The days: {days}.'),
  ('role.acting_given', 'es', 'Tienes el cargo interino de {role} en {place}', '{name} te nombró. Los días: {days}.'),
  ('role.acting_ended', 'en', 'Your time as acting {role} in {place} has ended', '{name} ended it early. An Admin can tell you more.'),
  ('role.acting_ended', 'es', 'Terminó tu cargo interino de {role} en {place}', '{name} le puso fin antes de la fecha. Quien tenga el rol de Administrador/a puede decirte más.'),
  ('role.undone', 'en', 'A change to your roles was undone', '{name} undid a practice change. Access history on the website shows the changes to your roles.'),
  ('role.undone', 'es', 'Se deshizo un cambio en tus roles', '{name} deshizo un cambio de práctica. El Historial de acceso del sitio web muestra los cambios en tus roles.'),
  ('case.steward.undone', 'en', 'A practice change to your cases was undone', 'Open the Casework desk to see the cases you have now.'),
  ('case.steward.undone', 'es', 'Se deshizo un cambio de práctica en tus casos', 'Abre el Escritorio de casos para ver los que tienes ahora.'),
  ('case.coordinator.undone', 'en', 'A practice change to your cases was undone', 'Open the Case queue to see the cases you have now.'),
  ('case.coordinator.undone', 'es', 'Se deshizo un cambio de práctica en tus casos', 'Abre la Cola de casos para ver los que tienes ahora.')
on conflict (key, lang) do update set title = excluded.title, body = excluded.body;

create function private.member_offboarding_case_role_passes(p_case public.member_cases, p_role text, p_leaving uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select private.member_offboarding_live_member(p_case.organization_id, p_case.chapter_id, p_case.user_id)
    -- #16112: the member left the chapter and is still in the union. Whoever
    -- covers the whole chapter can take the case (#15854), if there is anybody.
    -- Only a role of their own counts: an acting officer's term can end with
    -- the very role being removed, and the directory does not offer them. The
    -- case's own member is not asked to take it.
    or exists (
      select 1 from (
        select r.user_id from public.member_role_chapters r
        where r.chapter_id = p_case.chapter_id and r.role = p_role
        union
        select g.user_id from public.organization_role_grants g
        where g.organization_id = p_case.organization_id and g.role = p_role
        union
        select a.user_id from private.organization_group_steward_roots a
        where a.organization_id = p_case.organization_id and a.role = p_role
      ) held
      where held.user_id <> p_leaving and held.user_id <> p_case.user_id
        and private.role_covers_case(held.user_id, p_role, p_case.chapter_id, p_case.user_id));
$function$;
revoke all on function private.member_offboarding_case_role_passes(public.member_cases,text,uuid) from public, anon, authenticated, service_role;
comment on function private.member_offboarding_case_role_passes(public.member_cases,text,uuid) is
  '#16112: true when the role an offboarded person holds on this open case can go to somebody else: always while the member is in the chapter, otherwise only when another person, by a role of their own and not the case''s member, covers the case (private.role_covers_case). Internal.';

create function private.role_name(p_role text, p_lang text)
returns text language sql immutable set search_path = '' as $function$
  -- The names of standards 2.3, as the website's access.role labels.
  select case p_role
    when 'steward' then case when p_lang = 'es' then 'Delegado/a' else 'Steward' end
    when 'coordinator' then case when p_lang = 'es' then 'Coordinador/a de quejas' else 'Grievance coordinator' end
    when 'regional_rep' then case when p_lang = 'es' then 'Representante regional' else 'Regional rep' end
    when 'advisor' then case when p_lang = 'es' then 'Asesor/a' else 'Advisor' end
    when 'admin' then case when p_lang = 'es' then 'Administrador/a' else 'Admin' end
    when 'vp' then case when p_lang = 'es' then 'Presidente/a' else 'President' end
    when 'secretary' then case when p_lang = 'es' then 'Secretario/a' else 'Secretary' end
    when 'records' then case when p_lang = 'es' then 'Solo registros' else 'Records only' end
    when 'treasurer' then case when p_lang = 'es' then 'Tesorero/a' else 'Treasurer' end
    when 'roster' then case when p_lang = 'es' then 'Encargado/a de la lista' else 'Roster officer' end
    else p_role end;
$function$;
revoke all on function private.role_name(text,text) from public, anon, authenticated, service_role;
comment on function private.role_name(text,text) is '#15796: the one name of each role in the reader''s language, for notices. Internal.';

create function private.notify_role_change(p_user uuid, p_key text, p_role text, p_place text, p_words jsonb default null)
returns void language plpgsql volatile security definer set search_path = '' as $function$
begin
  if p_user is null or p_user is not distinct from (select auth.uid()) then
    return;
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  lang text;
  giver text;
  notice_key text := p_key;
  words jsonb;
begin
  -- A person who reads about the same change in another notice gets only that
  -- one, and one transaction never repeats a notice (an undo in several steps).
  if exists (
    select 1 from public.member_notifications n
    where n.user_id = p_user and n.created_at = pg_catalog.now()
      and (n.copy_key in ('admin.granted_alone', 'governance.leadership_claim.granted') or (p_key = 'role.undone' and n.copy_key = p_key))
  ) then
    return;
  end if;
  select coalesce(p.language, 'en') into lang from public.member_profiles p where p.id = p_user;
  select nullif(pg_catalog.btrim(p.full_name), '') into giver from public.member_profiles p where p.id = (select auth.uid());
  if p_key = 'role.given' and p_role = 'regional_rep' then
    notice_key := 'role.given.regional_rep';
  end if;
  words := coalesce(p_words, '{}'::jsonb);
  if words ? 'from' then
    words := (words - 'from' - 'through') || pg_catalog.jsonb_build_object('days',
      private.contract_notice_date((words ->> 'from')::date, lang) || case when lang = 'es' then ' al ' else ' through ' end
        || private.contract_notice_date((words ->> 'through')::date, lang));
  end if;
  -- The giver goes in last under "name", so that no other word can stand in for it
  -- and deleting their account clears it (#15601).
  perform private.notify_member(p_user, notice_key, pg_catalog.jsonb_strip_nulls(words || pg_catalog.jsonb_build_object(
    'role', private.role_name(p_role, lang), 'place', p_place,
    'name', coalesce(giver, case when lang = 'es' then 'Una persona de tu sindicato' else 'Someone in your union' end))), 'general');
end;
end;
$function$;
revoke all on function private.notify_role_change(uuid,text,text,text,jsonb) from public, anon, authenticated, service_role;

comment on function private.notify_role_change(uuid,text,text,text,jsonb) is
  '#15796: the one writer of notices about a role or a region given, changed or ended. Names the role, the place and who changed it, in the reader''s language; never to the person who makes the change. Internal.';

create function private.notify_case_assignment_undone(p_case_id uuid, p_stewards uuid[], p_coordinators uuid[])
returns void language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  actor uuid := (select auth.uid());
  undone public.member_cases%rowtype;
  concerned record;
  listed text;
begin
  -- The member hears of a change of Steward from the history row (#14158).
  select c.* into undone from public.member_cases c where c.id = p_case_id;
  if not found then return; end if;
  for concerned in
    select distinct on (person) person, part, person is not distinct from holder as holds from (
      select person, 1 as place, 'steward' as part, p_stewards[2] as holder from pg_catalog.unnest(p_stewards) person where p_stewards[1] is distinct from p_stewards[2]
      union all
      select person, 2, 'coordinator', p_coordinators[2] from pg_catalog.unnest(p_coordinators) person where p_coordinators[1] is distinct from p_coordinators[2]
    ) people where person is not null and person is distinct from actor
    order by person, place
  loop
    -- #15957: whoever has the case back is told where it shows, as with an
    -- assignment, also when no list of theirs shows it.
    listed := case when concerned.holds then private.case_on_own_list(concerned.person, concerned.part, undone) else 'here' end;
    if not exists (select 1 from public.member_notifications n
        where n.user_id = concerned.person and n.created_at = pg_catalog.now()
          and (n.copy_key like 'case.%.undone' or n.copy_key like 'case.%.assigned.%'))
       and private.actor_has_chapter_staff_role(concerned.person, undone.chapter_id) then
      perform private.notify_member(concerned.person, 'case.' || concerned.part
        || case when listed = 'here' then '.undone' else '.assigned.' || listed end, '{}'::jsonb, 'cases');
    end if;
  end loop;
end;
end;
$function$;
revoke all on function private.notify_case_assignment_undone(uuid,uuid[],uuid[]) from public, anon, authenticated, service_role;

comment on function private.notify_case_assignment_undone(uuid,uuid[],uuid[]) is
  '#15811, #15796: one notice for each Steward or Grievance coordinator whose case assignment a learning-period undo takes back. Internal.';

create or replace function public.set_member_access_role(p_user uuid, p_chapter text, p_role text, p_enabled boolean, p_unit uuid default null, p_committee uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid(),p_user],array[]::uuid[]);
declare
  role_key text := p_user::text || ':' || p_role || ':' || p_chapter;
  before_state jsonb;
  existing_steward boolean;
  org uuid;
  role_rows integer := 0;
  changed boolean := false;
  as_advisor boolean := false;
  after_state jsonb;
  earlier_unit uuid;
  scope_name text;
begin
  if not private.mfa_satisfied() or not (private.chapter_access_leadership(p_chapter) or (p_role in ('steward','coordinator','advisor') and private.advisor_reaches_chapter(p_chapter))) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:'||private.current_member_organization()::text,509));
  if not private.mfa_satisfied() or not (private.chapter_access_leadership(p_chapter) or (p_role in ('steward','coordinator','advisor') and private.advisor_reaches_chapter(p_chapter))) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  org:=private.current_member_organization();
  -- #14661: an Advisor in reach (see private.advisor_reaches_chapter) passes
  -- for Steward, Grievance coordinator and Advisor; an Admin keeps the Admin path.
  as_advisor := p_role in ('steward','coordinator','advisor')
    and not (private.has_organization_role(org,array['admin'])
      or (p_chapter is not distinct from private.current_member_chapter() and private.member_has_chapter_role(p_chapter,array['admin'])))
    and private.advisor_reaches_chapter(p_chapter);
  if not private.has_organization_role(org,array['admin']) and not as_advisor and p_chapter is distinct from private.current_member_chapter() then
    raise exception 'own chapter required' using errcode='42501';
  end if;
  if as_advisor and p_user = auth.uid() then
    raise exception 'an Advisor cannot change their own roles' using errcode='42501';
  end if;
  if p_role='steward' and coalesce(p_enabled,false) and (p_unit is null or p_committee is not null) then
    raise exception 'steward requires one chapter unit' using errcode='22023';
  end if;
  if p_unit is not null and p_committee is not null then raise exception 'choose one role scope' using errcode='22023'; end if;
  if (p_unit is not null or p_committee is not null) and p_role not in ('steward','coordinator','advisor','secretary','records') then raise exception 'role does not support that scope' using errcode='22023'; end if;
  if p_unit is not null and not exists(select 1 from private.chapter_units where id=p_unit and chapter_id=p_chapter) then raise exception 'unit outside chapter' using errcode='42501'; end if;
  if p_committee is not null and not exists(select 1 from private.chapter_committees where id=p_committee and chapter_id=p_chapter) then raise exception 'committee outside chapter' using errcode='42501'; end if;
  -- #8589 round 1: while an organization steward grant survives, the chapter
  -- steward unit is what limits it here; refuse removing it with a clear answer.
  if p_role='steward' and not coalesce(p_enabled,false)
     and exists(select 1 from public.organization_role_grants where organization_id=org and user_id=p_user and role='steward') then
    raise exception 'revoke the organization steward grant through organization administration' using errcode='22023';
  end if;
  -- Existing organization-only stewards keep their organization grant.
  -- This path can only update a migrated assignment, never create one.
  if p_role='steward' and exists(select 1 from private.organization_steward_unit_assignments
      where user_id=p_user and chapter_id=p_chapter and organization_id=org) then
    if not coalesce(p_enabled,false) then
      raise exception 'revoke the organization steward grant through organization administration' using errcode='22023';
    end if;
    if not exists(select 1 from public.organization_memberships
        where organization_id=org and user_id=p_user and status='active') then
      raise exception 'active organization membership required' using errcode='42501';
    end if;
    select unit_id into earlier_unit from private.organization_steward_unit_assignments
      where user_id=p_user and chapter_id=p_chapter and organization_id=org;
    update private.organization_steward_unit_assignments
      set unit_id=p_unit,legacy_chapter_coverage=false
      where user_id=p_user and chapter_id=p_chapter and organization_id=org;
    insert into public.member_admin_audit(actor,action,target_user,detail)
      values(auth.uid(),'role_scope_updated',p_user,pg_catalog.jsonb_build_object(
        'chapterId',p_chapter,'role','steward','unitId',p_unit,
        'organizationGrantBacked',true,'legacyChapterCoverage',false,'enabled',true));
    if earlier_unit is distinct from p_unit then
      perform private.notify_role_change(p_user,'role.changed','steward',(select c.name from public.chapters c where c.id = p_chapter),
        pg_catalog.jsonb_build_object('scope',(select u.name from private.chapter_units u where u.id=p_unit)));
    end if;
    return pg_catalog.jsonb_build_object('updated',true);
  end if;
  before_state := private.learning_membership_state('public.member_role_chapters', role_key);
  -- The inner role change leaves its journalling to this call, which
  -- journals the role and its scope as one change below.
  perform pg_catalog.set_config('sg.learning_role_scope_writer', '1', true);
  if p_role='steward' and coalesce(p_enabled,false) then
    if not exists(select 1 from public.member_chapter_memberships where user_id=p_user and chapter_id=p_chapter and status='active')
       or not exists(select 1 from public.organization_memberships where user_id=p_user and organization_id=org and status='active') then
      raise exception 'active membership required' using errcode='22023';
    end if;
    -- #8589 stage 148: only a steward grant in this chapter is existing
    -- authority. The organization grant alone is not (a migrated assignment
    -- was updated above), so a first assignment needs an Admin.
    existing_steward:=exists(select 1 from public.member_role_chapters where user_id=p_user and chapter_id=p_chapter and role='steward');
    -- The new chapter-lead path only narrows an existing steward's scope.
    -- A fresh role still requires the same admin authority as the nested setter
    -- (an Admin, or an Advisor in reach since #14661).
    if not existing_steward and not (private.has_organization_role(org,array['admin']) or private.member_has_chapter_role(p_chapter,array['admin']) or as_advisor) then
      raise exception 'admin required for a new steward grant' using errcode='42501';
    end if;
    insert into public.member_roles(user_id,role,chapter_id,granted_by)
    values(p_user,'steward',p_chapter,auth.uid()) on conflict(user_id,role) do nothing;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    insert into public.member_role_chapters(user_id,role,chapter_id,granted_by)
    values(p_user,'steward',p_chapter,auth.uid()) on conflict(user_id,role,chapter_id) do nothing;
    get diagnostics role_rows = row_count;
    changed := changed or role_rows > 0;
    if not existing_steward then
      insert into public.member_admin_audit(actor,action,target_user,detail)
      values(auth.uid(),'grant_role',p_user,pg_catalog.jsonb_build_object('chapterId',p_chapter,'role','steward','changed',changed));
    end if;
  else
    perform public.set_member_chapter_role(p_user,p_chapter,p_role,p_enabled);
  end if;
  perform pg_catalog.set_config('sg.learning_role_scope_writer', '', true);
  if coalesce(p_enabled,false) and (p_unit is not null or p_committee is not null) then
    insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id,committee_id)
    values(p_user,p_chapter,p_role,p_unit,p_committee)
    on conflict(user_id,chapter_id,role) do update set unit_id=excluded.unit_id,committee_id=excluded.committee_id,legacy_chapter_coverage=false;
  else
    delete from private.chapter_role_scopes where user_id=p_user and chapter_id=p_chapter and role=p_role;
  end if;
  insert into public.member_admin_audit(actor,action,target_user,detail) values(auth.uid(),'role_scope_updated',p_user,
    pg_catalog.jsonb_build_object('chapterId',p_chapter,'role',p_role,'unitId',p_unit,'committeeId',p_committee,'enabled',coalesce(p_enabled,false)));
  -- #15796: one notice for the role and its scope together, and none when the
  -- person already held exactly this.
  after_state := private.learning_membership_state('public.member_role_chapters', role_key);
  if after_state is distinct from before_state then
    scope_name := coalesce((select u.name from private.chapter_units u where u.id=p_unit),
      (select k.name from private.chapter_committees k where k.id=p_committee), (select c.name from public.chapters c where c.id = p_chapter));
    perform private.notify_role_change(p_user,
      case when not coalesce((after_state ->> 'granted')::boolean, false) then 'role.ended'
        when not coalesce((before_state ->> 'granted')::boolean, false) then 'role.given' else 'role.changed' end,
      p_role, (select c.name from public.chapters c where c.id = p_chapter), pg_catalog.jsonb_build_object('scope', scope_name));
  end if;
  if not coalesce((before_state ->> 'granted')::boolean, false) and coalesce(p_enabled, false) then
    perform private.learning_membership_journal('chapter_role_grant', 'public.member_role_chapters', role_key, before_state);
  elsif not coalesce(p_enabled, false) then
    perform private.learning_membership_journal('chapter_role_revoke', 'public.member_role_chapters', role_key, before_state);
  else
    perform private.learning_membership_journal('chapter_role_scope', 'public.member_role_chapters', role_key, before_state);
  end if;
  return pg_catalog.jsonb_build_object('updated',true);
end;
end;
$function$;
revoke all on function public.set_member_access_role(uuid,text,text,boolean,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.set_member_access_role(uuid,text,text,boolean,uuid,uuid) to authenticated;

create or replace function public.set_member_chapter_role(p_user_id uuid, p_chapter_id text, p_role text, p_enabled boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid(),p_user_id],array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target_org uuid;
  org_admin boolean;
  chapter_admin boolean;
  as_advisor boolean;
  role_key text := p_user_id::text || ':' || p_role || ':' || p_chapter_id;
  before_state jsonb;
  role_rows integer := 0;
  changed boolean := false;
begin
  if caller is null then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('steward', 'organizer', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp', 'secretary', 'records', 'treasurer', 'roster') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  select c.organization_id into target_org
  from public.chapters c
  where c.id = p_chapter_id;
  if target_org is null then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  -- #14531: the roster office is granted and revoked only from a full session
  -- at aal2 with a second factor, and granted only while its switch is on
  -- (held means it does not exist).
  if p_role = 'roster' then
    perform private.member_pin_require_full_session();
    if not private.roster_office_session() then
      raise exception 'second factor required' using errcode = '42501';
    end if;
    if coalesce(p_enabled, false)
       and not private.organization_feature_enabled(target_org, 'features.member_invitations.roster_office') then
      raise exception 'unknown role' using errcode = '22023';
    end if;
  end if;

  -- #14659: a Regional rep is given a region, never a
  -- chapter. Granting the chapter role is refused before any lock or write;
  -- removing an old chapter grant still works.
  if p_role='regional_rep' and p_enabled is distinct from false then
    raise exception 'A Regional rep is given a region by an Advisor or admin, not a chapter. Nothing was changed.' using errcode='22023';
  end if;
  if p_role='regional_rep' then
    perform private.require_region_manager(target_org,p_role);
    if p_user_id=caller or p_enabled is null then
      raise exception 'another active member required' using errcode='42501';
    end if;
  end if;
  -- Reject implausible callers without letting them wait on an admin lock.
  org_admin := (private.has_organization_role(target_org, array['admin']) or (p_role='regional_rep' and private.has_organization_role(target_org, array['advisor'])));
  chapter_admin := not org_admin
    and p_chapter_id is not distinct from private.current_member_chapter()
    and (private.member_has_chapter_role(p_chapter_id, array['admin']) or (p_role in ('secretary','records','treasurer') and private.member_has_chapter_role(p_chapter_id,array['vp'])));
  -- #14661: an Advisor gives and removes
  -- Steward, Grievance coordinator and Advisor in every chapter they reach (an
  -- organization-wide Advisor the whole local, a chapter Advisor their own
  -- chapter), never Admin or an office, and never their own roles.
  as_advisor := not org_admin and not chapter_admin
    and p_role in ('steward','coordinator','advisor')
    and private.advisor_reaches_chapter(p_chapter_id);
  if not (org_admin or chapter_admin or as_advisor) then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  if as_advisor and p_user_id = caller then
    raise exception 'an Advisor cannot change their own roles' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || target_org::text, 509));

  -- All authoritative authorization and target-membership checks occur after
  -- the tenant authorization lock. This prevents a queued chapter-admin grant
  -- from restoring authority revoked by the transaction ahead of it.
  org_admin := (private.has_organization_role(target_org, array['admin']) or (p_role='regional_rep' and private.has_organization_role(target_org, array['advisor'])));
  chapter_admin := not org_admin
    and p_chapter_id is not distinct from private.current_member_chapter()
    and (private.member_has_chapter_role(p_chapter_id, array['admin']) or (p_role in ('secretary','records','treasurer') and private.member_has_chapter_role(p_chapter_id,array['vp'])));
  -- #14661: an Advisor gives and removes
  -- Steward, Grievance coordinator and Advisor in every chapter they reach (an
  -- organization-wide Advisor the whole local, a chapter Advisor their own
  -- chapter), never Admin or an office, and never their own roles.
  as_advisor := not org_admin and not chapter_admin
    and p_role in ('steward','coordinator','advisor')
    and private.advisor_reaches_chapter(p_chapter_id);
  if not (org_admin or chapter_admin or as_advisor) then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  if as_advisor and p_user_id = caller then
    raise exception 'an Advisor cannot change their own roles' using errcode = '42501';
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
  -- #15796: the person learns of a role really given or ended here. A caller that
  -- sets its scope as well tells them itself.
  if coalesce(pg_catalog.current_setting('sg.learning_role_scope_writer', true), '') <> '1'
     and coalesce((before_state ->> 'granted')::boolean, false) is distinct from coalesce(p_enabled, false) then
    perform private.notify_role_change(p_user_id, case when coalesce(p_enabled, false) then 'role.given' else 'role.ended' end,
      p_role, (select c.name from public.chapters c where c.id = p_chapter_id));
  end if;
  return pg_catalog.jsonb_build_object(
    'userId', p_user_id, 'chapterId', p_chapter_id, 'role', p_role,
    'enabled', coalesce(p_enabled, false));
end;
end;
$function$;
revoke all on function public.set_member_chapter_role(uuid,text,text,boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_member_chapter_role(uuid,text,text,boolean) to authenticated;

create or replace function public.set_member_organization_role(p_user_id uuid, p_role text, p_enabled boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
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
    if private.is_shared_demo_persona_user(caller) then
      raise exception 'Shared demo regions are practice only.' using errcode='42501', hint='shared-demo-practice-only';
    end if;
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
    -- #15796: tell the person, once, about a role really given or ended.
    perform private.notify_role_change(p_user_id, case when coalesce(p_enabled, false) then 'role.given' else 'role.ended' end,
      p_role, (select o.name from public.organizations o where o.id = target_org));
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
revoke all on function public.set_member_organization_role(uuid,text,boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_member_organization_role(uuid,text,boolean) to authenticated;

create or replace function public.apply_bulk_role_changes(p_changes jsonb, p_expected text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  if pg_catalog.jsonb_typeof(p_changes) is distinct from 'array' or p_changes = '[]'::jsonb then
    raise exception 'role changes required' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_changes) > 500 then
    raise exception 'at most 500 changes per confirmation' using errcode = '22023';
  end if;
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
  if exists (select 1 from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid)
             group by x."userId" having pg_catalog.count(*) > 20) then
    raise exception 'at most 20 changes per person' using errcode = '22023';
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
              -- Fail closed even if a future preview admits an unlisted cascade.
              if phase = 'remove' and (item.role = 'steward'
                 or (item.scope = 'organization' and item.role = 'regional_rep')) then
                raise exception 'assignment removal outside bulk changes' using errcode = '22023';
              end if;
              -- #16464: as public.set_member_organization_role, for this person only.
              if item.scope = 'organization' and item.role = 'regional_rep' and private.is_shared_demo_persona_user(caller) then
                raise exception 'Shared demo regions are practice only.' using errcode = '42501', hint = 'shared-demo-practice-only';
              end if;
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
            -- The only deferred check bulk can trip must run inside this
            -- person's savepoint, before any success is recorded.
            set constraints public.z97_chapter_keeps_an_admin immediate;
            set constraints public.z97_chapter_keeps_an_admin deferred;
          exception when integrity_constraint_violation or insufficient_privilege or invalid_parameter_value or raise_exception then
            failure := case when sqlerrm in ('cannot remove the last organization admin', 'cannot remove the last chapter admin', 'Shared demo regions are practice only.')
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
      pg_catalog.bool_or(x.retry is false) as nonretryable,
      coalesce(pg_catalog.min(x.reason) filter (where x.retry is false), failed ->> x."userId"::text,
        pg_catalog.min(x.reason) filter (where x.status = 'refused' and x.reason <> 'another change for this person was refused')) as refusal
    from pg_catalog.jsonb_to_recordset(plan -> 'rows') x("userId" uuid, status text, reason text, retry boolean)
    group by x."userId"
  )
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', id, 'changed', changed > 0, 'retry', refusal is not null and not nonretryable and refusal <> 'Shared demo regions are practice only.',
      'reason', case when changed = 0 then coalesce(refusal, 'already so') end) order by id),
    pg_catalog.jsonb_build_object('people', pg_catalog.count(*), 'changed', pg_catalog.count(*) filter (where changed > 0),
      'refused', pg_catalog.count(*) filter (where refusal is not null), 'rolesChanged', pg_catalog.sum(changed))
  into results, counts from outcomes;

  -- #15796: one notice for each person whose changes went through, however many.
  for item in
    select x."userId", pg_catalog.count(*) as changes, pg_catalog.min(x.action) as action, pg_catalog.min(x.role) as role,
      pg_catalog.min(x.scope) as scope, pg_catalog.min(x."chapterId") as "chapterId"
    from pg_catalog.jsonb_to_recordset(plan -> 'rows') x("userId" uuid, status text, action text, scope text, "chapterId" text, role text)
    where x.status = 'change' and not (failed ? x."userId"::text)
    group by x."userId" order by x."userId"
  loop
    perform private.notify_role_change(item."userId",
      case when item.changes > 1 then 'role.several' when item.action = 'add' then 'role.given' else 'role.ended' end, item.role,
      case when item.changes = 1 and item.scope <> 'organization' then (select c.name from public.chapters c where c.id = item."chapterId") else (select o.name from public.organizations o where o.id = org) end);
  end loop;

  insert into public.organization_audit_events (organization_id, event_type, actor_user_id, idempotency_key, metadata)
  values (org, 'bulk_role_change', caller, operation,
    pg_catalog.jsonb_build_object('organizationId', org, 'operationId', operation, 'counts', counts));
  return pg_catalog.jsonb_build_object('organizationId', org, 'operationId', operation, 'counts', counts, 'results', results);
end;
end;
$function$;
revoke all on function public.apply_bulk_role_changes(jsonb,text) from public, anon, authenticated, service_role;
grant execute on function public.apply_bulk_role_changes(jsonb,text) to authenticated;

create or replace function public.offboard_member(p_user_id uuid, p_plan jsonb, p_expected text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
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
  -- #16112: open cases that nobody holds any more. Named only to somebody who
  -- can open the case, and never a restricted one.
  cases_without_anyone integer := 0;
  cases_named jsonb := '[]'::jsonb;
  case_changes jsonb := '[]'::jsonb;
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
         or not private.role_covers_case(successor, 'steward', case_row.chapter_id, case_row.user_id) then
        raise exception 'steward is outside case scope or lacks role'
          using errcode = '23514', detail = 'case:' || case_row.id;
      end if;
      select p.full_name into successor_label from public.member_profiles p where p.id = successor;
      after_value := after_value || pg_catalog.jsonb_build_object('stewardUserId', successor, 'stewardName', successor_label);
    end if;
    if (item ->> 'coordinator')::boolean then
      successor := nullif(entry ->> 'coordinatorUserId', '')::uuid;
      if successor is null or successor = p_user_id
         or not private.role_covers_case(successor, 'coordinator', case_row.chapter_id, case_row.user_id) then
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
    case_changes := case_changes || pg_catalog.jsonb_build_object('caseId', case_row.id, 'before', before_value, 'after', after_value);
    cases_moved := cases_moved + 1;
  end loop;

  -- A role nobody else can take, because the case's member left its chapter, is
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
    case_changes := case_changes || pg_catalog.jsonb_build_object('caseId', case_row.id, 'before', before_value, 'after', after_value);
    cases_unassigned := cases_unassigned + 1;
    if after_value ->> 'stewardUserId' is null and after_value ->> 'coordinatorUserId' is null then
      cases_without_anyone := cases_without_anyone + 1;
      select c.* into case_row from public.member_cases c where c.id = case_row.id;
      if not case_row.is_restricted and private.chapter_case_readable(case_row) is true then
        cases_named := cases_named || pg_catalog.jsonb_build_object(
          'caseId', case_row.id, 'chapterId', case_row.chapter_id, 'reference', case_row.reference);
      end if;
    end if;
  end loop;

  -- #15811: one notice for each person whose cases these are or become, however
  -- many cases move. The person being offboarded is not told case by case.
  perform private.notify_case_assignments(case_changes, array[p_user_id]);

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

  -- #15796: one notice for all of it; they read it when they sign in again as a member.
  if chapter_roles + organization_roles > 0 then
    perform private.notify_role_change(p_user_id, 'role.all_ended', null, (select o.name from public.organizations o where o.id = org));
  end if;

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
    'casesUnassigned', cases_unassigned, 'casesWithoutAnyone', cases_without_anyone,
    'coverageRemoved', coverage_removed, 'handoffsCancelled', handoffs_cancelled,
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
    'offboarded', true, 'counts', counts, 'casesWithoutAnyone', cases_named);
end;
end;
$function$;
revoke all on function public.offboard_member(uuid,jsonb,text) from public, anon, authenticated, service_role;
grant execute on function public.offboard_member(uuid,jsonb,text) to authenticated;

create or replace function public.decide_member_request(p_request_id uuid, p_decision text, p_unit_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  clean_decision text := pg_catalog.btrim(coalesce(p_decision, ''));
  found_row public.member_requests%rowtype;
  saved public.member_requests%rowtype;
  chapter_name text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if clean_decision not in ('approved', 'declined') then
    raise exception 'invalid decision' using errcode = '22023';
  end if;

  select * into found_row
  from public.member_requests r
  where r.id = p_request_id and r.organization_id = org and r.status = 'pending'
    and private.member_request_decidable(r.kind, r.organization_id, r.chapter_id)
  for update of r;
  if not found then
    raise exception 'request not found' using errcode = 'P0002';
  end if;

  if found_row.kind = 'invitation_suggestion' then
    -- Approving a suggestion creates its invitation in the same transaction:
    -- public.approve_member_request_invitation, through the invitation route.
    if clean_decision = 'approved' then
      raise exception 'approve through the invitation route' using errcode = '22023';
    end if;
    -- A suggestion whose address already has an open invitation in that
    -- chapter (from the invitation page) cannot be declined: that invitation
    -- stands until it is revoked there. An invitation accepted in the past is
    -- history, not an open invitation, and blocks nothing.
    if exists (
      select 1 from public.member_invitations i
      where i.normalized_email = found_row.invitee_email and i.chapter_id = found_row.chapter_id
        and (i.status = 'accepting' or (i.status = 'pending' and i.expires_at > pg_catalog.now()))
    ) then
      raise exception 'invitation already sent' using errcode = '55000';
    end if;
  end if;

  -- An approved access request grants the role through the existing writer,
  -- which checks the caller's authority and the member's membership again.
  -- #7663: a steward is granted only with the unit the decider chose.
  if clean_decision = 'approved' and found_row.requested_role = 'steward' then
    if p_unit_id is null then
      raise exception 'steward approval requires a chapter unit' using errcode = '22023';
    end if;
    perform public.set_member_access_role(found_row.requester_user_id, found_row.chapter_id, 'steward', true, p_unit_id, null::uuid);
  elsif clean_decision = 'approved' then
    perform public.set_member_chapter_role(found_row.requester_user_id, found_row.chapter_id, found_row.requested_role, true);
  end if;

  update public.member_requests r
  set status = clean_decision, decided_at = pg_catalog.now(), decided_by = caller
  where r.id = found_row.id
  returning * into saved;

  select c.name into chapter_name from public.chapters c where c.id = saved.chapter_id;
  -- #15796: a role that this approval really gave has its own notice, which names
  -- the role; the person gets that one, not two.
  if saved.kind = 'invitation_suggestion' or clean_decision <> 'approved' or not exists (
    select 1 from public.member_notifications n
    where n.user_id = saved.requester_user_id and n.copy_key like 'role.%' and n.created_at = pg_catalog.now()
  ) then
  perform private.notify_member(saved.requester_user_id,
    'requests.' || case saved.kind when 'invitation_suggestion' then 'suggestion' else 'access' end || '.' || clean_decision,
    pg_catalog.jsonb_build_object('name', coalesce(saved.invitee_name, ''), 'chapter', coalesce(chapter_name, saved.chapter_id)),
    'general');
  end if;

  return private.member_request_json(saved);
end;
end;
$function$;
revoke all on function public.decide_member_request(uuid,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.decide_member_request(uuid,text,uuid) to authenticated;

create or replace function public.set_organization_group_role_anchor(p_organization_id uuid, p_user_id uuid, p_role text, p_group_id uuid, p_enabled boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  changed integer;
  held_chapter text;
begin
  -- #14654 (r9o1): a steward anchor would grant whole-chapter steward
  -- coverage around the unit-required steward rule, and an advisor anchor
  -- limits an Advisor. Neither is assigned here. Removing an assignment still
  -- works for those roles (#14809 gate r1o4). #9491 (10A): an organization
  -- Admin assigns a Coordinator or President of a chapter a group above
  -- chapters; they reach every chapter below it and none beside it.
  if (p_role is null or p_role not in ('regional_rep','coordinator','vp')) and p_enabled is distinct from false then
    raise exception 'Only the Regional rep, Coordinator and President roles can be assigned a group. Nothing was changed.' using errcode='22023';
  end if;
  perform private.lock_case_graph(array[auth.uid(),p_user_id],array[]::uuid[]);
  -- #15983: one visitor in the demo's Advisor or Admin hat would take the shared
  -- Regional rep's region away for every visitor after them.
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo regions are practice only.' using errcode='42501', hint='shared-demo-practice-only';
  end if;
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,p_role);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:' || p_organization_id::text,509));
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,p_role);
  if p_role in ('coordinator','vp') and p_enabled is not null and p_user_id is distinct from (select auth.uid())
    and exists(select 1 from public.organization_memberships m where m.organization_id=p_organization_id
      and m.user_id=p_user_id and m.status='active') then
    if p_enabled then
      if exists(select 1 from public.organization_role_grants r where r.organization_id=p_organization_id
          and r.user_id=p_user_id and r.role=p_role) then
        raise exception 'This person holds the role for the whole organization and already reaches every chapter. Nothing was changed.' using errcode='22023';
      end if;
      -- The assignment rests on the role in one chapter, the person's selected
      -- one first; losing the role there ends the assignment (foreign key).
      select held.chapter_id into held_chapter
      from public.member_role_chapters held
      join public.chapters chapter on chapter.id=held.chapter_id and chapter.organization_id=p_organization_id
      join public.member_chapter_memberships membership on membership.user_id=held.user_id
        and membership.chapter_id=held.chapter_id and membership.status='active'
      join public.member_profiles profile on profile.id=held.user_id
      where held.user_id=p_user_id and held.role=p_role
      order by (held.chapter_id is not distinct from profile.chapter_id) desc, held.chapter_id
      limit 1;
      if held_chapter is null or not private.group_above_chapters(p_organization_id,p_group_id) then
        raise exception 'active role and eligible group required' using errcode='42501';
      end if;
    end if;
  elsif p_enabled is null or p_user_id=(select auth.uid()) or not exists (
    select 1 from public.organization_role_grants r
    join public.organization_memberships m using (organization_id,user_id)
    join private.organization_groups g on g.organization_id=r.organization_id
    where r.organization_id=p_organization_id and r.user_id=p_user_id and r.role=p_role
      and m.status='active' and g.id=p_group_id
      and (not p_enabled or (g.parent_id is not null and
        (p_role <> 'regional_rep' or (g.chapter_id is null and g.unit_id is null))))
  ) then raise exception 'active role and eligible group required' using errcode='42501'; end if;
  -- #14659: an Advisor (not an admin) who holds
  -- assigned advisor groups assigns a region only at or below one of them;
  -- an Advisor with none may assign any region in the organization.
  if p_enabled and not private.has_organization_role(p_organization_id,array['admin'])
    and exists(select 1 from private.organization_group_steward_roots own
      where own.organization_id=p_organization_id and own.user_id=(select auth.uid()) and own.role='advisor')
    and not exists(
      with recursive up as (
        select g.id,g.parent_id from private.organization_groups g
        where g.organization_id=p_organization_id and g.id=p_group_id
        union
        select g.id,g.parent_id from up join private.organization_groups g
          on g.organization_id=p_organization_id and g.id=up.parent_id
      )
      select 1 from up join private.organization_group_steward_roots own
        on own.organization_id=p_organization_id and own.group_id=up.id
       and own.user_id=(select auth.uid()) and own.role='advisor')
  then raise exception 'That region is outside the groups you advise. Choose a region at or below one of them. Nothing was changed.' using errcode='42501'; end if;
  -- #15799: a group inside a chapter or unit can never hold a chapter, so it is
  -- no region. A region above chapters that has none yet may be assigned, and an
  -- assignment made before this rule can still be removed.
  if p_enabled and p_role='regional_rep' and not private.group_above_chapters(p_organization_id,p_group_id) then
    raise exception 'That group sits inside a chapter and covers no chapter. Choose a region above chapters. Nothing was changed.' using errcode='22023';
  end if;
  if p_enabled then
    insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id)
    values(p_organization_id,p_user_id,p_role,p_group_id,held_chapter) on conflict do nothing;
  else
    delete from private.organization_group_steward_roots
    where organization_id=p_organization_id and user_id=p_user_id and role=p_role and group_id=p_group_id;
  end if;
  get diagnostics changed = row_count;
  if changed>0 then
    -- #15796: the person learns which region they cover now, or no longer do.
    perform private.notify_role_change(p_user_id,case when p_enabled then 'role.region_given' else 'role.region_ended' end,p_role,
      (select o.name from public.organizations o where o.id = p_organization_id),
      pg_catalog.jsonb_build_object('region',(select g.name from private.organization_groups g
        where g.organization_id=p_organization_id and g.id=p_group_id)));
    perform private.mi1_write_tenant_audit(p_organization_id,'group_role_anchor_changed',
      jsonb_build_object('userId',p_user_id,'role',p_role,'entityType','group','entityId',p_group_id,
        'action',case when p_enabled then 'assign' else 'remove' end));
  end if;
  return jsonb_build_object('changed',changed>0);
end;
$function$;
revoke all on function public.set_organization_group_role_anchor(uuid,uuid,text,uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_organization_group_role_anchor(uuid,uuid,text,uuid,boolean) to authenticated;

create or replace function public.name_acting_officer(p_chapter_id text, p_officer_id uuid, p_user_id uuid, p_role text, p_version text, p_start date, p_through date)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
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
  -- #15796: the person named learns the role and the days it runs.
  perform private.notify_role_change(p_user_id,'role.acting_given',p_role,(select c.name from public.chapters c where c.id = p_chapter_id),
    pg_catalog.jsonb_build_object('from',p_start,'through',p_through));
  return jsonb_build_object('id',term);
end;
$function$;
revoke all on function public.name_acting_officer(text,uuid,uuid,text,text,date,date) from public, anon, authenticated, service_role;
grant execute on function public.name_acting_officer(text,uuid,uuid,text,text,date,date) to authenticated;

create or replace function public.end_acting_officer(p_chapter_id text, p_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare org uuid; acting private.acting_officer_terms%rowtype;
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
      and ended_at is null and ends_at>clock_timestamp()
    returning * into acting;
  if not found then
    raise exception 'appointment changed' using errcode='22023',hint='officer-changed';
  end if;
  -- #15796: an acting officer whose term an Admin ends early is told.
  perform private.notify_role_change(acting.user_id,'role.acting_ended',acting.role,(select c.name from public.chapters c where c.id = acting.chapter_id));
  return jsonb_build_object('id',p_id);
end;
$function$;
revoke all on function public.end_acting_officer(text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.end_acting_officer(text,uuid) to authenticated;

create or replace function public.list_my_access_history(p_range_days integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  org uuid := private.mi1_require_selected_organization();
  caller uuid := (select auth.uid());
  cutoff timestamptz;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.is_organization_member(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_range_days is not null and p_range_days not in (30, 90, 365) then
    raise exception 'invalid range' using errcode = '22023';
  end if;
  cutoff := case
    when p_range_days is null then null
    else pg_catalog.now() - (p_range_days || ' days')::interval
  end;
  return coalesce((
    select pg_catalog.jsonb_agg(row_to_json(feed) order by feed."occurredAt" desc)
    from (
      select
        e.id::text as id,
        e.organization_id as "organizationId",
        e.subject_user_id as "subjectUserId",
        -- #15912: a phone build that does not know "case_access" yet must never
        -- show the word, so such an entry carries "staff", as the role changes
        -- below do, and says what it is in "byCaseAccess".
        case when e.actor_role = 'case_access'
          then coalesce(nullif(split_part(pg_catalog.btrim(p.full_name), ' ', 1), ''), 'staff')
          else split_part(coalesce(p.full_name, e.actor_role), ' ', 1) end as "actorLabel",
        case when e.actor_role = 'case_access' then 'staff' else e.actor_role end as "actorRole",
        e.action,
        e.entity_type as "entityType",
        e.entity_id as "entityId",
        e.occurred_at as "occurredAt",
        false as "actorIsSelf",
        e.actor_role = 'case_access' as "byCaseAccess",
        null::text as role,
        null::text as place,
        null::text as region
      from public.member_access_events e
      left join public.member_profiles p on p.id = e.actor_user_id
      where e.organization_id = org
        and e.subject_user_id = caller
        and (cutoff is null or e.occurred_at >= cutoff)
      union all
      select
        a.id::text as id,
        a.organization_id as "organizationId",
        caller as "subjectUserId",
        split_part(coalesce(p.full_name, 'staff'), ' ', 1) as "actorLabel",
        'staff'::text as "actorRole",
        case
          when a.event_type = 'organization_role_granted' then 'granted_role'
          else 'revoked_role'
        end as action,
        'role_grant'::text as "entityType",
        null::text as "entityId",
        a.created_at as "occurredAt",
        coalesce(a.actor_user_id = caller, false) as "actorIsSelf",
        false as "byCaseAccess",
        a.metadata ->> 'role' as role,
        coalesce((select c.name from public.chapters c where c.id = a.metadata ->> 'chapterId' and c.organization_id = org),
          (select o.name from public.organizations o where o.id = org)) as place,
        null::text as region
      from public.organization_audit_events a
      left join public.member_profiles p on p.id = a.actor_user_id
      where a.organization_id = org
        and a.event_type in ('organization_role_granted', 'organization_role_revoked')
        and a.metadata ->> 'userId' = caller::text
        and (cutoff is null or a.created_at >= cutoff)
      union all
      -- Chapter-role grants and revocations (public.set_member_chapter_role),
      -- limited to chapters of the selected organization; entityId names the
      -- chapter so the scope is explicit.
      select
        r.id::text as id,
        org as "organizationId",
        caller as "subjectUserId",
        split_part(coalesce(p.full_name, 'staff'), ' ', 1) as "actorLabel",
        'staff'::text as "actorRole",
        case
          when r.action = 'grant_role' then 'granted_role'
          else 'revoked_role'
        end as action,
        'role_grant'::text as "entityType",
        r.detail ->> 'chapterId' as "entityId",
        r.created_at as "occurredAt",
        coalesce(r.actor = caller, false) as "actorIsSelf",
        false as "byCaseAccess",
        r.detail ->> 'role' as role,
        c.name as place,
        null::text as region
      from public.member_admin_audit r
      join public.chapters c on c.id = r.detail ->> 'chapterId'
      left join public.member_profiles p on p.id = r.actor
      where r.target_user = caller
        and r.action in ('grant_role', 'revoke_role')
        and c.organization_id = org
        and (cutoff is null or r.created_at >= cutoff)
      union all
      -- #15796: a region given to or taken from the caller
      -- (public.set_organization_group_role_anchor), with the group's name while it exists.
      select
        g.id::text as id,
        g.organization_id as "organizationId",
        caller as "subjectUserId",
        split_part(coalesce(p.full_name, 'staff'), ' ', 1) as "actorLabel",
        'staff'::text as "actorRole",
        case when g.metadata ->> 'action' = 'assign' then 'granted_region' else 'revoked_region' end as action,
        'role_grant'::text as "entityType",
        null::text as "entityId",
        g.created_at as "occurredAt",
        coalesce(g.actor_user_id = caller, false) as "actorIsSelf",
        false as "byCaseAccess",
        g.metadata ->> 'role' as role,
        (select o.name from public.organizations o where o.id = org) as place,
        (select region.name from private.organization_groups region
          where region.organization_id = org and region.id::text = g.metadata ->> 'entityId') as region
      from public.organization_audit_events g
      left join public.member_profiles p on p.id = g.actor_user_id
      where g.organization_id = org
        and g.event_type = 'group_role_anchor_changed'
        and g.metadata ->> 'userId' = caller::text
        and (cutoff is null or g.created_at >= cutoff)
    ) feed
  ), '[]'::jsonb);
end;
$function$;
revoke all on function public.list_my_access_history(integer) from public, anon, authenticated, service_role;
grant execute on function public.list_my_access_history(integer) to authenticated;

create or replace function private.learning_undo_chapter_role(p_mode text, p_entry jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target text := p_entry ->> 'target_id';
  member uuid := pg_catalog.split_part(p_entry ->> 'target_id', ':', 1)::uuid;
  role_name text := pg_catalog.split_part(p_entry ->> 'target_id', ':', 2);
  chapter text := pg_catalog.split_part(p_entry ->> 'target_id', ':', 3);
  image jsonb := p_entry -> 'before_image';
  wanted boolean := (p_entry -> 'before_image' ->> 'granted')::boolean;
  wanted_unit uuid := (p_entry -> 'before_image' ->> 'unit_id')::uuid;
  wanted_committee uuid := (p_entry -> 'before_image' ->> 'committee_id')::uuid;
  chapter_org uuid;
  org_admin boolean;
  as_advisor boolean := false;
  current_state jsonb;
  role_rows integer := 0;
  changed boolean := false;
begin
  select c.organization_id into chapter_org from public.chapters c where c.id = chapter;
  if p_mode = 'lock' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:' || chapter_org::text, 509));
    return null;
  elsif p_mode = 'state' then
    return private.learning_membership_state('public.member_role_chapters', target);
  elsif p_mode = 'before' then
    return image;
  end if;
  current_state := private.learning_membership_state('public.member_role_chapters', target);
  if p_mode = 'check' then
    org_admin := private.has_organization_role(chapter_org, array['admin']);
    -- #14661 (gate r1o1 of #15128): an Advisor in reach undoes their own change
    -- to Steward, Grievance coordinator or Advisor, as they may make it today,
    -- and never on their own roles.
    as_advisor := not org_admin
      and role_name in ('steward','coordinator','advisor')
      and member is distinct from caller
      and private.advisor_reaches_chapter(chapter);
    if chapter_org is null or chapter_org is distinct from private.current_mobile_staff_organization()
       or (not org_admin and not as_advisor and (chapter is distinct from private.current_member_chapter()
         or not (private.member_has_chapter_role(chapter, array['admin'])
           or (role_name in ('secretary', 'records', 'treasurer') and private.member_has_chapter_role(chapter, array['vp']))))) then
      raise exception 'you can no longer change this role' using errcode = '42501';
    end if;
    -- #14531 (owner pick 3A, project decision): naming or removing
    -- a roster officer is undone only under the checks of the grant and the
    -- removal: a full session at aal2 with a second factor, and the switch on.
    if role_name = 'roster' then
      perform private.member_pin_require_full_session();
      if not private.roster_office_session() then
        raise exception 'second factor required' using errcode = '42501';
      end if;
      if not private.organization_feature_enabled(chapter_org, 'features.member_invitations.roster_office') then
        raise exception 'roster office unavailable' using errcode = '42501';
      end if;
    end if;
    -- A scope is set or cleared only by someone who may scope roles today.
    if (wanted_unit is not null or wanted_committee is not null
        or current_state ->> 'unit_id' is not null or current_state ->> 'committee_id' is not null)
       and not (private.has_organization_role(chapter_org, array['admin']) or private.chapter_access_leadership(chapter) or as_advisor) then
      raise exception 'chapter leadership required' using errcode = '42501';
    end if;
    if wanted then
      if not exists (select 1 from public.member_chapter_memberships m
          where m.user_id = member and m.chapter_id = chapter and m.status = 'active')
         or not exists (select 1 from public.organization_memberships om
          where om.user_id = member and om.organization_id = chapter_org and om.status = 'active') then
        raise exception 'active chapter membership required' using errcode = '22023';
      end if;
      if (wanted_unit is not null and not exists (select 1 from private.chapter_units u where u.id = wanted_unit and u.chapter_id = chapter))
         or (wanted_committee is not null and not exists (select 1 from private.chapter_committees k where k.id = wanted_committee and k.chapter_id = chapter)) then
        raise exception 'role scope no longer exists' using errcode = '22023';
      end if;
      -- #7663: a steward is restored only with exactly one chapter unit; a
      -- before-image recorded with none (or a committee) cannot be put back.
      if role_name = 'steward' and (wanted_unit is null or wanted_committee is not null) then
        raise exception 'steward access requires a chapter and unit' using errcode = '22023';
      end if;
    elsif role_name = 'admin' and member = caller and chapter = private.current_member_chapter() then
      raise exception 'an admin cannot remove the active admin role from this session' using errcode = '22023';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  if wanted then
    insert into public.member_roles (user_id, role, granted_by, chapter_id)
    values (member, role_name, caller, chapter)
    on conflict (user_id, role) do nothing;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    insert into public.member_role_chapters (user_id, role, chapter_id, granted_by)
    values (member, role_name, chapter, caller)
    on conflict (user_id, role, chapter_id) do nothing;
    get diagnostics role_rows = row_count;
    changed := changed or role_rows > 0;
    if wanted_unit is not null or wanted_committee is not null then
      insert into private.chapter_role_scopes (user_id, chapter_id, role, unit_id, committee_id)
      values (member, chapter, role_name, wanted_unit, wanted_committee)
      on conflict (user_id, chapter_id, role) do update set unit_id = excluded.unit_id, committee_id = excluded.committee_id;
    else
      delete from private.chapter_role_scopes s where s.user_id = member and s.chapter_id = chapter and s.role = role_name;
    end if;
  else
    delete from public.member_role_chapters rc
    where rc.user_id = member and rc.role = role_name and rc.chapter_id = chapter;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    -- #8311: repoint a legacy row that named this chapter to one that still
    -- holds the role, or drop it, as the forward revoke does.
    perform private.reconcile_legacy_member_roles(member, role_name);
  end if;
  insert into public.member_admin_audit (actor, action, target_user, detail)
  values (caller,
    case when wanted is distinct from (current_state ->> 'granted')::boolean
      then case when wanted then 'grant_role' else 'revoke_role' end else 'role_scope_updated' end,
    member,
    pg_catalog.jsonb_build_object('role', role_name, 'chapterId', chapter, 'unitId', wanted_unit,
      'committeeId', wanted_committee, 'learningUndo', true, 'changed', changed));
  insert into public.organization_audit_events (organization_id, event_type, actor_user_id, idempotency_key, metadata)
  values (chapter_org, case when wanted then 'organization_role_granted' else 'organization_role_revoked' end, caller,
    extensions.gen_random_uuid(),
    pg_catalog.jsonb_build_object('organizationId', chapter_org::text, 'chapterId', chapter, 'userId', member::text,
      'role', role_name, 'action', 'learning_undo', 'entityId', p_entry ->> 'id'));
  -- #15796: whatever one undo takes back, the person gets one notice about it.
  perform private.notify_role_change(member, 'role.undone', null, null);
  return null;
end;
end;
$function$;
revoke all on function private.learning_undo_chapter_role(text,jsonb) from public, anon, authenticated, service_role;

create or replace function private.learning_undo_organization_role(p_mode text, p_entry jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target text := p_entry ->> 'target_id';
  org uuid := pg_catalog.split_part(p_entry ->> 'target_id', ':', 1)::uuid;
  member uuid := pg_catalog.split_part(p_entry ->> 'target_id', ':', 2)::uuid;
  role_name text := pg_catalog.split_part(p_entry ->> 'target_id', ':', 3);
  wanted boolean := (p_entry -> 'before_image' ->> 'granted')::boolean;
  holds boolean;
begin
  if p_mode = 'lock' then
    -- The forward path's tenant lock, so a queued role change waits for us.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:' || org::text, 509));
    return null;
  elsif p_mode = 'state' then
    return private.learning_membership_state('public.organization_role_grants', target);
  elsif p_mode = 'before' then
    return p_entry -> 'before_image';
  end if;
  holds := exists (select 1 from public.organization_role_grants g
    where g.organization_id = org and g.user_id = member and g.role = role_name);
  if p_mode = 'check' then
    if org is distinct from private.current_mobile_staff_organization()
       or not private.has_organization_role(org, array['admin']) then
      raise exception 'you can no longer change organization roles' using errcode = '42501';
    end if;
    if wanted and not exists (
      select 1 from public.organization_memberships om
      where om.organization_id = org and om.user_id = member and om.status = 'active'
    ) then
      raise exception 'active organization membership required' using errcode = '22023';
    end if;
    -- #7663: today's rule refuses an organization-wide steward grant; its unit
    -- assignments went with the removal and only the migration created them.
    if wanted and not holds and role_name = 'steward' then
      raise exception 'steward access requires a chapter and unit' using errcode = '22023';
    end if;
    if not wanted and holds and role_name = 'admin' and (
      select pg_catalog.count(*) from public.organization_role_grants g
      where g.organization_id = org and g.role = 'admin') <= 1 then
      raise exception 'cannot remove the last organization admin' using errcode = '22023';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  if wanted and not holds then
    insert into public.organization_role_grants (organization_id, user_id, role, granted_by)
    values (org, member, role_name, caller);
  elsif not wanted and holds then
    delete from public.organization_role_grants g
    where g.organization_id = org and g.user_id = member and g.role = role_name;
  else
    return null;
  end if;
  insert into public.organization_audit_events (organization_id, event_type, actor_user_id, idempotency_key, metadata)
  values (org, case when wanted then 'organization_role_granted' else 'organization_role_revoked' end, caller,
    extensions.gen_random_uuid(),
    pg_catalog.jsonb_build_object('organizationId', org::text, 'userId', member::text, 'role', role_name,
      'action', 'learning_undo', 'entityId', p_entry ->> 'id'));
  -- #15796: whatever one undo takes back, the person gets one notice about it.
  perform private.notify_role_change(member, 'role.undone', null, null);
  return null;
end;
end;
$function$;
revoke all on function private.learning_undo_organization_role(text,jsonb) from public, anon, authenticated, service_role;

create or replace function private.member_offboarding_state(p_organization_id uuid, p_user_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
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
          'caseId', mc.id, 'chapterId', mc.chapter_id,
          'reference', case when private.member_offboarding_case_hidden(mc) then null else mc.reference end,
          'seal', private.member_offboarding_case_seal(mc),
          'steward', passes.steward, 'coordinator', passes.coordinator)
        order by mc.id)
      from public.member_cases mc
      cross join lateral (select
        mc.steward_user_id is not distinct from p_user_id
          and private.member_offboarding_case_role_passes(mc, 'steward', p_user_id) as steward,
        mc.coordinator_user_id is not distinct from p_user_id
          and private.member_offboarding_case_role_passes(mc, 'coordinator', p_user_id) as coordinator) passes
      where mc.organization_id = p_organization_id and mc.status = 'active' and mc.learning_undone_at is null
        and (mc.steward_user_id = p_user_id or mc.coordinator_user_id = p_user_id)
        and (passes.steward or passes.coordinator)), '[]'::jsonb),
    -- A role on an open case that nobody else can take, because the member has
    -- left its chapter, is cleared. A case can stand in both lists, with one
    -- role in each.
    'staleCases', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'caseId', mc.id, 'chapterId', mc.chapter_id,
          'reference', case when private.member_offboarding_case_hidden(mc) then null else mc.reference end,
          'seal', private.member_offboarding_case_seal(mc),
          'steward', clears.steward, 'coordinator', clears.coordinator)
        order by mc.id)
      from public.member_cases mc
      cross join lateral (select
        mc.steward_user_id is not distinct from p_user_id
          and not private.member_offboarding_case_role_passes(mc, 'steward', p_user_id) as steward,
        mc.coordinator_user_id is not distinct from p_user_id
          and not private.member_offboarding_case_role_passes(mc, 'coordinator', p_user_id) as coordinator) clears
      where mc.organization_id = p_organization_id and mc.status = 'active' and mc.learning_undone_at is null
        and (mc.steward_user_id = p_user_id or mc.coordinator_user_id = p_user_id)
        and (clears.steward or clears.coordinator)), '[]'::jsonb),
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
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('grantId', g.id, 'caseId', g.case_id, 'chapterId', g.chapter_id,
          'seal', (select private.member_offboarding_case_seal(mc) from public.member_cases mc where mc.id = g.case_id))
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
revoke all on function private.member_offboarding_state(uuid,uuid) from public, anon, authenticated, service_role;

create or replace function private.learning_undo_case_assignment(p_mode text, p_entry jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  image jsonb := p_entry -> 'before_image';
  restored_steward uuid := (p_entry -> 'before_image' ->> 'steward_user_id')::uuid;
  restored_coordinator uuid := (p_entry -> 'before_image' ->> 'coordinator_user_id')::uuid;
  case_row public.member_cases%rowtype;
  restored_row public.member_cases%rowtype;
  case_chapter text;
  steward_label text;
  coordinator_label text;
  actor_label text;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_cases c where c.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_case_assignment_state(target);
  elsif p_mode = 'before' then
    return pg_catalog.jsonb_build_object(
      'steward_user_id', image -> 'steward_user_id', 'coordinator_user_id', image -> 'coordinator_user_id');
  end if;

  select c.* into case_row from public.member_cases c where c.id = target;
  -- #15854: the case's own chapter.
  case_chapter := coalesce(case_row.chapter_id,
    (select p.chapter_id from public.member_profiles p where p.id = case_row.user_id));
  if p_mode = 'check' then
    -- Checks precede every apply. Newer entries in this chain may already
    -- have projected a different assignment; use that state for authority
    -- and unchanged-assignee comparisons, never the still-live assignment.
    case_row := pg_catalog.jsonb_populate_record(case_row,
      coalesce(nullif(p_entry -> 'projected_state', 'null'::jsonb), '{}'::jsonb));
    if case_row.id is null or case_row.organization_id is distinct from (p_entry ->> 'organization_id')::uuid
       or not private.mfa_satisfied() then
      raise exception 'you can no longer change who is assigned to this case' using errcode = '42501';
    end if;
    -- Someone else changed the assignment since, even through a path no
    -- learning period journals: their decision stands.
    if exists (
      select 1 from public.member_case_assignment_audit a
      where a.case_id = target and a.id > coalesce((image ->> 'audit_floor')::bigint, 0)
        and a.actor_id is distinct from caller
    ) then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    if p_entry ->> 'action_kind' = 'case_claim' then
      -- Recheck claim_member_case's current steward authority and scope.
      -- Keeping membership after losing that role is insufficient.
      if not public.member_has_role(array['steward'])
         or case_row.organization_id is distinct from private.current_member_organization()
         or not (private.has_organization_role(case_row.organization_id, array['steward'])
           or private.member_has_chapter_role(case_row.chapter_id, array['steward'])
           or private.chapter_scoped_role_allows(case_row.chapter_id, 'steward', case_row.user_id, true))
         or not private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
         or private.chapter_case_readable(case_row) is not true then
        raise exception 'you can no longer change who is assigned to this case' using errcode = '42501';
      end if;
      return null;
    end if;
    -- Today's rule for assigning this case (assign_member_case) ...
    if not public.member_has_role(array['coordinator', 'admin'])
       or not private.coordinator_covers_case(case_row)
       or not private.chapter_case_staff_readable(case_row) then
      raise exception 'you can no longer change who is assigned to this case' using errcode = '42501';
    end if;
    -- ... and for each person put back: they must still hold the role in the
    -- case's scope, as assign_member_case requires of anyone it names.
    if restored_steward is not null and restored_steward is distinct from case_row.steward_user_id
       and private.case_assignment_refusal(restored_steward, 'steward', case_chapter, case_row.user_id) is not null then
      raise exception 'the earlier steward can no longer be assigned to this case' using errcode = '42501';
    end if;
    if restored_coordinator is not null and restored_coordinator is distinct from case_row.coordinator_user_id
       and private.case_assignment_refusal(restored_coordinator, 'coordinator', case_chapter, case_row.user_id) is not null then
      raise exception 'the earlier coordinator can no longer be assigned to this case' using errcode = '42501';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  steward_label := case
    when restored_steward is null then null
    when restored_steward = case_row.steward_user_id then case_row.steward_name
    else (select p.full_name from public.member_profiles p where p.id = restored_steward) end;
  coordinator_label := case
    when restored_coordinator is null then null
    when restored_coordinator = case_row.coordinator_user_id then case_row.coordinator_name
    else (select p.full_name from public.member_profiles p where p.id = restored_coordinator) end;
  update public.member_cases set
    steward_user_id = restored_steward, steward_name = steward_label,
    coordinator_user_id = restored_coordinator, coordinator_name = coordinator_label,
    assigned_at = case when restored_steward is null and restored_coordinator is null then null
      else coalesce((image ->> 'assigned_at')::timestamptz, pg_catalog.now()) end
  where id = target returning * into restored_row;
  -- On a restricted case the assignment may be what lets you in: an undo
  -- that would leave you unable to reach it (and so unable to lift or undo
  -- its restriction) is refused, as casework_set_restriction refuses a
  -- restriction that locks you out. Undo the restriction first.
  if restored_row.is_restricted
     and (not private.casework_staff_can_access(target) or private.member_case_row_visible(restored_row) is not true) then
    raise exception 'undoing this would remove your own access to this restricted case' using errcode = '22023', detail = 'casework_restriction_self_lockout';
  end if;
  actor_label := coalesce((select p.full_name from public.member_profiles p where p.id = caller), 'Staff member');
  insert into public.member_case_assignment_audit
    (case_id, actor_id, actor_name, before_assignment, after_assignment)
  values (target, caller, actor_label,
    pg_catalog.jsonb_build_object(
      'stewardUserId', case_row.steward_user_id, 'stewardName', case_row.steward_name,
      'coordinatorUserId', case_row.coordinator_user_id, 'coordinatorName', case_row.coordinator_name),
    pg_catalog.jsonb_build_object(
      'stewardUserId', restored_steward, 'stewardName', steward_label,
      'coordinatorUserId', restored_coordinator, 'coordinatorName', coordinator_label));
  -- #15811, #15796: one notice for each Steward or coordinator, however many steps or cases one undo takes back.
  perform private.notify_case_assignment_undone(target,
    array[case_row.steward_user_id, restored_steward], array[case_row.coordinator_user_id, restored_coordinator]);
  return null;
end;
end;
$function$;
revoke all on function private.learning_undo_case_assignment(text,jsonb) from public, anon, authenticated, service_role;

-- Refresh only the reviewed bodies that a lifecycle trigger can reach.
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s where s.kind = 'function'
  and (s.schema_name, pg_catalog.split_part(s.object_name, '(', 1)) in (
    ('private', 'member_offboarding_case_role_passes'),
    ('private', 'role_name'),
    ('private', 'notify_role_change'),
    ('private', 'notify_case_assignment_undone'),
    ('public', 'set_member_access_role'),
    ('public', 'set_member_chapter_role'),
    ('public', 'set_member_organization_role'),
    ('public', 'apply_bulk_role_changes'),
    ('public', 'offboard_member'),
    ('public', 'decide_member_request'),
    ('public', 'set_organization_group_role_anchor'),
    ('public', 'name_acting_officer'),
    ('public', 'end_acting_officer'),
    ('public', 'list_my_access_history'),
    ('private', 'learning_undo_chapter_role'),
    ('private', 'learning_undo_organization_role'),
    ('private', 'member_offboarding_state'),
    ('private', 'learning_undo_case_assignment'),
    ('private', 'contract_notice_date')
  ) on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;
do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'incomplete lifecycle review';
  end if;
end;
$review$;

-- PART 2: a first Steward is no change of Steward (#15869)

insert into private.notification_copy (key, lang, title, body) values
  ('case.steward_first', 'en', 'Your case has a Steward now', 'Open Cases to see who it is.'),
  ('case.steward_first', 'es', 'Tu caso ya tiene Delegado/a', 'Abre Casos para ver quién lo lleva.')
on conflict (key, lang) do update set title = excluded.title, body = excluded.body;

create or replace function private.notify_member_of_case_steward()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare
  c public.member_cases;
  told_key text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if auth.uid() is null or new.before_assignment ->> 'stewardUserId' is not distinct from new.after_assignment ->> 'stewardUserId' then
    return null;
  end if;
  -- #15869: a case that had no Steward has one now; nothing changed hands.
  told_key := case when new.before_assignment ->> 'stewardUserId' is null then 'case.steward_first' else 'case.steward_changed' end;
  select * into c from public.member_cases where id = new.case_id;
  if c.id is null or c.status is distinct from 'active' or c.learning_undone_at is not null or c.created_at = now()
    or c.user_id = auth.uid() or c.user_id::text = new.after_assignment ->> 'stewardUserId'
    or exists (select 1 from public.member_notifications n
      where n.user_id = c.user_id and n.copy_key in (told_key, 'case.member.changes') and n.created_at = now()) then
    return null;
  end if;
  perform private.notify_member(c.user_id, told_key, '{}'::jsonb, 'cases');
  -- One save gave a case of theirs its first Steward and changed another's: one
  -- notice says that there are several changes, whichever came first.
  if exists (select 1 from public.member_notifications n
      where n.user_id = c.user_id and n.copy_key in ('case.steward_first', 'case.steward_changed') and n.copy_key <> told_key and n.created_at = now()) then
    perform private.merge_case_member_notices(c.user_id);
  end if;
  return null;
end;
$function$;

create or replace function private.notify_case_assignments(p_changes jsonb, p_leave_out uuid[] default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  actor uuid := (select auth.uid());
  concerned record;
  notice_key text;
  answer text;
  result jsonb := '{}'::jsonb;
begin
  for concerned in
    with changes as (
      select c.id as case_id, c.user_id as subject, c.chapter_id as chapter,
        (item -> 'before' ->> 'stewardUserId')::uuid as steward_before,
        (item -> 'after' ->> 'stewardUserId')::uuid as steward_after,
        (item -> 'before' ->> 'coordinatorUserId')::uuid as coordinator_before,
        (item -> 'after' ->> 'coordinatorUserId')::uuid as coordinator_after
      from pg_catalog.jsonb_array_elements(p_changes) item
      join public.member_cases c on c.id = (item ->> 'caseId')::uuid
    ), people as materialized (
      -- One row for each part a person has in a change, the new holders first.
      -- Someone who still holds the case in the other role has not lost it.
      select changes.case_id, changes.chapter, parts.*
      from changes cross join lateral (values
        (1, 'steward', steward_after, 'case.steward.assigned',
          steward_after is distinct from steward_before),
        (2, 'coordinator', coordinator_after, 'case.coordinator.assigned',
          coordinator_after is distinct from coordinator_before),
        (3, 'formerSteward', steward_before, 'case.steward.ended',
          steward_before is distinct from steward_after and steward_before is distinct from coordinator_after),
        (4, 'formerCoordinator', coordinator_before, 'case.coordinator.ended',
          coordinator_before is distinct from coordinator_after and coordinator_before is distinct from steward_after),
        (5, 'member', subject,
          'case.steward_changed', steward_after is distinct from steward_before)
      ) parts(place, part, person, copy_key, changed)
      where parts.changed and parts.person is not null
        and not (parts.person = any(coalesce(p_leave_out, array[]::uuid[])))
    ), located as materialized (
      -- #15957: where a new holder finds the case, if any list of theirs shows it.
      select people.*, case when part in ('steward', 'coordinator') and person is distinct from actor
        then (select private.case_on_own_list(people.person, people.part, c) from public.member_cases c where c.id = people.case_id)
        else 'here' end as listed
      from people
    ), allowed as (
      -- Not told: a new holder who may not open the case, and a former holder who
      -- no longer works for the chapter.
      select located.*, person is distinct from actor and case when part = 'member' then true
          when part in ('formerSteward', 'formerCoordinator') then private.actor_has_chapter_staff_role(person, chapter)
          else private.casework_reminder_owner_can_read(person, case_id) end as may
      from located
    )
    select person, pg_catalog.array_agg(distinct part) as parts,
      pg_catalog.count(distinct case_id) filter (where may) as cases,
      (pg_catalog.array_agg(copy_key order by place, case_id) filter (where may))[1] as copy_key,
      (pg_catalog.array_agg(listed order by place, case_id) filter (where may))[1] as first_listed,
      case when pg_catalog.bool_or(listed = 'unlisted') filter (where may) then 'unlisted'
        when pg_catalog.bool_or(listed = 'other_chapter') filter (where may) then 'other_chapter' else 'here' end as all_listed
    from allowed group by person order by pg_catalog.min(place), person
  loop
    if concerned.person = actor then
      answer := 'self';
    elsif concerned.copy_key is null then
      answer := 'not_told';
    else
      -- One notice for each person, however many cases or parts they have in it.
      notice_key := case when concerned.cases > 1 and concerned.copy_key <> 'case.steward_changed'
        then pg_catalog.regexp_replace(concerned.copy_key, '[^.]+$', 'several') || case when concerned.all_listed <> 'here' then '.' || concerned.all_listed else '' end
        else concerned.copy_key || case when concerned.first_listed <> 'here' then '.' || concerned.first_listed else '' end end;
      -- The member already has theirs: private.notify_member_of_case_steward (#14158)
      -- sends it from the history row of every change of Steward.
      if notice_key <> 'case.steward_changed' then
        perform private.notify_member(concerned.person, notice_key, '{}'::jsonb, 'cases');
      end if;
      -- A notice can be dropped without saying so: report only one that is stored.
      answer := case when exists (
        select 1 from public.member_notifications n
        where n.user_id = concerned.person and n.created_at = pg_catalog.now()
          -- #15869: the member's notice of a first Steward has a key of its own, and
          -- so has the one that stands for several.
          and (n.copy_key = notice_key or (notice_key = 'case.steward_changed' and n.copy_key in ('case.steward_first', 'case.member.changes')))
      ) then 'told' else 'not_told' end;
    end if;
    result := result || (select pg_catalog.jsonb_object_agg(part, answer) from pg_catalog.unnest(concerned.parts) part);
  end loop;
  return result;
end;
end;
$function$;

create or replace function private.merge_case_member_notices(p_user uuid)
returns void language plpgsql volatile security definer set search_path = '' as $function$
declare
  told uuid[];
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  -- Everything this transaction told the member about their cases. The rows of
  -- one transaction share its time.
  select pg_catalog.array_agg(n.id) into told from public.member_notifications n
  where n.user_id = p_user and n.created_at = pg_catalog.now() and n.kind = 'cases'
    and n.copy_key in ('case.steward_changed', 'case.steward_first', 'case.member.note', 'case.member.step', 'case.member.changes');
  if coalesce(pg_catalog.cardinality(told), 0) < 2 then
    return;
  end if;
  -- Their emails and pushes are not sent yet and go with them.
  delete from public.member_notifications n where n.id = any(told);
  perform private.notify_member(p_user, 'case.member.changes', '{}'::jsonb, 'cases');
end;
$function$;

-- Refresh only the reviewed bodies that a lifecycle trigger can reach.
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s where s.kind = 'function' and s.schema_name = 'private'
  and pg_catalog.split_part(s.object_name, '(', 1) in ('notify_member_of_case_steward', 'notify_case_assignments', 'merge_case_member_notices')
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;
do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'incomplete lifecycle review';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;

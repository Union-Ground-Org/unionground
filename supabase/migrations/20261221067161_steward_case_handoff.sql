-- REQ-UNIONGROUND-MEMBER-ADVOCACY-AUDIT-20261211 (#14158), standard 1.4 AS3:
-- no case lives in one person's head.
--
-- 1. A Steward offers a case they hold to another Steward, who accepts or
--    declines. Only acceptance moves the case. Until then the other Steward
--    reads what kind of case it is, its step and its next date, and never the
--    member, the reference, the title or the note. Everything on the case
--    (steps, deadlines, notes, documents, tasks) is stored on the case, so it
--    stays; the dates in the giver's private reminders go along only when the
--    giver says so, and the note for the next Steward stays with the case for
--    whoever holds it later.
-- 2. Who can receive: a live Steward of the case's chapter who covers the member
--    by the rule assign_member_case already applies. A restricted case, or one
--    whose member's identity is protected, stays with the Grievance coordinator.
-- 3. A member hears of every change of Steward on their open case, whoever made
--    it: handoff, Grievance coordinator, bulk change, macro, offboarding, undo.
--    The notice names nobody; the case itself says who it is now.
-- 4. get_my_caseload_balance: a Steward's own open and overdue cases in their
--    chapter beside the average over every Steward there, also for a Steward who
--    sees only their own unit. It names nobody, and gives no average with fewer
--    than three Stewards, where it would tell one colleague's count.
-- Rollback: supabase/rollback/20261221067161_steward_case_handoff.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

create table private.case_handoffs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  chapter_id text not null,
  case_id uuid not null,
  -- Null once that person's account is deleted; the note stays with the case.
  from_steward_id uuid,
  to_steward_id uuid,
  note text check (char_length(note) between 1 and 2000),
  share_reminders boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  check (from_steward_id is distinct from to_steward_id or from_steward_id is null),
  check ((status = 'pending') = (resolved_at is null))
);
alter table private.case_handoffs enable row level security;
alter table private.case_handoffs force row level security;
revoke all on private.case_handoffs from public, anon, authenticated, service_role;
create unique index case_handoffs_one_pending on private.case_handoffs(case_id) where status = 'pending';
create index case_handoffs_case on private.case_handoffs(case_id, resolved_at desc);
create index case_handoffs_to on private.case_handoffs(to_steward_id, status);
create index case_handoffs_from on private.case_handoffs(from_steward_id, created_at);
create index case_handoffs_chapter on private.case_handoffs(organization_id, chapter_id);
comment on table private.case_handoffs is
  '#14158 (AS3): a case offered by the Steward who holds it to another Steward, and the answer. Read and written only through get_case_handoff, list_case_handoff_offers and save_case_handoff.';

create trigger a00_case_graph_lock before insert or update or delete on private.case_handoffs
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.case_handoffs
for each row execute function private.lock_case_graph_row_keys('', '{case_id}');
-- A shared SAMPLE persona practises: the server refuses its offer and its answer.
create trigger a01_guard_shared_demo_case_write before insert or update or delete on private.case_handoffs
for each row execute function private.guard_shared_demo_case_write();

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values
  ('private', 'case_handoffs', 'from_steward_id', 'not_applicable', 'excluded_with_reason', null,
   'Who offered a case to another Steward; case business, not the giver''s personal data.',
   'No key to auth.users: the giver becomes null when their profile goes with the account; the note stays for the Steward who holds the case.'),
  ('private', 'case_handoffs', 'to_steward_id', 'not_applicable', 'excluded_with_reason', null,
   'Who was asked to take over a case; case business, not the receiver''s personal data.',
   'No key to auth.users: the receiver becomes null when their profile goes with the account; the note stays for the Steward who holds the case.');

insert into private.notification_copy (key, lang, title, body) values
  ('case.steward_changed', 'en', 'There is a change of Steward on your case', 'Open Cases to see who it is now. Its steps, deadlines, notes and documents stay on the case.'),
  ('case.steward_changed', 'es', 'Hay un cambio de Delegado/a en tu caso', 'Abre Casos para ver quién lo lleva ahora. Sus pasos, plazos, notas y documentos se quedan en el caso.'),
  ('case.handoff.offered', 'en', 'A Steward asks you to take over a case', 'Open your caseload to accept or decline.'),
  ('case.handoff.offered', 'es', 'Te piden que tomes un caso', 'Abre tu carga de casos para aceptar o rechazar.'),
  ('case.handoff.accepted', 'en', 'Your case handoff was accepted', 'The other Steward has the case now, with everything on it.'),
  ('case.handoff.accepted', 'es', 'Se aceptó el traspaso de tu caso', 'La otra persona ya tiene el caso, con todo lo que contiene.'),
  ('case.handoff.declined', 'en', 'Your case handoff was declined', 'The case is still yours. Choose another Steward, or ask the Grievance coordinator.'),
  ('case.handoff.declined', 'es', 'Se rechazó el traspaso de tu caso', 'El caso sigue siendo tuyo. Elige a otra persona o consulta a tu Coordinador/a de quejas.')
on conflict (key, lang) do update set title = excluded.title, body = excluded.body;

-- Why a case cannot be offered, or null. A restricted case and one whose
-- member's identity is protected move only through the Grievance coordinator.
create function private.case_handoff_block(p_case public.member_cases)
returns text language sql stable security definer set search_path = '' as $function$
  select case
    when p_case.status is distinct from 'active' or p_case.learning_undone_at is not null then 'closed'
    when p_case.is_restricted
      or exists (select 1 from private.case_identity_privacy i where i.case_id = p_case.id) then 'restricted'
  end
$function$;
revoke all on function private.case_handoff_block(public.member_cases) from public, anon, authenticated, service_role;

-- An offer stands while the case has stayed with its giver since it was sent. A
-- change of Steward ends it for good, also when the case comes back later.
create function private.case_handoff_open(h private.case_handoffs)
returns boolean language sql stable security definer set search_path = '' as $function$
  select h.status = 'pending'
    and exists (select 1 from public.member_cases c where c.id = h.case_id and c.steward_user_id = h.from_steward_id)
    and not exists (select 1 from public.member_case_assignment_audit a
      where a.case_id = h.case_id and a.created_at > h.created_at
        and a.before_assignment ->> 'stewardUserId' is distinct from a.after_assignment ->> 'stewardUserId')
$function$;
revoke all on function private.case_handoff_open(private.case_handoffs) from public, anon, authenticated, service_role;

-- The receiver could be named by assign_member_case for this case, is a live
-- Steward of its chapter, and is not the member.
create function private.case_handoff_eligible(p_case_id uuid, p_actor uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (
    select 1 from public.member_cases c
    join public.member_profiles member on member.id = c.user_id and member.chapter_id = c.chapter_id
    join public.member_roles r on r.user_id = p_actor and r.role = 'steward'
      and (r.chapter_id is null or r.chapter_id = c.chapter_id)
    where c.id = p_case_id and c.user_id <> p_actor
      and private.case_handoff_block(c) is null
      and private.steward_away_eligible(c.chapter_id, p_actor)
      and private.actor_role_covers_member(p_actor, c.chapter_id, 'steward', c.user_id, true)
  )
$function$;
revoke all on function private.case_handoff_eligible(uuid, uuid) from public, anon, authenticated, service_role;

-- The case's handoffs for the Steward who holds it now, and read-only for a
-- Grievance coordinator who can work it. One refusal for everyone else.
create function public.get_case_handoff(p_case_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  actor uuid := auth.uid();
  c public.member_cases;
  mine boolean;
  blocked text;
begin
  perform private.member_pin_require_full_session();
  if actor is null or private.mfa_satisfied() is not true then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into c from public.member_cases where id = p_case_id;
  mine := c.steward_user_id = actor;
  if c.id is null or c.user_id = actor or c.chapter_id is null
    or c.organization_id is distinct from private.current_member_organization()
    or private.casework_staff_can_access(c.id) is not true
    or (mine is not true and public.staff_can_see_user(c.user_id, 'coordinator') is not true) then
    raise exception 'case unavailable' using errcode = '42501', detail = 'case_handoff_unavailable';
  end if;
  mine := coalesce(mine, false);
  blocked := private.case_handoff_block(c);
  return jsonb_build_object(
    'mine', mine,
    'blocked', blocked,
    'pending', (
      select jsonb_build_object('id', h.id, 'to', receiver.full_name, 'sentAt', h.created_at)
      from private.case_handoffs h left join public.member_profiles receiver on receiver.id = h.to_steward_id
      where h.case_id = c.id and private.case_handoff_open(h)),
    'notes', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'from', n.giver, 'to', n.receiver, 'note', n.note, 'at', n.resolved_at)
        order by n.resolved_at desc, n.id)
      from (
        select h.id, giver.full_name as giver, receiver.full_name as receiver, h.note, h.resolved_at
        from private.case_handoffs h
        left join public.member_profiles giver on giver.id = h.from_steward_id
        left join public.member_profiles receiver on receiver.id = h.to_steward_id
        where h.case_id = c.id and h.status = 'accepted' and h.note is not null
        order by h.resolved_at desc, h.id limit 10
      ) n), '[]'::jsonb),
    'reminders', case when mine then (
      select count(*) from private.steward_private_reminders r
      where r.owner_id = actor and r.case_id = c.id and r.archived_at is null) else 0 end,
    'candidates', case when mine and blocked is null then coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.full_name, 'open', s.open_cases) order by s.full_name, s.id)
      from (
        select p.id, p.full_name, (
          select count(*) from public.member_cases held
          where held.steward_user_id = p.id and held.chapter_id = c.chapter_id
            and held.status = 'active' and held.learning_undone_at is null) as open_cases
        from private.member_stewards_for_chapter(c.chapter_id) roster
        join public.member_profiles p on p.id = roster.steward_id
        where p.id <> actor and private.case_handoff_eligible(c.id, p.id)
      ) s), '[]'::jsonb) else '[]'::jsonb end);
end;
$function$;
revoke all on function public.get_case_handoff(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_case_handoff(uuid) to authenticated;

-- What a Steward reads before accepting: the kind of case, its step and its next
-- day. No member, reference, title or note; those open with the case.
create function public.list_case_handoff_offers()
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  actor uuid := auth.uid();
  org uuid := private.current_member_organization();
begin
  perform private.member_pin_require_full_session();
  if actor is null or org is null or private.mfa_satisfied() is not true
    or public.member_has_role(array['steward']) is not true then
    raise exception 'steward role required' using errcode = '42501', detail = 'case_handoff_scope';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', offer.id, 'from', offer.giver, 'caseType', offer.case_type,
      'step', offer.step, 'dueOn', offer.due_on, 'sentAt', offer.created_at) order by offer.created_at, offer.id)
    from (
      select h.id, giver.full_name as giver, c.case_type, c.step, h.created_at, (
        select min(due.day) from (
          select c.deadline as day
          union all select private.local_day(d.time_zone, d.due_at) from public.casework_deadlines d
            where d.case_id = c.id and d.status in ('active', 'extended', 'missed')
        ) due) as due_on
      from private.case_handoffs h
      join public.member_cases c on c.id = h.case_id
      join public.member_profiles giver on giver.id = h.from_steward_id
      where h.to_steward_id = actor and h.organization_id = org and private.case_handoff_open(h)
        and private.case_handoff_eligible(c.id, actor)
      order by h.created_at, h.id limit 50
    ) offer), '[]'::jsonb);
end;
$function$;
revoke all on function public.list_case_handoff_offers() from public, anon, authenticated, service_role;
grant execute on function public.list_case_handoff_offers() to authenticated;

create function public.save_case_handoff(p_action text, p_case_id uuid default null, p_handoff_id uuid default null,
  p_to uuid default null, p_note text default null, p_share_reminders boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  actor uuid := auth.uid();
  org uuid := private.current_member_organization();
  clean_note text := nullif(btrim(coalesce(p_note, ''), ' ' || chr(9) || chr(10) || chr(11) || chr(12) || chr(13)), '');
  c public.member_cases;
  h private.case_handoffs;
  receiver_name text;
begin
  perform private.member_pin_require_full_session();
  if actor is null or org is null or private.mfa_satisfied() is not true
    or public.member_has_role(array['steward']) is not true then
    raise exception 'steward role required' using errcode = '42501', detail = 'case_handoff_scope';
  end if;

  if p_action = 'offer' then
    select * into c from public.member_cases where id = p_case_id for update;
    if c.id is null or c.steward_user_id is distinct from actor or c.user_id = actor
      or c.organization_id is distinct from org or private.casework_staff_can_access(c.id) is not true then
      raise exception 'case unavailable' using errcode = '42501', detail = 'case_handoff_unavailable';
    end if;
    if private.case_handoff_block(c) is not null then
      raise exception 'case cannot be handed off' using errcode = '22023', detail = 'case_handoff_blocked';
    end if;
    if char_length(clean_note) > 2000 then
      raise exception 'note too long' using errcode = '22023', detail = 'case_handoff_note';
    end if;
    if p_to is null or p_to = actor or not private.case_handoff_eligible(c.id, p_to) then
      raise exception 'receiver unavailable' using errcode = '22023', detail = 'case_handoff_receiver';
    end if;
    select * into h from private.case_handoffs where case_id = c.id and status = 'pending' for update;
    if private.case_handoff_open(h) then
      -- A retry after a lost reply is the same offer; another one waits.
      if h.to_steward_id is not distinct from p_to and h.note is not distinct from clean_note
        and h.share_reminders = coalesce(p_share_reminders, false) then
        return jsonb_build_object('id', h.id, 'status', h.status);
      end if;
      raise exception 'case already offered' using errcode = '22023', detail = 'case_handoff_pending';
    end if;
    -- An offer that ended with a change of Steward is closed here.
    update private.case_handoffs set status = 'cancelled', resolved_at = now() where id = h.id;
    if (select count(*) from private.case_handoffs sent
        where sent.from_steward_id = actor and sent.created_at > now() - interval '24 hours') >= 40 then
      raise exception 'handoff limit' using errcode = '54000', detail = 'case_handoff_limit';
    end if;
    insert into private.case_handoffs(organization_id, chapter_id, case_id, from_steward_id, to_steward_id, note, share_reminders)
      values (c.organization_id, c.chapter_id, c.id, actor, p_to, clean_note, coalesce(p_share_reminders, false))
      returning * into h;
    perform private.notify_member(p_to, 'case.handoff.offered', '{}'::jsonb, 'cases');
    return jsonb_build_object('id', h.id, 'status', h.status);
  end if;

  select * into h from private.case_handoffs where id = p_handoff_id and organization_id = org for update;
  if h.id is null or p_action is null or p_action not in ('accept', 'decline', 'cancel')
    or (p_action = 'cancel' and h.from_steward_id is distinct from actor)
    or (p_action <> 'cancel' and h.to_steward_id is distinct from actor) then
    raise exception 'handoff changed' using errcode = '42501', detail = 'case_handoff_changed';
  end if;
  -- A retry after a lost reply gets the answer already recorded.
  if h.status = (case p_action when 'accept' then 'accepted' when 'decline' then 'declined' else 'cancelled' end) then
    return jsonb_build_object('id', h.id, 'status', h.status,
      'caseId', case when h.status = 'accepted' and exists (
        select 1 from public.member_cases held where held.id = h.case_id and held.steward_user_id = actor) then h.case_id end);
  end if;
  -- Without its giver, whose account is gone, an offer has ended: the case has no
  -- Steward either, and only a Grievance coordinator assigns it.
  if h.status <> 'pending' or h.from_steward_id is null then
    raise exception 'handoff changed' using errcode = '42501', detail = 'case_handoff_changed';
  end if;

  if p_action <> 'cancel' then
    select * into c from public.member_cases where id = h.case_id for update;
    if private.case_handoff_open(h) is not true
      or (p_action = 'accept' and not private.case_handoff_eligible(h.case_id, actor)) then
      raise exception 'handoff changed' using errcode = '42501', detail = 'case_handoff_changed';
    end if;
  end if;
  if p_action = 'accept' then
    select full_name into receiver_name from public.member_profiles where id = actor;
    update public.member_cases set steward_user_id = actor, steward_name = receiver_name, assigned_at = now() where id = c.id;
    insert into public.member_case_assignment_audit(case_id, actor_id, actor_name, before_assignment, after_assignment)
      values (c.id, actor, coalesce(receiver_name, 'Staff member'),
        jsonb_build_object('stewardUserId', c.steward_user_id, 'stewardName', c.steward_name,
          'coordinatorUserId', c.coordinator_user_id, 'coordinatorName', c.coordinator_name),
        jsonb_build_object('stewardUserId', actor, 'stewardName', receiver_name,
          'coordinatorUserId', c.coordinator_user_id, 'coordinatorName', c.coordinator_name));
    -- Only those that were on the case when the giver agreed.
    if h.share_reminders then
      update private.steward_private_reminders set owner_id = actor, updated_at = now()
        where owner_id = h.from_steward_id and case_id = c.id and archived_at is null and attached_at <= h.created_at;
    end if;
  end if;
  update private.case_handoffs set resolved_at = now(), status = case p_action
    when 'accept' then 'accepted' when 'decline' then 'declined' else 'cancelled' end
    where id = h.id returning * into h;
  if p_action <> 'cancel' then
    perform private.notify_member(h.from_steward_id, 'case.handoff.' || h.status, '{}'::jsonb, 'cases');
  end if;
  return jsonb_build_object('id', h.id, 'status', h.status, 'caseId', case when h.status = 'accepted' then h.case_id end);
end;
end;
$function$;
revoke all on function public.save_case_handoff(text, uuid, uuid, uuid, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.save_case_handoff(text, uuid, uuid, uuid, text, boolean) to authenticated;

create function public.get_my_caseload_balance()
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  actor uuid := auth.uid();
  chapter text := private.current_member_chapter();
begin
  perform private.member_pin_require_full_session();
  if actor is null or chapter is null or private.mfa_satisfied() is not true
    or private.steward_away_eligible(chapter, actor) is not true then
    raise exception 'steward role required' using errcode = '42501', detail = 'case_handoff_scope';
  end if;
  return (
    with roster as materialized (
      select r.steward_id from private.member_stewards_for_chapter(chapter) r
      where private.steward_away_eligible(chapter, r.steward_id)
    ), held as materialized (
      -- As the caseload lists them: active cases, never the Steward's own.
      select c.id, c.steward_user_id, c.deadline, c.time_zone from public.member_cases c
      join roster on roster.steward_id = c.steward_user_id
      where c.chapter_id = chapter and c.status = 'active' and c.learning_undone_at is null and c.user_id <> c.steward_user_id
    )
    select jsonb_build_object(
      'open', (select count(*) from held where held.steward_user_id = actor),
      -- By the date the case runs to first, as the caseload shows it: an open
      -- step deadline before the case's own.
      'overdue', (select count(*) from held where held.steward_user_id = actor
        and least(held.deadline, (select min(private.local_day(d.time_zone, d.due_at)) from public.casework_deadlines d
          where d.case_id = held.id and d.status in ('active', 'extended', 'missed'))) < private.local_day(held.time_zone, now())),
      'average', case when (select count(*) from roster) >= 3
        then round((select count(*) from held)::numeric / (select count(*) from roster), 2) end));
end;
$function$;
revoke all on function public.get_my_caseload_balance() from public, anon, authenticated, service_role;
grant execute on function public.get_my_caseload_balance() to authenticated;

-- Every path on which somebody changes a case's Steward writes this audit row,
-- so the member is told from here. Deleting a Steward's account writes none: the
-- case has no Steward then, and the member is told when the next one is named. Nothing is sent for a case being opened with its first
-- Steward in the same transaction (that has its own notice), for a closed case,
-- to a member who is that Steward or made the change, or for a seed or
-- maintenance write that carries no signed-in person. Several cases moved in
-- one transaction send one notice.
create function private.notify_member_of_case_steward()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare
  c public.member_cases;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if auth.uid() is null or new.before_assignment ->> 'stewardUserId' is not distinct from new.after_assignment ->> 'stewardUserId' then
    return null;
  end if;
  select * into c from public.member_cases where id = new.case_id;
  if c.id is null or c.status is distinct from 'active' or c.learning_undone_at is not null or c.created_at = now()
    or c.user_id = auth.uid() or c.user_id::text = new.after_assignment ->> 'stewardUserId'
    or exists (select 1 from public.member_notifications n
      where n.user_id = c.user_id and n.copy_key = 'case.steward_changed' and n.created_at = now()) then
    return null;
  end if;
  perform private.notify_member(c.user_id, 'case.steward_changed', '{}'::jsonb, 'cases');
  return null;
end;
$function$;
revoke all on function private.notify_member_of_case_steward() from public, anon, authenticated, service_role;

-- The statements that lock tables other people write to come last. The two
-- people point at member_profiles and not at auth.users, which every sign-in
-- writes: a profile is deleted with its account, so the effect is the same
-- (as member_vp_case_reviews.reviewed_by).
alter table private.case_handoffs
  add constraint case_handoffs_from_steward_id_fkey foreign key (from_steward_id) references public.member_profiles(id) on delete set null,
  add constraint case_handoffs_to_steward_id_fkey foreign key (to_steward_id) references public.member_profiles(id) on delete set null,
  add constraint case_handoffs_organization_id_chapter_id_fkey foreign key (organization_id, chapter_id) references public.chapters(organization_id, id) on delete cascade,
  add constraint case_handoffs_case_id_fkey foreign key (case_id) references public.member_cases(id) on delete cascade;
create trigger notify_member_of_case_steward after insert on public.member_case_assignment_audit
for each row execute function private.notify_member_of_case_steward();

insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and schema_name = 'private' and table_name = 'case_handoffs')
  or (kind = 'trigger' and schema_name = 'public' and table_name = 'member_case_assignment_audit'
    and object_name = 'notify_member_of_case_steward')
  or (kind = 'function' and schema_name = 'private' and object_name = 'notify_member_of_case_steward()');

comment on function public.get_case_handoff(uuid) is
  '#14158: the pending offer, the notes left by earlier Stewards, and who could take the case, for the Steward who holds it now; without the offer form for a Grievance coordinator who can work it. Nobody else.';
comment on function public.list_case_handoff_offers() is
  '#14158: cases offered to the calling Steward: kind, step and next day only, never the member, the reference, the title or the note.';
comment on function public.get_my_caseload_balance() is
  '#14158: the calling Steward''s open and overdue cases in their chapter, and the average over its Stewards when there are at least three; no name and no other count.';
comment on function public.save_case_handoff(text, uuid, uuid, uuid, text, boolean) is
  '#14158: the Steward who holds a case offers it or takes the offer back; the Steward it was offered to accepts or declines. Only acceptance moves the case.';

notify pgrst, 'reload schema';
commit;

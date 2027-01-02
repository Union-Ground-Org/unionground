-- Follow-ups to #14787 (record #14668) and #14814 (record #14681), the small
-- review findings kept for one change after both merged.
-- Four live definitions are re-emitted; nothing else changes.
-- * public.list_member_contact_log (live 20261218195000_steward_member_contact_log.sql): canLog now also
--   applies the staff gate public.save_chapter_contact_log applies before it
--   saves (private.institutional_context(true): a chapter staff grant or the
--   records office), so the form is not offered to a caller the save would
--   refuse (#14787 r3o5).
-- * public.submit_chapter_handshake_request (live 20261218205000_president_inter_local_agreement_requests.sql): a
--   verified partner whose chapter has no organization yet is found the way
--   public.request_chapter_handshake finds it, so a request the Admin could
--   send is not refused here (#14814 r1o1).
-- * public.decide_chapter_handshake_request and the canDecide flag of
--   public.list_chapter_handshake_requests: the chapter's Admin grant only. That
--   is the grant public.request_chapter_handshake checks when an approval sends
--   the request, so an Admin who holds only the organization role is not shown
--   an Approve that fails (#14814 r1o3, r2o2).
-- * public.list_chapter_handshake_requests returns the newest 100 requests and
--   says so ('limit'), as the page states (#14814 r1o6), and names the
--   caller's chapter ('chapterId') so the page leaves its own local out of the
--   partner choices (#14814 r1o4).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
-- The hosted runner applies under an empty search_path; replay the same way.
set local search_path = pg_catalog;

create or replace function public.list_member_contact_log(p_member_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  caller uuid := auth.uid();
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
begin
  perform private.member_pin_require_full_session();
  if caller is null or org is null or not coalesce(private.mfa_satisfied(), false) then
    raise exception 'contact access required' using errcode = '42501';
  end if;
  -- The member's own history reads empty: they are never one of its readers.
  if p_member_id is null or p_member_id = caller then
    return pg_catalog.jsonb_build_object('canLog', false, 'contacts', '[]'::jsonb);
  end if;
  return pg_catalog.jsonb_build_object(
    -- Whether a new entry for this member may be saved in the caller's current
    -- chapter, as public.save_chapter_contact_log would decide it.
    'canLog', chapter is not null
      and coalesce(private.member_has_chapter_staff_grant(chapter, array['steward','coordinator','advisor','admin','vp'])
        or private.chapter_office_role_present(chapter, 'records'), false)
      and coalesce(private.chapter_contact_entry_allowed(chapter, p_member_id, null), false)
      and exists (select 1 from public.member_chapter_memberships cm
        where cm.chapter_id = chapter and cm.user_id = p_member_id and cm.status = 'active'),
    'contacts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', l.id, 'chapterId', l.chapter_id, 'occurredAt', l.occurred_at, 'channel', l.channel,
        'purpose', l.purpose, 'summary', l.summary, 'outcome', l.outcome, 'followUpAt', l.follow_up_at,
        'caseId', l.case_id, 'caseReference', c.reference,
        'byYou', l.created_by = caller, 'authorName', a.full_name
      ) order by l.occurred_at desc, l.id)
      from public.chapter_contact_log l
      left join public.member_profiles a on a.id = l.created_by
      left join public.member_cases c on c.id = l.case_id
      where l.subject_user_id = p_member_id
        and l.organization_id = org
        and l.archived_at is null
        and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
    ), '[]'::jsonb));
end;
$function$;

create or replace function public.submit_chapter_handshake_request(
  p_partner_org_id text, p_title text, p_purpose text, p_data_scope text, p_idempotency_key uuid
) returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  caller uuid;
  org uuid;
  chapter text;
  receiving text;
  existing private.chapter_handshake_requests%rowtype;
  created private.chapter_handshake_requests%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := auth.uid();
  org := private.current_member_organization();
  chapter := private.current_member_chapter();
  perform private.member_pin_require_full_session();
  if caller is not null and private.is_shared_demo_persona_user(caller) then
    raise exception 'Practice only' using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  if caller is null or org is null or chapter is null or not coalesce(private.mfa_satisfied(), false)
     or not exists (select 1 from public.chapters c where c.id = chapter and c.organization_id = org)
     or not coalesce(private.member_has_chapter_staff_grant(chapter, array['vp'])
       or private.has_organization_role(org, array['vp']), false) then
    raise exception 'president role required' using errcode = '42501';
  end if;
  if p_idempotency_key is null or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title, ''))) not between 1 and 160
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_purpose, ''))) not between 1 and 4000
     or p_data_scope is null or p_data_scope not in ('docs_only', 'no_member_data', 'aggregate_only') then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  if not private.organization_clears_signup_boundary(org) then
    raise exception 'partner is not onboarded for two-sided requests' using errcode = '22023';
  end if;
  select b.chapter_id into receiving
  from public.chapter_union_org_bindings b
  where b.union_org_id = p_partner_org_id and b.status = 'verified'
    and private.catalog_registry_identity_visible(p_partner_org_id)
    and exists (select 1 from public.chapters c where c.id = b.chapter_id
      and (c.organization_id = org or private.organization_visible_in_directory(c.organization_id)
        or (c.organization_id is null and not exists (select 1 from private.bot_production_marks m
          where m.kind = 'chapter' and m.record_id = c.id))));
  if receiving is null or receiving = chapter then
    raise exception 'partner is not onboarded for two-sided requests' using errcode = '22023';
  end if;
  select * into existing from private.chapter_handshake_requests r
    where r.requested_by = caller and r.request_key = p_idempotency_key;
  if found then
    if existing.chapter_id <> chapter or existing.partner_org_id <> p_partner_org_id
       or existing.title <> pg_catalog.btrim(p_title) or existing.purpose <> pg_catalog.btrim(p_purpose)
       or existing.data_scope <> p_data_scope then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    return private.chapter_handshake_request_json(existing, caller);
  end if;
  insert into private.chapter_handshake_requests(organization_id, chapter_id, partner_org_id, title, purpose, data_scope, requested_by, request_key)
    values (org, chapter, p_partner_org_id, pg_catalog.btrim(p_title), pg_catalog.btrim(p_purpose), p_data_scope, caller, p_idempotency_key)
    returning * into created;
  insert into private.chapter_handshake_request_events(request_id, actor_id, transition) values (created.id, caller, 'submitted');
  return private.chapter_handshake_request_json(created, caller);
end;
$function$;

create or replace function public.decide_chapter_handshake_request(p_request_id uuid, p_decision text, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  caller uuid;
  org uuid;
  chapter text;
  target private.chapter_handshake_requests%rowtype;
  sent jsonb;
  note text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := auth.uid();
  org := private.current_member_organization();
  chapter := private.current_member_chapter();
  note := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  perform private.member_pin_require_full_session();
  if caller is not null and private.is_shared_demo_persona_user(caller) then
    raise exception 'Practice only' using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  if caller is null or org is null or chapter is null or not coalesce(private.mfa_satisfied(), false)
     or not coalesce(private.member_has_chapter_staff_grant(chapter, array['admin']), false) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve', 'decline')
     or (p_decision = 'decline' and note is null)
     or pg_catalog.char_length(coalesce(note, '')) > 2000 then
    raise exception 'invalid decision' using errcode = '22023';
  end if;
  select * into target from private.chapter_handshake_requests r
    where r.id = p_request_id and r.organization_id = org and r.chapter_id = chapter for update;
  if not found then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  if target.status <> 'pending' then
    raise exception 'request already decided' using errcode = 'PT409';
  end if;
  if p_decision = 'approve' then
    sent := public.request_chapter_handshake(target.partner_org_id, target.title, target.purpose, target.data_scope, target.id);
    update private.chapter_handshake_requests set status = 'approved', decided_by = caller, decided_at = pg_catalog.now(),
      decision_note = note, handshake_id = (sent ->> 'id')::uuid
      where id = target.id returning * into target;
  else
    update private.chapter_handshake_requests set status = 'declined', decided_by = caller, decided_at = pg_catalog.now(),
      decision_note = note
      where id = target.id returning * into target;
  end if;
  insert into private.chapter_handshake_request_events(request_id, actor_id, transition, note)
    values (target.id, caller, case when p_decision = 'approve' then 'approved' else 'declined' end, note);
  return private.chapter_handshake_request_json(target, caller);
end;
$function$;

create or replace function public.list_chapter_handshake_requests()
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  caller uuid := auth.uid();
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
  may_request boolean := false;
  may_decide boolean := false;
begin
  perform private.member_pin_require_full_session();
  if caller is null or org is null or chapter is null or not coalesce(private.mfa_satisfied(), false)
     or not exists (select 1 from public.chapters c where c.id = chapter and c.organization_id = org) then
    return pg_catalog.jsonb_build_object('canRequest', false, 'canDecide', false, 'requests', '[]'::jsonb);
  end if;
  may_request := coalesce(private.member_has_chapter_staff_grant(chapter, array['vp'])
    or private.has_organization_role(org, array['vp']), false);
  may_decide := coalesce(private.member_has_chapter_staff_grant(chapter, array['admin']), false);
  return pg_catalog.jsonb_build_object('canRequest', may_request, 'canDecide', may_decide,
    'requests', case when may_request or may_decide then coalesce((
      select pg_catalog.jsonb_agg(private.chapter_handshake_request_json(r, caller) order by r.requested_at desc, r.id)
      from private.chapter_handshake_requests r
      where r.id in (select q.id from private.chapter_handshake_requests q
        where q.organization_id = org and q.chapter_id = chapter
        order by q.requested_at desc, q.id limit 100)), '[]'::jsonb) else '[]'::jsonb end,
    'limit', 100, 'chapterId', chapter);
end;
$function$;

do $assert_follow_ups$
declare
  body text;
begin
  select p.prosrc into body from pg_catalog.pg_proc p
    where p.oid = 'public.decide_chapter_handshake_request(uuid,text,text)'::pg_catalog.regprocedure;
  if pg_catalog.strpos(body, 'has_organization_role') > 0 then
    raise exception 'decide still admits the organization role';
  end if;
  select p.prosrc into body from pg_catalog.pg_proc p
    where p.oid = 'public.list_chapter_handshake_requests()'::pg_catalog.regprocedure;
  if pg_catalog.strpos(body, 'has_organization_role(org, array[''admin''])') > 0 or pg_catalog.strpos(body, 'limit 100') = 0 then
    raise exception 'list is not bounded to the chapter Admin grant';
  end if;
  select p.prosrc into body from pg_catalog.pg_proc p
    where p.oid = 'public.list_member_contact_log(uuid)'::pg_catalog.regprocedure;
  if pg_catalog.strpos(body, 'chapter_office_role_present(chapter, ''records'')') = 0 then
    raise exception 'contact log canLog misses the save gates';
  end if;
end;
$assert_follow_ups$;
notify pgrst, 'reload schema';
commit;

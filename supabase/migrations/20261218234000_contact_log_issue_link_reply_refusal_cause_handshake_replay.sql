-- One migration for three compatible records (combine by default,
-- project decision; stamp 234000 in the MIGRATION-LINE-2100 table).
-- They touch different tables and functions, take only short locks, and share
-- this file's rollback (it is one transaction) and its verification.
--
-- REQ-UNIONGROUND-CONTACT-LOG-WORKPLACE-ISSUE-LINK-20261219 (#14793, lead):
--   public.chapter_contact_log and public.chapter_contact_log_versions carry an
--   optional workplace_issue_id, one public.member_intake_reports row of
--   category workplace_issue, kept on every version as case_id is (the audit
--   row names the entry, which carries it). public.save_chapter_contact_log
--   takes p_workplace_issue_id (default null, so every existing caller keeps
--   working; an edit that does not send it keeps the link unless the entry
--   moves to another member) and refuses an issue that is not the subject
--   member's own, not in the caller's chapter or not readable to the caller
--   under member_intake_reports_read, with 'workplace issue is outside this
--   contact' (42501). public.restore_chapter_contact_log keeps the link on the
--   version it writes. public.list_member_contact_log returns the linked
--   issue's id and title only to a reader of that issue.
-- UX-UNIONGROUND-STEWARD-REPLY-REFUSAL-NAMES-THE-REAL-CAUSE-20261219 (#14920):
--   public.send_steward_reply (20261218228000) still answers 'conversation not
--   found' (22023) for both refusals, and now adds the detail
--   'steward_reading_closed' when the steward covers the member but the
--   steward-reading rule closes the thread, so the website and both phones say
--   that the chapter's Admin could open reading only then; lost coverage keeps
--   its old handling.
-- UX-UNIONGROUND-HANDSHAKE-RETRY-AFTER-ADMIN-ONLY-DEPLOY-20261219 (#14888,
--   follow-up line 2): public.request_chapter_handshake (20261218227000)
--   replays a request this caller already sent before refusing a non-Admin
--   who still holds a chapter staff grant (the handshake row is staff-read), so
--   a retry of a send left uncertain before that migration is not told it
--   failed. A caller with no such request is still refused first, and nothing
--   is written without the Admin grant.
-- Left out: #14888 line 3 (the handshake bot needs an Admin sender). It is a
--   SAMPLE bot account or seeding change, not a database migration.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
declare
  previous record;
begin
  for previous in select * from (values
    ('public.save_chapter_contact_log(uuid,text,text,text,text,text,timestamp with time zone,timestamp with time zone,uuid,uuid,uuid,boolean)', '78ae06ec7eeca6a7fd83b3841a9f396f'),
    ('public.restore_chapter_contact_log(uuid,text,uuid)', '6859c68092e32794b37cf4ec46d046e0'),
    ('public.list_member_contact_log(uuid)', '0736cf0ad78436588f5faacab32fafd3'),
    ('public.send_steward_reply(uuid,text)', '09cc5d0fa6027e756520787aba25f90c'),
    ('public.request_chapter_handshake(text,text,text,text,uuid)', '47b83151e3ad658ed7b33fcdef9f7a12')
  ) as checked(signature, hash) loop
    if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
          from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(previous.signature))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessor$;

-- #14793: the link, on the entry and on every version.
alter table public.chapter_contact_log
  add column workplace_issue_id uuid references public.member_intake_reports(id) on delete set null;
alter table public.chapter_contact_log_versions
  add column workplace_issue_id uuid;
create index chapter_contact_log_workplace_issue_idx
  on public.chapter_contact_log (workplace_issue_id) where workplace_issue_id is not null;
comment on column public.chapter_contact_log.workplace_issue_id is
  '#14793: the subject member''s own workplace issue (public.member_intake_reports, category workplace_issue) this contact is about; set only through public.save_chapter_contact_log, read only by a reader of that issue.';
comment on column public.chapter_contact_log_versions.workplace_issue_id is
  '#14793: public.chapter_contact_log.workplace_issue_id as it was in this version.';

drop function public.save_chapter_contact_log(uuid, text, text, text, text, text, timestamp with time zone, timestamp with time zone, uuid, uuid, uuid, boolean);
CREATE FUNCTION public.save_chapter_contact_log(p_contact_id uuid, p_contact_kind text, p_channel text, p_purpose text, p_summary text, p_outcome text, p_occurred_at timestamp with time zone, p_follow_up_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_subject_user_id uuid DEFAULT NULL::uuid, p_case_id uuid DEFAULT NULL::uuid, p_task_id uuid DEFAULT NULL::uuid, p_archive boolean DEFAULT false, p_workplace_issue_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare ctx record; saved public.chapter_contact_log%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into ctx from private.institutional_context(true);
  if not private.can_read_chapter_contact_record(ctx.chapter_id) then raise exception 'contact access required' using errcode='42501'; end if;
  if p_contact_kind not in ('member','management','community','provider','other')
     or p_channel not in ('in_person','phone','email','message','meeting','other')
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_purpose, ''))) not between 1 and 160
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_summary, ''))) not between 1 and 4000
     or pg_catalog.char_length(coalesce(p_outcome, '')) > 1000
     or p_occurred_at is null or (p_follow_up_at is not null and p_follow_up_at < p_occurred_at) then
    raise exception 'invalid contact log' using errcode = '22023';
  end if;
  if not private.chapter_contact_entry_allowed(ctx.chapter_id, p_subject_user_id, p_case_id) then
    raise exception 'contact access required' using errcode='42501';
  end if;

  if p_subject_user_id is not null and not exists (
    select 1 from public.member_chapter_memberships cm where cm.chapter_id = ctx.chapter_id and cm.user_id = p_subject_user_id and cm.status = 'active'
  ) then raise exception 'contact subject is outside this chapter' using errcode = '42501'; end if;
  if p_case_id is not null and not exists (
    select 1 from public.member_cases c join public.member_profiles p on p.id = c.user_id
    where c.id = p_case_id and p.chapter_id = ctx.chapter_id
  ) then raise exception 'case is outside this chapter' using errcode = '42501'; end if;
  if p_task_id is not null and not exists (
    select 1 from public.chapter_tasks t where t.id = p_task_id and t.chapter_id = ctx.chapter_id
  ) then raise exception 'task is outside this chapter' using errcode = '42501'; end if;
  -- #14793: a workplace issue the subject member raised in this chapter, and
  -- one the caller may read under member_intake_reports_read.
  if p_workplace_issue_id is not null and not exists (
    select 1 from public.member_intake_reports r
    where r.id = p_workplace_issue_id
      and r.category = 'workplace_issue'
      and p_subject_user_id is not null and r.reporter_id = p_subject_user_id
      and r.chapter_id = ctx.chapter_id
      and r.chapter_id = private.current_member_chapter()
      and public.member_has_role(array['steward','coordinator'])
      and private.intake_report_in_caller_scope(r.reporter_id, r.chapter_id)
  ) then raise exception 'workplace issue is outside this contact' using errcode = '42501'; end if;

  if p_contact_id is null then
    insert into public.chapter_contact_log (
      organization_id, chapter_id, subject_user_id, contact_kind, channel, purpose, summary,
      outcome, occurred_at, follow_up_at, case_id, task_id, created_by, updated_by, archived_at,
      workplace_issue_id
    ) values (
      ctx.organization_id, ctx.chapter_id, p_subject_user_id, p_contact_kind, p_channel,
      pg_catalog.btrim(p_purpose), pg_catalog.btrim(p_summary), nullif(pg_catalog.btrim(p_outcome), ''),
      p_occurred_at, p_follow_up_at, p_case_id, p_task_id, ctx.caller_id, ctx.caller_id,
      case when p_archive then pg_catalog.now() end, p_workplace_issue_id
    ) returning * into saved;
    insert into public.chapter_contact_log_versions (
      contact_id, chapter_id, version, subject_user_id, contact_kind, channel, purpose, summary,
      outcome, occurred_at, follow_up_at, case_id, task_id, archived_at, changed_by, changed_at,
      workplace_issue_id
    ) values (
      saved.id, saved.chapter_id, 1, saved.subject_user_id, saved.contact_kind, saved.channel,
      saved.purpose, saved.summary, saved.outcome, saved.occurred_at, saved.follow_up_at,
      saved.case_id, saved.task_id, saved.archived_at, ctx.caller_id, pg_catalog.now(),
      saved.workplace_issue_id
    );
    insert into private.chapter_contact_log_audit (contact_id, actor_id, action, created_at)
    values (saved.id, ctx.caller_id, 'created', pg_catalog.now());
  else
    with pre as (
      select *
      from public.chapter_contact_log l
      where l.id = p_contact_id
        and l.organization_id = ctx.organization_id
        and l.chapter_id = ctx.chapter_id
        and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
      for update
    ),
    written as (
      update public.chapter_contact_log l set
        subject_user_id = p_subject_user_id, contact_kind = p_contact_kind, channel = p_channel,
        purpose = pg_catalog.btrim(p_purpose), summary = pg_catalog.btrim(p_summary),
        outcome = nullif(pg_catalog.btrim(p_outcome), ''), occurred_at = p_occurred_at,
        follow_up_at = p_follow_up_at, case_id = p_case_id, task_id = p_task_id,
        -- #14793: a caller that does not send the link keeps it, unless the
        -- entry moves to another member, whose issue it cannot be.
        workplace_issue_id = case
          when p_workplace_issue_id is not null then p_workplace_issue_id
          when p_subject_user_id is distinct from pre.subject_user_id then null
          else pre.workplace_issue_id end,
        updated_by = ctx.caller_id, updated_at = pg_catalog.now(),
        archived_at = case when p_archive then pg_catalog.now() else null end
      from pre
      where l.id = pre.id
      returning l.*
    ),
    versioned as (
      insert into public.chapter_contact_log_versions (
        contact_id, chapter_id, version, subject_user_id, contact_kind, channel, purpose, summary,
        outcome, occurred_at, follow_up_at, case_id, task_id, archived_at, changed_by, changed_at,
        workplace_issue_id
      )
      select
        pre.id,
        pre.chapter_id,
        (select coalesce(max(v.version), 0) + 1 from public.chapter_contact_log_versions v where v.contact_id = pre.id),
        pre.subject_user_id, pre.contact_kind, pre.channel, pre.purpose, pre.summary, pre.outcome,
        pre.occurred_at, pre.follow_up_at, pre.case_id, pre.task_id, pre.archived_at,
        ctx.caller_id, pg_catalog.now(), pre.workplace_issue_id
      from pre
      returning contact_id
    ),
    audited as (
      insert into private.chapter_contact_log_audit (contact_id, actor_id, action, created_at)
      select
        written.id,
        ctx.caller_id,
        case
          when pre.archived_at is null and written.archived_at is not null then 'archived'
          when pre.archived_at is not null and written.archived_at is null then 'unarchived'
          else 'edited'
        end,
        pg_catalog.now()
      from pre
      cross join written
      returning contact_id
    )
    select written.* into saved
    from written
    left join versioned on true
    left join audited on true;
    if saved.id is null then raise exception 'contact log not found' using errcode = 'P0002'; end if;
  end if;
  return pg_catalog.to_jsonb(saved);
end;
end;
$function$;
revoke all on function public.save_chapter_contact_log(uuid, text, text, text, text, text, timestamp with time zone, timestamp with time zone, uuid, uuid, uuid, boolean, uuid) from public, anon, authenticated, service_role;
grant execute on function public.save_chapter_contact_log(uuid, text, text, text, text, text, timestamp with time zone, timestamp with time zone, uuid, uuid, uuid, boolean, uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.restore_chapter_contact_log(p_contact_id uuid, p_expected_chapter text, p_expected_organization uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ctx record;
  pre public.chapter_contact_log%rowtype;
  saved public.chapter_contact_log%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into ctx from private.institutional_context(true);
  if (p_expected_chapter, p_expected_organization) is distinct from (ctx.chapter_id, ctx.organization_id) then
    raise exception 'chapter context changed' using errcode = '42501';
  end if;
  if not private.can_read_chapter_contact_record(ctx.chapter_id) then
    raise exception 'contact access required' using errcode = '42501';
  end if;

  select * into pre
  from public.chapter_contact_log l
  where l.id = p_contact_id
    and l.organization_id = ctx.organization_id
    and l.chapter_id = ctx.chapter_id
    and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
  for update;
  if pre.id is null then
    raise exception 'contact log not found' using errcode = 'P0002';
  end if;
  if pre.archived_at is null then
    raise exception 'contact log is not archived' using errcode = 'PT409';
  end if;

  update public.chapter_contact_log l set
    archived_at = null,
    updated_by = ctx.caller_id,
    updated_at = pg_catalog.now()
  where l.id = pre.id
  returning * into saved;

  -- The same history an unarchiving save_chapter_contact_log writes: the
  -- state before the change as the next version, then the audit action.
  insert into public.chapter_contact_log_versions (
    contact_id, chapter_id, version, subject_user_id, contact_kind, channel, purpose, summary,
    outcome, occurred_at, follow_up_at, case_id, task_id, archived_at, changed_by, changed_at,
    workplace_issue_id
  ) values (
    pre.id, pre.chapter_id,
    (select coalesce(max(v.version), 0) + 1 from public.chapter_contact_log_versions v where v.contact_id = pre.id),
    pre.subject_user_id, pre.contact_kind, pre.channel, pre.purpose, pre.summary, pre.outcome,
    pre.occurred_at, pre.follow_up_at, pre.case_id, pre.task_id, pre.archived_at,
    ctx.caller_id, pg_catalog.now(), pre.workplace_issue_id
  );
  insert into private.chapter_contact_log_audit (contact_id, actor_id, action, created_at)
  values (saved.id, ctx.caller_id, 'unarchived', pg_catalog.now());

  return pg_catalog.to_jsonb(saved);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_member_contact_log(p_member_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        -- #14793: the linked workplace issue, only to a reader of that issue.
        'workplaceIssueId', issue.id, 'workplaceIssueTitle', issue.title,
        'byYou', l.created_by = caller, 'authorName', a.full_name
      ) order by l.occurred_at desc, l.id)
      from public.chapter_contact_log l
      left join public.member_profiles a on a.id = l.created_by
      left join public.member_cases c on c.id = l.case_id
      left join public.member_intake_reports issue on issue.id = l.workplace_issue_id
        and issue.chapter_id = chapter
        and public.member_has_role(array['steward','coordinator'])
        and private.intake_report_in_caller_scope(issue.reporter_id, issue.chapter_id)
      where l.subject_user_id = p_member_id
        and l.organization_id = org
        and l.archived_at is null
        and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
    ), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.send_steward_reply(p_conversation_id uuid, p_body text)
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
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''));
  convo record;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;

  if clean_body = '' or pg_catalog.char_length(clean_body) > 4000 then
    raise exception 'reply must be between 1 and 4000 characters' using errcode = '22023';
  end if;

  if pg_catalog.regexp_replace(clean_body, '[' || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(9) || ']', '', 'g') ~ '[[:cntrl:]]' then
    raise exception 'reply contains unsupported control characters' using errcode = '22023';
  end if;

  -- #14837: a conversation the steward cannot read gets the unknown answer.
  select id, user_id into convo
  from public.member_conversations
  where id = p_conversation_id
    and public.staff_can_see_user(user_id, 'steward');

  if not found then
    raise exception 'conversation not found' using errcode = '22023';
  end if;
  -- #14920: the same answer, with a detail naming the steward-reading rule,
  -- for a steward who covers the member but may not read this thread. They
  -- hold the member's coverage already; the detail says only that the
  -- chapter's Admin could open reading, so the clients can say so.
  if not private.steward_actor_reads_conversation(caller, convo.id) then
    raise exception 'conversation not found' using errcode = '22023', detail = 'steward_reading_closed';
  end if;

  insert into public.member_messages (conversation_id, user_id, sender_kind, sender_name, body)
  values (convo.id, convo.user_id, 'steward', 'Chapter steward', clean_body);

  update public.member_conversations set updated_at = now() where id = convo.id;

  return pg_catalog.jsonb_build_object('conversationId', convo.id);
end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.request_chapter_handshake(p_partner_org_id text, p_title text, p_purpose text, p_data_scope text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  chapter text := private.current_member_chapter();
  receiving text;
  created public.chapter_handshakes%rowtype;
  prior_event public.chapter_handshake_events%rowtype;
  caller_organization uuid;
  is_admin boolean;
begin
  if caller is null or chapter is null then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  -- #14888: a request this caller already sent is answered by its replay
  -- below even when they no longer hold the Admin grant, so a retry of a send
  -- left uncertain before 20261218227000 is not told it failed, while they
  -- still hold a chapter staff grant. Anyone else
  -- without the grant is refused here, before any registry row is read, and
  -- nothing new is written without it (checked again before the insert).
  is_admin := private.member_has_chapter_staff_grant(chapter, array['admin']);
  -- The replay returns the handshake row, which only chapter staff read
  -- (chapter_handshakes_read_participant), so it needs a staff grant still.
  if not is_admin and (p_idempotency_key is null
     or not private.member_has_chapter_staff_grant(chapter, array['steward','coordinator','advisor','admin','vp'])
     or not exists (
    select 1 from public.chapter_handshake_events used
    where used.actor = caller and used.actor_chapter_id = chapter and used.transition = 'requested'
      and (used.idempotency_key = p_idempotency_key
        or used.idempotency_key = (select k.storage_key from private.scoped_operation_keys k
          where k.namespace = 'chapter-handshake' and k.scope_key = chapter || ':' || caller::text
            and k.request_key = p_idempotency_key)))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_idempotency_key is null or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title,''))) not between 1 and 160
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_purpose,''))) not between 1 and 4000
     or p_data_scope not in ('docs_only','no_member_data','aggregate_only') then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  -- An unverified self-created organization cannot hand-shake, so it gets
  -- the not-onboarded answer before any registry binding is read: the answer
  -- never depends on whether the partner has a verified binding. A legacy
  -- chapter with no organization keeps its previous behaviour.
  caller_organization := private.current_member_organization();
  if caller_organization is not null
     and not private.organization_clears_signup_boundary(caller_organization) then
    raise exception 'partner is not onboarded for two-sided requests' using errcode = '22023';
  end if;
  select b.chapter_id into receiving
  from public.chapter_union_org_bindings b
  where b.union_org_id = p_partner_org_id and b.status = 'verified'
    and private.catalog_registry_identity_visible(p_partner_org_id)
    and exists (select 1 from public.chapters c where c.id = b.chapter_id
      and (c.organization_id = caller_organization
        or private.organization_visible_in_directory(c.organization_id)
        or (c.organization_id is null and not exists (select 1 from private.bot_production_marks m
          where m.kind = 'chapter' and m.record_id = c.id))));
  if receiving is null or receiving = chapter then
    raise exception 'partner is not onboarded for two-sided requests' using errcode = '22023';
  end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.chapter_handshake_events used
    where used.idempotency_key = p_idempotency_key and used.actor = caller and used.actor_chapter_id = chapter) then
    p_idempotency_key := private.scoped_operation_key('chapter-handshake', chapter || ':' || caller::text, p_idempotency_key, (select c.organization_id from public.chapters c where c.id=chapter), caller);
  end if;

  select * into prior_event from public.chapter_handshake_events e
  where e.idempotency_key = p_idempotency_key and e.actor = caller and e.actor_chapter_id = chapter;
  if found then
    select h.* into created from public.chapter_handshakes h
    where h.id = prior_event.handshake_id;
    if prior_event.transition <> 'requested' or prior_event.actor <> caller
       or created.chapter_id <> chapter or created.receiving_chapter_id <> receiving
       or created.partner_org_id <> p_partner_org_id
       or created.title <> pg_catalog.btrim(p_title)
       or created.purpose <> pg_catalog.btrim(p_purpose)
       or created.data_scope <> p_data_scope then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    return pg_catalog.to_jsonb(created);
  end if;
  if not is_admin then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  insert into public.chapter_handshakes
    (chapter_id, receiving_chapter_id, partner_org_id, title, purpose, data_scope,
     status, requested_by, requested_at)
  values (chapter, receiving, p_partner_org_id, pg_catalog.btrim(p_title),
    pg_catalog.btrim(p_purpose), p_data_scope, 'requested', caller, pg_catalog.clock_timestamp())
  returning * into created;
  insert into public.chapter_handshake_events
    (handshake_id, idempotency_key, actor, actor_chapter_id, transition, from_status, to_status)
  values (created.id, p_idempotency_key, caller, chapter, 'requested', 'draft', 'requested');
  perform private.notify_handshake_staff(receiving, 'Partnership request received',
    'An authorized chapter sent a two-sided partnership request for review.');
  return pg_catalog.to_jsonb(created);
end;
end;
$function$;

-- Keep the account-lifecycle review current for every function this file
-- replaces, and drop the receipt of the signature it removes.
delete from private.account_lifecycle_trigger_review reviewed
 where reviewed.kind = 'function' and reviewed.schema_name = 'public'
   and pg_catalog.split_part(reviewed.object_name, '(', 1) = 'save_chapter_contact_log'
   and not exists (select 1 from pg_catalog.pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = 'save_chapter_contact_log'
       and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')');
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'public.restore_chapter_contact_log(uuid,text,uuid)'::regprocedure,
     'public.list_member_contact_log(uuid)'::regprocedure,
     'public.send_steward_reply(uuid,text)'::regprocedure,
     'public.request_chapter_handshake(text,text,text,text,uuid)'::regprocedure
   )
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
  from private.account_lifecycle_trigger_surface() surface
 where surface.kind = 'function' and surface.schema_name = 'public'
   and pg_catalog.split_part(surface.object_name, '(', 1) = 'save_chapter_contact_log'
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

do $assert_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
         from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_lifecycle$;

notify pgrst, 'reload schema';

commit;

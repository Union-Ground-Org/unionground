-- A save that is sent again changes nothing. Three records in one file:
--
-- BUG-UNIONGROUND-PROOF-LOG-ATTACH-ANSWERS-FOR-AN-UNDONE-CASE-20261224 (#15976):
--   the first answer of an attached log entry counts only while the case it
--   opened is live. Whoever undoes that case and attaches the entry again within
--   the 10 seconds of 20261221067086 gets a new case.
-- BUG-UNIONGROUND-NEW-BID-CAN-BE-STORED-TWICE-AFTER-A-LOST-ANSWER-20261224 (#15968):
--   a new bid round takes a request key. The same key from the same person to the
--   same chapter returns the round it made the first time. Without a key
--   everything is as before, so the website that is live goes on working.
-- BUG-UNIONGROUND-STAFF-FORMS-STOPPED-SAVE-SMALL-FOLLOW-UPS-20261225 (#16379), (5) to (7):
--   an identical committee or steward settings save stops after a colleague
--   changed the item back; an unchanged published document keeps its version; an
--   archived contact keeps its first archive time. Compass articles are not part
--   of this file: their half of (6) stays open.
--
-- The complete definitions are pinned before and after. Owners and grants stay.
-- The one table change, private.chapter_bid_windows, comes last, so its lock is
-- held for the end of the transaction only. No row changes.
-- Needs 20261221054000, 20261221067063, 20261221067086 and 20261221067228.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

do $reviewed$
declare
  patch record;
begin
  if md5(pg_get_functiondef(to_regprocedure('private.assert_saw_current(anyelement,jsonb,text[],jsonb,boolean,boolean)')))
     is distinct from '98ca21c189cc1a1082b518449fe7f367' then
    raise exception 'expected the 20261221054000 staff save helper' using errcode='55000';
  end if;
  for patch in select * from (values
    ('public.save_chapter_bid_window(uuid,text,text,timestamptz,timestamptz,text)', '772f08ec2ca4246dd94a6db2bd58bedc'),
    ('private.first_write_answer(bytea,text,text)', 'ecd8f27106dc88bcc5e5a396f56b3ed4'),
    ('public.save_chapter_committee(uuid,text,text,text,date,date,boolean,jsonb)', '5523cd07f928a2ea038324fbac8aa54b'),
    ('public.set_chapter_access_policy(text,boolean,text,jsonb)', '4b9c064d92ca7ac4179d0a9b2387f6af'),
    ('public.update_chapter_document_content(uuid,text,text,text,text,text,text,jsonb)', '82991e0479db90d4aeeed73a614cb3c1'),
    ('public.save_chapter_contact_log(uuid,text,text,text,text,text,timestamptz,timestamptz,uuid,uuid,uuid,boolean,uuid,jsonb)', '8c8e7348529a0497c0b6d818d7ea447f')
  ) v(signature,digest) loop
    if md5(pg_get_functiondef(to_regprocedure(patch.signature))) is distinct from patch.digest then
      raise exception 'unexpected definition: %', patch.signature using errcode='55000';
    end if;
  end loop;
end;
$reviewed$;

CREATE OR REPLACE FUNCTION public.save_chapter_committee(p_id uuid, p_chapter text, p_name text, p_purpose text, p_starts_on date, p_ends_on date, p_grievance_access boolean, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare result private.chapter_committees%rowtype;
begin
  if not private.mfa_satisfied() or not private.chapter_access_leadership(p_chapter) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:'||private.current_member_organization()::text,509));
  if not private.mfa_satisfied() or not private.chapter_access_leadership(p_chapter) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  if p_id is null then
    insert into private.chapter_committees(chapter_id,name,purpose,starts_on,ends_on,grievance_access)
    values(p_chapter,pg_catalog.btrim(p_name),pg_catalog.btrim(p_purpose),p_starts_on,p_ends_on,coalesce(p_grievance_access,false)) returning * into result;
  else
    select * into result from private.chapter_committees where id=p_id and chapter_id=p_chapter for update;
    if not found then raise exception 'committee not found' using errcode='P0002'; end if;
    -- Every access through a committee ends with its window.
    declare replayed boolean;
    begin
      -- The network can repeat this request verbatim, without adding its
      -- own key to unanswered. Only this actor and this item count.
      replayed := p_expected ? 'save' and exists (
        select 1 from public.member_admin_audit a
        where a.actor=auth.uid() and a.action='committee_updated'
          and a.detail->>'committeeId'=p_id::text
          and a.detail->>'save' = (p_expected->>'save')::uuid::text);
      perform private.assert_saw_current(result,p_expected,array['name','purpose','starts_on','ends_on','grievance_access'],
        pg_catalog.jsonb_build_object('name',pg_catalog.btrim(p_name),'purpose',pg_catalog.btrim(p_purpose),'starts_on',p_starts_on,'ends_on',p_ends_on,'grievance_access',coalesce(p_grievance_access,false)),
        (p_grievance_access and not result.grievance_access) or p_starts_on<result.starts_on
          or coalesce(p_ends_on,'infinity'::date)>coalesce(result.ends_on,'infinity'::date),
        replayed or exists(select 1 from public.member_admin_audit a where a.actor=auth.uid() and a.action='committee_updated'
          and a.detail->>'committeeId'=p_id::text and p_expected->'unanswered' ? (a.detail->>'save')));
      -- The assertion lets an arrived save through only for an exact match.
      if replayed then return pg_catalog.to_jsonb(result); end if;
    end;
    update private.chapter_committees set name=pg_catalog.btrim(p_name),purpose=pg_catalog.btrim(p_purpose),starts_on=p_starts_on,ends_on=p_ends_on,grievance_access=coalesce(p_grievance_access,false)
    where id=p_id and chapter_id=p_chapter returning * into result;
    if not found then raise exception 'committee not found' using errcode='P0002'; end if;
  end if;
  insert into public.member_admin_audit(actor,action,detail) values(auth.uid(),'committee_updated',pg_catalog.jsonb_build_object('committeeId',result.id,'chapterId',p_chapter)
    ||case when p_expected ? 'save' then pg_catalog.jsonb_build_object('save',(p_expected->>'save')::uuid) else '{}'::jsonb end);
  return pg_catalog.to_jsonb(result);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_chapter_access_policy(p_chapter text, p_steward_grievances boolean, p_steward_breadth text, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare stored private.chapter_access_policies%rowtype;
begin
  if not private.mfa_satisfied() or not private.chapter_access_leadership(p_chapter) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:'||private.current_member_organization()::text,509));
  if not private.mfa_satisfied() or not private.chapter_access_leadership(p_chapter) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  select * into stored from private.chapter_access_policies where chapter_id=p_chapter for update;
  -- Without a row the chapter has the table's defaults, as its page shows.
  if not found then stored.steward_grievances:=false; stored.steward_breadth:='chapter'; end if;
  declare replayed boolean;
  begin
    -- The network can repeat this request verbatim, without adding its
    -- own key to unanswered. Only this actor and this item count.
    replayed := p_expected ? 'save' and exists (
      select 1 from public.member_admin_audit a
      where a.actor=auth.uid() and a.action='access_policy_updated'
        and a.detail->>'chapterId'=p_chapter
        and a.detail->>'save' = (p_expected->>'save')::uuid::text);
    perform private.assert_saw_current(stored,p_expected,array['steward_grievances','steward_breadth'],
      pg_catalog.jsonb_build_object('steward_grievances',p_steward_grievances,'steward_breadth',p_steward_breadth),
      (p_steward_grievances and not stored.steward_grievances) or (p_steward_breadth='local' and stored.steward_breadth='chapter'),
      replayed or exists(select 1 from public.member_admin_audit a where a.actor=auth.uid() and a.action='access_policy_updated'
        and a.detail->>'chapterId'=p_chapter and p_expected->'unanswered' ? (a.detail->>'save')));
    -- The assertion lets an arrived save through only for an exact match.
    if replayed then return pg_catalog.jsonb_build_object('updated',true); end if;
  end;
  insert into private.chapter_access_policies(chapter_id,steward_grievances,steward_breadth) values(p_chapter,p_steward_grievances,p_steward_breadth)
  on conflict(chapter_id) do update set steward_grievances=excluded.steward_grievances,steward_breadth=excluded.steward_breadth;
  insert into public.member_admin_audit(actor,action,detail) values(auth.uid(),'access_policy_updated',pg_catalog.jsonb_build_object('chapterId',p_chapter,'stewardGrievances',p_steward_grievances,'stewardBreadth',p_steward_breadth)
    ||case when p_expected ? 'save' then pg_catalog.jsonb_build_object('save',(p_expected->>'save')::uuid) else '{}'::jsonb end);
  return pg_catalog.jsonb_build_object('updated',true);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_chapter_document_content(p_id uuid, p_title text, p_document_type text, p_summary text, p_body text, p_visibility text, p_action text DEFAULT 'save'::text, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare row public.chapter_documents%rowtype; chapter text := private.current_member_chapter();
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then raise exception 'authentication required' using errcode='42501'; end if;
  if p_action not in ('save','republish','archive') then raise exception 'invalid document action' using errcode='22023'; end if;
  if p_document_type not in ('contract','policy','minutes','training','template','other') or p_visibility not in ('chapter','staff') then raise exception 'invalid document fields' using errcode='22023'; end if;
  select d.* into row from public.chapter_documents d
  where d.id=p_id and d.chapter_id=chapter
    and private.chapter_document_container_allows(chapter,d.access_unit_id,d.access_committee_id)
  for update of d;
  if row.id is null then raise exception 'document unavailable' using errcode='22023'; end if;
  if not ((private.member_has_chapter_staff_grant(chapter,array['steward','coordinator','advisor','admin','vp']) and private.chapter_document_container_allows(chapter,row.access_unit_id,row.access_committee_id) and private.unit_staff_capability_allows(chapter,row.access_unit_id,'documents')) or private.chapter_officer_can_for_scope(chapter,'documents',row.access_unit_id,row.access_committee_id)) then raise exception 'document outside access scope' using errcode='42501'; end if;
  perform private.assert_saw_current(row,p_expected,array['title','document_type','summary','body','visibility','status'],
    pg_catalog.jsonb_build_object('title',btrim(p_title),'document_type',p_document_type,'summary',coalesce(p_summary,''),'body',coalesce(p_body,''),'visibility',p_visibility,
      'status',case when p_action='archive' then 'archived' when p_action='republish' then 'published' else row.status end),
    (p_visibility='chapter' and row.visibility='staff') or (p_action='republish' and row.status='archived'));
  if p_action='save' and row.status='published' then raise exception 'published document requires a new version or archive' using errcode='55000'; end if;
  if p_action='republish' and row.status='published'
     and (row.title,row.document_type,row.summary,row.body,row.visibility)
         is not distinct from (btrim(p_title),p_document_type,coalesce(p_summary,''),coalesce(p_body,''),p_visibility) then
    return to_jsonb(row);
  end if;
  update public.chapter_documents d set title=btrim(p_title), document_type=p_document_type, summary=coalesce(p_summary,''), body=coalesce(p_body,''), visibility=p_visibility,
    status=case when p_action='archive' then 'archived' when p_action='republish' then 'published' else d.status end,
    version=case when p_action='republish' then d.version+1 else d.version end,
    published_at=case when p_action='republish' then now() else d.published_at end
  where d.id=p_id and d.chapter_id=chapter returning d.* into row;
  if row.id is null then raise exception 'document unavailable' using errcode='22023'; end if;
  return to_jsonb(row);
end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_chapter_contact_log(p_contact_id uuid, p_contact_kind text, p_channel text, p_purpose text, p_summary text, p_outcome text, p_occurred_at timestamp with time zone, p_follow_up_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_subject_user_id uuid DEFAULT NULL::uuid, p_case_id uuid DEFAULT NULL::uuid, p_task_id uuid DEFAULT NULL::uuid, p_archive boolean DEFAULT false, p_workplace_issue_id uuid DEFAULT NULL::uuid, p_expected jsonb DEFAULT NULL::jsonb)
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
  if not private.chapter_contact_entry_allowed(ctx.chapter_id, p_subject_user_id, p_case_id)
     or (p_case_id is not null and not private.case_words_open(p_case_id)) then
    raise exception 'contact access required' using errcode='42501';
  end if;

  if p_subject_user_id is not null and not exists (
    select 1 from public.member_chapter_memberships cm where cm.chapter_id = ctx.chapter_id and cm.user_id = p_subject_user_id and cm.status = 'active'
  ) then raise exception 'contact subject is outside this chapter' using errcode = '42501'; end if;
  if p_case_id is not null and not exists (
    select 1 from public.member_cases c join public.member_profiles p on p.id = c.user_id
    where c.id = p_case_id and coalesce(c.chapter_id, p.chapter_id) = ctx.chapter_id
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
    -- #15730: the entry under its lock, compared with what the person saw. An
    -- archived entry comes back only through restore_chapter_contact_log.
    select l.* into saved from public.chapter_contact_log l
    where l.id = p_contact_id and l.organization_id = ctx.organization_id and l.chapter_id = ctx.chapter_id
      and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
      -- #16131: nor learn from a refusal what it holds.
      and (l.case_id is null or private.case_words_open(l.case_id))
    for update;
    if saved.id is null then raise exception 'contact log not found' using errcode = 'P0002'; end if;
    perform private.assert_saw_current(saved, p_expected, array['subject_user_id','contact_kind','channel','purpose','summary','outcome',
      'occurred_at','follow_up_at','case_id','task_id','archived_at'],
      pg_catalog.jsonb_build_object('subject_user_id', p_subject_user_id, 'contact_kind', p_contact_kind, 'channel', p_channel,
        'purpose', pg_catalog.btrim(p_purpose), 'summary', pg_catalog.btrim(p_summary), 'outcome', nullif(pg_catalog.btrim(p_outcome), ''),
        'occurred_at', p_occurred_at, 'follow_up_at', p_follow_up_at, 'case_id', p_case_id, 'task_id', p_task_id,
        'archived_at', case when p_archive then coalesce(saved.archived_at, pg_catalog.now()) end,
        'workplace_issue_id', coalesce(p_workplace_issue_id, saved.workplace_issue_id)),
      p_archive is not true and saved.archived_at is not null);
    with pre as (
      select *
      from public.chapter_contact_log l
      where l.id = p_contact_id
        and l.organization_id = ctx.organization_id
        and l.chapter_id = ctx.chapter_id
        and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
        -- #16131: whoever cannot read an entry's text cannot write over it.
        and (l.case_id is null or private.case_words_open(l.case_id))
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
        archived_at = case when p_archive then coalesce(pre.archived_at, pg_catalog.now()) end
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

alter table private.chapter_bid_windows add column request_key uuid;
comment on column private.chapter_bid_windows.request_key is
  'A one-way hash of the sender and the key a new round was sent with (#15968): the same key from the same person returns this round and stores no second one. Null for rounds sent without one.';
create unique index chapter_bid_windows_request_key_idx
  on private.chapter_bid_windows (chapter_id, request_key) where request_key is not null;

drop function public.save_chapter_bid_window(uuid, text, text, timestamptz, timestamptz, text);
create function public.save_chapter_bid_window(
  p_id uuid,
  p_chapter_id text,
  p_subject text,
  p_opens_at timestamptz,
  p_closes_at timestamptz,
  p_status text default 'open',
  p_request_key uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Posting writes every bid of the round, so their bidders join the lock.
  perform private.lock_case_graph(
    array[auth.uid()] || coalesce((select pg_catalog.array_agg(b.user_id) from private.chapter_bid_entries b where b.window_id = p_id), array[]::uuid[]),
    array[]::uuid[]);
  perform private.member_pin_require_full_session();

declare
  window_id uuid;
  clean_subject text := pg_catalog.btrim(coalesce(p_subject, ''));
  current_window private.chapter_bid_windows%rowtype;
  unexplained integer;
  -- The key counts for the person who sent it, and names nobody.
  sent_key uuid := pg_catalog.md5(auth.uid()::text || ':' || p_request_key::text)::uuid;
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_subject) not between 3 and 200
     or p_opens_at is null or p_closes_at is null or p_closes_at <= p_opens_at
     or coalesce(p_status, '') not in ('open', 'awarded', 'cancelled') then
    raise exception 'invalid bid window' using errcode = '22023', detail = 'bid_window_invalid';
  end if;

  if p_id is null then
    insert into private.chapter_bid_windows (organization_id, chapter_id, subject, opens_at, closes_at, status, posted_at, request_key)
    select chapter.organization_id, chapter.id, clean_subject, p_opens_at, p_closes_at, p_status,
      case when p_status = 'awarded' then pg_catalog.now() end, sent_key
    from public.chapters chapter where chapter.id = p_chapter_id
    on conflict (chapter_id, request_key) where request_key is not null do nothing
    returning id into window_id;
    if window_id is null and sent_key is not null then
      -- Sent again after a lost answer (#15968): the round it made the first
      -- time, as it is now. Other words need their own key.
      select * into current_window from private.chapter_bid_windows w
      where w.chapter_id = p_chapter_id and w.request_key = sent_key;
      if current_window.updated_at = current_window.created_at
         and (current_window.subject, current_window.opens_at, current_window.closes_at, current_window.status)
           is distinct from (clean_subject, p_opens_at, p_closes_at, p_status) then
        raise exception 'this request was already used for another bid' using errcode = '22023', detail = 'bid_window_request_reused';
      end if;
      window_id := current_window.id;
    end if;
  else
    select * into current_window from private.chapter_bid_windows w
    where w.id = p_id and w.chapter_id = p_chapter_id
    for update;
    if not found then
      raise exception 'not found' using errcode = 'P0002';
    end if;
    -- REQ-UNIONGROUND-BID-RESULTS-AND-SENIORITY-LIST-OPEN-TO-MEMBERS-20261201:
    -- posted results are final. An award still changes as a correction with
    -- a reason (public.award_chapter_bid); the round itself never does.
    if current_window.status = 'awarded' then
      raise exception 'a posted bid round cannot be changed' using errcode = '22023', detail = 'bid_window_posted';
    end if;
    -- Gate round 1 (r1s1, r1g1): an award's reason is checked when it is
    -- saved, but a later change to another bid (a cleared senior award, a
    -- changed choice) can leave an earlier award passing over a senior bidder
    -- with no reason. Posting checks the whole round.
    if p_status = 'awarded' then
      unexplained := private.chapter_bid_unexplained_pass_overs(current_window.id);
      if unexplained > 0 then
        raise exception 'every award that passes over a more senior bidder needs a reason before posting'
          using errcode = '22023', detail = 'bid_window_unexplained_pass_over', hint = unexplained::text;
      end if;
    end if;
    update private.chapter_bid_windows w
    set subject = clean_subject, opens_at = p_opens_at, closes_at = p_closes_at, status = p_status,
        posted_at = case when p_status = 'awarded' then pg_catalog.now() end,
        updated_at = pg_catalog.now()
    where w.id = current_window.id
    returning w.id into window_id;
    if p_status = 'awarded' then
      update private.chapter_bid_entries b
      set posted_award = b.award
      where b.window_id = current_window.id;
    end if;
  end if;
  return pg_catalog.jsonb_build_object('id', window_id);
end;
end;
$function$;
revoke all on function public.save_chapter_bid_window(uuid, text, text, timestamptz, timestamptz, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.save_chapter_bid_window(uuid, text, text, timestamptz, timestamptz, text, uuid) to authenticated;

create or replace function private.first_write_answer(p_key bytea, p_write text, p_words text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  kept jsonb := private.kept_write_answer(p_key);
  stands boolean;
begin
  if kept is null then
    return null;
  end if;
  case p_write
    when '/rpc/open_member_case' then
      stands := exists (select 1 from public.member_cases c
        where c.id = (kept ->> 'caseId')::uuid and c.learning_undone_at is null);
    when '/rpc/attach_member_evidence_log_to_case' then
      stands := exists (select 1 from public.member_evidence_log_entries e
        where e.id = (kept ->> 'id')::uuid and e.attached_case_id = (kept ->> 'attachedCaseId')::uuid and e.archived_at is null)
        and private.member_case_is_live((kept ->> 'attachedCaseId')::uuid);
    when '/rpc/create_member_evidence_log_entry' then
      stands := exists (select 1 from public.member_evidence_log_entries e
        where e.id = (kept ->> 'id')::uuid and e.archived_at is null);
    when '/rpc/send_member_message', '/rpc/start_member_steward_conversation' then
      stands := exists (select 1 from public.member_messages s
        where s.id = (kept ->> 'messageId')::uuid and s.redacted_at is null and s.learning_removal_held_at is null);
    when '/rpc/send_steward_reply' then
      -- This answer names only the conversation, so the reply is found by its words.
      stands := exists (select 1 from public.member_messages s
        where s.conversation_id = (kept ->> 'conversationId')::uuid and s.sender_id = auth.uid() and s.body = pg_catalog.btrim(p_words)
          and s.created_at > pg_catalog.now() - interval '20 seconds' and s.redacted_at is null and s.learning_removal_held_at is null);
    when '/rpc/add_my_case_update', '/rpc/steward_add_case_note', '/rpc/coordinator_add_case_note' then
      stands := exists (select 1 from public.member_case_updates u
        where u.id = (kept ->> 'id')::uuid and u.learning_undone_at is null);
    when '/rpc/add_chapter_task_comment' then
      stands := exists (select 1 from public.chapter_task_comments t where t.id = (kept ->> 'id')::uuid);
    when '/rpc/request_member_steward' then
      stands := exists (select 1 from public.member_steward_requests r where r.id = (kept ->> 'id')::uuid);
    else
      stands := false;
  end case;
  return case when stands then kept end;
end;
$$;

do $reviewed$
declare
  patch record;
begin
  if md5(pg_get_functiondef(to_regprocedure('private.assert_saw_current(anyelement,jsonb,text[],jsonb,boolean,boolean)')))
     is distinct from '98ca21c189cc1a1082b518449fe7f367' then
    raise exception 'expected the 20261221054000 staff save helper' using errcode='55000';
  end if;
  for patch in select * from (values
    ('public.save_chapter_bid_window(uuid,text,text,timestamptz,timestamptz,text,uuid)', '3b1fc776ad85aa4bf8d333ee7ea4e239'),
    ('private.first_write_answer(bytea,text,text)', '5857d063d54b939fc6cc2ea9dcdf4658'),
    ('public.save_chapter_committee(uuid,text,text,text,date,date,boolean,jsonb)', '3c28b38d466cd09c7cdbea1d5f5aeaa2'),
    ('public.set_chapter_access_policy(text,boolean,text,jsonb)', 'e24747ce308ad9eb0806130fd314ffd1'),
    ('public.update_chapter_document_content(uuid,text,text,text,text,text,text,jsonb)', '61c92a53a3b94a7d242844fbd04c459f'),
    ('public.save_chapter_contact_log(uuid,text,text,text,text,text,timestamptz,timestamptz,uuid,uuid,uuid,boolean,uuid,jsonb)', '095c85b52c16393f2c0054834050d2a1')
  ) v(signature,digest) loop
    if md5(pg_get_functiondef(to_regprocedure(patch.signature))) is distinct from patch.digest then
      raise exception 'unexpected definition: %', patch.signature using errcode='55000';
    end if;
  end loop;
end;
$reviewed$;

notify pgrst, 'reload schema';
commit;

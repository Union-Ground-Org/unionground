-- #15730, the last of the eleven staff saves: a contact entry's save says what
-- the person saw, and is refused with PT409 when that is no longer what is
-- stored. The other ten are in 20261221054000, whose private.assert_saw_current
-- this calls; 20261221034050 (#15854) had to replace this function first, and
-- the body is that one plus the lines before the update.
--
-- A save that asks for exactly what is stored is answered: it is the person's
-- own save again. A call without p_expected (a page opened earlier, a phone)
-- saves as before, but never brings back an archived entry; only
-- restore_chapter_contact_log does. Adding an entry is unchanged.
-- The link to a workplace issue is not among the values compared: the form does
-- not show it, and a save that does not name one keeps the stored one.
--
-- Only this function changes: no table, trigger or policy is touched.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.save_chapter_contact_log(uuid,text,text,text,text,text,timestamp with time zone,timestamp with time zone,uuid,uuid,uuid,boolean,uuid)')) is distinct from '209c7591eae49a5db7955dfea623456e' then
    raise exception 'unreviewed predecessor: public.save_chapter_contact_log' using errcode='55000';
  end if;
end;
$preflight$;

drop function public.save_chapter_contact_log(uuid,text,text,text,text,text,timestamp with time zone,timestamp with time zone,uuid,uuid,uuid,boolean,uuid);
CREATE FUNCTION public.save_chapter_contact_log(p_contact_id uuid, p_contact_kind text, p_channel text, p_purpose text, p_summary text, p_outcome text, p_occurred_at timestamp with time zone, p_follow_up_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_subject_user_id uuid DEFAULT NULL::uuid, p_case_id uuid DEFAULT NULL::uuid, p_task_id uuid DEFAULT NULL::uuid, p_archive boolean DEFAULT false, p_workplace_issue_id uuid DEFAULT NULL::uuid, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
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
revoke all on function public.save_chapter_contact_log(uuid,text,text,text,text,text,timestamp with time zone,timestamp with time zone,uuid,uuid,uuid,boolean,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_chapter_contact_log(uuid,text,text,text,text,text,timestamp with time zone,timestamp with time zone,uuid,uuid,uuid,boolean,uuid,jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;

-- Undo of 20261221067245_closing_a_case_tells_both_and_a_missing_deadline_is_listed.sql, the newer part first.
-- It refuses while a later file, such as the one for with whom a contact was (#15869), stands
-- on it: that file replaces the list.
--
-- #16621: the list as 20261221067228 left it, word for word, and none of the new functions.
-- What people said stays in the case history.
--
-- #16618: the six saves as Main left them, word for word, and none of the new functions or
-- texts. Notices that were sent stay, with their stored words. The website and the phones
-- fall back to the first forms.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

-- #16621 ----------------------------------------------------------------
do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.get_case_queue_next_actions(text,integer)', '44e02a6d7674d321c32eb307c1f13304'),
    ('private.case_no_deadline_applies(uuid)', 'df599ae0c23c2ade3fd81a1fd5c495bd'),
    ('public.casework_get_no_deadline(uuid)', '35b47b23553c9f7895c94d6ef7986cfa'),
    ('public.casework_set_no_deadline(uuid,boolean)', 'f050a54fddc5b100dc67c9436714c7ef')
  ) v(signature, digest) loop
    if not exists (select 1 from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(reviewed.signature) and pg_catalog.md5(p.prosrc) = reviewed.digest
        and p.prosecdef and p.proconfig = array['search_path=""'] and p.proowner::pg_catalog.regrole::text = 'postgres') then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

create or replace function public.get_case_queue_next_actions(p_selected_hat text, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.case_signals_staff_organization(p_selected_hat);
  hat text := pg_catalog.btrim(p_selected_hat);
  has_mfa boolean := private.mfa_satisfied();
  lookahead integer;
  critical_days integer;
  high_days integer;
  stale_days integer;
  evidence_days integer;
  weak_below integer;
  bounded integer := greatest(1, least(coalesce(p_limit, 25), 100));
  items jsonb;
  officer boolean;
begin
  if not has_mfa then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.casework.next_action_queue') then
    return pg_catalog.jsonb_build_object('enabled', false, 'items', '[]'::jsonb,
      'summary', pg_catalog.jsonb_build_object('total', 0, 'urgent', 0, 'missingOwner', 0));
  end if;
  -- #16131: the list names the member. Somebody who also reads every case as an
  -- officer gets the cases they can open.
  officer := private.has_organization_role(org, array['advisor', 'admin', 'vp']);
  lookahead := private.organization_limit(org, 'limits.casework.deadline_lookahead_days');
  critical_days := private.organization_limit(org, 'limits.casework.deadline_risk_critical_days');
  high_days := private.organization_limit(org, 'limits.casework.deadline_risk_high_days');
  stale_days := private.organization_limit(org, 'limits.casework.stale_contact_days');
  evidence_days := private.organization_limit(org, 'limits.casework.evidence_deadline_days');
  weak_below := private.organization_limit(org, 'limits.casework.weak_strength_threshold');

  with cases as (
    select c.id, c.user_id, c.chapter_id, c.reference, c.step, c.steward_user_id, c.deadline as case_deadline, c.time_zone,
      nd.due_on as next_due, nd.days as next_days, nd.kind as next_kind, nd.label as next_label
    from (
      select access_row.* from public.member_cases access_row
      where access_row.learning_undone_at is null and private.casework_staff_can_read(access_row.id)
    ) c
    left join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) nd on true
    -- These organization and owner filters rule out the wrapper's legacy
    -- and self branches. A NULL assurance result still admits no rows.
    where has_mfa
      and c.organization_id = org
      and c.status = 'active'
      and c.user_id <> caller
      and (hat <> 'steward' or c.steward_user_id = caller)
      and (not officer or private.case_words_open(c.id))
  ),
  enriched as (
    select cs.*,
      -- Which deadline next_due is, and its days left on its own zone:
      -- private.case_next_deadline. The member's My cases card and Home
      -- pick the same one (src/lib/caseNextDeadline.js).
      cs.next_days as due_days,
      cs.next_kind as due_kind,
      cs.next_label as due_label,
      exists (
        select 1 from public.member_case_files f
        where f.case_id = cs.id and f.confirmed_at is not null and f.removal_requested_at is null
          and f.archived_at is null
      ) as has_evidence,
      (
        select a.score from public.casework_strength_analyses a
        where a.case_id = cs.id
        order by a.created_at desc, a.id desc
        limit 1
      ) as strength
    from cases cs
  ),
  -- Keep contact-history lookups shared between the stale filter and scoring.
  members as materialized (
    select e.user_id,
      pg_catalog.count(*) as open_cases,
      (pg_catalog.array_agg(e.id order by e.due_days nulls last, e.reference))[1] as top_case,
      (pg_catalog.array_agg(e.reference order by e.due_days nulls last, e.reference))[1] as top_reference,
      (pg_catalog.array_agg(e.chapter_id order by e.due_days nulls last, e.reference))[1] as top_chapter,
      (pg_catalog.array_agg(e.time_zone order by e.due_days nulls last, e.reference))[1] as top_time_zone,
      greatest(
        (select pg_catalog.max(n.created_at) from public.member_contact_notes n
          join public.chapters ch on ch.id = n.chapter_id and ch.organization_id = org
          where n.member_user_id = e.user_id),
        (select pg_catalog.max(m.created_at) from public.member_messages m
          join public.member_conversations conversation
            on conversation.id = m.conversation_id and conversation.organization_id = org
          where m.user_id = e.user_id and m.sender_kind = 'steward' and m.learning_removal_held_at is null),
        -- #15869: a contact with the member in the Contact Log, on the day it
        -- happened, as far as the reader may see that entry. The newest entry
        -- they may see ends the search.
        (select l.occurred_at from public.chapter_contact_log l
          where l.subject_user_id = e.user_id and l.organization_id = org
            and l.contact_kind = 'member' and l.archived_at is null
            and l.occurred_at <= pg_catalog.now()
            and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
          order by l.occurred_at desc limit 1)
      ) as last_contact
    from enriched e
    group by e.user_id
  ),
  raw_items as (
    -- Deadline risk (workflow-queues.ts:322-361): due within the lookahead,
    -- overdue always included.
    -- #9901 (ledger 870): the deadline item stands for the missing-evidence
    -- item the case no longer raises inside the lookahead (#9782), so it says
    -- whether evidence is missing, with the same test as that item below.
    select pg_catalog.jsonb_build_object(
        'id', 'deadline_risk:' || e.id, 'kind', 'deadline_risk',
        'severity', case when e.due_days <= critical_days then 'critical' when e.due_days <= high_days then 'high' else 'medium' end,
        'caseId', e.id, 'reference', e.reference, 'step', e.step, 'memberId', e.user_id,
        'memberName', private.member_support_member_label(e.user_id),
        'dueDate', e.next_due, 'dueKind', e.due_kind, 'dueLabel', e.due_label, 'days', e.due_days,
        'noEvidence', coalesce(e.due_days <= evidence_days and not e.has_evidence, false)) as item,
      e.chapter_id,
      case when e.due_days <= 0 then 500 + pg_catalog.abs(e.due_days) else 360 - e.due_days end::numeric as score
    from enriched e
    where e.due_days is not null and e.due_days <= lookahead
    union all
    -- Owner gap (unassigned case), for queue owners only.
    select pg_catalog.jsonb_build_object(
        'id', 'missing_owner:' || e.id, 'kind', 'missing_owner', 'severity', 'high',
        'caseId', e.id, 'reference', e.reference, 'step', e.step, 'memberId', e.user_id,
        'memberName', private.member_support_member_label(e.user_id),
        'dueDate', e.next_due, 'dueKind', e.due_kind, 'dueLabel', e.due_label, 'days', e.due_days),
      e.chapter_id,
      330::numeric
    from enriched e
    where hat <> 'steward' and e.steward_user_id is null
    union all
    -- Stale member contact (workflow-queues.ts:468-541), one item per member.
    select pg_catalog.jsonb_build_object(
        'id', 'stale_contact:' || mb.user_id, 'kind', 'stale_contact', 'severity', 'medium',
        'caseId', mb.top_case, 'reference', mb.top_reference, 'memberId', mb.user_id,
        'memberName', private.member_support_member_label(mb.user_id),
        'openCases', mb.open_cases,
        'lastContactDays', case when mb.last_contact is null then null
          else private.local_day(mb.top_time_zone, pg_catalog.now()) - private.local_day(mb.top_time_zone, mb.last_contact) end),
      mb.top_chapter,
      210 + coalesce(private.local_day(mb.top_time_zone, pg_catalog.now()) - private.local_day(mb.top_time_zone, mb.last_contact), stale_days + 1)::numeric / 100
    from members mb
    where mb.last_contact is null
       or private.local_day(mb.top_time_zone, pg_catalog.now()) - private.local_day(mb.top_time_zone, mb.last_contact) > stale_days
    union all
    -- Missing evidence before a deadline (workflow-queues.ts:543-590).
    select pg_catalog.jsonb_build_object(
        'id', 'missing_evidence:' || e.id, 'kind', 'missing_evidence',
        'severity', case when e.due_days <= 0 then 'critical' else 'high' end,
        'caseId', e.id, 'reference', e.reference, 'step', e.step, 'memberId', e.user_id,
        'memberName', private.member_support_member_label(e.user_id),
        'dueDate', e.next_due, 'dueKind', e.due_kind, 'dueLabel', e.due_label, 'days', e.due_days),
      e.chapter_id,
      case when e.due_days <= 0 then 440 + least(pg_catalog.abs(e.due_days), 9) else 348 - e.due_days end::numeric
    from enriched e
    where e.due_days is not null and e.due_days <= evidence_days and not e.has_evidence
      -- #9782: a case whose deadline already raises a deadline item above is
      -- not listed a second time, as missing evidence, for the same deadline.
      -- With no lookahead setting there is no deadline item, so the evidence
      -- item stays.
      and (lookahead is null or e.due_days > lookahead)
    union all
    -- Weak case strength (workflow-queues.ts:603-645): scored cases only.
    select pg_catalog.jsonb_build_object(
        'id', 'weak_strength:' || e.id, 'kind', 'weak_strength',
        'severity', case when e.strength < weak_below / 2.0 then 'high' else 'medium' end,
        'caseId', e.id, 'reference', e.reference, 'step', e.step, 'memberId', e.user_id,
        'memberName', private.member_support_member_label(e.user_id),
        'dueDate', e.next_due, 'dueKind', e.due_kind, 'dueLabel', e.due_label, 'days', e.due_days, 'strength', e.strength),
      e.chapter_id,
      200 + greatest(0, weak_below - e.strength)::numeric / 100
    from enriched e
    where e.strength is not null and e.strength < weak_below
  ),
  ranked as (
    select r.item, r.chapter_id, r.score,
      case r.item ->> 'severity' when 'critical' then 4 when 'high' then 3 when 'medium' then 2 else 1 end as severity_rank
    from raw_items r
  )
  select pg_catalog.jsonb_build_object(
    'enabled', true,
    'items', coalesce((
      -- Resolve chapter names only for the authorized, ranked page.
      select pg_catalog.jsonb_agg(
        top.item || pg_catalog.jsonb_build_object('chapterName', chapter.name)
        order by top.score desc, top.severity_rank desc, top.item ->> 'dueDate' nulls last, top.item ->> 'id'
      )
      from (select * from ranked order by score desc, severity_rank desc, item ->> 'dueDate' nulls last, item ->> 'id' limit bounded) top
      left join public.chapters chapter on chapter.id = top.chapter_id and chapter.organization_id = org
    ), '[]'::jsonb),
    'summary', pg_catalog.jsonb_build_object(
      'total', (select pg_catalog.count(*) from ranked),
      'urgent', (select pg_catalog.count(*) from ranked where severity_rank >= 3),
      'missingOwner', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'missing_owner'),
      'staleContact', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'stale_contact'),
      'missingEvidence', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'missing_evidence'),
      'weakStrength', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'weak_strength')
    ),
    'settings', pg_catalog.jsonb_build_object('staleContactDays', stale_days, 'evidenceDays', evidence_days, 'weakStrengthBelow', weak_below)
  ) into items;
  return items;
end;
$function$;

drop function public.casework_set_no_deadline(uuid,boolean) restrict;
drop function public.casework_get_no_deadline(uuid) restrict;
drop function private.case_no_deadline_applies(uuid) restrict;

-- #16618 ----------------------------------------------------------------
do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.coordinator_update_case(uuid,text,text,date,text,text)', 'c91d11853d597c564f746521515f3823'),
    ('public.coordinator_move_case_deadline_earlier(uuid,date,date,text,text,text)', '85be5875b170fc04fe2d2f0d4b5ae82b'),
    ('public.coordinator_record_case_outcome(uuid,text,text)', '8c47246a9fde0aa60600f9e6dea7572c'),
    ('public.casework_bulk_update_cases(uuid[],text,text,text,uuid)', 'ca467c949daab736a57737ace62cd2d2'),
    ('public.casework_apply_macro(uuid,uuid[],uuid)', '61bf4ad2ec8d140ec481ccfc0629a0ac'),
    ('private.learning_undo_case(text,jsonb)', 'dcbc3a83cfcda605b861320669a8f5c2'),
    ('private.tell_case_status_change(jsonb,uuid[])', 'e0ea94d595fd558612bde898439f24ba'),
    ('private.tell_case_status_undone(uuid,jsonb)', 'ce7091f337db719bc888c15fc424b0da'),
    ('private.require_case_version(uuid,timestamptz)', 'dbf1bd22147e0e8bb1f19275c18fcffe'),
    ('private.casework_macro_state(uuid,uuid[])', '74cfba19c4e9b9449e506cb61e8d81e1'),
    ('private.casework_change_cases(uuid[],text,text,text,uuid,jsonb,boolean)', '9539aa005faa9c231817b156fb089e9d'),
    ('public.casework_get_macro_state(uuid,uuid[])', '59ff9d8a471efb0a7adbbdf701eb9133'),
    ('public.open_case_notice(uuid)', '2e2cba7a4c17d3744c937f7a731ddf2f'),
    ('public.coordinator_update_case(uuid,timestamptz,text,text,date,text,text)', '30f39463f3afc63e9e90d7c1e9cdc239'),
    ('public.coordinator_move_case_deadline_earlier(uuid,timestamptz,date,date,text,text,text)', 'e1743a16fdafcaab7a3cfd427e01de80'),
    ('public.coordinator_record_case_outcome(uuid,timestamptz,text,text)', '0cf27a74ad7b7ea0cdf9a6a1c519746d'),
    ('public.casework_bulk_update_cases(uuid[],text,text,text,uuid,jsonb)', '1ce8a551fc957c3b169a64093670351a'),
    ('public.casework_apply_macro(uuid,uuid[],uuid,text)', '1c21cf442cc15f5814c603a888f6611e')
  ) v(signature, digest) loop
    if not exists (select 1 from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(reviewed.signature) and pg_catalog.md5(p.prosrc) = reviewed.digest
        and p.prosecdef and p.proconfig = array['search_path=""'] and p.proowner::pg_catalog.regrole::text = 'postgres') then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

create or replace function public.coordinator_update_case(
  p_case_id uuid, p_status text default null, p_step text default null,
  p_deadline date default '-infinity'::date, p_reason text default null,
  p_articles text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  old_case public.member_cases%rowtype;
  changed public.member_cases%rowtype;
  clean_reason text;
  clean_articles text;
  next_status text;
  next_deadline date;
  article_before jsonb := '{}'::jsonb;
  article_after jsonb := '{}'::jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  -- Omitted fields preserve the current locked row, rather than replaying
  -- a browser snapshot. Explicit null deadlines retain the old clear refusal.
  select c.* into old_case from public.member_cases c
  where c.id = p_case_id and private.casework_staff_can_access(c.id)
  for update of c;
  if old_case.id is null then
    old_case := private.coordinator_case_for_update(p_case_id);
  end if;
  next_status := coalesce(p_status, old_case.status);
  next_deadline := case when p_deadline = '-infinity'::date then old_case.deadline else p_deadline end;
  if next_status is distinct from old_case.status
     or next_deadline is distinct from old_case.deadline
     or (p_step is not null and p_step is distinct from old_case.step) then
    -- Keep the existing coordinator gate for every status/deadline edit.
    -- Do not widen its shared helper, used by unrelated coordinator writers.
    old_case := private.coordinator_case_for_update(p_case_id);
  end if;
  if next_status is null or next_status not in ('active','resolved') then raise exception 'invalid status' using errcode = '22023'; end if;
  if p_step is not null and p_step is distinct from old_case.step then raise exception 'step changes go through the procedure transition' using errcode = '22023'; end if;
  clean_reason := pg_catalog.btrim(coalesce(p_reason, ''));
  if pg_catalog.char_length(clean_reason) not between 1 and 1000 then raise exception 'reason must be 1-1000 characters' using errcode = '22023'; end if;
  if old_case.deadline is not null and (next_deadline is null or next_deadline < old_case.deadline) then
    raise exception 'deadline may only be extended' using errcode = '22023';
  end if;
  clean_articles := case when p_articles is null then old_case.articles else pg_catalog.btrim(p_articles) end;
  if p_articles is not null and pg_catalog.char_length(clean_articles) > 500 then
    raise exception 'contract articles too long (500 characters max)' using errcode = '22023';
  end if;
  update public.member_cases set status=next_status, deadline=next_deadline, articles=clean_articles
  where id=old_case.id returning * into changed;
  if old_case.articles is distinct from changed.articles then
    article_before := pg_catalog.jsonb_build_object('articles',old_case.articles);
    article_after := pg_catalog.jsonb_build_object('articles',changed.articles);
  end if;
  insert into public.coordinator_case_audit(case_id,user_id,actor_id,action,before_value,after_value,reason)
  values (old_case.id,old_case.user_id,(select auth.uid()),'case_updated',
    pg_catalog.jsonb_build_object('status',old_case.status,'step',old_case.step,'deadline',old_case.deadline) || article_before,
    pg_catalog.jsonb_build_object('status',changed.status,'step',changed.step,'deadline',changed.deadline) || article_after,clean_reason);
  perform private.learning_case_journal('case_edit', changed.id, null);
  return pg_catalog.jsonb_build_object('id',changed.id,'status',changed.status,'step',changed.step,'deadline',changed.deadline,'articles',changed.articles);
end;
end;
$function$;

create or replace function public.coordinator_move_case_deadline_earlier(
  p_case_id uuid, p_expected_deadline date, p_deadline date, p_reason text,
  p_status text default null, p_articles text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  old_case public.member_cases%rowtype;
  changed public.member_cases%rowtype;
  clean_reason text;
  clean_articles text;
  article_before jsonb;
  article_after jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  -- The one rule for who may change a case's deadline, and its row lock.
  old_case := private.coordinator_case_for_update(p_case_id);
  clean_reason := pg_catalog.btrim(coalesce(p_reason, ''));
  if pg_catalog.char_length(clean_reason) not between 1 and 1000 then
    raise exception 'reason must be 1-1000 characters' using errcode = '22023';
  end if;
  if p_deadline is null then
    raise exception 'deadline may not be cleared' using errcode = '22023';
  end if;
  if not pg_catalog.isfinite(p_deadline) then
    raise exception 'invalid deadline' using errcode = '22023';
  end if;
  -- The person confirmed a move from the date they saw. Any other date on the
  -- case now, earlier or later, is one they have not seen.
  if old_case.deadline is distinct from p_expected_deadline then
    raise exception 'case deadline changed' using errcode = 'PT409';
  end if;
  if old_case.deadline is null or p_deadline >= old_case.deadline then
    raise exception 'deadline is not earlier' using errcode = '22023';
  end if;
  if p_status is not null and p_status not in ('active', 'resolved') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  clean_articles := case when p_articles is null then old_case.articles else pg_catalog.btrim(p_articles) end;
  if p_articles is not null and pg_catalog.char_length(clean_articles) > 500 then
    raise exception 'contract articles too long (500 characters max)' using errcode = '22023';
  end if;
  update public.member_cases
    set status = coalesce(p_status, old_case.status), deadline = p_deadline, articles = clean_articles
    where id = old_case.id returning * into changed;
  article_before := '{}'::jsonb;
  article_after := '{}'::jsonb;
  if old_case.articles is distinct from changed.articles then
    article_before := pg_catalog.jsonb_build_object('articles', old_case.articles);
    article_after := pg_catalog.jsonb_build_object('articles', changed.articles);
  end if;
  insert into public.coordinator_case_audit(case_id, user_id, actor_id, action, before_value, after_value, reason)
  values (old_case.id, old_case.user_id, (select auth.uid()), 'case_updated',
    pg_catalog.jsonb_build_object('status', old_case.status, 'step', old_case.step, 'deadline', old_case.deadline) || article_before,
    pg_catalog.jsonb_build_object('status', changed.status, 'step', changed.step, 'deadline', changed.deadline) || article_after,
    clean_reason);
  perform private.learning_case_journal('case_edit', changed.id, null);
  return pg_catalog.jsonb_build_object('id', changed.id, 'status', changed.status, 'step', changed.step,
    'deadline', changed.deadline, 'articles', changed.articles);
end;
$function$;

create or replace function public.coordinator_record_case_outcome(p_case_id uuid, p_outcome text, p_summary text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare learning_parent uuid; learning_image jsonb; c public.member_cases%rowtype; prior public.member_case_outcomes%rowtype; saved public.member_case_outcomes%rowtype; clean_summary text := btrim(coalesce(p_summary,''));
begin
  c := private.coordinator_case_for_update(p_case_id);
  if p_outcome not in ('upheld','settled','withdrawn','denied','other') then raise exception 'invalid outcome' using errcode='22023'; end if;
  if char_length(clean_summary) not between 1 and 4000 then raise exception 'summary must be 1-4000 characters' using errcode='22023'; end if;
  select * into prior from public.member_case_outcomes where case_id=c.id;
  insert into public.member_case_outcomes(case_id,user_id,outcome,summary,recorded_by)
  values(c.id,c.user_id,p_outcome,clean_summary,(select auth.uid()))
  on conflict(case_id) do update set outcome=excluded.outcome,summary=excluded.summary,recorded_by=excluded.recorded_by,updated_at=now()
  returning * into saved;
  update public.member_cases set status='resolved' where id=c.id;
  -- One action: the status change is the parent, the outcome its child.
  learning_parent := private.learning_case_journal('case_edit', c.id, null);
  learning_image := case when prior.case_id is null then '{"existed": false}'::jsonb
    else pg_catalog.jsonb_build_object('existed', true, 'outcome', prior.outcome, 'summary', prior.summary, 'recorded_by', prior.recorded_by) end;
  -- The journal bounds a before-image by bytes (16,384); an earlier summary
  -- that does not fit keeps this outcome as recorded rather than block it.
  if pg_catalog.octet_length(learning_image::text) <= 16384 then
    perform private.learning_journal_append('case_outcome', 'public.member_case_outcomes', c.id::text, learning_parent,
      private.learning_fingerprint(private.learning_case_outcome_state(c.id)), null, learning_image);
  else
    perform private.learning_journal_append('case_outcome_kept', 'public.member_case_outcomes', c.id::text, learning_parent);
    -- The status change is the same action: keep it too, so the action is
    -- refused as a whole rather than partly undone.
    update private.learning_action_journal j
    set state = 'kept', kept_at = pg_catalog.clock_timestamp(), before_image = null, version = j.version + 1
    where j.id = learning_parent and j.state = 'active';
  end if;
  insert into public.coordinator_case_audit(case_id,user_id,actor_id,action,before_value,after_value)
  values(c.id,c.user_id,(select auth.uid()),'outcome_recorded',
    case when prior.case_id is null then null else jsonb_build_object('outcome',prior.outcome,'summary',prior.summary) end,
    jsonb_build_object('outcome',saved.outcome,'summary',saved.summary,'status','resolved'));
  -- The case owner hears that the case was resolved whenever this call
  -- resolves it (c is the row as it stood before the update, so a reopened
  -- case notifies again) or changes the recorded outcome; a retry on an
  -- already resolved case with the same outcome and summary sends nothing.
  -- The copy carries no case content.
  if c.status is distinct from 'resolved' or prior.case_id is null or prior.outcome is distinct from saved.outcome or prior.summary is distinct from saved.summary then
    perform private.notify_member(c.user_id, 'case.resolved', '{}'::jsonb, 'cases');
  end if;
  return jsonb_build_object('caseId',saved.case_id,'outcome',saved.outcome,'summary',saved.summary,'recordedAt',saved.recorded_at,'updatedAt',saved.updated_at);
end;
end;
$$;

create or replace function public.casework_bulk_update_cases(p_case_ids uuid[], p_expected_status text, p_next_status text, p_next_step text, p_idempotency_key uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare learning_parent uuid; v_count integer; v_org_count integer; v_case record; moved uuid[];
begin
  perform private.casework_require_mfa();
  if coalesce(pg_catalog.array_length(p_case_ids, 1), 0) not between 1 and 100 then raise exception 'select 1 to 100 cases' using errcode = '22023'; end if;
  if p_next_status is not null and p_next_status not in ('active','resolved') then raise exception 'invalid status' using errcode = '22023'; end if;
  select pg_catalog.count(*), pg_catalog.count(distinct organization_id) into v_count, v_org_count
  from public.member_cases c where c.id = any(p_case_ids) and private.casework_staff_can_change(c.id);
  if v_count <> pg_catalog.array_length(p_case_ids, 1) or v_org_count <> 1 then raise exception 'case selection is not authorized' using errcode = 'P0002'; end if;
  perform 1 from public.member_cases c where c.id = any(p_case_ids) order by c.id for update;
  if exists (select 1 from public.member_cases c where c.id = any(p_case_ids) and c.status <> p_expected_status) then raise exception 'case status changed' using errcode = 'PT409'; end if;
  -- #15867: the cases whose step this really changes.
  select pg_catalog.array_agg(c.id order by c.id) into moved from public.member_cases c
  where c.id = any(p_case_ids) and nullif(pg_catalog.btrim(p_next_step), '') is not null and c.step is distinct from pg_catalog.btrim(p_next_step);
  update public.member_cases set status = coalesce(p_next_status, status), step = coalesce(nullif(pg_catalog.btrim(p_next_step), ''), step), updated_at = pg_catalog.now() where id = any(p_case_ids);
  for v_case in select id, organization_id, chapter_id from public.member_cases where id = any(p_case_ids) loop
    insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()), 'bulk_updated', 'case', v_case.id, pg_catalog.jsonb_build_object('operationId', p_idempotency_key, 'status', p_next_status, 'step', p_next_step));
  end loop;
  -- One bulk action: a parent entry and one edit per case, undone all or nothing.
  learning_parent := private.learning_journal_append('case_bulk_update', 'public.member_cases',
    'bulk:' || coalesce(p_idempotency_key::text, extensions.gen_random_uuid()::text));
  perform private.learning_case_journal('case_edit', ids.id, learning_parent)
  from pg_catalog.unnest(p_case_ids) as ids(id) order by ids.id;
  perform private.notify_case_member(m.id, 'case.member.step') from pg_catalog.unnest(moved) as m(id);
  return v_count;
end;
end;
$function$;

create or replace function public.casework_apply_macro(p_macro_id uuid, p_case_ids uuid[], p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_macro public.casework_macros%rowtype;
  v_case public.member_cases%rowtype;
  v_case_id uuid;
  v_action jsonb;
  v_index integer;
  v_key uuid;
  v_applied integer;
  v_skipped integer;
  v_count integer;
  v_org_count integer;
  v_org uuid;
  v_alert_id uuid;
  v_entity uuid;
begin
  -- Applying a macro re-enters casework_advance_step, casework_bulk_update_cases
  -- and assign_member_case, so this routine is itself a message-lifecycle and
  -- case-graph writer entry. It therefore opens with the canonical entry gate in
  -- the exact shape every other enrolled entry carries (the wrapper's
  -- array[auth.uid()], array[]::uuid[] form, pinned by
  -- tests/message-preservation-db.test.js), and only then adds this batch's own
  -- case identifiers. Both calls run through private.lock_case_graph, which takes
  -- the message-lifecycle lock and (509, 700) first and then walks its
  -- identifiers in sorted order, so the second call widens the acquisition
  -- without reordering it. Each per-action routine re-enters the same advisory
  -- locks, so the ordering established here is the ordering they all see.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[(select auth.uid())], p_case_ids);
  v_applied := 0;
  v_skipped := 0;
  perform private.casework_require_mfa();
  if p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;
  if coalesce(pg_catalog.array_length(p_case_ids, 1), 0) not between 1 and 100 then
    raise exception 'select 1 to 100 cases' using errcode = '22023';
  end if;

  -- Decide the caller's application role before touching the supplied id.
  -- Unreadable and missing macros take the same caller-scoped lookup and
  -- refusal, without inspecting their active flag, actions or chapter.
  v_org := (select private.current_mobile_staff_organization());
  if not private.has_organization_role(v_org, array['coordinator','admin','vp']) then
    raise exception 'macro not found' using errcode = 'P0002';
  end if;
  select * into v_macro from public.casework_macros
    where id = p_macro_id and organization_id = v_org
      and private.casework_macro_audience(organization_id, chapter_id, false);
  if v_macro.id is null or not v_macro.active then
    raise exception 'macro not found' using errcode = 'P0002';
  end if;

  -- Same selection bound casework_bulk_update_cases enforces: every case
  -- accessible, every case in this macro's organization, one organization.
  select pg_catalog.count(*), pg_catalog.count(distinct c.organization_id)
    into v_count, v_org_count
  from public.member_cases c
  where c.id = any(p_case_ids)
    and c.organization_id = v_macro.organization_id
    and private.casework_staff_can_change(c.id);
  if v_count <> pg_catalog.array_length(p_case_ids, 1) or v_org_count <> 1 then
    raise exception 'case selection is not authorized' using errcode = 'P0002';
  end if;
  if v_macro.chapter_id is not null and exists (
    select 1 from public.member_cases c
    where c.id = any(p_case_ids) and c.chapter_id is distinct from v_macro.chapter_id
  ) then
    raise exception 'macro is scoped to another chapter' using errcode = '42501';
  end if;

  -- The gate above admits the organization admin/VP hats because only they may
  -- author an organization-wide macro, but two delegates ask a narrower hat.
  -- Settle both before any write, so an author is never told mid-batch that
  -- they lack a role this routine just admitted:
  --   add_note: coordinator_add_case_note (through
  --     private.coordinator_case_for_update, the one visibility-gated note
  --     path every client-callable note writer must use) wants coordinator.
  --   assign: assign_member_case's role gate and its
  --     staff_can_see_user(..., 'coordinator') scope check, which only a
  --     coordinator hat passes, evaluated for every selected case.
  -- An admin/VP without the coordinator hat can write neither anywhere, so a
  -- macro does not grant it; their macros of the other kinds run as before.
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(v_macro.actions) as t(element)
    where t.element->>'kind' = 'add_note'
  ) and not public.member_has_role(array['coordinator']) then
    raise exception 'adding case notes requires the coordinator role' using errcode = '42501';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(v_macro.actions) as t(element)
    where t.element->>'kind' = 'assign'
  ) and (
    not public.member_has_role(array['coordinator', 'admin'])
    or exists (
      select 1 from public.member_cases c
      where c.id = any(p_case_ids)
        and not private.coordinator_covers_case(c))
  ) then
    raise exception 'assigning cases requires the coordinator role' using errcode = '42501';
  end if;

  foreach v_case_id in array p_case_ids loop
    v_index := 0;
    for v_action in select element from pg_catalog.jsonb_array_elements(v_macro.actions) as t(element) loop
      v_key := pg_catalog.md5(p_idempotency_key::text || v_case_id::text || v_index::text)::uuid;
      if exists (
        select 1 from public.casework_audit_events e
        where e.case_id = v_case_id and e.event_type = 'macro_applied'
          and e.metadata->>'operationId' = v_key::text
      ) then
        v_skipped := v_skipped + 1;
        v_index := v_index + 1;
        continue;
      end if;

      select * into v_case from public.member_cases where id = v_case_id;
      v_entity := v_case.id;

      if v_action->>'kind' = 'advance_step' then
        -- casework_advance_step refuses a no-op hop, so a case already parked
        -- on the target step is left alone instead of failing the batch.
        if v_case.step is distinct from pg_catalog.btrim(v_action->>'step') then
          perform public.casework_advance_step(
            v_case.id, v_case.step, v_action->>'step', v_action->>'outcome', v_key);
        end if;
      elsif v_action->>'kind' = 'set_status' then
        if v_case.status is distinct from (v_action->>'status') then
          perform public.casework_bulk_update_cases(
            array[v_case.id], v_case.status, v_action->>'status', null, v_key);
        end if;
      elsif v_action->>'kind' = 'assign' then
        perform public.assign_member_case(
          v_case.id, (v_action->>'stewardId')::uuid, (v_action->>'coordinatorId')::uuid);
        insert into public.casework_audit_events(
          organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
        values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
          'case_assigned', 'case', v_case.id,
          pg_catalog.jsonb_build_object('operationId', v_key::text, 'macroId', v_macro.id));
      elsif v_action->>'kind' = 'add_note' then
        perform public.coordinator_add_case_note(v_case.id, v_action->>'body');
      elsif v_action->>'kind' = 'add_alert' then
        insert into public.casework_alerts(
          case_id, organization_id, chapter_id, kind, severity, message, created_by)
        values (v_case.id, v_case.organization_id, v_case.chapter_id,
          v_action->>'alertKind', v_action->>'severity',
          pg_catalog.btrim(v_action->>'message'), (select auth.uid()))
        returning id into v_alert_id;
        v_entity := v_alert_id;
        insert into public.casework_audit_events(
          organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
        values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
          'alert_created', 'alert', v_alert_id,
          pg_catalog.jsonb_build_object('operationId', v_key::text, 'macroId', v_macro.id));
      end if;

      insert into public.casework_audit_events(
        organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
      values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
        'macro_applied', 'macro', v_macro.id,
        pg_catalog.jsonb_build_object(
          'operationId', v_key::text, 'batchId', p_idempotency_key::text,
          'macroId', v_macro.id, 'actionIndex', v_index,
          'kind', v_action->>'kind', 'entityId', v_entity));
      v_applied := v_applied + 1;
      v_index := v_index + 1;
    end loop;
  end loop;

  -- #15867: a macro can assign, move and write a note in one save. Each member
  -- reads one notice about all of it, the assignment's (#14158) included.
  perform private.merge_case_member_notices(subject.user_id)
  from (select distinct c.user_id from public.member_cases c where c.id = any(p_case_ids)) subject;
  return pg_catalog.jsonb_build_object(
    'macroId', v_macro.id,
    'caseCount', pg_catalog.array_length(p_case_ids, 1),
    'actionsApplied', v_applied,
    'actionsSkipped', v_skipped);
end;
$function$;

create or replace function private.learning_undo_case(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  case_row public.member_cases%rowtype;
  earlier jsonb;
  blocking_file text;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_cases c where c.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_case_state(target);
  elsif p_mode = 'before' then
    if p_entry ->> 'action_kind' = 'case_create' then return null; end if;
    return private.learning_case_state_from(
      (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  end if;
  select c.* into case_row from public.member_cases c where c.id = target;
  if p_mode = 'check' then
    -- Today's rule for changing the case: its owner, or staff who can work on it.
    if case_row.id is null or not private.mfa_satisfied() or not (
        (case_row.user_id = caller and private.chapter_case_readable(case_row))
        or private.casework_staff_can_access(case_row.id)
        -- Whoever opened the case at intake may undo that, under the same
        -- intake rule open_member_case applies, assigned or not.
        or (p_entry ->> 'action_kind' = 'case_create' and (
          private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
          or private.chapter_case_intake_role_allows(case_row.user_id, 'coordinator')
          or private.chapter_case_intake_role_allows(case_row.user_id, 'admin')))) then
      raise exception 'you can no longer change this case' using errcode = '42501';
    end if;
    -- Undoing a member's own edit is still the member changing status,
    -- deadline and step: refused once a steward, a coordinator or an
    -- organization procedure holds the case, as update_my_member_case refuses
    -- the edit itself (#7980). Staff who can work on the case keep their undo,
    -- and so does an undo whose chain also undoes the caller's own creation of
    -- this case: the case goes as a whole, under the case_create checks below.
    if p_entry ->> 'action_kind' = 'case_edit' and not private.casework_staff_can_access(case_row.id)
       and not exists (
         select 1 from private.learning_action_journal created
         where created.id::text in (select pg_catalog.jsonb_array_elements_text(coalesce(p_entry -> 'chain_entry_ids', '[]'::jsonb)))
           and created.action_kind = 'case_create'
           and created.target_table = 'public.member_cases'
           and created.target_id = target::text
           and created.actor_user_id = caller)
       and private.member_case_managed(case_row) then
      raise exception 'case is managed by its representative' using errcode = '42501';
    end if;
    -- A step this edit moved cannot go back by hand once a procedure governs
    -- the case: the procedure's own transition is the only way to move it.
    -- The step is the one the newer undos in this chain leave (projected).
    if p_entry ->> 'action_kind' = 'case_edit'
       and coalesce(p_entry -> 'projected_state' ->> 'step', case_row.step) is distinct from (select v.old_row ->> 'step' from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint)
       and private.casework_resolve_procedure(case_row.organization_id, case_row.chapter_id, case_row.case_type) is not null
       -- A step the caller's own transition moved goes back by the reverse
       -- transition (20261104123000); any other step change still does not.
       and not exists (select 1 from public.casework_step_transitions st
         where st.case_id = target and st.to_step = coalesce(p_entry -> 'projected_state' ->> 'step', case_row.step) and st.transitioned_by = caller
           and st.from_step = (select v.old_row ->> 'step' from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint)) then
      raise exception 'this case now follows a procedure; move its step there' using errcode = '55000';
    end if;
    -- #13080: another person's archived upload blocks undoing the case's
    -- creation (20261206104190), because the case would go and the file
    -- with it, where no restore reaches. The refusal keeps its message and
    -- names the file in its detail.
    if p_entry ->> 'action_kind' = 'case_create' then
      select f.filename into blocking_file from public.member_case_files f
        where f.case_id = target and f.removal_requested_at is null
          and f.archived_at is not null and f.uploaded_by is distinct from caller
        order by f.archived_at, f.id limit 1;
      if blocking_file is not null then
        raise exception 'someone else has changed this since' using errcode = 'PT409',
          detail = pg_catalog.format('archived file: %s', blocking_file);
      end if;
    end if;
    -- Opening a case is undone only while nobody else has worked on it:
    -- no one else's note, contact, file, outcome, audited action or change
    -- in its history.
    if p_entry ->> 'action_kind' = 'case_create' and (
        exists (select 1 from public.member_case_updates u
          where u.case_id = target and u.learning_undone_at is null and u.author_user_id is distinct from caller)
        or exists (select 1 from public.member_case_files f
          where f.case_id = target and f.removal_requested_at is null and f.uploaded_by is distinct from caller)
        or exists (select 1 from public.member_case_outcomes o where o.case_id = target and o.recorded_by is distinct from caller)
        or exists (select 1 from public.member_case_contacts k where k.case_id = target and k.coordinator_id is distinct from caller)
        or exists (select 1 from public.coordinator_case_audit a where a.case_id = target and a.actor_id is distinct from caller)
        -- A President's review and a steward's identity-privacy decision
        -- leave no case history row, so they are checked here (#7000 r2s2, r2g1).
        or exists (select 1 from public.member_vp_case_reviews r where r.case_id = target and r.reviewed_by is distinct from caller)
        -- An administrator's Action Lab action on the case (#7000 r3s3).
        or exists (select 1 from public.organization_object_action_runs a
          where a.target_kind = 'member_case' and a.target_id = target and a.actor_user_id is distinct from caller)
        or exists (select 1 from public.member_admin_audit a
          where a.action = 'grievance_identity_visibility_updated' and a.detail ->> 'caseId' = target::text
            and a.actor is distinct from caller)
        or exists (select 1 from private.casework_record_versions v
          where v.case_id = target and v.actor is not null and v.actor is distinct from caller)) then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    -- Conversion also changed a staff-managed report. Changing the task or
    -- case alone is insufficient: recheck convert_member_intake_report's
    -- current role and same-chapter readable-profile predicate before any
    -- restoring write. An ordinary creation carries no report image.
    if p_entry -> 'before_image' -> 'intake_report' ->> 'id' is not null
       and (not public.member_has_role(array['steward', 'coordinator'])
         or not exists (
           select 1 from public.member_intake_reports r
           join public.member_profiles p on p.id = caller
           where r.id = (p_entry -> 'before_image' -> 'intake_report' ->> 'id')::uuid
             and p.chapter_id = r.chapter_id
             -- #12830: and convert's unit scope.
             and private.intake_owner_in_actor_scope(caller, r.reporter_id, r.chapter_id))) then
      raise exception 'intake staff role required' using errcode = '42501';
    end if;
    if p_entry ->> 'action_kind' = 'case_create' then
      -- Ordinary staff intake uses open_member_case's current predicate.
      -- Conversion, import and approved forms have their own gates instead;
      -- none acquires an unrelated intake requirement from this handler.
      if p_entry -> 'before_image' -> 'intake_report' ->> 'id' is null
         and not exists (select 1 from public.member_forms f where f.case_id = target)
         and not exists (select 1 from private.learning_action_journal j
           where j.id = (p_entry ->> 'parent_entry_id')::uuid and j.action_kind = 'case_operations_import')
         and case_row.user_id is distinct from caller
         and not (private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
           or private.chapter_case_intake_role_allows(case_row.user_id, 'coordinator')
           or private.chapter_case_intake_role_allows(case_row.user_id, 'admin')) then
        raise exception 'case intake authority required' using errcode = '42501';
      end if;
      -- Freeing an approved form is open_form_as_case's steward-only action,
      -- even when an admin or coordinator could otherwise open a case.
      -- Evaluate the unlinked form the forward writer saw, without changing
      -- its stored row: linked-case readability is not form-opening authority.
      if exists (select 1 from public.member_forms f where f.case_id = target)
         and (not public.member_has_role(array['steward']) or exists (
           select 1 from public.member_forms f where f.case_id = target
             and (f.user_id = caller or not private.member_form_scope_and_identity_allowed(
                 pg_catalog.jsonb_populate_record(f, '{"case_id": null}'::jsonb))
               or not private.steward_reads_form(f.id)
               or not public.staff_can_see_user(f.user_id, 'steward')))) then
        raise exception 'steward role and form scope required' using errcode = '42501';
      end if;
      -- Import children retain the parent's provenance. A broad case role
      -- must not stand in for the import writer's current organization admin.
      if exists (select 1 from private.learning_action_journal j
           where j.id = (p_entry ->> 'parent_entry_id')::uuid and j.action_kind = 'case_operations_import')
         and private.require_member_operations_admin() is distinct from case_row.organization_id then
        raise exception 'admin role required' using errcode = '42501';
      end if;
    end if;
    -- A report the record was converted from must still stand as conversion
    -- left it; anyone's later triage refuses the undo.
    if not private.learning_intake_report_unchanged(p_entry -> 'before_image' -> 'intake_report') then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  -- #12684: an undo erases practice data, so no frozen Casework week of the
  -- organization keeps counting it; each reader's next read recomputes the
  -- weeks under the live guard. The exclusive graph lock is already held.
  delete from private.pulse_casework_frozen_weeks w where w.organization_id = case_row.organization_id;

  if p_entry ->> 'action_kind' = 'case_create' then
    update public.member_cases c set learning_undone_at = pg_catalog.clock_timestamp()
    where c.id = target and c.learning_undone_at is null;
    -- A form the case was opened from can be opened as a case again.
    update public.member_forms f set case_id = null, updated_at = pg_catalog.now() where f.case_id = target;
    -- An intake report converted into the case goes back to how it stood.
    perform private.learning_restore_intake_report(p_entry -> 'before_image' -> 'intake_report');
    return null;
  end if;
  earlier := private.learning_case_state_from(
    (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  if earlier is null then
    raise exception 'this practice action can no longer be undone' using errcode = '55000';
  end if;
  perform private.restore_case_deadline_zone('member_cases', target,
    (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  update public.member_cases c
  set title = earlier ->> 'title', deadline = (earlier ->> 'deadline')::date, case_type = earlier ->> 'case_type',
      articles = earlier ->> 'articles', status = earlier ->> 'status', description = earlier ->> 'description',
      filing_status = earlier ->> 'filing_status', incident_date = (earlier ->> 'incident_date')::date,
      remedy_sought = earlier ->> 'remedy_sought'
  where c.id = target;
  -- An unused restore never outlives its statement.
  perform pg_catalog.set_config('unionground.case_deadline_zone_restore', '', true);
  -- The step guard fires only on a real change; a step the edit did not
  -- move is left alone.
  if case_row.step is distinct from earlier ->> 'step' then
    if private.casework_resolve_procedure(case_row.organization_id, case_row.chapter_id, case_row.case_type) is not null then
      perform private.learning_reverse_transition(target, case_row.step, earlier ->> 'step');
    end if;
    update public.member_cases c set step = earlier ->> 'step' where c.id = target;
  end if;
  return null;
end;
end;
$function$;

drop function public.casework_apply_macro(uuid,uuid[],uuid,text) restrict;
drop function public.casework_bulk_update_cases(uuid[],text,text,text,uuid,jsonb) restrict;
drop function public.coordinator_record_case_outcome(uuid,timestamptz,text,text) restrict;
drop function public.coordinator_move_case_deadline_earlier(uuid,timestamptz,date,date,text,text,text) restrict;
drop function public.coordinator_update_case(uuid,timestamptz,text,text,date,text,text) restrict;
drop function public.open_case_notice(uuid) restrict;
drop function public.casework_get_macro_state(uuid,uuid[]) restrict;
drop function private.casework_change_cases(uuid[],text,text,text,uuid,jsonb,boolean) restrict;
drop function private.casework_macro_state(uuid,uuid[]) restrict;
drop function private.require_case_version(uuid,timestamptz) restrict;
drop function private.tell_case_status_undone(uuid,jsonb) restrict;
drop function private.tell_case_status_change(jsonb,uuid[]) restrict;
delete from private.notification_copy where key in ('case.member.closed', 'case.member.closed.several', 'case.member.reopened', 'case.member.reopened.several', 'case.member.outcome', 'case.steward.closed', 'case.steward.closed.several', 'case.steward.reopened', 'case.steward.reopened.several');

notify pgrst, 'reload schema';
commit;

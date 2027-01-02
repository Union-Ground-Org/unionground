-- Undo of 20261221067266_president_reviews_and_casework_retry_keys.sql (#16420, #15900).
-- The three President review functions and the President's overview as 20261221067203
-- and 20261218192000 left them, word for word; no stored review is touched. The demo fingerprint is again as
-- 20261221067259 left it, the learning period's row as 20261205190813
-- did, and the case history's answer as 20261221067228 did. The six
-- keyed forms go, and the column save_operation_id with its index on six casework
-- tables, and in the case history's stored rows. The saved entries stay;
-- only their keys go, so an entry sent again after this undo is stored a second time,
-- as before. Refuses when a newer file has replaced one of the thirteen functions.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
-- pg_get_functiondef writes types out in full under this path, so the definition
-- hashes are stable.
set local search_path = pg_catalog;

do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('private.president_review_counts(uuid,date,text,timestamp with time zone)', 'b4231900f97227a37d88a2e136982065', null::text),
    ('public.mark_vp_case_reviewed(uuid)', '3df7b133f0e99c37e23c43fbcce5671e', null),
    ('public.list_vp_case_reviews()', 'b0cbf2bf29402cb5c2837a652bc0c3c0', null),
    ('private.demo_seed_case_graph_digest(uuid)', '1bde501a9e7b29e400c6a6487b29738e', null),
    ('private.learning_casework_stable(text,jsonb)', '6b510eca9983d871f1aa3007c64c0903', null),
    ('public.get_vp_overview()', 'b1825ce979ae0539ec9f71d19b257cab', null),
    ('private.casework_history_versions(uuid)', '0875f92a5c0bd1ebbcc39f617b47b3d1', null),
    ('public.casework_create_deadline(uuid,text,text,timestamp with time zone,timestamp with time zone,uuid)', '2a1949413725a4ec827ac1c96404dcc8', 'authenticated=X/postgres postgres=X/postgres'),
    ('public.create_my_case_reminder(uuid,text,timestamp with time zone,text,uuid)', '15239b8afec417190210dd6d6529bde3', 'authenticated=X/postgres postgres=X/postgres'),
    ('public.casework_create_alert(uuid,text,text,text,timestamp with time zone,uuid)', 'f0cbebab8630e787a5fd5513489a3389', 'authenticated=X/postgres postgres=X/postgres'),
    ('public.casework_log_management_behavior(uuid,text,text,text,timestamp with time zone,text,text,uuid)', '7afa865757304f6d5fc14d42eaa3770f', 'authenticated=X/postgres postgres=X/postgres'),
    ('public.casework_add_management_addendum(uuid,text,uuid)', '0a22d954a7494c6a1ef33328f5515369', 'authenticated=X/postgres postgres=X/postgres'),
    ('public.casework_link_cases(uuid,uuid,text,text,uuid)', '93a61b1890523b7af18eeb0bc5ffe868', 'authenticated=X/postgres postgres=X/postgres')
  ) v(signature, digest, rights) loop
    if not exists (select 1 from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(reviewed.signature)
        and pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) = reviewed.digest
        and p.proowner::pg_catalog.regrole::text = 'postgres'
        and (reviewed.rights is null
          or (select pg_catalog.string_agg(held::text, ' ' order by held::text collate "C") from pg_catalog.unnest(p.proacl) held) = reviewed.rights)) then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

-- #16420.
CREATE OR REPLACE FUNCTION private.president_review_counts(p_case_id uuid, p_case_deadline date, p_case_time_zone text, p_reviewed_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- The case's own date: open again when it passed since the review, or was
  -- set or moved since the review and has passed.
  select not (
    p_case_deadline is not null
    and p_case_deadline < private.local_day(p_case_time_zone, pg_catalog.now())
    and (p_case_deadline >= private.local_day(p_case_time_zone, p_reviewed_at)
      or exists (
        select 1 from private.casework_record_versions v
        where v.case_id = p_case_id and v.at > p_reviewed_at
          and v.record_table = 'member_cases' and v.op = 'UPDATE'
          and v.old_row ->> 'deadline' is distinct from v.new_row ->> 'deadline'
      ))
  )
  -- An open step whose day has passed: the same, and also when it was entered
  -- or opened again since the review. The sweep that marks a passed step
  -- missed changes nothing a President has not seen.
  and not exists (
    select 1 from public.casework_deadlines d
    where d.case_id = p_case_id
      and d.status in ('active', 'extended', 'missed')
      and private.local_day(d.time_zone, d.due_at) < private.local_day(d.time_zone, pg_catalog.now())
      and (private.local_day(d.time_zone, d.due_at) >= private.local_day(d.time_zone, p_reviewed_at)
        or d.created_at > p_reviewed_at
        or exists (
          select 1 from private.casework_record_versions v
          where v.case_id = p_case_id and v.at > p_reviewed_at
            and v.record_table = 'casework_deadlines' and v.record_id = d.id::text and v.op = 'UPDATE'
            and (v.old_row ->> 'due_at' is distinct from v.new_row ->> 'due_at'
              or (v.old_row ->> 'status' in ('met', 'waived') and v.new_row ->> 'status' in ('active', 'extended', 'missed')))
        ))
  );
$function$;

CREATE OR REPLACE FUNCTION public.mark_vp_case_reviewed(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  -- #8311: the selected workspace, never the first legacy role row.
  caller_chapter text := private.current_member_chapter();
  caller_org uuid := private.current_member_organization();
  result_row public.member_vp_case_reviews%rowtype;
begin
  if caller is null or not public.member_has_role(array['vp']) or not (select private.mfa_satisfied()) then
    raise exception 'president role with MFA required' using errcode = '42501';
  end if;

  -- The case's own stored chapter, never its owner's selected one, which
  -- the owner can switch after the case was opened.
  if caller_chapter is null or not exists (
    select 1
    from public.member_cases c
    join public.chapters ch on ch.id = c.chapter_id
    where c.id = p_case_id and c.learning_undone_at is null
      and c.chapter_id = caller_chapter
      and c.organization_id is not distinct from caller_org
      and ch.organization_id is not distinct from caller_org
      and c.status = 'active'
      -- Overdue by the rule the President's list uses (#15823).
      and exists (
        select 1 from private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
        where next_deadline.days < 0
      )
  ) then
    raise exception 'attention case not found' using errcode = 'P0002';
  end if;

  -- Every review keeps its own row (#16232). One is added when the case has
  -- none, or when the newest no longer counts; otherwise the newest keeps its
  -- reviewer and time. A review that counts makes every later one count, so
  -- "no review counts" is "the newest does not", the rule of the list.
  insert into public.member_vp_case_reviews (chapter_id, case_id, reviewed_by)
  select caller_chapter, c.id, caller
    from public.member_cases c
   where c.id = p_case_id
     and not exists (
       select 1 from public.member_vp_case_reviews earlier
       where earlier.chapter_id = caller_chapter and earlier.case_id = c.id
         and private.president_review_counts(c.id, c.deadline, c.time_zone, earlier.reviewed_at)
     );

  select * into strict result_row
  from public.member_vp_case_reviews r
  where r.chapter_id = caller_chapter and r.case_id = p_case_id
  order by r.reviewed_at desc, r.id desc
  limit 1;

  return pg_catalog.jsonb_build_object(
    'caseId', result_row.case_id,
    'reviewedAt', result_row.reviewed_at,
    'reviewedBy', result_row.reviewed_by);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_vp_case_reviews()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  -- #8311: the selected workspace, never the first legacy role row.
  caller_chapter text := private.current_member_chapter();
  payload jsonb;
begin
  if caller is null or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role with MFA required' using errcode = '42501';
  end if;

  -- #14656 (owner pick 14A): a review row names the overdue case by its
  -- reference and step only; no case title, topic or case type.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'caseId', v.case_id,
    'reviewedAt', v.reviewed_at,
    'reviewedBy', v.reviewed_by,
    'reviewerName', p.full_name,
    'caseReference', c.reference,
    'caseStep', c.step
  ) order by v.reviewed_at desc), '[]'::jsonb)
  into payload
  from public.member_vp_case_reviews v
  join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = v.reviewed_by
  join (select access_row.* from public.member_cases access_row where (private.chapter_case_staff_readable(access_row) or (access_row.organization_id is null and private.current_member_organization() is null))) c on c.id = v.case_id
  where v.chapter_id = caller_chapter;

  return payload;
end;
$function$;

-- #16420: the President's overview.
CREATE OR REPLACE FUNCTION public.get_vp_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid;
  caller_chapter text;
  member_count integer;
  new_this_year integer;
  active_grievances integer;
  turnout jsonb;
  attention jsonb;
  attention_queue jsonb;
  attention_total bigint := 0;
  upcoming jsonb;
  priorities jsonb;
  trend jsonb;
  leadership_open boolean := false;
  caller_has_scopes boolean := false;
begin
  if caller is null or not public.member_has_role(array['vp', 'admin']) then
    raise exception 'vp role required' using errcode = '42501';
  end if;

  -- Fail closed: no selected organization or chapter means no tenant to
  -- report on, never a database-wide scan.
  caller_org := private.current_member_organization();
  caller_chapter := private.current_member_chapter();
  if caller_org is null or caller_chapter is null then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if not private.organization_is_union(caller_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  -- The leadership read's caller-constant gates, once for this statement. The
  -- outer reads already require the case organization and chapter to be the
  -- caller's, so the role and staff-factor checks do not vary per case. A
  -- closed gate is zero grievances and an empty attention list.
  leadership_open := private.mfa_satisfied()
    and not private.member_pin_session_restricted()
    and (not private.staff_mfa_required(caller_org) or private.has_second_factor(caller))
    and (
      private.member_has_chapter_role(caller_chapter, array['admin', 'vp'])
      or private.has_organization_role(caller_org, array['admin', 'vp'])
    );
  caller_has_scopes := exists (
    select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope_row
    where scope_row.user_id = caller
  );

  -- #9533: the chapter's members are its active chapter memberships whose
  -- holder is an active member of the organization, the population Admin's
  -- Organization & chapters counts (public.get_admin_org_structure). A
  -- profile whose home chapter is this one without an active membership is
  -- not a member. The figures are counts and name no one; a closed
  -- leadership gate counts none, as it reports no grievances.
  if leadership_open then
    select
      pg_catalog.count(*),
      pg_catalog.count(*) filter (where p.member_since = pg_catalog.date_part('year', pg_catalog.now())::int)
    into member_count, new_this_year
    from (
      select distinct membership.user_id
      from public.member_chapter_memberships membership
      join public.organization_memberships organization_membership
        on organization_membership.user_id = membership.user_id
       and organization_membership.organization_id = caller_org
       and organization_membership.status = 'active'
      where membership.chapter_id = caller_chapter
        and membership.status = 'active'
    ) m
    left join public.member_profiles p on p.id = m.user_id;
  else
    member_count := 0;
    new_this_year := 0;
  end if;

  if leadership_open then
    select pg_catalog.count(*)
    into active_grievances
    from public.member_cases c
    where c.status = 'active'
      and c.organization_id is not null
      and c.learning_undone_at is null
      and case
        when c.user_id = caller then true
        when not caller_has_scopes
          and not exists (
            select 1 from private.case_identity_privacy privacy
            where privacy.case_id = c.id
          )
          then true
        else private.actor_case_scope_and_identity_allowed(caller, c)
      end
      and c.organization_id = caller_org
      and c.chapter_id = caller_chapter;

    -- #14656 (owner pick 14A): an overdue row is the case reference, its
    -- step and its deadline. No member name, case title or other identifying
    -- field leaves the server, for restricted and unrestricted cases alike.
    -- The profile join stays as the row filter it always was (the case's
    -- member must be a profile this leader may see); it selects nothing.
    -- attentionTotal counts every overdue row the same filter admits.
    -- #15823: attentionQueue is all of those rows, the ones no President has
    -- reviewed first, each with whether it was reviewed, so every overdue case
    -- can be reached. A review counts until another deadline of the case, a
    -- step's or its own, passes; then the case is to be reviewed again.
    -- attention stays the six earliest deadlines, whatever was reviewed:
    -- installed phone apps say exactly that beside it.
    -- A case is overdue by the shared rule, private.case_next_deadline: its
    -- earliest open step or its own date, whichever comes first, and that is
    -- the deadline a row shows. The first condition only narrows the cases
    -- the rule is asked about.
    select
      coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id,
        'reference', s.reference,
        'step', s.step,
        'deadline', s.deadline) order by s.deadline, s.id) filter (where s.place <= 6), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id,
        'reference', s.reference,
        'step', s.step,
        'deadline', s.deadline,
        'reviewed', s.reviewed) order by s.reviewed, s.deadline, s.id), '[]'::jsonb),
      pg_catalog.count(*)
    into attention, attention_queue, attention_total
    from (
      select c.id, c.reference, c.step, next_deadline.due_on as deadline,
        pg_catalog.row_number() over (order by next_deadline.due_on, c.id) as place,
        exists (
          select 1 from public.member_vp_case_reviews review
          where review.chapter_id = caller_chapter and review.case_id = c.id
            and private.president_review_counts(c.id, c.deadline, c.time_zone, review.reviewed_at)
        ) as reviewed
      from public.member_cases c
      join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = c.user_id
      cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
      where c.status = 'active'
        and (c.deadline < private.local_day(c.time_zone, pg_catalog.now())
          or exists (
            select 1 from public.casework_deadlines step_deadline
            where step_deadline.case_id = c.id
              and step_deadline.status in ('active', 'extended', 'missed')
              and step_deadline.due_at < pg_catalog.now()
          ))
        and next_deadline.days < 0
        and c.organization_id is not null
        and c.chapter_id is not null
        and c.learning_undone_at is null
        and case
          when c.user_id = caller then true
          when not caller_has_scopes
            and not exists (
              select 1 from private.case_identity_privacy privacy
              where privacy.case_id = c.id
            )
            then true
          else private.actor_case_scope_and_identity_allowed(caller, c)
        end
        and c.organization_id = caller_org
        and c.chapter_id = caller_chapter
    ) s;
  else
    active_grievances := 0;
    attention := '[]'::jsonb;
    attention_queue := '[]'::jsonb;
  end if;

  select pg_catalog.jsonb_build_object(
      'title', b.title,
      'titleEs', b.title_es,
      'totalVotes', v.n,
      'quorumTarget', b.quorum_target)
  into turnout
  from public.member_ballots b
  left join lateral (
    select pg_catalog.count(*) as n
    from public.member_ballot_choices
    where ballot_id = b.id and counts_for_turnout
  ) v on true
  where (b.active = false or b.closes_at < pg_catalog.now())
    and b.campaign_state <> 'draft'
    and b.organization_id = caller_org
    and (b.chapter_id is null or b.chapter_id = caller_chapter)
  order by b.closes_at desc
  limit 1;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', e.id,
      'title', e.title,
      'startsAt', e.starts_at,
      'location', e.location,
      'summary', e.summary) order by e.starts_at, e.id), '[]'::jsonb)
  into upcoming
  from (
    select ev.id, ev.title, ev.starts_at, ev.location, ev.summary
    from public.member_events ev
    join public.chapters event_chapter
      on event_chapter.id = ev.chapter_id
     and event_chapter.organization_id = caller_org
    where ev.starts_at >= pg_catalog.now()
      and ev.cancelled_at is null
      -- #9533: "Next on the chapter calendar" is the caller's chapter only;
      -- another chapter's public event is not on it.
      and ev.chapter_id = caller_chapter
      and private.member_event_scope_allows(
        (select private.member_event_caller_scope()),
        ev.chapter_id,
        ev.is_public,
        ev.is_public_across_agencies)
    order by ev.starts_at
    limit 5
  ) e;

  -- The aggregate-level ORDER BY is the guarantee; the subquery's ORDER BY
  -- only picks WHICH 8 survive the limit.
  select coalesce(pg_catalog.jsonb_agg(x.obj order by x.order_index), '[]'::jsonb)
  into priorities
  from (
    select pg_catalog.jsonb_build_object('id', id, 'title', title, 'kind', 'ballot') as obj, order_index
    from public.member_ballots
    where active = true
      and campaign_state <> 'draft'
      and organization_id = caller_org
      and (chapter_id is null or chapter_id = caller_chapter)
    union all
    select pg_catalog.jsonb_build_object('id', id, 'title', title, 'kind', 'survey'), order_index
    from public.member_surveys
    where active = true
      and campaign_state <> 'draft'
      and organization_id = caller_org
      and (chapter_id is null or chapter_id = caller_chapter)
    order by order_index
    limit 8
  ) x;

  -- #9533: the trend counts the same members, so its last point is the
  -- member count. A member with no year joined, or a year before the first
  -- year shown, counts from the first year shown, and one whose year is after
  -- this one counts in this year, so no member drops out and the trend is
  -- never empty while the count is not.
  if leadership_open then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'year', y.yr, 'count', y.cumulative) order by y.yr), '[]'::jsonb)
    into trend
    from (
      select g.yr, pg_catalog.sum(g.n) over (order by g.yr) as cumulative
      from (
        select greatest(least(coalesce(p.member_since, pg_catalog.date_part('year', pg_catalog.now())::int - 5),
            pg_catalog.date_part('year', pg_catalog.now())::int),
            pg_catalog.date_part('year', pg_catalog.now())::int - 5) as yr,
          pg_catalog.count(*) as n
        from (
          select distinct membership.user_id
          from public.member_chapter_memberships membership
          join public.organization_memberships organization_membership
            on organization_membership.user_id = membership.user_id
           and organization_membership.organization_id = caller_org
           and organization_membership.status = 'active'
          where membership.chapter_id = caller_chapter
            and membership.status = 'active'
        ) m
        left join public.member_profiles p on p.id = m.user_id
        group by 1
      ) g
    ) y
    where y.yr >= pg_catalog.date_part('year', pg_catalog.now())::int - 5;
  else
    trend := '[]'::jsonb;
  end if;

  return pg_catalog.jsonb_build_object(
    'memberCount', member_count,
    'newThisYear', new_this_year,
    'activeGrievances', active_grievances,
    'turnout', turnout,
    'attention', attention,
    'attentionQueue', attention_queue,
    'attentionTotal', attention_total,
    'upcomingEvents', upcoming,
    'priorities', priorities,
    'membershipTrend', trend);
end;
$function$;

-- #15900: the demo fingerprint.
CREATE OR REPLACE FUNCTION private.demo_seed_case_graph_digest(p_case_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with
  forms as (select f.id from public.member_forms f where f.case_id = p_case_id),
  cosigners as (select c.id from public.member_form_cosigners c where c.form_id in (select id from forms)),
  threads as (select t.id from public.chapter_threads t where t.case_id = p_case_id),
  posts as (select q.id from public.chapter_thread_posts q where q.thread_id in (select id from threads)),
  records as (select r.id from public.chapter_records r where r.case_id = p_case_id or r.thread_id in (select id from threads)),
  polls as (select l.id from public.chapter_channel_polls l where l.post_id in (select id from posts)),
  reminders as (select m.id from public.member_message_reminders m where m.channel_post_id in (select id from posts)),
  notices as (select n.id from public.member_notifications n where n.message_reminder_id in (select id from reminders)),
  deliveries as (select d.id from public.member_notification_deliveries d where d.notification_id in (select id from notices)),
  deadlines as (select d.id from public.casework_deadlines d where d.case_id = p_case_id),
  checklists as (select k.id from public.casework_checklists k where k.case_id = p_case_id),
  alerts as (select a.id from public.casework_alerts a where a.case_id = p_case_id),
  entries as (select e.id from public.casework_management_entries e where e.case_id = p_case_id),
  reports as (select r.id from public.casework_retaliation_reports r where r.case_id = p_case_id),
  contacts as (select c.id from public.chapter_contact_log c where c.case_id = p_case_id),
  evidence_entries as (select e.id from public.member_evidence_log_entries e where e.attached_case_id = p_case_id),
  evidence_files as (select f.id from public.member_evidence_log_files f where f.entry_id in (select id from evidence_entries)),
  workplace_issues as (select w.id from private.chapter_workplace_issues w where w.case_id = p_case_id),
  -- The seed's own file rows: the exact row each receipt's begin inserted
  -- (id, creation time and object name), never just a reused id.
  seed_files as (select r.file_id as id, r.row_created_at, r.object_name, r.uploaded_by
    from private.demo_seed_case_files r where r.case_id = p_case_id),
  other_files as (select f.id from public.member_case_files f where f.case_id = p_case_id
    and not exists (select 1 from seed_files s where s.id = f.id and s.row_created_at = f.created_at
      and s.object_name = f.object_name and s.uploaded_by = f.uploaded_by)),
  parts as (
    select 'public.member_cases' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      (pg_catalog.to_jsonb(x) - array['updated_at', 'deadline_notice_7_sent_at', 'deadline_notice_3_sent_at', 'deadline_notice_1_sent_at'])::text,
      '|'), '')) as part
      from public.member_cases x
      where x.id = p_case_id
    union all
    select 'public.member_admin_audit:case-switches', pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), ''))
      from public.member_admin_audit x
      where x.action in ('case_row_topic_updated', 'grievance_identity_visibility_updated')
        and x.detail ->> 'caseId' = p_case_id::text
    union all
    select 'public.casework_access_grants' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_access_grants x
      where x.case_id = p_case_id
    union all
    select 'public.casework_alerts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_alerts x
      where x.case_id = p_case_id
    union all
    select 'public.casework_alert_acknowledgements' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_alert_acknowledgements x
      where x.alert_id in (select id from alerts)
    union all
    select 'public.casework_audit_events' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_audit_events x
      where x.case_id = p_case_id
    union all
    select 'public.casework_checklists' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_checklists x
      where x.case_id = p_case_id
    union all
    select 'public.casework_checklist_items' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_checklist_items x
      where x.checklist_id in (select id from checklists)
    union all
    select 'public.casework_deadlines' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_deadlines x
      where x.case_id = p_case_id
    union all
    select 'public.casework_deadline_extensions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_deadline_extensions x
      where x.deadline_id in (select id from deadlines)
    union all
    select 'public.casework_entity_links' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_entity_links x
      where x.source_case_id = p_case_id or x.target_case_id = p_case_id
    union all
    select 'public.casework_intake_drafts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_intake_drafts x
      where x.case_id = p_case_id
    union all
    select 'public.casework_management_entries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_management_entries x
      where x.case_id = p_case_id
    union all
    select 'public.casework_management_addenda' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_management_addenda x
      where x.entry_id in (select id from entries)
    union all
    select 'public.casework_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_reminders x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_reports x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_pattern_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_pattern_reports x
      where x.report_id in (select id from reports)
    union all
    select 'public.casework_step_transitions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_step_transitions x
      where x.case_id = p_case_id
    union all
    select 'public.casework_strength_analyses' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_strength_analyses x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_flags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_flags x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_updates' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_updates x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_contacts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      (pg_catalog.to_jsonb(x) - array['contact_with', 'log_operation_id'])::text, '|' order by (pg_catalog.to_jsonb(x) - array['contact_with', 'log_operation_id'])::text), '')) as part
      from public.member_case_contacts x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_outcomes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_outcomes x
      where x.case_id = p_case_id
    union all
    select 'public.coordinator_case_audit' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.coordinator_case_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_assignment_audit' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_assignment_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_vp_case_reviews' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_vp_case_reviews x
      where x.case_id = p_case_id
    union all
    select 'public.member_intake_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_intake_reports x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.steward_email_intakes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.steward_email_intakes x
      where x.routed_case_id = p_case_id
    union all
    select 'public.chapter_contact_log' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_contact_log x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_contact_log_versions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_contact_log_versions x
      where x.case_id = p_case_id or x.contact_id in (select id from contacts)
    union all
    select 'public.member_forms' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_forms x
      where x.case_id = p_case_id
    union all
    select 'public.member_form_cosigners' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_form_cosigners x
      where x.form_id in (select id from forms)
    union all
    select 'public.member_form_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_form_files x
      where x.form_id in (select id from forms)
    union all
    select 'private.member_form_signatures' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_form_signatures x
      where x.form_id in (select id from forms) or x.cosigner_id in (select id from cosigners)
    union all
    select 'private.member_draft_steward_shares' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_draft_steward_shares x
      where x.form_id in (select id from forms)
    union all
    select 'public.chapter_threads' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_threads x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_thread_posts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_thread_posts x
      where x.thread_id in (select id from threads)
    union all
    select 'private.chapter_post_removals' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_post_removals x
      where x.thread_id in (select id from threads)
    union all
    select 'private.chapter_post_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_post_reports x
      where x.post_id in (select id from posts)
    union all
    select 'private.chapter_thread_reply_reads' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_thread_reply_reads x
      where x.root_post_id in (select id from posts)
    union all
    select 'public.member_message_reactions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_message_reactions x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_saved_messages' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_saved_messages x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_message_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_message_reminders x
      where x.channel_post_id in (select id from posts)
    union all
    select 'private.channel_here_reminder_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.channel_here_reminder_deliveries x
      where x.reminder_id in (select id from reminders)
    union all
    select 'public.chapter_channel_polls' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_polls x
      where x.post_id in (select id from posts)
    union all
    select 'public.chapter_channel_poll_options' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_poll_options x
      where x.poll_id in (select id from polls)
    union all
    select 'public.chapter_channel_poll_votes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_poll_votes x
      where x.poll_id in (select id from polls)
    union all
    select 'public.member_notifications' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_notifications x
      where x.message_reminder_id in (select id from reminders)
    union all
    select 'private.member_notification_event_sources' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_notification_event_sources x
      where x.notification_id in (select id from notices)
    union all
    select 'public.member_notification_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'private.member_notification_push_target_receipts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_notification_push_target_receipts x
      where x.delivery_id in (select id from deliveries)
    union all
    select 'public.dues_notification_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.dues_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'public.organization_automation_effects' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.organization_automation_effects x
      where x.notification_id in (select id from notices)
    union all
    select 'public.chapter_records' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_records x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.chapter_record_versions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_record_versions x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_attendance' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.meeting_attendance x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_minutes_dispatches' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.meeting_minutes_dispatches x
      where x.record_id in (select id from records)
    union all
    select 'private.meeting_minutes_event_notices' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.learning_held_meeting_minutes_event_notices' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.learning_held_meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.chapter_connection_source_tags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_connection_source_tags x
      where x.case_id = p_case_id
    union all
    select 'private.steward_private_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.steward_private_reminders x
      where x.case_id = p_case_id
    union all
    select 'private.case_identity_privacy' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_identity_privacy x
      where x.case_id = p_case_id
    union all
    select 'private.case_row_topic_marks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_row_topic_marks x
      where x.case_id = p_case_id
    union all
    select 'private.casework_escalation_flags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.casework_escalation_flags x
      where x.case_id = p_case_id
    union all
    select 'private.case_filing_states' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_filing_states x
      where x.case_id = p_case_id
    union all
    -- Also sign the marker so a write still in flight during the census
    -- invalidates the plan even if its timestamp predates the census.
    select 'private.demo_seed_case_transient_activity' as tbl,
      coalesce((select extract(epoch from x.changed_at)::text
        from private.demo_seed_case_transient_activity x where x.case_id = p_case_id), '') as part
    union all
    select 'public.member_case_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_files x
      where x.id in (select id from other_files)
    union all
    select 'public.sensitive_case_chunks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.sensitive_case_chunks x
      where x.file_id in (select id from other_files)
    union all
    select 'public.member_evidence_log_entries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_evidence_log_entries x
      where x.id in (select id from evidence_entries)
    union all
    select 'public.member_evidence_log_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_evidence_log_files x
      where x.id in (select id from evidence_files)
    union all
    select 'public.sensitive_evidence_log_chunks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.sensitive_evidence_log_chunks x
      where x.file_id in (select id from evidence_files)
    union all
    select 'private.chapter_workplace_issues' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issues x
      where x.id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_members' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issue_members x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_events' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issue_events x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.case_settlements' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_settlements x
      where x.case_id = p_case_id
    union all
    select 'public.casework_information_requests' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_information_requests x
      where x.case_id = p_case_id
    union all
    select 'public.casework_information_request_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_information_request_files x
      where x.case_id = p_case_id
  )
  select pg_catalog.md5(pg_catalog.string_agg(tbl || ':' || part, ',' order by tbl)) from parts
$function$;

-- #15900: the learning period's row.
CREATE OR REPLACE FUNCTION private.learning_casework_stable(p_table text, p_row jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when p_row is null then null
    when p_table = 'casework_reminders' then p_row - array['updated_at', 'last_fired_at']::text[]
      - (case when p_row ->> 'recurrence_anchor_at' is null and p_row ->> 'recurrence_time_zone' is null
           then array['recurrence_anchor_at', 'recurrence_time_zone'] else array[]::text[] end)
    when p_table = 'casework_deadlines' then p_row - array['updated_at', 'reminder_sent_at', 'reminder_disposition', 'time_zone']::text[]
    else p_row - 'updated_at'
  end;
$function$;

-- #16739: the case history's answer.
CREATE OR REPLACE FUNCTION private.casework_history_versions(p_case_id uuid)
 RETURNS TABLE(event_id text, kind text, at timestamp with time zone, actor_user_id uuid, details jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select 'version:' || v.id, 'fields'::text, v.at, v.actor,
    pg_catalog.jsonb_build_object('table', v.record_table, 'op', v.op, 'changes', changes.value)
  from private.casework_record_versions v
  cross join lateral (
    select pg_catalog.jsonb_object_agg(k.key, pg_catalog.jsonb_build_object(
      'old', v.old_row -> k.key, 'new', v.new_row -> k.key)) value
    from (select pg_catalog.jsonb_object_keys(coalesce(v.old_row, '{}'::jsonb) || coalesce(v.new_row, '{}'::jsonb)) key) k
    where (v.old_row -> k.key) is distinct from (v.new_row -> k.key)
      and k.key <> all(array['updated_at','encrypted_content','encryption_version','idempotency_key'])
      -- #16131: words typed beside the case ask who can open it. What happened, when, by whom and with what
      -- status stays in the history; the reason of an access decision stays with who may take one.
      and case
        when v.record_table = 'casework_entity_links' and k.key = any(array['relationship','note'])
          then (select private.case_words_open(p_case_id)) and (coalesce(v.new_row, v.old_row) ->> 'target_case_id' is null
            or private.case_words_open((coalesce(v.new_row, v.old_row) ->> 'target_case_id')::uuid))
        when (v.record_table = 'casework_alerts' and k.key = 'message')
          or (v.record_table = 'casework_alert_acknowledgements' and k.key = 'note')
          or (v.record_table = 'casework_deadline_extensions' and k.key = any(array['reason','decision_note']))
          then (select private.case_words_open(p_case_id))
        when (v.record_table = 'casework_access_grants' and k.key = 'reason')
          or (v.record_table = 'member_cases' and k.key = 'restriction_reason')
          then (select private.case_words_open(p_case_id)) or (select private.casework_may_manage_case_access(p_case_id))
        else true end
      and ((select private.casework_staff_can_access(p_case_id))
        or (v.record_table = 'member_cases' and k.key = 'deadline')
        or (v.record_table = 'casework_deadlines' and k.key = any(array['label','kind','due_at','status']))
        or (v.record_table = 'casework_deadline_extensions' and k.key = any(array['previous_due_at','requested_due_at','status','decided_at'])))
  ) changes
  where v.case_id = p_case_id and private.mfa_satisfied()
    and (select private.casework_can_read(p_case_id)) and changes.value is not null
    and (
      v.record_table = any(array['member_cases','casework_deadlines','casework_deadline_extensions'])
      or ((select private.casework_staff_can_access(p_case_id)) and (
        v.record_table = any(array['casework_strength_analyses','casework_checklists','casework_checklist_items',
          'casework_alerts','casework_alert_acknowledgements'])
        or (v.record_table = any(array['casework_management_entries','casework_management_addenda','casework_retaliation_reports'])
          and private.member_has_chapter_staff_grant(v.chapter_id, array['steward','coordinator','advisor','admin','vp'])
          and (select private.case_words_open(p_case_id)))
        or (v.record_table = any(array['casework_intake_drafts','casework_reminders'])
          and coalesce(v.new_row, v.old_row) ->> 'owner_user_id' = auth.uid()::text
          and (v.record_table <> 'casework_intake_drafts' or (private.member_has_chapter_staff_grant(v.chapter_id, array['steward','coordinator','advisor','admin','vp'])
            and (v.old_row ->> 'member_user_id' is null or private.chapter_staff_member_allowed(v.old_row ->> 'chapter_id', (v.old_row ->> 'member_user_id')::uuid, array['steward','coordinator','advisor','admin','vp']))
            and (v.old_row ->> 'case_id' is null or private.casework_staff_can_access((v.old_row ->> 'case_id')::uuid))
            and (v.new_row ->> 'member_user_id' is null or private.chapter_staff_member_allowed(v.new_row ->> 'chapter_id', (v.new_row ->> 'member_user_id')::uuid, array['steward','coordinator','advisor','admin','vp']))
            and (v.new_row ->> 'case_id' is null or private.casework_staff_can_access((v.new_row ->> 'case_id')::uuid)))))
        or (v.record_table = 'casework_access_grants' and (
          coalesce(v.new_row, v.old_row) ->> 'grantee_user_id' = auth.uid()::text
          or exists (select 1 from public.member_cases c where c.id = p_case_id
            and (c.steward_user_id = auth.uid() or c.coordinator_user_id = auth.uid()
              or private.has_organization_role(c.organization_id, array['advisor','admin','vp'])))))
        or (v.record_table = 'casework_entity_links'
          and (v.old_row ->> 'target_case_id' is null or private.casework_staff_can_access((v.old_row ->> 'target_case_id')::uuid))
          and (v.new_row ->> 'target_case_id' is null or private.casework_staff_can_access((v.new_row ->> 'target_case_id')::uuid)))
      ))
    );
$function$;

-- Owner, grants and comments are unchanged by create or replace. A function the
-- account-lifecycle trigger surface reaches keeps a current receipt; absent
-- receipts stay absent.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in ('private.president_review_counts(uuid,date,text,timestamp with time zone)'::regprocedure,
                 'public.mark_vp_case_reviewed(uuid)'::regprocedure,
                 'public.list_vp_case_reviews()'::regprocedure,
                 'private.demo_seed_case_graph_digest(uuid)'::regprocedure,
                 'private.learning_casework_stable(text,jsonb)'::regprocedure,
                 'public.get_vp_overview()'::regprocedure,
                 'private.casework_history_versions(uuid)'::regprocedure)
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

-- #15900, last because of its table locks.
drop function public.casework_link_cases(uuid, uuid, text, text, uuid);
drop function public.casework_add_management_addendum(uuid, text, uuid);
drop function public.casework_log_management_behavior(uuid, text, text, text, timestamp with time zone, text, text, uuid);
drop function public.casework_create_alert(uuid, text, text, text, timestamp with time zone, uuid);
drop function public.create_my_case_reminder(uuid, text, timestamp with time zone, text, uuid);
drop function public.casework_create_deadline(uuid, text, text, timestamp with time zone, timestamp with time zone, uuid);

-- The case lock first and then the tables, as every case write takes them: the case
-- history below asks for it too, and must not wait for it with the tables in hand.
do $lock$
declare
  give_up timestamptz := pg_catalog.clock_timestamp() + interval '8 seconds';
begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  loop
    begin
      perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
      lock table
        public.casework_alerts,
        public.casework_deadlines,
        public.casework_entity_links,
        public.casework_management_addenda,
        public.casework_management_entries,
        public.casework_reminders
        in access exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then
      if pg_catalog.clock_timestamp() >= give_up then
        raise exception 'the six casework tables stayed busy for 8 seconds; nothing was changed, run the rollback again' using errcode = 'UGLK1';
      end if;
      perform pg_catalog.pg_sleep(0.2);
    end;
  end loop;
end;
$lock$;

-- The learning period undoes several steps on one row through the rows stored here.
-- With the key still in them they would no longer fit the hashes it kept.
update private.casework_record_versions
   set old_row = old_row - 'save_operation_id', new_row = new_row - 'save_operation_id'
 where record_table in ('casework_alerts', 'casework_deadlines', 'casework_entity_links',
     'casework_management_addenda', 'casework_management_entries', 'casework_reminders')
   and (old_row ? 'save_operation_id' or new_row ? 'save_operation_id');

drop index public.casework_reminders_save_operation_uidx;
alter table public.casework_reminders drop column save_operation_id;

drop index public.casework_management_entries_save_operation_uidx;
alter table public.casework_management_entries drop column save_operation_id;

drop index public.casework_management_addenda_save_operation_uidx;
alter table public.casework_management_addenda drop column save_operation_id;

drop index public.casework_entity_links_save_operation_uidx;
alter table public.casework_entity_links drop column save_operation_id;

drop index public.casework_deadlines_save_operation_uidx;
alter table public.casework_deadlines drop column save_operation_id;

drop index public.casework_alerts_save_operation_uidx;
alter table public.casework_alerts drop column save_operation_id;

notify pgrst, 'reload schema';
commit;

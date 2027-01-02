-- DEBT-UNIONGROUND-EVERY-DATABASE-WRITE-SERIALIZED-BEHIND-TWO-GLOBAL-ADVISORY-LOCKS-20261219
-- (#14781), stage 1, slices 2 and 3: two more reads leave the exclusive
-- database-wide gate.
--
-- Each took private.lock_case_graph, the exclusive message-lifecycle gate and
-- the exclusive (509, 700) graph lock, for the rest of its transaction, so
-- every call in every union waited for every other call and every writer.
-- 1. public.preview_dues_assessment_batch (slice 2) writes nothing anywhere in
--    its call closure, but its currency check private.money_currency_require,
--    shared with every money write, asked for the exclusive gate itself; the
--    pg_locks proof in tests/case-graph-shared-reads-slices-2-3-db.test.js
--    found it (40001: a shared reader cannot upgrade). The preview takes
--    private.lock_case_graph_read() in place of private.lock_case_graph(...),
--    and money_currency_require takes the exclusive gate only when its caller
--    is not already admitted on the shared one, as slice 1 did for
--    private.workload_calendar. Every money write still enters exclusive
--    first, and the shared organization-currency lock is unchanged.
-- 2. public.get_workload_stats (slice 3) freezes completed quarters into
--    private.workload_report_periods through private.workload_calendar, the
--    shape slice 1 (20261218254000) moved for the Steward desk's weekly read.
--    It takes private.lock_case_graph_read(). Slice 1 already made
--    workload_calendar keep an admitted caller on the shared gate and
--    exempted an admitted reader's INSERT on workload_report_periods in both
--    gate triggers, so neither changes here. workload_calendar's comment still
--    names only the steward read; its behaviour covers any admitted caller.
--
-- Every other byte of the three bodies is the latest definition on Main, and
-- the migration refuses to apply if any predecessor has changed.
-- Rollback: supabase/rollback/20261218269000_quarterly_workload_and_dues_preview_reads_shared_case_graph_admission.sql
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare
  previous record;
begin
  for previous in select * from (values
    ('private.money_currency_require(uuid,text)', '8ef74951265940ad3d4000f154938012'),
    ('public.preview_dues_assessment_batch(text,text,text,text,integer,date,text,text)', 'd45b3d66da79c476fcb68a87624055e5'),
    ('public.get_workload_stats()', '3b357009fe398601bb6fcb381671890d')
  ) as checked(signature, hash) loop
    if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
          from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(previous.signature))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

CREATE OR REPLACE FUNCTION private.money_currency_require(p_organization uuid, p_currency text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_expected text;
begin
  -- #14781: a read admitted on the shared gate (the dues preview) keeps it;
  -- every money write takes the exclusive gate as before.
  if not private.lifecycle_read_admitted() then
    perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  end if;
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('organization-currency:' || p_organization::text, 0));
  v_expected := private.organization_currency(p_organization);
  if pg_catalog.upper(coalesce(nullif(pg_catalog.btrim(p_currency), ''), 'USD')) is distinct from v_expected then
    raise exception 'money currency mismatch' using errcode = '22023';
  end if;
  return private.currency_minor_digits(v_expected);
end;
$function$;

CREATE OR REPLACE FUNCTION public.preview_dues_assessment_batch(p_title text, p_description text, p_scope_kind text, p_chapter_id text, p_amount_cents integer, p_due_on date, p_selected_hat text, p_currency text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();

declare
  org uuid := private.dues_require_financial_hat(p_selected_hat);
  normalized_title text := nullif(pg_catalog.btrim(pg_catalog.normalize(p_title)), '');
  normalized_description text := nullif(pg_catalog.btrim(pg_catalog.normalize(coalesce(p_description, ''))), '');
  eligible_count integer;
  fingerprint text;
begin
  if normalized_title is null or pg_catalog.char_length(normalized_title) > 160
     or (normalized_description is not null and pg_catalog.char_length(normalized_description) > 4000)
     or p_scope_kind not in ('organization', 'chapter')
     or p_amount_cents is null or p_amount_cents <= 0
     or p_due_on is null then
    raise exception 'invalid dues assessment preview' using errcode = '22023';
  end if;
  -- #11327: the amount was parsed in this currency.
  perform private.money_currency_require(org, p_currency);
  if (p_scope_kind = 'organization' and p_chapter_id is not null)
     or (p_scope_kind = 'chapter' and not exists (
       select 1 from public.chapters chapter
       where chapter.organization_id = org and chapter.id = p_chapter_id
     )) then
    raise exception 'dues chapter scope invalid' using errcode = '22023';
  end if;
  if exists (
    select 1
    from public.organization_memberships membership
    where membership.organization_id = org
      and membership.status = 'active'
      and not exists (
        select 1 from public.dues_member_subjects subject
        where subject.organization_id = membership.organization_id
          and subject.user_id = membership.user_id
      )
  ) then
    raise exception 'dues subject provisioning incomplete' using errcode = '55000';
  end if;
  select count(*) into eligible_count
  from public.dues_member_subjects subject
  join public.organization_memberships membership
    on membership.organization_id = subject.organization_id
   and membership.user_id = subject.user_id
   and membership.status = 'active'
  where subject.organization_id = org
    and (
      p_scope_kind = 'organization'
      or exists (
        select 1
        from public.member_chapter_memberships chapter_membership
        join public.chapters chapter
          on chapter.id = chapter_membership.chapter_id
         and chapter.organization_id = subject.organization_id
        where chapter_membership.user_id = membership.user_id
          and chapter_membership.status = 'active'
          and chapter_membership.chapter_id = p_chapter_id
      )
    );
  -- #9495: the preview names the currency its fingerprint carries, read under
  -- the shared currency lock so the two agree; a client whose form parsed the
  -- amount in another currency refuses the preview.
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('organization-currency:' || org::text, 0));
  fingerprint := private.dues_fingerprint(
    org, normalized_title, normalized_description, p_scope_kind, p_chapter_id, p_amount_cents, p_due_on
  );
  return pg_catalog.jsonb_build_object(
    'eligibleCount', eligible_count,
    'excludedCount', 0,
    'totalCents', eligible_count * p_amount_cents,
    'fingerprint', fingerprint,
    'currency', private.organization_currency(org)
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_workload_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  frozen jsonb;
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  loc_now timestamp := (pg_catalog.now() at time zone 'America/New_York'); -- fixed-zone: original ownerless and gated quarter label
  q_start_local timestamp := pg_catalog.date_trunc('quarter', loc_now) - interval '3 months';
  q_end_local timestamp := pg_catalog.date_trunc('quarter', loc_now);
  q_start timestamptz := q_start_local at time zone 'America/New_York'; -- fixed-zone: original ownerless and gated quarter label
  q_end timestamptz := q_end_local at time zone 'America/New_York'; -- fixed-zone: original ownerless and gated quarter label
  period_label text := pg_catalog.date_part('year', q_start_local)::int::text
    || '-Q' || pg_catalog.date_part('quarter', q_start_local)::int::text;
  n_sub integer;
  k constant integer := 25;
  cats jsonb;
  tiles jsonb;
  band text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- Quarterly "give to view": a locked member gets no workload statistics.
  if private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object(
      'enoughData', false, 'reason', 'quarterly_survey_gate', 'locked', true,
      'minSubmitters', k, 'period', period_label, 'generatedAt', pg_catalog.now());
  end if;
  if caller_chapter is null then
    return pg_catalog.jsonb_build_object(
      'enoughData', false, 'reason', 'chapter_unavailable',
      'minSubmitters', k, 'period', period_label, 'generatedAt', pg_catalog.now());
  end if;
  if private.chapter_belongs_to_platform(caller_chapter) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  frozen := private.workload_calendar(caller_chapter, 'quarter', null);
  if frozen is not null then return frozen; end if;

  -- The original calculation remains for ownerless chapters.
  select pg_catalog.count(*) into n_sub from (
    select distinct on (w.user_id) w.id
    from public.member_workload_logs w
    join public.member_profiles p on p.id = w.user_id
    where p.chapter_id = caller_chapter
      and pg_catalog.num_nulls(w.priority, w.pending, w.unread_docs, w.todos, w.referrals, w.ce_activities, w.assistance_requests, w.aged_cases) < 8
      and (w.employment is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'employment' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.ot_hours is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'otHours' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.workload_configuration is null or w.workload_configuration ->> 'organizationId' = (select c.organization_id::text from public.chapters c where c.id = caller_chapter))
      and w.created_at >= q_start and w.created_at < q_end
    order by w.user_id, w.created_at desc
  ) s;

  if n_sub < k then
    return pg_catalog.jsonb_build_object(
      'enoughData', false, 'reason', 'anonymity_floor',
      'minSubmitters', k, 'period', period_label, 'generatedAt', pg_catalog.now());
  end if;
  band := case when n_sub >= 100 then '100+' when n_sub >= 50 then '50-99' else '25-49' end;

  with latest as (
    select distinct on (w.user_id)
      w.priority, w.pending, w.unread_docs, w.todos, w.referrals,
      w.ce_activities, w.assistance_requests, w.aged_cases,
      w.employment, case when w.ot_hours is not null then least(w.ot_hours, 40) end as ot_hours
    from public.member_workload_logs w
    join public.member_profiles p on p.id = w.user_id
    where p.chapter_id = caller_chapter
      and pg_catalog.num_nulls(w.priority, w.pending, w.unread_docs, w.todos, w.referrals, w.ce_activities, w.assistance_requests, w.aged_cases) < 8
      and (w.employment is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'employment' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.ot_hours is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'otHours' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.workload_configuration is null or w.workload_configuration ->> 'organizationId' = (select c.organization_id::text from public.chapters c where c.id = caller_chapter))
      and w.created_at >= q_start and w.created_at < q_end
    order by w.user_id, w.created_at desc
  ), values_by_key as (
    select v.key, v.ord, least(v.value, 150)::numeric as value
    from latest l
    cross join lateral (values
      ('priority', 1, l.priority), ('pending', 2, l.pending),
      ('unread_docs', 3, l.unread_docs), ('todos', 4, l.todos),
      ('referrals', 5, l.referrals), ('ce_activities', 6, l.ce_activities),
      ('assistance_requests', 7, l.assistance_requests), ('aged_cases', 8, l.aged_cases)
    ) v(key, ord, value)
    where v.value is not null
  ), metrics as (
    select key, ord,
      pg_catalog.round(pg_catalog.avg(value)) as avg,
      pg_catalog.percentile_disc(0.5) within group (order by value) as median,
      pg_catalog.percentile_disc(0.9) within group (order by value) as p90
    from values_by_key group by key, ord
    having pg_catalog.count(*) >= k
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'key', key, 'avg', avg, 'median', median, 'p90', p90) order by ord), '[]'::jsonb)
  into cats from metrics;

  with latest as (
    select distinct on (w.user_id) w.employment, case when w.ot_hours is not null then least(w.ot_hours, 40) end as ot_hours
    from public.member_workload_logs w
    join public.member_profiles p on p.id = w.user_id
    where p.chapter_id = caller_chapter
      and pg_catalog.num_nulls(w.priority, w.pending, w.unread_docs, w.todos, w.referrals, w.ce_activities, w.assistance_requests, w.aged_cases) < 8
      and (w.employment is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'employment' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.ot_hours is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'otHours' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.workload_configuration is null or w.workload_configuration ->> 'organizationId' = (select c.organization_id::text from public.chapters c where c.id = caller_chapter))
      and w.created_at >= q_start and w.created_at < q_end
    order by w.user_id, w.created_at desc
  )
  select pg_catalog.jsonb_build_object(
    'pctFullTime', case when pg_catalog.count(employment) >= k then pg_catalog.round(100.0 * pg_catalog.avg((employment = 'full_time')::int) / 10.0) * 10 end,
    'pctPartTime', case when pg_catalog.count(employment) >= k then pg_catalog.round(100.0 * pg_catalog.avg((employment = 'part_time')::int) / 10.0) * 10 end,
    'avgOtHours', case when pg_catalog.count(ot_hours) >= k then pg_catalog.round(pg_catalog.avg(ot_hours)::numeric, 1) end)
  into tiles from latest;

  return pg_catalog.jsonb_build_object(
    'enoughData', true, 'period', period_label, 'generatedAt', pg_catalog.now(),
    'submittersBand', band, 'categories', cats, 'tiles', tiles);
end;
end;
$function$;

-- Keep the account-lifecycle review current for the replaced functions.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'private.money_currency_require(uuid,text)'::regprocedure,
     'public.preview_dues_assessment_batch(text,text,text,text,integer,date,text,text)'::regprocedure,
     'public.get_workload_stats()'::regprocedure
   )
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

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

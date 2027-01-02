-- #9498: store the dated period of a supported safety retaliation route.
-- Existing case dates stay as filed. A new flag without a sourced route has
-- no safety date, and the reader still shows the steward referral.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare
  predecessor record;
begin
  for predecessor in select * from (values
    ('public.casework_flag_retaliation_incident(uuid,date,text,text)'::regprocedure, 'bceca3308e3cdba0f7961f3fb437b55a'),
    ('public.get_my_case_ulp_summary()'::regprocedure, '4299c2c9a092d711329eeebc90d8bb2a'),
    ('private.casework_safety_retaliation_route(uuid)'::regprocedure, '94c22c00dd0ed85270e00c075fd78f13')
  ) as pinned(routine, source_md5)
  loop
    if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid = predecessor.routine)
        is distinct from predecessor.source_md5 then
      raise exception 'unreviewed safety filing predecessor: %', predecessor.routine using errcode = '55000';
    end if;
  end loop;
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(oid)) from pg_catalog.pg_constraint
      where conrelid = 'public.casework_retaliation_flags'::regclass
        and conname = 'casework_retaliation_flags_safety_deadline_shape')
      is distinct from 'ff97769f51b82168094da9853eeb1551' then
    raise exception 'unreviewed safety deadline constraint predecessor' using errcode = '55000';
  end if;
end;
$predecessors$;

create table private.reference_safety_retaliation_periods (
  filing_route text primary key check (filing_route ~ '^[a-z][a-z0-9_]+$' and filing_route <> 'unknown'),
  period_days integer not null check (period_days between 1 and 3660),
  citation text not null check (pg_catalog.btrim(citation) <> ''),
  provenance pg_catalog.jsonb not null,
  constraint reference_safety_retaliation_periods_provenance_complete check (
    jsonb_typeof(provenance) = 'object'
    and coalesce(provenance ->> 'provenance_id', '') ~ '^prov-[0-9a-f]{64}$'
    and pg_catalog.btrim(coalesce(provenance -> 'source' ->> 'url', '')) ~ '^https?://'
    and pg_catalog.btrim(coalesce(provenance -> 'source' ->> 'publisher', '')) <> ''
    and pg_catalog.btrim(coalesce(provenance ->> 'retrieved_at', '')) <> ''
    and coalesce(provenance ->> 'content_sha256', '') ~ '^[0-9a-f]{64}$'
    and pg_catalog.btrim(coalesce(provenance -> 'capture' ->> 'method', '')) <> ''
    and pg_catalog.btrim(coalesce(provenance ->> 'as_of', '')) <> ''
    and pg_catalog.btrim(coalesce(provenance -> 'review' ->> 'status', '')) <> ''
  )
);
alter table private.reference_safety_retaliation_periods enable row level security;
revoke all on table private.reference_safety_retaliation_periods from public, anon, authenticated, service_role;
comment on table private.reference_safety_retaliation_periods is
  'Reviewed calendar-day filing periods for safety retaliation routes. No client writes, no fallback row, and edits apply only to new flags.';

-- Periods and citations match dls-whistleblower and osha-whistleblower in
-- data/reference/labor-rights/agencies.json. No additional law is asserted here.
insert into private.reference_safety_retaliation_periods (filing_route, period_days, citation, provenance)
values
  ('ma_dls', 30, '454 CMR 25.07; 29 CFR 1977.15(d)',
    '{"provenance_id":"prov-42e314bb73faf1a3fffa7a2be468c77779ae21445646e900412242d39858bf10","source":{"url":"https://www.mass.gov/info-details/public-sector-whistleblower-protection","publisher":"Massachusetts Department of Labor Standards","title":"Public sector whistleblower protection","document_date":null},"retrieved_at":"2026-10-12T08:01:16.000Z","content_sha256":"572633b36d7d78e1302723f5e87c9fbebc372687ed8a3cac6a1d81ef19762ad9","capture":{"method":"firecrawl"},"extraction":{"method":"model","extractor":"claude-opus-5-5; quote checked by library build@1","quote_binding":"exact-substring"},"as_of":"2026-10-12","derived_from":["prov-593a2db46c195ee0223fa927c3e4729e5659da259f8609cf68efd1d33dd35d41"],"review":{"status":"reviewed","reviewed_at":"2026-10-12T08:16:57Z","reviewer_role":"lane","note":"Period and trigger confirmed on DLS''s public-sector whistleblower page; the how-to page (lr-dls-file-whistleblower-complaint) agrees: ''You have 30 days to file a complaint after your employer takes retaliatory action against you.'' Source corrected: the library''s cited WSHP main page (fresh lr-sub-04-dls-wshp-main) does not state the period. Neither page cites a statute or states extension grounds. Lane RF, Oct 22 2026, record CONTENT-UNIONGROUND-RIGHTS-LIBRARY-OSHA-SAFETY-ENTRIES-20261022: pinpoint added: 454 CMR 25.07(2) sends DLS complaints through 29 CFR Part 1977 (30 days, 1977.15(d))."},"reuse":{"basis":"public-record","note":"Government agency page; republished as cleaned excerpts with a link to the source."}}'::pg_catalog.jsonb),
  ('osha_11c', 30, '29 U.S.C. 660(c)(2); 29 CFR 1977.15(d)',
    '{"provenance_id":"prov-37ffa063dc9a2220eadab557fbd62f77fb6481d0f426b7d3facd8cd22752bc2d","source":{"url":"https://www.law.cornell.edu/uscode/text/29/660","publisher":"Legal Information Institute, Cornell Law School","title":"29 U.S. Code § 660 - Judicial review","document_date":null},"retrieved_at":"2026-10-22T07:37:36.000Z","content_sha256":"50e3bfbd34205fd200228b5f67a6bfa56669b73ab35609d0ae3f663c7103df10","capture":{"method":"http-get"},"extraction":{"method":"model","extractor":"claude-opus-5-5; quote checked by library build@1","quote_binding":"exact-substring"},"as_of":"2026-10-22","derived_from":["prov-a25dfff835d72296e82cb0cfb9693ff21389d3e84c92089b01f4e77670544934"],"review":{"status":"reviewed","reviewed_at":"2026-10-22T07:37:36Z","reviewer_role":"lane","note":"Lane RF, Oct 22 2026, record CONTENT-UNIONGROUND-RIGHTS-LIBRARY-OSHA-SAFETY-ENTRIES-20261022: the osha.gov ''30-180 days'' line describes OSHA''s 25 whistleblower statutes; a safety-retaliation case is OSH Act 11(c), 30 days from the violation (29 U.S.C. 660(c)(2)). No-tolling rule bound in the unsafe-workplace scenario to 29 CFR 1977.15(d)(3). Round 1 repair on #5756 (Oct 22 2026): trigger is notice of the action, per OSHA''s 11(c) fact sheet (OSHA 3812), bound in the unsafe-workplace scenario."},"reuse":{"basis":"public-record","note":"Government agency page; republished as cleaned excerpts with a link to the source."}}'::pg_catalog.jsonb);

-- Keep previously stamped dates exactly as they are. The flag RPC is the
-- writer of new safety dates; this check still forbids dates on other flags.
alter table public.casework_retaliation_flags
  drop constraint casework_retaliation_flags_safety_deadline_shape,
  add constraint casework_retaliation_flags_safety_deadline_shape
    check (safety_deadline is null or (
      protected_activity_category is not distinct from 'safety_health'
      and (safety_deadline - incident_on) between 1 and 3660
    )) not valid;
alter table public.casework_retaliation_flags
  validate constraint casework_retaliation_flags_safety_deadline_shape;
comment on column public.casework_retaliation_flags.safety_deadline is
  'Safety filing date stamped at creation from its sourced route and incident date. Null if no applicable rule is available.';

CREATE OR REPLACE FUNCTION public.casework_flag_retaliation_incident(p_case_id uuid, p_incident_on date, p_note text DEFAULT NULL::text, p_protected_activity_category text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_case public.member_cases%rowtype;
  v_flag public.casework_retaliation_flags%rowtype;
  v_note text;
  v_category text;
  v_safety_period_days integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  if p_case_id is null or not private.casework_staff_can_access(p_case_id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  select * into strict v_case from public.member_cases where id = p_case_id for update;
  if not private.organization_feature_enabled(v_case.organization_id, 'features.casework.ulp_deadline') then
    raise exception 'ulp deadline tracking is turned off' using errcode = '55000';
  end if;
  v_note := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  v_category := nullif(pg_catalog.btrim(coalesce(p_protected_activity_category, '')), '');
  if p_incident_on is null
     or p_incident_on > (select private.eastern_day()) -- fixed-zone: existing #8868 incident bounds, unchanged in this period migration.
     or p_incident_on < (select private.eastern_day()) - 3650 -- fixed-zone: existing #8868 lookback, unchanged in this period migration.
     or (v_note is not null and pg_catalog.char_length(v_note) not between 3 and 1000)
     or (v_category is not null and v_category not in ('safety_health', 'other')) then
    raise exception 'invalid retaliation incident' using errcode = '22023';
  end if;
  select * into v_flag from public.casework_retaliation_flags f
  where f.case_id = v_case.id and f.source = 'staff' and f.incident_on = p_incident_on
    and f.protected_activity_category is not distinct from v_category
    and f.status in ('open', 'confirmed')
  order by f.created_at limit 1;
  if found then
    return private.casework_retaliation_flag_json(v_flag, true);
  end if;
  if v_category = 'safety_health' then
    select r.period_days into v_safety_period_days
    from private.reference_safety_retaliation_periods r
    where r.filing_route = private.casework_safety_retaliation_route(v_case.organization_id);
  end if;
  insert into public.casework_retaliation_flags
    (case_id, organization_id, chapter_id, source, incident_on, ulp_window_days, note, created_by,
     protected_activity_category, safety_deadline)
  values (v_case.id, v_case.organization_id, v_case.chapter_id, 'staff', p_incident_on,
    private.organization_limit(v_case.organization_id, 'limits.casework.ulp_window_days'),
    v_note, (select auth.uid()),
    v_category, p_incident_on + v_safety_period_days)
  returning * into v_flag;
  insert into public.casework_audit_events
    (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
    'pattern_detected', 'retaliation_flag', v_flag.id,
    pg_catalog.jsonb_build_object('source', 'staff', 'ulpWindowDays', v_flag.ulp_window_days)
      || case when v_category is not null
        then pg_catalog.jsonb_build_object('protectedActivityCategory', v_category)
        else '{}'::jsonb end);
  return private.casework_retaliation_flag_json(v_flag, true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_case_ulp_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'caseId', s.case_id,
      'ulpDeadline', case when s.enabled then s.ulp_deadline end,
      'retaliationFlagged', true,
      'stewardNotified', s.steward_notified,
      'ulpWarningDays', s.warning_days,
      'ulpCriticalDays', s.critical_days,
      'ulpSource', case when s.enabled then (
        select r.provenance
        from (
          select d.ulp_window_basis
          from public.casework_retaliation_flags d
          where d.case_id = s.case_id and d.status in ('open', 'confirmed')
            and d.ulp_deadline = s.ulp_deadline
          order by d.created_at, d.id
          limit 1
        ) b
        join private.reference_ulp_limitation_periods r
          on b.ulp_window_basis = 'jurisdiction:' || r.jurisdiction) end)
      || case when s.enabled and s.safety_flagged
        then pg_catalog.jsonb_build_object(
          'safetyDeadline', s.safety_deadline,
          'safetyRoute', case when s.safety_deadline is null then 'unknown'
            else private.casework_safety_retaliation_route(s.organization_id) end)
        else '{}'::jsonb end
      order by s.ulp_deadline, s.case_id)
    from (
      select c.id as case_id,
        c.organization_id,
        private.organization_feature_enabled(c.organization_id, 'features.casework.ulp_deadline') as enabled,
        coalesce(
          min(f.ulp_deadline) filter (where f.ulp_deadline >= (select private.eastern_day())), -- fixed-zone: existing #8868 ULP summary ranking.
          max(f.ulp_deadline)) as ulp_deadline,
        coalesce(
          min(f.safety_deadline) filter (where f.safety_deadline >= (select private.eastern_day())), -- fixed-zone: existing #8868 safety summary ranking.
          max(f.safety_deadline)) as safety_deadline,
        bool_or(f.protected_activity_category = 'safety_health') as safety_flagged,
        bool_or(f.staff_notified_at is not null) as steward_notified,
        t.warning_days,
        t.critical_days
      from public.member_cases c
      join public.casework_retaliation_flags f on f.case_id = c.id and f.status in ('open', 'confirmed')
      cross join lateral private.casework_ulp_thresholds(c.organization_id) t
      where c.user_id = caller and c.learning_undone_at is null
      group by c.id, c.organization_id, t.warning_days, t.critical_days
    ) s
  ), '[]'::jsonb);
end;

end;
$function$;

comment on function public.casework_flag_retaliation_incident(uuid,date,text,text) is
  'Staff flags an incident under the existing case access and two-step checks. For a safety flag, stores a date only when its filing route has a sourced period.';

commit;

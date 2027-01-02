-- Keep resolved-case history outside the staff dashboard after all filing
-- dates pass. A grievance ending does not end a separate filing window.
begin;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.casework_list_ulp_deadlines(integer)'::regprocedure))
      is distinct from '0f8b4737714dfbe5462cdbd7963cb95f' then
    raise exception 'unreviewed predecessor: public.casework_list_ulp_deadlines' using errcode = '55000';
  end if;
end;
$preflight$;

CREATE OR REPLACE FUNCTION public.casework_list_ulp_deadlines(p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_require_selected_organization();
  filing_day date;
begin
  perform private.casework_require_mfa();
  -- fixed-zone: ULP and safety filing windows are read on the Eastern day (#8568).
  filing_day := private.eastern_day();
  return coalesce((
    select pg_catalog.jsonb_agg(row_data order by deadline, flag_id)
    from (
      select case when f.safety_deadline >= filing_day and f.safety_deadline < f.ulp_deadline
          then f.safety_deadline else f.ulp_deadline end as deadline,
        f.id as flag_id,
        pg_catalog.jsonb_build_object(
          'flagId', f.id,
          'caseId', c.id,
          'reference', c.reference,
          'title', private.case_row_title(c.id),
          'topicShown', private.case_row_topic_shown(c.id),
          'caseType', c.case_type,
          'step', c.step,
          'source', f.source,
          'status', f.status,
          'incidentOn', f.incident_on,
          'ulpDeadline', f.ulp_deadline,
          'daysLeft', f.ulp_deadline - filing_day,
          'warningDays', t.warning_days,
          'criticalDays', t.critical_days,
          'protectedActivityCategory', f.protected_activity_category,
          'safetyDeadline', f.safety_deadline,
          'safetyRoute', private.casework_safety_retaliation_route(f.organization_id)) as row_data
      from public.casework_retaliation_flags f
      join public.member_cases c on c.id = f.case_id
      cross join lateral private.casework_ulp_thresholds(f.organization_id) t
      where f.status in ('open', 'confirmed')
        and (c.status <> 'resolved'
          or greatest(f.ulp_deadline, f.safety_deadline) >= filing_day)
        and f.organization_id = org
        and private.casework_staff_can_read(f.case_id)
        and private.organization_feature_enabled(f.organization_id, 'features.casework.ulp_deadline')
      order by case when f.safety_deadline >= filing_day and f.safety_deadline < f.ulp_deadline
          then f.safety_deadline else f.ulp_deadline end, f.id
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) rows
  ), '[]'::jsonb);
end;
$function$;

insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function' and schema_name = 'public'
  and pg_catalog.split_part(object_name, '(', 1) = 'casework_list_ulp_deadlines'
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;

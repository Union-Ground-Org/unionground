-- Digital action goal small group floor.
begin;
set local lock_timeout = '5s';
do $predecessor$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'public.get_digital_action_goal_breakdown(uuid)'::regprocedure)
      is distinct from '4987a31c7cdad6a51115a9339af1770f' then
    raise exception 'unreviewed get_digital_action_goal_breakdown predecessor' using errcode = '55000';
  end if;
end;
$predecessor$;

create or replace function public.get_digital_action_goal_breakdown(p_action_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.member_pin_require_full_session();

declare
  org uuid := private.mi1_require_selected_organization();
  action_row public.digital_actions%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['admin']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- The platform's own organization keeps participation private, as the
  -- collective-action reader and the participant export do.
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  select * into action_row
  from public.digital_actions a
  where a.id = p_action_id and a.organization_id = org;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  return (
    with participants as materialized (
      select
        case when detail.details_visibility = 'admins' then nullif(pg_catalog.btrim(detail.shift), '') end as shift,
        case when detail.details_visibility = 'admins' then nullif(pg_catalog.btrim(detail.classification), '') end as classification
      from public.digital_action_participants participant
      -- Only a current member's shared details: a former member's later
      -- profile changes never reach this organization. They still count in the
      -- total, as not shared.
      left join public.member_profile_details detail on detail.user_id = participant.user_id
        and exists (
          select 1 from public.organization_memberships membership
          where membership.user_id = participant.user_id
            and membership.organization_id = org
            and membership.status = 'active'
        )
        and exists (
          select 1 from public.member_chapter_memberships chapter_membership
          join public.chapters chapter on chapter.id = chapter_membership.chapter_id and chapter.organization_id = org
          where chapter_membership.user_id = participant.user_id
            and chapter_membership.status = 'active'
        )
      where participant.organization_id = org
        and participant.action_id = action_row.id
    ), shift_groups as materialized (
      select p.shift as label, pg_catalog.count(*)::integer as n
      from participants p group by p.shift
    ), classification_groups as materialized (
      select p.classification as label, pg_catalog.count(*)::integer as n
      from participants p group by p.classification
    )
    select pg_catalog.jsonb_build_object(
      'actionId', action_row.id,
      'title', action_row.title,
      'targetCount', action_row.target_count,
      'participantCount', (select pg_catalog.count(*)::integer from participants),
      'byShift', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'label', grouped.label,
          'count', case when privacy.suppressed then null else grouped.n end,
          'suppressed', privacy.suppressed
        ) order by grouped.label is null, grouped.label)
        from (
          select g.label, g.n from shift_groups g
          order by g.label is null, g.label
          limit 50
        ) grouped
        cross join (select pg_catalog.bool_or(g.n < 25) as suppressed from shift_groups g) privacy
      ), '[]'::jsonb),
      'byClassification', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'label', grouped.label,
          'count', case when privacy.suppressed then null else grouped.n end,
          'suppressed', privacy.suppressed
        ) order by grouped.label is null, grouped.label)
        from (
          select g.label, g.n from classification_groups g
          order by g.label is null, g.label
          limit 50
        ) grouped
        cross join (select pg_catalog.bool_or(g.n < 25) as suppressed from classification_groups g) privacy
      ), '[]'::jsonb)
    )
  );
end;
end;
$function$;

revoke all on function public.get_digital_action_goal_breakdown(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_digital_action_goal_breakdown(uuid) to authenticated;

comment on function public.get_digital_action_goal_breakdown(uuid) is
  'organization-admin-only goal breakdown; counts in a dimension are withheld when any group has fewer than 25 participants, including groups beyond the 50-row display limit. Group labels remain; ordering never ranks hidden counts. The exact joined total is the named exception. Existing profile-sharing, active-membership, tenant and MFA restrictions are unchanged.';

notify pgrst, 'reload schema';
commit;

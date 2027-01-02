-- #10251: bounded history for the Admin Rewards queue. The no-argument
-- reader keeps its existing result and grants for older callers.
begin;

set local lock_timeout = '5s';

create function public.get_admin_reward_queue(p_offset integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_member_organization();
  caller_chapter text := private.current_member_chapter();
  org_admin boolean := private.has_organization_role(caller_org, array['admin']);
begin
  if caller is null or caller_org is null or not private.mfa_satisfied()
     or not (
       org_admin
       or private.member_has_chapter_role(caller_chapter, array['admin'])
     ) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'reward queue offset must be nonnegative' using errcode = '22023';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', g.id,
      'memberName', coalesce(p.full_name, 'Member'),
      'itemKey', g.item_key,
      'labelEn', it.label_en,
      'labelEs', it.label_es,
      'fulfillment', it.fulfillment,
      'status', g.status,
      'source', g.source,
      'reason', g.reason,
      'note', g.note,
      'createdAt', g.created_at,
      'shippingAddress', g.shipping_address,
      'shippingCarrier', g.shipping_carrier,
      'trackingNumber', g.tracking_number,
      'shippedAt', g.shipped_at,
      'deliveredAt', g.delivered_at
    ) order by g.created_at desc, g.id)
    from (
      select scoped.*
      from public.member_reward_grants scoped
      where scoped.organization_id = caller_org
        and (
          org_admin
          or exists (
            select 1
            from public.member_chapter_memberships cm
            where cm.user_id = scoped.user_id
              and cm.chapter_id = caller_chapter
              and cm.status = 'active'
          )
        )
      order by scoped.created_at desc, scoped.id
      limit 200 offset p_offset
    ) g
    join public.member_reward_items it on it.key = g.item_key
    left join public.member_profiles p on p.id = g.user_id
  ), '[]'::jsonb);
end;
$function$;

revoke all on function public.get_admin_reward_queue(integer) from public, anon, authenticated, service_role;
grant execute on function public.get_admin_reward_queue(integer) to authenticated;
notify pgrst, 'reload schema';

commit;

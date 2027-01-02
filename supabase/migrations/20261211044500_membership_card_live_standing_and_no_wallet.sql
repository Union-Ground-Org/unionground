-- Membership card live standing and no wallet.
begin;

create function public.read_membership_card_live_standing(
  p_user_id uuid,
  p_organization_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  organization_name text;
  member_subject uuid;
  overdue_cents bigint;
  assessed boolean;
  provider_state text;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'server verifier required' using errcode = '42501';
  end if;
  if p_user_id is null or p_organization_id is null then
    raise exception 'invalid membership card binding' using errcode = '22023';
  end if;

  -- An active member of an active organization, with an active chapter
  -- membership in it: the joins of private.current_member_organization().
  select o.name into organization_name
  from public.member_profiles p
  join public.chapters c on c.id = p.chapter_id
  join public.organizations o
    on o.id = c.organization_id
   and o.status = 'active'
  join public.member_chapter_memberships cm
    on cm.user_id = p.id
   and cm.chapter_id = c.id
   and cm.status = 'active'
  join public.organization_memberships om
    on om.organization_id = c.organization_id
   and om.user_id = p.id
   and om.status = 'active'
  where p.id = p_user_id
    and c.organization_id = p_organization_id;
  if not found then
    return pg_catalog.jsonb_build_object('member', false);
  end if;

  select subject.id into member_subject
  from public.dues_member_subjects subject
  where subject.organization_id = p_organization_id
    and subject.user_id = p_user_id;
  if member_subject is null then
    -- No dues subject: the issuer's 55000 case, which signs "none".
    return pg_catalog.jsonb_build_object(
      'member', true, 'organizationName', organization_name, 'standing', 'none');
  end if;

  with calculated as (
    select obligation.issued_cents, obligation.due_on, obligation.time_zone,
      coalesce((
        select sum(case event.event_kind
          when 'payment' then event.amount_cents
          when 'waiver' then event.amount_cents
          when 'credit_adjustment' then event.amount_cents
          when 'debit_adjustment' then -event.amount_cents
          else 0 end)
        from public.dues_ledger_events event
        where event.organization_id = obligation.organization_id
          and event.obligation_id = obligation.id
      ), 0) as settled_cents
    from public.dues_obligations obligation
    where obligation.organization_id = p_organization_id
      and obligation.member_subject_id = member_subject
  )
  select
    coalesce(sum(greatest(issued_cents - settled_cents, 0))
      filter (where due_on < private.local_day(time_zone)), 0),
    pg_catalog.count(*) > 0
  into overdue_cents, assessed
  from calculated;

  provider_state := private.dues_provider_projection(p_organization_id) ->> 'state';

  return pg_catalog.jsonb_build_object(
    'member', true,
    'organizationName', organization_name,
    'standing', case
      when overdue_cents > 0 then 'not-current'
      when assessed or provider_state is distinct from 'unset' then 'current'
      else 'none'
    end
  );
end;
$function$;

revoke all on function public.read_membership_card_live_standing(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.read_membership_card_live_standing(uuid, uuid)
  to service_role;

comment on function public.read_membership_card_live_standing(uuid, uuid) is
  'Service-only: the server membership-card verifier reads, at the moment of a scan, whether the signed member is still an active member of the signed organization, that organization''s name, and the card''s dues standing bucket (none, current or not-current). #12909.';

-- The Google Wallet pass is retired with its button (owner, Dec 7, 2026).
drop function public.get_my_membership_wallet_pass();

delete from public.organization_setting_values
where setting_key = 'features.integrations.google_wallet_pass';
delete from public.platform_setting_definitions
where key = 'features.integrations.google_wallet_pass';

notify pgrst, 'reload schema';

commit;

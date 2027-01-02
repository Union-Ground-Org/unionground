-- Ledger 1216: distinguish a stale restore from a permission refusal.
-- Based on pg_get_functiondef from the disposable Main-applied catalog at
-- 8d5df12e2b66ba4cf0479b080ce000901c80753b (body md5 df7789b3444d812d92184a1c93681c1d).
-- Preserve the PIN/MFA/chapter checks, row lock, draft/unpublished state and
-- grade-conflict behavior. No state detail is returned outside that scope.

begin;

CREATE OR REPLACE FUNCTION public.restore_civic_item(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  target_org text;
  target_official text;
  target_cycle text;
  target_archived_at timestamptz;
begin
  perform private.member_pin_require_full_session();
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  if p_kind = 'campaign' then
    select c.org_id, c.archived_at into target_org, target_archived_at
    from public.civic_campaigns c
    where c.id = p_id
    for update;
  elsif p_kind = 'rating' then
    select r.org_id, r.official_key, r.cycle, r.archived_at into target_org, target_official, target_cycle, target_archived_at
    from public.civic_official_ratings r
    where r.id = p_id
    for update;
  else
    raise exception 'unknown civic archive kind' using errcode = '22023';
  end if;
  if target_org is null or not coalesce(public.civic_is_org_officer(target_org), false) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  -- Only an authorized chapter officer may learn that a known row is current.
  -- Missing rows and callers outside that scope keep the same flat refusal.
  if target_archived_at is null then
    raise exception 'civic_item_not_archived: this item is no longer archived'
      using errcode = 'P0002', detail = 'civic_item_not_archived';
  end if;
  if p_kind = 'campaign' then
    update public.civic_campaigns set archived_at = null, updated_at = pg_catalog.now() where id = p_id;
  else
    if exists (
      select 1 from public.civic_official_ratings r
      where r.org_id = target_org and r.official_key = target_official and r.cycle = target_cycle
        and r.archived_at is null
    ) then
      raise exception 'civic_grade_exists: this official already has a grade for that election cycle'
        using errcode = '23505', detail = 'civic_grade_exists';
    end if;
    update public.civic_official_ratings set archived_at = null, updated_at = pg_catalog.now() where id = p_id;
  end if;
  return pg_catalog.jsonb_build_object('restored', true, 'kind', p_kind, 'id', p_id);
end;
$function$;

revoke execute on function public.restore_civic_item(text, uuid) from public, anon, service_role;
grant execute on function public.restore_civic_item(text, uuid) to authenticated;

commit;

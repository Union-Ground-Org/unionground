-- #14588 / #14589: the shared check-in station contract. Keep the scan's
-- installed grants, refusals, token locks, attendance journal and point rules.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.scan_event_checkin(text,text)')))
     is distinct from '66ddec0e1f2e2ff10b45330d57fb9920' then
    raise exception 'unreviewed predecessor: public.scan_event_checkin(text,text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('private.learning_undo_event_attendance(text,jsonb)')))
     is distinct from '05aa30de97138921b338479cb1e5e884' then
    raise exception 'unreviewed predecessor: private.learning_undo_event_attendance(text,jsonb)' using errcode = '55000';
  end if;
end;
$predecessor$;

-- One decision for scanning, the expected list and learning-period undo.
-- member_has_role checks active memberships and grants in the selected
-- chapter or its organization. Only stewards also need the legacy row.
create function private.event_checkin_staff(p_chapter_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select p_chapter_id is not null
    and private.current_member_chapter() is not distinct from p_chapter_id
    and (
      -- Match the grant the scan locks, even for a legacy chapter where
      -- member_has_role alone could accept an unscoped fallback row.
      (public.member_has_role(array['advisor', 'admin']) and (
        exists (
          select 1 from public.member_role_chapters r
          where r.user_id = (select auth.uid()) and r.chapter_id = p_chapter_id
            and r.role in ('advisor', 'admin')
        ) or exists (
          select 1 from public.organization_role_grants g
          join public.chapters c on c.organization_id = g.organization_id
          where g.user_id = (select auth.uid()) and c.id = p_chapter_id
            and g.role in ('advisor', 'admin')
        )
      ))
      or (public.member_has_role(array['steward']) and exists (
        select 1 from public.member_roles r
        where r.user_id = (select auth.uid()) and r.role = 'steward'
          and (r.chapter_id = p_chapter_id or r.chapter_id is null)
      ))
    );
$function$;
revoke all on function private.event_checkin_staff(text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.scan_event_checkin(p_event_id text, p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  clean_token text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_token, '')));
  steward_grant record;
  ev record;
  tok record;
  scanned_name text;
  original_checkin timestamptz;
  event_zone text;
  zone_label text;
  previous_zone text;
  new_checkin integer := 0;
  member_logged integer := 0;
  scanner_logged integer := 0;
  member_points integer := 0;
  scanner_points integer := 0;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'check-in staff role required'
      using errcode = '42501', detail = 'scan_not_steward';
  end if;

  -- Fix the caller's chapter first, then lock one qualifying grant. Exact
  -- chapter grants are preferred over the legacy org-wide sentinel so this
  -- stays deterministic even if the role model later permits multiple scoped
  -- rows for one hat. A concurrent profile move or role revocation either
  -- commits first and is rechecked here, or waits until this scan finishes.
  select cp.chapter_id into caller_chapter
  from public.member_profiles cp
  where cp.id = caller
  for update of cp;
  if not found or caller_chapter is null then
    raise exception 'invalid or expired check-in code'
      using errcode = '22023', detail = 'scan_code_invalid';
  end if;

  select r.user_id, r.role, r.chapter_id into steward_grant
  from public.member_roles r
  where r.user_id = caller and r.role = 'steward'
    and (r.chapter_id = caller_chapter or r.chapter_id is null)
  order by case when r.chapter_id = caller_chapter then 0 else 1 end,
           r.chapter_id nulls last
  limit 1
  for update of r;
  if not found or not public.member_has_role(array['steward']) then
    -- The existing steward path requires its legacy row as well as current
    -- authority. Advisor and Admin can also be granted by the organization
    -- without any legacy row. Lock the actual selected-scope grant.
    perform 1 from public.member_role_chapters r
    where r.user_id = caller and r.chapter_id = caller_chapter
      and r.role in ('advisor', 'admin')
    order by r.role limit 1 for update of r;
    if not found then
      perform 1 from public.organization_role_grants g
      join public.chapters c on c.organization_id = g.organization_id
      where g.user_id = caller and c.id = caller_chapter
        and g.role in ('advisor', 'admin')
      order by g.role limit 1 for update of g;
    end if;
  end if;
  if not found or private.event_checkin_staff(caller_chapter) is not true then
    raise exception 'check-in staff role required'
      using errcode = '42501', detail = 'scan_not_steward';
  end if;

  if clean_token = '' then
    raise exception 'enter the member''s check-in code'
      using errcode = '22023', detail = 'scan_code_missing';
  end if;

  -- Cancel/restore/delete/reschedule all take this same row lock. Recheck
  -- chapter, cancellation, and the live check-in window on the locked tuple
  -- before looking at or consuming a token.
  select e.id, e.chapter_id, e.starts_at, e.cancelled_at, e.is_public, e.is_public_across_agencies, e.check_in_code into ev
  from public.member_events e
  where e.id = p_event_id
    and e.chapter_id = caller_chapter
  for update of e;
  if not found then
    raise exception 'invalid or expired check-in code'
      using errcode = '22023', detail = 'scan_code_invalid';
  end if;
  if ev.cancelled_at is not null then
    raise exception 'this event was cancelled'
      using errcode = '22023', detail = 'scan_event_cancelled';
  end if;
  -- No code, no check-in: a deadline or reminder admits nobody, so
  -- a personal code minted before the code was removed cannot be redeemed.
  if ev.check_in_code is null then
    raise exception 'this event has no check-in'
      using errcode = '22023', detail = 'checkin_not_offered';
  end if;
  if ev.starts_at is null
     or now() < ev.starts_at - interval '2 hours'
     or now() > ev.starts_at + interval '4 hours' then
    raise exception 'invalid or expired check-in code'
      using errcode = '22023', detail = 'scan_code_invalid';
  end if;

  select id, user_id, expires_at, consumed_at into tok
  from private.member_event_checkin_tokens
  where event_id = p_event_id
    and token_hash = pg_catalog.encode(extensions.digest(clean_token, 'sha256'), 'hex')
  for update;
  if not found then
    raise exception 'invalid or expired check-in code'
      using errcode = '22023', detail = 'scan_code_invalid';
  end if;
  if tok.consumed_at is not null then
    raise exception 'this code has already been used'
      using errcode = '22023', detail = 'scan_code_used';
  end if;
  if tok.expires_at < now() then
    raise exception 'this code has expired - ask the member to refresh it'
      using errcode = '22023', detail = 'scan_code_expired';
  end if;
  if tok.user_id = caller then
    raise exception 'you cannot scan your own check-in code'
      using errcode = '22023', detail = 'scan_code_self';
  end if;

  -- Resolve, eligibility-check, and lock the member before consuming their
  -- single-use token. A concurrent deletion or chapter move either commits
  -- first and is rechecked, or waits; it cannot turn a successful response's
  -- memberName into null or make an ineligible token succeed after mutation.
  -- The token owner's eligibility is the same tenant-first event scope used
  -- by RSVP, self check-in, and token minting: active chapter and
  -- organization membership in the event's organization before any agency or
  -- cross-agency widening.
  select p.full_name into scanned_name
  from public.member_profiles p
  where p.id = tok.user_id
    and p.chapter_id is not null
    and private.member_can_access_event_scope_for_user(
      tok.user_id, ev.chapter_id, ev.is_public, ev.is_public_across_agencies
    )
  for update of p;
  if not found or nullif(pg_catalog.btrim(scanned_name), '') is null then
    raise exception 'invalid or expired check-in code'
      using errcode = '22023', detail = 'scan_code_invalid';
  end if;

  update private.member_event_checkin_tokens
  set consumed_at = now(), consumed_by = caller
  where id = tok.id;

  insert into public.member_event_checkins (event_id, user_id, scanned_by)
  values (p_event_id, tok.user_id, caller)
  on conflict (event_id, user_id) do nothing;
  get diagnostics new_checkin = row_count;
  if new_checkin = 1 then
    perform private.learning_attendance_journal('event_checkin_scan', 'public.member_event_checkins', p_event_id, tok.user_id, '{"live": false}'::jsonb);
  end if;

  insert into public.member_action_log (user_id, action_key, action_kind)
  values (tok.user_id, 'checkin-' || p_event_id, 'checkin')
  on conflict (user_id, action_key) do nothing;
  get diagnostics member_logged = row_count;

  insert into public.member_action_log (user_id, action_key, action_kind)
  values (caller, 'scan-' || tok.user_id::text || '-' || p_event_id, 'scan')
  on conflict (user_id, action_key) do nothing;
  get diagnostics scanner_logged = row_count;

  if member_logged = 1 then
    select coalesce(pg_catalog.max(points), 0) into member_points
    from public.member_point_events
    where user_id = tok.user_id and action_key = 'checkin-' || p_event_id;
  end if;
  if scanner_logged = 1 then
    select coalesce(pg_catalog.max(points), 0) into scanner_points
    from public.member_point_events
    where user_id = caller and action_key = 'scan-' || tok.user_id::text || '-' || p_event_id;
  end if;

  -- Use the persisted instant even when another device or a self check-in
  -- got there first. A consumed code still fails before member resolution.
  select k.checked_in_at into original_checkin
  from public.member_event_checkins k
  where k.event_id = ev.id and k.user_id = tok.user_id
  for share of k;
  if not found then
    -- A concurrent undo won the race after ON CONFLICT. Roll back the
    -- token and action logs with the normal refusal, never a raw P0002.
    raise exception 'invalid or expired check-in code'
      using errcode = '22023', detail = 'scan_code_invalid';
  end if;
  event_zone := private.record_time_zone(null, ev.chapter_id, null);
  -- TZ needs a timestamptz in the target zone. AT TIME ZONE would strip
  -- it; today's abbreviation can differ from the one at check-in.
  previous_zone := pg_catalog.current_setting('TimeZone');
  perform pg_catalog.set_config('TimeZone', event_zone, true);
  zone_label := pg_catalog.to_char(original_checkin, 'TZ');
  perform pg_catalog.set_config('TimeZone', previous_zone, true);

  return pg_catalog.jsonb_build_object(
    'memberUserId', tok.user_id,
    'memberName', scanned_name,
    'checkedIn', true,
    'alreadyCheckedIn', new_checkin = 0,
    'checkedInAt', original_checkin,
    'timeZone', event_zone,
    'timeZoneLabel', zone_label,
    'memberAwardedPoints', member_points,
    'scannerAwardedPoints', scanner_points
  );
end;
end;
$function$;

-- The staff view searches only affirmative RSVPs. A walk-in contributes to
-- get_admin_events' checked-in count without adding a name to this list.
create function public.get_event_checkin_expected(p_event_id text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  expected jsonb;
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
  if private.mfa_satisfied() is not true then
    raise exception 'check-in unavailable' using errcode = '42501';
  end if;
  -- Take one fresh snapshot for authority, event and names after admission.
  select coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'memberName', p.full_name, 'rsvpStatus', r.status, 'checkedInAt', k.checked_in_at
    ) order by p.full_name, r.user_id)
    from public.member_event_rsvps r
    join public.member_profiles p on p.id = r.user_id
    left join public.member_event_checkins k on k.event_id = r.event_id and k.user_id = r.user_id
    where r.event_id = ev.id and r.status = 'going'
      and private.member_can_access_event_scope_for_user(
        r.user_id, ev.chapter_id, ev.is_public, ev.is_public_across_agencies
      )
  ), '[]'::jsonb) into expected
  from public.member_events ev
  where ev.id = p_event_id and private.event_checkin_staff(ev.chapter_id) is true
    and ev.cancelled_at is null and ev.check_in_code is not null
    and now() between ev.starts_at - interval '2 hours' and ev.starts_at + interval '4 hours';
  if not found then
    raise exception 'check-in unavailable' using errcode = '42501';
  end if;
  return expected;
end;
$function$;

revoke all on function public.get_event_checkin_expected(text) from public, anon, authenticated, service_role;
grant execute on function public.get_event_checkin_expected(text) to authenticated;

-- Only the scan authorization in check mode changes. The caller must still
-- own the practice action, and undo must still see the event's chapter.
CREATE OR REPLACE FUNCTION private.learning_undo_event_attendance(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target_table text := p_entry ->> 'target_table';
  target text := p_entry ->> 'target_id';
  kind text := p_entry ->> 'action_kind';
  image jsonb := p_entry -> 'before_image';
  target_event text := pg_catalog.left(p_entry ->> 'target_id', -37);
  target_user uuid := pg_catalog.right(p_entry ->> 'target_id', 36)::uuid;
  ev record;
begin
  if p_mode = 'lock' then
    if target_table = 'public.member_event_rsvps' then
      perform 1 from public.member_event_rsvps r where r.event_id = target_event and r.user_id = target_user for update;
    else
      perform 1 from public.member_event_checkins k where k.event_id = target_event and k.user_id = target_user for update;
    end if;
    return null;
  elsif p_mode = 'state' then
    return private.learning_attendance_state(target_table, target);
  elsif p_mode = 'before' then
    if kind = 'event_rsvp' and image ? 'live' then return image; end if;
    return '{"live": false}'::jsonb;
  elsif p_mode = 'check' then
    select e.chapter_id, e.is_public, e.is_public_across_agencies into ev
    from public.member_events e where e.id = target_event;
    if kind = 'event_checkin_scan' then
      if private.event_checkin_staff(ev.chapter_id) is not true
         or private.current_member_chapter() is distinct from ev.chapter_id then
        raise exception 'you can no longer change this check-in' using errcode = '42501';
      end if;
    elsif target_user is distinct from caller or ev.chapter_id is null
       or not private.member_can_access_event_scope(ev.chapter_id, ev.is_public, ev.is_public_across_agencies) then
      raise exception 'you can no longer change this event answer' using errcode = '42501';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  if kind = 'event_rsvp' and image ->> 'live' = 'true' then
    insert into public.member_event_rsvps (event_id, user_id, status, updated_at)
    values (target_event, target_user, image ->> 'status', pg_catalog.now())
    on conflict (event_id, user_id) do update
      set status = excluded.status, updated_at = pg_catalog.now();
  elsif kind = 'event_rsvp' then
    delete from public.member_event_rsvps r where r.event_id = target_event and r.user_id = target_user;
  else
    delete from public.member_event_checkins k where k.event_id = target_event and k.user_id = target_user;
  end if;
  return null;
end;
end;
$function$;

commit;

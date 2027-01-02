-- #15580 rollback: restore the 20261221026000 bodies and columns. Refuses while
-- any request is stored: the older columns cannot hold every added message.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
declare
  expected record;
begin
  for expected in
    select * from (values
      ('private.purge_expired_form_takedown_contacts()', 'cacd6b32b37158257e105f92e2d74f7c'),
      ('public.submit_catalog_form_takedown_request(uuid,text,text,text,text,text)', '428670bae4cffb2bd27fb78f77a4e9c9'),
      ('public.get_operator_catalog_form_takedown_requests(boolean)', '0566464573bb25a5a1d40ae36a2762f5'),
      ('public.get_operator_catalog_fillable_forms(text)', 'f44b5ea59ed59fbd05c1cfe85829b812')) as v(signature, digest)
  loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc as p
         where p.oid = pg_catalog.to_regprocedure(expected.signature)) is distinct from expected.digest then
      raise exception 'unreviewed successor: %', expected.signature using errcode = '55000';
    end if;
  end loop;
  if exists (select 1 from private.fillable_form_takedown_requests) then
    raise exception 'takedown requests are still stored' using errcode = '55000';
  end if;
end;
$guard$;

alter table private.fillable_form_takedown_requests
  drop constraint fillable_form_takedown_requests_contact_check,
  drop constraint fillable_form_takedown_requests_reason_check,
  drop constraint fillable_form_takedown_requests_later_check,
  drop column later_reasons,
  drop column later_not_kept,
  add column latest_reason text,
  alter column locale set not null,
  alter column sent_count set not null;
alter table private.fillable_form_takedown_requests
  add constraint fillable_form_takedown_requests_reason_check
    check (pg_catalog.char_length(reason) between 1 and 1000 and pg_catalog.char_length(latest_reason) between 1 and 1000),
  add constraint fillable_form_takedown_requests_contact_check check (
    case when contact_deleted_at is null
      then requester_name is not null and requester_email is not null and reason is not null
      else requester_name is null and requester_email is null and reason is null and latest_reason is null end);

create or replace function private.purge_expired_form_takedown_contacts()
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  removed integer;
begin
  update private.fillable_form_takedown_requests as r
     set requester_name = null, requester_email = null, reason = null, latest_reason = null,
         contact_deleted_at = pg_catalog.now()
   where r.contact_deleted_at is null and r.contact_keep_until <= pg_catalog.now();
  get diagnostics removed = row_count;
  return removed;
end;
$function$;
comment on function private.purge_expired_form_takedown_contacts() is
  '#15509: deletes the name, email address and words of every takedown request past its keep-until time. Runs daily on union-ground-organization-retention. No API role may execute it.';

create or replace function public.submit_catalog_form_takedown_request(
  p_form_id uuid,
  p_reason text,
  p_name text,
  p_email text,
  p_locale text,
  p_network text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  words text := pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(coalesce(p_reason, ''),
    pg_catalog.chr(13) || pg_catalog.chr(10), pg_catalog.chr(10)), pg_catalog.chr(13), pg_catalog.chr(10)), ' ' || pg_catalog.chr(10) || pg_catalog.chr(9));
  person text := pg_catalog.btrim(coalesce(p_name, ''));
  address text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_form_id is null
     or pg_catalog.char_length(words) not between 1 and 1000
     or pg_catalog.translate(words, pg_catalog.chr(10) || pg_catalog.chr(9), '') ~ '[[:cntrl:]]'
     or pg_catalog.char_length(person) not between 2 and 120 or person ~ '[[:cntrl:]]'
     or pg_catalog.char_length(address) > 254 or address ~ '[[:cntrl:]]'
     or address !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or not coalesce(private.is_language(p_locale), false)
     or coalesce(p_network, '') !~ '^(ipv4:[0-9]{1,3}(\.[0-9]{1,3}){3}|ipv6:[0-9a-f]{1,4}(:[0-9a-f]{1,4}){3}::/64|unknown)$' then
    raise exception 'invalid takedown request' using errcode = '22023';
  end if;
  if not private.auth_attempt_check('catalog-form-takedown', p_network, 10, interval '1 hour') then
    return pg_catalog.jsonb_build_object('state', 'limited');
  end if;
  -- A form nobody can open here has nothing to take down. Unknown, held and
  -- withdrawn forms answer alike, as the form reads do.
  if private.catalog_fillable_form_access(p_form_id) is null then
    return pg_catalog.jsonb_build_object('state', 'not_found');
  end if;
  insert into private.fillable_form_takedown_requests as r
    (form_id, requester_name, requester_email, reason, locale, contact_keep_until)
  values (p_form_id, person, address, words, p_locale, pg_catalog.now() + interval '365 days')
  on conflict (form_id, requester_email) where reviewed_at is null and requester_email is not null do update
    -- The first name and reason stay as sent: an address is not proof of who
    -- is writing, so a repeat can add words but never replace them.
    set latest_reason = case when excluded.reason is distinct from r.reason then excluded.reason else r.latest_reason end,
        sent_count = least(r.sent_count + 1, 1000),
        last_sent_at = pg_catalog.now();
  return pg_catalog.jsonb_build_object('state', 'received');
end;
$function$;
comment on function public.submit_catalog_form_takedown_request(uuid,text,text,text,text,text) is
  '#15509: service-only, for api/catalog-form-takedown.js. Stores one request to take a form down, at most 10 an hour per network address (kept only as an HMAC digest), and never touches the form. A repeat from the same address joins the waiting request; the answer is received, limited or not_found and never says which.';

create or replace function public.get_operator_catalog_form_takedown_requests(p_reviewed boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if (select auth.uid()) is null then
    raise exception 'platform operator required' using errcode = '42501';
  end if;
  perform private.platform_setting_release_caller(null);
  if p_reviewed is null then
    raise exception 'say which requests' using errcode = '22023';
  end if;
  return (
    select pg_catalog.jsonb_build_object(
      'waiting', (select pg_catalog.count(*) from private.fillable_form_takedown_requests as w where w.reviewed_at is null),
      'reviewed', (select pg_catalog.count(*) from private.fillable_form_takedown_requests as w where w.reviewed_at is not null),
      'requests', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id, 'formId', s.form_id, 'title', s.title, 'organizationName', s.organization_name,
        'formState', case when private.catalog_fillable_form_access(s.form_id) is null then 'down'
                          when s.public_hold is null then 'public' else 'members' end,
        -- Past its keep-until time nothing about the person is returned, even
        -- when the daily deletion has not run yet.
        'name', case when s.kept then s.requester_name end,
        'email', case when s.kept then s.requester_email end,
        'reason', case when s.kept then s.reason end,
        'latestReason', case when s.kept then s.latest_reason end,
        'contactKeepUntil', case when s.kept then s.contact_keep_until end,
        'locale', s.locale, 'sentCount', s.sent_count, 'sentAt', s.created_at, 'lastSentAt', s.last_sent_at,
        'outcome', s.outcome, 'outcomeNote', s.outcome_note, 'reviewedAt', s.reviewed_at)
        order by s.reviewed_at desc, s.created_at, s.id), '[]'::jsonb))
      from (
        select r.*, f.title, f.public_hold, o.name as organization_name,
            r.contact_deleted_at is null and r.contact_keep_until > pg_catalog.now() as kept
          from private.fillable_form_takedown_requests as r
          join private.catalog_fillable_forms as f on f.id = r.form_id
          join private.catalog_organizations as o on o.catalog_key = f.catalog_key
         where (r.reviewed_at is not null) = p_reviewed
         -- Waiting: the longest wait first. Reviewed: the newest first.
         order by r.reviewed_at desc, r.created_at, r.id
         limit 50) as s);
end;
$function$;
comment on function public.get_operator_catalog_form_takedown_requests(boolean) is
  '#15509: platform operator (MFA step-up) only. At most 50 takedown requests, waiting (longest wait first) or reviewed (newest first), with both counts. The person''s name, address and words only until their keep-until time.';

create or replace function public.get_operator_catalog_fillable_forms(p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  query_text text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_query, ''))), '');
begin
  -- A browser session only: the owner route has the command line.
  if (select auth.uid()) is null then
    raise exception 'platform operator required' using errcode = '42501';
  end if;
  perform private.platform_setting_release_caller(null);
  if pg_catalog.char_length(query_text) > 80 or query_text ~ '[[:cntrl:]]' then
    raise exception 'invalid form search' using errcode = '22023';
  end if;
  return (
    with offered as materialized (
      select f.id, f.title, f.issuer_kind, f.catalog_key, o.name as organization_name,
          f.public_hold is null as public_cleared
        from private.catalog_fillable_forms as f
        join private.catalog_organizations as o on o.catalog_key = f.catalog_key
       where f.withdrawn_at is null and f.member_hold is null
         -- Offered means a member can open it: the one access rule decides.
         and private.catalog_fillable_form_access(f.id) is not null
    ), matched as (
      select * from offered as f
       where query_text is null
          or pg_catalog.strpos(pg_catalog.lower(f.title || ' ' || f.organization_name || ' ' || f.catalog_key || ' ' || f.id::text), query_text) > 0
    )
    select pg_catalog.jsonb_build_object(
      'publicPeriod', private.catalog_forms_public_period(),
      'offered', (select pg_catalog.count(*) from offered),
      'publicCleared', (select pg_catalog.count(*) from offered where public_cleared),
      'takenDown', (select pg_catalog.count(distinct t.form_id) from private.fillable_form_takedowns as t),
      'matched', (select pg_catalog.count(*) from matched),
      'forms', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', m.id, 'title', m.title, 'issuerKind', m.issuer_kind, 'organizationKey', m.catalog_key,
            'organizationName', m.organization_name, 'publicCleared', m.public_cleared)
            order by m.organization_name, m.title, m.id)
          from (select * from matched order by organization_name, title, id limit 50) as m), '[]'::jsonb)));
end;
$function$;
comment on function public.get_operator_catalog_fillable_forms(text) is
  '#15482: platform operator (MFA step-up) only. The catalog forms members can open now, at most 50 matching a title, union or id, with the counts and whether the public period is on.';

notify pgrst, 'reload schema';

commit;

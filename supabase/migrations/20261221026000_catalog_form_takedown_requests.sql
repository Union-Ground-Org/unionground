-- REQ-UNIONGROUND-CATALOG-FORM-TAKEDOWN-REQUESTS-REVIEWED-ON-OPERATIONS-20261223 (#15509).
--
-- Anyone can ask for a catalog form to come down (project decision of December
-- 23, 2026, 3:36 AM ET). A request never changes the form: it waits for the
-- platform operator, who alone decides. A reason, a name and an email address
-- are required.
--
-- 1. private.fillable_form_takedown_requests: one row per form and email
--    address while it waits. The name, the address and the person's words
--    carry a keep-until time: 90 days after the review, and never more than
--    365 days after the first request. private.purge_expired_form_takedown_contacts()
--    deletes them on the daily retention job, and no read returns them past
--    that time even if the job is late. The form, the dates and the decision stay.
-- 2. public.submit_catalog_form_takedown_request: service-only, behind a limit
--    of 10 an hour per network address. A repeat from the same address joins
--    the waiting request, and the answer never says so.
-- 3. public.get_operator_catalog_form_takedown_requests and
--    public.review_catalog_form_takedown_request: a platform operator with an
--    MFA step-up reads the requests and records one decision. Stopping public
--    access or taking the form down goes through the existing
--    public.take_down_catalog_fillable_form in the same transaction.
-- 4. Two repairs to the #15482 reads: list_catalog_fillable_forms filters
--    before its limit of 200, and get_operator_catalog_fillable_forms lists
--    only forms private.catalog_fillable_form_access would serve.
--
-- The public period stays held, no form is cleared and nothing is sent.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
declare
  predecessor record;
begin
  if pg_catalog.to_regprocedure('private.auth_attempt_check(text,text,integer,interval)') is null
     or pg_catalog.to_regprocedure('private.catalog_fillable_form_access(uuid)') is null
     or pg_catalog.to_regprocedure('private.platform_setting_release_caller(text)') is null
     or pg_catalog.to_regprocedure('private.is_language(text)') is null
     or pg_catalog.to_regprocedure('public.take_down_catalog_fillable_form(uuid,text,text)') is null then
    raise exception 'catalog form takedown predecessors are missing' using errcode = '55000';
  end if;
  for predecessor in
    select * from (values
      ('public.list_catalog_fillable_forms(text)', '7f90dec13957d1dcfa92f92d84f3799d'),
      ('public.get_operator_catalog_fillable_forms(text)', '4c3f366876199650b294dab7aad06679')) as v(signature, digest)
  loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc as p
         where p.oid = pg_catalog.to_regprocedure(predecessor.signature)) is distinct from predecessor.digest then
      raise exception 'unreviewed predecessor: %', predecessor.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

-- ---------------------------------------------------------------------------
-- 1. The requests
-- ---------------------------------------------------------------------------

create table private.fillable_form_takedown_requests (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  form_id uuid not null references private.catalog_fillable_forms (id),
  requester_name text,
  requester_email text,
  reason text,
  -- What the same address wrote the last time, when it differs from the first.
  latest_reason text,
  locale text not null,
  sent_count integer not null default 1,
  created_at timestamptz not null default pg_catalog.now(),
  last_sent_at timestamptz not null default pg_catalog.now(),
  contact_keep_until timestamptz not null,
  contact_deleted_at timestamptz,
  outcome text,
  outcome_note text,
  takedown_id bigint references private.fillable_form_takedowns (id),
  reviewed_at timestamptz,
  reviewed_by uuid,
  constraint fillable_form_takedown_requests_contact_check check (
    case when contact_deleted_at is null
      then requester_name is not null and requester_email is not null and reason is not null
      else requester_name is null and requester_email is null and reason is null and latest_reason is null end),
  constraint fillable_form_takedown_requests_name_check
    check (pg_catalog.char_length(requester_name) between 2 and 120 and requester_name !~ '[[:cntrl:]]'),
  constraint fillable_form_takedown_requests_email_check
    check (pg_catalog.char_length(requester_email) <= 254 and requester_email = pg_catalog.lower(requester_email)
      and requester_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  constraint fillable_form_takedown_requests_reason_check
    check (pg_catalog.char_length(reason) between 1 and 1000 and pg_catalog.char_length(latest_reason) between 1 and 1000),
  constraint fillable_form_takedown_requests_locale_check check (locale ~ '^[a-z]{2,3}$'),
  constraint fillable_form_takedown_requests_sent_count_check check (sent_count between 1 and 1000),
  constraint fillable_form_takedown_requests_keep_until_check
    check (contact_keep_until <= created_at + interval '365 days'),
  constraint fillable_form_takedown_requests_outcome_check
    check (outcome in ('stopped_public', 'taken_down', 'no_change')),
  constraint fillable_form_takedown_requests_review_check check (
    (outcome is null) = (reviewed_at is null) and (outcome is null) = (reviewed_by is null)
    and (outcome is null) = (outcome_note is null)
    and (takedown_id is null or outcome in ('stopped_public', 'taken_down'))),
  constraint fillable_form_takedown_requests_outcome_note_check
    check (pg_catalog.char_length(pg_catalog.btrim(outcome_note)) between 1 and 200 and outcome_note !~ '[[:cntrl:]]')
);
create unique index fillable_form_takedown_requests_waiting_idx
  on private.fillable_form_takedown_requests (form_id, requester_email)
  where reviewed_at is null and requester_email is not null;
create index fillable_form_takedown_requests_form_idx on private.fillable_form_takedown_requests (form_id);
create index fillable_form_takedown_requests_takedown_idx on private.fillable_form_takedown_requests (takedown_id);
create index fillable_form_takedown_requests_keep_until_idx
  on private.fillable_form_takedown_requests (contact_keep_until) where contact_deleted_at is null;
alter table private.fillable_form_takedown_requests enable row level security;
alter table private.fillable_form_takedown_requests force row level security;
revoke all on table private.fillable_form_takedown_requests from public, anon, authenticated, service_role;
comment on table private.fillable_form_takedown_requests is
  '#15509: requests to take a catalog form down, waiting for or decided by the platform operator. The name, email address and words of the person are deleted at contact_keep_until: 90 days after the review, at most 365 days after the first request. No client grant; never copied to a log, an email or a notice.';

create function private.purge_expired_form_takedown_contacts()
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
revoke all on function private.purge_expired_form_takedown_contacts() from public, anon, authenticated, service_role;
comment on function private.purge_expired_form_takedown_contacts() is
  '#15509: deletes the name, email address and words of every takedown request past its keep-until time. Runs daily on union-ground-organization-retention. No API role may execute it.';

-- Daily, on the existing monitored retention job, keeping its other work.
do $retention$
declare
  job_id bigint;
  old_command text;
begin
  if pg_catalog.to_regnamespace('cron') is not null then
    select jobid, command into job_id, old_command from cron.job
     where jobname = 'union-ground-organization-retention';
    if job_id is null then raise exception 'organization retention scheduler missing' using errcode = '55000'; end if;
    if pg_catalog.strpos(old_command, 'private.purge_expired_form_takedown_contacts()') = 0 then
      perform cron.alter_job(job_id, command := old_command || ' select private.purge_expired_form_takedown_contacts();');
    end if;
  end if;
end;
$retention$;

-- ---------------------------------------------------------------------------
-- 2. Sending a request
-- ---------------------------------------------------------------------------

-- Every value is checked before the insert, so no constraint failure can write
-- a row's contents to the database log. Messages here name no value.
create function public.submit_catalog_form_takedown_request(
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
revoke all on function public.submit_catalog_form_takedown_request(uuid, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.submit_catalog_form_takedown_request(uuid, text, text, text, text, text) to service_role;
comment on function public.submit_catalog_form_takedown_request(uuid, text, text, text, text, text) is
  '#15509: service-only, for api/catalog-form-takedown.js. Stores one request to take a form down, at most 10 an hour per network address (kept only as an HMAC digest), and never touches the form. A repeat from the same address joins the waiting request; the answer is received, limited or not_found and never says which.';

-- ---------------------------------------------------------------------------
-- 3. The operator's review
-- ---------------------------------------------------------------------------

create function public.get_operator_catalog_form_takedown_requests(p_reviewed boolean)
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
revoke all on function public.get_operator_catalog_form_takedown_requests(boolean) from public, anon, authenticated, service_role;
grant execute on function public.get_operator_catalog_form_takedown_requests(boolean) to authenticated;
comment on function public.get_operator_catalog_form_takedown_requests(boolean) is
  '#15509: platform operator (MFA step-up) only. At most 50 takedown requests, waiting (longest wait first) or reviewed (newest first), with both counts. The person''s name, address and words only until their keep-until time.';

create function public.review_catalog_form_takedown_request(p_id uuid, p_outcome text, p_note text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  note text := pg_catalog.btrim(coalesce(p_note, ''));
  request private.fillable_form_takedown_requests%rowtype;
  form_changed boolean := false;
begin
  if (select auth.uid()) is null then
    raise exception 'platform operator required' using errcode = '42501';
  end if;
  caller := private.platform_setting_release_caller(null);
  if p_outcome is null or p_outcome not in ('stopped_public', 'taken_down', 'no_change') then
    raise exception 'outcome must be stopped_public, taken_down or no_change' using errcode = '22023';
  end if;
  if pg_catalog.char_length(note) not between 1 and 200 or note ~ '[[:cntrl:]]' then
    raise exception 'reason must be 1 to 200 characters on one line' using errcode = '22023';
  end if;
  select * into request from private.fillable_form_takedown_requests as r where r.id = p_id for update;
  if not found then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  -- Decided already, in another window for example: the first decision stands.
  if request.reviewed_at is not null then
    return pg_catalog.jsonb_build_object('id', request.id, 'outcome', request.outcome, 'recorded', false, 'formChanged', false);
  end if;
  if p_outcome <> 'no_change' then
    form_changed := (public.take_down_catalog_fillable_form(
      request.form_id, case p_outcome when 'stopped_public' then 'public' else 'everyone' end, note) ->> 'changed')::boolean;
  end if;
  update private.fillable_form_takedown_requests as r
     set outcome = p_outcome, outcome_note = note, reviewed_at = pg_catalog.now(), reviewed_by = caller,
         -- The form row is still locked by the takedown above, so its newest
         -- row is this one.
         takedown_id = case when form_changed then
           (select pg_catalog.max(t.id) from private.fillable_form_takedowns as t where t.form_id = r.form_id) end,
         contact_keep_until = least(r.contact_keep_until, pg_catalog.now() + interval '90 days')
   where r.id = request.id;
  return pg_catalog.jsonb_build_object('id', request.id, 'outcome', p_outcome, 'recorded', true, 'formChanged', form_changed);
end;
$function$;
revoke all on function public.review_catalog_form_takedown_request(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.review_catalog_form_takedown_request(uuid, text, text) to authenticated;
comment on function public.review_catalog_form_takedown_request(uuid, text, text) is
  '#15509: platform operator (MFA step-up) only. Records one decision on a waiting takedown request, and for stopped_public or taken_down takes the form down through public.take_down_catalog_fillable_form in the same transaction. Starts the 90 days after which the person''s details are deleted. It can never clear a hold.';

-- ---------------------------------------------------------------------------
-- 4. Two repairs to the #15482 reads
-- ---------------------------------------------------------------------------

create or replace function public.list_catalog_fillable_forms(p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller_is_member constant boolean := (select auth.uid()) is not null;
  answer jsonb;
begin
  if p_key is null or p_key !~ '^(olms-[0-9]{1,9}|ug-[a-z0-9]{10})$' then
    raise exception 'invalid catalog key' using errcode = '22023';
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', s.id,
      'documentKey', s.document_key,
      'title', private.catalog_scrub_text(s.title),
      'language', s.language,
      'issuerKind', s.issuer_kind,
      'issuerName', private.catalog_scrub_text(s.issuer_name),
      'dated', s.dated,
      'access', s.access) order by s.title, s.id), '[]'::jsonb)
    into answer
    from (
      select f.*, a.access
        from private.catalog_fillable_forms as f
       cross join lateral (select private.catalog_fillable_form_access(f.id) as access) as a
       where f.catalog_key = p_key and f.withdrawn_at is null
         -- Before the limit, so a held form never takes a cleared one's place.
         and a.access is not null
       order by f.title, f.id
       limit 200
    ) as s;
  return case when caller_is_member then answer
              else private.catalog_public_json(answer, private.catalog_withheld_destinations(p_key)) end;
end;
$function$;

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

do $guard$
begin
  if (select d.release_at from public.platform_setting_definitions as d
       where d.key = 'features.public_pages.catalog_fillable_forms_public') is distinct from 'infinity'::timestamptz then
    raise exception 'the public form period is not held' using errcode = '55000';
  end if;
end;
$guard$;

notify pgrst, 'reload schema';

commit;

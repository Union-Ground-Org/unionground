-- REQ-UNIONGROUND-CATALOG-FILLABLE-FORMS-MEMBERS-AND-PROMOTIONAL-PUBLIC-20261223 (#15482).
--
-- Fillable HTML versions of catalog forms, for signed-in members, and for
-- visitors with no account only during a promotional public period (owner
-- decision of December 23, 2026, 12:30 AM ET: 1A, 2A and the period).
--
-- 1. features.public_pages.catalog_fillable_forms_public: a platform-only
--    definition created held with no date. The release calendar screen
--    releases and holds it like the other public-page sections; nothing else
--    opens a form to a visitor.
-- 2. Storage bucket catalog-fillable-forms, private. The page files (at most
--    4 MiB each, hundreds of MB together) live there and not in a table: a
--    table would put them in every database backup and every write-ahead log,
--    and the Production query endpoint refuses a request of 4 MB. No policy on
--    storage.objects names the bucket, so no client role reads, lists or
--    writes it. Only the server route api/catalog-form.js (service role) reads
--    a file, after public.get_catalog_fillable_form has admitted the caller.
-- 3. private.catalog_fillable_form_packages and private.catalog_fillable_forms:
--    metadata only. A row starts with BOTH holds set; member_hold and
--    public_hold are cleared separately, and clearing the public one needs a
--    named project decision. A package serves nothing until it is activated,
--    which first checks every file against its row.
-- 4. public.get_catalog_fillable_form(uuid), stable: the one decision about a
--    form, for a member or a visitor. public.list_catalog_fillable_forms(text)
--    lists one union's forms. search_union_catalog_documents rows gain
--    'fillable'.
-- 5. public.consume_catalog_form_read(text, text): service-only read limits,
--    per account and per network address.
-- 6. public.get_operator_catalog_fillable_forms(text) and
--    public.take_down_catalog_fillable_form(uuid, text, text): a platform
--    operator finds a form and takes it away from the public or from everyone,
--    effective on the next read. They can only take away; each one is recorded.
--
-- Nothing is loaded here. Forms arrive later as a package the database
-- steward has received; what a person types never reaches this database.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if pg_catalog.to_regprocedure('private.auth_attempt_check(text,text,integer,interval)') is null
     or pg_catalog.to_regprocedure('private.catalog_public_json(jsonb,text[])') is null
     or pg_catalog.to_regprocedure('private.catalog_withheld_destinations(text)') is null
     or pg_catalog.to_regprocedure('private.catalog_registry_identity_visible(text)') is null
     or pg_catalog.to_regprocedure('private.platform_setting_release_caller(text)') is null
     or pg_catalog.to_regclass('storage.buckets') is null then
    raise exception 'catalog fillable form predecessors are missing' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc as p
       where p.oid = pg_catalog.to_regprocedure('public.search_union_catalog_documents(text,text,text,text,integer)'))
     is distinct from 'db9eb9366d4dcbfde3c1fefe834991a9' then
    raise exception 'unreviewed predecessor: public.search_union_catalog_documents' using errcode = '55000';
  end if;
end;
$preflight$;

-- ---------------------------------------------------------------------------
-- 1. The promotional public period, held from its creation
-- ---------------------------------------------------------------------------

insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible, organization_editable, release_at)
values
  ('features.public_pages.catalog_fillable_forms_public', 'boolean', 'Union forms, open to everyone',
   'Platform-wide. While released, anyone can open and fill the union forms cleared for the public, with no account. While held, only signed-in members can. Organizations cannot change it.',
   'true', null, null, null, 416, 'general', false, false, 'infinity');

-- ---------------------------------------------------------------------------
-- 2. The private bucket. Stored as opaque bytes, never as a web page.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('catalog-fillable-forms', 'catalog-fillable-forms', false, 4194304, array['application/octet-stream'])
on conflict (id) do update
  set public = false, file_size_limit = 4194304, allowed_mime_types = array['application/octet-stream'];

-- ---------------------------------------------------------------------------
-- 3. Packages and forms
-- ---------------------------------------------------------------------------

create table private.catalog_fillable_form_packages (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  label text not null,
  package_sha256 text not null,
  steward_receipt text not null,
  form_count integer not null,
  total_bytes bigint not null,
  status text not null default 'staged',
  provenance pg_catalog.jsonb not null,
  recorded_at timestamptz not null default pg_catalog.now(),
  activated_at timestamptz,
  constraint catalog_fillable_form_packages_provenance_complete check (
    jsonb_typeof(provenance) = 'object'
    and coalesce(provenance ->> 'provenance_id', '') ~ '^prov-[0-9a-f]{64}$'
    and pg_catalog.btrim(coalesce(provenance -> 'source' ->> 'url', '')) ~ '^https?://'
    and pg_catalog.btrim(coalesce(provenance -> 'source' ->> 'publisher', '')) <> ''
    and pg_catalog.btrim(coalesce(provenance ->> 'retrieved_at', '')) <> ''
    and coalesce(provenance ->> 'content_sha256', '') ~ '^[0-9a-f]{64}$'
    and pg_catalog.btrim(coalesce(provenance -> 'capture' ->> 'method', '')) <> ''
    and pg_catalog.btrim(coalesce(provenance ->> 'as_of', '')) <> ''
    and pg_catalog.btrim(coalesce(provenance -> 'review' ->> 'status', '')) <> ''
  ),
  constraint catalog_fillable_form_packages_label_key unique (label),
  constraint catalog_fillable_form_packages_sha256_key unique (package_sha256),
  constraint catalog_fillable_form_packages_label_check
    check (label ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$'),
  constraint catalog_fillable_form_packages_sha256_check
    check (package_sha256 ~ '^[0-9a-f]{64}$'),
  constraint catalog_fillable_form_packages_receipt_check
    check (pg_catalog.char_length(pg_catalog.btrim(steward_receipt)) between 1 and 300),
  constraint catalog_fillable_form_packages_count_check
    check (form_count between 1 and 100000),
  constraint catalog_fillable_form_packages_bytes_check
    check (total_bytes between 1 and 1099511627776),
  constraint catalog_fillable_form_packages_status_check
    check (status in ('staged', 'active', 'revoked')),
  constraint catalog_fillable_form_packages_activated_check
    check (status <> 'active' or activated_at is not null)
);
alter table private.catalog_fillable_form_packages enable row level security;
alter table private.catalog_fillable_form_packages force row level security;
revoke all on table private.catalog_fillable_form_packages from public, anon, authenticated, service_role;
comment on table private.catalog_fillable_form_packages is
  '#15482: one row per form package the database steward received, with its digest and receipt. Serves nothing until private.activate_catalog_fillable_form_package has checked every file; revoked stops every form in it at once. No client grant.';

create table private.catalog_fillable_forms (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  package_id uuid not null references private.catalog_fillable_form_packages (id),
  form_ref text not null,
  catalog_key text not null references private.catalog_organizations (catalog_key),
  document_key text references private.catalog_documents (document_key),
  title text not null,
  language text,
  issuer_kind text not null,
  issuer_name text,
  source_url text not null,
  source_sha256 text not null,
  page_sha256 text not null,
  page_bytes integer not null,
  page_count integer not null,
  field_count integer not null,
  build_method text not null,
  review_result text not null,
  rights_basis text not null,
  -- The period printed on the form (a year, a month or a day), if it has one.
  dated text,
  member_hold text default 'not_cleared',
  public_hold text default 'not_cleared',
  public_decision text,
  withdrawn_at timestamptz,
  withdrawn_reason text,
  provenance pg_catalog.jsonb not null,
  recorded_at timestamptz not null default pg_catalog.now(),
  constraint catalog_fillable_forms_provenance_complete check (
    jsonb_typeof(provenance) = 'object'
    and coalesce(provenance ->> 'provenance_id', '') ~ '^prov-[0-9a-f]{64}$'
    and pg_catalog.btrim(coalesce(provenance -> 'source' ->> 'url', '')) ~ '^https?://'
    and pg_catalog.btrim(coalesce(provenance -> 'source' ->> 'publisher', '')) <> ''
    and pg_catalog.btrim(coalesce(provenance ->> 'retrieved_at', '')) <> ''
    and coalesce(provenance ->> 'content_sha256', '') ~ '^[0-9a-f]{64}$'
    and pg_catalog.btrim(coalesce(provenance -> 'capture' ->> 'method', '')) <> ''
    and pg_catalog.btrim(coalesce(provenance ->> 'as_of', '')) <> ''
    and pg_catalog.btrim(coalesce(provenance -> 'review' ->> 'status', '')) <> ''
  ),
  constraint catalog_fillable_forms_form_ref_check
    check (form_ref ~ '^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,159}$'),
  constraint catalog_fillable_forms_document_key_agrees
    check (document_key is null or pg_catalog.split_part(document_key, '~', 1) = catalog_key),
  constraint catalog_fillable_forms_title_check
    check (pg_catalog.char_length(pg_catalog.btrim(title)) between 1 and 300 and title !~ '[[:cntrl:]]'),
  constraint catalog_fillable_forms_language_check
    check (language is null or language ~ '^[a-z]{2,3}(-[A-Z]{2})?$'),
  constraint catalog_fillable_forms_issuer_kind_check
    check (issuer_kind in ('union', 'agency', 'benefit_fund', 'employer', 'other')),
  constraint catalog_fillable_forms_issuer_name_check
    check (issuer_name is null or pg_catalog.char_length(pg_catalog.btrim(issuer_name)) between 1 and 300),
  constraint catalog_fillable_forms_source_url_check
    check (source_url ~ '^https?://' and pg_catalog.char_length(source_url) <= 2000),
  constraint catalog_fillable_forms_source_sha256_check check (source_sha256 ~ '^[0-9a-f]{64}$'),
  constraint catalog_fillable_forms_page_sha256_check check (page_sha256 ~ '^[0-9a-f]{64}$'),
  constraint catalog_fillable_forms_page_bytes_check check (page_bytes between 1 and 4194304),
  constraint catalog_fillable_forms_page_count_check check (page_count between 1 and 1000),
  constraint catalog_fillable_forms_dated_check
    check (dated is null or dated ~ '^(19|20)[0-9]{2}(-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?)?$'),
  constraint catalog_fillable_forms_field_count_check check (field_count between 1 and 100000),
  constraint catalog_fillable_forms_build_method_check
    check (build_method in ('pdf_fields', 'detected_lines')),
  constraint catalog_fillable_forms_review_result_check
    check (review_result in ('reviewed', 'sample_accepted', 'not_reviewed')),
  constraint catalog_fillable_forms_rights_basis_check check (rights_basis in ('r1', 'r2', 'r3')),
  constraint catalog_fillable_forms_member_hold_check
    check (member_hold is null or pg_catalog.char_length(pg_catalog.btrim(member_hold)) between 1 and 300),
  constraint catalog_fillable_forms_public_hold_check
    check (public_hold is null or pg_catalog.char_length(pg_catalog.btrim(public_hold)) between 1 and 300),
  -- A form nobody reviewed is never served, and every form built from
  -- detected lines needs its own review, not a sample's.
  constraint catalog_fillable_forms_member_clearance_check
    check (member_hold is not null or review_result = 'reviewed'
      or (review_result = 'sample_accepted' and build_method = 'pdf_fields')),
  -- The public period is a separate clearance, on a named project decision, and
  -- never wider than the members' one.
  constraint catalog_fillable_forms_public_clearance_check
    check (public_hold is not null or (member_hold is null
      and coalesce(public_decision, '') ~ '^OWNER-DECISION-[0-9]{8}-[0-9]{4}[a-z0-9-]*$')),
  constraint catalog_fillable_forms_withdrawn_check
    check ((withdrawn_at is null) = (withdrawn_reason is null))
);
create unique index catalog_fillable_forms_live_ref_idx
  on private.catalog_fillable_forms (form_ref) where withdrawn_at is null;
create unique index catalog_fillable_forms_live_document_idx
  on private.catalog_fillable_forms (document_key) where withdrawn_at is null and document_key is not null;
create index catalog_fillable_forms_catalog_key_idx on private.catalog_fillable_forms (catalog_key);
create index catalog_fillable_forms_document_key_idx on private.catalog_fillable_forms (document_key);
create index catalog_fillable_forms_package_idx on private.catalog_fillable_forms (package_id);
alter table private.catalog_fillable_forms enable row level security;
alter table private.catalog_fillable_forms force row level security;
revoke all on table private.catalog_fillable_forms from public, anon, authenticated, service_role;
comment on table private.catalog_fillable_forms is
  '#15482: metadata of blank fillable pages of public catalog forms; the page itself is a file in the private bucket catalog-fillable-forms. member_hold and public_hold both start set and are cleared separately. Never a completed form, a member or an answer. No client grant.';

-- The file of a page is named by its digest.
create function private.catalog_fillable_form_object(p_page_sha256 text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select 'pages/' || pg_catalog.left(p_page_sha256, 2) || '/' || p_page_sha256;
$function$;
revoke all on function private.catalog_fillable_form_object(text) from public, anon, authenticated, service_role;

-- Operator step after the files are uploaded: one package goes live only when
-- its rows and files are all there and agree in number and size. The server
-- route checks each file's digest on every read.
create function private.activate_catalog_fillable_form_package(p_label text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  package private.catalog_fillable_form_packages%rowtype;
  row_count bigint;
  byte_count bigint;
  missing bigint;
begin
  select * into package from private.catalog_fillable_form_packages as p where p.label = p_label for update;
  if not found then
    raise exception 'form package not found' using errcode = 'P0002';
  end if;
  if package.status <> 'staged' then
    raise exception 'form package is already %', package.status using errcode = '55000';
  end if;
  select pg_catalog.count(*), coalesce(pg_catalog.sum(f.page_bytes), 0),
      pg_catalog.count(*) filter (where not exists (
        select 1 from storage.objects as o
         where o.bucket_id = 'catalog-fillable-forms'
           and o.name = private.catalog_fillable_form_object(f.page_sha256)
           and o.metadata ->> 'size' = f.page_bytes::text))
    into row_count, byte_count, missing
    from private.catalog_fillable_forms as f
   where f.package_id = package.id;
  if row_count <> package.form_count or byte_count <> package.total_bytes then
    raise exception 'form package holds % forms and % bytes, expected % and %',
      row_count, byte_count, package.form_count, package.total_bytes using errcode = '55000';
  end if;
  if missing <> 0 then
    raise exception '% form files are missing or have the wrong size', missing using errcode = '55000';
  end if;
  update private.catalog_fillable_form_packages as p
     set status = 'active', activated_at = pg_catalog.now()
   where p.id = package.id;
  return pg_catalog.jsonb_build_object('label', package.label, 'status', 'active', 'forms', row_count, 'bytes', byte_count);
end;
$function$;
revoke all on function private.activate_catalog_fillable_form_package(text) from public, anon, authenticated, service_role;
comment on function private.activate_catalog_fillable_form_package(text) is
  '#15482: database owner step. Makes one staged form package live after checking its form count, total bytes and the presence and size of every file. Clears no hold. No API role may execute it.';

-- ---------------------------------------------------------------------------
-- 4. Who may open which form
-- ---------------------------------------------------------------------------

create function private.catalog_forms_public_period()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.platform_setting_definitions as d
     where d.key = 'features.public_pages.catalog_fillable_forms_public'
       and d.value_kind = 'boolean'
       and (d.release_at is null or d.release_at <= pg_catalog.now()));
$function$;
revoke all on function private.catalog_forms_public_period() from public, anon, authenticated, service_role;
comment on function private.catalog_forms_public_period() is
  '#15482: whether the promotional public period is on, from the release time of features.public_pages.catalog_fillable_forms_public. A missing definition reads off.';

-- null: there is no form to speak of. 'members': it exists and this caller
-- needs an account. 'open': this caller may open it now.
create function private.catalog_fillable_form_access(p_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select case
      -- A member is any Union Ground account in its own session.
      when (select auth.uid()) is not null then 'open'
      when f.public_hold is null and (select private.catalog_forms_public_period()) then 'open'
      else 'members'
    end
    from private.catalog_fillable_forms as f
    join private.catalog_fillable_form_packages as p on p.id = f.package_id and p.status = 'active'
    join private.catalog_organizations as o on o.catalog_key = f.catalog_key
   where f.id = p_id
     and f.withdrawn_at is null
     and f.member_hold is null
     and o.retired_release_id is null
     and o.duplicate_of is null
     and private.catalog_registry_identity_visible(o.union_org_id)
     and exists (select 1 from private.catalog_releases as r where r.status = 'active')
     and (f.document_key is null or exists (
       select 1 from private.catalog_documents as d
        where d.document_key = f.document_key and d.retired_release_id is null));
$function$;
revoke all on function private.catalog_fillable_form_access(uuid) from public, anon, authenticated, service_role;
comment on function private.catalog_fillable_form_access(uuid) is
  '#15482: the one access rule for a catalog form: null (withdrawn, held for members, package not active, or its union or document not live), members (an account is needed) or open. Called by the catalog form reads only.';

create function private.catalog_document_fillable_form(p_document_key text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object('id', s.id, 'access', s.access,
      'issuerKind', s.issuer_kind, 'issuerName', private.catalog_scrub_text(s.issuer_name), 'dated', s.dated)
    from (
      select f.id, f.issuer_kind, f.issuer_name, f.dated, private.catalog_fillable_form_access(f.id) as access
        from private.catalog_fillable_forms as f
       where f.document_key = p_document_key and f.withdrawn_at is null
    ) as s
   where s.access is not null;
$function$;
revoke all on function private.catalog_document_fillable_form(text) from public, anon, authenticated, service_role;
comment on function private.catalog_document_fillable_form(text) is
  '#15482: { id, access, issuerKind, issuerName, dated } of the fillable version of one catalog document, or null. Called by public.search_union_catalog_documents.';

create function public.get_catalog_fillable_form(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller_is_member constant boolean := (select auth.uid()) is not null;
  access text;
  form private.catalog_fillable_forms%rowtype;
  answer jsonb;
begin
  if p_id is null then
    raise exception 'form id required' using errcode = '22023';
  end if;
  access := private.catalog_fillable_form_access(p_id);
  -- Unknown, held, withdrawn and retired forms answer alike.
  if access is null then
    return pg_catalog.jsonb_build_object('state', 'not_found');
  end if;
  if access <> 'open' then
    return pg_catalog.jsonb_build_object('state', 'account_required');
  end if;
  select * into strict form from private.catalog_fillable_forms as f where f.id = p_id;
  select pg_catalog.jsonb_build_object(
      'title', private.catalog_scrub_text(form.title),
      'language', form.language,
      'issuerKind', form.issuer_kind,
      'issuerName', private.catalog_scrub_text(form.issuer_name),
      'dated', form.dated,
      'sourceUrl', case when caller_is_member then form.source_url end,
      'organization', pg_catalog.jsonb_build_object('key', o.catalog_key, 'name', o.name))
    into answer
    from private.catalog_organizations as o
   where o.catalog_key = form.catalog_key;
  if not caller_is_member then
    answer := private.catalog_public_json(answer, private.catalog_withheld_destinations(form.catalog_key));
  end if;
  return answer || pg_catalog.jsonb_build_object(
    'state', 'open',
    'id', form.id,
    'pageSha256', form.page_sha256,
    'pageBytes', form.page_bytes);
end;
$function$;
revoke all on function public.get_catalog_fillable_form(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_catalog_fillable_form(uuid) to anon, authenticated;
comment on function public.get_catalog_fillable_form(uuid) is
  '#15482: { state: open | account_required | not_found } for one catalog form, with title, union, issuer and the page digest and size when open. A signed-in account opens a member-cleared form; a visitor only a public-cleared one while the public period is released. Never the page itself, which api/catalog-form.js reads from the private bucket.';

create function public.list_catalog_fillable_forms(p_key text)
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
      select f.*, private.catalog_fillable_form_access(f.id) as access
        from private.catalog_fillable_forms as f
       where f.catalog_key = p_key and f.withdrawn_at is null
       order by f.title, f.id
       limit 200
    ) as s
   where s.access is not null;
  return case when caller_is_member then answer
              else private.catalog_public_json(answer, private.catalog_withheld_destinations(p_key)) end;
end;
$function$;
revoke all on function public.list_catalog_fillable_forms(text) from public, anon, authenticated, service_role;
grant execute on function public.list_catalog_fillable_forms(text) to anon, authenticated;
comment on function public.list_catalog_fillable_forms(text) is
  '#15482: the fillable forms of one live catalog union, at most 200, each with access open or members for this caller. An unknown, retired or duplicate union answers with an empty list. No page, digest or link.';

create or replace function public.search_union_catalog_documents(
  p_query text,
  p_kind text,
  p_country text,
  p_state text,
  p_page integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  query_text text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(p_query, ''), '\s+', ' ', 'g')), '');
  kind_filter text := nullif(p_kind, '');
  country_filter text := nullif(p_country, '');
  state_filter text := nullif(p_state, '');
  words text[];
  patterns text[];
  release_status jsonb;
  match_count bigint;
  page_rows jsonb;
  -- A member is any Union Ground account in its own session.
  caller_is_member constant boolean := auth.uid() is not null;
begin
  if p_query ~ '[[:cntrl:]]' then
    raise exception 'invalid catalog document query' using errcode = '22023';
  end if;
  if query_text is not null and pg_catalog.char_length(query_text) not between 2 and 80 then
    raise exception 'catalog document query must be 2 to 80 characters' using errcode = '22023';
  end if;
  if kind_filter is not null and kind_filter not in ('contract', 'bylaws', 'form', 'newsletter', 'handbook', 'other') then
    raise exception 'invalid catalog document kind' using errcode = '22023';
  end if;
  if country_filter is not null and not private.catalog_country_valid(country_filter) then
    raise exception 'invalid catalog document country' using errcode = '22023';
  end if;
  if state_filter is not null and (state_filter !~ '^[A-Z]{2}$' or country_filter is distinct from 'US') then
    raise exception 'invalid catalog document state' using errcode = '22023';
  end if;
  if query_text is null and kind_filter is null and state_filter is null then
    raise exception 'catalog document search needs words, a kind or a state' using errcode = '22023';
  end if;
  if p_page is null or p_page not between 1 and 40 then
    raise exception 'invalid catalog document page' using errcode = '22023';
  end if;

  -- Words are runs of letters and digits, at most six of them, so a query
  -- carries no LIKE metacharacters and no link punctuation.
  if query_text is not null then
    select pg_catalog.array_agg(word.value order by word.n)
      into words
      from (
        select w.value, w.n
          from pg_catalog.regexp_split_to_table(pg_catalog.lower(query_text), '[^[:alnum:]]+') with ordinality as w(value, n)
         where w.value <> ''
         order by w.n
         limit 6
      ) as word;
    if words is null then
      raise exception 'catalog document query needs a letter or digit' using errcode = '22023';
    end if;
    patterns := (select pg_catalog.array_agg('%' || w.value || '%') from pg_catalog.unnest(words) as w(value));
  end if;

  release_status := public.get_union_catalog_status();
  if release_status ->> 'available' is distinct from 'true' then
    return pg_catalog.jsonb_build_object('available', false);
  end if;

  with candidates as (
    select d.document_key, d.catalog_key, o.name as sort_name, d.doc_kind,
      -- The words a search may match in a title. A title the display scrub
      -- hides (a phone number or email pattern) offers none. Any word the
      -- visitor rule could treat as a link or an escape (a slash, backslash,
      -- @, %XX, an HTML entity or www.) is set aside, so a search never
      -- confirms a word the visitor is not shown. Only titles holding one of
      -- those characters pay for the regular expression. The scrub can only
      -- hide a title holding @, a colon, a bracketed "at" or ten digits, so
      -- only those titles pay for it.
      case when (pg_catalog.strpos(d.title, '@') > 0 or pg_catalog.strpos(d.title, ':') > 0
                 or ((pg_catalog.strpos(d.title, '(') > 0 or pg_catalog.strpos(d.title, '[') > 0)
                     and pg_catalog.strpos(pg_catalog.lower(d.title), 'at') > 0)
                 or pg_catalog.length(d.title) - pg_catalog.length(pg_catalog.translate(d.title, '0123456789', '')) >= 10)
             and private.catalog_scrub_text(d.title) is null then ''
           when pg_catalog.strpos(cleaned.value, '/') > 0 or pg_catalog.strpos(cleaned.value, '\') > 0
             or pg_catalog.strpos(cleaned.value, '@') > 0 or pg_catalog.strpos(cleaned.value, '%') > 0
             or pg_catalog.strpos(cleaned.value, '&') > 0 or pg_catalog.strpos(pg_catalog.lower(cleaned.value), 'www.') > 0
           then pg_catalog.lower(pg_catalog.regexp_replace(cleaned.value, '\S*([/\\@]|%[0-9A-Fa-f]{2}|&#|&[A-Za-z]+;|www\.)\S*', ' ', 'gi'))
           else pg_catalog.lower(cleaned.value) end as plain_title,
      pg_catalog.lower(o.name || ' ' || o.search_text) as organization_text
      from private.catalog_documents as d
      join private.catalog_organizations as o on o.catalog_key = d.catalog_key
      -- Tabs and line breaks are removed first, as the visitor rule does, so a
      -- link split across lines is set aside whole.
      cross join lateral (select pg_catalog.translate(d.title, pg_catalog.chr(9) || pg_catalog.chr(13) || pg_catalog.chr(10), '') as value) as cleaned
     where d.retired_release_id is null
       and o.retired_release_id is null
       and o.duplicate_of is null
       and not exists (select 1 from public.union_orgs as u where u.id = o.union_org_id and u.is_fictional)
       and (kind_filter is null or d.doc_kind = kind_filter)
       and (country_filter is null or o.country = country_filter)
       and (state_filter is null or o.state = state_filter or o.subdivision = 'US-' || state_filter)
  ), matches as (
    -- Every word must appear in the title or the union's name or search text.
    -- Documents whose own title holds more of the words come first.
    select c.document_key, c.catalog_key, c.sort_name, c.doc_kind, c.plain_title,
      case when patterns is null then 0
           else (select pg_catalog.count(*) from pg_catalog.unnest(patterns) as p(value) where c.plain_title like p.value) end as title_hits
      from candidates as c
     where patterns is null or (c.plain_title || ' ' || c.organization_text) like all (patterns)
  ), ranked as materialized (
    select m.document_key, m.catalog_key,
      -- Ties break on the link-free title, never on a word a visitor is not shown.
      pg_catalog.row_number() over (order by m.title_hits desc, m.sort_name, m.catalog_key, m.doc_kind, m.plain_title, m.document_key) as n,
      pg_catalog.count(*) over () as total
      from matches as m
  ), page as (
    select r.document_key, r.catalog_key, r.n
      from ranked as r
     where r.n > (p_page - 1) * 20 and r.n <= p_page * 20
  )
  select coalesce((select pg_catalog.max(r.total) from ranked as r), 0),
    coalesce((
      -- Only the requested page is built and, for a visitor, put through the link rule.
      select pg_catalog.jsonb_agg(
               case when caller_is_member then shown.value
                    else private.catalog_public_json(shown.value, private.catalog_withheld_destinations(shown.catalog_key)) end
               order by shown.n)
        from (
          select p.n, p.catalog_key, pg_catalog.jsonb_build_object(
            'key', d.document_key,
            'kind', d.doc_kind,
            'title', private.catalog_scrub_text(d.title),
            'titleDerived', d.title_derived,
            'asOf', d.as_of,
            'url', case when caller_is_member then d.url end,
            'urlHost', case when caller_is_member then d.url_host end,
            -- #15482: whether a cleared fillable version exists, and whether
            -- this caller may open it now or needs an account.
            'fillable', private.catalog_document_fillable_form(d.document_key),
            'organization', pg_catalog.jsonb_build_object(
              'key', o.catalog_key,
              'name', o.name,
              'country', o.country,
              'subdivision', o.subdivision,
              'state', o.state,
              'city', o.city
            )
          ) as value
            from page as p
            join private.catalog_documents as d on d.document_key = p.document_key
            join private.catalog_organizations as o on o.catalog_key = p.catalog_key
        ) as shown
    ), '[]'::jsonb)
    into match_count, page_rows;

  return pg_catalog.jsonb_build_object(
    'available', true,
    'release', release_status ->> 'releaseLabel',
    'asOf', release_status ->> 'dataAsOf',
    'documentLinks', case when caller_is_member then 'included' else 'members' end,
    'page', p_page,
    'pageSize', 20,
    'total', match_count,
    'rows', page_rows
  );
end;
$function$;

-- ---------------------------------------------------------------------------
-- 5. Read limits
-- ---------------------------------------------------------------------------

-- Charged by the server route once per page it is about to send. Keys are
-- stored only as HMAC digests (private.auth_attempt_check). 300 forms an hour
-- per account, the same as the catalog document service, and 120 an hour per
-- network address for visitors, so a shared office network still works.
create function public.consume_catalog_form_read(p_scope text, p_key text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_scope = 'account' and coalesce(p_key, '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return private.auth_attempt_check('catalog-form-account', p_key, 300, interval '1 hour');
  end if;
  if p_scope = 'network'
     and coalesce(p_key, '') ~ '^(ipv4:[0-9]{1,3}(\.[0-9]{1,3}){3}|ipv6:[0-9a-f]{1,4}(:[0-9a-f]{1,4}){3}::/64|unknown)$' then
    return private.auth_attempt_check('catalog-form-network', p_key, 120, interval '1 hour');
  end if;
  raise exception 'invalid catalog form read' using errcode = '22023';
end;
$function$;
revoke all on function public.consume_catalog_form_read(text, text) from public, anon, authenticated, service_role;
grant execute on function public.consume_catalog_form_read(text, text) to service_role;
comment on function public.consume_catalog_form_read(text, text) is
  '#15482: service-only read limit for api/catalog-form.js in fixed one-hour windows: 300 form pages per account, 120 per network address for visitors. Returns false once the window is full.';

-- ---------------------------------------------------------------------------
-- 6. Taking a form down
-- ---------------------------------------------------------------------------

-- A union that asks for its form to come down gets that at once: every read
-- asks private.catalog_fillable_form_access, so the next one is refused. The
-- operator can only take away. Offering a form again, to members or to the
-- public, is a reviewed step by the database owner, and a public clearance
-- needs a new project decision because the old one is removed from the form.
create table private.fillable_form_takedowns (
  id bigint generated always as identity primary key,
  form_id uuid not null references private.catalog_fillable_forms (id),
  scope text not null,
  reason text not null,
  previous_member_hold text,
  previous_public_hold text,
  previous_public_decision text,
  actor_user_id uuid not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint fillable_form_takedowns_scope_check check (scope in ('public', 'everyone')),
  constraint fillable_form_takedowns_reason_check
    check (pg_catalog.char_length(pg_catalog.btrim(reason)) between 1 and 200 and reason !~ '[[:cntrl:]]')
);
create index fillable_form_takedowns_form_idx on private.fillable_form_takedowns (form_id);
alter table private.fillable_form_takedowns enable row level security;
alter table private.fillable_form_takedowns force row level security;
revoke all on table private.fillable_form_takedowns from public, anon, authenticated, service_role;
comment on table private.fillable_form_takedowns is
  '#15482: one row each time a platform operator took a catalog form away from the public or from everyone: which form, why, by whom and the holds it replaced. No client grant; written only by public.take_down_catalog_fillable_form.';

create function public.get_operator_catalog_fillable_forms(p_query text)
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
        join private.catalog_fillable_form_packages as p on p.id = f.package_id and p.status = 'active'
        join private.catalog_organizations as o on o.catalog_key = f.catalog_key
       where f.withdrawn_at is null and f.member_hold is null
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
revoke all on function public.get_operator_catalog_fillable_forms(text) from public, anon, authenticated, service_role;
grant execute on function public.get_operator_catalog_fillable_forms(text) to authenticated;
comment on function public.get_operator_catalog_fillable_forms(text) is
  '#15482: platform operator (MFA step-up) only. The catalog forms members can open now, at most 50 matching a title, union or id, with the counts and whether the public period is on.';

create function public.take_down_catalog_fillable_form(p_id uuid, p_scope text, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  form private.catalog_fillable_forms%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'platform operator required' using errcode = '42501';
  end if;
  caller := private.platform_setting_release_caller(null);
  if p_scope is null or p_scope not in ('public', 'everyone') then
    raise exception 'scope must be public or everyone' using errcode = '22023';
  end if;
  if pg_catalog.char_length(reason) not between 1 and 200 or reason ~ '[[:cntrl:]]' then
    raise exception 'reason must be 1 to 200 characters on one line' using errcode = '22023';
  end if;
  select * into form from private.catalog_fillable_forms as f where f.id = p_id for update;
  if not found then
    raise exception 'form not found' using errcode = 'P0002';
  end if;
  -- Already down for that audience: say so, and record nothing twice.
  if form.public_hold is not null and (p_scope = 'public' or form.member_hold is not null) then
    return pg_catalog.jsonb_build_object('id', form.id, 'scope', p_scope, 'changed', false);
  end if;
  update private.catalog_fillable_forms as f
     set public_hold = coalesce(f.public_hold, 'taken down: ' || reason),
         public_decision = null,
         member_hold = case when p_scope = 'everyone' then coalesce(f.member_hold, 'taken down: ' || reason) else f.member_hold end
   where f.id = form.id;
  insert into private.fillable_form_takedowns
    (form_id, scope, reason, previous_member_hold, previous_public_hold, previous_public_decision, actor_user_id)
  values (form.id, p_scope, reason, form.member_hold, form.public_hold, form.public_decision, caller);
  return pg_catalog.jsonb_build_object('id', form.id, 'scope', p_scope, 'changed', true);
end;
$function$;
revoke all on function public.take_down_catalog_fillable_form(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.take_down_catalog_fillable_form(uuid, text, text) to authenticated;
comment on function public.take_down_catalog_fillable_form(uuid, text, text) is
  '#15482: platform operator (MFA step-up) only. Puts the public hold, or both holds, back on one catalog form with a reason, effective on the next read, and records it. It can never clear a hold.';

-- ---------------------------------------------------------------------------
-- 7. Guard: held, private and empty at creation
-- ---------------------------------------------------------------------------

do $guard$
begin
  if (select d.release_at from public.platform_setting_definitions as d
       where d.key = 'features.public_pages.catalog_fillable_forms_public') is distinct from 'infinity'::timestamptz
     or private.catalog_forms_public_period()
     or public.get_public_section_release_state() -> 'released' ? 'catalog_fillable_forms_public' then
    raise exception 'the public form period is not held at creation' using errcode = '55000';
  end if;
  if (select b.public from storage.buckets as b where b.id = 'catalog-fillable-forms') is distinct from false then
    raise exception 'the catalog form bucket is not private' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc as p
       where p.oid = pg_catalog.to_regprocedure('public.search_union_catalog_documents(text,text,text,text,integer)'))
     is distinct from 'c0bd71643cf9233d49569a48ce74d90e' then
    raise exception 'the catalog document search was not replaced as reviewed' using errcode = '55000';
  end if;
end;
$guard$;

notify pgrst, 'reload schema';

commit;

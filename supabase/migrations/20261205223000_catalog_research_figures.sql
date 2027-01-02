-- REQ-UNIONGROUND-CATALOG-AGREEMENT-FIGURES-AND-DOCUMENT-FACTS-PROJECTION-20261204 (#12426).
--
-- A release table for typed research figures: one figure read from a source
-- document (a French company agreement's pay rise, rate, bonus, premium,
-- hours, rest, leave or telework days; a UK annual return's membership and
-- fund totals), with its kind, typed value (a plain decimal number or a
-- calendar date), unit, scale, limit (max or min), applies_to, condition,
-- effective date or period year, source document, tier and provenance (the
-- capture receipt of the bytes it was read from: docs/conventions/provenance.md).
-- scripts/union-catalog/translate-research-figures.mjs writes it into a
-- cumulative research release; the ordinary plan, load, verify and activate
-- steps take it from there (the operator runbook).
--
--   * keyed to the catalog organizations its source binds it to
--     (catalog_keys: the agreement's matched signatory unions, or the
--     return's filer), each a primary organization of the same release;
--   * tier is candidate or checked, never verified: nothing here has passed
--     a verifier. The French figures are all candidate;
--   * no quote text: unit, applies_to and condition are short typed labels
--     (40, 160 and 160 characters), and the source is named by key, URL and
--     digest, never by its text.
--
-- Boundaries, as for every private.catalog_* research table: RLS enabled
-- and forced with no policy and no grant to any client role, written only
-- through catalog_staging and private.catalog_activate_release by the
-- owner-connected loader, retired and never deleted. No reader is added
-- here: product reading is a later, owner-approved record.
--
-- catalog_staging learns the table name, and private.catalog_activate_release
-- is replaced from its live definition (20261112185547) with a body that also
-- applies, retires and counts research_figures. Nothing else in it changes.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc as p
       where p.oid = pg_catalog.to_regprocedure('private.catalog_activate_release(text)'))
     is distinct from '0de7062a073dedbb13691b045976e242' then
    raise exception 'unreviewed predecessor: private.catalog_activate_release(text)' using errcode = '55000';
  end if;
end;
$predecessor$;

-- ---------------------------------------------------------------- research figures

create table private.catalog_research_figures (
  figure_key text not null
    constraint catalog_research_figures_figure_key_check check (figure_key ~ '^rg-[0-9a-f]{32}$'),
  catalog_keys text[] not null
    constraint catalog_research_figures_catalog_keys_check check (
      cardinality(catalog_keys) between 1 and 50
      and array_position(catalog_keys, null) is null
      and array_to_string(catalog_keys, ' ')
          ~ '^(olms-[0-9]{1,9}|ug-[a-z0-9]{10})( (olms-[0-9]{1,9}|ug-[a-z0-9]{10}))*$'),
  figure_kind text not null
    constraint catalog_research_figures_figure_kind_check check (figure_kind ~ '^[a-z][a-z0-9_]{2,63}$'),
  value_type text not null
    constraint catalog_research_figures_value_type_check check (value_type in ('number', 'date')),
  figure_value text not null,
  unit text
    constraint catalog_research_figures_unit_check check (char_length(btrim(unit)) between 1 and 40 and unit !~ '[[:cntrl:]]'),
  scale integer not null default 1
    constraint catalog_research_figures_scale_check check (scale in (1, 1000)),
  limit_kind text
    constraint catalog_research_figures_limit_kind_check check (limit_kind in ('max', 'min')),
  applies_to text
    constraint catalog_research_figures_applies_to_check check (char_length(btrim(applies_to)) between 1 and 160 and applies_to !~ '[[:cntrl:]]'),
  condition text
    constraint catalog_research_figures_condition_check check (char_length(btrim(condition)) between 1 and 160 and condition !~ '[[:cntrl:]]'),
  effective_date date,
  period_year smallint
    constraint catalog_research_figures_period_year_check check (period_year between 1900 and 2100),
  source_key text not null
    constraint catalog_research_figures_source_key_check check (source_key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$'),
  source_url text
    constraint catalog_research_figures_source_url_check check (source_url ~ '^https?://' and char_length(source_url) <= 2000),
  source_sha256 text not null
    constraint catalog_research_figures_source_sha256_check check (source_sha256 ~ '^[0-9a-f]{64}$'),
  tier text not null
    constraint catalog_research_figures_tier_check check (tier in ('candidate', 'checked')),
  extractor text not null
    constraint catalog_research_figures_extractor_check check (extractor ~ '^[A-Za-z0-9][A-Za-z0-9 ._:+()/-]{0,79}$'),
  extraction_check text not null
    constraint catalog_research_figures_extraction_check_check check (extraction_check ~ '^[a-z][a-z0-9_]{1,31}$'),
  source_part text not null
    constraint catalog_research_figures_source_part_check check (source_part ~ '^[A-Za-z0-9][A-Za-z0-9 ._:+()/-]{0,79}$'),
  country text not null
    constraint catalog_research_figures_country_check check (country ~ '^[A-Z]{2}$'),
  provenance pg_catalog.jsonb not null,
  first_release_id uuid not null,
  last_release_id uuid not null,
  retired_release_id uuid,
  content_sha256 text not null
    constraint catalog_research_figures_content_sha256_check check (content_sha256 ~ '^[0-9a-f]{64}$'),
  constraint catalog_research_figures_pkey primary key (figure_key),
  constraint catalog_research_figures_provenance_complete check (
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
  -- The value is typed, never text: a plain decimal number, or a real
  -- calendar date (the date cast refuses an impossible day). CASE keeps the
  -- cast to the date branch, since AND and OR fix no evaluation order.
  constraint catalog_research_figures_typed_value check (
    case
      when value_type = 'number' then figure_value ~ '^-?[0-9]{1,15}(\.[0-9]{1,6})?$'
      when value_type = 'date' and figure_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then figure_value::date is not null
      else false
    end)
);

create index catalog_research_figures_catalog_keys_idx on private.catalog_research_figures
  using gin (catalog_keys) where retired_release_id is null;
create index catalog_research_figures_source_key_idx on private.catalog_research_figures (source_key)
  where retired_release_id is null;

comment on table private.catalog_research_figures is
  'Typed research figures read from source documents (French company agreements, UK annual returns): kind, typed value (a decimal number or a calendar date), unit, scale, limit, applies_to, condition, effective date or period year, source key, URL and digest, tier (candidate or checked, never verified) and provenance, keyed to the primary catalog organizations the source binds it to. No quote text. Operator-only: RLS forced, no policy, no grant. Loaded only by the reviewed catalog loader; rows are retired, never deleted.';

alter table private.catalog_research_figures enable row level security;
alter table private.catalog_research_figures force row level security;
revoke all on table private.catalog_research_figures from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- staging

alter table private.catalog_staging drop constraint catalog_staging_table_name_check;
alter table private.catalog_staging add constraint catalog_staging_table_name_check
  check (table_name in ('organizations','edges','subunits','seat_outlines','contacts','documents',
    'document_subunits','research_facts','research_categories','identifiers','research_figures'));

-- ---------------------------------------------------------------- activation

create or replace function private.catalog_activate_release(p_label text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target_id uuid;
  target_status text;
  target_loaded_at timestamptz;
  target_verified_at timestamptz;
  target_verified_sha256 text;
  staged_sha256 text;
  allow_retire bigint;
  research_loaded_over uuid;
  previous_id uuid;
  staged_organizations bigint;
  live_organizations bigint;
  retiring_organizations bigint;
  live_subunits bigint;
  retiring_subunits bigint;
  mismatched_tables text[];
  diff jsonb;
begin
  if p_label is null or p_label !~ '^[0-9]{8}-[0-9]{2}$' then
    raise exception 'invalid catalog release label' using errcode = '22023';
  end if;

  -- One activation at a time. Only private.catalog_* rows are involved.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('union-catalog-activation', 509));

  select r.id, r.status, r.loaded_at, r.verified_at, r.verified_sha256, (r.counts ->> 'allowRetire')::bigint
    into target_id, target_status, target_loaded_at, target_verified_at, target_verified_sha256, allow_retire
    from private.catalog_releases as r
   where r.label = p_label
     for update;
  -- A staged release, or a retired one whose staging rows were kept for a
  -- rollback. Never the active release and never a failed one.
  if target_id is null or target_status not in ('staged', 'retired') then
    raise exception 'catalog release is not staged' using errcode = '22023';
  end if;
  -- catalog:verify stamps verified_at when the staged rows match the
  -- artifact; a later load clears the stamp by moving loaded_at past it, a
  -- failed verify clears it, and retiring a release clears it, so a rollback
  -- is verified again against the current exclusion list and privacy gate.
  if target_verified_at is null or target_verified_at < target_loaded_at then
    raise exception 'catalog release is not verified; run catalog:verify first' using errcode = '22023';
  end if;
  select pg_catalog.count(*)
    into staged_organizations
    from private.catalog_staging as s
   where s.release_id = target_id
     and s.table_name = 'organizations';
  if staged_organizations = 0 then
    raise exception 'catalog release has no staged rows; load it again' using errcode = '22023';
  end if;
  -- The staged rows must be exactly the ones catalog:verify matched: the
  -- digest (sha256 over every staged row's table, key, content hash and a
  -- sha256 of its content, in key order) is recomputed here and compared
  -- with the one verify stored. scripts/load-union-catalog.mjs
  -- (STAGING_DIGEST_SQL) computes the same expression.
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(coalesce(pg_catalog.string_agg(
           s.table_name || ' ' || s.row_key || ' ' || s.content_sha256 || ' '
             || pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(s.content::text, 'UTF8')), 'hex'),
           pg_catalog.chr(10) order by s.table_name, s.row_key), ''), 'UTF8')), 'hex')
    into staged_sha256
    from private.catalog_staging as s
   where s.release_id = target_id;
  if target_verified_sha256 is null or staged_sha256 is distinct from target_verified_sha256 then
    raise exception 'catalog release staged rows changed after catalog:verify; run catalog:verify again' using errcode = '22023';
  end if;

  -- A research release carries its base's content rows unchanged and was
  -- checked at load against the live rows of the release then active
  -- (catalog:load records its id in research_loaded_over). It may
  -- replace only that release: if another release was activated since, its
  -- corrections or research rows would be overwritten or retired unchecked.
  -- A retired target is a deliberate rollback to a snapshot that was live,
  -- verified again, under the withdrawal guard below; it is not rechecked.
  select r.research_loaded_over into research_loaded_over from private.catalog_releases as r where r.id = target_id;
  if target_status = 'staged'
     and research_loaded_over is not null
     and research_loaded_over is distinct from (
       select r.id from private.catalog_releases as r where r.status = 'active') then
    raise exception 'catalog research release was loaded over a release that is no longer active; load it again' using errcode = '22023';
  end if;

  -- The withdrawal guard (spec section 2.6), enforced where rows actually
  -- retire: more than 3% of live organizations or 10% of live sub-units may
  -- retire only under the ceiling the operator recorded with --allow-retire.
  select pg_catalog.count(*),
         pg_catalog.count(*) filter (where not exists (
           select 1 from private.catalog_staging as s
            where s.release_id = target_id and s.table_name = 'organizations' and s.row_key = o.catalog_key))
    into live_organizations, retiring_organizations
    from private.catalog_organizations as o
   where o.retired_release_id is null;
  select pg_catalog.count(*),
         pg_catalog.count(*) filter (where not exists (
           select 1 from private.catalog_staging as s
            where s.release_id = target_id and s.table_name = 'subunits' and s.row_key = u.subunit_key))
    into live_subunits, retiring_subunits
    from private.catalog_subunits as u
   where u.retired_release_id is null;
  if (allow_retire is not null and retiring_organizations + retiring_subunits > allow_retire)
     or (allow_retire is null
         and (retiring_organizations > live_organizations * 0.03 or retiring_subunits > live_subunits * 0.1)) then
    raise exception 'withdrawal guard: % of % live organizations and % of % live sub-units would retire; re-run activate with --allow-retire %',
      retiring_organizations, live_organizations, retiring_subunits, live_subunits, retiring_organizations + retiring_subunits
      using errcode = '22023';
  end if;

  -- Apply the staged set: insert new rows, update rows whose content changed
  -- or that were retired, leave unchanged live rows alone (first_release_id
  -- is never updated), then retire every live row the release does not carry.
  -- organizations
  insert into private.catalog_organizations as t
  select r.*
    from private.catalog_staging as s
    cross join lateral pg_catalog.jsonb_populate_record(
      null::private.catalog_organizations,
      '{"country":"US","subdivision":null,"postal_code":null,"language":null,"timezone":null,"locale_unknowns":{"subdivision":"legacy_not_recorded","postal_code":"legacy_not_recorded","language":"legacy_not_recorded","timezone":"legacy_not_recorded"}}'::jsonb || s.content || pg_catalog.jsonb_build_object(
        'first_release_id', target_id, 'last_release_id', target_id, 'retired_release_id', null, 'content_sha256', s.content_sha256)
    ) as r
   where s.release_id = target_id
     and s.table_name = 'organizations'
  on conflict (catalog_key) do update
     set olms_file_number = excluded.olms_file_number,
         union_org_id = excluded.union_org_id,
         origin = excluded.origin,
         name = excluded.name,
         aka = excluded.aka,
         family = excluded.family,
         designation = excluded.designation,
         local_number = excluded.local_number,
         tier = excluded.tier,
         org_type_label = excluded.org_type_label,
         sector = excluded.sector,
         industries = excluded.industries,
         occupations = excluded.occupations,
         trades = excluded.trades,
         city = excluded.city,
         state = excluded.state,
         zip5 = excluded.zip5,
         census_region = excluded.census_region,
         census_division = excluded.census_division,
         latitude = excluded.latitude,
         longitude = excluded.longitude,
         geo_precision = excluded.geo_precision,
         website = excluded.website,
         members_reported = excluded.members_reported,
         members_fiscal_year = excluded.members_fiscal_year,
         structure_note = excluded.structure_note,
         election_term_years = excluded.election_term_years,
         next_election_on = excluded.next_election_on,
         bylaws_url = excluded.bylaws_url,
         confidence = excluded.confidence,
         researched_on = excluded.researched_on,
         source_urls = excluded.source_urls,
         duplicate_of = excluded.duplicate_of,
         search_text = excluded.search_text,
         last_release_id = excluded.last_release_id,
         retired_release_id = null,
         country = excluded.country,
         subdivision = excluded.subdivision,
         postal_code = excluded.postal_code,
         language = excluded.language,
         timezone = excluded.timezone,
         locale_unknowns = excluded.locale_unknowns,
         content_sha256 = excluded.content_sha256
   where t.content_sha256 is distinct from excluded.content_sha256
      or t.retired_release_id is not null;


  -- Foreign registry identifiers have the same staged/hash/retirement lifecycle.
  insert into private.catalog_identifiers as t
  select r.* from private.catalog_staging as s
    cross join lateral pg_catalog.jsonb_populate_record(null::private.catalog_identifiers,
      s.content || pg_catalog.jsonb_build_object('first_release_id', target_id, 'last_release_id', target_id,
        'retired_release_id', null, 'content_sha256', s.content_sha256)) as r
   where s.release_id = target_id and s.table_name = 'identifiers'
  on conflict (identifier_key) do update set
    catalog_key = excluded.catalog_key, namespace = excluded.namespace, identifier = excluded.identifier,
    source_url = excluded.source_url, as_of = excluded.as_of, provenance = excluded.provenance,
    last_release_id = excluded.last_release_id, retired_release_id = null, content_sha256 = excluded.content_sha256
   where t.content_sha256 is distinct from excluded.content_sha256 or t.retired_release_id is not null;
  update private.catalog_identifiers as t set retired_release_id = target_id
   where t.retired_release_id is null and not exists (
     select 1 from private.catalog_staging as s where s.release_id = target_id
       and s.table_name = 'identifiers' and s.row_key = t.identifier_key);

  -- edges
  insert into private.catalog_edges as t
  select r.*
    from private.catalog_staging as s
    cross join lateral pg_catalog.jsonb_populate_record(
      null::private.catalog_edges,
      '{"country":"US","subdivision":null,"postal_code":null,"language":null,"timezone":null,"locale_unknowns":{"subdivision":"legacy_not_recorded","postal_code":"legacy_not_recorded","language":"legacy_not_recorded","timezone":"legacy_not_recorded"}}'::jsonb || s.content || pg_catalog.jsonb_build_object(
        'first_release_id', target_id, 'last_release_id', target_id, 'retired_release_id', null, 'content_sha256', s.content_sha256)
    ) as r
   where s.release_id = target_id
     and s.table_name = 'edges'
  on conflict (edge_key) do update
     set child_key = excluded.child_key,
         parent_key = excluded.parent_key,
         parent_label = excluded.parent_label,
         edge_kind = excluded.edge_kind,
         certainty = excluded.certainty,
         source_url = excluded.source_url,
         last_release_id = excluded.last_release_id,
         retired_release_id = null,
         country = excluded.country,
         subdivision = excluded.subdivision,
         postal_code = excluded.postal_code,
         language = excluded.language,
         timezone = excluded.timezone,
         locale_unknowns = excluded.locale_unknowns,
         content_sha256 = excluded.content_sha256
   where t.content_sha256 is distinct from excluded.content_sha256
      or t.retired_release_id is not null;

  -- subunits
  insert into private.catalog_subunits as t
  select r.*
    from private.catalog_staging as s
    cross join lateral pg_catalog.jsonb_populate_record(
      null::private.catalog_subunits,
      '{"country":"US","subdivision":null,"postal_code":null,"language":null,"timezone":null,"locale_unknowns":{"subdivision":"legacy_not_recorded","postal_code":"legacy_not_recorded","language":"legacy_not_recorded","timezone":"legacy_not_recorded"}}'::jsonb || s.content || pg_catalog.jsonb_build_object(
        'first_release_id', target_id, 'last_release_id', target_id, 'retired_release_id', null, 'content_sha256', s.content_sha256)
    ) as r
   where s.release_id = target_id
     and s.table_name = 'subunits'
  on conflict (subunit_key) do update
     set catalog_key = excluded.catalog_key,
         parent_subunit_key = excluded.parent_subunit_key,
         kind = excluded.kind,
         kind_label = excluded.kind_label,
         name = excluded.name,
         location = excluded.location,
         employer = excluded.employer,
         members = excluded.members,
         members_source = excluded.members_source,
         density_note = excluded.density_note,
         website = excluded.website,
         election_note = excluded.election_note,
         structure_note = excluded.structure_note,
         confidence = excluded.confidence,
         source_url = excluded.source_url,
         as_of = excluded.as_of,
         last_release_id = excluded.last_release_id,
         retired_release_id = null,
         country = excluded.country,
         subdivision = excluded.subdivision,
         postal_code = excluded.postal_code,
         language = excluded.language,
         timezone = excluded.timezone,
         locale_unknowns = excluded.locale_unknowns,
         content_sha256 = excluded.content_sha256
   where t.content_sha256 is distinct from excluded.content_sha256
      or t.retired_release_id is not null;

  -- seat_outlines
  insert into private.catalog_seat_outlines as t
  select r.*
    from private.catalog_staging as s
    cross join lateral pg_catalog.jsonb_populate_record(
      null::private.catalog_seat_outlines,
      '{"country":"US","subdivision":null,"postal_code":null,"language":null,"timezone":null,"locale_unknowns":{"subdivision":"legacy_not_recorded","postal_code":"legacy_not_recorded","language":"legacy_not_recorded","timezone":"legacy_not_recorded"}}'::jsonb || s.content || pg_catalog.jsonb_build_object(
        'first_release_id', target_id, 'last_release_id', target_id, 'retired_release_id', null, 'content_sha256', s.content_sha256)
    ) as r
   where s.release_id = target_id
     and s.table_name = 'seat_outlines'
  on conflict (outline_key) do update
     set catalog_key = excluded.catalog_key,
         subunit_key = excluded.subunit_key,
         seat_class = excluded.seat_class,
         title = excluded.title,
         listed = excluded.listed,
         vacant = excluded.vacant,
         source_url = excluded.source_url,
         as_of = excluded.as_of,
         last_release_id = excluded.last_release_id,
         retired_release_id = null,
         country = excluded.country,
         subdivision = excluded.subdivision,
         postal_code = excluded.postal_code,
         language = excluded.language,
         timezone = excluded.timezone,
         locale_unknowns = excluded.locale_unknowns,
         content_sha256 = excluded.content_sha256
   where t.content_sha256 is distinct from excluded.content_sha256
      or t.retired_release_id is not null;

  -- contacts
  insert into private.catalog_contacts as t
  select r.*
    from private.catalog_staging as s
    cross join lateral pg_catalog.jsonb_populate_record(
      null::private.catalog_contacts,
      '{"country":"US","subdivision":null,"postal_code":null,"language":null,"timezone":null,"locale_unknowns":{"subdivision":"legacy_not_recorded","postal_code":"legacy_not_recorded","language":"legacy_not_recorded","timezone":"legacy_not_recorded"}}'::jsonb || s.content || pg_catalog.jsonb_build_object(
        'first_release_id', target_id, 'last_release_id', target_id, 'retired_release_id', null, 'content_sha256', s.content_sha256)
    ) as r
   where s.release_id = target_id
     and s.table_name = 'contacts'
  on conflict (contact_key) do update
     set catalog_key = excluded.catalog_key,
         contact_kind = excluded.contact_kind,
         value = excluded.value,
         label = excluded.label,
         basis = excluded.basis,
         source_url = excluded.source_url,
         as_of = excluded.as_of,
         last_release_id = excluded.last_release_id,
         retired_release_id = null,
         country = excluded.country,
         subdivision = excluded.subdivision,
         postal_code = excluded.postal_code,
         language = excluded.language,
         timezone = excluded.timezone,
         locale_unknowns = excluded.locale_unknowns,
         content_sha256 = excluded.content_sha256
   where t.content_sha256 is distinct from excluded.content_sha256
      or t.retired_release_id is not null;

  -- documents
  insert into private.catalog_documents as t
  select r.*
    from private.catalog_staging as s
    cross join lateral pg_catalog.jsonb_populate_record(
      null::private.catalog_documents,
      '{"country":"US","subdivision":null,"postal_code":null,"language":null,"timezone":null,"locale_unknowns":{"subdivision":"legacy_not_recorded","postal_code":"legacy_not_recorded","language":"legacy_not_recorded","timezone":"legacy_not_recorded"}}'::jsonb || s.content || pg_catalog.jsonb_build_object(
        'first_release_id', target_id, 'last_release_id', target_id, 'retired_release_id', null, 'content_sha256', s.content_sha256)
    ) as r
   where s.release_id = target_id
     and s.table_name = 'documents'
  on conflict (document_key) do update
     set catalog_key = excluded.catalog_key,
         doc_kind = excluded.doc_kind,
         title = excluded.title,
         title_derived = excluded.title_derived,
         url = excluded.url,
         url_host = excluded.url_host,
         as_of = excluded.as_of,
         last_release_id = excluded.last_release_id,
         retired_release_id = null,
         country = excluded.country,
         subdivision = excluded.subdivision,
         postal_code = excluded.postal_code,
         language = excluded.language,
         timezone = excluded.timezone,
         locale_unknowns = excluded.locale_unknowns,
         content_sha256 = excluded.content_sha256
   where t.content_sha256 is distinct from excluded.content_sha256
      or t.retired_release_id is not null;

  -- document_subunits
  insert into private.catalog_document_subunits as t
  select r.*
    from private.catalog_staging as s
    cross join lateral pg_catalog.jsonb_populate_record(
      null::private.catalog_document_subunits,
      s.content || pg_catalog.jsonb_build_object(
        'first_release_id', target_id, 'last_release_id', target_id, 'retired_release_id', null, 'content_sha256', s.content_sha256)
    ) as r
   where s.release_id = target_id
     and s.table_name = 'document_subunits'
  on conflict (document_key, subunit_key) do update
     set last_release_id = excluded.last_release_id,
         retired_release_id = null,
         content_sha256 = excluded.content_sha256
   where t.content_sha256 is distinct from excluded.content_sha256
      or t.retired_release_id is not null;

  -- research_facts
  insert into private.catalog_research_facts as t
  select r.*
    from private.catalog_staging as s
    cross join lateral pg_catalog.jsonb_populate_record(
      null::private.catalog_research_facts,
      '{"country":"US","subdivision":null,"postal_code":null,"language":null,"timezone":null,"locale_unknowns":{"subdivision":"legacy_not_recorded","postal_code":"legacy_not_recorded","language":"legacy_not_recorded","timezone":"legacy_not_recorded"}}'::jsonb || s.content || pg_catalog.jsonb_build_object(
        'first_release_id', target_id, 'last_release_id', target_id, 'retired_release_id', null, 'content_sha256', s.content_sha256)
    ) as r
   where s.release_id = target_id
     and s.table_name = 'research_facts'
  on conflict (fact_key) do update
     set evidence_tier = excluded.evidence_tier,
         binding = excluded.binding,
         catalog_key = excluded.catalog_key,
         publisher_candidates = excluded.publisher_candidates,
         fact_kind = excluded.fact_kind,
         title = excluded.title,
         url = excluded.url,
         url_host = excluded.url_host,
         as_of = excluded.as_of,
         unresolved = excluded.unresolved,
         source_sha256 = excluded.source_sha256,
         last_release_id = excluded.last_release_id,
         retired_release_id = null,
         country = excluded.country,
         subdivision = excluded.subdivision,
         postal_code = excluded.postal_code,
         language = excluded.language,
         timezone = excluded.timezone,
         locale_unknowns = excluded.locale_unknowns,
         content_sha256 = excluded.content_sha256
   where t.content_sha256 is distinct from excluded.content_sha256
      or t.retired_release_id is not null;

  -- research_categories
  insert into private.catalog_research_categories as t
  select r.*
    from private.catalog_staging as s
    cross join lateral pg_catalog.jsonb_populate_record(
      null::private.catalog_research_categories,
      '{"country":"US","subdivision":null,"postal_code":null,"language":null,"timezone":null,"locale_unknowns":{"subdivision":"legacy_not_recorded","postal_code":"legacy_not_recorded","language":"legacy_not_recorded","timezone":"legacy_not_recorded"}}'::jsonb || s.content || pg_catalog.jsonb_build_object(
        'first_release_id', target_id, 'last_release_id', target_id, 'retired_release_id', null, 'content_sha256', s.content_sha256)
    ) as r
   where s.release_id = target_id
     and s.table_name = 'research_categories'
  on conflict (category_key) do update
     set catalog_key = excluded.catalog_key,
         evidence_tier = excluded.evidence_tier,
         category = excluded.category,
         outcome = excluded.outcome,
         gate_contract = excluded.gate_contract,
         evaluated_on = excluded.evaluated_on,
         last_release_id = excluded.last_release_id,
         retired_release_id = null,
         country = excluded.country,
         subdivision = excluded.subdivision,
         postal_code = excluded.postal_code,
         language = excluded.language,
         timezone = excluded.timezone,
         locale_unknowns = excluded.locale_unknowns,
         content_sha256 = excluded.content_sha256
   where t.content_sha256 is distinct from excluded.content_sha256
      or t.retired_release_id is not null;

  -- research_figures (record #12426): typed figures carry their own country
  -- column and no locale defaults; a figure row is never a legacy row.
  insert into private.catalog_research_figures as t
  select r.*
    from private.catalog_staging as s
    cross join lateral pg_catalog.jsonb_populate_record(
      null::private.catalog_research_figures,
      s.content || pg_catalog.jsonb_build_object(
        'first_release_id', target_id, 'last_release_id', target_id, 'retired_release_id', null, 'content_sha256', s.content_sha256)
    ) as r
   where s.release_id = target_id
     and s.table_name = 'research_figures'
  on conflict (figure_key) do update
     set catalog_keys = excluded.catalog_keys,
         figure_kind = excluded.figure_kind,
         value_type = excluded.value_type,
         figure_value = excluded.figure_value,
         unit = excluded.unit,
         scale = excluded.scale,
         limit_kind = excluded.limit_kind,
         applies_to = excluded.applies_to,
         condition = excluded.condition,
         effective_date = excluded.effective_date,
         period_year = excluded.period_year,
         source_key = excluded.source_key,
         source_url = excluded.source_url,
         source_sha256 = excluded.source_sha256,
         tier = excluded.tier,
         extractor = excluded.extractor,
         extraction_check = excluded.extraction_check,
         source_part = excluded.source_part,
         country = excluded.country,
         provenance = excluded.provenance,
         last_release_id = excluded.last_release_id,
         retired_release_id = null,
         content_sha256 = excluded.content_sha256
   where t.content_sha256 is distinct from excluded.content_sha256
      or t.retired_release_id is not null;


  update private.catalog_organizations as t
     set retired_release_id = target_id
   where t.retired_release_id is null
     and not exists (
       select 1 from private.catalog_staging as s
        where s.release_id = target_id and s.table_name = 'organizations' and s.row_key = t.catalog_key);

  update private.catalog_edges as t
     set retired_release_id = target_id
   where t.retired_release_id is null
     and not exists (
       select 1 from private.catalog_staging as s
        where s.release_id = target_id and s.table_name = 'edges' and s.row_key = t.edge_key);

  update private.catalog_subunits as t
     set retired_release_id = target_id
   where t.retired_release_id is null
     and not exists (
       select 1 from private.catalog_staging as s
        where s.release_id = target_id and s.table_name = 'subunits' and s.row_key = t.subunit_key);

  update private.catalog_seat_outlines as t
     set retired_release_id = target_id
   where t.retired_release_id is null
     and not exists (
       select 1 from private.catalog_staging as s
        where s.release_id = target_id and s.table_name = 'seat_outlines' and s.row_key = t.outline_key);

  update private.catalog_contacts as t
     set retired_release_id = target_id
   where t.retired_release_id is null
     and not exists (
       select 1 from private.catalog_staging as s
        where s.release_id = target_id and s.table_name = 'contacts' and s.row_key = t.contact_key);

  update private.catalog_documents as t
     set retired_release_id = target_id
   where t.retired_release_id is null
     and not exists (
       select 1 from private.catalog_staging as s
        where s.release_id = target_id and s.table_name = 'documents' and s.row_key = t.document_key);

  update private.catalog_document_subunits as t
     set retired_release_id = target_id
   where t.retired_release_id is null
     and not exists (
       select 1 from private.catalog_staging as s
        where s.release_id = target_id and s.table_name = 'document_subunits' and s.row_key = t.document_key || '|' || t.subunit_key);

  -- A release without research tables retires every live research row: a
  -- release is a complete snapshot of everything it carries.
  update private.catalog_research_facts as t
     set retired_release_id = target_id
   where t.retired_release_id is null
     and not exists (
       select 1 from private.catalog_staging as s
        where s.release_id = target_id and s.table_name = 'research_facts' and s.row_key = t.fact_key);

  update private.catalog_research_categories as t
     set retired_release_id = target_id
   where t.retired_release_id is null
     and not exists (
       select 1 from private.catalog_staging as s
        where s.release_id = target_id and s.table_name = 'research_categories' and s.row_key = t.category_key);

  update private.catalog_research_figures as t
     set retired_release_id = target_id
   where t.retired_release_id is null
     and not exists (
       select 1 from private.catalog_staging as s
        where s.release_id = target_id and s.table_name = 'research_figures' and s.row_key = t.figure_key);

  select r.id
    into previous_id
    from private.catalog_releases as r
   where r.status = 'active';

  -- The retired release keeps its staging rows for a rollback, but not its
  -- verify stamp: activating it again needs a fresh catalog:verify.
  update private.catalog_releases as r
     set status = 'retired',
         verified_at = null,
         verified_sha256 = null
   where r.status = 'active';

  update private.catalog_releases as r
     set status = 'active',
         activated_at = pg_catalog.now()
   where r.id = target_id;

  delete from private.catalog_coverage as cov
   where cov.catalog_key is not null;

  insert into private.catalog_coverage (
    catalog_key, release_id, subunits, subunits_with_members, seat_outlines, documents, checklist, band, last_researched, country, subdivision, postal_code, language, timezone, locale_unknowns
  )
  select o.catalog_key,
         target_id,
         coalesce(sub.total, 0),
         coalesce(sub.with_members, 0),
         coalesce(seat.total, 0),
         pg_catalog.jsonb_build_object(
           'contract', coalesce(doc.contracts, 0),
           'bylaws', coalesce(doc.bylaws, 0),
           'form', coalesce(doc.forms, 0),
           'newsletter', coalesce(doc.newsletters, 0),
           'handbook', coalesce(doc.handbooks, 0),
           'other', coalesce(doc.others, 0)
         ),
         pg_catalog.jsonb_build_object(
           'website', o.website is not null,
           'publicContact', coalesce(contact.public_contacts, 0) > 0,
           'structure', coalesce(sub.total, 0) > 0,
           'seats', coalesce(seat.total, 0) > 0,
           'governingDocument', o.bylaws_url is not null or coalesce(doc.bylaws, 0) > 0,
           'contract', coalesce(doc.contracts, 0) > 0,
           'electionCadence', o.election_term_years is not null or o.next_election_on is not null,
           'hierarchy', coalesce(edge.total, 0) > 0
         ),
         case
           when coalesce(sub.total, 0) > 0 and coalesce(doc.total, 0) > 0 and o.members_reported is not null then 'deep'
           when coalesce(sub.total, 0) > 0 or coalesce(seat.total, 0) > 0 then 'structured'
           else 'basic'
         end,
         o.researched_on, o.country, o.subdivision, o.postal_code, o.language, o.timezone, o.locale_unknowns
    from private.catalog_organizations as o
    left join (
      select s.catalog_key, pg_catalog.count(*) as total,
             pg_catalog.count(*) filter (where s.members is not null) as with_members
        from private.catalog_subunits as s
       where s.retired_release_id is null
       group by s.catalog_key
    ) as sub on sub.catalog_key = o.catalog_key
    left join (
      select so.catalog_key, pg_catalog.count(*) as total
        from private.catalog_seat_outlines as so
       where so.retired_release_id is null
       group by so.catalog_key
    ) as seat on seat.catalog_key = o.catalog_key
    left join (
      select d.catalog_key, pg_catalog.count(*) as total,
             pg_catalog.count(*) filter (where d.doc_kind = 'contract') as contracts,
             pg_catalog.count(*) filter (where d.doc_kind = 'bylaws') as bylaws,
             pg_catalog.count(*) filter (where d.doc_kind = 'form') as forms,
             pg_catalog.count(*) filter (where d.doc_kind = 'newsletter') as newsletters,
             pg_catalog.count(*) filter (where d.doc_kind = 'handbook') as handbooks,
             pg_catalog.count(*) filter (where d.doc_kind = 'other') as others
        from private.catalog_documents as d
       where d.retired_release_id is null
       group by d.catalog_key
    ) as doc on doc.catalog_key = o.catalog_key
    left join (
      select c.catalog_key, pg_catalog.count(*) filter (where c.contact_kind <> 'website') as public_contacts
        from private.catalog_contacts as c
       where c.retired_release_id is null
       group by c.catalog_key
    ) as contact on contact.catalog_key = o.catalog_key
    left join (
      select ends.catalog_key, pg_catalog.count(*) as total
        from (
          select e.child_key as catalog_key from private.catalog_edges as e where e.retired_release_id is null
          union all
          select e.parent_key from private.catalog_edges as e where e.retired_release_id is null and e.parent_key is not null
        ) as ends
       group by ends.catalog_key
    ) as edge on edge.catalog_key = o.catalog_key
   where o.retired_release_id is null
     and o.duplicate_of is null;


  -- The live, non-retired row set must now be exactly the staged set.
  select pg_catalog.array_agg(live.table_name order by live.table_name)
    into mismatched_tables
    from (
      select 'organizations' as table_name, pg_catalog.count(*) as live_rows
        from private.catalog_organizations as t where t.retired_release_id is null
      union all
      select 'edges', pg_catalog.count(*) from private.catalog_edges as t where t.retired_release_id is null
      union all
      select 'subunits', pg_catalog.count(*) from private.catalog_subunits as t where t.retired_release_id is null
      union all
      select 'seat_outlines', pg_catalog.count(*) from private.catalog_seat_outlines as t where t.retired_release_id is null
      union all
      select 'contacts', pg_catalog.count(*) from private.catalog_contacts as t where t.retired_release_id is null
      union all
      select 'documents', pg_catalog.count(*) from private.catalog_documents as t where t.retired_release_id is null
      union all
      select 'document_subunits', pg_catalog.count(*) from private.catalog_document_subunits as t where t.retired_release_id is null
      union all
      select 'research_facts', pg_catalog.count(*) from private.catalog_research_facts as t where t.retired_release_id is null
      union all
      select 'identifiers', pg_catalog.count(*) from private.catalog_identifiers as t where t.retired_release_id is null
      union all
      select 'research_categories', pg_catalog.count(*) from private.catalog_research_categories as t where t.retired_release_id is null
      union all
      select 'research_figures', pg_catalog.count(*) from private.catalog_research_figures as t where t.retired_release_id is null
    ) as live
    left join (
      select s.table_name, pg_catalog.count(*) as staged_rows
        from private.catalog_staging as s
       where s.release_id = target_id
       group by s.table_name
    ) as staged on staged.table_name = live.table_name
   where live.live_rows <> coalesce(staged.staged_rows, 0);
  if mismatched_tables is not null then
    raise exception 'catalog activation left % out of step with the staged release', mismatched_tables;
  end if;

  -- Counts only: what this release added, retired and changed.
  diff := pg_catalog.jsonb_build_object(
    'organizationsAdded', (select pg_catalog.count(*) from private.catalog_organizations as o
                            where o.first_release_id = target_id and o.retired_release_id is null),
    'organizationsRetired', (select pg_catalog.count(*) from private.catalog_organizations as o
                              where o.retired_release_id = target_id),
    'organizationsChanged', (select pg_catalog.count(*) from private.catalog_organizations as o
                              where o.last_release_id = target_id and o.first_release_id <> target_id
                                and o.retired_release_id is null),
    'subunitsAdded', (select pg_catalog.count(*) from private.catalog_subunits as s
                       where s.first_release_id = target_id and s.retired_release_id is null),
    'subunitsRetired', (select pg_catalog.count(*) from private.catalog_subunits as s
                         where s.retired_release_id = target_id)
  );
  -- Research counts appear only when research rows were involved, so the
  -- diff of a release without research tables keeps its earlier shape.
  if exists (select 1 from private.catalog_staging as s
              where s.release_id = target_id and s.table_name in ('research_facts', 'research_categories'))
     or exists (select 1 from private.catalog_research_facts as f where f.retired_release_id = target_id)
     or exists (select 1 from private.catalog_research_categories as c where c.retired_release_id = target_id) then
    diff := diff || pg_catalog.jsonb_build_object(
      'researchFactsAdded', (select pg_catalog.count(*) from private.catalog_research_facts as f
                              where f.first_release_id = target_id and f.retired_release_id is null),
      'researchFactsRetired', (select pg_catalog.count(*) from private.catalog_research_facts as f
                                where f.retired_release_id = target_id),
      'researchCategoriesAdded', (select pg_catalog.count(*) from private.catalog_research_categories as c
                                   where c.first_release_id = target_id and c.retired_release_id is null),
      'researchCategoriesRetired', (select pg_catalog.count(*) from private.catalog_research_categories as c
                                     where c.retired_release_id = target_id)
    );
  end if;

  -- Typed figure counts appear only when figure rows were involved, so the
  -- diff of every earlier release keeps its shape.
  if exists (select 1 from private.catalog_staging as s
              where s.release_id = target_id and s.table_name = 'research_figures')
     or exists (select 1 from private.catalog_research_figures as g where g.retired_release_id = target_id) then
    diff := diff || pg_catalog.jsonb_build_object(
      'researchFiguresAdded', (select pg_catalog.count(*) from private.catalog_research_figures as g
                                where g.first_release_id = target_id and g.retired_release_id is null),
      'researchFiguresRetired', (select pg_catalog.count(*) from private.catalog_research_figures as g
                                  where g.retired_release_id = target_id)
    );
  end if;

  update private.catalog_releases as r
     set activation_diff = diff
   where r.id = target_id;

  -- Keep the staging rows of this release and of the one it retired (a
  -- rollback re-applies them); every other release must be loaded again.
  delete from private.catalog_staging as s
   where s.release_id <> target_id
     and s.release_id is distinct from previous_id;

  -- REQ-UNIONGROUND-CATALOG-DOCUMENTS-MEMBERS-ONLY-20261110: the registry
  -- websites linked to the catalog are judged again now that its documents
  -- are final. Unlike the rest of this function, this call also writes
  -- outside the catalog: it updates public.union_orgs.website.
  perform private.catalog_refresh_registry_websites();

  return diff;
end;
$function$;
revoke all on function private.catalog_activate_release(text) from public, anon, authenticated, service_role;

commit;

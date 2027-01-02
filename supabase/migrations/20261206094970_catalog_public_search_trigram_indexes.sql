-- PERF-UNIONGROUND-CATALOG-PUBLIC-SEARCH-SEQUENTIAL-SCAN-20261207 (#12719)
--
-- public.search_union_catalog_by_country filters live catalog organizations
-- by text with
--   o.name ilike pattern or o.city ilike pattern or o.search_text ilike pattern
-- (20261112185547_catalog_country_aware_bodies.sql). Only name had a trigram
-- index (catalog_org_name_trgm_idx), so the planner could not combine index
-- scans for the OR and read the whole table: a sequential scan of
-- private.catalog_organizations, 63 ms per predicate on the 34,725-row Europe
-- release set, growing with every country added.
--
-- Two trigram indexes with the same partial predicate as the name index give
-- each branch of the OR an index, so a selective pattern becomes a BitmapOr
-- of three bitmap index scans. No function, row or grant changes. On the
-- current size each index builds in about a second; CREATE INDEX holds a
-- SHARE lock on private.catalog_organizations meanwhile, which blocks only
-- catalog loads and activations, never public reads.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

create index catalog_org_city_trgm_idx on private.catalog_organizations
  using gin (city extensions.gin_trgm_ops) where retired_release_id is null;
create index catalog_org_search_text_trgm_idx on private.catalog_organizations
  using gin (search_text extensions.gin_trgm_ops) where retired_release_id is null;

comment on index private.catalog_org_city_trgm_idx is
  'Trigram index for the public catalog text search on city (search_union_catalog_by_country); with catalog_org_name_trgm_idx and catalog_org_search_text_trgm_idx it lets the name/city/search_text OR use a BitmapOr instead of a sequential scan (#12719).';
comment on index private.catalog_org_search_text_trgm_idx is
  'Trigram index for the public catalog text search on search_text (search_union_catalog_by_country); see catalog_org_city_trgm_idx (#12719).';

commit;

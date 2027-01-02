-- BUG-UNIONGROUND-AUDIT-WEB-FACTS-THAT-CONTRADICT-20261207 (#12777, U07-120):
-- Organization map > Connections listed demo Valley Human Services Union, the
-- organization the demo runs as, under "Offices not yet on Union Ground". An office
-- counts as on the platform only through a verified chapter binding, and each chapter
-- binds to its own chapter office (SAMPLE, Dec 7 2026: all six chapters verified to
-- their chapter offices; the parent union has no binding and cannot have one). The
-- list now leaves out the office named as the caller's own organization.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_partner_offices_not_on_platform(text,text,text,integer,integer)'::regprocedure))
      is distinct from 'bc33fb6126a7d27228f37983ab5e65df' then
    raise exception 'unreviewed predecessor: public.list_partner_offices_not_on_platform' using errcode = '55000';
  end if;
end;
$preflight$;

create or replace function public.list_partner_offices_not_on_platform(
  p_selected_hat text, p_chapter_id text, p_query text default null, p_limit integer default 25, p_offset integer default 0
)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  scope jsonb;
  chapter text;
  profile_state text;
  profile_sectors text[];
  clean_query text := nullif(pg_catalog.btrim(coalesce(p_query, '')), '');
  terms text[];
  size integer := least(greatest(coalesce(p_limit, 25), 1), 50);
  skip integer := greatest(coalesce(p_offset, 0), 0);
  page jsonb;
  own_name text;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  scope := private.partner_offer_chapter(p_selected_hat, p_chapter_id, array['steward','coordinator','advisor','admin','vp'], false);
  chapter := scope ->> 'chapter';
  -- #12777 (U07-120): a chapter binds only to its own chapter office, so the parent
  -- union an organization runs as can never carry a verified binding. It is this
  -- organization, on the platform by definition, never a partner "not yet" here.
  select pg_catalog.lower(pg_catalog.btrim(o.name)) into own_name
  from public.organizations o where o.id = (scope ->> 'organization')::uuid;
  if clean_query is not null and pg_catalog.char_length(clean_query) not between 2 and 80 then
    raise exception 'invalid query' using errcode = '22023';
  end if;
  -- Every word of a search must appear in the office's name, affiliation,
  -- designation, local number or city: names repeat heavily across locals.
  terms := case when clean_query is null then '{}'::text[] else pg_catalog.regexp_split_to_array(clean_query, '[[:space:]]+') end;
  select p.location_state, p.sector_keys into profile_state, profile_sectors
  from private.chapter_connection_profiles p where p.chapter_id = chapter;
  -- Without a search the list is the offices in the profile's state; a
  -- chapter with no published state gets none until it searches.
  if clean_query is null and profile_state is null then
    return pg_catalog.jsonb_build_object('rows', '[]'::jsonb, 'matchedOn', 'none', 'hasMore', false);
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'unionOrgId', u.id, 'name', u.name, 'affiliation', u.affiliation, 'designation', u.designation,
      'localNumber', u.local_number, 'city', u.city, 'state', u.state,
      'sector', u.sector_public_private, 'sectorTags', pg_catalog.to_jsonb(u.sector_tags),
      'notOnPlatform', true,
      'sameState', coalesce(profile_state is not null and u.state = profile_state, false),
      'sharedSectors', ranked.rank_sector,
      'openOffer', (select pg_catalog.jsonb_build_object('id', o.id, 'title', o.title, 'expiresAt', o.expires_at)
        from private.chapter_handshake_offers o
        where o.chapter_id = chapter and o.union_org_id = u.id and o.status = 'open' and o.expires_at > pg_catalog.now()),
      'invitationPending', exists (select 1 from private.chapter_partner_invitation_requests r
        where r.chapter_id = chapter and r.union_org_id = u.id and r.status = 'pending')
    ) order by ranked.rank_state desc, ranked.rank_sector desc, u.name, u.id), '[]'::jsonb)
  into page
  from (
    select u.id,
      coalesce(profile_state is not null and u.state = profile_state, false)::integer as rank_state,
      (select pg_catalog.count(*) from pg_catalog.unnest(u.sector_tags) t where t = any(coalesce(profile_sectors, '{}'::text[]))) as rank_sector
    from public.union_orgs u
    where private.catalog_registry_identity_visible(u.id)
      and not private.partner_office_on_platform(u.id)
      and pg_catalog.lower(pg_catalog.btrim(u.name)) is distinct from own_name
      and (case when clean_query is not null
            then not exists (select 1 from pg_catalog.unnest(terms) term
              where pg_catalog.concat_ws(' ', u.name, u.affiliation, u.designation, u.local_number, u.city) not ilike
                '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%')
            else u.state = profile_state end)
    order by rank_state desc, rank_sector desc, u.name, u.id
    limit size + 1 offset skip
  ) ranked
  join public.union_orgs u on u.id = ranked.id;
  -- One extra row was read to tell whether another page exists.
  return pg_catalog.jsonb_build_object(
    'matchedOn', case when clean_query is not null then 'name' else 'state' end,
    'hasMore', pg_catalog.jsonb_array_length(page) > size,
    'rows', case when pg_catalog.jsonb_array_length(page) > size then page - size else page end
  );
end;
$function$;

commit;

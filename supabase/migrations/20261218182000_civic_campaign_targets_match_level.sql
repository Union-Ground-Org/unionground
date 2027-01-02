-- REQ-UNIONGROUND-CIVIC-CAMPAIGN-TARGETS-MATCH-LEVEL-20261217 (#14547).
--
-- A campaign's target_offices matched an official by title alone, so a
-- statewide Treasurer target also reached a town Treasurer typed in by an
-- officer, and a national President target a village President. A target may
-- now name its level as "level:Title" (national, statewide, legislative or
-- local). This migration ships first and accepts both forms; the officer's
-- picker on the website and both apps keeps storing plain titles until a
-- later change (#14547, second part) stores the qualified form, so a
-- qualified target is never saved before this check can match it. A plain
-- title keeps matching by title alone, so no stored campaign changes, and an
-- empty list still reaches every official.
--
-- The official's level comes from civic_member_officials_keyed.district_level
-- and office, derived exactly as src/features/civic/levels.js
-- officialTargetLevel does: district_level 'local' (every officer-entered
-- official) is local whatever its title; then national for district_level
-- 'federal', an office starting "U.S." (a U.S. Senator hangs off the state
-- row) or President, Vice President, U.S. Senator or U.S. Representative;
-- then legislative for state_upper and state_lower; then statewide for
-- state. Any other level matches no qualified target. A qualified entry
-- never matches as a plain title, so an office typed as "statewide:Treasurer"
-- gains nothing. A qualified entry admits only officials its plain title
-- would admit, at one level, so no entry is looser than a title.
--
-- 1. civic_member_messages_insert_own: the same check with the level-aware
--    target clause (alter policy keeps its command, role and name).
-- 2. public.get_compass_ai_context: copied unchanged from
--    20261013040000_compass_source_organization_scope.sql except that the
--    civic kind's official also carries district_level, which the drafting
--    endpoint (api/civic-draft.js) needs to apply the same match. CREATE OR
--    REPLACE keeps its grants and comment; no later migration alters it.
--
-- Rollback: re-run the policy's previous check,
--   alter policy civic_member_messages_insert_own on public.civic_member_messages
--     with check (user_id = (select auth.uid()) and exists (select 1
--       from public.civic_campaigns campaign
--       join public.civic_member_officials_keyed official
--         on official.user_id = (select auth.uid())
--        and official.official_key = civic_member_messages.official_key
--       where campaign.id = civic_member_messages.campaign_id
--         and campaign.status = 'active'
--         and public.civic_is_org_member(campaign.org_id)
--         and (cardinality(campaign.target_offices) = 0
--              or official.office = any (campaign.target_offices))));
-- restore its comment ('Admits a member to save a message only in their own
-- name, only into an active campaign of a chapter they belong to, and only to
-- one of their own resolved officials whose office the campaign targets.'),
-- and re-run the get_compass_ai_context definition from 20261013040000. Do
-- that only while no website or app build stores qualified targets (or
-- after rolling those back too): under the old check a qualified target
-- matches nobody, so a campaign created with one refuses every letter until
-- it is edited.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter policy civic_member_messages_insert_own on public.civic_member_messages
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.civic_campaigns campaign
      join public.civic_member_officials_keyed official
        on official.user_id = (select auth.uid())
       and official.official_key = civic_member_messages.official_key
      where campaign.id = civic_member_messages.campaign_id
        and campaign.status = 'active'
        and public.civic_is_org_member(campaign.org_id)
        and (cardinality(campaign.target_offices) = 0
             or exists (
               select 1
               from unnest(campaign.target_offices) as target(entry)
               where (target.entry !~ '^(national|statewide|legislative|local):'
                      and target.entry = official.office)
                  or target.entry = (case
                       when official.district_level = 'local' then 'local'
                       when official.district_level = 'federal'
                         or official.office like 'U.S.%'
                         or official.office in ('President', 'Vice President', 'U.S. Senator', 'U.S. Representative') then 'national'
                       when official.district_level in ('state_upper', 'state_lower') then 'legislative'
                       when official.district_level = 'state' then 'statewide'
                     end) || ':' || official.office))));

comment on policy civic_member_messages_insert_own on public.civic_member_messages is
  '#14547: new letters only in the member''s own name, into an active campaign of a chapter the member belongs to, to one of the member''s own officials (civic_member_officials_keyed) the campaign targets: any official when target_offices is empty, by title for a plain entry, and by level and title for a "level:Title" entry.';

create or replace function public.get_compass_ai_context(p_kind text, p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  org uuid := private.compass_context_organization();
  data jsonb; campaign jsonb; official jsonb; address jsonb; bill jsonb;
begin
  if p_kind = 'portal' then
    data := public.get_member_guide_context();
  elsif p_kind = 'lexical' then
    select coalesce(pg_catalog.jsonb_agg(projected.source order by r.ordinal), '[]'::jsonb) into data
    from public.search_member_kb(p_args ->> 'p_query', 4) with ordinality r(source_id, kind, title, ref, snippet, ordinal)
    cross join lateral (select private.compass_classified_source(pg_catalog.to_jsonb(r) - 'ordinal') as source) projected
    where projected.source is not null;
  elsif p_kind = 'hybrid' then
    select coalesce(pg_catalog.jsonb_agg(projected.source order by r.ordinal), '[]'::jsonb) into data
    from public.search_member_kb_hybrid(p_args ->> 'p_query', (p_args ->> 'p_embedding')::extensions.vector, 4) with ordinality r(source_id, kind, title, ref, snippet, ordinal)
    cross join lateral (select private.compass_classified_source(pg_catalog.to_jsonb(r) - 'ordinal') as source) projected
    where projected.source is not null;
  elsif p_kind = 'hybrid_ready' then
    -- The semantic lane's own gates, without a query vector: one current chunk
    -- of an eligible article in the active organization's scope is enough.
    select pg_catalog.to_jsonb(exists (
      select 1
      from public.member_kb_article_embeddings e
      join public.member_kb_articles a on a.id = e.article_id
      where a.compass_organization_id = org
        and e.compass_organization_id = org
        and e.model = 'bge-m3'
        and e.digest = 'sha256:7907646426070047a77226ac3e684fbbe8410524f7b4a74d02837e43f2146bab'
        and private.compass_article_scope_current(a)
        and private.compass_scope_specificity(a.compass_organization_id, a.compass_scope_path, a.compass_scope_level) > 0
        and not a.is_sample
        and a.status = 'published'
        and a.verified_by is not null
        and a.verified_at is not null
        and private.knowledge_article_content_current(a)
        and private.compass_article_classification_current(a)
        and e.compass_scope_path = a.compass_scope_path
        and e.classification_sha256 = a.compass_classification ->> 'input_sha256'
        and e.body_sha256 = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(a.body, 'UTF8')), 'hex')
    )) into data;
  elsif p_kind = 'briefing' then
    -- The thread must belong to the organization this envelope is labelled
    -- with; an owner or staff read in another organization is not enough.
    if p_args ->> 'p_source_kind' in ('private', 'channel', 'task')
       and not private.compass_source_in_organization(p_args ->> 'p_source_kind', (p_args ->> 'p_target_id')::uuid, org) then
      raise exception 'not found' using errcode = 'P0002';
    end if;
    data := public.get_message_briefing_context(p_args ->> 'p_source_kind', (p_args ->> 'p_target_id')::uuid);
  elsif p_kind = 'civic' then
    select pg_catalog.jsonb_build_object('id', c.id, 'topic', c.topic, 'summary', c.summary,
      'talking_points', c.talking_points, 'union_position', c.union_position, 'bill_key', c.bill_key,
      'target_offices', c.target_offices) into campaign
    from public.civic_campaigns c where c.id = (p_args ->> 'campaignId')::uuid and c.status = 'active'
      and private.compass_source_in_organization('civic', c.id, org);
    select pg_catalog.jsonb_build_object('full_name', o.full_name, 'office', o.office, 'district_level', o.district_level) into official
    from public.civic_member_officials_keyed o
    where o.user_id = (select auth.uid()) and o.official_key = p_args ->> 'officialKey' limit 1;
    select pg_catalog.jsonb_build_object('city', a.city, 'state', a.state) into address
    from public.civic_member_addresses a limit 1;
    select pg_catalog.jsonb_build_object('identifier', b.identifier, 'title', b.title) into bill
    from public.civic_bills b where b.bill_key = campaign ->> 'bill_key' limit 1;
    data := pg_catalog.jsonb_build_object('campaign', campaign, 'official', official,
      'address', coalesce(address, '{}'::jsonb), 'bill', bill);
  else raise exception 'context kind invalid' using errcode = '22023';
  end if;
  if p_kind in ('lexical', 'hybrid') then
    return pg_catalog.jsonb_build_object('organization_id', org, 'data', data,
      'scope', private.compass_retrieval_scope_summary(p_args ->> 'p_query', data));
  end if;
  return pg_catalog.jsonb_build_object('organization_id', org, 'data', data);
end;
$$;

notify pgrst, 'reload schema';
commit;

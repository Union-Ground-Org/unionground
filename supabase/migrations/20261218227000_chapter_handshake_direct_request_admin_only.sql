-- Chapter handshake direct request admin only.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
-- The hosted runner applies under an empty search_path; replay the same way.
set local search_path = pg_catalog;

CREATE OR REPLACE FUNCTION public.request_chapter_handshake(p_partner_org_id text, p_title text, p_purpose text, p_data_scope text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  chapter text := private.current_member_chapter();
  receiving text;
  created public.chapter_handshakes%rowtype;
  prior_event public.chapter_handshake_events%rowtype;
  caller_organization uuid;
begin
  if caller is null or chapter is null
     or not private.member_has_chapter_staff_grant(chapter, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_idempotency_key is null or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title,''))) not between 1 and 160
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_purpose,''))) not between 1 and 4000
     or p_data_scope not in ('docs_only','no_member_data','aggregate_only') then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  -- An unverified self-created organization cannot hand-shake, so it gets
  -- the not-onboarded answer before any registry binding is read: the answer
  -- never depends on whether the partner has a verified binding. A legacy
  -- chapter with no organization keeps its previous behaviour.
  caller_organization := private.current_member_organization();
  if caller_organization is not null
     and not private.organization_clears_signup_boundary(caller_organization) then
    raise exception 'partner is not onboarded for two-sided requests' using errcode = '22023';
  end if;
  select b.chapter_id into receiving
  from public.chapter_union_org_bindings b
  where b.union_org_id = p_partner_org_id and b.status = 'verified'
    and private.catalog_registry_identity_visible(p_partner_org_id)
    and exists (select 1 from public.chapters c where c.id = b.chapter_id
      and (c.organization_id = caller_organization
        or private.organization_visible_in_directory(c.organization_id)
        or (c.organization_id is null and not exists (select 1 from private.bot_production_marks m
          where m.kind = 'chapter' and m.record_id = c.id))));
  if receiving is null or receiving = chapter then
    raise exception 'partner is not onboarded for two-sided requests' using errcode = '22023';
  end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.chapter_handshake_events used
    where used.idempotency_key = p_idempotency_key and used.actor = caller and used.actor_chapter_id = chapter) then
    p_idempotency_key := private.scoped_operation_key('chapter-handshake', chapter || ':' || caller::text, p_idempotency_key, (select c.organization_id from public.chapters c where c.id=chapter), caller);
  end if;

  select * into prior_event from public.chapter_handshake_events e
  where e.idempotency_key = p_idempotency_key and e.actor = caller and e.actor_chapter_id = chapter;
  if found then
    select h.* into created from public.chapter_handshakes h
    where h.id = prior_event.handshake_id;
    if prior_event.transition <> 'requested' or prior_event.actor <> caller
       or created.chapter_id <> chapter or created.receiving_chapter_id <> receiving
       or created.partner_org_id <> p_partner_org_id
       or created.title <> pg_catalog.btrim(p_title)
       or created.purpose <> pg_catalog.btrim(p_purpose)
       or created.data_scope <> p_data_scope then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    return pg_catalog.to_jsonb(created);
  end if;
  insert into public.chapter_handshakes
    (chapter_id, receiving_chapter_id, partner_org_id, title, purpose, data_scope,
     status, requested_by, requested_at)
  values (chapter, receiving, p_partner_org_id, pg_catalog.btrim(p_title),
    pg_catalog.btrim(p_purpose), p_data_scope, 'requested', caller, pg_catalog.clock_timestamp())
  returning * into created;
  insert into public.chapter_handshake_events
    (handshake_id, idempotency_key, actor, actor_chapter_id, transition, from_status, to_status)
  values (created.id, p_idempotency_key, caller, chapter, 'requested', 'draft', 'requested');
  perform private.notify_handshake_staff(receiving, 'Partnership request received',
    'An authorized chapter sent a two-sided partnership request for review.');
  return pg_catalog.to_jsonb(created);
end;
end;
$function$;

create or replace function public.request_chapter_connection_handshake(
  p_selected_hat text,
  p_chapter_id text,
  p_target_chapter_id text,
  p_title text,
  p_purpose text,
  p_data_scope text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  org uuid;
  chapter text;
  target text;
  partner text;
  registry_epoch bigint;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  org := private.mi1_require_selected_organization();
  chapter := private.chapter_connection_require_chapter(org, p_chapter_id);
  perform private.chapter_connection_require_hat(org, p_selected_hat, chapter,
    array['admin']);
  if chapter is distinct from private.current_member_chapter()
     or not private.member_has_chapter_staff_grant(chapter, array[p_selected_hat]) then
    raise exception 'select the source chapter before requesting a handshake' using errcode = '42501';
  end if;
  if p_idempotency_key is null
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title,''))) not between 1 and 160
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_purpose,''))) not between 1 and 4000
     or p_data_scope is null or p_data_scope not in ('docs_only','no_member_data','aggregate_only') then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  target := nullif(pg_catalog.btrim(coalesce(p_target_chapter_id, '')), '');
  if target is null or target = chapter then
    raise exception 'target chapter unavailable' using errcode = '22023';
  end if;
  -- An unverified self-created organization cannot hand-shake: it gets the
  -- legacy not-onboarded answer before any published profile or registry
  -- binding is read, so the answer never depends on the target.
  if not private.organization_clears_signup_boundary(org) then
    raise exception 'partner is not onboarded for two-sided requests' using errcode = '22023';
  end if;

  -- Serialize retries before taking the registry lock. The legacy event's
  -- globally unique key remains the durable idempotency authority.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_idempotency_key::text, 509281));
  -- Every eligibility dependency advances this row in the existing registry
  -- triggers. SHARE prevents a withdrawal/hide/rebind/quarantine from
  -- committing between the following fresh read and the legacy request.
  -- Do not take target-row locks: registry writers lock those before epoch.
  select e.epoch into registry_epoch
  from private.chapter_connection_registry_epoch e where e.singleton for share;
  if registry_epoch is null then
    raise exception 'target chapter unavailable' using errcode = '22023';
  end if;
  select b.union_org_id into partner
  from private.chapter_connection_profiles p
  join public.chapters c on c.id = p.chapter_id and c.organization_id = p.organization_id
  join public.organizations o on o.id = p.organization_id and o.status = 'active'
  join public.chapter_union_org_bindings b on b.chapter_id = p.chapter_id and b.status = 'verified'
  join public.union_orgs u on u.id = b.union_org_id
  where p.chapter_id = target
    and p.publication_status = 'published'
    and (c.organization_id = org or private.organization_visible_in_directory(c.organization_id))
    and private.catalog_registry_identity_visible(u.id)
    and p.expires_at > pg_catalog.clock_timestamp()
    and not exists (
      select 1 from private.chapter_connection_hides h
      where (h.chapter_id = chapter and h.hidden_chapter_id = target)
         or (h.chapter_id = target and h.hidden_chapter_id = chapter)
    );
  if partner is null then
    raise exception 'target chapter unavailable' using errcode = '22023';
  end if;
  -- union_org_id is UNIQUE in chapter_union_org_bindings. Under the registry
  -- lock the legacy resolver must select this exact receiving chapter.
  return public.request_chapter_handshake(partner, p_title, p_purpose, p_data_scope, p_idempotency_key);
end;
$function$;

create or replace function private.chapter_connection_workspace(
  p_organization_id uuid,
  p_chapter_id text,
  p_can_publish boolean
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
declare
  row_data private.chapter_connection_profiles%rowtype;
  chapter_name text;
  has_row boolean;
  quarter record;
  latest_period text;
  latest_frozen_at timestamptz;
  profile jsonb;
  draft jsonb;
  analysis jsonb;
begin
  select c.name into chapter_name from public.chapters c where c.id = p_chapter_id;
  select * into row_data
  from private.chapter_connection_profiles p
  where p.chapter_id = p_chapter_id and p.organization_id = p_organization_id;
  has_row := found;

  profile := case
    when has_row
      and row_data.publication_status = 'published'
      and row_data.expires_at > pg_catalog.now()
    then private.chapter_connection_profile_projection(row_data, chapter_name)
    else null
  end;

  draft := case when has_row then pg_catalog.jsonb_build_object(
    'kind', row_data.kind,
    'location', pg_catalog.jsonb_build_object(
      'country', row_data.location_country,
      'state', row_data.location_state,
      'metro', row_data.location_metro
    ),
    'sectorKeys', pg_catalog.to_jsonb(row_data.sector_keys),
    'expertiseOffered', pg_catalog.to_jsonb(row_data.expertise_offered),
    'declaredIssueKeys', pg_catalog.to_jsonb(row_data.declared_issue_keys),
    'declaredLocalKey', row_data.declared_local_key,
    'declaredUnionFamilyKey', row_data.declared_union_family_key,
    'shareAnalyzedIssues', row_data.share_analyzed_issues,
    'profileRevision', row_data.profile_revision,
    'publication', pg_catalog.jsonb_build_object(
      'status', row_data.publication_status,
      'version', row_data.publication_version,
      'publishedAt', row_data.published_at,
      'expiresAt', row_data.expires_at,
      'withdrawnAt', row_data.withdrawn_at,
      'expired', row_data.publication_status = 'published' and row_data.expires_at <= pg_catalog.now()
    ),
    'consent', pg_catalog.jsonb_build_object(
      'version', row_data.consent_version,
      'recordedAt', row_data.consent_recorded_at,
      'hat', row_data.consent_hat
    ),
    'updatedAt', row_data.updated_at
  ) else null end;

  select * into quarter from private.chapter_connection_previous_quarter();
  select r.period_key, r.frozen_at into latest_period, latest_frozen_at
  from private.chapter_connection_aggregate_runs r
  where r.chapter_id = p_chapter_id
  order by r.period_key desc
  limit 1;
  analysis := pg_catalog.jsonb_build_object(
    'nextPeriodKey', quarter.period_key,
    'nextPeriodFrozen', exists (
      select 1 from private.chapter_connection_aggregate_runs r
      where r.chapter_id = p_chapter_id and r.period_key = quarter.period_key
    ),
    'latest', case when latest_period is null then null else pg_catalog.jsonb_build_object(
      'periodKey', latest_period,
      'frozenAt', latest_frozen_at,
      'topics', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('key', a.topic_key, 'band', a.band) order by a.topic_key)
        from private.chapter_connection_issue_aggregates a
        where a.chapter_id = p_chapter_id and a.period_key = latest_period
      ), '[]'::jsonb)
    ) end
  );

  return pg_catalog.jsonb_build_object(
    'organizationId', p_organization_id,
    'chapterId', p_chapter_id,
    'chapterName', chapter_name,
    'profile', profile,
    'draft', draft,
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', c.id, 'name', c.name) order by c.order_index, c.name, c.id)
      from public.chapters c
      where c.organization_id = p_organization_id
    ), '[]'::jsonb),
    'canPublish', coalesce(p_can_publish, false),
    'canRequestHandshake', coalesce(
      p_chapter_id = private.current_member_chapter()
      and private.member_has_chapter_staff_grant(p_chapter_id, array['admin']),
      false
    ),
    'hiddenChapterIds', coalesce((
      select pg_catalog.jsonb_agg(h.hidden_chapter_id order by h.hidden_chapter_id)
      from private.chapter_connection_hides h
      where h.chapter_id = p_chapter_id
    ), '[]'::jsonb),
    'analysis', analysis,
    'taxonomy', pg_catalog.jsonb_build_object(
      'issueKeys', pg_catalog.to_jsonb(private.chapter_connection_issue_keys()),
      'sectorKeys', pg_catalog.to_jsonb(private.chapter_connection_sector_keys()),
      'expertiseKeys', pg_catalog.to_jsonb(private.chapter_connection_expertise_keys()),
      'bands', pg_catalog.jsonb_build_array('some', 'many', 'most'),
      'consentVersion', private.chapter_connection_consent_version(),
      'publicationDays', private.chapter_connection_publication_days()
    )
  );
end;
$function$;

do $assert_handshake_request_admin_only$
begin
  if pg_catalog.strpos((select p.prosrc from pg_catalog.pg_proc p
       where p.oid = 'public.request_chapter_handshake(text,text,text,text,uuid)'::pg_catalog.regprocedure),
       'member_has_chapter_staff_grant(chapter, array[''admin''])') = 0
     or pg_catalog.strpos((select p.prosrc from pg_catalog.pg_proc p
       where p.oid = 'public.request_chapter_connection_handshake(text,text,text,text,text,text,uuid)'::pg_catalog.regprocedure),
       'array[''steward''') > 0
     or pg_catalog.strpos((select p.prosrc from pg_catalog.pg_proc p
       where p.oid = 'private.chapter_connection_workspace(uuid,text,boolean)'::pg_catalog.regprocedure),
       'member_has_chapter_staff_grant(p_chapter_id, array[''admin''])') = 0 then
    raise exception 'chapter handshake request is not admin only';
  end if;
end;
$assert_handshake_request_admin_only$;
notify pgrst, 'reload schema';
commit;

-- BUG-UNIONGROUND-CHAPTERLESS-ADMIN-CANNOT-ACCEPT-UPDATED-TERMS-20261202 (#11526)
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(
    'public.record_legal_acceptance(jsonb,text,boolean)'::regprocedure
  )) is distinct from 'f9895c4f8b4697d627ab47697ecb0f1c' then
    raise exception 'unreviewed predecessor: public.record_legal_acceptance(jsonb,text,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'private.current_mobile_staff_organization()'::regprocedure)
    is distinct from '34858f2d59905e66aaf7c8570621635f' then
    raise exception 'unreviewed helper body: private.current_mobile_staff_organization()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'private.has_organization_role(uuid,text[])'::regprocedure)
    is distinct from '7cf1397390cf92ae5a93ea8e9d0361f5' then
    raise exception 'unreviewed helper body: private.has_organization_role(uuid,text[])' using errcode = '55000';
  end if;
end;
$predecessors$;

-- Existing chapter receipts retain their evidence and retry key. The optional
-- organization UUID records the organization as it was at acceptance, so
-- deleting an organization or chapter cannot erase that part of the record.
-- The existing account deletion trigger still removes receipts by user ID.
alter table private.legal_acceptances
  add column organization_id uuid,
  alter column chapter_id drop not null,
  add constraint legal_acceptances_scope_check check (
    (chapter_id is not null and organization_id is null)
    or (chapter_id is null and organization_id is not null and source = 'signin')
  );

create unique index legal_acceptances_organization_event_once
  on private.legal_acceptances (user_id, organization_id, instrument_versions, source)
  where chapter_id is null;

create or replace function public.record_legal_acceptance(
  p_versions jsonb,
  p_residence_state text,
  p_age_attested boolean
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  chapter text;
  organization uuid;
  versions jsonb;
  age_rule text;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  age_rule := private.residence_age_rule(p_residence_state);
  if age_rule is null then
    raise exception 'residence state required' using errcode = '22023';
  end if;
  if p_age_attested is not true then
    raise exception 'age attestation required' using errcode = '22023';
  end if;
  versions := private.legal_acceptance_versions(p_versions);
  -- The case-graph gate and profile lock serialize with account deletion.
  select p.chapter_id into chapter from public.member_profiles p where p.id = caller for key share;
  if not found then
    raise exception 'organization required' using errcode = '22023';
  end if;

  if chapter is null then
    -- With no selected chapter, this resolves only a single active
    -- organization. Use the same Admin authority as Organization & chapters.
    organization := private.current_mobile_staff_organization();
    if not private.has_organization_role(organization, array['admin']) then
      raise exception 'organization required' using errcode = '22023';
    end if;
    insert into private.legal_acceptances
      (user_id, organization_id, terms_version, instrument_versions, source,
       residence_state, adult_attested, band_attested)
    values (
      caller, organization, versions ->> 'terms-of-use', versions, 'signin',
      p_residence_state, age_rule = 'adult', age_rule = 'band'
    )
    on conflict (user_id, organization_id, instrument_versions, source) where chapter_id is null
    do update set residence_state = excluded.residence_state,
                  adult_attested = excluded.adult_attested,
                  band_attested = excluded.band_attested
    where private.legal_acceptances.residence_state is distinct from excluded.residence_state;
  else
    insert into private.legal_acceptances
      (user_id, chapter_id, terms_version, instrument_versions, source,
       residence_state, adult_attested, band_attested)
    values (
      caller, chapter, versions ->> 'terms-of-use', versions, 'signin',
      p_residence_state, age_rule = 'adult', age_rule = 'band'
    )
    on conflict (user_id, chapter_id, instrument_versions, source) do update
      set residence_state = excluded.residence_state,
          adult_attested = excluded.adult_attested,
          band_attested = excluded.band_attested
      where private.legal_acceptances.residence_state is distinct from excluded.residence_state;
  end if;
  return pg_catalog.jsonb_build_object('recorded', true, 'chapterId', chapter);
end;
$function$;

comment on column private.legal_acceptances.organization_id is
  '#11526: organization scope recorded at sign-in for an Administrator without a selected chapter. Existing chapter receipts keep their own scope.';
comment on function public.record_legal_acceptance(jsonb, text, boolean) is
  '#11526: records the caller''s own clickwrap receipt with its residence and age attestation, attributed to the selected chapter or to the single eligible organization of a chapterless Administrator. Retries keep the first acceptance time.';
comment on function public.get_my_legal_acceptance_state() is
  '#11526: self-only gate read. The highest accepted version of each instrument can come from either a chapter-scoped or an organization-scoped receipt.';

commit;

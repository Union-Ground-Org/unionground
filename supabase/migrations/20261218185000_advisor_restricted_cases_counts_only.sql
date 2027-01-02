-- Advisor restricted cases counts only.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.member_case_row_visible(public.member_cases)'::regprocedure)) is distinct from '25268911e4badb1645939107bc99c630' then
    raise exception 'unreviewed predecessor: private.member_case_row_visible(public.member_cases)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.casework_staff_can_access(uuid)'::regprocedure)) is distinct from 'af1b2ca5d8d3df383d40030139ce1923' then
    raise exception 'unreviewed predecessor: private.casework_staff_can_access(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.can_read_restricted_case(uuid,uuid)'::regprocedure)) is distinct from '8bee2b4bef082b1be8d342f3470833b4' then
    raise exception 'unreviewed predecessor: private.can_read_restricted_case(uuid,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.casework_reminder_owner_can_read(uuid,uuid)'::regprocedure)) is distinct from '23b81bce77128e0bbdd24b731f133888' then
    raise exception 'unreviewed predecessor: private.casework_reminder_owner_can_read(uuid,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.account_lifecycle_retained_case_scope_allows(text,text,text)'::regprocedure)) is distinct from '12fa5f3075e9d297dd9ddc57cf512a73' then
    raise exception 'unreviewed predecessor: private.account_lifecycle_retained_case_scope_allows(text,text,text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.search_member_cases(text,integer)'::regprocedure)) is distinct from '8c1a6ee81c06ebfbe3e44ebeded47876' then
    raise exception 'unreviewed predecessor: private.search_member_cases(text,integer)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_advisor_desk_trends(text,integer)'::regprocedure)) is distinct from '564b8f0850870b2ee1a28e494d83c468' then
    raise exception 'unreviewed predecessor: public.get_advisor_desk_trends(text,integer)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_coordinator_kpis()'::regprocedure)) is distinct from '5560a955b13287804d8254946ffb8332' then
    raise exception 'unreviewed predecessor: public.get_coordinator_kpis()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_coordinator_desk_trends(text,integer)'::regprocedure)) is distinct from '7011cf5985bd594fc7ed8cde0e91c65b' then
    raise exception 'unreviewed predecessor: public.get_coordinator_desk_trends(text,integer)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.organization_analytics_readable_cases(uuid,timestamp with time zone,timestamp with time zone)'::regprocedure)) is distinct from 'dc509f453b9700826138b8149a74e4bd' then
    raise exception 'unreviewed predecessor: private.organization_analytics_readable_cases(uuid,timestamp with time zone,timestamp with time zone)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_organization_analytics_workspace()'::regprocedure)) is distinct from '17bcda320a6479725c7cc4a36861eca4' then
    raise exception 'unreviewed predecessor: public.get_organization_analytics_workspace()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_contract_clause_grievance_counts()'::regprocedure)) is distinct from '6486d12ee8d475aed04432d9f179e525' then
    raise exception 'unreviewed predecessor: public.list_contract_clause_grievance_counts()' using errcode = '55000';
  end if;
  if (select p.qual from pg_catalog.pg_policies p
      where p.schemaname = 'public' and p.tablename = 'casework_audit_events'
        and p.policyname = 'casework_audit_events_staff_read') is distinct from
     '(private.has_organization_role(organization_id, ARRAY[''advisor''::text, ''admin''::text, ''vp''::text]) OR (private.has_organization_role(organization_id, ARRAY[''coordinator''::text]) AND ((case_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.member_cases c
  WHERE (c.id = casework_audit_events.case_id))))) OR ((case_id IS NOT NULL) AND private.casework_staff_can_read(case_id)) OR ((case_id IS NULL) AND private.account_lifecycle_retained_case_scope_allows(''casework_audit''::text, (id)::text, chapter_id)))' then
    raise exception 'unreviewed predecessor: policy casework_audit_events_staff_read' using errcode = '55000';
  end if;
  if exists(select 1 from private.account_lifecycle_trigger_review reviewed
      join pg_catalog.pg_proc p
        on reviewed.schema_name = p.pronamespace::regnamespace::text
       and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
     where reviewed.kind = 'function' and reviewed.table_name = ''
       and p.oid = any(array[
         'private.casework_staff_can_access(uuid)'::regprocedure
       ]::regprocedure[])
       and reviewed.definition_hash is distinct from pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))) then
    raise exception 'stale trigger receipt on a #14655 helper' using errcode = '55000';
  end if;
end;
$predecessor$;

-- private.member_case_row_visible(public.member_cases): the restriction is cleared by owner, assigned steward or coordinator, Admin, VP or an access grant; no longer by an Advisor.
CREATE OR REPLACE FUNCTION private.member_case_row_visible(p_case public.member_cases)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select private.case_scope_and_identity_allowed(p_case) and (
    not p_case.is_restricted
    or p_case.user_id = (select auth.uid())
    or (p_case.steward_user_id = (select auth.uid()) and public.member_has_role(array['steward']))
    or p_case.coordinator_user_id = (select auth.uid())
    or private.has_organization_role(p_case.organization_id, array['admin','vp'])
    or private.casework_actor_has_active_grant(p_case.id))
  );
end;
$function$;

-- private.casework_staff_can_access(uuid): scope still admits an organization Advisor; the restriction clause no longer does.
CREATE OR REPLACE FUNCTION private.casework_staff_can_access(p_case_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select exists(select 1 from public.member_cases c where c.id=p_case_id
    and c.organization_id is not null and c.chapter_id is not null
    and private.case_scope_and_identity_allowed(c)
    and (
      (private.actor_has_chapter_staff_role((select auth.uid()),c.chapter_id)
        and (c.steward_user_id=(select auth.uid()) or c.coordinator_user_id=(select auth.uid())
          or public.staff_can_see_user(c.user_id,'coordinator')
          or private.has_organization_role(c.organization_id,array['advisor','admin','vp']))
        and (not c.is_restricted or c.steward_user_id=(select auth.uid()) or c.coordinator_user_id=(select auth.uid())
          or private.has_organization_role(c.organization_id,array['admin','vp'])
          or private.casework_actor_has_active_grant(c.id)))
      or (c.organization_id=private.current_member_organization()
        and private.actor_role_covers_member((select auth.uid()),c.chapter_id,'coordinator',c.user_id,true)
        and (not c.is_restricted or c.coordinator_user_id=(select auth.uid()) or private.casework_actor_has_active_grant(c.id)))
    ))
  );
end;
$function$;

-- private.can_read_restricted_case(uuid,uuid): restriction clause: Admin and VP, not Advisor.
CREATE OR REPLACE FUNCTION private.can_read_restricted_case(p_organization_id uuid, p_case_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null
    and p_organization_id is not null
    and p_case_id is not null
    and private.is_organization_member(p_organization_id)
    and exists (
      select 1 from public.member_cases mc
      where mc.id = p_case_id and mc.learning_undone_at is null and mc.organization_id = p_organization_id
        and (
          private.has_organization_role(p_organization_id, array['admin', 'vp'])
          or (
            mc.steward_user_id = (select auth.uid())
            and (
              private.has_organization_role(p_organization_id, array['steward'])
              or exists (
                select 1 from public.member_role_chapters rc
                where rc.user_id = (select auth.uid()) and rc.chapter_id = mc.chapter_id
                  and rc.role = 'steward'
              )
            )
          )
          or private.has_organization_role(p_organization_id, array['coordinator'])
          or exists (
            select 1 from public.member_role_chapters rc
            where rc.user_id = (select auth.uid()) and rc.chapter_id = mc.chapter_id
              and rc.role = 'coordinator'
          )
        )
        and (
          not mc.is_restricted
          or mc.steward_user_id = (select auth.uid())
          or mc.coordinator_user_id = (select auth.uid())
          or private.has_organization_role(p_organization_id, array['admin', 'vp'])
          or exists (
            select 1 from public.casework_access_grants g
            where g.case_id = mc.id and g.organization_id = mc.organization_id
              and g.grantee_user_id = (select auth.uid()) and g.revoked_at is null
          )
        )
    )
$function$;

-- private.casework_reminder_owner_can_read(uuid,uuid): restriction clause reads Admin and VP grants only.
CREATE OR REPLACE FUNCTION private.casework_reminder_owner_can_read(p_owner uuid, p_case_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with org_staff as (
    select c.id as case_id,
      exists (
        select 1
        from public.organizations o
        join public.organization_memberships m
          on m.organization_id = o.id and m.user_id = p_owner and m.status = 'active'
        join public.organization_role_grants g
          on g.organization_id = o.id and g.user_id = p_owner and g.role in ('advisor', 'admin', 'vp')
        where o.id = c.organization_id
          and o.status = 'active'
          and (not private.staff_mfa_required(o.id) or private.has_second_factor(p_owner))
      ) as elevated,
      exists (
        select 1
        from public.organizations o
        join public.organization_memberships m
          on m.organization_id = o.id and m.user_id = p_owner and m.status = 'active'
        join public.organization_role_grants g
          on g.organization_id = o.id and g.user_id = p_owner and g.role in ('admin', 'vp')
        where o.id = c.organization_id
          and o.status = 'active'
          and (not private.staff_mfa_required(o.id) or private.has_second_factor(p_owner))
      ) as restriction_elevated
    from public.member_cases c
    where c.id = p_case_id and c.learning_undone_at is null and private.actor_case_scope_and_identity_allowed(p_owner,c)
  )
  select p_owner is not null and exists (
    select 1
    from public.member_cases c
    join org_staff s on s.case_id = c.id
    where c.id = p_case_id and c.learning_undone_at is null and private.actor_case_scope_and_identity_allowed(p_owner,c)
      and (
        c.user_id = p_owner
        or (
          c.organization_id is not null
          and c.chapter_id is not null
          and private.actor_has_chapter_staff_role(p_owner, c.chapter_id)
          and (
            c.steward_user_id = p_owner
            or c.coordinator_user_id = p_owner
            or s.elevated
            or exists (
              select 1
              from public.member_roles r
              join public.member_profiles target on target.id = c.user_id
              where r.user_id = p_owner
                and r.role = 'coordinator'
                and (
                  r.chapter_id is null
                  or exists (
                    select 1
                    from public.member_role_chapters rc
                    join public.member_chapter_memberships cm
                      on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id
                    where rc.user_id = r.user_id
                      and rc.role = r.role
                      and rc.chapter_id = target.chapter_id
                      and cm.status = 'active'
                  )
                )
            )
          )
          and (
            not c.is_restricted
            or c.steward_user_id = p_owner
            or c.coordinator_user_id = p_owner
            or s.restriction_elevated
            or exists (
              select 1
              from public.casework_access_grants ag
              where ag.case_id = c.id
                and ag.grantee_user_id = p_owner
                and ag.revoked_at is null
            )
          )
        )
      )
  );
$function$;

-- private.account_lifecycle_retained_case_scope_allows(text,text,text): both restriction clauses: Admin and VP; the scope clause keeps the Advisor.
CREATE OR REPLACE FUNCTION private.account_lifecycle_retained_case_scope_allows(p_kind text, p_record_id text, p_chapter_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(case when p_kind = 'assignment_audit' then
    private.account_lifecycle_staff_can_see_chapter((case when exists(select 1 from public.member_profiles where id=c.owner_id) then (select chapter_id from public.member_profiles where id=c.owner_id) else c.owner_chapter_id end), 'coordinator')
    -- The original policy's EXISTS also invokes member_cases SELECT RLS.
    and (
      c.owner_id = (select auth.uid())
      or (c.steward_user_id = (select auth.uid()) and public.member_has_role(array['steward']))
      or (
        not c.is_restricted
        or c.coordinator_user_id = (select auth.uid())
        or private.has_organization_role(c.organization_id, array['admin','vp'])
        or exists (select 1 from pg_catalog.jsonb_to_recordset(c.grants) as g(grantee_user_id uuid, revoked_at timestamptz)
          where g.grantee_user_id = (select auth.uid()) and g.revoked_at is null)
      )
    )
  else
    (p_kind = 'deadline_extension' and c.owner_id = (select auth.uid()))
    or (
      c.organization_id is not null
      and c.chapter_id is not null
      and private.actor_has_chapter_staff_role((select auth.uid()), c.chapter_id)
      and (
        c.steward_user_id = (select auth.uid())
        or c.coordinator_user_id = (select auth.uid())
        or private.account_lifecycle_staff_can_see_chapter((case when exists(select 1 from public.member_profiles where id=c.owner_id) then (select chapter_id from public.member_profiles where id=c.owner_id) else c.owner_chapter_id end), 'coordinator')
        or private.has_organization_role(c.organization_id, array['advisor','admin','vp'])
      )
      and (
        not c.is_restricted
        or c.steward_user_id = (select auth.uid())
        or c.coordinator_user_id = (select auth.uid())
        or private.has_organization_role(c.organization_id, array['admin','vp'])
        or exists (
          select 1 from pg_catalog.jsonb_to_recordset(c.grants) as g(grantee_user_id uuid, revoked_at timestamptz)
          where g.grantee_user_id = (select auth.uid()) and g.revoked_at is null
        )
      )
    )
  end and private.actor_case_scope_and_identity_allowed((select auth.uid()),pg_catalog.jsonb_populate_record(null::public.member_cases,pg_catalog.jsonb_build_object('id',c.case_id,'user_id',c.owner_id,'organization_id',c.organization_id,'chapter_id',c.chapter_id,'steward_user_id',c.steward_user_id,'coordinator_user_id',c.coordinator_user_id,'is_restricted',c.is_restricted))), false)
  from private.account_lifecycle_history_scope h
  join private.account_lifecycle_case_scope c on c.case_id = h.case_id
  where h.kind = p_kind and h.record_id = p_record_id;
$function$;

-- private.search_member_cases(text,integer): mirrors the row predicate: Admin and VP.
CREATE OR REPLACE FUNCTION private.search_member_cases(p_query text, p_limit integer DEFAULT 20)
 RETURNS TABLE(case_id uuid, reference text, title text, case_type text, articles text, step text, status text, deadline date, updated_at timestamp with time zone, rank real, headline text, headline_source text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  perform private.member_pin_require_full_session();

declare
  v_query tsquery := pg_catalog.websearch_to_tsquery(
    'pg_catalog.english'::pg_catalog.regconfig, coalesce(p_query, ''));
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_actor uuid := (select auth.uid());
begin
  -- An anonymous caller and an empty or stop-word-only query are the same
  -- answer: nothing. Returning early keeps both off the indexes entirely.
  -- Both tests read the request's JWT and the argument, never the database, so
  -- deciding them before the statement below costs the boundary nothing.
  if v_actor is null or pg_catalog.numnode(v_query) = 0 then
    return;
  end if;

  return query
  -- Everything that depends only on the caller, resolved exactly once, in this
  -- statement's snapshot — the same snapshot the row reads below use, which is
  -- what RLS gives the policies. MATERIALIZED is load-bearing: a single-row CTE
  -- referenced once would be inlined and these helpers would run per row again.
  with actor_scope as materialized (
    select
      exists(select 1 from (select * from private.steward_assignment_scopes(v_actor,null) where not legacy_chapter_coverage) s where s.user_id=v_actor) as has_scoped_grants,
      -- #8589 stage 148: chapters where the organization steward grant is the
      -- caller's only steward authority take the shared case oracle.
      array(select ch.id from public.organization_role_grants grant_row
        join public.chapters ch on ch.organization_id=grant_row.organization_id
        where grant_row.user_id=v_actor and grant_row.role='steward'
          and private.organization_steward_unassigned(v_actor,ch.id)) as unassigned_chapters,
      array(
        select ch.id from public.chapters ch
        left join private.chapter_access_policies target_policy on target_policy.chapter_id=ch.id
        where ch.organization_id=private.current_member_organization()
          and coalesce(target_policy.steward_grievances,true)
          and (not private.staff_mfa_required(ch.organization_id) or private.has_second_factor(v_actor))
          and (private.chapter_organization_role_allowed(ch.id,array['steward'])
            or private.member_has_chapter_role(ch.id,array['steward'])
            or exists(select 1 from public.member_role_chapters r
              join public.chapters source on source.id=r.chapter_id and source.organization_id=ch.organization_id
              join public.member_chapter_memberships actor on actor.chapter_id=r.chapter_id and actor.user_id=r.user_id and actor.status='active'
              join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
              where r.user_id=v_actor and r.role='steward' and private.member_has_chapter_role(r.chapter_id,array['steward'])))
      ) as default_steward_chapters,
      -- mfa_assurance, the RESTRICTIVE policy both case tables carry. It ANDs
      -- over every permissive branch, so it gates the whole `visible` CTE.
      (select private.mfa_satisfied()) as mfa_satisfied,
      -- member_cases_select_steward's second conjunct.
      public.member_has_role(array['steward']) as steward_hat,
      -- public.staff_can_see_user(user_id, 'coordinator') as a set of chapters.
      array(select private.staff_visible_chapter_scope('coordinator')) as coordinator_chapters,
      -- private.has_organization_role(organization_id, array['admin','vp'])
      -- is false unless organization_id is this organization, so the grant test
      -- is a constant and the per-row test is a column comparison.
      (select private.current_mobile_staff_organization()) as staff_organization,
      coalesce((select private.has_organization_role(
        (select private.current_mobile_staff_organization()),
        array['admin','vp'])), false) as organization_officer,
      -- private.casework_actor_has_active_grant(id), as the set it tests.
      array(
        select g.case_id
        from public.casework_access_grants g
        where g.grantee_user_id = v_actor
          and g.revoked_at is null
      ) as granted_cases
  ),
  -- The candidate list is what makes the two GIN indexes load-bearing, and it
  -- is not a micro-optimisation. `<case document> @@ v_query OR note.body is
  -- not null` sits above a LEFT JOIN LATERAL, so the planner cannot push the
  -- case-side predicate into the scan: driving straight off public.member_cases
  -- reads EVERY row of a table this deployment sizes at ~400k and runs the
  -- lateral once per row. Selecting the candidate ids through the indexes first
  -- and joining back on the primary key returns the same set: the union is a
  -- superset of the final predicate, and every row it adds is re-tested below.
  --
  -- The two expressions in this CTE are the two index expressions verbatim,
  -- down to the argument order and the weight letters, because an expression
  -- index only serves a query whose expression matches it. Changing one without
  -- the other silently returns this statement to a sequential scan;
  -- tests/member-case-search-db.test.js pins the equality and EXPLAINs the
  -- statement cut out of this file.
  --
  -- Which arm matched is carried forward instead of recomputed: `case_hit` IS
  -- `<case document> @@ v_query` for that row, so the WHERE clause below needs
  -- no second evaluation of a four-call tsvector expression, and `note_hit` is
  -- false exactly when no note on the case can match, which turns the note
  -- lateral into a one-time filter for those rows.
  candidate_hits as (
    select c.id as candidate_id, true as case_hit, false as note_hit
    from public.member_cases c
    where c.learning_undone_at is null and (
      pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.reference, '')), 'A')
      || pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.title, '')), 'A')
      || pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.case_type, '')), 'B')
      || pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.articles, '')), 'C')
    ) @@ v_query
    union all
    select u.case_id as candidate_id, false as case_hit, true as note_hit
    from public.member_case_updates u
    where u.learning_undone_at is null and (
      pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(u.body, ''))
    ) @@ v_query
  ),
  candidates as (
    select
      candidate_id,
      pg_catalog.bool_or(case_hit) as case_hit,
      pg_catalog.bool_or(note_hit) as note_hit
    from candidate_hits
    group by candidate_id
  ),
  -- member_cases_select_coordinator, as a set. No function call per row: the
  -- staff scope is the chapter array resolved once above, the organization
  -- officer test is a column comparison against the one organization
  -- private.has_organization_role can accept, and the access grant is an array
  -- membership test. A caller with no coordinator scope produces this set
  -- without reading public.member_profiles at all.
  --
  -- Every actor_scope value below is read through a scalar subquery rather
  -- than a join to the CTE, here and in the `visible` CTE and the note
  -- lateral. That is deliberate and load-bearing: an uncorrelated scalar
  -- subquery becomes an InitPlan the executor runs once, so each scope value
  -- reaches the row predicates as a constant. Joining actor_scope in instead
  -- makes those values ordinary columns, and the planner is then free to drive
  -- this join from public.member_profiles and re-derive the whole set per outer
  -- row: measured at 48,006 primary-key lookups over an 8,001-candidate
  -- corpus, and unbounded on a deployment where the caller's chapter scope
  -- holds thousands of members. The same rewrite turned the note lateral's
  -- author lookup from a rescan of public.member_profiles per note into one
  -- hashed probe for the statement.
  --
  -- `offset 0` is the optimisation fence explained above the same construct in
  -- the `visible` CTE below: it keeps the candidate list the driving relation
  -- so this CTE reads one case row per candidate and never scans the table.
  staff_visible as (
    select k.candidate_id
    from candidates k
    cross join lateral (
      select row_case.user_id, row_case.is_restricted, row_case.coordinator_user_id,
             row_case.organization_id, row_case.id
      from public.member_cases row_case
      where row_case.id = k.candidate_id and row_case.learning_undone_at is null
      offset 0
    ) c
    join public.member_profiles case_owner on case_owner.id = c.user_id
    where (select s.coordinator_chapters from actor_scope s) <> '{}'::text[]
      and case_owner.chapter_id = any((select s.coordinator_chapters from actor_scope s)::text[])
      and (
        not c.is_restricted
        or c.coordinator_user_id = v_actor
        or (
          c.organization_id is not null
          and c.organization_id = (select s.staff_organization from actor_scope s)
          and (select s.organization_officer from actor_scope s)
        )
        or c.id = any((select s.granted_cases from actor_scope s)::uuid[])
      )
  ),
  -- The mirror itself: mfa_assurance ANDed over the three permissive SELECT
  -- policies, the first two as column tests and the third as a semijoin.
  visible as (
    select
      k.case_hit,
      k.note_hit,
      c.id,
      c.reference,
      c.title,
      c.case_type,
      c.articles,
      c.step,
      c.status,
      c.deadline,
      c.updated_at,
      c.user_id,
      c.steward_user_id
    from candidates k
    cross join lateral (
      select
        row_case as authorization_case,
        row_case.is_restricted, row_case.organization_id, row_case.chapter_id,
        row_case.id,
        row_case.reference,
        row_case.title,
        row_case.case_type,
        row_case.articles,
        row_case.step,
        row_case.status,
        row_case.deadline,
        row_case.updated_at,
        row_case.user_id,
        row_case.steward_user_id
      from public.member_cases row_case
      where row_case.id = k.candidate_id and row_case.learning_undone_at is null
      -- `offset 0` is the standard PostgreSQL optimisation fence, and it is
      -- load-bearing rather than decorative. Without it the planner flattens
      -- this LATERAL back into an ordinary join, and because a GIN @@
      -- selectivity estimate over a CTE defaults to 200 rows it then prices a
      -- sequential scan of the whole case table plus a hash join below this
      -- primary-key lookup: measured at 79,999 rows removed by filter for a
      -- query with ONE candidate. The fence keeps the candidate list the
      -- driving relation, so the work is one primary-key probe per candidate
      -- and nothing in this function ever reads a case row the two GIN indexes
      -- did not name.
      offset 0
    ) c
    -- Preserve the established set-wise mirror for unscoped, unmarked cases.
    -- Scoped grants and private identities use the full shared row oracle;
    -- the CASE prevents expensive per-case role queries on the ordinary path.
    where (select s.mfa_satisfied from actor_scope s)
      and case when (select s.has_scoped_grants from actor_scope s)
        or c.chapter_id=any((select s.unassigned_chapters from actor_scope s)::text[])
        or exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=c.id)
      then private.chapter_case_readable(c.authorization_case)
      else (
        c.user_id=v_actor
        or (c.steward_user_id=v_actor and (select s.steward_hat from actor_scope s))
        or c.id in (select candidate_id from staff_visible)
        or (not c.is_restricted and c.chapter_id=any((select s.default_steward_chapters from actor_scope s)::text[])
          and exists(select 1 from public.member_chapter_memberships member
            join public.organization_memberships om on om.user_id=member.user_id and om.organization_id=private.current_member_organization() and om.status='active'
            where member.user_id=c.user_id and member.chapter_id=c.chapter_id and member.status='active'))
      ) end
  ),
  scored as (
    select
      c.id,
      c.reference,
      c.title,
      c.case_type,
      c.articles,
      c.step,
      c.status,
      c.deadline,
      c.updated_at,
      note.body as note_body,
      pg_catalog.ts_rank(
        pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.reference, '')), 'A')
        || pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.title, '')), 'A')
        || pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.case_type, '')), 'B')
        || pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.articles, '')), 'C'),
        v_query)
        + coalesce(note.note_rank, 0) * 0.5 as rank_value
    from visible c
    left join lateral (
      select
        n.body,
        pg_catalog.ts_rank(n.note_document, v_query) as note_rank
      from (
        select
          u.body,
          u.user_id,
          u.created_at,
          u.id,
          pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(u.body, '')) as note_document
        from public.member_case_updates u
        where c.note_hit
          and u.case_id = c.id and u.learning_undone_at is null
      ) n
      where n.note_document @@ v_query
        -- The visible parent supplies the same authorization as the scoped-parent notes policy.

      order by note_rank desc, n.created_at desc, n.id
      limit 1
    ) note on true
    -- `case_hit` is the case-document match the candidate CTE already made.
    where c.case_hit or note.body is not null
  ),
  -- Rank and cut FIRST, then build the snippets. ts_headline is by far the most
  -- expensive expression in this function and a projection is evaluated before
  -- the sort, so leaving it in `scored` would have built one snippet per
  -- visible candidate instead of at most p_limit of them.
  ranked as (
    select r.*
    from scored r
    order by r.rank_value desc, r.updated_at desc, r.id
    limit v_limit
  )
  select
    r.id,
    r.reference,
    r.title,
    r.case_type,
    r.articles,
    r.step,
    r.status,
    r.deadline,
    r.updated_at,
    r.rank_value::real,
    pg_catalog.ts_headline(
      'pg_catalog.english'::pg_catalog.regconfig,
      case
        when r.note_body is not null then r.note_body
        when coalesce(r.articles, '') <> '' then r.articles
        else r.title
      end,
      v_query,
      'StartSel="[[",StopSel="]]",MaxFragments=1,MaxWords=28,MinWords=8,ShortWord=2'),
    case
      when r.note_body is not null then 'update'
      when coalesce(r.articles, '') <> '' then 'articles'
      else 'title'
    end
  from ranked r
  order by r.rank_value desc, r.updated_at desc, r.id;
end;

end;
$function$;

-- public.get_advisor_desk_trends(text,integer): adds restrictedOpen, the count of restricted cases among today's open figure.
CREATE OR REPLACE FUNCTION public.get_advisor_desk_trends(p_unit text DEFAULT 'month'::text, p_periods integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  caller_org uuid := private.current_member_organization();
  zone text;
  floor_size integer;
  mfa_ok boolean := false;
  mobile_org uuid;
  elevated_org uuid;
  chapter_coverage_open boolean := false;
  caller_has_scopes boolean := false;
  staff_chapters text[] := '{}'::text[];
  coordinator_ids uuid[] := '{}'::uuid[];
  case_ids uuid[];
  stewards uuid[];
  scope text;
  at_keys text[];
  unit_keys text[];
  periods jsonb;
  member_set jsonb; steward_set jsonb; open_set jsonb; resolved_set jsonb;
  restricted_open integer;
  resolved_figure jsonb;
  open_figure jsonb;
begin
  if caller is null or not public.member_has_role(array['advisor', 'admin']) then
    raise exception 'advisor role required' using errcode = '42501';
  end if;
  if private.organization_is_platform(caller_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  caller_chapter := private.current_member_chapter();
  if caller_chapter is null or not exists (
    select 1 from public.chapters chapter where chapter.id = caller_chapter
      and chapter.organization_id is not distinct from caller_org
  ) then
    raise exception 'organization or legacy chapter required' using errcode = '42501';
  end if;
  if caller_org is null then
    raise exception 'organization required for desk trends' using errcode = '42501';
  end if;
  mfa_ok := private.mfa_satisfied();
  if not mfa_ok then
    raise exception 'two-step sign-in required' using errcode = '42501';
  end if;
  if p_unit is null or p_unit not in ('week', 'month', 'year') then
    raise exception 'unit must be week, month or year' using errcode = '22023';
  end if;
  zone := private.group_time_zone(caller_org, caller_chapter);
  floor_size := private.organization_limit(caller_org, 'limits.analytics.anonymity_floor');

  -- Caller-constant half of the staff case read, as the overview computes it.
  mobile_org := private.current_mobile_staff_organization();
  if mobile_org is not null
    and private.has_organization_role(mobile_org, array['advisor', 'admin', 'vp']) then
    elevated_org := mobile_org;
  end if;
  caller_has_scopes := exists (
    select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope_row
    where scope_row.user_id = caller
  );
  select coalesce(pg_catalog.array_agg(chapter.id), '{}'::text[])
    into staff_chapters
  from public.chapters chapter
  where private.actor_has_chapter_staff_role(caller, chapter.id);
  select coalesce(pg_catalog.array_agg(visible.id), '{}'::uuid[])
    into coordinator_ids
  from private.staff_visible_member_ids('coordinator') visible(id);
  chapter_coverage_open := coalesce(elevated_org = caller_org, false)
    or private.member_has_chapter_role(caller_chapter, array['advisor','admin']);

  -- The overview's case set, unchanged but for the columns it returns.
  with base as materialized (
    select c.id
    from public.member_cases c
    join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = c.user_id
    where c.organization_id is not distinct from caller_org
      and c.chapter_id = caller_chapter
      and not private.organization_is_platform(c.organization_id)
      and (
        (c.organization_id is null and caller_org is null)
        or (
          c.learning_undone_at is null
          and mfa_ok
          and case
            when c.user_id = caller then true
            when c.organization_id is not null
              and c.chapter_id is not null
              and case
                when c.user_id = caller then true
                when not caller_has_scopes
                  and not exists (
                    select 1 from private.case_identity_privacy privacy
                    where privacy.case_id = c.id
                  )
                  then true
                else private.actor_case_scope_and_identity_allowed(caller, c)
              end
              and case
                when c.chapter_id = any (staff_chapters)
                  and (
                    c.steward_user_id = caller
                    or c.coordinator_user_id = caller
                    or (elevated_org is not null and c.organization_id = elevated_org)
                    or c.user_id = any (coordinator_ids)
                  )
                  and (
                    not c.is_restricted
                    or c.steward_user_id = caller
                    or c.coordinator_user_id = caller
                    or (elevated_org is not null and c.organization_id = elevated_org)
                    or private.casework_actor_has_active_grant(c.id)
                  )
                  then true
                when c.organization_id = caller_org
                  and private.actor_role_covers_member(caller, c.chapter_id, 'coordinator', c.user_id, true)
                  and (
                    not c.is_restricted
                    or c.coordinator_user_id = caller
                    or private.casework_actor_has_active_grant(c.id)
                  )
                  then true
                else false
              end
              then true
            when c.user_id <> caller
              and not c.is_restricted
              and c.organization_id = caller_org
              and coalesce((select policy.steward_grievances from private.chapter_access_policies policy where policy.chapter_id = c.chapter_id), true)
              and private.chapter_grievance_steward_scope(c.chapter_id, c.user_id)
              and private.member_case_row_visible(c)
              then true
            else false
          end
        )
      )
  )
  select coalesce(pg_catalog.array_agg(b.id), '{}'::uuid[]) into case_ids from base b;

  -- Today's stewards, exactly as the overview counts them.
  select coalesce(pg_catalog.array_agg(membership.user_id), '{}'::uuid[]) into stewards
  from public.organization_memberships membership
  where membership.organization_id = caller_org and membership.status = 'active'
    and exists (
      select 1 from public.member_chapter_memberships chapter_membership
      where chapter_membership.user_id = membership.user_id
        and chapter_membership.chapter_id = caller_chapter
        and chapter_membership.status = 'active'
    )
    and private.organization_member_roles(membership.user_id, caller_org, caller_chapter) @> '["steward"]'::jsonb;

  with periods as materialized (
    select p.*,
      case when p.is_current then pg_catalog.to_jsonb(stewards) end as steward_ids,
      not p.is_current as steward_unavailable,
      not p.is_current as members_unavailable,
      case when p.is_current then (select coalesce(pg_catalog.jsonb_agg(distinct membership.user_id), '[]'::jsonb)
       from public.member_chapter_memberships membership
       join public.organization_memberships organization_membership
         on organization_membership.user_id = membership.user_id
        and organization_membership.organization_id = caller_org
        and organization_membership.revoked_at is null
       where membership.chapter_id = caller_chapter
         and membership.revoked_at is null
         and (
           membership.user_id = caller
           or chapter_coverage_open
           or membership.user_id in (
             select private.staff_visible_member_ids(readable_role)
             from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role
           )
         )) end as member_ids
    from private.staff_desk_trend_periods(zone, p_unit, p_periods, pg_catalog.now()) p
  )
  select pg_catalog.array_agg(case when p.is_current
      then 'now:' || pg_catalog.date_trunc('week', private.local_day(zone, pg_catalog.now())::timestamp)::date::text
      else 'at:' || p.end_day::text end order by p.ordinal),
    pg_catalog.array_agg(p_unit || ':' || p.start_day::text order by p.ordinal),
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('start', p.start_day, 'end', p.end_day) order by p.ordinal),
    pg_catalog.jsonb_agg(case when p.members_unavailable then null else p.member_ids end order by p.ordinal),
    pg_catalog.jsonb_agg(case when p.steward_unavailable then null else p.steward_ids end order by p.ordinal),
    pg_catalog.jsonb_agg(case when f.snapshot_unavailable then null else pg_catalog.to_jsonb(f.open_ids) end order by p.ordinal),
    pg_catalog.jsonb_agg(case when f.period_unavailable then null else pg_catalog.to_jsonb(f.resolved_ids) end order by p.ordinal)
  into at_keys, unit_keys, periods, member_set, steward_set, open_set, resolved_set
  from periods p
  join private.staff_desk_case_trends(case_ids, zone, p_unit, p_periods, pg_catalog.now()) f on f.ordinal = p.ordinal;

  scope := 'desk-advisor-%s-';
  open_figure := private.staff_desk_trend_figure(caller_org, pg_catalog.format(scope, 'openGrievances'), 'count', 'down', at_keys, open_set, floor_size);
  resolved_figure := private.staff_desk_trend_figure(caller_org, pg_catalog.format(scope, 'resolvedGrievances'), 'count', 'up', unit_keys, resolved_set, floor_size);
  -- #14655: restricted cases are counted, never opened, on this desk. Of the
  -- current period's open cases, how many are restricted; released only with
  -- the open figure it is part of, so the floor holds.
  if pg_catalog.jsonb_typeof(open_figure -> 'history' -> -1) = 'number' then
    select pg_catalog.count(*)::integer into restricted_open
    from public.member_cases c
    where c.is_restricted
      and c.id in (select open_id::uuid from pg_catalog.jsonb_array_elements_text(open_set -> -1) open_id);
  end if;
  return pg_catalog.jsonb_build_object(
    'unit', p_unit,
    'timeZone', zone,
    'floor', floor_size,
    'periods', periods,
    'restrictedOpen', restricted_open,
    'figures', pg_catalog.jsonb_build_object(
      'membersCovered', private.staff_desk_trend_figure(caller_org, pg_catalog.format(scope, 'membersCovered'), 'count', 'up', at_keys, member_set, floor_size),
      'openGrievances', open_figure,
      'resolvedGrievances', resolved_figure,
      'stewardCount', private.staff_desk_trend_figure(caller_org, pg_catalog.format(scope, 'stewardCount'), 'count', 'up', at_keys, steward_set, floor_size),
      'resolutionRate', private.staff_desk_trend_rate(resolved_figure, open_figure)));
end;
end;
$function$;

-- public.get_coordinator_kpis(): the restriction clause reads restricted_oversight (Admin and VP); oversight keeps the Advisor's scope.
CREATE OR REPLACE FUNCTION public.get_coordinator_kpis()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  open_cases integer;
  due_week integer;
  in_arb integer;
  resolved_cases integer;
  open_ids jsonb;
  due_ids jsonb;
  arb_ids jsonb;
  resolved_ids jsonb;
  org uuid;
  group_chapter text;
  week_key text;
  by_step jsonb;
  by_article jsonb;
  floor_size integer;
begin
  if caller is null or not public.member_has_role(array['coordinator']) then
    raise exception 'coordinator role required' using errcode = '42501';
  end if;
  if private.organization_is_platform(private.current_member_organization()) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  -- Caller-only and chapter/organization authority is projected once.
  with coordinator_members as materialized (
    select private.staff_visible_member_ids('coordinator') as id
  ),
  active_grants as materialized (
    select g.case_id
    from public.casework_access_grants g
    where g.grantee_user_id = (select auth.uid())
      and g.revoked_at is null
  ),
  union_organizations as materialized (
    select o.id from public.organizations o
    where private.organization_is_union(o.id)
  ),
  -- #14597: member_cases is read in this one step, joined to nothing, so no
  -- plan can scan it once per union organization; tenant applies the union
  -- organization bound to the rows kept here.
  tenant_cases as materialized (
    select c as case_row, c.id, c.user_id, c.organization_id, c.chapter_id,
      c.steward_user_id, c.coordinator_user_id, c.is_restricted,
      c.status, c.step, c.articles, c.deadline, c.time_zone
    from public.member_cases c
    where (select private.mfa_satisfied())
      and c.chapter_id is not null
      and (
        (c.organization_id = (select private.current_member_organization())
          and c.chapter_id = (select private.current_member_chapter()))
        or (c.id in (select case_id from active_grants)
          and c.user_id in (select id from coordinator_members))
      )
  ),
  tenant as materialized (
    select t.* from tenant_cases t
    where t.organization_id in (select id from union_organizations)
  ),
  -- The canonical exceptional path only depends on this caller-wide fact,
  -- the chapter-wide unassigned status, and the row's own identity mark.
  actor_scope as materialized (
    select exists (
      select 1
      from private.steward_assignment_scopes(caller, null) scope
      where scope.user_id = caller and not scope.legacy_chapter_coverage
    ) as has_scoped_assignment
  ),
  chapter_scope as materialized (
    select chapters.chapter_id,
      private.actor_has_chapter_staff_role(caller, chapters.chapter_id) as staff,
      private.organization_steward_unassigned(caller, chapters.chapter_id) as unassigned_steward,
      coalesce((select p.steward_grievances from private.chapter_access_policies p
        where p.chapter_id = chapters.chapter_id), true) as steward_grievances
    from (select distinct chapter_id from tenant) chapters
  ),
  organization_scope as materialized (
    select organizations.organization_id,
      private.has_organization_role(organizations.organization_id, array['advisor','admin','vp']) as oversight,
      private.has_organization_role(organizations.organization_id, array['admin','vp']) as restricted_oversight
    from (select distinct organization_id from tenant) organizations
  ),
  access as materialized (
    select t.*, chapter_scope.steward_grievances, chapter_scope.unassigned_steward,
      (chapter_scope.staff
        and (t.steward_user_id = caller or t.coordinator_user_id = caller
          or t.user_id in (select id from coordinator_members) or organization_scope.oversight)
        and (not t.is_restricted or t.steward_user_id = caller or t.coordinator_user_id = caller
          or organization_scope.restricted_oversight or t.id in (select case_id from active_grants))) as direct_access
    from tenant t
    join chapter_scope on chapter_scope.chapter_id = t.chapter_id
    join organization_scope on organization_scope.organization_id = t.organization_id
  ),
  base as materialized (
    select t.id, t.status, t.step, t.articles, t.deadline, t.time_zone
    from access t
    where case
      when t.unassigned_steward is false
        and not (select has_scoped_assignment from actor_scope)
        -- Look up this case's primary key instead of scanning marks from other chapters.
        and (select privacy.case_id from private.case_identity_privacy privacy where privacy.case_id = t.id) is null
        then (t.case_row).learning_undone_at is null
      else private.case_scope_and_identity_allowed(t.case_row)
    end
      and case when t.direct_access then true else (
        t.organization_id = (select private.current_member_organization())
        and (
          (private.actor_role_covers_member(caller, t.chapter_id, 'coordinator', t.user_id, true)
            and (not t.is_restricted or t.coordinator_user_id = caller
              or t.id in (select case_id from active_grants)))
          or (t.user_id <> caller and not t.is_restricted and t.steward_grievances
            and private.chapter_grievance_steward_scope(t.chapter_id, t.user_id))
        )
      ) end
  )
  select
    coalesce(pg_catalog.jsonb_agg(b.id) filter (where b.status = 'active'), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(b.id) filter (where b.status = 'active'
      and b.deadline is not null
      and b.deadline between private.local_day(b.time_zone, pg_catalog.now()) and private.local_day(b.time_zone, pg_catalog.now()) + 6), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(b.id) filter (where b.status = 'active'
      and (b.step ~* 'arb' or b.step = 'Step 4')), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(b.id) filter (where b.status = 'resolved'), '[]'::jsonb),
    (select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('step', s.step, 'count', s.n) order by s.n desc, s.step), '[]'::jsonb)
     from (
       select step, pg_catalog.count(*) as n
       from base
       where status = 'active'
       group by step
     ) s),
    (select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('articles', a.articles, 'count', a.n) order by a.n desc, a.articles), '[]'::jsonb)
     from (
       select articles, pg_catalog.count(*) as n
       from base
       where status = 'active' and articles <> ''
       group by articles
     ) a)
  into open_ids, due_ids, arb_ids, resolved_ids, by_step, by_article
  from base b;

  -- #13913: a count under the organization's small-group floor is not
  -- released (null, never 0); the rate only when both of its counts are.
  floor_size := private.organization_limit(private.current_member_organization(), 'limits.analytics.anonymity_floor');
  -- #13932: a count at or over the floor is released only when the
  -- partition-D guard (private.pulse_release_safe) accepts its set of case ids
  -- in the partition the Coordinator desk trends key the same figure counted
  -- now by (desk-coordinator-<figure>-now:<Monday of this week in the group's
  -- zone>), so the header, tiles, Dashboards tab and the trends release or
  -- withhold one figure together and a one-person change (26, then 27) is
  -- withheld in both. Resolved here counts every resolved case, not those
  -- resolved in a period, so it keeps its own partition in that family
  -- (desk-coordinator-resolved-now). Without a known organization the key is
  -- null and the guard refuses.
  org := private.current_member_organization();
  group_chapter := private.current_member_chapter();
  if org is not null and exists (select 1 from public.organizations o where o.id = org) then
    if group_chapter is not null and not exists (
      select 1 from public.chapters chapter where chapter.id = group_chapter and chapter.organization_id = org
    ) then
      group_chapter := null;
    end if;
    week_key := 'now:' || pg_catalog.date_trunc('week',
      private.local_day(private.group_time_zone(org, group_chapter), pg_catalog.now())::timestamp)::date::text;
  end if;
  open_cases := pg_catalog.jsonb_array_length(open_ids);
  if open_cases < floor_size
    or not private.pulse_release_safe(org, pg_catalog.jsonb_build_array(open_ids), 'desk-coordinator-openCases-' || week_key) then
    open_cases := null;
  end if;
  due_week := pg_catalog.jsonb_array_length(due_ids);
  if due_week < floor_size
    or not private.pulse_release_safe(org, pg_catalog.jsonb_build_array(due_ids), 'desk-coordinator-dueThisWeek-' || week_key) then
    due_week := null;
  end if;
  in_arb := pg_catalog.jsonb_array_length(arb_ids);
  if in_arb < floor_size
    or not private.pulse_release_safe(org, pg_catalog.jsonb_build_array(arb_ids), 'desk-coordinator-inArbitration-' || week_key) then
    in_arb := null;
  end if;
  resolved_cases := pg_catalog.jsonb_array_length(resolved_ids);
  if resolved_cases < floor_size
    or not private.pulse_release_safe(org, pg_catalog.jsonb_build_array(resolved_ids), 'desk-coordinator-resolved-' || week_key) then
    resolved_cases := null;
  end if;
  return pg_catalog.jsonb_build_object(
    'openCases', open_cases,
    'dueThisWeek', due_week,
    'inArbitration', in_arb,
    'resolved', resolved_cases,
    'resolutionRate', case when open_cases is null or resolved_cases is null
        or open_cases + resolved_cases = 0 then null
      else pg_catalog.round(100.0 * resolved_cases / (open_cases + resolved_cases)) end,
    'floor', floor_size,
    'byStep', by_step,
    'byArticle', by_article);
end;
end;
$function$;

-- public.get_coordinator_desk_trends(text,integer): the restriction clause reads restricted_oversight (Admin and VP); oversight keeps the Advisor's scope.
CREATE OR REPLACE FUNCTION public.get_coordinator_desk_trends(p_unit text DEFAULT 'month'::text, p_periods integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  caller_chapter text := private.current_member_chapter();
  zone text;
  floor_size integer;
  case_ids uuid[];
  scope text;
  at_keys text[];
  unit_keys text[];
  periods jsonb;
  open_set jsonb; due_set jsonb; arbitration_set jsonb; resolved_set jsonb;
  resolved_figure jsonb;
  open_figure jsonb;
begin
  if caller is null or not public.member_has_role(array['coordinator']) then
    raise exception 'coordinator role required' using errcode = '42501';
  end if;
  if private.organization_is_platform(private.current_member_organization()) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'two-step sign-in required' using errcode = '42501';
  end if;
  if org is null or caller_chapter is null or not exists (
    select 1 from public.chapters chapter where chapter.id = caller_chapter and chapter.organization_id = org
  ) then
    raise exception 'organization and chapter required' using errcode = '42501';
  end if;
  if p_unit is null or p_unit not in ('week', 'month', 'year') then
    raise exception 'unit must be week, month or year' using errcode = '22023';
  end if;
  zone := private.group_time_zone(org, caller_chapter);
  floor_size := private.organization_limit(org, 'limits.analytics.anonymity_floor');

  -- The KPI read's case set, CTE for CTE (20261203024031).
  with coordinator_members as materialized (
    select private.staff_visible_member_ids('coordinator') as id
  ),
  active_grants as materialized (
    select g.case_id
    from public.casework_access_grants g
    where g.grantee_user_id = (select auth.uid())
      and g.revoked_at is null
  ),
  union_organizations as materialized (
    select o.id from public.organizations o
    where private.organization_is_union(o.id)
  ),
  -- #14603: member_cases is read in this one step, joined to nothing, so no
  -- plan can scan it once per union organization; tenant applies the union
  -- organization bound to the rows kept here.
  tenant_cases as materialized (
    select c as case_row, c.id, c.user_id, c.organization_id, c.chapter_id,
      c.steward_user_id, c.coordinator_user_id, c.is_restricted,
      c.status, c.step, c.articles, c.deadline, c.time_zone
    from public.member_cases c
    where (select private.mfa_satisfied())
      and c.chapter_id is not null
      and (
        (c.organization_id = (select private.current_member_organization())
          and c.chapter_id = (select private.current_member_chapter()))
        or (c.id in (select case_id from active_grants)
          and c.user_id in (select id from coordinator_members))
      )
  ),
  tenant as materialized (
    select t.* from tenant_cases t
    where t.organization_id in (select id from union_organizations)
  ),
  actor_scope as materialized (
    select exists (
      select 1
      from private.steward_assignment_scopes(caller, null) scope
      where scope.user_id = caller and not scope.legacy_chapter_coverage
    ) as has_scoped_assignment
  ),
  chapter_scope as materialized (
    select chapters.chapter_id,
      private.actor_has_chapter_staff_role(caller, chapters.chapter_id) as staff,
      private.organization_steward_unassigned(caller, chapters.chapter_id) as unassigned_steward,
      coalesce((select p.steward_grievances from private.chapter_access_policies p
        where p.chapter_id = chapters.chapter_id), true) as steward_grievances
    from (select distinct chapter_id from tenant) chapters
  ),
  organization_scope as materialized (
    select organizations.organization_id,
      private.has_organization_role(organizations.organization_id, array['advisor','admin','vp']) as oversight,
      private.has_organization_role(organizations.organization_id, array['admin','vp']) as restricted_oversight
    from (select distinct organization_id from tenant) organizations
  ),
  access as materialized (
    select t.*, chapter_scope.steward_grievances, chapter_scope.unassigned_steward,
      (chapter_scope.staff
        and (t.steward_user_id = caller or t.coordinator_user_id = caller
          or t.user_id in (select id from coordinator_members) or organization_scope.oversight)
        and (not t.is_restricted or t.steward_user_id = caller or t.coordinator_user_id = caller
          or organization_scope.restricted_oversight or t.id in (select case_id from active_grants))) as direct_access
    from tenant t
    join chapter_scope on chapter_scope.chapter_id = t.chapter_id
    join organization_scope on organization_scope.organization_id = t.organization_id
  ),
  base as materialized (
    select t.id, t.status, t.step, t.articles, t.deadline, t.time_zone
    from access t
    where case
      when t.unassigned_steward is false
        and not (select has_scoped_assignment from actor_scope)
        and (select privacy.case_id from private.case_identity_privacy privacy where privacy.case_id = t.id) is null
        then (t.case_row).learning_undone_at is null
      else private.case_scope_and_identity_allowed(t.case_row)
    end
      and case when t.direct_access then true else (
        t.organization_id = (select private.current_member_organization())
        and (
          (private.actor_role_covers_member(caller, t.chapter_id, 'coordinator', t.user_id, true)
            and (not t.is_restricted or t.coordinator_user_id = caller
              or t.id in (select case_id from active_grants)))
          or (t.user_id <> caller and not t.is_restricted and t.steward_grievances
            and private.chapter_grievance_steward_scope(t.chapter_id, t.user_id))
        )
      ) end
  )
  select coalesce(pg_catalog.array_agg(b.id), '{}'::uuid[]) into case_ids from base b;

  -- One id set per figure and period; null where the period is unavailable.
  select pg_catalog.array_agg(case when p.is_current
      then 'now:' || pg_catalog.date_trunc('week', private.local_day(zone, pg_catalog.now())::timestamp)::date::text
      else 'at:' || p.end_day::text end order by p.ordinal),
    pg_catalog.array_agg(p_unit || ':' || p.start_day::text order by p.ordinal),
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('start', p.start_day, 'end', p.end_day) order by p.ordinal),
    pg_catalog.jsonb_agg(case when f.snapshot_unavailable then null else pg_catalog.to_jsonb(f.open_ids) end order by p.ordinal),
    pg_catalog.jsonb_agg(case when f.snapshot_unavailable then null else pg_catalog.to_jsonb(f.due_ids) end order by p.ordinal),
    pg_catalog.jsonb_agg(case when f.snapshot_unavailable then null else pg_catalog.to_jsonb(f.arbitration_ids) end order by p.ordinal),
    pg_catalog.jsonb_agg(case when f.period_unavailable then null else pg_catalog.to_jsonb(f.resolved_ids) end order by p.ordinal)
  into at_keys, unit_keys, periods, open_set, due_set, arbitration_set, resolved_set
  from private.staff_desk_trend_periods(zone, p_unit, p_periods, pg_catalog.now()) p
  join private.staff_desk_case_trends(case_ids, zone, p_unit, p_periods, pg_catalog.now()) f on f.ordinal = p.ordinal;

  scope := 'desk-coordinator-%s-';
  open_figure := private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'openCases'), 'count', 'down', at_keys, open_set, floor_size);
  resolved_figure := private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'resolved'), 'count', 'up', unit_keys, resolved_set, floor_size);
  return pg_catalog.jsonb_build_object(
    'unit', p_unit,
    'timeZone', zone,
    'floor', floor_size,
    'periods', periods,
    'figures', pg_catalog.jsonb_build_object(
      'openCases', open_figure,
      'dueThisWeek', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'dueThisWeek'), 'count', 'down', at_keys, due_set, floor_size),
      'inArbitration', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'inArbitration'), 'count', 'down', at_keys, arbitration_set, floor_size),
      'resolved', resolved_figure,
      'resolutionRate', private.staff_desk_trend_rate(resolved_figure, open_figure)));
end;
end;
$function$;

-- private.organization_analytics_readable_cases(uuid,timestamp with time zone,timestamp with time zone): the restriction clause reads org_restricted_reader (Admin and VP); org_reader keeps the Advisor's scope.
CREATE OR REPLACE FUNCTION private.organization_analytics_readable_cases(p_organization uuid, p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS SETOF public.member_cases
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid;
  org_is_caller_org boolean;
  org_reader boolean;
  org_restricted_reader boolean;
  caller_has_scopes boolean;
  coordinator_capable boolean;
  grievance_mfa_ok boolean := false;
  local_breadth boolean := false;
  case_chapters text[];
  staff_chapters text[];
  unassigned_chapters text[];
  scope_null_chapters text[];
  steward_possible text[];
  coordinator_possible text[];
  advisor_possible text[];
  admin_possible text[];
  vp_possible text[];
  grievance_open_chapters text[] := '{}'::text[];
  grievance_cover_chapters text[] := '{}'::text[];
begin
  -- chapter_case_staff_readable requires private.mfa_satisfied(), which is
  -- false without a caller.
  if caller is null or not coalesce(private.mfa_satisfied(), false) then
    return;
  end if;
  caller_org := private.current_member_organization();
  org_is_caller_org := coalesce(p_organization = caller_org, false);
  -- has_organization_role(c.organization_id, ...) with c.organization_id = p_organization.
  org_reader := coalesce(private.has_organization_role(p_organization, array['advisor', 'admin', 'vp']), false);
  org_restricted_reader := coalesce(private.has_organization_role(p_organization, array['admin', 'vp']), false);
  -- The scope test private.actor_case_scope_and_identity_allowed makes, verbatim.
  caller_has_scopes := exists(select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) s where s.user_id=caller);

  select coalesce(pg_catalog.array_agg(distinct c.chapter_id), '{}'::text[])
    into case_chapters
  from public.member_cases c
  where c.organization_id = p_organization and c.chapter_id is not null
    and c.created_at >= p_from and c.created_at < p_to;

  -- Per chapter, the same helper calls the wrapper makes for every case there.
  select coalesce(pg_catalog.array_agg(x.id) filter (where private.actor_has_chapter_staff_role(caller, x.id)), '{}'::text[]),
    coalesce(pg_catalog.array_agg(x.id) filter (where private.organization_steward_unassigned(caller, x.id)), '{}'::text[]),
    coalesce(pg_catalog.array_agg(x.id) filter (where
      private.actor_role_covers_member(caller, x.id, 'steward', null, true)
      or private.actor_role_covers_member(caller, x.id, 'coordinator', null, true)
      or private.actor_role_covers_member(caller, x.id, 'advisor', null, true)
      or private.actor_role_covers_member(caller, x.id, 'admin', null, true)
      or private.actor_role_covers_member(caller, x.id, 'vp', null, true)), '{}'::text[])
    into staff_chapters, unassigned_chapters, scope_null_chapters
  from pg_catalog.unnest(case_chapters) x(id);

  -- private.actor_role_covers_member(caller, chapter, role, ...) is false
  -- unless the chapter exists and the caller holds the role there by an
  -- organization grant or a chapter role row. Only those chapters call it.
  select coalesce(pg_catalog.array_agg(ch.id) filter (where possible.steward), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.coordinator), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.advisor), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.admin), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.vp), '{}'::text[])
    into steward_possible, coordinator_possible, advisor_possible, admin_possible, vp_possible
  from public.chapters ch
  cross join lateral (
    select
      pg_catalog.bool_or(held.role = 'steward') as steward,
      pg_catalog.bool_or(held.role = 'coordinator') as coordinator,
      pg_catalog.bool_or(held.role = 'advisor') as advisor,
      pg_catalog.bool_or(held.role = 'admin') as admin,
      pg_catalog.bool_or(held.role = 'vp') as vp
    from (
      select g.role from public.organization_role_grants g
      where g.organization_id = ch.organization_id and g.user_id = caller
      union all
      select r.role from public.member_role_chapters r
      where r.chapter_id = ch.id and r.user_id = caller
    ) held
  ) possible
  where ch.id = any (case_chapters);

  -- public.staff_can_see_user(target, 'coordinator') needs, for a caller with
  -- an organization, a coordinator role reaching a chapter of that
  -- organization or a coordinator assignment scope.
  coordinator_capable := caller_org is null
    or exists(select 1 from public.chapters ch
      where ch.organization_id = caller_org
        and (private.chapter_organization_role_allowed(ch.id, array['coordinator'])
          or private.member_has_chapter_role(ch.id, array['coordinator'])))
    or exists(select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope
      where scope.user_id = caller and scope.role = 'coordinator');

  -- private.chapter_grievance_steward_scope: the caller-only and chapter-only
  -- parts. Its chapter must belong to the caller's organization.
  if caller_org is not null then
    grievance_mfa_ok := coalesce(not private.staff_mfa_required(caller_org) or private.has_second_factor(caller), false);
    local_breadth := exists(select 1 from public.member_role_chapters r
      join public.chapters source on source.id=r.chapter_id and source.organization_id=caller_org
      join public.member_chapter_memberships m on m.chapter_id=r.chapter_id and m.user_id=r.user_id and m.status='active'
      join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
      where r.user_id=caller and r.role='steward'
        and private.member_has_chapter_role(r.chapter_id,array['steward']));
    select coalesce(pg_catalog.array_agg(ch.id) filter (where open_chapter.allowed), '{}'::text[]),
      coalesce(pg_catalog.array_agg(ch.id) filter (where not open_chapter.allowed and ch.id = any (steward_possible)), '{}'::text[])
      into grievance_open_chapters, grievance_cover_chapters
    from public.chapters ch
    cross join lateral (
      select coalesce(private.chapter_organization_role_allowed(ch.id, array['steward'])
        or private.member_has_chapter_role(ch.id, array['steward'])
        or local_breadth, false) as allowed
    ) open_chapter
    where ch.id = any (case_chapters) and ch.organization_id = caller_org;
  end if;

  return query
  select c.*
  from public.member_cases c
  where c.organization_id = p_organization and c.chapter_id is not null
    and c.created_at >= p_from and c.created_at < p_to
    and c.learning_undone_at is null
    and case
      when c.user_id = caller then true
      -- private.case_scope_and_identity_allowed(c): casework_staff_can_access
      -- and, for an unrestricted case, member_case_row_visible both require it.
      when not (case
        when c.chapter_id = any (unassigned_chapters)
          and not exists(select 1 from public.casework_access_grants access_grant
            where access_grant.case_id=c.id and access_grant.grantee_user_id=caller and access_grant.revoked_at is null)
          then false
        when not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=c.id) then (case
          when not caller_has_scopes then true
          when c.chapter_id = any (scope_null_chapters) then true
          when c.chapter_id = any (steward_possible) and private.actor_role_covers_member(caller,c.chapter_id,'steward',c.user_id,true) then true
          when c.chapter_id = any (coordinator_possible) and private.actor_role_covers_member(caller,c.chapter_id,'coordinator',c.user_id,true) then true
          when c.chapter_id = any (advisor_possible) and private.actor_role_covers_member(caller,c.chapter_id,'advisor',c.user_id,true) then true
          when c.chapter_id = any (admin_possible) and private.actor_role_covers_member(caller,c.chapter_id,'admin',c.user_id,true) then true
          when c.chapter_id = any (vp_possible) and private.actor_role_covers_member(caller,c.chapter_id,'vp',c.user_id,true) then true
          else false
        end)
        else private.actor_case_scope_and_identity_allowed(caller, c)
      end) then false
      -- private.casework_staff_can_access, first branch.
      when c.chapter_id = any (staff_chapters)
        and (case
          when c.steward_user_id = caller or c.coordinator_user_id = caller or org_reader then true
          when coordinator_capable then public.staff_can_see_user(c.user_id, 'coordinator')
          else false
        end)
        and (not c.is_restricted or c.steward_user_id = caller or c.coordinator_user_id = caller
          or org_restricted_reader or private.casework_actor_has_active_grant(c.id))
        then true
      -- private.casework_staff_can_access, second branch.
      when org_is_caller_org
        and c.chapter_id = any (coordinator_possible)
        and private.actor_role_covers_member(caller, c.chapter_id, 'coordinator', c.user_id, true)
        and (not c.is_restricted or c.coordinator_user_id = caller or private.casework_actor_has_active_grant(c.id))
        then true
      -- private.casework_staff_can_read, grievance branch, with
      -- private.chapter_grievance_steward_scope(c.chapter_id, c.user_id).
      when c.user_id <> caller
        and not c.is_restricted
        and org_is_caller_org
        and coalesce((select policy.steward_grievances from private.chapter_access_policies policy where policy.chapter_id = c.chapter_id), true)
        and grievance_mfa_ok
        and (c.chapter_id = any (grievance_open_chapters)
          or (c.chapter_id = any (grievance_cover_chapters)
            and private.actor_role_covers_member(caller, c.chapter_id, 'steward', c.user_id, true)))
        and exists(select 1 from public.organization_memberships om
          where om.organization_id = caller_org and om.user_id = c.user_id and om.status = 'active')
        and exists(select 1 from public.member_chapter_memberships cm
          where cm.chapter_id = c.chapter_id and cm.user_id = c.user_id and cm.status = 'active')
        then true
      else false
    end;
end;
$function$;

-- public.get_organization_analytics_workspace(): the organization shortcut admits a restricted case for Admin and VP only; an Advisor's restricted case falls to the shared read oracle.
CREATE OR REPLACE FUNCTION public.get_organization_analytics_workspace()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
declare
  org uuid := private.mi1_require_selected_organization();
  generated timestamptz := pg_catalog.now();
  privacy_threshold integer := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  health_threshold integer := private.organization_limit(org, 'limits.analytics.chapter_health_cohort_floor');
  actor uuid := (select auth.uid());
  may_read_unassigned boolean;
  scoped_actor boolean;
  default_steward_chapters text[];
  org_case_reader boolean;
  org_restricted_reader boolean;
  staff_chapters text[];
  roster_limited boolean;
  roster_chapters text[];
  steward_roster_chapters text[];
begin
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if org is null then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Necessary candidate condition only, never an authorization result.
  -- Deliberately retain roles in ANY tenant/chapter (including inactive or
  -- otherwise unusable grants): false positives still reach the shared final
  -- predicate. All current organization, chapter and legacy role sources are
  -- included. Assignment is checked per case below.
  may_read_unassigned := exists (
    select 1 from public.organization_role_grants g
    where g.user_id = actor
      and g.role = any(array['coordinator','advisor','admin','vp'])
  ) or exists (
    select 1 from public.member_role_chapters g
    where g.user_id = actor
      and g.role = any(array['coordinator','advisor','admin','vp'])
  ) or exists (
    select 1 from public.member_roles g
    where g.user_id = actor
      and g.role = any(array['coordinator','advisor','admin','vp'])
  );

  -- Cached ordinary-steward authorization. The enclosing roster query
  -- already proves the target's active chapter and organization memberships.
  -- Scoped actors, private identities and legacy exceptions use the oracle.
  scoped_actor := exists(select 1 from (select * from private.steward_assignment_scopes(actor,null) where not legacy_chapter_coverage) scope where scope.user_id=actor);
  default_steward_chapters := array(
        select ch.id from public.chapters ch
        left join private.chapter_access_policies target_policy on target_policy.chapter_id=ch.id
        where ch.organization_id=org
          and coalesce(target_policy.steward_grievances,true)
          and (not private.staff_mfa_required(ch.organization_id) or private.has_second_factor(actor))
          and (private.chapter_organization_role_allowed(ch.id,array['steward'])
            or private.member_has_chapter_role(ch.id,array['steward'])
            or exists(select 1 from public.member_role_chapters r
              join public.chapters source on source.id=r.chapter_id and source.organization_id=ch.organization_id
              join public.member_chapter_memberships source_member on source_member.chapter_id=r.chapter_id and source_member.user_id=r.user_id and source_member.status='active'
              join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
              where r.user_id=actor and r.role='steward' and private.member_has_chapter_role(r.chapter_id,array['steward'])))
      );

  -- BUG-UNIONGROUND-SAMPLE-ANALYTICS-PANELS-TIME-OUT-20261030: for an
  -- organization advisor, administrator or leader, every per-case clause of
  -- private.casework_staff_can_access except the chapter staff-role test is
  -- already met by that organization role, so the per-case call (about 16 ms
  -- each at demo scale, one per active case) reduces to membership in
  -- the chapters where private.actor_has_chapter_staff_role holds. Both are
  -- read once here, after lock_case_graph_read, with the same helpers and
  -- arguments the shared predicate uses; every other caller keeps the shared
  -- predicate per case.
  -- Scoped access: the shortcut applies only to an unscoped actor and a case
  -- with no identity privacy, where private.case_scope_and_identity_allowed
  -- is already true; every other case keeps the read oracle below.
  org_case_reader := private.has_organization_role(org, array['advisor','admin','vp']);
  org_restricted_reader := private.has_organization_role(org, array['admin','vp']);
  -- #8589 rounds 1-2: a caller admitted only by an organization steward
  -- grant sees named members only where an assignment covers them: whole
  -- chapters for steward carry-over and for live, unscoped chapter-level
  -- higher roles; otherwise the unit, default-unit or committee members of
  -- each scoped steward, coordinator or advisor assignment; and themselves.
  roster_limited := not private.has_organization_role(org, array['coordinator','advisor','admin','vp']);
  -- #13809: stewardship is independent of any higher role the actor also holds.
  steward_roster_chapters := array(
    select scope.chapter_id from private.steward_assignment_scopes(actor,null) scope
    where scope.role='steward' and scope.legacy_chapter_coverage
    union
    select anchor.chapter_id from private.group_anchor_chapters(actor) anchor
    where anchor.organization_id=org);
  roster_chapters := array(
    select scope.chapter_id from private.steward_assignment_scopes(actor,null) scope
    where roster_limited and scope.role='steward' and scope.legacy_chapter_coverage
    union
    -- #9491 S3: chapters a Steward group anchor reaches count as carry-over chapters.
    select anchor.chapter_id from private.group_anchor_chapters(actor) anchor
    where roster_limited and anchor.organization_id=org
    union
    select grant_row.chapter_id from public.member_role_chapters grant_row
    join public.chapters chapter on chapter.id=grant_row.chapter_id and chapter.organization_id=org
    join public.member_chapter_memberships membership on membership.user_id=grant_row.user_id
      and membership.chapter_id=grant_row.chapter_id and membership.status='active'
    where roster_limited and grant_row.user_id=actor and grant_row.role=any(array['coordinator','advisor','admin','vp'])
      and not exists(select 1 from private.chapter_role_scopes scope
        where scope.user_id=grant_row.user_id and scope.chapter_id=grant_row.chapter_id and scope.role=grant_row.role));
  select coalesce(pg_catalog.array_agg(c.id), array[]::text[]) into staff_chapters
  from public.chapters c
  where c.organization_id = org
    and private.actor_has_chapter_staff_role(actor, c.id);

  perform private.mi1_write_tenant_audit(org, 'analytics_snapshot_read', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'surface', 'analytics_parity_workspace'
  ));

  return pg_catalog.jsonb_build_object(
    'organizationId', org,
    'generatedAt', generated,
    'privacyThreshold', privacy_threshold,
    'chapterHealthFloor', health_threshold,
    'members', coalesce((
      -- Count the entire active chapter, not the actor's roster, unit, committee
      -- or search result. Aggregate datasets and their floors below are unchanged.
      with chapter_populations as materialized (
        select membership.chapter_id, pg_catalog.count(*) as active_members
        from public.member_chapter_memberships membership
        join public.chapters chapter on chapter.id=membership.chapter_id and chapter.organization_id=org
        join public.organization_memberships organization_member
          on organization_member.organization_id=org and organization_member.user_id=membership.user_id
          and organization_member.status='active'
        where membership.status='active'
        group by membership.chapter_id
      ), named_steward_scopes as materialized (
        select scope.chapter_id, scope.unit_id, scope.committee_id
        from private.steward_assignment_scopes(actor,null) scope
        where scope.role='steward' and not scope.legacy_chapter_coverage
      )
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org,
        'id', m.user_id::text || ':' || m.chapter_id,
        'name', p.full_name,
        'chapterId', c.id,
        'chapterName', c.name,
        'participationScore', case when privacy.shown then least(100, activity.event_count * 10) end,
        'profileReadiness', case when privacy.shown then
          (case when pg_catalog.char_length(pg_catalog.btrim(p.full_name)) >= 2 then 50 else 0 end) + 50 end,
        'followThrough', case when privacy.shown then least(100, activity.follow_count * 20) end,
        'overallScore', case when privacy.shown then pg_catalog.round((
          least(100, activity.event_count * 10)
          + ((case when pg_catalog.char_length(pg_catalog.btrim(p.full_name)) >= 2 then 50 else 0 end) + 50)
          + least(100, activity.follow_count * 20)
        )::numeric / 3) end,
        'scoreHidden', not privacy.shown,
        'attention', case
          when cases.overdue_cases > 0 then 'urgent'
          when not privacy.shown then null
          when activity.event_count = 0 then 'support'
          when activity.event_count < 5 then 'watch'
          else 'steady'
        end,
        'activeCases', cases.active_cases,
        'overdueCases', cases.overdue_cases,
        'lastActivityAt', case when privacy.shown then activity.last_activity end
      ) order by c.name, p.full_name, m.user_id)
      from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id and c.organization_id = org
      join public.organization_memberships om
        on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
      join public.member_profiles p on p.id = m.user_id
      join chapter_populations population on population.chapter_id=m.chapter_id
      -- #6774: a member who hides their Pulse score keeps their row; only the
      -- activity-derived fields are withheld, and their activity is not read.
      cross join lateral (select p.pulse_score_visible or m.user_id = actor as shown) privacy
      cross join lateral (
        select
          pg_catalog.count(*)::integer as event_count,
          pg_catalog.count(*) filter (
            where e.event_type in ('authorized_contact', 'survey_response', 'event_rsvp')
              and e.occurred_at >= generated - interval '90 days'
          )::integer as follow_count,
          pg_catalog.max(e.occurred_at) as last_activity
        from public.organization_engagement_events e
        where privacy.shown
          and e.organization_id = org
          and e.user_id = m.user_id
          -- Preserve train 2a participation semantics: page views are telemetry.
          and e.event_type <> 'page_view'
          and e.occurred_at >= generated - interval '180 days'
      ) activity
      cross join lateral (
        select
          pg_catalog.count(*) filter (where cs.status = 'active')::integer as active_cases,
          pg_catalog.count(*) filter (
            where cs.status = 'active' and cs.deadline < private.local_day(cs.time_zone, generated)
          )::integer as overdue_cases
        from public.member_cases cs
        where cs.organization_id = org
          and cs.chapter_id = c.id
          and cs.user_id = m.user_id
          and cs.status = 'active'
          and case
            when org_case_reader and not scoped_actor
              and (not cs.is_restricted or org_restricted_reader)
              and cs.chapter_id = any(staff_chapters)
              and (may_read_unassigned or cs.steward_user_id=actor or cs.coordinator_user_id=actor
                or cs.chapter_id=any(default_steward_chapters))
              and not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=cs.id)
            then true
            when not scoped_actor and not cs.is_restricted and cs.user_id<>actor
              and cs.chapter_id=any(default_steward_chapters)
              and not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=cs.id)
            then true
            else case when may_read_unassigned or cs.steward_user_id=actor or cs.coordinator_user_id=actor
                or cs.chapter_id=any(default_steward_chapters)
              then private.casework_staff_can_read(cs.id) else false end
          end
      ) cases
      where m.status = 'active'
        and (not roster_limited or m.user_id = actor or m.chapter_id = any(roster_chapters)
          or exists(select 1 from (
              select steward_scope.unit_id,steward_scope.committee_id
              from private.steward_assignment_scopes(actor,m.chapter_id) steward_scope
              where steward_scope.role='steward' and not steward_scope.legacy_chapter_coverage and steward_scope.chapter_id=m.chapter_id
              union all
              select role_scope.unit_id,role_scope.committee_id
              from private.chapter_role_scopes role_scope
              join public.member_role_chapters grant_row on grant_row.user_id=role_scope.user_id
                and grant_row.chapter_id=role_scope.chapter_id and grant_row.role=role_scope.role
              join public.member_chapter_memberships membership on membership.user_id=role_scope.user_id
                and membership.chapter_id=role_scope.chapter_id and membership.status='active'
              where role_scope.user_id=actor and role_scope.chapter_id=m.chapter_id
                and role_scope.role=any(array['coordinator','advisor'])) scope
            where ((scope.unit_id is not null and (
                  exists(select 1 from private.chapter_unit_members physical
                    where physical.unit_id=scope.unit_id and physical.chapter_id=m.chapter_id and physical.user_id=m.user_id)
                  or (exists(select 1 from private.chapter_units unit
                      where unit.id=scope.unit_id and unit.chapter_id=m.chapter_id and unit.is_default)
                    and not exists(select 1 from private.chapter_unit_members physical
                      where physical.user_id=m.user_id and physical.chapter_id=m.chapter_id))))
                or (scope.committee_id is not null and exists(select 1 from private.chapter_committees committee
                  join private.chapter_committee_members member on member.committee_id=committee.id and member.chapter_id=committee.chapter_id
                  where committee.id=scope.committee_id and committee.chapter_id=m.chapter_id and member.user_id=m.user_id
                    and committee.starts_on<=private.chapter_local_day(committee.chapter_id) and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id)))))))

        and (population.active_members <= 25
          or m.chapter_id = any(steward_roster_chapters)
          or exists(select 1 from (
              select steward_scope.unit_id,steward_scope.committee_id
              from named_steward_scopes steward_scope
              where steward_scope.chapter_id=m.chapter_id
            ) scope
            where ((scope.unit_id is not null and (
                  exists(select 1 from private.chapter_unit_members physical
                    where physical.unit_id=scope.unit_id and physical.chapter_id=m.chapter_id and physical.user_id=m.user_id)
                  or (exists(select 1 from private.chapter_units unit
                      where unit.id=scope.unit_id and unit.chapter_id=m.chapter_id and unit.is_default)
                    and not exists(select 1 from private.chapter_unit_members physical
                      where physical.user_id=m.user_id and physical.chapter_id=m.chapter_id))))
                or (scope.committee_id is not null and exists(select 1 from private.chapter_committees committee
                  join private.chapter_committee_members member on member.committee_id=committee.id and member.chapter_id=committee.chapter_id
                  where committee.id=scope.committee_id and committee.chapter_id=m.chapter_id and member.user_id=m.user_id
                    and committee.starts_on<=private.chapter_local_day(committee.chapter_id) and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id))))))
        )
    ), '[]'::jsonb),
    'chapterHealth', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org,
        'chapterId', c.id,
        'chapterName', c.name,
        'memberCount', totals.member_count,
        'protected', totals.member_count < health_threshold
          or (latest.id is not null and latest.member_count < health_threshold),
        'score', case when totals.member_count >= health_threshold and latest.member_count >= health_threshold
          then latest.score else null end,
        'drivers', case when totals.member_count >= health_threshold and latest.member_count >= health_threshold
          then pg_catalog.jsonb_build_object(
            'participation', latest.participation,
            'caseTimeliness', latest.case_timeliness,
            'stewardCapacity', latest.steward_capacity,
            'trainingCoverage', latest.training_coverage,
            'communicationReach', latest.communication_reach,
            'governanceReadiness', latest.governance_readiness
          ) else null end,
        'trend', case when totals.member_count >= health_threshold then coalesce(trend.points, '[]'::jsonb) else '[]'::jsonb end
      ) order by c.name)
      from public.chapters c
      cross join lateral (
        select pg_catalog.count(*)::integer as member_count
        from public.member_chapter_memberships m
        join public.organization_memberships om
          on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
        where m.chapter_id = c.id and m.status = 'active'
      ) totals
      left join lateral (
        select s.* from public.chapter_health_snapshots s
        where s.chapter_id = c.id order by s.measured_on desc limit 1
      ) latest on true
      left join lateral (
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'measuredOn', history.measured_on, 'score', history.score
        ) order by history.measured_on) as points
        from (
          select s.measured_on, s.score
          from public.chapter_health_snapshots s
          where s.chapter_id = c.id and s.member_count >= health_threshold
          order by s.measured_on desc limit 36
        ) history
      ) trend on true
      where c.organization_id = org
    ), '[]'::jsonb),
    'datasets', coalesce((
      select pg_catalog.jsonb_agg(dataset.value order by dataset.sort_key)
      from (
        select 0 as sort_key, pg_catalog.jsonb_build_object(
          'organizationId', org,
          'id', 'organization:chapter-health',
          'label', 'Chapter health',
          'description', 'Latest protected chapter health score.',
          'scope', 'organization',
          'chapterId', null,
          'rows', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'label', qualified.name, 'value', qualified.score
          ) order by qualified.name), '[]'::jsonb)
        ) as value
        from (
          select c.name, latest.score
          from public.chapters c
          cross join lateral (
            select pg_catalog.count(*)::integer as member_count
            from public.member_chapter_memberships m
            join public.organization_memberships om
              on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
            where m.chapter_id = c.id and m.status = 'active'
          ) totals
          join lateral (
            select s.score, s.member_count from public.chapter_health_snapshots s
            where s.chapter_id = c.id order by s.measured_on desc limit 1
          ) latest on true
          where c.organization_id = org and totals.member_count >= health_threshold
            and latest.member_count >= health_threshold
        ) qualified
        union all
        select 100 + c.order_index, pg_catalog.jsonb_build_object(
          'organizationId', org,
          'id', 'chapter:' || c.id || ':health-trend',
          'label', c.name || ' health trend',
          'description', 'Protected chapter score history.',
          'scope', 'chapter',
          'chapterId', c.id,
          'rows', coalesce((
            select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'label', s.measured_on::text, 'value', s.score
            ) order by s.measured_on)
            from public.chapter_health_snapshots s
            where s.chapter_id = c.id and s.member_count >= greatest(privacy_threshold, health_threshold)
          ), '[]'::jsonb)
        )
        from public.chapters c
        where c.organization_id = org
          and (select pg_catalog.count(*) from public.member_chapter_memberships m
               join public.organization_memberships om
                 on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
               where m.chapter_id = c.id and m.status = 'active') >= privacy_threshold
      ) dataset
    ), '[]'::jsonb),
    'layouts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', l.id,
        'organizationId', l.organization_id,
        'name', l.name,
        'scope', l.scope,
        'chapterId', l.chapter_id,
        'spec', l.spec,
        'canEdit', l.owner_user_id = (select auth.uid())
          or private.has_organization_role(org, array['admin']),
        'updatedAt', l.updated_at
      ) order by l.updated_at desc)
      from public.organization_analytics_layouts l
      where l.organization_id = org
        and l.archived_at is null
        and (
          (l.scope = 'personal' and l.owner_user_id = (select auth.uid()))
          or l.scope in ('chapter', 'organization')
        )
    ), '[]'::jsonb)
  );
end;
end;
$function$;

-- public.list_contract_clause_grievance_counts(): organization_officer (a restriction bypass only) reads Admin and VP.
CREATE OR REPLACE FUNCTION public.list_contract_clause_grievance_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  org uuid := private.mi1_require_selected_organization();
  v_actor uuid := (select auth.uid());
  staff boolean;
  steward_hat boolean;
  coordinator_chapters text[];
  staff_organization uuid;
  organization_officer boolean;
  granted_cases uuid[];
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.is_organization_member(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- A platform organization's per-article case counts are platform results.
  if private.organization_is_platform(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  -- Same clause visibility as public.list_contract_clauses.
  staff := private.has_organization_role(
    org,
    array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  );

  -- Caller-only inputs of the member_cases SELECT policies, resolved once.
  -- mfa_assurance is already satisfied by the gate above.
  steward_hat := coalesce(public.member_has_role(array['steward']), false);
  coordinator_chapters := array(select private.staff_visible_chapter_scope('coordinator'));
  staff_organization := private.current_mobile_staff_organization();
  organization_officer := coalesce(
    private.has_organization_role(staff_organization, array['admin', 'vp']),
    false
  );
  granted_cases := array(
    select g.case_id
    from public.casework_access_grants g
    where g.grantee_user_id = v_actor
      and g.revoked_at is null
  );

  -- Each visible case's articles are normalized and split into tokens ONCE,
  -- then joined to the caller-visible clause articles on equality. The
  -- 20260925110500 body re-ran the regexp_replace for every (clause, case)
  -- pair as a LIKE join filter, so its cost grew with clauses x cases.
  return coalesce((
    with actor_scope as materialized (
    select
      exists(select 1 from (select * from private.steward_assignment_scopes(v_actor,null) where not legacy_chapter_coverage) s where s.user_id=v_actor) as has_scoped_grants,
      -- #8589 stage 148: chapters where the organization steward grant is the
      -- caller's only steward authority take the shared case oracle.
      array(select ch.id from public.chapters ch
        where ch.organization_id=org
          and private.organization_steward_unassigned(v_actor,ch.id)) as unassigned_chapters,
      array(
        select ch.id from public.chapters ch
        left join private.chapter_access_policies target_policy on target_policy.chapter_id=ch.id
        where ch.organization_id=org
          and coalesce(target_policy.steward_grievances,true)
          and (not private.staff_mfa_required(ch.organization_id) or private.has_second_factor(v_actor))
          and (private.chapter_organization_role_allowed(ch.id,array['steward'])
            or private.member_has_chapter_role(ch.id,array['steward'])
            or exists(select 1 from public.member_role_chapters r
              join public.chapters source on source.id=r.chapter_id and source.organization_id=ch.organization_id
              join public.member_chapter_memberships actor on actor.chapter_id=r.chapter_id and actor.user_id=r.user_id and actor.status='active'
              join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
              where r.user_id=v_actor and r.role='steward' and private.member_has_chapter_role(r.chapter_id,array['steward'])))
      ) as default_steward_chapters
    ), visible_cases as (
      select cs.id,
             ',' || pg_catalog.regexp_replace(
               pg_catalog.lower(pg_catalog.btrim(cs.articles)),
               '[[:space:]]*[,;/]+[[:space:]]*',
               ',',
               'g'
             ) || ',' as line
      from public.member_cases cs
      left join public.member_profiles case_owner
        on coordinator_chapters <> '{}'::text[]
       and case_owner.id = cs.user_id
      where cs.organization_id = org
        and cs.articles is not null
        and pg_catalog.btrim(cs.articles) <> ''
        and case when (select s.has_scoped_grants from actor_scope s)
          or cs.chapter_id=any((select s.unassigned_chapters from actor_scope s)::text[])
          or exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=cs.id)
        then private.chapter_case_readable(cs)
        else (
          cs.user_id = v_actor
          or (cs.steward_user_id = v_actor and steward_hat)
          or (case_owner.chapter_id = any(coordinator_chapters) and (
            not cs.is_restricted or cs.coordinator_user_id = v_actor
            or (cs.organization_id = staff_organization and organization_officer)
            or cs.id = any(granted_cases)))
          or (not cs.is_restricted
            and cs.chapter_id=any((select s.default_steward_chapters from actor_scope s)::text[])
            and exists(select 1 from public.member_chapter_memberships member
              join public.organization_memberships om on om.user_id=member.user_id and om.organization_id=org and om.status='active'
              where member.user_id=cs.user_id and member.chapter_id=cs.chapter_id and member.status='active'))
        ) end

    ),
    case_articles as (
      select v.id as case_id, token.article
      from visible_cases v
      cross join lateral pg_catalog.unnest(
        pg_catalog.string_to_array(pg_catalog.btrim(v.line, ','), ',')
      ) as token(article)
      where token.article <> ''
    ),
    -- Counted per token before the clause join and materialized, so the join
    -- only ever sees distinct tokens: the planner cannot rescan member_cases
    -- (or re-run the regexp) once per clause article when statistics are thin.
    token_counts as materialized (
      select ca.article, pg_catalog.count(distinct ca.case_id)::integer as n
      from case_articles ca
      group by ca.article
    ),
    visible_articles as (
      select distinct pg_catalog.lower(pg_catalog.btrim(c.article)) as article
      from public.contract_clauses c
      where c.organization_id = org
        and (staff or c.status = 'published')
    )
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'article', counts.article,
      'count', counts.n
    ) order by counts.article)
    from (
      select a.article, t.n
      from visible_articles a
      join token_counts t on t.article = a.article
    ) counts
  ), '[]'::jsonb);
end;

end;
$function$;

-- True when the case is restricted and the caller may not see it. Definer, so
-- a policy can ask it about a case the caller's own member_cases policies
-- hide; it answers only that one question and returns no case data.
create function private.member_case_restriction_hides(p_case_id uuid)
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $function$
begin
  return exists (
    select 1 from public.member_cases c
    where c.id = p_case_id and c.is_restricted and not coalesce(private.member_case_row_visible(c), false)
  );
end;
$function$;
revoke all on function private.member_case_restriction_hides(uuid) from public, anon, authenticated, service_role;
grant execute on function private.member_case_restriction_hides(uuid) to authenticated;

alter policy casework_audit_events_staff_read on public.casework_audit_events using (private.has_organization_role(organization_id, ARRAY['admin'::text, 'vp'::text]) OR (private.has_organization_role(organization_id, ARRAY['advisor'::text]) AND ((case_id IS NULL) OR (NOT private.member_case_restriction_hides(case_id)))) OR (private.has_organization_role(organization_id, ARRAY['coordinator'::text]) AND ((case_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.member_cases c
  WHERE (c.id = casework_audit_events.case_id))))) OR ((case_id IS NOT NULL) AND private.casework_staff_can_read(case_id)) OR ((case_id IS NULL) AND private.account_lifecycle_retained_case_scope_allows('casework_audit'::text, (id)::text, chapter_id)));
comment on policy casework_audit_events_staff_read on public.casework_audit_events is 'Limit every existing read and write path to active chapter and container authority; private grievance identities require an assigned or oversight role. #14655: Admin and VP read every audit row of their organization; an Advisor reads them except a restricted case''s rows it may not see (restricted cases are counts only for an Advisor).';

comment on function public.get_advisor_desk_trends(text, integer) is
  'REQ-UNIONGROUND-STAFF-DESK-FIGURES-TRENDS-TABLE-20261208 (#13252): the Advisor desk''s membersCovered, openGrievances, resolvedGrievances, stewardCount and resolutionRate per week, month or year in the group''s zone, over get_advisor_overview''s scope. Members covered and the steward count are today''s only: every earlier period is null with reason history_unavailable, since account deletion, re-joined memberships and grant audits that changed nothing leave no provable earlier count. Values under the small-group floor, or refused by the partition-D guard, are null with reason small_group. #14655: restrictedOpen is how many of the current period''s open cases are restricted (counted only, never opened), null when the open figure is not released. Advisor or admin role, two-step sign-in and an organization required (42501); other units 22023.';

-- A helper the account-lifecycle trigger surface reaches keeps a current receipt.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid = any(array[
     'private.casework_staff_can_access(uuid)'::regprocedure
   ]::regprocedure[])
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;

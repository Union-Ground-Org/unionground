-- #14851 (REQ-UNIONGROUND-CHAPTER-BUDGET-PRESIDENT-READ-ONLY-20261219), pick 24C
--: Admin and
-- Treasurer save a chapter budget, the President reads it.
--
-- save_chapter_budget refuses a caller whose only budget access is reading.
-- Save stays with whoever private.chapter_finance_can says holds
-- finance_records: an Admin, or a Treasurer whose chapter has not switched the
-- duty off. The President, also an acting one, and a member who was only given
-- a budget office read and do not save. A President who is also Admin, or
-- Treasurer with the duty, keeps Save. A refusal changes nothing.
-- get_chapter_budget_access says the same in canWrite; every other answer is as
-- before.
--
-- Undo: the file of the same name in supabase/rollback.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.save_chapter_budget(uuid,text,uuid,integer,text,date,date,text,jsonb,text)'))
      is distinct from '831783764b50beb76ed003714bff03f0'
  then
    raise exception 'unreviewed predecessor: public.save_chapter_budget(uuid,text,uuid,integer,text,date,date,text,jsonb,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.get_chapter_budget_access(uuid,text,integer)'))
      is distinct from '84aae54194c3d2068bab49781fe22567'
  then
    raise exception 'unreviewed predecessor: public.get_chapter_budget_access(uuid,text,integer)' using errcode = '55000';
  end if;
end;
$predecessor$;

create or replace function public.save_chapter_budget(p_expected_org uuid, p_expected_chapter text, p_id uuid, p_revision integer, p_title text, p_period_start date, p_period_end date, p_notes text, p_items jsonb, p_currency text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare ctx record; line jsonb; saved private.chapter_budgets%rowtype; v_digits integer;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if not private.mfa_satisfied() then raise exception 'MFA required' using errcode = '42501'; end if;
  select * into ctx from private.chapter_budget_context(p_expected_org, p_expected_chapter);
  if not ctx.can_read then raise exception 'budget office required' using errcode = '42501'; end if;
  -- #14851 (pick 24C): refuse a caller whose only budget access is reading.
  -- finance_records is the write duty: an Admin, or a Treasurer whose chapter
  -- has not switched the duty off. A President, also an acting one, or a member
  -- who was only given a budget office reads and does not save.
  if not private.chapter_finance_can(ctx.chapter_id, 'finance_records') then
    raise exception 'budget writes belong to an Admin or the Treasurer' using errcode = '42501';
  end if;
  -- #11327: the amounts were parsed in this currency, in its own smallest unit.
  v_digits := private.money_currency_require(ctx.organization_id, p_currency);
  if p_title is null or pg_catalog.char_length(pg_catalog.btrim(p_title)) not between 1 and 160
     or p_period_start is null or p_period_end is null or p_period_end < p_period_start
     or p_notes is null or pg_catalog.char_length(p_notes) > 4000
     or p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array' then
    raise exception 'invalid budget' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_items) not between 1 and 100 or pg_catalog.octet_length(p_items::text) > 65536 then
    raise exception 'invalid budget items' using errcode = '22023';
  end if;
  for line in select value from pg_catalog.jsonb_array_elements(p_items) loop
    if pg_catalog.jsonb_typeof(line) <> 'object' or line - array['name','planned','actual'] <> '{}'::jsonb
       or not line ?& array['name','planned','actual']
       or pg_catalog.jsonb_typeof(line->'name') <> 'string'
       or pg_catalog.char_length(pg_catalog.btrim(line->>'name')) not between 1 and 160
       or pg_catalog.jsonb_typeof(line->'planned') <> 'number' or pg_catalog.jsonb_typeof(line->'actual') <> 'number' then
      raise exception 'invalid budget item' using errcode = '22023';
    end if;
    if abs((line->>'planned')::numeric) > 9999999999.99 or abs((line->>'actual')::numeric) > 9999999999.99
       or (line->>'planned')::numeric <> round((line->>'planned')::numeric, v_digits)
       or (line->>'actual')::numeric <> round((line->>'actual')::numeric, v_digits) then
      raise exception 'invalid budget amount' using errcode = '22023';
    end if;
  end loop;
  if p_id is null then
    if p_revision is distinct from 0 then raise exception 'budget conflict' using errcode = 'PT409'; end if;
    insert into private.chapter_budgets (organization_id, chapter_id, title, period_start, period_end, notes, items)
      values (ctx.organization_id, ctx.chapter_id, pg_catalog.btrim(p_title), p_period_start, p_period_end, p_notes, p_items)
      returning * into saved;
  else
    update private.chapter_budgets set title = pg_catalog.btrim(p_title), period_start = p_period_start,
      period_end = p_period_end, notes = p_notes, items = p_items, revision = revision + 1
      where id = p_id and organization_id = ctx.organization_id and chapter_id = ctx.chapter_id and revision = p_revision
      returning * into saved;
    if not found then raise exception 'budget conflict' using errcode = 'PT409'; end if;
  end if;
  insert into public.organization_audit_ledger
    (organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata)
  values (ctx.organization_id, 'administration', 'chapter_budget_saved', case when p_id is null then 'create' else 'update' end,
    (select auth.uid()), 'document', saved.id::text, extensions.gen_random_uuid(),
    pg_catalog.jsonb_build_object('chapterId', ctx.chapter_id));
  return pg_catalog.to_jsonb(saved);
end;
$$;

revoke all on function public.save_chapter_budget(uuid,text,uuid,integer,text,date,date,text,jsonb,text) from public, anon, authenticated, service_role;
grant execute on function public.save_chapter_budget(uuid,text,uuid,integer,text,date,date,text,jsonb,text) to authenticated;

-- canWrite is the same answer the save uses, so the website shows Save exactly
-- where the server accepts it. Everything else is 20261220234000's text.
CREATE OR REPLACE FUNCTION public.get_chapter_budget_access(p_expected_org uuid, p_expected_chapter text, p_page integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ctx record;
  people jsonb := '[]'::jsonb;
  caller uuid := (select auth.uid());
  chapter text := private.current_member_chapter();
begin
  -- This mount-time capability probe reveals nothing to ordinary members.
  -- Only callers with a chapter grant or explicit office need staff step-up.
  if not exists (select 1 from public.organization_role_grants g
      where g.user_id=caller and g.organization_id=private.current_member_organization() and g.role='admin')
     and not exists (select 1 from private.effective_chapter_roles r
      where r.user_id = caller and r.chapter_id = chapter and r.role in ('vp', 'admin', 'treasurer'))
     and not exists (select 1 from public.member_chapter_memberships m
      where m.user_id = caller and m.chapter_id = chapter and m.status = 'active' and m.budget_office is not null) then
    return pg_catalog.jsonb_build_object('canRead', false, 'canWrite', false, 'canAssign', false, 'members', people);
  end if;
  perform private.member_pin_require_full_session();
  if not private.mfa_satisfied() then raise exception 'MFA required' using errcode = '42501'; end if;
  select * into ctx from private.chapter_budget_context(p_expected_org, p_expected_chapter);
  if p_page is null or p_page < 0 or p_page > 10000 then raise exception 'invalid page' using errcode = '22023'; end if;
  if ctx.can_assign then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', m.user_id, 'name', p.full_name, 'office', m.budget_office) order by m.user_id), '[]'::jsonb)
    into people from (select cm.user_id, cm.budget_office from public.member_chapter_memberships cm
      join public.organization_memberships om on om.user_id = cm.user_id and om.organization_id = ctx.organization_id and om.status = 'active'
      where cm.chapter_id = ctx.chapter_id and cm.status = 'active'
      order by cm.user_id limit 21 offset p_page * 20) m
      join public.member_profiles p on p.id = m.user_id;
  end if;
  return pg_catalog.jsonb_build_object('canRead', ctx.can_read,
    'canWrite', private.chapter_finance_can(ctx.chapter_id, 'finance_records'), 'canAssign', ctx.can_assign, 'members', people,
    'legacyRead',exists(select 1 from private.effective_chapter_roles r where r.user_id=caller and r.chapter_id=chapter and r.role='vp') or exists(select 1 from public.member_chapter_memberships m where m.user_id=caller and m.chapter_id=chapter and m.status='active' and m.budget_office is not null));
end;
$function$;

revoke all on function public.get_chapter_budget_access(uuid, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.get_chapter_budget_access(uuid, text, integer) to authenticated;

update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'public.save_chapter_budget(uuid,text,uuid,integer,text,date,date,text,jsonb,text)'::regprocedure,
     'public.get_chapter_budget_access(uuid,text,integer)'::regprocedure)
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;

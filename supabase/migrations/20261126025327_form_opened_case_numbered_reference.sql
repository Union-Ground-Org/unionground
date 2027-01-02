-- BUG-UNIONGROUND-FORM-OPENED-CASE-HEX-REFERENCE-20261126 (#10206).
--
-- A case a steward opens from an approved grievance form got the reference
-- GR-YYYY-F plus the first 8 hex characters of the new case id (demo Walk 69:
-- GR-2026-F50611d54 in the Coordinator's What to do next list), while every
-- other case writer gives GR-YYYY-NNNNN from private.member_case_suffix().
--
-- One change, in this one function: the reference is GR-YYYY- plus
-- private.member_case_suffix(), with the bounded unique-violation retry
-- create_member_case and open_member_case use (five tries, then the clean
-- error this function already raised). Only a clash on the (user_id,
-- reference) constraint is retried, each try with a fresh case id; any other
-- unique violation is re-raised unchanged. It stays made on the server and
-- unknowable to the member (pre-mortem #3). The signature, language,
-- SECURITY DEFINER, search_path, owner, grants and every guard are unchanged;
-- create or replace keeps the owner and grants. No stored reference changes:
-- cases already opened from a form keep their number, and the demo seed
-- changes its own four demo cases afterwards.
--
-- The body is re-emitted from the live definition 20261104075000 installed.
-- The preflight refuses to run unless the installed definition is exactly that
-- body (md5 of pg_get_functiondef 50d96c3ecede5e0f3beb3871f512fce0, the
-- bodyMd5 scripts/db-contract.json pins).
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
-- pg_get_functiondef qualifies types the same way under this path as under an
-- empty one (pg_catalog is always searched), so the definition hash is stable.
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.open_form_as_case(uuid)'::regprocedure)) <> '50d96c3ecede5e0f3beb3871f512fce0' then
    raise exception 'unreviewed predecessor: public.open_form_as_case(uuid)' using errcode = '55000';
  end if;
  if exists (
    select 1 from private.account_lifecycle_trigger_review
    where kind = 'function' and schema_name = 'public' and table_name = ''
      and object_name = 'open_form_as_case(p_form_id uuid)'
      and definition_hash <> '50d96c3ecede5e0f3beb3871f512fce0'
  ) then
    raise exception 'stale trigger receipt: public.open_form_as_case(uuid)' using errcode = '55000';
  end if;
end;
$preflight$;

CREATE OR REPLACE FUNCTION public.open_form_as_case(p_form_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  rec record;
  new_case uuid;
  ref text;
  attempts integer;
  violated text;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;

  select f.id, f.user_id, f.status, f.template_key, f.template_version, f.answers, f.case_id, coalesce(p.language, 'en') as lang into rec
    from (select scope_form.* from public.member_forms scope_form where private.member_form_scope_and_identity_allowed(scope_form)) f
    left join public.member_profiles p on p.id = f.user_id
    where f.id = p_form_id for update of f;
  -- Not-found, the caller's own form, member-private states (draft/returned
  -- are never steward-visible), and out-of-chapter-scope targets all collapse
  -- to one generic error so a steward holding a guessed form UUID cannot use
  -- the status-specific raises below as an existence oracle for another
  -- member's in-progress filing.
  if not found or rec.user_id = caller or rec.status in ('draft', 'returned')
     or not public.staff_can_see_user(rec.user_id, 'steward') then
    raise exception 'form not found or your own' using errcode = '22023';
  end if;
  if rec.status <> 'approved' then
    raise exception 'only approved forms can be opened as cases' using errcode = '22023';
  end if;
  if rec.template_key not in ('grievance', 'alliance_grievance') then
    raise exception 'only grievance forms can be opened as cases' using errcode = '22023';
  end if;
  if rec.case_id is not null then
    raise exception 'this form already has a case' using errcode = '22023';
  end if;

  -- server-generated reference (pre-mortem #3): the form id is member-visible,
  -- so a reference derived from it could be pre-inserted to block this call.
  -- The reference is the same GR-YYYY-NNNNN every other case writer makes:
  -- private.member_case_suffix() draws five CSPRNG digits on the server, so
  -- the member can neither predict nor choose it (members have no insert on
  -- member_cases). Only a collision with one of the member's own references
  -- (the (user_id, reference) unique constraint) is retried, with a fresh
  -- case id and a fresh suffix on every try; any other unique violation is
  -- re-raised unchanged. The case_id-null guard keeps this single-shot, and
  -- exhausting the bounded retry surfaces as the same clean error rather than
  -- a duplicate case. No action-log write here: steward actions never mint
  -- member points.
  attempts := 0;
  loop
    attempts := attempts + 1;
    new_case := extensions.gen_random_uuid();
    ref := 'GR-' || pg_catalog.to_char(now(), 'YYYY') || '-' || private.member_case_suffix();
    begin
      insert into public.member_cases (id, user_id, reference, title, case_type, articles, step)
      values (
        new_case,
        rec.user_id,
        ref,
        coalesce(nullif(pg_catalog.btrim(pg_catalog.left(coalesce(rec.answers->>'summary', ''), 200)), ''), 'Grievance from submitted form'),
        'Grievance',
        pg_catalog.btrim(pg_catalog.left(coalesce(rec.answers->>'articles', ''), 200)),
        'Intake')
      returning id into new_case;
      exit;
    exception when unique_violation then
      get stacked diagnostics violated = constraint_name;
      if violated is distinct from 'member_cases_user_id_reference_key' then
        raise;
      end if;
      if attempts >= 5 then
        raise exception 'a case with this reference already exists for the member' using errcode = '23505';
      end if;
    end;
  end loop;

  update public.member_forms set case_id = new_case, updated_at = now() where id = p_form_id and private.member_form_case_readable(p_form_id);

  if rec.lang = 'es' then
    insert into public.member_notifications (user_id, title, body, kind)
    values (rec.user_id, 'Caso de queja abierto',
      private.form_template_label_localized(rec.template_key, rec.template_version, rec.lang) || ' — tu delegado abrió el caso ' || ref || ' a partir de tu formulario aprobado. Síguelo en Casos.', 'cases');
  else
    insert into public.member_notifications (user_id, title, body, kind)
    values (rec.user_id, 'Grievance case opened',
      private.form_template_label_localized(rec.template_key, rec.template_version, rec.lang) || ' — your steward opened case ' || ref || ' from your approved form. Track it under Cases.', 'cases');
  end if;

  perform private.learning_case_journal('case_create', new_case, null);
  return new_case;
end;
end;
end;
$function$;

-- Grants are unchanged by create or replace. A function the account-lifecycle
-- trigger surface reaches keeps a current receipt; absent receipts stay absent.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid = 'public.open_form_as_case(uuid)'::regprocedure
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;

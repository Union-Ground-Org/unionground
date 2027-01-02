-- PERF-UNIONGROUND-CHAPTER-CASE-SEARCH-COUNTS-EVERY-CASE-20261224 (list #15869)
--
-- In the Casework hub a Grievance coordinator looks through the cases of a
-- chapter (src/lib/caseworkApi.js, loadChapterCaseHistory). The table read asks
-- the row rule about each case of the chapter, one at a time, before the text is
-- looked at, and a second time for the exact count: 3 to 10 seconds with 5,000
-- cases, where the site stops a read after 8.
--
-- public.find_chapter_cases asks the same rule once for all cases of the
-- chapter, in private.case_reads_for_caller (#15743, #16459), and only then
-- compares the search with the cases the caller may open. It answers with ids
-- and the exact count, never with a word of a case: the rows on screen are still
-- read from the table, through every row policy. A session without its second
-- step, or with only its PIN, finds nothing, as in the table.
--
-- The text is plain text. In the table read a star and an underscore stood for
-- anything, and percent signs and commas were left out; here each finds itself.
-- The time of an answer follows how many cases the chapter has, not their words.
--
-- One new function. Nothing is replaced; no table, index, policy, row or
-- existing right changes, and no table is locked. The website falls back to the
-- table read while the function is missing. Undo: supabase/rollback, same name.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
do $check$
declare changed text;
begin
  select pg_catalog.string_agg(expected.routine, ', ' order by expected.routine) into changed
  from (values
    ('private.case_reads_for_caller(uuid[])', 'effe8216ae97b62bb34f30370496531d'),
    ('private.chapter_case_readable(public.member_cases)', '2a705527293090eeb9eee6f19cabf3d8'),
    ('private.member_pin_session_restricted()', '457ec1174ecf96a0a3d5e479bde5a02f'),
    ('private.mfa_satisfied()', '4a2f3f4b41b3d90496ae2e9e4f38b9f9')
  ) expected(routine, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.routine)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5;
  if changed is not null then
    raise exception 'reviewed predecessor changed: %', changed using errcode = '55000';
  end if;
  -- The function repeats what these policies ask. Another policy that limits reading, or another wording, must be weighed here first.
  if (select pg_catalog.array_agg(pg_catalog.concat_ws(' ', polname, polcmd, case when polpermissive then 'permissive' else 'restrictive' end,
        polroles::regrole[]::text, pg_catalog.pg_get_expr(polqual, polrelid)) order by polname) from pg_catalog.pg_policy
      where polrelid = 'public.member_cases'::regclass and polcmd in ('r', '*'))
    is distinct from array[
      'chapter_access_scope * restrictive {authenticated} private.chapter_case_readable(member_cases.*)',
      'member_cases_select r permissive {authenticated} private.chapter_case_readable(member_cases.*)',
      'member_pin_step_up * restrictive {authenticated} (NOT ( SELECT private.member_pin_session_restricted() AS member_pin_session_restricted))',
      'mfa_assurance * restrictive {authenticated} ( SELECT private.mfa_satisfied() AS mfa_satisfied)'] then
    raise exception 'row policies of public.member_cases changed' using errcode = '55000';
  end if;
end;
$check$;

create function public.find_chapter_cases(p_chapter text, p_text text default null, p_people uuid[] default null, p_status text default null,
  p_case_type text default null, p_step text default null, p_restricted boolean default null, p_page integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  first_row bigint := greatest(coalesce(p_page, 0), 0)::bigint * 50;
  -- Typed text, never a pattern of the caller's: \, % and _ stand for themselves.
  text_like text := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(p_text, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  step_like text := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(p_step, '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  if (select auth.uid()) is null or p_chapter is null then
    raise exception 'chapter required' using errcode = '42501';
  end if;
  -- What the row policies on public.member_cases ask of the session (mfa_assurance, member_pin_step_up).
  if private.mfa_satisfied() is not true or private.member_pin_session_restricted() is not false then
    return pg_catalog.jsonb_build_object('total', 0, 'ids', '[]'::jsonb);
  end if;
  return (
    with cases as materialized (
      select c.id, c.user_id, c.updated_at, c.status, c.case_type, c.is_restricted, c.step, c.reference, c.title
      from public.member_cases c where c.chapter_id = p_chapter
    ), readable as materialized (
      -- private.chapter_case_readable for every case, asked once for the whole list. Every filter comes after
      -- it, so a case the caller may not open is compared with nothing and can change no answer and no error.
      select c.* from cases c
      join private.case_reads_for_caller(array(select id from cases)) reading on reading.case_id = c.id
      where reading.readable
    ), found as materialized (
      select c.id, c.updated_at from readable c
      where (p_status is null or c.status = p_status)
        and (p_case_type is null or c.case_type = p_case_type)
        and (p_restricted is null or c.is_restricted = p_restricted)
        and (p_step is null or c.step ilike step_like)
        and (p_text is null or c.reference ilike text_like or c.title ilike text_like or c.user_id = any (p_people))
    )
    select pg_catalog.jsonb_build_object('total', (select pg_catalog.count(*) from found),
      'ids', coalesce((select pg_catalog.jsonb_agg(page.id order by page.updated_at desc, page.id)
        from (select id, updated_at from found order by updated_at desc, id limit 50 offset first_row) page), '[]'::jsonb)));
end;
$function$;
revoke all on function public.find_chapter_cases(text, text, uuid[], text, text, text, boolean, integer) from public, anon, authenticated, service_role;
grant execute on function public.find_chapter_cases(text, text, uuid[], text, text, text, boolean, integer) to authenticated;
comment on function public.find_chapter_cases(text, text, uuid[], text, text, text, boolean, integer) is
  '#15869: the ids and the exact count of the cases of one chapter that match the Casework hub''s search and that the caller may open (private.chapter_case_readable, asked once for the list). No word of a case: the page reads its rows from public.member_cases.';

notify pgrst, 'reload schema';
commit;

-- Tooling ledger 990 (review of #12107): pin every page of the phone Case
-- queue to the chapter the phone shows.
--
-- public.list_coordinator_cases resolves the caller's selected chapter
-- (private.current_member_chapter()) again on each page. When the selection
-- moves to another chapter and back during a paged walk, the client's checks
-- before and after the walk both pass, a middle page comes from the other
-- chapter (its own-chapter rows then read as "Shared with you") and the keyset
-- cursor can skip cases of the chapter the phone shows.
--
-- public.list_coordinator_cases_in_chapter takes the chapter the client
-- expects and refuses a page when the selection is any other chapter. It is
-- STABLE, as is the page it returns, so the selection it checks and the rows
-- of the page are read from one snapshot. It adds no access: it returns
-- exactly the four-argument function's page, as the same invoker. The
-- four-argument function stays as it is for the website and installed phones.
begin;
set local search_path = pg_catalog, public;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
begin
  if pg_catalog.to_regprocedure('public.list_coordinator_cases(text,date,uuid,integer)') is null then
    raise exception 'missing predecessor: public.list_coordinator_cases(text,date,uuid,integer)' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('public.list_coordinator_cases_in_chapter(text,text,date,uuid,integer)') is not null then
    raise exception 'public.list_coordinator_cases_in_chapter already exists' using errcode = '55000';
  end if;
end
$predecessor$;

create function public.list_coordinator_cases_in_chapter(
  p_chapter_id text,
  p_focus text,
  p_after_deadline date,
  p_after_id uuid,
  p_limit integer
)
returns setof public.member_cases
language plpgsql
stable
security invoker
set search_path to ''
as $function$
begin
  if p_chapter_id is null or pg_catalog.btrim(p_chapter_id) = '' then
    raise exception 'chapter required' using errcode = '22023';
  end if;
  if p_chapter_id is distinct from (select private.current_member_chapter()) then
    raise exception 'chapter selection changed' using errcode = '55000', hint = 'chapter-selection-changed';
  end if;
  return query
    select * from public.list_coordinator_cases(p_focus, p_after_deadline, p_after_id, p_limit);
end;
$function$;

revoke all on function public.list_coordinator_cases_in_chapter(text, text, date, uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.list_coordinator_cases_in_chapter(text, text, date, uuid, integer) to authenticated;

notify pgrst, 'reload schema';
commit;

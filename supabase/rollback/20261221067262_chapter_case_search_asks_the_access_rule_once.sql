-- Undo of the chapter case search (#15869): the one function it added.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
do $check$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.find_chapter_cases(text, text, uuid[], text, text, text, boolean, integer)'))
    is distinct from 'c84ca4ec18464a07f5f05951c3b1cab3' then
    raise exception 'public.find_chapter_cases is missing or changed' using errcode = '55000';
  end if;
end;
$check$;
drop function public.find_chapter_cases(text, text, uuid[], text, text, text, boolean, integer);
notify pgrst, 'reload schema';
commit;

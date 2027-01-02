-- Undo of 20261221067255: signed-in people no longer name the id of a topic or a
-- post. The apps then send without one, as before that file.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '60s';

do $guard$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.chapter_threads', 'case_id,id,kind,resolved_at,space_id,task_id,title'),
    ('public.chapter_thread_posts', 'body,body_es,id,mentioned_user_ids,parent_post_id,thread_id')
  ) as v(relation, columns) loop
    if (select pg_catalog.string_agg(a.attname, ',' order by a.attname) from pg_catalog.pg_attribute a
      where a.attrelid = reviewed.relation::pg_catalog.regclass and a.attnum > 0 and not a.attisdropped
        and pg_catalog.has_column_privilege('authenticated', a.attrelid, a.attnum, 'INSERT')) is distinct from reviewed.columns then
      raise exception 'not the insert rights this migration installed: %', reviewed.relation using errcode = '55000', hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('private.is_channel_id(uuid)')) is distinct from '6abda5f197c1a7f1317b5328d36c5821'
    or (select pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) || ' ' || p.polcmd::text || ' ' || p.polpermissive::text from pg_catalog.pg_policy p
         where p.polrelid = 'public.chapter_threads'::pg_catalog.regclass and p.polname = 'chapter_threads_not_a_channel_id')
       is distinct from '(NOT private.is_channel_id(id)) a false' then
    raise exception 'not the topic rule this migration installed' using errcode = '55000';
  end if;
end;
$guard$;

revoke insert (id) on public.chapter_threads, public.chapter_thread_posts from authenticated;
drop policy chapter_threads_not_a_channel_id on public.chapter_threads;
drop function private.is_channel_id(uuid);

notify pgrst, 'reload schema';
commit;

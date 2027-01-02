-- #9307: send a steward request alert only when its recipient covers the member.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
declare
  expected constant text := '0c044c661a70b1748d26583fc38ea6c8';
  dependency record;
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('private.notify_stewards_of_request()')))
      is distinct from expected then
    raise exception 'unreviewed predecessor: private.notify_stewards_of_request()' using errcode = '55000';
  end if;
  if exists (
    select 1 from private.account_lifecycle_trigger_review
    where kind = 'function' and schema_name = 'private' and table_name = ''
      and object_name = 'notify_stewards_of_request()' and definition_hash is distinct from expected
  ) then
    raise exception 'stale trigger receipt: private.notify_stewards_of_request()' using errcode = '55000';
  end if;
  for dependency in select * from (values
    ('private.steward_reader_covers_member(uuid,uuid)', 'steward_reader_covers_member(p_reader uuid, p_member uuid)', 'b9cb65ebece2a2a74be1ba9050188866'),
    ('private.steward_reader_second_factor(uuid,uuid)', 'steward_reader_second_factor(p_reader uuid, p_organization uuid)', '21aeff45a4e4da5dc371156409180748'),
    ('private.chapter_scoped_member_ids(text)', 'chapter_scoped_member_ids(p_role text)', '7657868f902d61675a46421cc060d14d')
  ) as pinned(signature, object_name, definition_hash) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(dependency.signature)))
        is distinct from dependency.definition_hash
      or exists (
        select 1 from private.account_lifecycle_trigger_review reviewed
        where reviewed.kind = 'function' and reviewed.schema_name = 'private' and reviewed.table_name = ''
          and reviewed.object_name = dependency.object_name and reviewed.definition_hash is distinct from dependency.definition_hash
      ) then
      raise exception 'unreviewed steward reader dependency: %', dependency.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION private.notify_stewards_of_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  req_chapter text;
  r record;
begin
  begin
    select p.chapter_id into req_chapter
    from public.member_profiles p where p.id = new.user_id;

    for r in
      -- #8311: the request's chapter stewards, not legacy role rows.
      select steward.steward_id as user_id
      from private.member_stewards_for_chapter(req_chapter) steward
      where steward.steward_id <> new.user_id
        and private.steward_reader_covers_member(steward.steward_id, new.user_id)
    loop
      perform private.notify_member(r.user_id, 'steward.request.new', '{}'::jsonb, 'cases');
    end loop;
  exception
    when query_canceled then
      raise warning 'notify_stewards_of_request cancelled for request %', new.id;
    when others then
      raise warning 'notify_stewards_of_request failed for request %: % (%)',
        new.id, sqlerrm, sqlstate;
  end;

  return new;
end;
end;
$function$;

update private.account_lifecycle_trigger_review
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef('private.notify_stewards_of_request()'::regprocedure))
 where kind = 'function' and schema_name = 'private' and table_name = ''
   and object_name = 'notify_stewards_of_request()';

-- The trigger now reaches the reviewed reader and second-factor helper.
-- The lifecycle inventory also follows the reader's documented reference
-- to chapter_scoped_member_ids, so pin that unchanged definition too.
insert into private.account_lifecycle_trigger_review
  (kind, schema_name, table_name, object_name, definition_hash)
values ('function', 'private', '', 'steward_reader_covers_member(p_reader uuid, p_member uuid)', 'b9cb65ebece2a2a74be1ba9050188866'),
       ('function', 'private', '', 'steward_reader_second_factor(p_reader uuid, p_organization uuid)', '21aeff45a4e4da5dc371156409180748'),
       ('function', 'private', '', 'chapter_scoped_member_ids(p_role text)', '7657868f902d61675a46421cc060d14d')
on conflict (kind, schema_name, table_name, object_name) do nothing;

commit;

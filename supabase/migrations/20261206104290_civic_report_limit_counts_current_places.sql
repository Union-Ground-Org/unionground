-- Ledger 1260 (#12411 follow-up, finding r1o1 of the #13131 gate): since an
-- officer's delete of a local place archives it, the place's open member
-- reports leave the officers' list (civic_local_flags_for_org) and cannot be
-- resolved until the place is restored. The five-open-reports limit still
-- counted them, so a member whose reports were about a place that was then
-- archived could be refused a new report about a current place. The limit now
-- counts only open reports about current places. Reports about an archived
-- place are kept as they are and count again if the place is restored; the
-- limit is only checked when a report is filed, so a restore refuses nothing.
begin;

set local lock_timeout = '5s';
set local search_path = pg_catalog;

-- Refuse a stale re-emission if another migration changed the limit since
-- this one was written.
do $review$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.civic_local_flag_limit()'::regprocedure))
    is distinct from '5df4bdd7c42cff2ee75661c736614810' then
    raise exception 'unreviewed predecessor: private.civic_local_flag_limit()' using errcode = '55000';
  end if;
end;
$review$;

create or replace function private.civic_local_flag_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select count(*) from public.civic_local_flags flag
      join public.civic_local_jurisdictions entry on entry.id = flag.jurisdiction_id
      where flag.user_id = new.user_id and flag.status = 'open' and entry.archived_at is null) >= 5 then
    raise exception 'too many open reports' using errcode = '54000';
  end if;
  return new;
end;
$function$;

-- The account-lifecycle trigger review follows the function's new definition.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select surface.kind,surface.schema_name,surface.table_name,surface.object_name,surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where surface.kind = 'function' and surface.schema_name = 'private'
  and surface.object_name = 'civic_local_flag_limit()'
on conflict(kind,schema_name,table_name,object_name)
do update set definition_hash=excluded.definition_hash;

commit;

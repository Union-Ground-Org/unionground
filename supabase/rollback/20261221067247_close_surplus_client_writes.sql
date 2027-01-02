-- #16458. Restore only grants removed on this database, never a presumed
-- hosted baseline. Refuse a missing receipt, changed ACLs or a partial replay.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $undo$
declare
  receipt private.client_write_undo_receipt%rowtype;
  change record;
  target_sql text;
begin
  select * into strict receipt from private.client_write_undo_receipt for update;
  if receipt.applied is null or receipt.fingerprint is distinct from
     md5(jsonb_build_array('private.client_write_undo_receipt'::regclass::oid,
                           receipt.predecessor, receipt.applied)::text)
     or receipt.applied is distinct from (select acl from private.client_write_undo_inventory) then
    raise exception 'client write rollback receipt or applied grants differ' using errcode = '55000';
  end if;

  -- Undo newly explicit column rights before restoring former table grants.
  -- In particular, a table-wide REVOKE also removed redundant column grants.
  for change in
    with old_acl as (select value from jsonb_array_elements(receipt.predecessor)),
         new_acl as (select value from jsonb_array_elements(receipt.applied)),
         delta as (
           select false as restore, n.value from new_acl n where n.value not in (select value from old_acl)
           union all
           select true, o.value from old_acl o where o.value not in (select value from new_acl)
         )
    select restore, p.* from delta
    cross join lateral jsonb_to_record(value) p(tbl text, col text, grantor oid, grantee oid, privilege_type text, is_grantable boolean)
    order by restore, col nulls first
  loop
    if change.grantor <> 'postgres'::regrole or change.privilege_type not in ('INSERT', 'UPDATE', 'DELETE')
       or change.grantee not in ('anon'::regrole, 'authenticated'::regrole)
       or (change.tbl is not null and change.grantee <> 'authenticated'::regrole) then
      raise exception 'unexpected client write grant in rollback' using errcode = '55000';
    end if;
    target_sql := case when change.tbl is null then 'tables'
                       else format('public.%I', change.tbl) end;
    execute format('%s%s %s%s on %s %s %I%s',
      case when change.tbl is null then 'alter default privileges for role postgres in schema public ' else '' end,
      case when change.restore then 'grant' else 'revoke' end,
      change.privilege_type,
      case when change.col is null then '' else format(' (%I)', change.col) end,
      target_sql, case when change.restore then 'to' else 'from' end,
      pg_get_userbyid(change.grantee),
      case when change.restore and change.is_grantable then ' with grant option' else '' end);
  end loop;
  if receipt.predecessor is distinct from (select acl from private.client_write_undo_inventory) then
    raise exception 'client write rollback did not restore the exact predecessor' using errcode = '55000';
  end if;
end;
$undo$;

drop view private.client_write_undo_inventory;
drop table private.client_write_undo_receipt;
notify pgrst, 'reload schema';
commit;

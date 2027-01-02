-- Undo of 20261221067267: the seven saves take no key, and one sent again after a
-- lost answer is stored again. The apps then send without a key, as before.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('private.row_saved_under_key(text,jsonb,uuid)', '340f0af4cfd84a0e57c77b709567cdda'),
    ('private.keep_save_key(text,jsonb,uuid,uuid)', 'd27859787f8d1e9c260a058d8073f87e'),
    ('private.insert_save_key(text,jsonb,uuid,uuid)', '8db26bb2253282959c0ba675468edd41'),
    ('public.send_member_intake_report(text,text,text,uuid)', '7e74080dbb6a1bf0f462c09651137b40'),
    ('public.add_chapter_document(text,text,text,text,text,text,uuid)', 'fab1cacbb987224a3983082154db94bd'),
    ('public.submit_chapter_governance_request(text,text,uuid)', 'edfd32a44de057848273b6a86a8db653'),
    ('public.reply_to_member_message(text,uuid,text,uuid)', '31e2f6c894800729c90f097da335010e'),
    ('public.create_chapter_office_document(text,text,text,text,uuid,uuid,boolean,uuid)', '7651bd3acef93ab2f91c1246bcb05172'),
    ('private.record_saved_under_key(text,jsonb,uuid)', '2da5ebd6dc15944e829e18fbc1b02886'),
    ('public.save_scoped_institutional_record(uuid,text,text,text,timestamptz,text,text,boolean,text,integer,jsonb,uuid,uuid,text,uuid,uuid)', '952b7666b4891c8781f4b1cee555a1e4'),
    ('public.save_chapter_minutes(uuid,text,text,timestamptz,text,text,text,boolean,text,integer,jsonb,uuid)', '9ecaa9f34c0f2875dbf890d907cf589d')
  ) as v(signature, digest) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature)) is distinct from reviewed.digest then
      raise exception 'not the definition this migration installed: %', reviewed.signature using errcode = '55000', hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
end;
$guard$;

do $lock$
declare
  give_up timestamptz := pg_catalog.clock_timestamp() + interval '8 seconds';
begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  loop
    begin
      lock table auth.users in access exclusive mode;
      lock table private.kept_save_keys in access exclusive mode nowait;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available or deadlock_detected then
      if pg_catalog.clock_timestamp() >= give_up then
        raise exception 'the tables stayed busy for 8 seconds; nothing was changed, apply the file again' using errcode = 'UGLK1';
      end if;
    end;
    perform pg_catalog.pg_sleep(0.02 + 0.08 * pg_catalog.random());
  end loop;
end;
$lock$;

drop function public.save_chapter_minutes(uuid, text, text, timestamptz, text, text, text, boolean, text, integer, jsonb, uuid);
drop function public.save_scoped_institutional_record(uuid, text, text, text, timestamptz, text, text, boolean, text, integer, jsonb, uuid, uuid, text, uuid, uuid);
drop function public.create_chapter_office_document(text, text, text, text, uuid, uuid, boolean, uuid);
drop function public.reply_to_member_message(text, uuid, text, uuid);
delete from private.shared_demo_practice_calls where path in
  ('/rpc/send_member_intake_report', '/rpc/add_chapter_document', '/rpc/submit_chapter_governance_request');
drop function public.submit_chapter_governance_request(text, text, uuid);
drop function public.add_chapter_document(text, text, text, text, text, text, uuid);
drop function public.send_member_intake_report(text, text, text, uuid);
drop function private.record_saved_under_key(text, jsonb, uuid);
drop function private.insert_save_key(text, jsonb, uuid, uuid);
drop function private.keep_save_key(text, jsonb, uuid, uuid);
drop function private.row_saved_under_key(text, jsonb, uuid);
drop table private.kept_save_keys;
delete from private.account_lifecycle_trigger_review
 where kind = 'trigger' and schema_name = 'private' and table_name = 'kept_save_keys';
delete from private.account_lifecycle_manifest
 where schema_name = 'private' and table_name = 'kept_save_keys' and user_column = 'user_id';

notify pgrst, 'reload schema';
commit;

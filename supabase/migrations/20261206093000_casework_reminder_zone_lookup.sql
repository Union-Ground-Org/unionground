-- Tooling ledger 1146 (r15o1/r16o1, #11950 follow-up; REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122, refs #9446)
--
-- private.casework_fire_due_reminders (the case-reminder cron) checked each
-- due repeating reminder's stored zone against pg_catalog.pg_timezone_names
-- inside its per-row loop, while it holds lock_case_graph and the reminder row
-- locks. pg_timezone_names opens every zone file on each call (about 4 ms;
-- 20261205191000 measured it for the catalog check), and the lookup ran even
-- for a reminder with no stored zone.
--
-- The zone is now looked up in private.iana_timezone_names first (primary key
-- on name, filled by 20261027070000; the member focus, group time zone and
-- catalog checks use it the same way) and the scan answers only for a name
-- that table lacks. A reminder with no stored zone skips both. The answer is
-- the same in every case: a known name is kept, an unknown one falls through
-- to the person's and the record's group zone as before. Every other line of
-- the body is unchanged; no reminder row is read or written here.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.casework_fire_due_reminders(integer)'::regprocedure)
     is distinct from 'b06bcf20365d83a356241158072a0549' then
    raise exception 'unreviewed predecessor: private.casework_fire_due_reminders(integer)' using errcode = '55000';
  end if;
end;
$preflight$;

CREATE OR REPLACE FUNCTION private.casework_fire_due_reminders(p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reminder public.casework_reminders%rowtype;
  v_now timestamptz;
  v_count integer;
  v_repeat_on_group_clock boolean;
  v_anchor timestamptz;
  v_zone text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  v_now := pg_catalog.now();
  v_count := 0;
  for v_reminder in
    select r.* from public.casework_reminders r
    where r.status in ('scheduled', 'snoozed')
      and r.remind_at <= v_now
      and (r.last_fired_at is null or r.last_fired_at < r.remind_at)
      and r.created_at >= (select e.delivers_from from private.casework_reminder_delivery_epoch e)
    order by r.remind_at, r.id
    for update of r skip locked
    limit least(greatest(coalesce(p_limit, 200), 1), 1000)
  loop
    if private.casework_reminder_owner_can_read(v_reminder.owner_user_id, v_reminder.case_id) then
      perform private.notify_member(v_reminder.owner_user_id, 'casework.reminder.due', '{}'::jsonb, 'cases');
      v_count := v_count + 1;
    end if;
    if v_reminder.recurrence = 'none' then
      update public.casework_reminders
        set last_fired_at = v_now, updated_at = v_now
        where id = v_reminder.id;
    else
      v_repeat_on_group_clock := private.group_time_zones_released(v_reminder.organization_id);
      if v_repeat_on_group_clock then
        v_anchor := coalesce(v_reminder.recurrence_anchor_at, v_reminder.remind_at);
        v_zone := coalesce(
          case
            when v_reminder.recurrence_time_zone is null then null
            when exists (select 1 from private.iana_timezone_names known
                          where known.name = v_reminder.recurrence_time_zone)
              then v_reminder.recurrence_time_zone
            else (select n.name from pg_catalog.pg_timezone_names n where n.name = v_reminder.recurrence_time_zone)
          end,
          private.person_time_zone(v_reminder.owner_user_id),
          private.record_time_zone(v_reminder.organization_id, v_reminder.chapter_id, null));
        v_repeat_on_group_clock := v_zone is not null;
      end if;
      update public.casework_reminders
        set last_fired_at = v_now,
          remind_at = case when v_repeat_on_group_clock
            then case when v_anchor > v_now then v_anchor else
              private.casework_reminder_next_group_occurrence(v_anchor, v_reminder.recurrence, v_now, v_zone) end
            else private.casework_reminder_next_occurrence(v_reminder.remind_at, v_reminder.recurrence, v_now) end,
          recurrence_anchor_at = case when v_repeat_on_group_clock then v_anchor else recurrence_anchor_at end,
          recurrence_time_zone = case when v_repeat_on_group_clock then v_zone else recurrence_time_zone end,
          status = 'scheduled',
          updated_at = v_now
        where id = v_reminder.id;
    end if;
  end loop;
  return v_count;
end;
$function$;

-- Reviewed call-graph change (account lifecycle inventory): the reminder step
-- keeps its receipt, refreshed to the new definition.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() s
 where s.kind = 'function' and s.schema_name = 'private'
   and pg_catalog.split_part(s.object_name, '(', 1) = 'casework_fire_due_reminders'
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;

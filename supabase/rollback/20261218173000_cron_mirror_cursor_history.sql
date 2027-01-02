-- Rollback for supabase/migrations/20261218173000_cron_mirror_cursor_history.sql
-- (OPS-UNIONGROUND-CRON-MIRROR-TRANSITION-EVIDENCE-20261216, #14420).
--
-- Not a migration: it is never applied by the migration line. It removes every
-- object the migration created, in reverse order, and leaves
-- private.cron_job_health_mirror_state, its row and the writer routine exactly
-- as they were, and removes the account lifecycle review rows the migration
-- added. The events recorded since the migration are dropped with the
-- table: export them first (select * from private.cron_mirror_cursor_history
-- order by event_id) when they must be kept. After this file the migration
-- applies again cleanly.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

delete from private.account_lifecycle_trigger_review
where schema_name = 'private'
  and ((table_name in ('cron_mirror_cursor_history', 'cron_job_health_mirror_state')
      and object_name in ('cron_mirror_cursor_written', 'cron_mirror_cursor_truncated',
        'cron_mirror_history_append_only', 'cron_mirror_history_no_truncate'))
    or (kind = 'function' and object_name in ('capture_cron_mirror_cursor()', 'reject_cron_mirror_history_change()')));
drop trigger cron_mirror_cursor_truncated on private.cron_job_health_mirror_state;
drop trigger cron_mirror_cursor_written on private.cron_job_health_mirror_state;
drop function private.cron_mirror_cursor_transition_evidence(text, timestamptz, timestamptz);
drop function private.cron_mirror_cursor_history_page(bigint, integer);
drop table private.cron_mirror_cursor_history;
drop function private.reject_cron_mirror_history_change();
drop function private.capture_cron_mirror_cursor();

commit;

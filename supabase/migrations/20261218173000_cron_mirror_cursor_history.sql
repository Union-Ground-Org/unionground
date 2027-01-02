-- OPS-UNIONGROUND-CRON-MIRROR-TRANSITION-EVIDENCE-20261216 (#14420).
-- private.cron_job_health_mirror_state keeps one row: the job-health mirror's
-- latest full-read and reconciliation times. The next write replaces them, so
-- the database could not show a transition an operator missed seeing live.
--
-- From this migration on, every committed write to that row also appends one
-- event to private.cron_mirror_cursor_history, in the same transaction as the
-- write: the exact old and new cursor values, the writing transaction's full
-- id (xid8), backend and timestamps. Scalar cursor facts only: no free-run
-- list, job payload, command text or personal data. A tick that writes no
-- state adds no event. Nothing before this migration is reconstructed, the
-- writer routine and the schedule are unchanged, and no writer hash is pinned.
--
-- Retention keeps 730 days of events. Each capture removes at most two older
-- events, oldest first, through the primary key, so no scheduled job is added
-- and the work per write stays fixed. Nothing else may update, delete or
-- truncate the history.
--
-- Two readers, both private, with no Data API grant:
--   private.cron_mirror_cursor_history_page(after, limit) reads at most 500
--   events after an event id, in order.
--   private.cron_mirror_cursor_transition_evidence(kind, since, until) returns
--   the one committed full-read or reconciliation transition in a window of at
--   most one day. It refuses when there is none (P0002), when there is more
--   than one or the row was deleted or truncated inside the window (P0003), and
--   when the transition belongs to a transaction that has not committed
--   (55000).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.cron_mirror_cursor_history (
  event_id bigint generated always as identity primary key,
  operation text not null check (operation in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')),
  writer_xid pg_catalog.xid8 not null default pg_catalog.pg_current_xact_id(),
  backend_pid integer not null default pg_catalog.pg_backend_pid(),
  transaction_at timestamptz not null default pg_catalog.transaction_timestamp(),
  statement_at timestamptz not null default pg_catalog.statement_timestamp(),
  observed_at timestamptz not null default pg_catalog.clock_timestamp(),
  old_last_full_read_at timestamptz,
  new_last_full_read_at timestamptz,
  old_reconciled_at timestamptz,
  new_reconciled_at timestamptz,
  old_checked_through bigint,
  new_checked_through bigint,
  old_deleted_baseline bigint,
  new_deleted_baseline bigint,
  old_lowest_baseline bigint,
  new_lowest_baseline bigint
);

create index cron_mirror_cursor_history_transaction_at_idx
  on private.cron_mirror_cursor_history (transaction_at, event_id);

comment on table private.cron_mirror_cursor_history is
  'One event per write to private.cron_job_health_mirror_state since 20261218173000, committed with that write: old and new cursor values and the writing transaction. Times are instants, not commit times. TRUNCATE marks a boundary without row images. Kept 730 days; no earlier history is inferred.';

alter table private.cron_mirror_cursor_history enable row level security;
alter table private.cron_mirror_cursor_history force row level security;
revoke all on table private.cron_mirror_cursor_history from public, anon, authenticated, service_role;
revoke all on sequence private.cron_mirror_cursor_history_event_id_seq from public, anon, authenticated, service_role;

-- Security invoker: the append runs with the writer's own rights, the same
-- rights that already pass forced RLS on the state row. A failed append fails
-- the write it records.
create function private.capture_cron_mirror_cursor()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  if tg_op = 'TRUNCATE' then
    insert into private.cron_mirror_cursor_history (operation) values (tg_op);
  else
    insert into private.cron_mirror_cursor_history (
      operation, old_last_full_read_at, new_last_full_read_at,
      old_reconciled_at, new_reconciled_at, old_checked_through, new_checked_through,
      old_deleted_baseline, new_deleted_baseline, old_lowest_baseline, new_lowest_baseline
    ) values (
      tg_op, old.last_full_read_at, new.last_full_read_at,
      old.reconciled_at, new.reconciled_at, old.checked_through, new.checked_through,
      old.deleted_baseline, new.deleted_baseline, old.lowest_baseline, new.lowest_baseline
    );
  end if;

  -- Retention: at most the two oldest events, only once past 730 days.
  delete from private.cron_mirror_cursor_history expired
  where expired.event_id in (
      select oldest.event_id from private.cron_mirror_cursor_history oldest
      order by oldest.event_id
      limit 2
    )
    and expired.transaction_at < pg_catalog.transaction_timestamp() - interval '730 days';
  return null;
end;
$function$;

revoke all on function private.capture_cron_mirror_cursor() from public, anon, authenticated, service_role;

create function private.reject_cron_mirror_history_change()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  if tg_level = 'ROW' and tg_op = 'DELETE' then
    if old.transaction_at < pg_catalog.transaction_timestamp() - interval '730 days' then
      return old;
    end if;
  end if;
  raise exception 'Cron mirror cursor history is append only' using errcode = '55000';
end;
$function$;

revoke all on function private.reject_cron_mirror_history_change() from public, anon, authenticated, service_role;

create trigger cron_mirror_history_append_only
before update or delete on private.cron_mirror_cursor_history
for each row execute function private.reject_cron_mirror_history_change();

create trigger cron_mirror_history_no_truncate
before truncate on private.cron_mirror_cursor_history
for each statement execute function private.reject_cron_mirror_history_change();

create function private.cron_mirror_cursor_history_page(p_after_event_id bigint, p_limit integer)
returns setof private.cron_mirror_cursor_history
language plpgsql
stable
security invoker
set search_path = ''
as $function$
begin
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'Page size must be between 1 and 500' using errcode = '22023';
  end if;
  return query
    select h.* from private.cron_mirror_cursor_history h
    where h.event_id > coalesce(p_after_event_id, 0)
    order by h.event_id
    limit p_limit;
end;
$function$;

revoke all on function private.cron_mirror_cursor_history_page(bigint, integer) from public, anon, authenticated, service_role;

-- Volatile, not stable: pg_xact_status reads the live commit state, so a
-- caller must never reuse an earlier answer within one statement.
create function private.cron_mirror_cursor_transition_evidence(
  p_cursor text, p_since timestamptz, p_until timestamptz)
returns private.cron_mirror_cursor_history
language plpgsql
volatile
security invoker
set search_path = ''
as $function$
declare
  found_events private.cron_mirror_cursor_history[];
  boundary_seen boolean;
  scanned integer;
begin
  if p_cursor is null or p_cursor not in ('full_read', 'reconciliation') then
    raise exception 'Cursor must be full_read or reconciliation' using errcode = '22023';
  end if;
  if p_since is null or p_until is null or p_since >= p_until
    or p_until - p_since > interval '1 day' then
    raise exception 'Window must be a start before its end, at most one day long' using errcode = '22023';
  end if;

  -- At most 101 events in the window are read; more is refused as ambiguous.
  -- A transition sets the cursor to a new, non-null time. A deleted or
  -- truncated row inside the window breaks the chain, so it is ambiguous.
  select pg_catalog.count(*)::integer,
    coalesce(pg_catalog.bool_or((w.ev).operation in ('DELETE', 'TRUNCATE')), false),
    coalesce(pg_catalog.array_agg(w.ev order by (w.ev).event_id) filter (where
      (w.ev).operation in ('INSERT', 'UPDATE') and case p_cursor
        when 'full_read' then (w.ev).new_last_full_read_at is not null
          and (w.ev).new_last_full_read_at is distinct from (w.ev).old_last_full_read_at
        else (w.ev).new_reconciled_at is not null
          and (w.ev).new_reconciled_at is distinct from (w.ev).old_reconciled_at
      end), '{}')
    into scanned, boundary_seen, found_events
  from (
    select h as ev from private.cron_mirror_cursor_history h
    where h.transaction_at >= p_since and h.transaction_at < p_until
    order by h.transaction_at, h.event_id
    limit 101
  ) w;

  if scanned > 100 or boundary_seen or pg_catalog.cardinality(found_events) > 1 then
    raise exception 'Ambiguous % transition evidence in the window', p_cursor using errcode = 'P0003';
  end if;
  if pg_catalog.cardinality(found_events) = 0 then
    raise exception 'No recorded % transition in the window', p_cursor using errcode = 'P0002';
  end if;
  if pg_catalog.pg_xact_status(found_events[1].writer_xid) in ('in progress', 'aborted') then
    raise exception 'The % transition is not committed', p_cursor using errcode = '55000';
  end if;
  return found_events[1];
end;
$function$;

revoke all on function private.cron_mirror_cursor_transition_evidence(text, timestamptz, timestamptz) from public, anon, authenticated, service_role;

-- Attach last. AFTER separates an upsert's real UPDATE from its attempted INSERT.
create trigger cron_mirror_cursor_written
after insert or update or delete on private.cron_job_health_mirror_state
for each row execute function private.capture_cron_mirror_cursor();

create trigger cron_mirror_cursor_truncated
after truncate on private.cron_job_health_mirror_state
for each statement execute function private.capture_cron_mirror_cursor();

-- Account lifecycle review: the four triggers and their two functions touch
-- no person's data; they only copy the scalar cursor and guard the history.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash
from private.account_lifecycle_trigger_surface()
where (schema_name='private' and table_name in ('cron_mirror_cursor_history','cron_job_health_mirror_state')
    and object_name in ('cron_mirror_cursor_written','cron_mirror_cursor_truncated',
      'cron_mirror_history_append_only','cron_mirror_history_no_truncate'))
  or (kind='function' and schema_name='private' and object_name in (
    'capture_cron_mirror_cursor()', 'reject_cron_mirror_history_change()'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;

commit;

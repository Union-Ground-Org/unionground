-- Rollback for supabase/migrations/20261221067055_president_desk_trends.sql
-- (#14680). Removes public.get_vp_desk_trends, the President desk's period
-- read; the website and the apps then show the desk as it was before it.
--
-- The migration also taught private.pulse_release_safe and the check on
-- private.pulse_release_partitions this desk's scopes. While no desk-vp-*
-- partition is stored, both go back to the definitions the migration replaced.
-- Once a President has opened the trends, those rows are what stops a later
-- read from isolating one person, so they are never deleted: the guard and the
-- check stay as they are, accept scopes nothing uses, and a notice says so.
-- Applying the migration again after that is a repair forward, since its
-- predecessor check refuses the widened guard.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
lock table private.pulse_release_partitions in access exclusive mode;

do $guard$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.get_vp_desk_trends(text,integer)'))) is distinct from '4f224eed53c519feefa7a34d3a458490'
    or pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('private.pulse_release_safe(uuid,jsonb,text)'))) is distinct from 'ef83d83f2fa728c2176760bdcb3e9972'
    or (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(c.oid)) from pg_catalog.pg_constraint c
      where c.conrelid = 'private.pulse_release_partitions'::pg_catalog.regclass
        and c.conname = 'pulse_release_partitions_scope_check') is distinct from 'cf125d07c307726d40a7573810b409e7' then
    raise exception 'not the definitions this migration installed' using errcode = '55000',
      hint = 'Roll back the later migration that changed them first, newest first.';
  end if;
  if exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private') and p.prosrc ~ '\mget_vp_desk_trends\M') then
    raise exception 'still used by a later migration: public.get_vp_desk_trends' using errcode = '55000';
  end if;
end;
$guard$;

drop function public.get_vp_desk_trends(text, integer);

do $restore$
declare
  definition text;
  check_text text;
begin
  if exists (select 1 from private.pulse_release_partitions where scope ~ '^desk-vp-') then
    raise notice 'desk-vp partitions are stored: the release guard and its scope check keep accepting them';
    return;
  end if;
  definition := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
    pg_catalog.pg_get_functiondef('private.pulse_release_safe(uuid,jsonb,text)'::pg_catalog.regprocedure),
    '|vp-openCases)-(at|now)', ')-(at|now)'),
    '|vp-(resolvedCases|votesCast|membersJoined|membersLeft))-(week', ')-(week'),
    E'  -- The President desk''s trends are desk-vp-<figure>, keyed the same way (#14680).\n', '');
  execute definition;
  select pg_catalog.replace(pg_catalog.replace(pg_catalog.pg_get_constraintdef(c.oid),
      '|vp-openCases)-(at|now)', ')-(at|now)'),
      '|vp-(resolvedCases|votesCast|membersJoined|membersLeft))-(week', ')-(week')
    into check_text from pg_catalog.pg_constraint c
    where c.conrelid = 'private.pulse_release_partitions'::pg_catalog.regclass
      and c.conname = 'pulse_release_partitions_scope_check';
  alter table private.pulse_release_partitions drop constraint pulse_release_partitions_scope_check;
  execute 'alter table private.pulse_release_partitions add constraint pulse_release_partitions_scope_check ' || check_text;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.pulse_release_safe(uuid,jsonb,text)'::pg_catalog.regprocedure)) is distinct from '84b454a4c6411cc5923b7494c76a14ef'
    or (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(c.oid)) from pg_catalog.pg_constraint c
      where c.conrelid = 'private.pulse_release_partitions'::pg_catalog.regclass
        and c.conname = 'pulse_release_partitions_scope_check') is distinct from '2c0ac198a8de7e5461b1d64679cdf1b4' then
    raise exception 'the release guard did not return to its earlier definition' using errcode = '55000';
  end if;
end;
$restore$;

commit;

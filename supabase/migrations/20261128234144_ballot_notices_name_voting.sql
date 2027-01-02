-- UX-UNIONGROUND-ONE-PLACE-HAS-SEVERAL-NAMES-ACROSS-RAIL-PAGE-PALETTE-AND-NOTICES-20261122 (#9527).
-- Correct the destination name in new ballot notices. Keep delivery copy
-- generic: ballot details do not belong on a lock screen. Do not rewrite
-- delivered rows or change who receives a notice.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

update private.notification_copy
set body = case lang
  when 'en' then pg_catalog.replace(body, 'Open Voice to ', 'Open Voting to ')
  when 'es' then pg_catalog.replace(body, 'Abre Voz para ', 'Abre Votaciones para ')
end
where key in ('vote.opened', 'vote.closing', 'vote.results')
  and ((lang = 'en' and pg_catalog.strpos(body, 'Open Voice to ') > 0)
    or (lang = 'es' and pg_catalog.strpos(body, 'Abre Voz para ') > 0));

commit;

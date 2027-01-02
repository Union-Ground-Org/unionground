-- UX-UNIONGROUND-ONE-PLACE-HAS-SEVERAL-NAMES-ACROSS-RAIL-PAGE-PALETTE-AND-NOTICES-20261122 (#9527).
-- Describe the purpose and destination of the scheduled workload reminder.
-- Receipts, delivery, the schedule, and previously delivered rows stay intact.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

update private.notification_copy as current_copy
set body = reminder.body
from (values
  ('en', 'You scheduled this reminder to log your workload. Open Workload log to add an entry.'),
  ('es', 'Programaste este recordatorio para registrar tu carga de trabajo. Abre Registro de carga para añadir una entrada.')
) as reminder(lang, body)
where current_copy.key = 'workload.reminder'
  and current_copy.lang = reminder.lang
  and current_copy.body is distinct from reminder.body;

commit;

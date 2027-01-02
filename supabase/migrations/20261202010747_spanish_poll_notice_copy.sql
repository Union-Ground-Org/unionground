-- #10958 (N14): an informal poll is an encuesta, distinct from a formal ballot.
begin;
set local lock_timeout = '5s';

update private.notification_copy as copy
set title = localized.title, body = localized.body
from (values
  ('poll.results', 'Ya están disponibles los resultados de la encuesta',
   'Una encuesta en la que participaste cerró. Abre la app para ver los resultados.'),
  ('poll.low_participation', 'Poca participación en una encuesta',
   'Una encuesta que creaste cerró con poca participación. Abre la app para ver los detalles.')
) as localized(key, title, body)
where copy.key = localized.key and copy.lang = 'es';

commit;

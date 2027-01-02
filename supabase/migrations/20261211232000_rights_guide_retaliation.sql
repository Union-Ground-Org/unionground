-- A sixth built-in rights guide, on retaliation, in the shape of the other
-- five (20260720191847, Spanish since 20260812120000): a label, a title, one
-- description, steps and the words to say, in English and Spanish. It names no
-- law and says the rules depend on which law applies. Like the other built-in
-- guides it shows only for organizations in the United States.
--
-- Key: id 'retaliation', label 'Retaliation'. It takes the next free position.
-- The words are this edition's: it speaks to people who may have no recognized
-- union yet, so it points to the organizing committee and never tells anyone
-- to ask for a union representative (20261015130000).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = '';

do $predecessor$
begin
  if exists (
    select 1 from public.member_rights_lessons lesson
    where lesson.id = 'retaliation' or lesson.label = 'Retaliation'
  ) then
    raise exception 'a retaliation rights guide already exists' using errcode = '55000';
  end if;
end;
$predecessor$;

insert into public.member_rights_lessons (
  id, label, title, description, steps, script,
  title_es, description_es, steps_es, script_es, order_index
)
select
  'retaliation',
  'Retaliation',
  'If you are punished for speaking up',
  'Use this if something bad happens at work after you talked with coworkers about your job, raised a problem together, or supported a union. Retaliation is harmful action taken against someone because they did something the law protects. The rules depend on which law applies. This guide is not legal advice.',
  '["Write down what happened: the date, the time, who was there and what was said.","Write down what you did before it, and when: talked with coworkers, raised a problem together, or supported a union.","Keep copies of messages, schedules, notices and anything in writing.","Tell a committee member or organizer soon. Some deadlines are short."]'::jsonb,
  'I believe this is connected to speaking up with my coworkers. Please give me the reason in writing.',
  'Si te castigan por defender tus derechos',
  'Úsalo si te pasa algo malo en el trabajo después de hablar con tus compañeros sobre el trabajo, plantear juntos un problema o apoyar a un sindicato. La represalia es una acción dañina contra alguien porque hizo algo que la ley protege. Las reglas dependen de la ley que se aplique. Esta guía no es asesoría legal.',
  '["Anota lo que pasó: la fecha, la hora, quién estaba y qué se dijo.","Anota lo que hiciste antes, y cuándo: hablaste con tus compañeros, plantearon juntos un problema o apoyaste a un sindicato.","Guarda copias de mensajes, horarios, avisos y todo lo que esté por escrito.","Avisa pronto a alguien del comité o a quien organiza. Algunos plazos son cortos."]'::jsonb,
  'Creo que esto tiene que ver con haber hablado junto con mis compañeros. Por favor, denme la razón por escrito.',
  coalesce((select pg_catalog.max(existing.order_index) from public.member_rights_lessons existing), 0) + 1;

commit;

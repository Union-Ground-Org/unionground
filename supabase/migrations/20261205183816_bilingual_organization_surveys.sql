-- REQ-UNIONGROUND-SURVEYS-STORE-ONE-LANGUAGE-AND-ANSWER-BY-LABEL-20261202 (#11672)
-- Existing authored text is the fallback. Localized display never changes
-- the choice identity used by submissions, conditionals or aggregates.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '90s';

select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

alter table public.organization_surveys
  add column translations jsonb not null default '{}'::jsonb,
  add column authored_language text check (authored_language in ('en', 'es'));
alter table public.organization_survey_questions
  add column translations jsonb not null default '{}'::jsonb;

-- Promote historic labels to explicit, frozen values in their own question's
-- choice map. It is an identity mapping, so existing scalar and checkbox
-- answers, open drafts on old clients, exported keys and branch values keep
-- matching exactly. Numeric choices keep their numeric JSON type.
-- A bargaining-template survey keeps plain label options on every question,
-- including questions staff added to it: get_bargaining_survey_results and its
-- results model read the whole survey and match answers to those labels.
with choices as (
  select question.id,
    (select pg_catalog.jsonb_agg(
      case when pg_catalog.jsonb_typeof(choice.option) in ('string', 'number')
        then pg_catalog.jsonb_build_object('value', choice.option, 'label', choice.option #>> '{}')
        else choice.option end
      order by choice.position
    ) from pg_catalog.jsonb_array_elements(question.options) with ordinality as choice(option, position)) as options
  from public.organization_survey_questions question
  where not exists (
      select 1 from public.organization_survey_questions bargaining
      where bargaining.survey_id = question.survey_id
        and pg_catalog.starts_with(coalesce(bargaining.section_key, ''), 'bargaining-v1:')
    )
    and exists (
      select 1 from pg_catalog.jsonb_array_elements(question.options) option
      where pg_catalog.jsonb_typeof(option) in ('string', 'number')
    )
)
update public.organization_survey_questions question
set options = choices.options
from choices
where question.id = choices.id and pg_catalog.pg_column_size(choices.options) <= 65536;

create function private.organization_survey_translations(p_copy jsonb, p_limits jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
declare
  lang text;
  field text;
  field_limit integer;
  raw_text jsonb;
  clean_text text;
  localized jsonb;
  result jsonb := '{}'::jsonb;
begin
  if p_copy is null or p_copy = 'null'::jsonb then return result; end if;
  if pg_catalog.jsonb_typeof(p_copy) <> 'object' then
    raise exception 'invalid survey translation' using errcode = '22023';
  end if;
  foreach lang in array array['en', 'es'] loop
    continue when not (p_copy ? lang);
    if pg_catalog.jsonb_typeof(p_copy -> lang) <> 'object' then
      raise exception 'invalid survey translation' using errcode = '22023';
    end if;
    localized := '{}'::jsonb;
    for field, field_limit in
      select entry.key, entry.value::integer from pg_catalog.jsonb_each_text(p_limits) entry
    loop
      raw_text := p_copy -> lang -> field;
      continue when raw_text is null or raw_text = 'null'::jsonb;
      if pg_catalog.jsonb_typeof(raw_text) <> 'string' then
        raise exception 'invalid survey translation' using errcode = '22023';
      end if;
      clean_text := pg_catalog.btrim(raw_text #>> '{}');
      continue when clean_text = '';
      if pg_catalog.char_length(clean_text) > field_limit then
        raise exception 'invalid survey translation' using errcode = '22023';
      end if;
      localized := localized || pg_catalog.jsonb_build_object(field, clean_text);
    end loop;
    if localized <> '{}'::jsonb then
      result := result || pg_catalog.jsonb_build_object(lang, localized);
    end if;
  end loop;
  return result;
end;
$function$;

revoke all on function private.organization_survey_translations(jsonb, jsonb)
  from public, anon, authenticated, service_role;

-- Keep existing report and export consumers on authored display copy while
-- reports count the one stored key. Free text and legacy numeric values pass
-- through unchanged.
create function private.organization_survey_answer_display(p_choices jsonb, p_answer jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
declare
  display_label text;
  display_values jsonb;
begin
  if pg_catalog.jsonb_typeof(p_answer) = 'array' then
    select pg_catalog.jsonb_agg(private.organization_survey_answer_display(p_choices, choice.value) order by choice.position)
    into display_values
    from pg_catalog.jsonb_array_elements(p_answer) with ordinality as choice(value, position);
    return coalesce(display_values, '[]'::jsonb);
  end if;
  select choice ->> 'label' into display_label
  from pg_catalog.jsonb_array_elements(p_choices) choice
  where pg_catalog.jsonb_typeof(choice) = 'object' and choice ->> 'value' = p_answer #>> '{}';
  if display_label is not null and display_label <> p_answer #>> '{}' then
    return pg_catalog.to_jsonb(display_label);
  end if;
  return p_answer;
end;
$function$;

revoke all on function private.organization_survey_answer_display(jsonb, jsonb)
  from public, anon, authenticated, service_role;

-- The app's built-in Quarterly Member Pulse supplies a verified pair for
-- each question. Apply it only to exact matches. A customized prompt,
-- section name or workplace list keeps the copy its author supplied.
do $backfill$
declare
  source_copy jsonb := $quarterly_copy$
{
  "en": {"title":"Quarterly Member Pulse","description":"Full quarterly member feedback survey. Members should avoid names in open-text responses.","translated":{"language":"es","title":"Pulso trimestral de miembros","description":"Encuesta trimestral completa para conocer la opinión de los miembros. Evite incluir nombres en las respuestas abiertas."},"questions":[
    {"id":"quarterly-pulse-1","label":"What is your worksite / program / region?","section":"Work Context","options":["Main worksite","Satellite worksite","Field or mobile work","Remote","Other or not listed"],"translatedOptions":["Lugar de trabajo principal","Sede secundaria","Trabajo de campo o itinerante","A distancia","Otro o no aparece en la lista"],"translated":{"label":"¿En qué lugar de trabajo, programa o región trabaja?","sectionTitle":"Contexto laboral"}},
    {"id":"quarterly-pulse-2","label":"What is your role / job group?","section":"Work Context","options":["Administrative or office support","Operations or field services","Technical or professional services","Direct service or care","Other or not listed"],"translatedOptions":["Administración o apoyo de oficina","Operaciones o servicios de campo","Servicios técnicos o profesionales","Atención directa","Otro o no aparece en la lista"],"translated":{"label":"¿Cuál es su función o grupo ocupacional?","sectionTitle":"Contexto laboral"}},
    {"id":"quarterly-pulse-3","label":"What shift do you work?","section":"Work Context","options":["Day","Evening","Night","Rotating/Variable"],"translatedOptions":["Diurno","Vespertino","Nocturno","Rotativo o variable"],"translated":{"label":"¿En qué turno trabaja?","sectionTitle":"Contexto laboral"}},
    {"id":"quarterly-pulse-4","label":"How long have you been in your current role at this employer?","section":"Work Context","options":["Less than 1 year","1-3 years","4-7 years","8-15 years","15+ years"],"translatedOptions":["Menos de 1 año","1–3 años","4–7 años","8–15 años","15 años o más"],"translated":{"label":"¿Cuánto tiempo lleva en su puesto actual con este empleador?","sectionTitle":"Contexto laboral"}},
    {"id":"quarterly-pulse-steward-contact","label":"Have you contacted a steward for help with a work-related issue in the past 12 months?","section":"Work Context","options":["Yes","No"],"translatedOptions":["Sí","No"],"translated":{"label":"¿Ha contactado a un delegado sindical para pedir ayuda con un asunto laboral en los últimos 12 meses?","sectionTitle":"Contexto laboral"}},
    {"id":"quarterly-pulse-6","label":"I am satisfied with my union representation.","section":"Overall Satisfaction","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Estoy conforme con mi representación sindical.","sectionTitle":"Satisfacción general","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-7","label":"I trust the union to act in members' best interests.","section":"Overall Satisfaction","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Confío en que el sindicato actúa en beneficio de sus miembros.","sectionTitle":"Satisfacción general","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-8","label":"I feel more protected from unfair treatment at work because of my union.","section":"Overall Satisfaction","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Gracias a mi sindicato, me siento más protegido frente al trato injusto en el trabajo.","sectionTitle":"Satisfacción general","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-9","label":"I would recommend union membership to a coworker.","section":"Overall Satisfaction","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Recomendaría a un compañero de trabajo afiliarse al sindicato.","sectionTitle":"Satisfacción general","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-10","label":"My steward responded to me in a timely manner.","section":"Steward Experience","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Mi delegado sindical me respondió a tiempo.","sectionTitle":"Experiencia con delegados sindicales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-11","label":"My steward treated me with respect.","section":"Steward Experience","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Mi delegado sindical me trató con respeto.","sectionTitle":"Experiencia con delegados sindicales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-12","label":"My steward explained my options clearly.","section":"Steward Experience","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Mi delegado sindical me explicó mis opciones con claridad.","sectionTitle":"Experiencia con delegados sindicales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-13","label":"My steward followed through on their commitments.","section":"Steward Experience","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Mi delegado sindical cumplió sus compromisos.","sectionTitle":"Experiencia con delegados sindicales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-14","label":"My steward advocated effectively on my behalf.","section":"Steward Experience","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Mi delegado sindical defendió eficazmente mis intereses.","sectionTitle":"Experiencia con delegados sindicales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-15","label":"I felt safe raising concerns with my steward.","section":"Steward Experience","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Me sentí con la confianza de plantear mis inquietudes a mi delegado sindical.","sectionTitle":"Experiencia con delegados sindicales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-16","label":"My steward handled confidentiality appropriately.","section":"Steward Experience","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Mi delegado sindical respetó la confidencialidad.","sectionTitle":"Experiencia con delegados sindicales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-17","label":"What should stewards do to improve? (optional)","section":"Steward Experience","options":[],"translatedOptions":[],"translated":{"label":"¿Qué podrían hacer mejor los delegados sindicales? (opcional)","sectionTitle":"Experiencia con delegados sindicales"}},
    {"id":"quarterly-pulse-18","label":"I know how to contact a steward or union rep.","section":"Steward Access","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Sé cómo contactar a un delegado o representante sindical.","sectionTitle":"Acceso a delegados sindicales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-19","label":"I am confident I would get help if I needed it.","section":"Steward Access","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Confío en que recibiría ayuda si la necesitara.","sectionTitle":"Acceso a delegados sindicales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-20","label":"It is easy to figure out who to contact.","section":"Steward Access","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Es fácil saber a quién contactar.","sectionTitle":"Acceso a delegados sindicales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-21","label":"Union reps understand the day-to-day challenges of my job.","section":"Chapter Effectiveness","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Los representantes sindicales entienden los retos cotidianos de mi trabajo.","sectionTitle":"Eficacia de la sección","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-22","label":"I receive regular and clear communication from the chapter.","section":"Chapter Effectiveness","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Recibo información clara y periódica de mi sección.","sectionTitle":"Eficacia de la sección","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-23","label":"The chapter brings members together effectively around shared concerns.","section":"Chapter Effectiveness","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"La sección reúne eficazmente a sus miembros para abordar problemas comunes.","sectionTitle":"Eficacia de la sección","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-24","label":"I know how to reach my chapter contact.","section":"Chapter Effectiveness","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Sé cómo comunicarme con mi contacto en la sección.","sectionTitle":"Eficacia de la sección","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-25","label":"Representation is fair across roles and shifts.","section":"Chapter Effectiveness","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"La representación es equitativa en todos los puestos y turnos.","sectionTitle":"Eficacia de la sección","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-26","label":"Leadership communicates decisions clearly.","section":"Local Leadership","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"La dirigencia comunica sus decisiones con claridad.","sectionTitle":"Dirigencia local","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-27","label":"I understand how decisions are made.","section":"Local Leadership","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Entiendo cómo se toman las decisiones.","sectionTitle":"Dirigencia local","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-28","label":"The union provides clear information about how dues money is spent.","section":"Local Leadership","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"El sindicato informa claramente cómo se usan las cuotas sindicales.","sectionTitle":"Dirigencia local","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-29","label":"Leadership is accountable to member feedback.","section":"Local Leadership","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"La dirigencia responde ante los miembros por cómo atiende sus comentarios.","sectionTitle":"Dirigencia local","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-30","label":"Internal union processes feel fair.","section":"Local Leadership","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Me parecen justos los procesos internos del sindicato.","sectionTitle":"Dirigencia local","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-31","label":"The union welcomes differing opinions.","section":"Local Leadership","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"El sindicato acoge opiniones diferentes.","sectionTitle":"Dirigencia local","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-32","label":"The union has a clear strategy for addressing members' most important issues.","section":"Local Leadership","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"El sindicato tiene una estrategia clara para atender los problemas más importantes de sus miembros.","sectionTitle":"Dirigencia local","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-33","label":"Union leadership communicates its strategy and goals to members.","section":"Local Leadership","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"La dirigencia sindical comunica su estrategia y sus objetivos a los miembros.","sectionTitle":"Dirigencia local","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-34","label":"I understand what the union is working toward over the next 6-12 months.","section":"Local Leadership","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Entiendo lo que el sindicato busca lograr en los próximos 6–12 meses.","sectionTitle":"Dirigencia local","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-35","label":"The union enforces our contract effectively.","section":"Contract Enforcement","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"El sindicato hace cumplir nuestro contrato de manera eficaz.","sectionTitle":"Cumplimiento del contrato","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-36","label":"The union communicates realistic timelines.","section":"Contract Enforcement","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"El sindicato comunica plazos realistas.","sectionTitle":"Cumplimiento del contrato","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-37","label":"The union provides clear updates on issues.","section":"Contract Enforcement","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"El sindicato informa con claridad sobre el avance de los asuntos.","sectionTitle":"Cumplimiento del contrato","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-38","label":"The union prioritizes the working conditions that matter most to members.","section":"Contract Enforcement","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"El sindicato da prioridad a las condiciones laborales que más importan a sus miembros.","sectionTitle":"Cumplimiento del contrato","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-grievance","label":"Have you filed or been involved in a grievance in the past 24 months?","section":"Contract Enforcement","options":["Yes","No"],"translatedOptions":["Sí","No"],"translated":{"label":"¿Ha presentado una queja laboral formal o participado en una en los últimos 24 meses?","sectionTitle":"Cumplimiento del contrato"}},
    {"id":"quarterly-pulse-40","label":"I understood the steps and timeline of my grievance.","section":"Representation Process","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Entendí los pasos y plazos de mi queja formal.","sectionTitle":"Proceso de representación","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-41","label":"I felt supported throughout the grievance process.","section":"Representation Process","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Recibí apoyo durante todo el proceso de la queja formal.","sectionTitle":"Proceso de representación","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-42","label":"I received updates often enough during my case.","section":"Representation Process","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Recibí información sobre mi caso con suficiente frecuencia.","sectionTitle":"Proceso de representación","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-43","label":"The outcome of my grievance feels justified.","section":"Representation Process","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Me parece justificado el resultado de mi queja formal.","sectionTitle":"Proceso de representación","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-44","label":"Union communications are clear and actionable.","section":"Communication Quality","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Las comunicaciones del sindicato son claras e indican qué acciones puedo tomar.","sectionTitle":"Calidad de la comunicación","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-45","label":"I receive enough information from the union.","section":"Communication Quality","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Recibo suficiente información del sindicato.","sectionTitle":"Calidad de la comunicación","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-46","label":"I can find information from the union easily.","section":"Communication Quality","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Puedo encontrar fácilmente la información del sindicato.","sectionTitle":"Calidad de la comunicación","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-47","label":"I receive union communications regardless of my shift or location.","section":"Communication Quality","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Recibo las comunicaciones del sindicato sin importar mi turno o lugar de trabajo.","sectionTitle":"Calidad de la comunicación","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-48","label":"Union meetings are worth attending.","section":"Communication Quality","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Vale la pena asistir a las reuniones del sindicato.","sectionTitle":"Calidad de la comunicación","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-49","label":"My voice matters in this union.","section":"Member Voice & Culture","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Mi voz cuenta en este sindicato.","sectionTitle":"Voz de los miembros y cultura","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-50","label":"The union actively seeks member input.","section":"Member Voice & Culture","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"El sindicato busca activamente la opinión de sus miembros.","sectionTitle":"Voz de los miembros y cultura","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-51","label":"Members are treated with dignity by union leadership.","section":"Member Voice & Culture","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"La dirigencia sindical trata a sus miembros con dignidad.","sectionTitle":"Voz de los miembros y cultura","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-52","label":"Newer members are well-supported.","section":"Member Voice & Culture","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Los miembros más nuevos reciben buen apoyo.","sectionTitle":"Voz de los miembros y cultura","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-53","label":"Internal conflicts are handled respectfully.","section":"Member Voice & Culture","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Los conflictos internos se manejan con respeto.","sectionTitle":"Voz de los miembros y cultura","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-54","label":"Union membership provides good value for my dues.","section":"Value & Collective Action","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Lo que recibo como miembro justifica lo que pago en cuotas.","sectionTitle":"Valor y acción colectiva","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-55","label":"The union's priorities reflect member needs.","section":"Value & Collective Action","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Las prioridades del sindicato reflejan las necesidades de sus miembros.","sectionTitle":"Valor y acción colectiva","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-56","label":"The union is ready to take collective action when needed.","section":"Value & Collective Action","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"El sindicato está preparado para actuar colectivamente cuando haga falta.","sectionTitle":"Valor y acción colectiva","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-57","label":"I understand how to get more involved.","section":"Value & Collective Action","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Sé cómo participar más.","sectionTitle":"Valor y acción colectiva","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-58","label":"I believe that acting together, we can win real improvements.","section":"Value & Collective Action","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Creo que, si actuamos juntos, podemos lograr mejoras concretas.","sectionTitle":"Valor y acción colectiva","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-59","label":"I understand proposed scheduling/office day changes.","section":"Scheduling & Office Days","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Entiendo los cambios propuestos a los horarios o días presenciales.","sectionTitle":"Horarios y días presenciales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-60","label":"I am adequately informed about scheduling decisions.","section":"Scheduling & Office Days","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Recibo suficiente información sobre las decisiones de horarios.","sectionTitle":"Horarios y días presenciales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-61","label":"Scheduling decisions use clear and fair criteria.","section":"Scheduling & Office Days","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Las decisiones sobre horarios se basan en criterios claros y justos.","sectionTitle":"Horarios y días presenciales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-62","label":"My work can reasonably be done under current expectations.","section":"Scheduling & Office Days","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Puedo hacer mi trabajo razonablemente con las expectativas actuales.","sectionTitle":"Horarios y días presenciales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-63","label":"The current scheduling approach allows me to do my job effectively.","section":"Scheduling & Office Days","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"La forma actual de organizar los horarios me permite hacer bien mi trabajo.","sectionTitle":"Horarios y días presenciales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-64","label":"The scheduling approach supports my wellbeing.","section":"Scheduling & Office Days","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"La forma de organizar los horarios favorece mi bienestar.","sectionTitle":"Horarios y días presenciales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-65","label":"My scheduling concerns would be taken seriously.","section":"Scheduling & Office Days","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Mis inquietudes sobre los horarios se tomarían en serio.","sectionTitle":"Horarios y días presenciales","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-66","label":"What is your biggest scheduling challenge? (optional)","section":"Scheduling & Office Days","options":[],"translatedOptions":[],"translated":{"label":"¿Cuál es su mayor dificultad con los horarios? (opcional)","sectionTitle":"Horarios y días presenciales"}},
    {"id":"quarterly-pulse-67","label":"Select your top 3 union priorities for the next 6-12 months.","section":"Priorities & Closing Thoughts","options":["Pay and benefits","Staffing and workload","Scheduling and flexibility","Health and safety","Contract enforcement","Training and advancement","Fair treatment at work","Other"],"translatedOptions":["Salarios y prestaciones","Dotación de personal y carga de trabajo","Horarios y flexibilidad","Salud y seguridad","Cumplimiento del contrato","Capacitación y ascenso","Trato justo en el trabajo","Otra"],"translated":{"label":"Elija sus tres prioridades principales para el sindicato en los próximos 6–12 meses.","sectionTitle":"Prioridades y comentarios finales"}},
    {"id":"quarterly-pulse-68","label":"The #1 change you want the union to make.","section":"Priorities & Closing Thoughts","options":[],"translatedOptions":[],"translated":{"label":"¿Cuál es el cambio que más le gustaría que hiciera el sindicato?","sectionTitle":"Prioridades y comentarios finales"}},
    {"id":"quarterly-pulse-69","label":"One thing the union should keep doing.","section":"Priorities & Closing Thoughts","options":[],"translatedOptions":[],"translated":{"label":"¿Qué debería seguir haciendo el sindicato?","sectionTitle":"Prioridades y comentarios finales"}},
    {"id":"quarterly-pulse-70","label":"Additional comments - please do not include names.","section":"Priorities & Closing Thoughts","options":[],"translatedOptions":[],"translated":{"label":"¿Tiene otros comentarios? Por favor, no incluya nombres.","sectionTitle":"Prioridades y comentarios finales"}},
    {"id":"quarterly-pulse-71","label":"I was given adequate notice about the change from 2 to 3 required office days.","section":"Return-to-Office Change","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Recibí aviso con suficiente antelación sobre el cambio de 2 a 3 días obligatorios en la oficina.","sectionTitle":"Cambio en el regreso a la oficina","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-72","label":"The reasons for increasing required office days were clearly explained.","section":"Return-to-Office Change","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Se explicaron claramente las razones para aumentar los días obligatorios en la oficina.","sectionTitle":"Cambio en el regreso a la oficina","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-73","label":"The union fought to protect our interests during the return-to-office change.","section":"Return-to-Office Change","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"El sindicato luchó por proteger nuestros intereses durante el cambio en el regreso a la oficina.","sectionTitle":"Cambio en el regreso a la oficina","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-74","label":"My steward kept me informed about what the union was doing to address the office day increase.","section":"Return-to-Office Change","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Mi delegado sindical me mantuvo al tanto de lo que hacía el sindicato ante el aumento de días en la oficina.","sectionTitle":"Cambio en el regreso a la oficina","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-75","label":"I had a meaningful opportunity to share my concerns about the change before it was finalized.","section":"Return-to-Office Change","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Tuve una oportunidad real de expresar mis inquietudes sobre el cambio antes de que se decidiera.","sectionTitle":"Cambio en el regreso a la oficina","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-76","label":"The union negotiated the best outcome it could on the office day requirement.","section":"Return-to-Office Change","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"El sindicato negoció el mejor resultado posible sobre la obligación de asistir a la oficina.","sectionTitle":"Cambio en el regreso a la oficina","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-77","label":"The transition from 2 to 3 office days has negatively impacted my work-life balance.","section":"Return-to-Office Change","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Pasar de 2 a 3 días en la oficina ha perjudicado mi equilibrio entre el trabajo y la vida personal.","sectionTitle":"Cambio en el regreso a la oficina","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-78","label":"I am confident the union will continue to advocate on office day requirements going forward.","section":"Return-to-Office Change","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Confío en que el sindicato seguirá defendiendo nuestros intereses en cuanto a los días obligatorios en la oficina.","sectionTitle":"Cambio en el regreso a la oficina","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-79","label":"What could the union or stewards have done differently regarding the office day change? (optional)","section":"Return-to-Office Change","options":[],"translatedOptions":[],"translated":{"label":"¿Qué podrían haber hecho de otra manera el sindicato o sus delegados ante el cambio en los días de oficina? (opcional)","sectionTitle":"Cambio en el regreso a la oficina"}},
    {"id":"quarterly-pulse-80","label":"How likely are you to still be working at this organization one year from now?","section":"Workforce Mobility","options":["Very Likely","Likely","Uncertain","Unlikely","Very Unlikely"],"translatedOptions":["Muy probable","Probable","No lo sé","Poco probable","Muy poco probable"],"translated":{"label":"¿Qué tan probable es que siga trabajando en esta organización dentro de un año?","sectionTitle":"Movilidad laboral"}},
    {"id":"quarterly-pulse-job-search","label":"Are you currently exploring job opportunities outside of this organization?","section":"Workforce Mobility","options":["Yes","No"],"translatedOptions":["Sí","No"],"translated":{"label":"¿Está explorando oportunidades de empleo fuera de esta organización?","sectionTitle":"Movilidad laboral"}},
    {"id":"quarterly-pulse-82","label":"The union is effectively addressing the workplace factors that most influence members' decisions to stay or leave.","section":"Workforce Mobility","min":"Strongly Disagree","max":"Strongly Agree","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"El sindicato atiende eficazmente los factores laborales que más influyen en la decisión de quedarse o irse.","sectionTitle":"Movilidad laboral","scaleMinLabel":"Totalmente en desacuerdo","scaleMaxLabel":"Totalmente de acuerdo"}},
    {"id":"quarterly-pulse-83","label":"What would most encourage you to stay at this organization? (optional)","section":"Workforce Mobility","options":[],"translatedOptions":[],"translated":{"label":"¿Qué le animaría más a quedarse en esta organización? (opcional)","sectionTitle":"Movilidad laboral"}},
    {"id":"quarterly-pulse-84","label":"What types of opportunities are you exploring outside of this organization? Select all that apply.","section":"Exploring Outside Opportunities","options":["Transfer to another state agency","Leaving state service entirely","Private sector","Non-profit or education","Not sure yet"],"translatedOptions":["Traslado a otra agencia estatal","Dejar por completo el servicio estatal","Sector privado","Organización sin fines de lucro o educación","Aún no lo sé"],"translated":{"label":"¿Qué tipos de oportunidades está explorando fuera de esta organización? Seleccione todas las que correspondan.","sectionTitle":"Búsqueda de otras oportunidades"}},
    {"id":"quarterly-pulse-85","label":"What are the primary reasons you are considering leaving? Select up to 3.","section":"Exploring Outside Opportunities","options":["Pay & Benefits","Workload / Caseload","Management & Supervision","Limited Advancement or Transfer Opportunities","Work-Life Balance","Return-to-Office Policy","Job Stress / Burnout","Workplace Culture","Other"],"translatedOptions":["Salarios y prestaciones","Carga de trabajo o de casos","Dirección y supervisión","Pocas oportunidades de ascenso o traslado","Equilibrio entre el trabajo y la vida personal","Política de regreso a la oficina","Estrés o agotamiento laboral","Cultura laboral","Otro"],"translated":{"label":"¿Cuáles son los motivos principales por los que considera irse? Elija hasta 3.","sectionTitle":"Búsqueda de otras oportunidades"}}
  ]},
  "es": {"title":"Pulso trimestral de miembros","description":"Encuesta trimestral completa para conocer la opinión de los miembros. Evite incluir nombres en las respuestas abiertas.","translated":{"language":"en","title":"Quarterly Member Pulse","description":"Full quarterly member feedback survey. Members should avoid names in open-text responses."},"questions":[
    {"id":"quarterly-pulse-1","label":"¿En qué lugar de trabajo, programa o región trabaja?","section":"Contexto laboral","options":["Lugar de trabajo principal","Sede secundaria","Trabajo de campo o itinerante","A distancia","Otro o no aparece en la lista"],"translatedOptions":["Main worksite","Satellite worksite","Field or mobile work","Remote","Other or not listed"],"translated":{"label":"What is your worksite / program / region?","sectionTitle":"Work Context"}},
    {"id":"quarterly-pulse-2","label":"¿Cuál es su función o grupo ocupacional?","section":"Contexto laboral","options":["Administración o apoyo de oficina","Operaciones o servicios de campo","Servicios técnicos o profesionales","Atención directa","Otro o no aparece en la lista"],"translatedOptions":["Administrative or office support","Operations or field services","Technical or professional services","Direct service or care","Other or not listed"],"translated":{"label":"What is your role / job group?","sectionTitle":"Work Context"}},
    {"id":"quarterly-pulse-3","label":"¿En qué turno trabaja?","section":"Contexto laboral","options":["Diurno","Vespertino","Nocturno","Rotativo o variable"],"translatedOptions":["Day","Evening","Night","Rotating/Variable"],"translated":{"label":"What shift do you work?","sectionTitle":"Work Context"}},
    {"id":"quarterly-pulse-4","label":"¿Cuánto tiempo lleva en su puesto actual con este empleador?","section":"Contexto laboral","options":["Menos de 1 año","1–3 años","4–7 años","8–15 años","15 años o más"],"translatedOptions":["Less than 1 year","1-3 years","4-7 years","8-15 years","15+ years"],"translated":{"label":"How long have you been in your current role at this employer?","sectionTitle":"Work Context"}},
    {"id":"quarterly-pulse-steward-contact","label":"¿Ha contactado a un delegado sindical para pedir ayuda con un asunto laboral en los últimos 12 meses?","section":"Contexto laboral","options":["Sí","No"],"translatedOptions":["Yes","No"],"translated":{"label":"Have you contacted a steward for help with a work-related issue in the past 12 months?","sectionTitle":"Work Context"}},
    {"id":"quarterly-pulse-6","label":"Estoy conforme con mi representación sindical.","section":"Satisfacción general","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I am satisfied with my union representation.","sectionTitle":"Overall Satisfaction","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-7","label":"Confío en que el sindicato actúa en beneficio de sus miembros.","section":"Satisfacción general","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I trust the union to act in members' best interests.","sectionTitle":"Overall Satisfaction","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-8","label":"Gracias a mi sindicato, me siento más protegido frente al trato injusto en el trabajo.","section":"Satisfacción general","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I feel more protected from unfair treatment at work because of my union.","sectionTitle":"Overall Satisfaction","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-9","label":"Recomendaría a un compañero de trabajo afiliarse al sindicato.","section":"Satisfacción general","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I would recommend union membership to a coworker.","sectionTitle":"Overall Satisfaction","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-10","label":"Mi delegado sindical me respondió a tiempo.","section":"Experiencia con delegados sindicales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"My steward responded to me in a timely manner.","sectionTitle":"Steward Experience","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-11","label":"Mi delegado sindical me trató con respeto.","section":"Experiencia con delegados sindicales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"My steward treated me with respect.","sectionTitle":"Steward Experience","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-12","label":"Mi delegado sindical me explicó mis opciones con claridad.","section":"Experiencia con delegados sindicales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"My steward explained my options clearly.","sectionTitle":"Steward Experience","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-13","label":"Mi delegado sindical cumplió sus compromisos.","section":"Experiencia con delegados sindicales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"My steward followed through on their commitments.","sectionTitle":"Steward Experience","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-14","label":"Mi delegado sindical defendió eficazmente mis intereses.","section":"Experiencia con delegados sindicales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"My steward advocated effectively on my behalf.","sectionTitle":"Steward Experience","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-15","label":"Me sentí con la confianza de plantear mis inquietudes a mi delegado sindical.","section":"Experiencia con delegados sindicales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I felt safe raising concerns with my steward.","sectionTitle":"Steward Experience","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-16","label":"Mi delegado sindical respetó la confidencialidad.","section":"Experiencia con delegados sindicales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"My steward handled confidentiality appropriately.","sectionTitle":"Steward Experience","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-17","label":"¿Qué podrían hacer mejor los delegados sindicales? (opcional)","section":"Experiencia con delegados sindicales","options":[],"translatedOptions":[],"translated":{"label":"What should stewards do to improve? (optional)","sectionTitle":"Steward Experience"}},
    {"id":"quarterly-pulse-18","label":"Sé cómo contactar a un delegado o representante sindical.","section":"Acceso a delegados sindicales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I know how to contact a steward or union rep.","sectionTitle":"Steward Access","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-19","label":"Confío en que recibiría ayuda si la necesitara.","section":"Acceso a delegados sindicales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I am confident I would get help if I needed it.","sectionTitle":"Steward Access","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-20","label":"Es fácil saber a quién contactar.","section":"Acceso a delegados sindicales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"It is easy to figure out who to contact.","sectionTitle":"Steward Access","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-21","label":"Los representantes sindicales entienden los retos cotidianos de mi trabajo.","section":"Eficacia de la sección","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Union reps understand the day-to-day challenges of my job.","sectionTitle":"Chapter Effectiveness","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-22","label":"Recibo información clara y periódica de mi sección.","section":"Eficacia de la sección","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I receive regular and clear communication from the chapter.","sectionTitle":"Chapter Effectiveness","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-23","label":"La sección reúne eficazmente a sus miembros para abordar problemas comunes.","section":"Eficacia de la sección","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The chapter brings members together effectively around shared concerns.","sectionTitle":"Chapter Effectiveness","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-24","label":"Sé cómo comunicarme con mi contacto en la sección.","section":"Eficacia de la sección","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I know how to reach my chapter contact.","sectionTitle":"Chapter Effectiveness","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-25","label":"La representación es equitativa en todos los puestos y turnos.","section":"Eficacia de la sección","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Representation is fair across roles and shifts.","sectionTitle":"Chapter Effectiveness","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-26","label":"La dirigencia comunica sus decisiones con claridad.","section":"Dirigencia local","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Leadership communicates decisions clearly.","sectionTitle":"Local Leadership","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-27","label":"Entiendo cómo se toman las decisiones.","section":"Dirigencia local","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I understand how decisions are made.","sectionTitle":"Local Leadership","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-28","label":"El sindicato informa claramente cómo se usan las cuotas sindicales.","section":"Dirigencia local","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The union provides clear information about how dues money is spent.","sectionTitle":"Local Leadership","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-29","label":"La dirigencia responde ante los miembros por cómo atiende sus comentarios.","section":"Dirigencia local","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Leadership is accountable to member feedback.","sectionTitle":"Local Leadership","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-30","label":"Me parecen justos los procesos internos del sindicato.","section":"Dirigencia local","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Internal union processes feel fair.","sectionTitle":"Local Leadership","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-31","label":"El sindicato acoge opiniones diferentes.","section":"Dirigencia local","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The union welcomes differing opinions.","sectionTitle":"Local Leadership","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-32","label":"El sindicato tiene una estrategia clara para atender los problemas más importantes de sus miembros.","section":"Dirigencia local","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The union has a clear strategy for addressing members' most important issues.","sectionTitle":"Local Leadership","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-33","label":"La dirigencia sindical comunica su estrategia y sus objetivos a los miembros.","section":"Dirigencia local","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Union leadership communicates its strategy and goals to members.","sectionTitle":"Local Leadership","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-34","label":"Entiendo lo que el sindicato busca lograr en los próximos 6–12 meses.","section":"Dirigencia local","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I understand what the union is working toward over the next 6-12 months.","sectionTitle":"Local Leadership","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-35","label":"El sindicato hace cumplir nuestro contrato de manera eficaz.","section":"Cumplimiento del contrato","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The union enforces our contract effectively.","sectionTitle":"Contract Enforcement","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-36","label":"El sindicato comunica plazos realistas.","section":"Cumplimiento del contrato","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The union communicates realistic timelines.","sectionTitle":"Contract Enforcement","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-37","label":"El sindicato informa con claridad sobre el avance de los asuntos.","section":"Cumplimiento del contrato","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The union provides clear updates on issues.","sectionTitle":"Contract Enforcement","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-38","label":"El sindicato da prioridad a las condiciones laborales que más importan a sus miembros.","section":"Cumplimiento del contrato","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The union prioritizes the working conditions that matter most to members.","sectionTitle":"Contract Enforcement","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-grievance","label":"¿Ha presentado una queja laboral formal o participado en una en los últimos 24 meses?","section":"Cumplimiento del contrato","options":["Sí","No"],"translatedOptions":["Yes","No"],"translated":{"label":"Have you filed or been involved in a grievance in the past 24 months?","sectionTitle":"Contract Enforcement"}},
    {"id":"quarterly-pulse-40","label":"Entendí los pasos y plazos de mi queja formal.","section":"Proceso de representación","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I understood the steps and timeline of my grievance.","sectionTitle":"Representation Process","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-41","label":"Recibí apoyo durante todo el proceso de la queja formal.","section":"Proceso de representación","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I felt supported throughout the grievance process.","sectionTitle":"Representation Process","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-42","label":"Recibí información sobre mi caso con suficiente frecuencia.","section":"Proceso de representación","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I received updates often enough during my case.","sectionTitle":"Representation Process","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-43","label":"Me parece justificado el resultado de mi queja formal.","section":"Proceso de representación","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The outcome of my grievance feels justified.","sectionTitle":"Representation Process","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-44","label":"Las comunicaciones del sindicato son claras e indican qué acciones puedo tomar.","section":"Calidad de la comunicación","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Union communications are clear and actionable.","sectionTitle":"Communication Quality","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-45","label":"Recibo suficiente información del sindicato.","section":"Calidad de la comunicación","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I receive enough information from the union.","sectionTitle":"Communication Quality","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-46","label":"Puedo encontrar fácilmente la información del sindicato.","section":"Calidad de la comunicación","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I can find information from the union easily.","sectionTitle":"Communication Quality","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-47","label":"Recibo las comunicaciones del sindicato sin importar mi turno o lugar de trabajo.","section":"Calidad de la comunicación","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I receive union communications regardless of my shift or location.","sectionTitle":"Communication Quality","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-48","label":"Vale la pena asistir a las reuniones del sindicato.","section":"Calidad de la comunicación","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Union meetings are worth attending.","sectionTitle":"Communication Quality","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-49","label":"Mi voz cuenta en este sindicato.","section":"Voz de los miembros y cultura","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"My voice matters in this union.","sectionTitle":"Member Voice & Culture","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-50","label":"El sindicato busca activamente la opinión de sus miembros.","section":"Voz de los miembros y cultura","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The union actively seeks member input.","sectionTitle":"Member Voice & Culture","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-51","label":"La dirigencia sindical trata a sus miembros con dignidad.","section":"Voz de los miembros y cultura","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Members are treated with dignity by union leadership.","sectionTitle":"Member Voice & Culture","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-52","label":"Los miembros más nuevos reciben buen apoyo.","section":"Voz de los miembros y cultura","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Newer members are well-supported.","sectionTitle":"Member Voice & Culture","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-53","label":"Los conflictos internos se manejan con respeto.","section":"Voz de los miembros y cultura","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Internal conflicts are handled respectfully.","sectionTitle":"Member Voice & Culture","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-54","label":"Lo que recibo como miembro justifica lo que pago en cuotas.","section":"Valor y acción colectiva","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Union membership provides good value for my dues.","sectionTitle":"Value & Collective Action","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-55","label":"Las prioridades del sindicato reflejan las necesidades de sus miembros.","section":"Valor y acción colectiva","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The union's priorities reflect member needs.","sectionTitle":"Value & Collective Action","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-56","label":"El sindicato está preparado para actuar colectivamente cuando haga falta.","section":"Valor y acción colectiva","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The union is ready to take collective action when needed.","sectionTitle":"Value & Collective Action","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-57","label":"Sé cómo participar más.","section":"Valor y acción colectiva","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I understand how to get more involved.","sectionTitle":"Value & Collective Action","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-58","label":"Creo que, si actuamos juntos, podemos lograr mejoras concretas.","section":"Valor y acción colectiva","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I believe that acting together, we can win real improvements.","sectionTitle":"Value & Collective Action","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-59","label":"Entiendo los cambios propuestos a los horarios o días presenciales.","section":"Horarios y días presenciales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I understand proposed scheduling/office day changes.","sectionTitle":"Scheduling & Office Days","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-60","label":"Recibo suficiente información sobre las decisiones de horarios.","section":"Horarios y días presenciales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I am adequately informed about scheduling decisions.","sectionTitle":"Scheduling & Office Days","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-61","label":"Las decisiones sobre horarios se basan en criterios claros y justos.","section":"Horarios y días presenciales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"Scheduling decisions use clear and fair criteria.","sectionTitle":"Scheduling & Office Days","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-62","label":"Puedo hacer mi trabajo razonablemente con las expectativas actuales.","section":"Horarios y días presenciales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"My work can reasonably be done under current expectations.","sectionTitle":"Scheduling & Office Days","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-63","label":"La forma actual de organizar los horarios me permite hacer bien mi trabajo.","section":"Horarios y días presenciales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The current scheduling approach allows me to do my job effectively.","sectionTitle":"Scheduling & Office Days","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-64","label":"La forma de organizar los horarios favorece mi bienestar.","section":"Horarios y días presenciales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The scheduling approach supports my wellbeing.","sectionTitle":"Scheduling & Office Days","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-65","label":"Mis inquietudes sobre los horarios se tomarían en serio.","section":"Horarios y días presenciales","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"My scheduling concerns would be taken seriously.","sectionTitle":"Scheduling & Office Days","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-66","label":"¿Cuál es su mayor dificultad con los horarios? (opcional)","section":"Horarios y días presenciales","options":[],"translatedOptions":[],"translated":{"label":"What is your biggest scheduling challenge? (optional)","sectionTitle":"Scheduling & Office Days"}},
    {"id":"quarterly-pulse-67","label":"Elija sus tres prioridades principales para el sindicato en los próximos 6–12 meses.","section":"Prioridades y comentarios finales","options":["Salarios y prestaciones","Dotación de personal y carga de trabajo","Horarios y flexibilidad","Salud y seguridad","Cumplimiento del contrato","Capacitación y ascenso","Trato justo en el trabajo","Otra"],"translatedOptions":["Pay and benefits","Staffing and workload","Scheduling and flexibility","Health and safety","Contract enforcement","Training and advancement","Fair treatment at work","Other"],"translated":{"label":"Select your top 3 union priorities for the next 6-12 months.","sectionTitle":"Priorities & Closing Thoughts"}},
    {"id":"quarterly-pulse-68","label":"¿Cuál es el cambio que más le gustaría que hiciera el sindicato?","section":"Prioridades y comentarios finales","options":[],"translatedOptions":[],"translated":{"label":"The #1 change you want the union to make.","sectionTitle":"Priorities & Closing Thoughts"}},
    {"id":"quarterly-pulse-69","label":"¿Qué debería seguir haciendo el sindicato?","section":"Prioridades y comentarios finales","options":[],"translatedOptions":[],"translated":{"label":"One thing the union should keep doing.","sectionTitle":"Priorities & Closing Thoughts"}},
    {"id":"quarterly-pulse-70","label":"¿Tiene otros comentarios? Por favor, no incluya nombres.","section":"Prioridades y comentarios finales","options":[],"translatedOptions":[],"translated":{"label":"Additional comments - please do not include names.","sectionTitle":"Priorities & Closing Thoughts"}},
    {"id":"quarterly-pulse-71","label":"Recibí aviso con suficiente antelación sobre el cambio de 2 a 3 días obligatorios en la oficina.","section":"Cambio en el regreso a la oficina","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I was given adequate notice about the change from 2 to 3 required office days.","sectionTitle":"Return-to-Office Change","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-72","label":"Se explicaron claramente las razones para aumentar los días obligatorios en la oficina.","section":"Cambio en el regreso a la oficina","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The reasons for increasing required office days were clearly explained.","sectionTitle":"Return-to-Office Change","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-73","label":"El sindicato luchó por proteger nuestros intereses durante el cambio en el regreso a la oficina.","section":"Cambio en el regreso a la oficina","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The union fought to protect our interests during the return-to-office change.","sectionTitle":"Return-to-Office Change","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-74","label":"Mi delegado sindical me mantuvo al tanto de lo que hacía el sindicato ante el aumento de días en la oficina.","section":"Cambio en el regreso a la oficina","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"My steward kept me informed about what the union was doing to address the office day increase.","sectionTitle":"Return-to-Office Change","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-75","label":"Tuve una oportunidad real de expresar mis inquietudes sobre el cambio antes de que se decidiera.","section":"Cambio en el regreso a la oficina","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I had a meaningful opportunity to share my concerns about the change before it was finalized.","sectionTitle":"Return-to-Office Change","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-76","label":"El sindicato negoció el mejor resultado posible sobre la obligación de asistir a la oficina.","section":"Cambio en el regreso a la oficina","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The union negotiated the best outcome it could on the office day requirement.","sectionTitle":"Return-to-Office Change","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-77","label":"Pasar de 2 a 3 días en la oficina ha perjudicado mi equilibrio entre el trabajo y la vida personal.","section":"Cambio en el regreso a la oficina","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The transition from 2 to 3 office days has negatively impacted my work-life balance.","sectionTitle":"Return-to-Office Change","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-78","label":"Confío en que el sindicato seguirá defendiendo nuestros intereses en cuanto a los días obligatorios en la oficina.","section":"Cambio en el regreso a la oficina","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"I am confident the union will continue to advocate on office day requirements going forward.","sectionTitle":"Return-to-Office Change","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-79","label":"¿Qué podrían haber hecho de otra manera el sindicato o sus delegados ante el cambio en los días de oficina? (opcional)","section":"Cambio en el regreso a la oficina","options":[],"translatedOptions":[],"translated":{"label":"What could the union or stewards have done differently regarding the office day change? (optional)","sectionTitle":"Return-to-Office Change"}},
    {"id":"quarterly-pulse-80","label":"¿Qué tan probable es que siga trabajando en esta organización dentro de un año?","section":"Movilidad laboral","options":["Muy probable","Probable","No lo sé","Poco probable","Muy poco probable"],"translatedOptions":["Very Likely","Likely","Uncertain","Unlikely","Very Unlikely"],"translated":{"label":"How likely are you to still be working at this organization one year from now?","sectionTitle":"Workforce Mobility"}},
    {"id":"quarterly-pulse-job-search","label":"¿Está explorando oportunidades de empleo fuera de esta organización?","section":"Movilidad laboral","options":["Sí","No"],"translatedOptions":["Yes","No"],"translated":{"label":"Are you currently exploring job opportunities outside of this organization?","sectionTitle":"Workforce Mobility"}},
    {"id":"quarterly-pulse-82","label":"El sindicato atiende eficazmente los factores laborales que más influyen en la decisión de quedarse o irse.","section":"Movilidad laboral","min":"Totalmente en desacuerdo","max":"Totalmente de acuerdo","options":["0","1","2","3","4","5","6","7","8","9","10"],"translatedOptions":["0","1","2","3","4","5","6","7","8","9","10"],"translated":{"label":"The union is effectively addressing the workplace factors that most influence members' decisions to stay or leave.","sectionTitle":"Workforce Mobility","scaleMinLabel":"Strongly Disagree","scaleMaxLabel":"Strongly Agree"}},
    {"id":"quarterly-pulse-83","label":"¿Qué le animaría más a quedarse en esta organización? (opcional)","section":"Movilidad laboral","options":[],"translatedOptions":[],"translated":{"label":"What would most encourage you to stay at this organization? (optional)","sectionTitle":"Workforce Mobility"}},
    {"id":"quarterly-pulse-84","label":"¿Qué tipos de oportunidades está explorando fuera de esta organización? Seleccione todas las que correspondan.","section":"Búsqueda de otras oportunidades","options":["Traslado a otra agencia estatal","Dejar por completo el servicio estatal","Sector privado","Organización sin fines de lucro o educación","Aún no lo sé"],"translatedOptions":["Transfer to another state agency","Leaving state service entirely","Private sector","Non-profit or education","Not sure yet"],"translated":{"label":"What types of opportunities are you exploring outside of this organization? Select all that apply.","sectionTitle":"Exploring Outside Opportunities"}},
    {"id":"quarterly-pulse-85","label":"¿Cuáles son los motivos principales por los que considera irse? Elija hasta 3.","section":"Búsqueda de otras oportunidades","options":["Salarios y prestaciones","Carga de trabajo o de casos","Dirección y supervisión","Pocas oportunidades de ascenso o traslado","Equilibrio entre el trabajo y la vida personal","Política de regreso a la oficina","Estrés o agotamiento laboral","Cultura laboral","Otro"],"translatedOptions":["Pay & Benefits","Workload / Caseload","Management & Supervision","Limited Advancement or Transfer Opportunities","Work-Life Balance","Return-to-Office Policy","Job Stress / Burnout","Workplace Culture","Other"],"translated":{"label":"What are the primary reasons you are considering leaving? Select up to 3.","sectionTitle":"Exploring Outside Opportunities"}}
  ]}
}
$quarterly_copy$::jsonb;
begin
  with matched as (
    select question.id, question.options,
      template.value -> 'translated' ->> 'language' as language,
      item.value as prompt,
      pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
        'label', item.value -> 'translated' -> 'label',
        'sectionTitle', case when question.section_title = item.value ->> 'section' then item.value -> 'translated' -> 'sectionTitle' end,
        'scaleMinLabel', case when question.scale_min_label = item.value ->> 'min' then item.value -> 'translated' -> 'scaleMinLabel' end,
        'scaleMaxLabel', case when question.scale_max_label = item.value ->> 'max' then item.value -> 'translated' -> 'scaleMaxLabel' end
      )) as fields
    from public.organization_surveys survey
    join public.organization_survey_questions question on question.survey_id = survey.id and question.organization_id = survey.organization_id
    join pg_catalog.jsonb_each(source_copy) template on template.value ->> 'title' = survey.title
    join lateral pg_catalog.jsonb_array_elements(template.value -> 'questions') item on
      item.value ->> 'id' = question.client_key and item.value ->> 'label' = question.label
    where survey.cadence = 'quarterly' and survey.authored_language is null
      and question.translations = '{}'::jsonb
  ), projected as (
    select matched.id, matched.language, matched.fields,
      case when option_copy.original = matched.prompt -> 'options'
        and pg_catalog.pg_column_size(option_copy.localized) <= 65536
        then option_copy.localized else matched.options end as options
    from matched cross join lateral (
      select pg_catalog.jsonb_agg(choice.value -> 'value' order by choice.position) as original,
        pg_catalog.jsonb_agg(choice.value || pg_catalog.jsonb_build_object(
          'translations', pg_catalog.jsonb_build_object(matched.language, pg_catalog.jsonb_build_object(
            'label', matched.prompt -> 'translatedOptions' -> (choice.position::integer - 1)
          ))
        ) order by choice.position) as localized
      from pg_catalog.jsonb_array_elements(matched.options) with ordinality choice(value, position)
    ) option_copy
  )
  update public.organization_survey_questions question
  set options = projected.options,
      translations = pg_catalog.jsonb_build_object(projected.language, projected.fields)
  from projected where question.id = projected.id;

  update public.organization_surveys survey
  set authored_language = template.key,
      translations = pg_catalog.jsonb_build_object(template.value -> 'translated' ->> 'language',
        pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'title', template.value -> 'translated' -> 'title',
          'description', case when survey.description = template.value ->> 'description' then template.value -> 'translated' -> 'description' end
        )))
  from pg_catalog.jsonb_each(source_copy) template
  where survey.cadence = 'quarterly' and survey.authored_language is null and survey.translations = '{}'::jsonb
    and survey.title = template.value ->> 'title'
    and exists (select 1 from public.organization_survey_questions question
      where question.survey_id = survey.id and question.organization_id = survey.organization_id
        and question.translations ? (template.value -> 'translated' ->> 'language'));
end;
$backfill$;

create or replace function private.mi1_w2_replace_survey_questions(
  p_org uuid,
  p_survey uuid,
  p_questions jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  item jsonb;
  option_item jsonb;
  idx integer := 0;
  question_type text;
  label text;
  current_client_key text;
  current_branch_key text;
  branch_value text;
  question_options jsonb;
  normalized_options jsonb;
  option_value text;
  authored_option_label text;
  stored_option jsonb;
  option_values text[];
  max_selections integer;
begin
  if pg_catalog.jsonb_typeof(coalesce(p_questions, '[]'::jsonb)) <> 'array'
     or pg_catalog.jsonb_array_length(coalesce(p_questions, '[]'::jsonb)) not between 1 and 85 then
    raise exception 'survey requires 1 to 85 questions' using errcode = '22023';
  end if;

  delete from public.organization_survey_questions q
  where q.survey_id = p_survey and q.organization_id = p_org;

  for item in select value from pg_catalog.jsonb_array_elements(p_questions)
  loop
    question_type := coalesce(item ->> 'type', item ->> 'questionType', '');
    if question_type = 'textarea' then question_type := 'paragraph'; end if;
    if question_type = 'slider-10' then question_type := 'scale'; end if;
    if question_type = 'yes/no' then question_type := 'yes_no'; end if;
    if question_type in ('single-select', 'radio-branch') then question_type := 'radio'; end if;

    label := pg_catalog.btrim(coalesce(item ->> 'label', item ->> 'text', ''));
    current_client_key := pg_catalog.btrim(coalesce(item ->> 'clientKey', 'question-' || idx::text));
    question_options := coalesce(item -> 'options', '[]'::jsonb);
    normalized_options := '[]'::jsonb;
    option_values := array[]::text[];
    max_selections := nullif(item ->> 'maxSelections', '')::integer;

    if question_type not in ('text', 'paragraph', 'radio', 'checkbox', 'dropdown', 'scale', 'rating', 'yes_no')
       or pg_catalog.char_length(label) not between 1 and 400
       or current_client_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'
       or pg_catalog.jsonb_typeof(question_options) <> 'array'
       or (question_type <> 'dropdown' and pg_catalog.jsonb_array_length(question_options) > 20) then
      raise exception 'invalid survey question' using errcode = '22023';
    end if;

    if question_type = 'dropdown'
       and pg_catalog.jsonb_array_length(question_options) not between 2 and 50 then
      raise exception 'dropdown questions require 2 to 50 options' using errcode = '22023';
    end if;
    if question_type in ('radio', 'checkbox')
       and pg_catalog.jsonb_array_length(question_options) not between 2 and 20 then
      raise exception 'choice questions require 2 to 20 options' using errcode = '22023';
    end if;
    if question_type in ('text', 'paragraph')
       and pg_catalog.jsonb_array_length(question_options) <> 0 then
      raise exception 'text questions do not accept options' using errcode = '22023';
    end if;
    if question_type = 'yes_no'
       and pg_catalog.jsonb_array_length(question_options) not in (0, 2) then
      raise exception 'yes/no questions use the standard choices or two labels' using errcode = '22023';
    end if;
    if max_selections is not null and (
      question_type <> 'checkbox'
      or max_selections < 1
      or max_selections > pg_catalog.jsonb_array_length(question_options)
    ) then
      raise exception 'invalid multiple-choice selection limit' using errcode = '22023';
    end if;

    for option_item in select value from pg_catalog.jsonb_array_elements(question_options)
    loop
      option_value := case pg_catalog.jsonb_typeof(option_item)
        when 'string' then option_item #>> '{}'
        when 'number' then option_item #>> '{}'
        when 'object' then coalesce(option_item ->> 'value', option_item ->> 'label')
        else null
      end;
      option_value := pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(option_value, ''), '[[:cntrl:]]', ' ', 'g'));
      if pg_catalog.char_length(option_value) not between 1 and 160 then
        raise exception 'invalid survey option' using errcode = '22023';
      end if;
      if option_value = any(option_values) then
        raise exception 'survey option values must be unique' using errcode = '22023';
      end if;
      option_values := pg_catalog.array_append(option_values, option_value);
      if pg_catalog.jsonb_typeof(option_item) = 'object' and option_item ? 'value' then
        authored_option_label := pg_catalog.btrim(coalesce(option_item ->> 'label', option_value));
        if pg_catalog.char_length(authored_option_label) not between 1 and 160
           or authored_option_label ~ '[[:cntrl:]]' then
          raise exception 'invalid survey option' using errcode = '22023';
        end if;
        stored_option := pg_catalog.jsonb_build_object(
          'value', option_value,
          'label', authored_option_label,
          'translations', private.organization_survey_translations(option_item -> 'translations', '{"label":160}'::jsonb)
        );
      else
        -- Keep accepting requests from existing clients which send plain options.
        stored_option := pg_catalog.to_jsonb(option_value);
      end if;
      normalized_options := normalized_options || pg_catalog.jsonb_build_array(stored_option);
    end loop;

    insert into public.organization_survey_questions (
      organization_id, survey_id, sort_index, client_key, question_type, label,
      required, options, section_key, section_title,
      branch_value, scale_min_label, scale_max_label, max_selections, translations
    ) values (
      p_org, p_survey, idx, current_client_key, question_type, label,
      coalesce((item ->> 'required')::boolean, false), normalized_options,
      coalesce(nullif(pg_catalog.btrim(item ->> 'sectionKey'), ''), 'section-1'),
      nullif(pg_catalog.btrim(item ->> 'sectionTitle'), ''),
      nullif(pg_catalog.btrim(item ->> 'branchValue'), ''),
      nullif(pg_catalog.btrim(item ->> 'scaleMinLabel'), ''),
      nullif(pg_catalog.btrim(item ->> 'scaleMaxLabel'), ''),
      max_selections, private.organization_survey_translations(
        item -> 'translations', '{"label":400,"sectionTitle":200,"scaleMinLabel":120,"scaleMaxLabel":120}'::jsonb
      )
    );
    idx := idx + 1;
  end loop;

  -- Resolve branch keys only after every server-owned question ID exists.
  idx := 0;
  for item in select value from pg_catalog.jsonb_array_elements(p_questions)
  loop
    current_client_key := pg_catalog.btrim(coalesce(item ->> 'clientKey', 'question-' || idx::text));
    current_branch_key := nullif(pg_catalog.btrim(coalesce(item ->> 'branchParentKey', '')), '');
    branch_value := nullif(pg_catalog.btrim(coalesce(item ->> 'branchValue', '')), '');
    if current_branch_key is not null then
      if branch_value is null then
        raise exception 'conditional questions require a comparison value' using errcode = '22023';
      end if;
      update public.organization_survey_questions child
      set branch_parent_id = parent.id
      from public.organization_survey_questions parent
      where child.organization_id = p_org
        and child.survey_id = p_survey
        and child.client_key = current_client_key
        and parent.organization_id = p_org
        and parent.survey_id = p_survey
        and parent.client_key = current_branch_key
        and parent.sort_index < child.sort_index
        and parent.question_type in ('radio', 'checkbox', 'dropdown', 'scale', 'rating', 'yes_no');
      if not found then
        raise exception 'branch parent must be an earlier selectable question' using errcode = '22023';
      end if;
    elsif branch_value is not null then
      raise exception 'branch value requires a parent question' using errcode = '22023';
    end if;
    idx := idx + 1;
  end loop;
end;
end;
$function$;

create or replace function public.save_organization_survey_draft(p_draft jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  existing public.organization_surveys%rowtype;
  saved_survey_id uuid;
  next_title text := pg_catalog.btrim(coalesce(p_draft ->> 'title', ''));
  next_description text := pg_catalog.btrim(coalesce(p_draft ->> 'description', ''));
  next_authored_language text := nullif(p_draft ->> 'authoredLanguage', '');
  next_translations jsonb := private.organization_survey_translations(
    p_draft -> 'translations', '{"title":200,"description":4000}'::jsonb
  );
  chapter text := nullif(pg_catalog.btrim(coalesce(p_draft ->> 'chapterId', '')), '');
  privacy integer := coalesce(nullif(p_draft ->> 'privacyMinResponses', '')::integer, 3);
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(next_title) not between 3 and 200
     or pg_catalog.char_length(next_description) > 4000 then
    raise exception 'A draft needs valid title and description copy.' using errcode = '22023';
  end if;
  if privacy not between 3 and 50 then
    raise exception 'privacy floor must be between 3 and 50' using errcode = '22023';
  end if;
  if chapter is not null and not private.mi1_w2_same_org_chapter(org, chapter) then
    raise exception 'chapter is not in the selected organization' using errcode = '42501';
  end if;
  if coalesce(p_draft ? 'organizationId', false)
     and nullif(p_draft ->> 'organizationId', '') is distinct from org::text then
    raise exception 'organization is derived from the session' using errcode = '42501';
  end if;

  if nullif(p_draft ->> 'id', '') is not null then
    select * into existing
    from public.organization_surveys
    where id = (p_draft ->> 'id')::uuid
    for update;
    if not found or existing.organization_id is distinct from org then
      raise exception 'not found' using errcode = 'P0002';
    end if;
    if existing.status <> 'draft' then
      raise exception 'Published surveys cannot return to free-form draft editing.' using errcode = 'P0001';
    end if;
    saved_survey_id := existing.id;
    update public.organization_surveys
    set title = next_title,
        description = next_description,
        translations = case when p_draft ? 'translations' then next_translations else existing.translations end,
        authored_language = coalesce(next_authored_language, existing.authored_language),
        chapter_id = chapter,
        privacy_min_responses = privacy,
        updated_at = pg_catalog.now()
    where id = saved_survey_id and organization_id = org;
  else
    insert into public.organization_surveys (
      organization_id, chapter_id, title, description, translations, authored_language, privacy_min_responses, created_by
    ) values (
      org, chapter, next_title, next_description, next_translations, next_authored_language, privacy, (select auth.uid())
    ) returning id into saved_survey_id;
  end if;

  perform private.mi1_w2_replace_survey_questions(org, saved_survey_id, p_draft -> 'questions');
  perform private.mi1_w2_write_audit(org, 'survey_draft_saved', pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', chapter, 'surveyId', saved_survey_id,
    'status', 'draft', 'privacyMinResponses', privacy
  ));
  return private.mi1_w2_project_survey(saved_survey_id);
end;
end;
$function$;

create or replace function public.publish_organization_survey_with_operations(
  p_draft jsonb,
  p_operations jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Acquire the case-graph gate before any declaration initializer runs, as
  -- the survey save, publish, and configuration writers already do, so this
  -- writer orders with concurrent Auth/account-deletion work.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  existing public.organization_surveys%rowtype;
  saved_survey_id uuid;
  next_title text := pg_catalog.btrim(coalesce(p_draft ->> 'title', ''));
  next_description text := pg_catalog.btrim(coalesce(p_draft ->> 'description', ''));
  next_authored_language text := nullif(p_draft ->> 'authoredLanguage', '');
  next_translations jsonb := private.organization_survey_translations(
    p_draft -> 'translations', '{"title":200,"description":4000}'::jsonb
  );
  chapter text := nullif(pg_catalog.btrim(coalesce(p_draft ->> 'chapterId', '')), '');
  privacy integer := coalesce(nullif(p_draft ->> 'privacyMinResponses', '')::integer, 3);
  next_owner uuid := nullif(p_operations ->> 'ownerUserId', '')::uuid;
  next_cadence text := coalesce(nullif(p_operations ->> 'cadence', ''), 'one_off');
  next_period text := nullif(pg_catalog.btrim(coalesce(p_operations ->> 'periodKey', '')), '');
  next_state text := coalesce(nullif(p_operations ->> 'operationsState', ''), 'ready');
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(next_title) not between 3 and 200
     or pg_catalog.char_length(next_description) > 4000 then
    raise exception 'A draft needs valid title and description copy.' using errcode = '22023';
  end if;
  if privacy not between 3 and 50 then
    raise exception 'privacy floor must be between 3 and 50' using errcode = '22023';
  end if;
  if chapter is not null and not private.mi1_w2_same_org_chapter(org, chapter) then
    raise exception 'chapter is not in the selected organization' using errcode = '42501';
  end if;
  if coalesce(p_draft ? 'organizationId', false)
     and nullif(p_draft ->> 'organizationId', '') is distinct from org::text then
    raise exception 'organization is derived from the session' using errcode = '42501';
  end if;
  if next_cadence not in ('one_off', 'quarterly', 'contextual') then
    raise exception 'invalid cadence' using errcode = '22023';
  end if;
  -- Publish never accepts operations_state = 'draft'. Member snapshots filter
  -- on status = 'open' and the time window only, so a draft operations payload
  -- would go live immediately. Omitted state defaults to 'ready' (the UI
  -- publish path); an explicit 'draft' is invalid here.
  if next_state not in ('ready', 'distributing', 'reviewing', 'complete') then
    raise exception 'invalid operations state' using errcode = '22023';
  end if;
  if next_cadence = 'quarterly' and next_period is null then
    raise exception 'quarterly surveys require a period key' using errcode = '22023';
  end if;
  if next_owner is not null and not private.engagement_user_in_organization(org, next_owner) then
    raise exception 'owner is not an active organization member' using errcode = '42501';
  end if;

  -- Refuse the quarterly period collision BEFORE any row changes state. The
  -- unique index remains as the concurrent-write backstop and raises the same
  -- 23505, so the client maps one code to the translated conflict copy.
  if next_cadence = 'quarterly' and next_period is not null then
    if exists (
      select 1 from public.organization_surveys s
      where s.organization_id = org
        and s.cadence = 'quarterly'
        and s.period_key = next_period
        and s.id is distinct from nullif(p_draft ->> 'id', '')::uuid
    ) then
      raise exception 'quarterly survey period conflict' using errcode = '23505';
    end if;
  end if;

  if nullif(p_draft ->> 'id', '') is not null then
    select * into existing
    from public.organization_surveys
    where id = (p_draft ->> 'id')::uuid
    for update;
    if not found or existing.organization_id is distinct from org then
      raise exception 'not found' using errcode = 'P0002';
    end if;
    if existing.status <> 'draft' then
      raise exception 'Published surveys cannot return to free-form draft editing.' using errcode = 'P0001';
    end if;
    saved_survey_id := existing.id;
    update public.organization_surveys
    set title = next_title,
        description = next_description,
        translations = case when p_draft ? 'translations' then next_translations else existing.translations end,
        authored_language = coalesce(next_authored_language, existing.authored_language),
        chapter_id = chapter,
        privacy_min_responses = privacy,
        updated_at = pg_catalog.now()
    where id = saved_survey_id and organization_id = org;
  else
    insert into public.organization_surveys (
      organization_id, chapter_id, title, description, translations, authored_language, privacy_min_responses, created_by
    ) values (
      org, chapter, next_title, next_description, next_translations, next_authored_language, privacy, (select auth.uid())
    ) returning id into saved_survey_id;
  end if;

  perform private.mi1_w2_replace_survey_questions(org, saved_survey_id, p_draft -> 'questions');
  if not exists (
    select 1 from public.organization_survey_questions q
    where q.survey_id = saved_survey_id and q.organization_id = org
  ) then
    raise exception 'Survey is not ready to publish.' using errcode = '22023';
  end if;

  -- Status and operating configuration commit together: any failure above or
  -- below rolls the whole publish back, so no survey can be observed at
  -- status 'open' without the cadence, period, window, and readiness task the
  -- operator submitted.
  update public.organization_surveys
  set status = 'open',
      cadence = next_cadence,
      period_key = next_period,
      opens_at = nullif(p_operations ->> 'opensAt', '')::timestamptz,
      closes_at = nullif(p_operations ->> 'closesAt', '')::timestamptz,
      owner_user_id = next_owner,
      operations_state = next_state,
      review_due_at = nullif(p_operations ->> 'reviewDueAt', '')::timestamptz,
      updated_at = pg_catalog.now()
  where id = saved_survey_id and organization_id = org;

  insert into public.organization_survey_tasks (
    organization_id, survey_id, reason, status, assigned_to, due_at, created_by
  )
  values (
    org, saved_survey_id, 'readiness',
    case when next_state in ('ready', 'distributing', 'reviewing', 'complete') then 'done' else 'open' end,
    next_owner, nullif(p_operations ->> 'readinessDueAt', '')::timestamptz, (select auth.uid())
  )
  on conflict (survey_id, reason) do update
    set status = excluded.status,
        assigned_to = excluded.assigned_to,
        due_at = excluded.due_at,
        updated_at = pg_catalog.now();

  perform private.mi1_w2_write_audit(org, 'survey_draft_saved', pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', chapter, 'surveyId', saved_survey_id,
    'status', 'draft', 'privacyMinResponses', privacy
  ));
  perform private.mi1_w2_write_audit(org, 'survey_published', pg_catalog.jsonb_build_object(
    'organizationId', org, 'surveyId', saved_survey_id, 'status', 'open',
    'privacyMinResponses', privacy
  ));
  perform private.mi1_w2_write_audit(org, 'survey_operations_configured', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'surveyId', saved_survey_id,
    'userId', (select auth.uid()),
    'status', next_state,
    'fieldsChanged', pg_catalog.jsonb_build_array('cadence', 'periodKey', 'owner', 'window', 'reviewDueAt')
  ));

  return private.mi1_w2_project_survey(saved_survey_id) || pg_catalog.jsonb_build_object(
    'cadence', next_cadence,
    'periodKey', next_period,
    'operationsState', next_state,
    'ownerUserId', next_owner
  );
end;
end;
$function$;

create or replace function private.mi1_w2_project_survey(p_survey_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'id', s.id,
    'organizationId', s.organization_id,
    'chapterId', s.chapter_id,
    'title', s.title, 'translations', s.translations, 'authoredLanguage', s.authored_language,
    'description', s.description,
    'status', s.status,
    'privacyMinResponses', s.privacy_min_responses,
    'createdAt', s.created_at,
    'updatedAt', s.updated_at,
    'questions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', q.id,
        'clientKey', q.client_key,
        'type', q.question_type,
        'label', q.label, 'translations', q.translations,
        'required', q.required,
        'options', q.options,
        'sectionKey', q.section_key,
        'sectionTitle', q.section_title,
        'branchParentId', q.branch_parent_id,
        'branchParentKey', parent.client_key,
        'branchValue', q.branch_value,
        'scaleMinLabel', q.scale_min_label,
        'scaleMaxLabel', q.scale_max_label,
        'maxSelections', q.max_selections,
        'sortIndex', q.sort_index
      ) order by q.sort_index, q.id)
      from public.organization_survey_questions q
      left join public.organization_survey_questions parent on parent.id = q.branch_parent_id
      where q.survey_id = s.id
    ), '[]'::jsonb)
  )
  from public.organization_surveys s
  where s.id = p_survey_id
$function$;

CREATE OR REPLACE FUNCTION private.engagement_member_snapshot_scoped()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.engagement_selected_organization();
  actor uuid := (select auth.uid());
  actor_chapter text := private.current_member_chapter();
begin
  if not private.mfa_satisfied() or not private.is_organization_member(org) then
    raise exception 'active organization membership required' using errcode = '42501';
  end if;
  return pg_catalog.jsonb_build_object(
    'quarterlyGate', public.get_quarterly_survey_gate(),
    'surveys', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', survey.id,
        'title', survey.title, 'translations', survey.translations,
        'description', survey.description,
        'cadence', survey.cadence,
        'periodKey', survey.period_key,
        'opensAt', survey.opens_at,
        'closesAt', survey.closes_at,
        'session', case when session.id is null then null else pg_catalog.jsonb_build_object(
          'id', session.id, 'status', session.status,
          'updatedAt', session.updated_at, 'submittedAt', session.submitted_at,
          'answers', coalesce((
            select pg_catalog.jsonb_object_agg(answer.question_id::text, answer.value)
            from public.organization_survey_answers answer
            where answer.session_id = session.id and answer.organization_id = org
          ), '{}'::jsonb)
        ) end,
        'questions', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', question.id, 'sortIndex', question.sort_index,
            'type', question.question_type, 'label', question.label, 'translations', question.translations,
            'required', question.required, 'options', question.options,
            'sectionKey', question.section_key, 'sectionTitle', question.section_title,
            'branchParentId', question.branch_parent_id, 'branchValue', question.branch_value,
            'scaleMinLabel', question.scale_min_label, 'scaleMaxLabel', question.scale_max_label,
            'maxSelections', question.max_selections
          ) order by question.sort_index)
          from public.organization_survey_questions question
          where question.survey_id = survey.id and question.organization_id = org
        ), '[]'::jsonb)
      ) order by survey.closes_at nulls last, survey.updated_at desc)
      from public.organization_surveys survey
      left join public.organization_survey_sessions session
        on session.survey_id = survey.id and session.respondent_user_id = actor
      where survey.organization_id = org
        and survey.status = 'open'
        and (survey.chapter_id is null or survey.chapter_id = actor_chapter)
        and (survey.opens_at is null or survey.opens_at <= pg_catalog.now())
        and (survey.closes_at is null or survey.closes_at > pg_catalog.now())
    ), '[]'::jsonb),
    'pulsePrompts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'eventId', event.id, 'promptId', prompt.id,
        'eventKey', prompt.event_key, 'question', prompt.question,
        'options', prompt.options, 'contextKey', event.context_key,
        'shownAt', event.shown_at
      ) order by event.shown_at desc)
      from public.organization_pulse_events event
      join public.organization_pulse_prompts prompt on prompt.id = event.prompt_id
      where event.organization_id = org and event.user_id = actor and event.state = 'shown'
    ), '[]'::jsonb),
    'livePolls', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', poll.id, 'title', poll.title, 'description', poll.description,
        'state', poll.state, 'eligibility', poll.eligibility,
        'resultsVisibility', poll.results_visibility,
        'scheduledAt', poll.scheduled_at, 'opensAt', poll.opens_at,
        'closesAt', poll.closes_at, 'closedAt', poll.closed_at,
        'quorumTarget', poll.quorum_target, 'voteCount', case when private.organization_is_union(poll.organization_id) then poll.vote_count else null end,
        'results', case
          when private.organization_is_union(poll.organization_id) and (poll.results_visibility = 'live'
            or (poll.results_visibility = 'after_close' and poll.state = 'closed'))
            then poll.result_cache else '[]'::jsonb end,
        'options', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', option.id, 'label', option.label, 'sortIndex', option.sort_index
          ) order by option.sort_index)
          from public.organization_live_poll_options option where option.poll_id = poll.id
        ), '[]'::jsonb),
        'attendance', case when attendance.user_id is null then null else pg_catalog.jsonb_build_object(
          'eligible', attendance.eligible, 'rsvp', attendance.rsvp,
          'checkedInAt', attendance.checked_in_at
        ) end,
        'canCheckIn', poll.eligibility = 'roster'
          and poll.state = 'open'
          and coalesce(attendance.eligible, false)
          and attendance.checked_in_at is null,
        'selectedOptionId', vote.option_id
      ) order by coalesce(poll.opens_at, poll.scheduled_at, poll.created_at) desc)
      from public.organization_live_polls poll
      left join public.organization_live_poll_attendance attendance
        on attendance.poll_id = poll.id and attendance.user_id = actor
      left join public.organization_live_poll_votes vote
        on vote.poll_id = poll.id and vote.voter_user_id = actor
      where poll.organization_id = org
        and poll.state in ('scheduled', 'open', 'closed')
        and (poll.chapter_id is null or poll.chapter_id = actor_chapter)
        and (poll.closed_at is null or poll.closed_at >= pg_catalog.now() - interval '90 days')
    ), '[]'::jsonb),
    'workspace', coalesce((
      select pg_catalog.jsonb_build_object(
        'moduleOrder', preference.module_order,
        'hiddenModules', preference.hidden_modules,
        'updatedAt', preference.updated_at
      )
      from public.compass_workspace_preferences preference
      where preference.organization_id = org and preference.user_id = actor
    ), pg_catalog.jsonb_build_object(
      'moduleOrder', '["inbox","surveys","tasks","cases"]'::jsonb,
      'hiddenModules', '[]'::jsonb
    )),
    'actions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', action.id, 'actionKind', action.action_kind,
        'sourceKind', action.source_kind, 'sourceId', action.source_id,
        'title', action.title, 'state', action.state,
        'resultTaskId', action.result_task_id, 'createdAt', action.created_at
      ) order by action.created_at desc)
      from public.compass_workspace_actions action
      where action.organization_id = org and action.actor_user_id = actor
        and action.state in ('proposed', 'failed')
    ), '[]'::jsonb),
    'briefings', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', briefing.id, 'sourceKind', briefing.source_kind,
        'targetId', briefing.target_id, 'summary', briefing.summary,
        'actionItems', briefing.action_items, 'createdAt', briefing.created_at
      ) order by briefing.created_at desc)
      from (
        select * from public.compass_message_briefings saved
        where saved.organization_id = org and saved.requested_by = actor
        order by saved.created_at desc limit 10
      ) briefing
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.staff_engagement_survey_page(p_organization_id uuid, p_status text, p_after jsonb, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  after_rank integer;
  after_updated_at timestamptz;
  after_id uuid;
  page_ids uuid[];
  has_more boolean;
  next_cursor jsonb;
  surveys jsonb;
  counts jsonb;
begin
  if p_status is not null and p_status not in ('draft', 'open', 'closed') then
    raise exception 'unknown survey status' using errcode = '22023';
  end if;
  if p_after is not null then
    begin
      after_rank := (p_after ->> 'rank')::integer;
      after_updated_at := (p_after ->> 'updatedAt')::timestamptz;
      after_id := (p_after ->> 'id')::uuid;
    exception when others then
      raise exception 'invalid survey cursor' using errcode = '22023';
    end;
    if after_rank is null or after_updated_at is null or after_id is null then
      raise exception 'invalid survey cursor' using errcode = '22023';
    end if;
  end if;

  with ranked as (
    select survey.id, survey.updated_at,
      case survey.status when 'open' then 0 when 'draft' then 1 else 2 end as status_rank
    from public.organization_surveys survey
    where survey.organization_id = p_organization_id
      and (p_status is null or survey.status = p_status)
  ), window_rows as (
    select ranked.id, ranked.updated_at, ranked.status_rank,
      pg_catalog.row_number() over (order by ranked.status_rank, ranked.updated_at desc, ranked.id desc) as position
    from ranked
    where after_rank is null
       or ranked.status_rank > after_rank
       or (ranked.status_rank = after_rank and (ranked.updated_at, ranked.id) < (after_updated_at, after_id))
    order by ranked.status_rank, ranked.updated_at desc, ranked.id desc
    limit page_limit + 1
  )
  select
    coalesce(pg_catalog.array_agg(window_rows.id order by window_rows.position) filter (where window_rows.position <= page_limit), '{}'::uuid[]),
    pg_catalog.count(*) > page_limit,
    (pg_catalog.array_agg(pg_catalog.jsonb_build_object(
      'rank', window_rows.status_rank, 'updatedAt', window_rows.updated_at, 'id', window_rows.id
    )) filter (where window_rows.position = page_limit))[1]
  into page_ids, has_more, next_cursor
  from window_rows;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', survey.id, 'title', survey.title, 'translations', survey.translations, 'status', survey.status,
    'cadence', survey.cadence, 'periodKey', survey.period_key,
    'privacyMinResponses', survey.privacy_min_responses,
    'operationsState', survey.operations_state, 'ownerUserId', survey.owner_user_id,
    'opensAt', survey.opens_at, 'closesAt', survey.closes_at,
    'reviewDueAt', survey.review_due_at,
    'coverage', case when private.organization_is_union(survey.organization_id) then pg_catalog.jsonb_build_object(
      'total', (select pg_catalog.count(*) from public.organization_survey_deliveries delivery where delivery.survey_id = survey.id),
      'sent', (select pg_catalog.count(*) from public.organization_survey_deliveries delivery where delivery.survey_id = survey.id and delivery.state in ('sent', 'engaged')),
      'engaged', (select pg_catalog.count(*) from public.organization_survey_deliveries delivery where delivery.survey_id = survey.id and delivery.state = 'engaged'),
      'failed', (select pg_catalog.count(*) from public.organization_survey_deliveries delivery where delivery.survey_id = survey.id and delivery.state = 'failed')
    ) else null end,
    'tasks', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', task.id, 'reason', task.reason, 'status', task.status,
        'assignedTo', task.assigned_to, 'dueAt', task.due_at
      ) order by task.created_at)
      from public.organization_survey_tasks task where task.survey_id = survey.id
    ), '[]'::jsonb),
    'reviewLane', lane.value,
    'reviewCounts', case when lane.value ->> 'state' = 'ready' then coalesce((
      select pg_catalog.jsonb_object_agg(counts.state, counts.count)
      from (
        select review.state, pg_catalog.count(*)::integer as count
        from public.organization_survey_reviews review
        where review.survey_id = survey.id group by review.state
      ) counts
    ), '{}'::jsonb) else '{}'::jsonb end,
    'reviews', case when lane.value ->> 'state' = 'ready' then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', review.id, 'sessionId', review.session_id,
        'state', review.state, 'assignedTo', review.assigned_to,
        'disposition', review.disposition,
        'followUpDueAt', review.follow_up_due_at,
        'createdAt', review.created_at
      ) order by review.created_at desc)
      from public.organization_survey_reviews review
      where review.survey_id = survey.id
    ), '[]'::jsonb) else '[]'::jsonb end,
    'questions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', question.id, 'sortIndex', question.sort_index,
        'type', question.question_type, 'label', question.label, 'translations', question.translations,
        'required', question.required, 'options', question.options,
        'sectionKey', question.section_key, 'sectionTitle', question.section_title,
        'branchParentId', question.branch_parent_id,
        'branchValue', question.branch_value
      ) order by question.sort_index)
      from public.organization_survey_questions question
      where question.survey_id = survey.id
    ), '[]'::jsonb)
  ) order by page.position), '[]'::jsonb)
  into surveys
  from pg_catalog.unnest(page_ids) with ordinality as page(id, position)
  join public.organization_surveys survey
    on survey.id = page.id and survey.organization_id = p_organization_id
  cross join lateral (
    select case when private.organization_is_union(survey.organization_id) then private.organization_survey_review_lane(p_organization_id, survey.id)
      else pg_catalog.jsonb_build_object('state','withheld','responseCount',null,'privacyMinResponses',survey.privacy_min_responses) end as value
  ) lane;

  select pg_catalog.jsonb_build_object(
    'all', pg_catalog.count(*),
    'open', pg_catalog.count(*) filter (where survey.status = 'open'),
    'draft', pg_catalog.count(*) filter (where survey.status = 'draft'),
    'closed', pg_catalog.count(*) filter (where survey.status = 'closed')
  )
  into counts
  from public.organization_surveys survey
  where survey.organization_id = p_organization_id;

  return pg_catalog.jsonb_build_object(
    'surveys', surveys,
    'nextCursor', case when has_more then next_cursor else null end,
    'counts', counts,
    'status', p_status,
    'limit', page_limit
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_organization_survey_report(p_survey_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.engagement_selected_organization();
  survey public.organization_surveys%rowtype;
  responses integer;
  floor_size integer;
begin
  perform private.engagement_require_staff(org);
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  select * into survey from public.organization_surveys
  where id = p_survey_id and organization_id = org;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  -- REQ-UNIONGROUND-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104: never
  -- below 25 or the organization floor, whatever the survey's own floor.
  floor_size := greatest(25, coalesce(private.organization_limit(org, 'limits.analytics.anonymity_floor'), 25), survey.privacy_min_responses);
  -- REQ-UNIONGROUND-BARGAINING-SURVEY-20261012: a bargaining survey reports
  -- totals only, through get_bargaining_survey_results.
  if exists (
    select 1 from public.organization_survey_questions question
    where question.survey_id = survey.id
      and pg_catalog.starts_with(question.section_key, 'bargaining-v1:')
  ) then
    raise exception 'a bargaining survey reports totals only' using errcode = '42501';
  end if;
  select pg_catalog.count(*)::integer into responses
  from public.organization_survey_sessions session
  where session.organization_id = org and session.survey_id = survey.id and session.status = 'submitted';
  if responses < floor_size then
    return pg_catalog.jsonb_build_object(
      'surveyId', survey.id,
      'responseCount', responses,
      'privacyMinResponses', floor_size,
      'available', false,
      'questions', '[]'::jsonb
    );
  end if;
  return pg_catalog.jsonb_build_object(
    'surveyId', survey.id,
    'title', survey.title,
    'responseCount', responses,
    'privacyMinResponses', floor_size,
    'available', true,
    'questions', coalesce((
      -- REQ-UNIONGROUND-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104 (gate r2):
      -- a question answered by fewer people than the held floor is withheld.
      select pg_catalog.jsonb_agg(case when counted.answered < floor_size then pg_catalog.jsonb_build_object(
        'id', question.id,
        'label', question.label, 'translations', question.translations,
        'type', question.question_type,
        'withheld', true,
        'answered', null,
        'distribution', '[]'::jsonb
      ) else pg_catalog.jsonb_build_object(
        'id', question.id,
        'label', question.label, 'translations', question.translations,
        'type', question.question_type,
        'withheld', false,
        'answered', counted.answered, 'options', question.options,
        'distribution', case
          when question.question_type in ('radio', 'dropdown', 'yes_no', 'scale', 'rating') then (
            select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
              'value', private.organization_survey_answer_display(question.options, bucket.value),
              'answerValue', case when private.organization_survey_answer_display(question.options, bucket.value) is distinct from bucket.value
                then bucket.value end, 'count', bucket.count)) order by bucket.value), '[]'::jsonb)
            from (
              select answer.value, pg_catalog.count(*)::integer as count
              from public.organization_survey_answers answer
              join public.organization_survey_sessions session on session.id = answer.session_id
              where answer.question_id = question.id and session.status = 'submitted'
              group by answer.value
            ) bucket
          )
          else '[]'::jsonb
        end
      ) end order by question.sort_index)
      from public.organization_survey_questions question
      cross join lateral (
        select pg_catalog.count(*)::integer as answered
        from public.organization_survey_answers answer
        join public.organization_survey_sessions session on session.id = answer.session_id
        where answer.question_id = question.id and session.status = 'submitted'
          -- Gate r3: a blank optional answer is stored verbatim (an empty or
          -- whitespace-only string, null or an empty list) and is not an answer.
          and answer.value not in ('null'::jsonb, '[]'::jsonb, '""'::jsonb)
          and not (pg_catalog.jsonb_typeof(answer.value) = 'string' and (answer.value #>> '{}') ~ '^[[:space:]]*$')
      ) counted
      where question.survey_id = survey.id and question.organization_id = org
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_organization_survey_report_window(p_survey_id uuid, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.engagement_selected_organization();
  survey public.organization_surveys%rowtype;
  responses integer;
  floor_size integer;
begin
  perform private.engagement_require_staff(org);
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.engagement_voice.survey_report_exports') then
    raise exception 'survey report exports are turned off' using errcode = '55000';
  end if;
  if p_from is not null and p_to is not null and p_from > p_to then
    raise exception 'invalid report window' using errcode = '22023';
  end if;
  select * into survey from public.organization_surveys
  where id = p_survey_id and organization_id = org;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  -- REQ-UNIONGROUND-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104: never
  -- below 25 or the organization floor, whatever the survey's own floor.
  floor_size := greatest(25, coalesce(private.organization_limit(org, 'limits.analytics.anonymity_floor'), 25), survey.privacy_min_responses);
  -- REQ-UNIONGROUND-BARGAINING-SURVEY-20261012: a bargaining survey reports
  -- totals only, through get_bargaining_survey_results.
  if exists (
    select 1 from public.organization_survey_questions question
    where question.survey_id = survey.id
      and pg_catalog.starts_with(question.section_key, 'bargaining-v1:')
  ) then
    raise exception 'a bargaining survey reports totals only' using errcode = '42501';
  end if;
  select pg_catalog.count(*)::integer into responses
  from private.survey_window_sessions(org, survey.id, p_from, p_to);
  -- The privacy floor applies to the responses inside the window: a narrow
  -- window can never release a group smaller than the floor.
  if responses < floor_size then
    return pg_catalog.jsonb_build_object(
      'surveyId', survey.id, 'title', survey.title,
      'from', p_from, 'to', p_to,
      'responseCount', responses,
      'privacyMinResponses', floor_size,
      'available', false,
      'questions', '[]'::jsonb
    );
  end if;
  return pg_catalog.jsonb_build_object(
    'surveyId', survey.id,
    'title', survey.title,
    'from', p_from, 'to', p_to,
    'responseCount', responses,
    'privacyMinResponses', floor_size,
    'available', true,
    'questions', coalesce((
      -- REQ-UNIONGROUND-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104 (gate r2):
      -- a question answered by fewer people than the held floor is withheld.
      select pg_catalog.jsonb_agg(case when counted.answered < floor_size then pg_catalog.jsonb_build_object(
        'id', question.id,
        'label', question.label, 'translations', question.translations,
        'type', question.question_type,
        'withheld', true,
        'answered', null,
        'distribution', '[]'::jsonb
      ) else pg_catalog.jsonb_build_object(
        'id', question.id,
        'label', question.label, 'translations', question.translations,
        'type', question.question_type,
        'withheld', false,
        'answered', counted.answered, 'options', question.options,
        'distribution', case
          when question.question_type in ('radio', 'dropdown', 'yes_no', 'scale', 'rating') then (
            select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
              'value', private.organization_survey_answer_display(question.options, bucket.value),
              'answerValue', case when private.organization_survey_answer_display(question.options, bucket.value) is distinct from bucket.value
                then bucket.value end, 'count', bucket.count)) order by bucket.value), '[]'::jsonb)
            from (
              select answer.value, pg_catalog.count(*)::integer as count
              from public.organization_survey_answers answer
              where answer.question_id = question.id
                and answer.session_id in (select private.survey_window_sessions(org, survey.id, p_from, p_to))
              group by answer.value
            ) bucket
          )
          else '[]'::jsonb
        end
      ) end order by question.sort_index)
      from public.organization_survey_questions question
      cross join lateral (
        select pg_catalog.count(*)::integer as answered
        from public.organization_survey_answers answer
        where answer.question_id = question.id
          and answer.session_id in (select private.survey_window_sessions(org, survey.id, p_from, p_to))
          -- Gate r3: a blank optional answer is stored verbatim (an empty or
          -- whitespace-only string, null or an empty list) and is not an answer.
          and answer.value not in ('null'::jsonb, '[]'::jsonb, '""'::jsonb)
          and not (pg_catalog.jsonb_typeof(answer.value) = 'string' and (answer.value #>> '{}') ~ '^[[:space:]]*$')
      ) counted
      where question.survey_id = survey.id and question.organization_id = org
    ), '[]'::jsonb)
  );
end;
$function$;

create or replace function public.export_organization_survey_results(p_survey_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  export_payload jsonb;
  org uuid := private.engagement_selected_organization();
  survey public.organization_surveys%rowtype;
  report jsonb;
  withheld uuid[];
begin
  perform private.engagement_require_staff(org);
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  select * into survey from public.organization_surveys
  where id = p_survey_id and organization_id = org;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  report := public.get_organization_survey_report(survey.id);
  if not coalesce((report ->> 'available')::boolean, false) then
    return report || pg_catalog.jsonb_build_object(
      'title', survey.title,
      'generatedAt', pg_catalog.now(),
      'responses', '[]'::jsonb
    );
  end if;
  -- REQ-UNIONGROUND-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104 (gate r2):
  -- no answer to a question the report withholds leaves in any response row.
  withheld := array(
    select (question.value ->> 'id')::uuid
    from pg_catalog.jsonb_array_elements(report -> 'questions') question
    where (question.value ->> 'withheld')::boolean
  );
  export_payload := report || pg_catalog.jsonb_build_object(
    'generatedAt', pg_catalog.now(),
    'responses', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'responseId', session.id,
        'submittedAt', session.submitted_at,
        'answers', coalesce((
          select pg_catalog.jsonb_object_agg(answer.question_id::text, private.organization_survey_answer_display(question.options, answer.value))
          from public.organization_survey_answers answer
          join public.organization_survey_questions question on question.id = answer.question_id
          where answer.session_id = session.id and answer.organization_id = org
            and answer.question_id <> all(withheld)
        ), '{}'::jsonb)
      ) order by session.submitted_at, session.id)
      from public.organization_survey_sessions session
      where session.organization_id = org
        and session.survey_id = survey.id
        and session.status = 'submitted'
    ), '[]'::jsonb)
  );
  -- Journal only after the complete, available response has been built.
  perform private.learning_journal_append('survey_export_request',
    'private.learning_export_calls', extensions.gen_random_uuid()::text);

  return export_payload;
end;
end;
$function$;

create or replace function public.export_organization_survey_window(
  p_survey_id uuid,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_format text default 'csv'
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  export_payload jsonb;
  org uuid := private.engagement_selected_organization();
  report jsonb;
  responses jsonb;
  survey public.organization_surveys%rowtype;
  withheld uuid[];
begin
  perform private.engagement_require_staff(org);
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if p_format is null or p_format not in ('csv', 'xlsx', 'json') then
    raise exception 'invalid export format' using errcode = '22023';
  end if;
  select * into survey from public.organization_surveys
  where id = p_survey_id and organization_id = org;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  report := public.get_organization_survey_report_window(p_survey_id, p_from, p_to);
  if not coalesce((report ->> 'available')::boolean, false) then
    raise exception 'privacy floor not met' using errcode = '22023';
  end if;
  -- REQ-UNIONGROUND-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104 (gate r2):
  -- no answer to a question the report withholds leaves in any response row.
  withheld := array(
    select (question.value ->> 'id')::uuid
    from pg_catalog.jsonb_array_elements(report -> 'questions') question
    where (question.value ->> 'withheld')::boolean
  );
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'responseId', session.id,
    'submittedAt', session.submitted_at,
    'answers', coalesce((
      select pg_catalog.jsonb_object_agg(answer.question_id::text, private.organization_survey_answer_display(question.options, answer.value))
      from public.organization_survey_answers answer
          join public.organization_survey_questions question on question.id = answer.question_id
      where answer.session_id = session.id and answer.organization_id = org
        and answer.question_id <> all(withheld)
    ), '{}'::jsonb)
  ) order by session.submitted_at, session.id), '[]'::jsonb)
  into responses
  from public.organization_survey_sessions session
  where session.organization_id = org
    and session.survey_id = survey.id
    and session.id in (select private.survey_window_sessions(org, p_survey_id, p_from, p_to));
  perform private.mi1_w2_write_audit(org, 'organization_export_completed', pg_catalog.jsonb_build_object(
    'organizationId', org, 'surveyId', p_survey_id, 'userId', (select auth.uid()),
    'exportType', 'survey', 'exportFormat', p_format,
    'rowCount', pg_catalog.jsonb_array_length(responses), 'status', 'completed'
  ));

  export_payload := report || pg_catalog.jsonb_build_object(
    'format', p_format,
    'generatedAt', pg_catalog.now(),
    'responses', responses
  );
  -- Journal only after the complete, available response has been built.
  perform private.learning_journal_append('survey_export_request',
    'private.learning_export_calls', extensions.gen_random_uuid()::text);

  return export_payload;
end;
end;
$function$;

-- #12429 round 1 (r1o2, r2o2, r2o3): the two staff readers that still returned
-- stored choice keys now show the authored label, like reports and exports.
-- Response review shows a submitted answer; the worksite split shows each
-- cell's label. Counting, the privacy floor and the worksite release
-- signature (which hashes the stored answers) are unchanged.
CREATE OR REPLACE FUNCTION public.get_organization_survey_review_detail(p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.engagement_selected_organization();
  target_survey uuid;
  lane jsonb;
begin
  perform private.engagement_require_staff(org);
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  select session.survey_id into target_survey
  from public.organization_survey_sessions session
  where session.id = p_session_id
    and session.organization_id = org
    and session.status = 'submitted';
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  lane := private.organization_survey_review_lane(org, target_survey);
  if lane ->> 'state' is distinct from 'ready' then
    return pg_catalog.jsonb_build_object(
      'sessionId', p_session_id,
      'surveyId', target_survey,
      'available', false,
      'state', 'collecting',
      'responseCount', (lane ->> 'responseCount')::integer,
      'privacyMinResponses', (lane ->> 'privacyMinResponses')::integer,
      'answers', '[]'::jsonb
    );
  end if;
  return pg_catalog.jsonb_build_object(
    'sessionId', p_session_id,
    'surveyId', target_survey,
    'available', true,
    'state', 'ready',
    'responseCount', (lane ->> 'responseCount')::integer,
    'privacyMinResponses', (lane ->> 'privacyMinResponses')::integer,
    'answers', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'questionId', answer.question_id,
        'label', question.label,
        'type', question.question_type,
        'value', private.organization_survey_answer_display(question.options, answer.value)
      ) order by question.sort_index)
      from public.organization_survey_answers answer
      join public.organization_survey_questions question on question.id = answer.question_id
      where answer.session_id = p_session_id and answer.organization_id = org
    ), '[]'::jsonb)
  );
end;
$function$;
revoke all on function public.get_organization_survey_review_detail(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_organization_survey_review_detail(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.get_organization_survey_worksites(p_survey_id uuid)
 RETURNS jsonb
 language plpgsql volatile security definer
 SET search_path TO ''
AS $function$
declare
  org uuid;
  survey public.organization_surveys%rowtype;
  result jsonb;
  current_signature text;
  released private.organization_survey_worksite_releases%rowtype;
  floor_size integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  org := private.engagement_selected_organization();
  if auth.uid() is null or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  select * into survey from public.organization_surveys where id=p_survey_id and organization_id=org;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  -- REQ-UNIONGROUND-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104: never
  -- below 25 or the organization floor, whatever the survey's own floor.
  floor_size := greatest(25, coalesce(private.organization_limit(org, 'limits.analytics.anonymity_floor'), 25), survey.privacy_min_responses);
  -- REQ-UNIONGROUND-BARGAINING-SURVEY-20261012: no worksite split of a
  -- bargaining survey; its totals come only from get_bargaining_survey_results.
  if exists (
    select 1 from public.organization_survey_questions question
    where question.survey_id = survey.id
      and pg_catalog.starts_with(question.section_key, 'bargaining-v1:')
  ) then
    raise exception 'a bargaining survey reports totals only' using errcode = '42501';
  end if;
  -- Serialize the first publication and comparisons for this survey. The
  -- digest and aggregates below share one statement snapshot, even if another
  -- transaction changes a profile, membership or answer during this request.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('worksite-release:' || survey.id::text, 0));
  select * into released from private.organization_survey_worksite_releases where survey_id=survey.id;
  if released.invalidated then
    return pg_catalog.jsonb_build_object('privacyMinResponses',floor_size,
      'withheld',true,'releaseChanged',true,'groups','[]'::jsonb);
  end if;
  with sessions as materialized (
    select s.id,
      case when d.details_visibility='admins' then nullif(pg_catalog.btrim(d.worksite), '') end as site
    from public.organization_survey_sessions s
    left join public.member_profile_details d on d.user_id=s.respondent_user_id
      and exists (select 1 from public.organization_memberships m
        where m.user_id=s.respondent_user_id and m.organization_id=org and m.status='active')
      and exists (select 1 from public.member_chapter_memberships m
        join public.chapters c on c.id=m.chapter_id and c.organization_id=org
        where m.user_id=s.respondent_user_id and m.status='active')
    where s.organization_id=org and s.survey_id=survey.id and s.status='submitted'
  ), groups as materialized (
    select site, pg_catalog.count(*)::integer as n from sessions group by site
  ), hidden as (
    select * from groups where site is null or n < floor_size
  ), visible as materialized (
    select * from groups g where g.site is not null and g.n >= floor_size
      and (not exists (select 1 from hidden)
        or g.site <> (select g2.site from groups g2 where g2.site is not null
          and g2.n >= floor_size order by g2.n, g2.site limit 1))
  ), cells as materialized (
    select q.id as question_id, s.site, a.value, pg_catalog.count(*)::integer as n
    from sessions s
    join public.organization_survey_answers a on a.session_id=s.id and a.organization_id=org
    join public.organization_survey_questions q on q.id=a.question_id
      and q.survey_id=survey.id and q.organization_id=org
    where q.question_type in ('radio','dropdown','yes_no','scale','rating')
    group by q.id, s.site, a.value
  ), unsafe as (
    select distinct c.question_id from cells c join groups g on g.site is not distinct from c.site
      where c.n < floor_size
        or (g.n-c.n > 0 and g.n-c.n < floor_size)
    union
    select q.id from public.organization_survey_questions q cross join groups g
      where q.survey_id=survey.id and q.organization_id=org
        and g.n - coalesce((select sum(c.n) from cells c where c.question_id=q.id
          and c.site is not distinct from g.site),0) between 1 and floor_size-1
    union
    -- The largest cell has the smallest complement. If it is nonzero and
    -- small, hide the question everywhere, including sites with zero cells.
    select c.question_id from cells c group by c.question_id, c.value
      having sum(c.n)-max(c.n) between 1 and floor_size-1
  )
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'minimum',floor_size,
      'sessions',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(s.id,s.site) order by s.id) from sessions s),
      'answers',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(a.session_id,a.question_id,a.value) order by a.session_id,a.question_id)
        from public.organization_survey_answers a join sessions s on s.id=a.session_id
        where a.organization_id=org),
      'questions',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(q.id,q.question_type,q.label,q.sort_index) order by q.id)
        from public.organization_survey_questions q where q.survey_id=survey.id and q.organization_id=org)
    )::text, 'UTF8')), 'hex'), pg_catalog.jsonb_build_object(
    'privacyMinResponses',floor_size,
    'withheld',exists(select 1 from groups g where not exists(select 1 from visible v where v.site=g.site)),
    'groups',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'worksite',v.site,'responseCount',v.n,
      'questions',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id',q.id,'label',q.label,
        'available',not exists(select 1 from unsafe u where u.question_id=q.id),
        'distribution',case when exists(select 1 from unsafe u where u.question_id=q.id) then '[]'::jsonb
          else coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('value',private.organization_survey_answer_display(q.options, c.value),'count',c.n) order by c.value)
            from cells c where c.question_id=q.id and c.site=v.site),'[]'::jsonb) end
      ) order by q.sort_index) from public.organization_survey_questions q
        where q.survey_id=survey.id and q.organization_id=org
          and q.question_type in ('radio','dropdown','yes_no','scale','rating')),'[]'::jsonb)
    ) order by v.site) from visible v),'[]'::jsonb)
  ) into current_signature, result;
  if released.signature is not null and released.signature <> current_signature then
    update private.organization_survey_worksite_releases set invalidated=true where survey_id=survey.id;
    return pg_catalog.jsonb_build_object('privacyMinResponses',floor_size,
      'withheld',true,'releaseChanged',true,'groups','[]'::jsonb);
  end if;
  -- An entirely suppressed response publishes no cohort counts. It must not
  -- prevent the first useful report after enough responses arrive.
  if released.signature is null and pg_catalog.jsonb_array_length(result->'groups') > 0 then
    insert into private.organization_survey_worksite_releases(survey_id,signature)
      values(survey.id,current_signature);
  end if;
  return result;
end;
$function$;

notify pgrst, 'reload schema';

commit;

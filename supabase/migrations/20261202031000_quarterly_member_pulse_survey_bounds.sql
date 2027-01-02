-- REQ-UNIONGROUND-QUARTERLY-MEMBER-PULSE-84-QUESTIONS-20261201 (#11309).
-- The existing draft/publish RPCs share this validator. Allow the built-in
-- template and the full configured workplace lists (up to 50) on dropdowns.
-- Keep the existing graph entry lock, private grants and branch resolution.

begin;

do $predecessor$
begin
  -- 20260907151000 wraps this validator before any graph write. Refuse
  -- to replace a body other than the reviewed, graph-locked predecessor.
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.mi1_w2_replace_survey_questions(uuid,uuid,jsonb)'))
      is distinct from '13c758938e616f3c43e1316e208fa586' then
    raise exception 'unreviewed predecessor: private.mi1_w2_replace_survey_questions' using errcode = '55000';
  end if;
end;
$predecessor$;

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
      normalized_options := normalized_options || pg_catalog.jsonb_build_array(option_value);
    end loop;

    insert into public.organization_survey_questions (
      organization_id, survey_id, sort_index, client_key, question_type, label,
      required, options, section_key, section_title,
      branch_value, scale_min_label, scale_max_label, max_selections
    ) values (
      p_org, p_survey, idx, current_client_key, question_type, label,
      coalesce((item ->> 'required')::boolean, false), normalized_options,
      coalesce(nullif(pg_catalog.btrim(item ->> 'sectionKey'), ''), 'section-1'),
      nullif(pg_catalog.btrim(item ->> 'sectionTitle'), ''),
      nullif(pg_catalog.btrim(item ->> 'branchValue'), ''),
      nullif(pg_catalog.btrim(item ->> 'scaleMinLabel'), ''),
      nullif(pg_catalog.btrim(item ->> 'scaleMaxLabel'), ''),
      max_selections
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

revoke all on function private.mi1_w2_replace_survey_questions(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;

commit;

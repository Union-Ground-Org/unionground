-- BUG-UNIONGROUND-STEWARD-CASE-NOTE-SENT-AGAIN-IS-STORED-TWICE-20261224 (#16004):
-- a Steward's case note sent again after its answer was lost was stored twice.
-- The same holds for the Grievance coordinator's two notes (#16240): the plain
-- one, also written to several cases, and the one that mentions colleagues.
--
-- steward_add_case_note, coordinator_add_case_note and casework_add_case_note
-- each get a second form that takes a key the website makes once per note. The
-- same key and the same note answer with the first note: nothing is stored,
-- recorded, journalled or told to a colleague again. The same key with other
-- words, another day, other mentions, another case or from another person is
-- refused. Access is checked before the key is looked up, and the case row makes
-- two sends at once wait for each other.
--
-- Website and app builds in use keep calling the forms without a key. Two of
-- them save the same note once within 10 seconds (#15766). With a key the key
-- decides, so those two call the private *_once body: through the public form a
-- second note with the same words would get the first one's answer.
-- casework_add_case_note has no such body and is called as it is.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

alter table public.member_case_updates add column save_operation_id uuid;
-- An undone note gives its key back: sending it again then means it.
create unique index member_case_updates_save_operation_uidx
  on public.member_case_updates (save_operation_id)
  where save_operation_id is not null and learning_undone_at is null;
comment on column public.member_case_updates.save_operation_id is
  '#16004: the key the writer''s page made for this note, so that sending it again returns this row. Null for older builds and for other ways to write a note.';

-- The note already saved under a key, or no row (id null). Callers check first
-- that the person may write to the case, and hold its row.
create function private.case_note_under_key(p_case_id uuid, p_body text, p_mention_ids uuid[], p_operation_id uuid)
returns public.member_case_updates
language plpgsql
stable
set search_path = ''
as $function$
declare
  first_note public.member_case_updates%rowtype;
begin
  if p_operation_id is null then
    raise exception 'a note key is required' using errcode = '22023';
  end if;
  select u.* into first_note
    from public.member_case_updates as u
   where u.save_operation_id = p_operation_id and u.learning_undone_at is null;
  if found and (first_note.case_id is distinct from p_case_id
     or first_note.author_user_id is distinct from (select auth.uid())
     or first_note.body is distinct from pg_catalog.btrim(p_body)
     or first_note.mentioned_user_ids is distinct from p_mention_ids) then
    raise exception 'note retry does not match the original note' using errcode = '22023';
  end if;
  return first_note;
end;
$function$;
revoke all on function private.case_note_under_key(uuid, text, uuid[], uuid) from public, anon, authenticated, service_role;

-- Stores the key on the note that was just saved, and hands its answer on.
create function private.keep_case_note_key(p_saved jsonb, p_operation_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  update public.member_case_updates as u set save_operation_id = p_operation_id
   where u.id = (p_saved ->> 'id')::uuid;
  return p_saved;
end;
$function$;
revoke all on function private.keep_case_note_key(jsonb, uuid) from public, anon, authenticated, service_role;

create function public.steward_add_case_note(p_case_id uuid, p_body text, p_occurred_on date, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  first_note public.member_case_updates%rowtype;
begin
  perform private.lock_case_graph(array[caller], array[p_case_id]);
  if caller is null or not private.mfa_satisfied()
     or not public.member_has_role(array['steward']) then
    raise exception 'steward role and MFA required' using errcode = '42501';
  end if;
  perform 1 from public.member_cases as c
   where c.id = p_case_id and c.steward_user_id = caller
     for update;
  if not found or not private.casework_staff_can_access(p_case_id) then
    raise exception 'case not found or not yours' using errcode = '42501';
  end if;

  first_note := private.case_note_under_key(p_case_id, p_body, '{}'::uuid[], p_operation_id);
  if first_note.id is not null then
    if first_note.occurred_on is distinct from coalesce(p_occurred_on, first_note.occurred_on) then
      raise exception 'note retry does not match the original note' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object(
      'id', first_note.id, 'caseId', first_note.case_id, 'body', first_note.body,
      'occurredOn', first_note.occurred_on, 'createdAt', first_note.created_at);
  end if;

  return private.keep_case_note_key(private.steward_add_case_note_once(p_case_id, p_body, p_occurred_on), p_operation_id);
end;
end;
$function$;
revoke all on function public.steward_add_case_note(uuid, text, date, uuid) from public, anon, authenticated, service_role;
grant execute on function public.steward_add_case_note(uuid, text, date, uuid) to authenticated;
comment on function public.steward_add_case_note(uuid, text, date, uuid) is
  '#16004: the same key and note answers with the first one and stores nothing again; the same key with anything else is refused (22023).';

create function public.coordinator_add_case_note(p_case_id uuid, p_body text, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  first_note public.member_case_updates%rowtype;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[p_case_id]);
  perform private.coordinator_case_for_update(p_case_id);
  first_note := private.case_note_under_key(p_case_id, p_body, '{}'::uuid[], p_operation_id);
  if first_note.id is not null then
    return pg_catalog.jsonb_build_object(
      'id', first_note.id, 'caseId', first_note.case_id, 'body', first_note.body,
      'createdAt', first_note.created_at);
  end if;

  return private.keep_case_note_key(private.coordinator_add_case_note_once(p_case_id, p_body), p_operation_id);
end;
end;
$function$;
revoke all on function public.coordinator_add_case_note(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.coordinator_add_case_note(uuid, text, uuid) to authenticated;
comment on function public.coordinator_add_case_note(uuid, text, uuid) is
  '#16240: the same key and note answers with the first one and stores nothing again; the same key with anything else is refused (22023).';

create function public.casework_add_case_note(p_case_id uuid, p_body text, p_mention_ids uuid[], p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  first_note public.member_case_updates%rowtype;
  mentions uuid[];
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[p_case_id]);
  perform private.coordinator_case_for_update(p_case_id);
  -- As the form without a key stores them: each once, in order, never the writer.
  select coalesce(pg_catalog.array_agg(distinct m.id), '{}'::uuid[]) into mentions
    from pg_catalog.unnest(p_mention_ids) as m(id)
   where m.id is not null and m.id <> (select auth.uid());
  first_note := private.case_note_under_key(p_case_id, p_body, mentions, p_operation_id);
  if first_note.id is not null then
    return pg_catalog.jsonb_build_object(
      'id', first_note.id, 'caseId', first_note.case_id, 'body', first_note.body,
      'mentionedUserIds', pg_catalog.to_jsonb(first_note.mentioned_user_ids), 'createdAt', first_note.created_at);
  end if;

  return private.keep_case_note_key(public.casework_add_case_note(p_case_id, p_body, p_mention_ids), p_operation_id);
end;
end;
$function$;
revoke all on function public.casework_add_case_note(uuid, text, uuid[], uuid) from public, anon, authenticated, service_role;
grant execute on function public.casework_add_case_note(uuid, text, uuid[], uuid) to authenticated;
comment on function public.casework_add_case_note(uuid, text, uuid[], uuid) is
  '#16240: the same key, note and mentions answer with the first one, store nothing and tell nobody again; the same key with anything else is refused (22023).';

notify pgrst, 'reload schema';
commit;

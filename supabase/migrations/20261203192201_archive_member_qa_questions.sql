-- #11120: an author can take a question out of the chapter forum and bring it back.
-- The existing deleted_at flag keeps every active projection (including search,
-- queues and older clients) closed. Only a new author archive sets archived_at.
-- Previously removed rows and staff moderation never gain a restore path.

begin;

alter table public.member_qa_questions
  add column archived_at timestamptz,
  add constraint member_qa_questions_archive_is_hidden
    check (archived_at is null or (deleted_at is not null and archived_at = deleted_at));

create index member_qa_questions_author_archive_idx
  on public.member_qa_questions (organization_id, chapter_id, author_user_id, archived_at desc, id desc)
  where archived_at is not null;

create function public.set_member_qa_question_archived(p_question_id uuid, p_archived boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

  declare
    caller uuid := (select auth.uid());
    org uuid := private.mi1_require_selected_organization();
    chapter text := private.current_member_chapter();
    question public.member_qa_questions%rowtype;
    archive_stamp timestamptz;
  begin
    if not private.mfa_satisfied() then
      raise exception 'mfa required' using errcode = '42501';
    end if;
    if p_archived is null then
      raise exception 'archive state is required' using errcode = '22023';
    end if;

    -- Authorization predicates apply before PostgreSQL takes a row lock.
    select q.* into question
    from public.member_qa_questions q
    where q.id = p_question_id and q.author_user_id = caller
      and q.organization_id = org and q.chapter_id = chapter
      and private.mi1_qa_can_see(q.organization_id, q.chapter_id)
      and exists (
        select 1 from public.member_chapter_memberships m
        where m.user_id = caller and m.chapter_id = chapter and m.status = 'active'
      )
      and (q.deleted_at is null or q.archived_at is not null)
    for update;
    if not found then
      raise exception 'not found' using errcode = 'P0002';
    end if;

    if (question.archived_at is not null) is distinct from p_archived then
      archive_stamp := case when p_archived then pg_catalog.clock_timestamp() end;
      update public.member_qa_questions
      set archived_at = archive_stamp, deleted_at = archive_stamp, updated_at = pg_catalog.clock_timestamp()
      where id = question.id;
      perform private.mi1_write_tenant_audit(
        org, 'qa_edited',
        pg_catalog.jsonb_build_object(
          'organizationId', org, 'chapterId', chapter, 'questionId', question.id, 'kind', 'question',
          'action', case when p_archived then 'archive' else 'restore' end
        )
      );
    end if;

    return pg_catalog.jsonb_build_object('id', question.id, 'archived', p_archived);
  end;
end;
$function$;

create function public.list_my_archived_member_qa_questions(
  p_before timestamptz default null,
  p_before_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.mi1_require_selected_organization();
  chapter text := private.current_member_chapter();
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid archive cursor' using errcode = '22023';
  end if;

  return (
    with candidates as materialized (
      select q.id, q.title, q.archived_at
      from public.member_qa_questions q
      where q.author_user_id = caller and q.organization_id = org and q.chapter_id = chapter
        and private.mi1_qa_can_see(q.organization_id, q.chapter_id)
        and exists (
          select 1 from public.member_chapter_memberships m
          where m.user_id = caller and m.chapter_id = chapter and m.status = 'active'
        )
        and q.archived_at is not null
        and (p_before is null or (q.archived_at, q.id) < (p_before, p_before_id))
      order by q.archived_at desc, q.id desc limit 51
    ), page as (
      select id, title, archived_at from candidates
      order by archived_at desc, id desc limit 50
    )
    select pg_catalog.jsonb_build_object(
      'questions', (select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('id', id, 'title', title)
        order by archived_at desc, id desc
      ), '[]'::jsonb) from page),
      'nextCursor', case when (select pg_catalog.count(*) from candidates) > 50 then (
        select pg_catalog.jsonb_build_object('before', archived_at, 'id', id)
        from page order by archived_at, id limit 1
      ) end
    )
  );
end;
$function$;

revoke all on function public.set_member_qa_question_archived(uuid, boolean)
  from public, anon, authenticated, service_role;
revoke all on function public.list_my_archived_member_qa_questions(timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.set_member_qa_question_archived(uuid, boolean) to authenticated;
grant execute on function public.list_my_archived_member_qa_questions(timestamptz, uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.delete_member_qa_question(p_question_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_require_selected_organization();
  question public.member_qa_questions%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  select * into question from public.member_qa_questions where id = p_question_id and (deleted_at is null or archived_at is not null);
  if not found or question.organization_id is distinct from org
     or not private.mi1_qa_can_see(question.organization_id, question.chapter_id) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  -- Preserve the old receipt shape for callers that still use this RPC.
  if question.author_user_id = (select auth.uid()) then
    perform public.set_member_qa_question_archived(p_question_id, true);
    return pg_catalog.jsonb_build_object('deleted', true, 'id', question.id);
  end if;
  if question.archived_at is not null then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if not private.mi1_qa_is_officer(question.organization_id, question.chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  update public.member_qa_questions set deleted_at = pg_catalog.now(), updated_at = pg_catalog.now() where id = question.id;
  perform private.mi1_write_tenant_audit(org, 'qa_deleted', pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', question.chapter_id, 'questionId', question.id, 'kind', 'question'
  ));
  return pg_catalog.jsonb_build_object('deleted', true, 'id', question.id);
end;
end;
$function$;

-- Reply writers look up their parent by id without the normal question visibility
-- flag. Block writes to an author's archive while preserving the older moderation
-- behaviour for already-removed material.
CREATE OR REPLACE FUNCTION public.edit_member_qa_reply(p_reply_id uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_require_selected_organization();
  reply public.member_qa_replies%rowtype;
  question public.member_qa_questions%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  select * into reply from public.member_qa_replies where id = p_reply_id and deleted_at is null;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  select * into question from public.member_qa_questions where id = reply.question_id;
  if question.archived_at is not null or question.organization_id is distinct from org
     or not private.mi1_qa_can_see(question.organization_id, question.chapter_id) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if reply.author_user_id is distinct from (select auth.uid())
     and not private.mi1_qa_is_officer(question.organization_id, question.chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  update public.member_qa_replies
  set body = pg_catalog.btrim(p_body), updated_at = pg_catalog.now()
  where id = reply.id;
  perform private.mi1_write_tenant_audit(org, 'qa_edited', pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', question.chapter_id,
    'questionId', question.id, 'replyId', reply.id, 'kind', 'reply'
  ));
  return private.mi1_qa_project_question(question.id, (select auth.uid()));
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.delete_member_qa_reply(p_reply_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_require_selected_organization();
  reply public.member_qa_replies%rowtype;
  question public.member_qa_questions%rowtype;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  select * into reply from public.member_qa_replies where id = p_reply_id and deleted_at is null;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  select * into question from public.member_qa_questions where id = reply.question_id;
  if question.archived_at is not null or question.organization_id is distinct from org
     or not private.mi1_qa_can_see(question.organization_id, question.chapter_id) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if reply.author_user_id is distinct from (select auth.uid())
     and not private.mi1_qa_is_officer(question.organization_id, question.chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  update public.member_qa_replies
  set deleted_at = pg_catalog.now(), accepted = false
  where id = reply.id;
  update public.member_qa_questions
  set accepted_reply_id = case when accepted_reply_id is not distinct from reply.id then null else accepted_reply_id end,
      status = case
        when accepted_reply_id is distinct from reply.id and status = 'accepted' then 'accepted'
        when exists (
          select 1 from public.member_qa_replies r
          where r.question_id = question.id and r.deleted_at is null and r.kind = 'official'
        ) then 'replied' else 'open' end,
      updated_at = pg_catalog.now()
  where id = question.id;
  perform private.mi1_write_tenant_audit(org, 'qa_deleted', pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', question.chapter_id,
    'questionId', question.id, 'replyId', reply.id, 'kind', 'reply'
  ));
  return private.mi1_qa_project_question(question.id, (select auth.uid()));
end;
end;
$function$;

notify pgrst, 'reload schema';

commit;

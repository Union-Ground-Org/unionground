-- #12411 (Q&A replies line): an author can take their own reply out of a
-- question and bring it back. As with questions (20261203192201), the existing
-- deleted_at flag keeps every active projection, count, vote and search closed;
-- only an author's archive sets archived_at. Replies removed by a moderator, or
-- deleted before this change, never gain a restore path. A restore checks the
-- author's authority again (an official reply needs the officer role; a
-- follow-up needs the question's author with an active chapter membership) and
-- never accepts, unaccepts, reopens, publishes or notifies anything: it only
-- brings the row back and re-derives the question's open or replied status.

begin;

alter table public.member_qa_replies
  add column archived_at timestamptz,
  add constraint member_qa_replies_archive_is_hidden
    check (archived_at is null or (deleted_at is not null and archived_at = deleted_at));

create index member_qa_replies_author_archive_idx
  on public.member_qa_replies (organization_id, author_user_id, archived_at desc, id desc)
  where archived_at is not null;

create function public.set_member_qa_reply_archived(p_reply_id uuid, p_archived boolean)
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
    reply public.member_qa_replies%rowtype;
    question public.member_qa_questions%rowtype;
    archive_stamp timestamptz;
  begin
    if not private.mfa_satisfied() then
      raise exception 'mfa required' using errcode = '42501';
    end if;
    if p_archived is null then
      raise exception 'archive state is required' using errcode = '22023';
    end if;

    -- Authorization predicates apply before PostgreSQL takes a row lock. Only
    -- the reply's own author, on a live question they can still see (their
    -- selected chapter, or a chapter where they are an officer, the same
    -- visibility every Q&A read uses), and only a live reply or one this
    -- author archived. The question is locked before the reply, the order
    -- every other Q&A writer uses (accepting an answer locks the question and
    -- then updates its replies), so two writers on one question cannot
    -- deadlock.
    select q.* into question
    from public.member_qa_questions q
    where q.id = (
        select r.question_id from public.member_qa_replies r
        where r.id = p_reply_id and r.author_user_id = caller and r.organization_id = org
      )
      and q.organization_id = org and q.deleted_at is null
      and private.mi1_qa_can_see(q.organization_id, q.chapter_id)
    for update;
    if found then
      select r.* into reply
      from public.member_qa_replies r
      where r.id = p_reply_id and r.question_id = question.id and r.author_user_id = caller
        and r.organization_id = org
        and (r.deleted_at is null or r.archived_at is not null)
      for update;
    end if;
    if question.id is null or reply.id is null then
      raise exception 'not found' using errcode = 'P0002';
    end if;

    -- Restoring republishes the reply under its kind, so the author must still
    -- hold the authority that kind needs. Archiving never needs it. The refusal
    -- has its own message so a client keeps the row and says why, apart from a
    -- session-level "not authorized".
    if not p_archived and reply.archived_at is not null and not (
      case reply.kind
        when 'official' then private.mi1_qa_is_officer(question.organization_id, question.chapter_id)
        else question.author_user_id = caller and exists (
          select 1 from public.member_chapter_memberships m
          where m.user_id = caller and m.chapter_id = question.chapter_id and m.status = 'active'
        )
      end
    ) then
      raise exception 'reply restore not authorized' using errcode = '42501';
    end if;

    if (reply.archived_at is not null) is distinct from p_archived then
      archive_stamp := case when p_archived then pg_catalog.clock_timestamp() end;
      update public.member_qa_replies
      set archived_at = archive_stamp, deleted_at = archive_stamp,
          accepted = case when p_archived then false else accepted end,
          updated_at = pg_catalog.now()
      where id = reply.id;
      -- The same derived status the delete path keeps: an accepted answer stays
      -- accepted unless it was this reply; otherwise replied while any official
      -- reply is live, else open. A restore never accepts or reopens.
      update public.member_qa_questions
      set accepted_reply_id = case
            when p_archived and accepted_reply_id is not distinct from reply.id then null
            else accepted_reply_id end,
          status = case
            when status = 'accepted' and not (p_archived and accepted_reply_id is not distinct from reply.id) then 'accepted'
            when exists (
              select 1 from public.member_qa_replies r
              where r.question_id = question.id and r.deleted_at is null and r.kind = 'official'
            ) then 'replied' else 'open' end,
          -- now(), as the delete path: a question's version is the same for
          -- every write of one transaction.
          updated_at = pg_catalog.now()
      where id = question.id;
      perform private.mi1_write_tenant_audit(
        org, 'qa_edited',
        pg_catalog.jsonb_build_object(
          'organizationId', org, 'chapterId', question.chapter_id, 'questionId', question.id,
          'replyId', reply.id, 'kind', 'reply',
          'action', case when p_archived then 'archive' else 'restore' end
        )
      );
    end if;

    return pg_catalog.jsonb_build_object('id', reply.id, 'archived', p_archived);
  end;
end;
$function$;

create function public.list_my_archived_member_qa_replies(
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
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid archive cursor' using errcode = '22023';
  end if;

  -- Only replies whose question is still live and visible to the caller (the
  -- same chapter visibility as every Q&A read): a reply under a question that
  -- is gone has nowhere to return to, and reappears here when its question is
  -- restored.
  return (
    with candidates as materialized (
      select r.id, r.question_id, r.kind, r.body, r.archived_at, q.title
      from public.member_qa_replies r
      join public.member_qa_questions q on q.id = r.question_id
      where r.author_user_id = caller and r.organization_id = org
        and q.organization_id = org
        and q.deleted_at is null
        and private.mi1_qa_can_see(q.organization_id, q.chapter_id)
        and r.archived_at is not null
        and (p_before is null or (r.archived_at, r.id) < (p_before, p_before_id))
      order by r.archived_at desc, r.id desc limit 51
    ), page as (
      select id, question_id, kind, body, archived_at, title from candidates
      order by archived_at desc, id desc limit 50
    )
    select pg_catalog.jsonb_build_object(
      'replies', (select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', id, 'questionId', question_id, 'questionTitle', title, 'kind', kind,
          'excerpt', pg_catalog.left(body, 280)
        )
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

revoke all on function public.set_member_qa_reply_archived(uuid, boolean)
  from public, anon, authenticated, service_role;
revoke all on function public.list_my_archived_member_qa_replies(timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.set_member_qa_reply_archived(uuid, boolean) to authenticated;
grant execute on function public.list_my_archived_member_qa_replies(timestamptz, uuid) to authenticated;

-- The legacy delete endpoint archives the caller's own reply and keeps its
-- receipt (the question's projection). A moderator removing another author's
-- reply is unchanged and stays final.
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
  -- A question that is archived or was removed has no reply to remove; the
  -- author's archive below refuses it the same way.
  if question.deleted_at is not null or question.organization_id is distinct from org
     or not private.mi1_qa_can_see(question.organization_id, question.chapter_id) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if reply.author_user_id = (select auth.uid()) then
    perform public.set_member_qa_reply_archived(p_reply_id, true);
    return private.mi1_qa_project_question(question.id, (select auth.uid()));
  end if;
  if not private.mi1_qa_is_officer(question.organization_id, question.chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- The question row first, then the reply: the order the archive path and
  -- the other Q&A writers take, so a removal and an archive cannot deadlock.
  perform 1 from public.member_qa_questions where id = question.id for update;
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

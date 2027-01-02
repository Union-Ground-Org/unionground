-- #13844. Officer removal with a written reason; migration position assigned by the maintainers.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.member_qa_questions
  add column removed_at timestamptz,
  add column removed_by uuid references auth.users(id) on delete set null,
  add column removal_reason text,
  add constraint member_qa_questions_removal_consistent check (
    (removed_at is null and removed_by is null and removal_reason is null)
    or (removed_at is not null and deleted_at is not null and archived_at is null
      and removal_reason is not null and pg_catalog.char_length(pg_catalog.btrim(removal_reason)) between 1 and 1000));
alter table public.member_qa_replies
  add column removed_at timestamptz,
  add column removed_by uuid references auth.users(id) on delete set null,
  add column removal_reason text,
  add constraint member_qa_replies_removal_consistent check (
    (removed_at is null and removed_by is null and removal_reason is null)
    or (removed_at is not null and deleted_at is not null and archived_at is null
      and removal_reason is not null and pg_catalog.char_length(pg_catalog.btrim(removal_reason)) between 1 and 1000));

-- A 1,000-character Unicode reason can use 4,000 UTF-8 bytes, plus its
-- bounded identifier envelope. Other audit events keep their existing cap.
alter table public.organization_audit_events
  drop constraint organization_audit_events_metadata_bounded,
  add constraint organization_audit_events_metadata_bounded check (
    pg_catalog.octet_length(metadata::text) <= case when event_type = 'qa_deleted' then 8192 else 2048 end
  );

-- Moderation attribution is retained with the post; it is not portable
-- content owned by the moderator. Account deletion clears the actor FK and
-- keeps the author's removal notice. Lock both identities before row writes.
drop trigger z99_case_graph_keys on public.member_qa_questions;
create trigger z99_case_graph_keys before insert or update or delete on public.member_qa_questions
for each row execute function private.lock_case_graph_row_keys('{author_user_id},{removed_by}', '');
drop trigger z99_case_graph_keys on public.member_qa_replies;
create trigger z99_case_graph_keys before insert or update or delete on public.member_qa_replies
for each row execute function private.lock_case_graph_row_keys('{author_user_id},{removed_by}', '');

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition,
   export_disposition, export_projection, export_inventory_basis,
   exclusion_reason, note, reviewed_at)
values
  ('public', 'member_qa_questions', 'removed_by', 'not_applicable',
   'excluded_with_reason', null, 'auth_user_fk',
   'Moderator attribution on a shared chapter post is not caller-owned portable content; the author receives only the removal notice and reason.',
   'Removal attribution uses ON DELETE SET NULL so the notice survives the moderator account.', date '2026-12-10'),
  ('public', 'member_qa_replies', 'removed_by', 'not_applicable',
   'excluded_with_reason', null, 'auth_user_fk',
   'Moderator attribution on a shared chapter post is not caller-owned portable content; the author receives only the removal notice and reason.',
   'Removal attribution uses ON DELETE SET NULL so the notice survives the moderator account.', date '2026-12-10');

update private.account_lifecycle_trigger_review review
set definition_hash = surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where surface.kind = review.kind and surface.schema_name = review.schema_name
  and surface.table_name = review.table_name and surface.object_name = review.object_name
  and review.kind = 'trigger' and review.schema_name = 'public'
  and review.table_name in ('member_qa_questions', 'member_qa_replies')
  and review.object_name = 'z99_case_graph_keys';

do $assert_qa_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues())
    or exists (select 1 from private.account_lifecycle_unmanaged_export_fks()) then
    raise exception 'Q&A removal account lifecycle inventory is incomplete';
  end if;
end;
$assert_qa_lifecycle$;

create function private.mi1_qa_removal_reason(p_reason text)
returns text language plpgsql immutable set search_path = '' as $function$
declare reason text := pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(p_reason, ''), '\s+', ' ', 'g'));
begin
  if reason = '' or pg_catalog.char_length(reason) > 1000
    or reason ~ '[[:cntrl:]]'
    or reason ~ ('[' || pg_catalog.chr(173) || pg_catalog.chr(1564) || pg_catalog.chr(6158)
      || pg_catalog.chr(8203) || '-' || pg_catalog.chr(8207)
      || pg_catalog.chr(8234) || '-' || pg_catalog.chr(8238)
      || pg_catalog.chr(8288) || '-' || pg_catalog.chr(8303) || pg_catalog.chr(65279) || ']') then
    raise exception 'a written removal reason of up to 1000 characters is required' using errcode = '22023';
  end if;
  return reason;
end;
$function$;
revoke all on function private.mi1_qa_removal_reason(text) from public, anon, authenticated, service_role;

-- Author-only tombstones never carry the removed title, body or replies.
create or replace function private.mi1_qa_project_question(p_question_id uuid, p_actor uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select case when q.removed_at is not null then pg_catalog.jsonb_build_object(
    'id', q.id, 'organizationId', q.organization_id, 'chapterId', q.chapter_id,
    'title', '', 'body', '', 'status', 'removed', 'authoredByMe', true,
    'createdAt', q.created_at, 'updatedAt', q.updated_at, 'deletedAt', q.deleted_at,
    'removedAt', q.removed_at, 'removalReason', q.removal_reason, 'replies', '[]'::jsonb)
  else pg_catalog.jsonb_build_object(
    'id', q.id,
    'organizationId', q.organization_id,
    'chapterId', q.chapter_id,
    'title', q.title,
    'body', q.body,
    'status', q.status,
    'authoredByMe', q.author_user_id = p_actor,
    'acceptedReplyId', q.accepted_reply_id,
    'upvoteCount', q.upvote_count,
    'votedByMe', exists (
      select 1 from public.member_qa_votes v
      where v.question_id = q.id and v.user_id = p_actor
    ),
    'authorDisplayName', private.mi1_qa_display_name(q.author_user_id),
    'createdAt', q.created_at,
    'updatedAt', q.updated_at,
    'deletedAt', q.deleted_at,
    'replyCount', (
      select pg_catalog.count(*) from public.member_qa_replies r
      where r.question_id = q.id and r.deleted_at is null
    ),
    'officialReplyCount', (
      select pg_catalog.count(*) from public.member_qa_replies r
      where r.question_id = q.id and r.deleted_at is null and r.kind = 'official'
    ),
    'replies', coalesce((
      select pg_catalog.jsonb_agg(case when r.removed_at is not null then pg_catalog.jsonb_build_object(
        'id', r.id, 'questionId', r.question_id, 'kind', r.kind, 'body', '',
        'authoredByMe', true, 'createdAt', r.created_at, 'deletedAt', r.deleted_at,
        'removedAt', r.removed_at, 'removalReason', r.removal_reason)
      else pg_catalog.jsonb_build_object(
        'id', r.id,
        'questionId', r.question_id,
        'kind', r.kind,
        'body', r.body,
        'authoredByMe', r.author_user_id = p_actor,
        'accepted', r.accepted,
        'upvoteCount', r.upvote_count,
        'votedByMe', exists (
          select 1 from public.member_qa_votes v
          where v.reply_id = r.id and v.user_id = p_actor
        ),
        'authorDisplayName', private.mi1_qa_display_name(r.author_user_id),
        'createdAt', r.created_at,
        'updatedAt', r.updated_at,
        'deletedAt', r.deleted_at
      ) end order by r.created_at, r.id)
      from (
        (select limited.* from public.member_qa_replies limited
          where limited.question_id = q.id and limited.deleted_at is null
          order by limited.created_at, limited.id limit 100)
        union all
        (select notice.* from public.member_qa_replies notice
          where notice.question_id = q.id and notice.removed_at is not null and notice.author_user_id = p_actor
          order by notice.removed_at desc, notice.id desc limit 100)
      ) r
    ), '[]'::jsonb)
  ) end
  from public.member_qa_questions q
  where q.id = p_question_id
    and (q.deleted_at is null or (q.removed_at is not null and q.author_user_id = p_actor))
$function$;

revoke all on function private.mi1_qa_project_question(uuid, uuid)
  from public, anon, authenticated, service_role;


create or replace function public.get_member_qa_question(p_question_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare org uuid := private.mi1_require_selected_organization(); question public.member_qa_questions%rowtype;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  select * into question from public.member_qa_questions where id = p_question_id;
  if not found or question.organization_id is distinct from org
    or not private.mi1_qa_can_see(question.organization_id, question.chapter_id)
    or (question.deleted_at is not null and not (question.removed_at is not null and question.author_user_id is not distinct from (select auth.uid()))) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  return private.mi1_qa_project_question(question.id, (select auth.uid()));
end;
$function$;

create or replace function public.list_member_qa_questions(p_query text, p_status text, p_sort text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  org uuid := private.mi1_require_selected_organization();
  chapter text := private.current_member_chapter();
  wanted_status text := nullif(p_status, '');
  wanted_sort text := coalesce(nullif(p_sort, ''), 'newest');
  needle text := nullif(pg_catalog.btrim(coalesce(p_query, '')), '');
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if wanted_status is not null and wanted_status not in ('open', 'replied', 'accepted') then raise exception 'invalid status' using errcode = '22023'; end if;
  if wanted_sort not in ('newest', 'votes', 'unanswered') then raise exception 'invalid sort' using errcode = '22023'; end if;
  if needle is not null and pg_catalog.char_length(needle) > 120 then raise exception 'search is too long' using errcode = '22023'; end if;
  return coalesce((
    select pg_catalog.jsonb_agg(private.mi1_qa_project_question(q.id, (select auth.uid())) order by
      q.is_notice desc,
      case when q.is_notice then q.notice_order end desc,
      case when wanted_sort = 'votes' then q.upvote_count else 0 end desc,
      case when wanted_sort = 'unanswered' and q.status = 'open' then 0 else 1 end,
      q.created_at desc, q.id desc)
    from (
      (select candidate.id, candidate.upvote_count, candidate.status, candidate.created_at,
        false as is_notice, null::timestamptz as notice_order
      from public.member_qa_questions candidate
      where candidate.organization_id = org and candidate.chapter_id = chapter and candidate.deleted_at is null
        and (wanted_status is null or candidate.status = wanted_status)
        and (needle is null or (
          pg_catalog.strpos(pg_catalog.lower(candidate.title), pg_catalog.lower(needle)) > 0
          or pg_catalog.strpos(pg_catalog.lower(candidate.body), pg_catalog.lower(needle)) > 0
          or exists (select 1 from public.member_qa_replies r where r.question_id = candidate.id
            and r.deleted_at is null and pg_catalog.strpos(pg_catalog.lower(r.body), pg_catalog.lower(needle)) > 0)))
      order by case when wanted_sort = 'votes' then candidate.upvote_count else 0 end desc,
        case when wanted_sort = 'unanswered' and candidate.status = 'open' then 0 else 1 end,
        candidate.created_at desc, candidate.id desc limit 50)
      union all
      -- Notices are an independent author-only selection, never search hits.
      -- A newly removed old post stays reachable under every live filter.
      (select notice.id, notice.upvote_count, notice.status, notice.created_at,
        true as is_notice, notice.removed_at as notice_order
      from public.member_qa_questions notice
      where notice.organization_id = org and notice.chapter_id = chapter
        and notice.removed_at is not null and notice.author_user_id = (select auth.uid())
      order by notice.removed_at desc, notice.id desc limit 50)
    ) q
  ), '[]'::jsonb);
end;
$function$;

create function public.remove_member_qa_question(p_question_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  org uuid := private.mi1_require_selected_organization();
  question public.member_qa_questions%rowtype;
  reason text;
  stamp timestamptz;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  select * into question from public.member_qa_questions where id = p_question_id and deleted_at is null;
  if not found or question.organization_id is distinct from org
    or not private.mi1_qa_can_see(question.organization_id, question.chapter_id) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if not private.mi1_qa_is_officer(org, question.chapter_id) then raise exception 'not authorized' using errcode = '42501'; end if;
  reason := private.mi1_qa_removal_reason(p_reason);
  select * into question from public.member_qa_questions where id = p_question_id for update;
  if not found or question.deleted_at is not null or question.organization_id is distinct from org
    or not private.mi1_qa_can_see(question.organization_id, question.chapter_id) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if not private.mi1_qa_is_officer(org, question.chapter_id) then raise exception 'not authorized' using errcode = '42501'; end if;
  stamp := pg_catalog.now();
  update public.member_qa_questions set deleted_at = stamp, removed_at = stamp,
    removed_by = (select auth.uid()), removal_reason = reason, updated_at = stamp where id = question.id;
  perform private.mi1_write_tenant_audit(org, 'qa_deleted', pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', question.chapter_id, 'questionId', question.id, 'kind', 'question', 'reason', reason));
  return pg_catalog.jsonb_build_object('deleted', true, 'id', question.id);
end;
end;
$function$;

create function public.remove_member_qa_reply(p_reply_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  org uuid := private.mi1_require_selected_organization();
  question public.member_qa_questions%rowtype;
  reply public.member_qa_replies%rowtype;
  reason text;
  stamp timestamptz;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  select * into reply from public.member_qa_replies where id = p_reply_id and deleted_at is null;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  select * into question from public.member_qa_questions where id = reply.question_id;
  if not found or question.deleted_at is not null or question.organization_id is distinct from org or reply.organization_id is distinct from org
    or not private.mi1_qa_can_see(question.organization_id, question.chapter_id) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if not private.mi1_qa_is_officer(org, question.chapter_id) then raise exception 'not authorized' using errcode = '42501'; end if;
  reason := private.mi1_qa_removal_reason(p_reason);
  -- Match the archive and reply writers: question first, then reply.
  select * into question from public.member_qa_questions where id = reply.question_id for update;
  select * into reply from public.member_qa_replies where id = p_reply_id for update;
  if question.id is null or reply.id is null or question.deleted_at is not null or reply.deleted_at is not null
    or question.organization_id is distinct from org or reply.organization_id is distinct from org
    or reply.question_id is distinct from question.id
    or not private.mi1_qa_can_see(question.organization_id, question.chapter_id) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if not private.mi1_qa_is_officer(org, question.chapter_id) then raise exception 'not authorized' using errcode = '42501'; end if;
  stamp := pg_catalog.now();
  update public.member_qa_replies set deleted_at = stamp, removed_at = stamp,
    removed_by = (select auth.uid()), removal_reason = reason, accepted = false where id = reply.id;
  update public.member_qa_questions
    set accepted_reply_id = case when accepted_reply_id is not distinct from reply.id then null else accepted_reply_id end,
      status = case
        when accepted_reply_id is distinct from reply.id and status = 'accepted' then 'accepted'
        when exists (select 1 from public.member_qa_replies r where r.question_id = question.id and r.deleted_at is null and r.kind = 'official') then 'replied'
        else 'open' end, updated_at = stamp
    where id = question.id;
  perform private.mi1_write_tenant_audit(org, 'qa_deleted', pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', question.chapter_id, 'questionId', question.id, 'replyId', reply.id, 'kind', 'reply', 'reason', reason));
  return private.mi1_qa_project_question(question.id, (select auth.uid()));
end;
end;
$function$;
revoke all on function public.remove_member_qa_question(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.remove_member_qa_reply(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.remove_member_qa_question(uuid, text) to authenticated;
grant execute on function public.remove_member_qa_reply(uuid, text) to authenticated;

-- Legacy author deletion remains the author's reversible archive. Officers
-- must use the reason-bearing commands; no old client can bypass the reason.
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
  raise exception 'a written removal reason is required' using errcode = '22023';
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
  raise exception 'a written removal reason is required' using errcode = '22023';
end;
end;
$function$;

notify pgrst, 'reload schema';
commit;

-- #16428 (UX-UNIONGROUND-PHONE-CHANNEL-POST-REMOVAL-FOLLOW-UPS-20261225, r1g2).
-- One function body, no table, trigger, grant, policy or index.
--
-- public.get_member_message_replies names the account that wrote a channel post
-- and each of its replies (author_id), so the phones can say why a person cannot
-- remove their own staff reply. Until now it gave the written name only.
--
-- No wider read: whoever may call this for a post reads author_id of the same rows
-- from public.chapter_thread_posts already (policy chapter_thread_posts_read). It is
-- null once the account is deleted. Private conversations are answered as before,
-- without an account. Every other key keeps its name and value.
--
-- The body is the installed one (20261221067225) with that one addition; the
-- preflight refuses any other predecessor. Project decision, grants and comment stay.
-- Rollback: supabase/rollback/20261221067253_channel_replies_carry_their_author.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
-- pg_get_functiondef writes types out in full under this path, so the definition
-- hash is stable.
set local search_path = pg_catalog;

do $preflight$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.get_member_message_replies(text,uuid,uuid,timestamp with time zone,uuid,integer)')) is distinct from 'f534cd607ef098f1259397d719285a95' then
    raise exception 'unreviewed predecessor: public.get_member_message_replies(text,uuid,uuid,timestamp with time zone,uuid,integer)' using errcode = '55000';
  end if;
end;
$preflight$;

CREATE OR REPLACE FUNCTION public.get_member_message_replies(p_source_kind text, p_parent_id uuid, p_target_id uuid, p_after_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare caller uuid := (select auth.uid()); parent jsonb; page jsonb; total bigint; target uuid;
begin
  perform private.lock_case_graph_read();
  if caller is null or private.mfa_satisfied() is not true
     or p_source_kind is null or p_source_kind not in ('private', 'channel')
     or p_target_id is null or p_limit is null or p_limit not between 1 and 100
     or (p_after_at is null) is distinct from (p_after_id is null)
     or private.can_read_message_source(caller, p_source_kind,
       case when p_source_kind = 'private' then p_parent_id end,
       case when p_source_kind = 'channel' then p_parent_id end, null) is not true then
    raise exception 'message unavailable' using errcode = '42501';
  end if;
  if p_source_kind = 'private' then
    select m.conversation_id into target from public.member_messages m where m.id = p_parent_id and m.learning_removal_held_at is null;
  else
    select t.space_id into target from public.chapter_thread_posts p
      join public.chapter_threads t on t.id = p.thread_id where p.id = p_parent_id;
  end if;
  if target is distinct from p_target_id then
    raise exception 'message unavailable' using errcode = '42501';
  end if;
  if p_source_kind = 'private' then
    select pg_catalog.jsonb_build_object('id', m.id, 'body', m.body, 'created_at', m.created_at,
      'author_name', m.sender_name, 'parent_id', m.parent_message_id, 'edited_at', m.edited_at,
      'redacted_at', m.redacted_at, 'redaction_reason', m.redaction_reason)
      into parent from public.member_messages m where m.id = p_parent_id and m.learning_removal_held_at is null;
    select coalesce(pg_catalog.jsonb_agg(row.value order by row.created_at, row.id), '[]'::jsonb) into page from (
      select m.id, m.created_at, pg_catalog.jsonb_build_object('id', m.id, 'body', m.body,
        'created_at', m.created_at, 'author_name', m.sender_name, 'parent_id', m.parent_message_id,
        'edited_at', m.edited_at, 'redacted_at', m.redacted_at, 'redaction_reason', m.redaction_reason) value
      from public.member_messages m where m.parent_message_id = p_parent_id and m.conversation_id = target and m.learning_removal_held_at is null
        and (p_after_at is null or (m.created_at, m.id) > (p_after_at, p_after_id))
      order by m.created_at, m.id limit p_limit + 1
    ) row;
  else
    select pg_catalog.jsonb_build_object('id', p.id, 'body', p.body, 'created_at', p.created_at,
      'author_name', p.author_name, 'parent_id', p.parent_post_id, 'removed_at', p.removed_at, 'author_id', p.author_id)
      into parent from public.chapter_thread_posts p where p.id = p_parent_id;
    select coalesce(pg_catalog.jsonb_agg(row.value order by row.created_at, row.id), '[]'::jsonb) into page from (
      select p.id, p.created_at, pg_catalog.jsonb_build_object('id', p.id, 'body', p.body,
        'created_at', p.created_at, 'author_name', p.author_name, 'parent_id', p.parent_post_id, 'removed_at', p.removed_at, 'author_id', p.author_id) value
      from public.chapter_thread_posts p join public.chapter_thread_posts root on root.id = p_parent_id
      where p.parent_post_id = root.id and p.thread_id = root.thread_id and p.deleted_at is null
        and (p_after_at is null or (p.created_at, p.id) > (p_after_at, p_after_id))
      order by p.created_at, p.id limit p_limit + 1
    ) row;
  end if;
  total := (public.get_member_message_reply_counts(p_source_kind, array[p_parent_id])->>p_parent_id::text)::bigint;
  return pg_catalog.jsonb_build_object('parent', parent, 'replies',
    case when pg_catalog.jsonb_array_length(page) > p_limit then page - p_limit else page end,
    'count', total, 'hasMore', pg_catalog.jsonb_array_length(page) > p_limit);
end;

end;
$function$;

commit;

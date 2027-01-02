-- BUG-UNIONGROUND-REDACTED-DIRECT-INBOX-PREVIEW-20261126 (#10223).
-- Only the two message projections change. RLS and the caller predicates
-- still decide which rows are visible; no message or legal hold is written.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_viewdef('public.member_conversation_summaries'::regclass))
     is distinct from 'dbb74af64023789837e09db9a0d114b7' then
    raise exception 'unreviewed predecessor: public.member_conversation_summaries' using errcode = '55000';
  end if;
end;
$preflight$;

create or replace view public.member_conversation_summaries
with (security_invoker = true)
as
SELECT c.id AS conversation_id,
    latest.body AS latest_message,
    COALESCE(unread.unread_count, 0) AS unread_count
   FROM ((public.member_conversations c
     LEFT JOIN LATERAL ( SELECT m.body
           FROM public.member_messages m
          WHERE ((m.conversation_id = c.id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.redacted_at IS NULL))
          ORDER BY m.created_at DESC, m.id DESC
         LIMIT 1) latest ON (true))
     LEFT JOIN LATERAL ( SELECT (count(*))::integer AS unread_count
           FROM public.member_messages m
          WHERE ((m.conversation_id = c.id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.sender_kind = 'steward'::text) AND (m.read_at IS NULL) AND (m.redacted_at IS NULL))) unread ON (true))
  WHERE (c.user_id = ( SELECT auth.uid() AS uid));

commit;

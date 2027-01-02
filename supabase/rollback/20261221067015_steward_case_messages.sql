-- Rollback for supabase/migrations/20261221067015_steward_case_messages.sql (#14158).
-- It removes the Steward's outcome read and the two message functions. Messages already sent stay: they are
-- ordinary messages in ordinary conversations, and nobody loses one.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop function if exists public.send_steward_message(text, uuid, uuid, text, uuid);
drop function if exists public.list_steward_message_recipients(text, uuid);
drop function if exists public.get_steward_case_outcome(uuid);
drop function if exists private.steward_message_recipient_ids(text, uuid);
drop function if exists private.steward_message_source(text, uuid);
drop function if exists private.live_chapter_coordinators(uuid, text);

notify pgrst, 'reload schema';
commit;

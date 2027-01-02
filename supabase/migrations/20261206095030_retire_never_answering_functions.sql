-- Retire never answering functions.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop function public.enable_organization_ai_connector(text, text, text);
drop function public.register_member_case_file(uuid, text, text, bigint);
drop function public.register_chapter_task_file(uuid, text, text, bigint);

commit;

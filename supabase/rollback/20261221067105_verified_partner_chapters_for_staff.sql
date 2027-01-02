-- Rollback for supabase/migrations/20261221067105_verified_partner_chapters_for_staff.sql (#16292 step 1).
-- It removes the partner-chapter function. No row changes. The website and the
-- phones read the binding table again when this function is missing.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop function if exists public.list_verified_partner_chapters();

notify pgrst, 'reload schema';
commit;

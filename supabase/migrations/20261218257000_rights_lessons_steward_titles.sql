-- Upstream capitalizes the role title in its stored rights lessons here. This
-- edition's lessons use its own words (20261014013000, 20261015130000,
-- 20261211232000) and name no such role, so there is nothing to change. Kept as
-- a no-op so the version stays in the history.
begin;
select 'not applicable: role titles in upstream rights lessons' as history_note;
commit;

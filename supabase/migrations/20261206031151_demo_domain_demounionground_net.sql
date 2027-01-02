-- Upstream's demo site moved to a new address here, and seven functions and
-- three control rows that named the old one were updated. This edition names no
-- operator host: the dispatch setup functions refuse (20261015120000,
-- 20261019100000), the control rows stay empty until an operator fills them,
-- and the remaining addresses are example placeholders. There is nothing to
-- move, so this is a no-op kept for the migration history.
begin;
select 'not applicable: upstream demo address change' as history_note;
commit;

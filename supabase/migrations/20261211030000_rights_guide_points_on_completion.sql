-- Rights guide points on completion.
-- Upstream, this moved the points for a rights guide from its first step to
-- its completion, through private.award_member_points() and a new trigger on
-- public.member_rights_progress. This edition retired the points economy
-- (20261014003000), so no guide awards points and there is nothing to move.
-- Kept as a no-op so the version stays in the history.
begin;
select 'retired: rights guide points (points economy dropped)' as history_note;
commit;

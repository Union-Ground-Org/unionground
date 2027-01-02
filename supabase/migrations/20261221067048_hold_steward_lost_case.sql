-- REQ-UNIONGROUND-MEMBER-ADVOCACY-AUDIT-20261211 (#14158; 1.4 AS3, project decision 3aA and 3bA).
--
-- One platform switch, held from its creation with no date. It decides for the
-- website and both phone apps together whether the Steward who holds a closed
-- case reads how it ended, with the three routes beside a denial. The member's
-- notice ("Who can see this case") has to name that reader first: release it
-- only when both stores carry the app version with the notice
-- (project decision, point 4; steps in
-- the operator runbook).
--
-- Member-visible, so the clients read it from the switch map they already
-- have; a missing, held or unread switch shows nothing. Organizations cannot
-- change it. One new row: no function, table, policy or grant changes, and
-- nothing here depends on 20261221037000, which answers the read itself.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible, organization_editable, release_at)
values
  ('features.casework.steward_lost_case', 'boolean', 'Closed case result for its Steward',
   'Platform-wide. Carries the release time of the closed case result for the Steward who holds the case, and of the three ways to go on after a denial. Until then no Steward sees either. Organizations cannot change it.',
   'true', null, null, null, 1538, 'casework', true, false, 'infinity');

commit;

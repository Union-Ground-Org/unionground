-- REQ-UNIONGROUND-HOLD-PHONE-WIDGETS-SHORTCUTS-OFFLINE-AND-LOW-DATA-20261207 (#12991).
--
-- Owner order, December 7, 2026, about 10:40 PM ET: home-screen widgets with
-- the Siri and launcher shortcuts, and offline guides with low data, go off
-- in both phone apps until the owner releases them ("toggle off"). Neither had a
-- switch, so neither could be held (docs/contracts/staged-feature-releases.md).
--
-- 1. Two platform-only boolean definitions, created held with no date
--    (release_at 'infinity'), like the public-page sections of #9038. Default
--    on, not organization-editable, not member-visible: they exist only to
--    carry release_at, so scripts/release-calendar.mjs or the release calendar
--    screen can release each one by hand, with no deploy.
-- 2. They sit under features.public_pages. because the phone apps must read
--    them before anyone signs in (the offline guides open from the sign-in,
--    second-step and locked screens), and public.get_public_section_release_state()
--    is the one signed-out release read. It reads every boolean under that
--    prefix, so it names each one once released, as 'phone_widgets_and_shortcuts'
--    and 'phone_offline_and_low_data'. The function is not changed.
--    api/public-sections.js answers its own fixed list, so the website never
--    sees these two names.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible, organization_editable, release_at)
values
  ('features.public_pages.phone_widgets_and_shortcuts', 'boolean', 'Phone apps, home-screen widgets and shortcuts',
   'Platform-wide. Carries the release time of the phone apps'' home-screen widgets and icon and Siri shortcuts. Until then the apps share no widget counts and follow no shortcut. Organizations cannot change it.',
   'true', null, null, null, 414, 'general', false, false, 'infinity'),
  ('features.public_pages.phone_offline_and_low_data', 'boolean', 'Phone apps, offline guides and low data',
   'Platform-wide. Carries the release time of the phone apps'' offline guides and Low data setting. Until then the apps show neither and use normal data. Organizations cannot change it.',
   'true', null, null, null, 415, 'general', false, false, 'infinity');

do $guard$
declare
  held integer;
  released jsonb;
begin
  select pg_catalog.count(*) into held
  from public.platform_setting_definitions
  where key in (
      'features.public_pages.phone_widgets_and_shortcuts',
      'features.public_pages.phone_offline_and_low_data'
    )
    and value_kind = 'boolean'
    and release_at = 'infinity';
  if held <> 2 then
    raise exception 'expected 2 held phone feature switches, found %', held using errcode = '55000';
  end if;
  released := public.get_public_section_release_state() -> 'released';
  if released ? 'phone_widgets_and_shortcuts' or released ? 'phone_offline_and_low_data' then
    raise exception 'a phone feature switch reads released at creation' using errcode = '55000';
  end if;
end;
$guard$;

commit;

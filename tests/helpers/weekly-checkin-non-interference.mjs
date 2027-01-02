// #13762 area 7: one open weekly check-in week for a chapter, for one call
// inside a savepoint. Weeks can only be prepared before they start, and the
// feature is held, so the week, the two switches and the organization's
// choices are written here and rolled back with the call. The switches are
// released first: changing one afterwards withdraws every existing week.
export const WEEKLY_PERIOD = "13762000-0000-4000-8000-000000000001";
const SWITCHES = ["features.governance.group_time_zones", "features.analytics.weekly_checkin"];

export async function stageOpenWeeklyCheckIn(client, { organizationId, chapterId, periodId = WEEKLY_PERIOD }) {
  await client.query("update public.platform_setting_definitions set release_at=null where key=any($1::text[])", [SWITCHES]);
  await client.query(`insert into public.organization_setting_values(organization_id,setting_key,value)
    select $1,key,'true'::jsonb from unnest($2::text[]) key on conflict(organization_id,setting_key) do update set value=excluded.value`,
  [organizationId, SWITCHES]);
  for (const table of ["weekly_guard", "weekly_period"]) await client.query(`alter table private.${table} disable trigger weekly_protect`);
  await client.query("insert into private.weekly_guard(organization_id,chapter_id) values($1,$2)", [organizationId, chapterId]);
  await client.query(`insert into private.weekly_period(id,organization_id,chapter_id,monday,zone,opens,closes,minimum)
    values($3,$1,$2,date_trunc('week',now())::date,'America/Denver',now()-interval '1 day',now()+interval '6 days',25)`,
  [organizationId, chapterId, periodId]);
  for (const table of ["weekly_guard", "weekly_period"]) await client.query(`alter table private.${table} enable always trigger weekly_protect`);
}

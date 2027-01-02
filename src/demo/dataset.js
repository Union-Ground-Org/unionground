import { cloneDemoFormTemplates } from "../data/demoData.js";
import { zonedDateTimeInputToIso, zonedDateTimeInputValue } from "../lib/localDateTime.js";
import { addDays } from "../lib/zoneTime.js";
import { lifecycleFallback } from "../data/lifecycleFallback.js";
import { demoShiftDays, shiftDemoDates, shiftDemoDay } from "./data/demoDates.js";
import { DEMO_SEED_PROFILE, seedDemoData } from "./data/demoSeed.js";
import { fallbackData, relativeDemoDates } from "./data/fallback.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const CAMPAIGN_ZONE = "America/New_York"; // fixed-zone: the fictional campaign is in Massachusetts
const label = (options) => (instant) => new Intl.DateTimeFormat("en-US", { timeZone: CAMPAIGN_ZONE, ...options })
  .format(new Date(instant)).replace(/\u202f/g, " ");
const dateLabel = label({ weekday: "short", month: "short", day: "numeric" });
const timeLabel = label({ hour: "numeric", minute: "2-digit", timeZoneName: "short" });

// A confirmed one-on-one is always still to come: one that has passed moves on
// by whole weeks at the same time of day where the campaign is, so 10:00 AM
// stays 10:00 AM when the clocks change, and a weekend day becomes Monday.
export function keepBookingsUpcoming(appointments, now = new Date()) {
  return (appointments || []).map((item) => {
    if (item.status !== "confirmed" || Date.parse(item.endsAt) > now.getTime()) return item;
    const [day, clock] = zonedDateTimeInputValue(item.startsAt, CAMPAIGN_ZONE).split("T");
    const weeks = Math.floor((now.getTime() - Date.parse(item.startsAt)) / (7 * DAY_MS)) + 1;
    let next = addDays(day, weeks * 7);
    const weekday = new Date(`${next}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) next = addDays(next, weekday === 0 ? 1 : 2);
    const startsAt = zonedDateTimeInputToIso(`${next}T${clock}`, CAMPAIGN_ZONE);
    const endsAt = new Date(Date.parse(startsAt) + Date.parse(item.endsAt) - Date.parse(item.startsAt)).toISOString();
    return { ...item, startsAt, endsAt, dateLabel: dateLabel(startsAt), timeLabel: timeLabel(startsAt), endTimeLabel: timeLabel(endsAt) };
  });
}

// The public demo's dataset: the hand-written campaign, filled out by the
// seed. Its dates were written around one day and move to today, all by the
// same number of days, so the demo's open work is not all overdue.
export function buildDemoDataset(now = new Date()) {
  const { anchorDate } = DEMO_SEED_PROFILE;
  const days = demoShiftDays(anchorDate, now);
  const seeded = seedDemoData(shiftDemoDates(fallbackData, days, anchorDate, relativeDemoDates), {
    anchorDate: `${shiftDemoDay(anchorDate.slice(0, 10), days)}${anchorDate.slice(10)}`,
  });
  seeded.appointments = keepBookingsUpcoming(seeded.appointments, now);
  seeded.adminDesk.formTemplates = cloneDemoFormTemplates(fallbackData.adminDesk.formTemplates);
  return seeded;
}

// The organizing lifecycle records are one shared object that the app reads
// on its own, so their dates move in place, once.
let lifecycleMoved = false;
export function moveLifecycleDatesToToday(now = new Date()) {
  if (lifecycleMoved) return;
  lifecycleMoved = true;
  const { generatedAt } = lifecycleFallback;
  Object.assign(lifecycleFallback, shiftDemoDates(lifecycleFallback, demoShiftDays(generatedAt, now), generatedAt));
}

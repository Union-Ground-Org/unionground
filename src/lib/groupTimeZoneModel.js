// Each group's time zone as the server delivers it, for web and native
// (part 3b;
// docs/contracts/time-zones-per-group.md). The apps read zones only through
// public.get_group_time_zones, and set one
// only through public.set_group_time_zone(chapter, unit, zone). While the
// switch features.governance.group_time_zones is held the read answers
// {released: false}: nothing draws, and every group keeps New York's zone
// through groupTimeZone exactly as before. No React and no catalogue, so the
// native app imports it as is.
import { groupTimeZone, UNSET_GROUP_TIME_ZONE } from "./zoneTime.js";
import { dateTimeFormatCore } from "./i18n/format.js";

export const HELD_GROUP_TIME_ZONES = Object.freeze({ released: false });

const text = (value) => (typeof value === "string" && value.trim() ? value.trim() : null);

function chapterRow(row) {
  if (!row || !text(row.chapterId)) return null;
  return {
    chapterId: row.chapterId,
    name: text(row.name) ?? "",
    ownTimeZone: text(row.ownTimeZone),
    timeZone: text(row.timeZone),
    canChange: row.canChange === true,
  };
}

function unitRow(row) {
  if (!row || !text(row.unitId) || !text(row.chapterId)) return null;
  return {
    unitId: row.unitId,
    chapterId: row.chapterId,
    name: text(row.name) ?? "",
    ownTimeZone: text(row.ownTimeZone),
    timeZone: text(row.timeZone),
  };
}

// The read's answer in one shape. Anything but a released payload with an
// organization zone is the held answer, so a malformed reply never shows a
// control or moves a clock.
export function normalizeGroupTimeZones(data) {
  if (!data || typeof data !== "object" || data.released !== true) return HELD_GROUP_TIME_ZONES;
  const organization = data.organization && typeof data.organization === "object" ? data.organization : null;
  const zone = text(organization?.timeZone);
  if (!zone) return HELD_GROUP_TIME_ZONES;
  const chapters = (Array.isArray(data.chapters) ? data.chapters : []).map(chapterRow).filter(Boolean);
  const chapterIds = new Set(chapters.map((chapter) => chapter.chapterId));
  const units = (Array.isArray(data.units) ? data.units : []).map(unitRow)
    .filter((unit) => unit && chapterIds.has(unit.chapterId));
  const memberChapterId = text(data.memberClock?.chapterId);
  const memberTimeZone = text(data.memberClock?.timeZone);
  const personTimeZone = text(data.personTimeZone);
  // Since 20261221067345 the answer names the chapter of that clock (null: none
  // of the organization's) and lists the person's clock in each of theirs. An
  // older answer has neither field, and neither is made up here.
  const personClocks = Array.isArray(data.personClocks) ? data.personClocks
    .map((row) => ({ chapterId: text(row?.chapterId), timeZone: text(row?.timeZone) }))
    .filter((row) => row.timeZone && chapterIds.has(row.chapterId)) : null;
  return {
    released: true,
    ...(personTimeZone ? { personTimeZone } : {}),
    ...(Object.hasOwn(data, "personChapterId") ? { personChapterId: text(data.personChapterId) } : {}),
    ...(personClocks ? { personClocks } : {}),
    organization: {
      timeZone: zone,
      confirmed: organization.confirmed === true,
      confirmedAt: text(organization.confirmedAt),
      canChange: organization.canChange === true,
    },
    chapters,
    units,
    ...(memberTimeZone && chapterIds.has(memberChapterId)
      ? { memberClock: { chapterId: memberChapterId, timeZone: memberTimeZone } }
      : {}),
  };
}

// The zone a group works on: the unit's, else its chapter's, else the
// organization's; New York's while held or before the read answers.
/** @param {{ chapterId?: string | null, unitId?: string | null }} [group] */
export function zoneForGroup(zones, group = {}) {
  const { chapterId = null, unitId = null } = group;
  if (!zones?.released) return UNSET_GROUP_TIME_ZONE;
  const unit = unitId ? zones.units.find((row) => row.unitId === unitId) : null;
  const chapter = zones.chapters.find((row) => row.chapterId === (unit?.chapterId ?? chapterId));
  return groupTimeZone(unit?.timeZone ?? chapter?.timeZone ?? zones.organization.timeZone);
}

// Use the server's own unit-aware answer. Older or held responses use the
// existing group fallback until the full payload is available.
export function personZoneFromGroups(zones) {
  return zones?.released && zones.personTimeZone
    ? groupTimeZone(zones.personTimeZone)
    : zoneForGroup(zones);
}

// The person's own clock in one of their chapters, where the answer lists it.
export function personZoneInChapter(zones, chapterId) {
  return (zones?.released && zones.personClocks?.find((row) => row.chapterId === chapterId)?.timeZone) || null;
}

// An admin of an organization whose zone nobody has confirmed is asked to.
export function needsZoneConfirmation(zones) {
  return Boolean(zones?.released && !zones.organization.confirmed && zones.organization.canChange);
}

// The engines list some regions under names the zone database has since
// replaced (Asia/Calcutta for Asia/Kolkata). The apps offer, suggest and store
// the current name; both spellings name the same clock everywhere.
export const CURRENT_ZONE_NAMES = Object.freeze({
  "Africa/Asmera": "Africa/Asmara",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Catamarca": "America/Argentina/Catamarca",
  "America/Coral_Harbour": "America/Atikokan",
  "America/Cordoba": "America/Argentina/Cordoba",
  "America/Godthab": "America/Nuuk",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Jujuy": "America/Argentina/Jujuy",
  "America/Louisville": "America/Kentucky/Louisville",
  "America/Mendoza": "America/Argentina/Mendoza",
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Europe/Kiev": "Europe/Kyiv",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
});

export function currentZoneName(zone) {
  const name = text(zone);
  return name ? CURRENT_ZONE_NAMES[name] ?? name : null;
}

// Match the region-name rule in private.time_zone_region_known.
function isRegionName(name) {
  return name !== null && /^[A-Z][A-Za-z_]*(\/[A-Za-z0-9_+-]+)+$/u.test(name) && !/^(Etc|SystemV)\//u.test(name);
}

// Every zone picker offers the full world list. The engine's list is used
// when it has one; the server checks every name against its own list.
export function timeZoneChoices() {
  try {
    const names = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    return Array.isArray(names) ? [...new Set(names.map(currentZoneName).filter(isRegionName))].sort() : [];
  } catch { // swallow-ok: an engine without the list offers typing the name instead
    return [];
  }
}

// The full list with a zone already saved kept selectable, first, when the
// list does not carry it (for example, an older spelling). Keep an empty
// engine list empty so the picker can offer free text instead.
export function zoneChoicesKeeping(saved, choices = timeZoneChoices()) {
  const zone = text(saved);
  return choices.length && zone && !choices.includes(zone) ? [zone, ...choices] : choices;
}

// A zone named as a place in the app's language, "Chicago — Central Time"
// ("Chicago — hora central"), never only the stored region name. The
// zone's generic name is the engine's; an engine without one names the city.
const PLACE_LABELS = new Map();
const GENERIC_NAME_AT = Date.UTC(2026, 0, 15, 12);
function genericZoneName(zone, lang) {
  try {
    return dateTimeFormatCore(lang, { timeZone: zone, timeZoneName: "longGeneric" })
      .formatToParts(GENERIC_NAME_AT).find((part) => part.type === "timeZoneName")?.value ?? null;
  } catch { // swallow-ok: an engine without the zone's name shows the city alone
    return null;
  }
}
export function zonePlaceLabel(zone, lang = "en") {
  const name = text(zone);
  if (!name) return "";
  const key = `${lang}\n${name}`;
  const known = PLACE_LABELS.get(key);
  if (known) return known;
  const city = name.split("/").pop().replace(/_/gu, " ");
  const generic = genericZoneName(name, lang);
  const label = generic && generic !== city ? `${city} — ${generic}` : city;
  PLACE_LABELS.set(key, label);
  return label;
}

// Only the suggestion offered when an admin confirms the organization's zone.
export function suggestedTimeZone(choices) {
  try {
    const name = currentZoneName(Intl.DateTimeFormat().resolvedOptions().timeZone); // device-zone: a suggestion the admin confirms, never a group's zone
    return isRegionName(name) && (!choices.length || choices.includes(name)) ? name : null;
  } catch { // swallow-ok: no suggestion is offered
    return null;
  }
}

// Keep the display fallback on failure, but let forms that save a date tell a
// failed read apart from a successful response while the switch is held.
export async function readGroupTimeZones(client) {
  const failed = { zones: HELD_GROUP_TIME_ZONES, readFailed: true };
  if (!client?.rpc) return failed;
  try {
    const { data, error } = await client.rpc("get_group_time_zones", {});
    if (error) return failed;
    // Only an omitted person clock is a legacy reply; a malformed value
    // must not silently select a different group's clock for a write.
    if (!data || typeof data !== "object" || Array.isArray(data)) return failed;
    if (data.released === false && Object.keys(data).length === 1) return { zones: HELD_GROUP_TIME_ZONES, readFailed: false };
    if (Object.hasOwn(data, "personTimeZone") && !text(data.personTimeZone)) return failed;
    if (Object.hasOwn(data, "personChapterId") && data.personChapterId !== null && !text(data.personChapterId)) return failed;
    const zones = normalizeGroupTimeZones(data);
    return zones.released ? { zones, readFailed: false } : failed;
  } catch { // swallow-ok: the held answer keeps every clock where it was
    return failed;
  }
}

export async function loadGroupTimeZones(client) {
  return (await readGroupTimeZones(client)).zones;
}

export class GroupTimeZoneError extends Error {
  constructor(error) {
    super(error?.message || "Time zone not saved");
    this.name = "GroupTimeZoneError";
    this.code = error?.code ?? null;
  }
}

// Sets the organization's zone (no chapter, no unit), a chapter's or a
// unit's; an empty zone clears a chapter's or unit's own zone. Answers the
// whole payload after the write.
export async function setGroupTimeZone(client, { chapterId = null, unitId = null, timeZone = null } = {}) {
  const { data, error } = await client.rpc("set_group_time_zone", {
    p_chapter_id: chapterId,
    p_unit_id: unitId,
    p_time_zone: text(timeZone),
  });
  if (error) throw new GroupTimeZoneError(error);
  return normalizeGroupTimeZones(data);
}

// 22023: the server does not know that name; 42501: not this caller's group,
// or the switch is held.
export function groupTimeZoneFailure(error) {
  if (error?.code === "22023") return "unknownZone";
  if (error?.code === "42501") return "notAllowed";
  return "failed";
}

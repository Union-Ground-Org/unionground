// Limited chapter offices use the shared selected-hat state, without gaining
// the general staff tools or a casework desk. Leadership grants capabilities
// independently; the database remains authoritative for each operation.
export const CHAPTER_OFFICE_ROLES = ["secretary", "records", "treasurer", "roster"];

// The roster officer exists only while its organization switch is on.
// The switch ships held (off everywhere), and held means invisible: a role row
// left from before an organization turned it off offers nothing either.
export const ROSTER_OFFICE_SWITCH = "features.member_invitations.roster_office";

export function rosterOfficeEnabled(configuration) {
  return configuration?.switches?.[ROSTER_OFFICE_SWITCH] === true;
}

// The roles to offer as offices: the roster office only while its switch is on.
export function offeredChapterOfficeRoles(roles = [], configuration = null) {
  return rosterOfficeEnabled(configuration) ? roles : roles.filter((role) => role !== "roster");
}

export function chapterOfficeRoles(roles = []) {
  return CHAPTER_OFFICE_ROLES.filter((role) => roles.includes(role));
}

export function selectedChapterOfficeRole(roles, hat) {
  return chapterOfficeRoles(roles).includes(hat) ? hat : null;
}

export function canSelectChapterOfficeRole(roles, unknown, role) {
  return !unknown && (role === "member" || Boolean(selectedChapterOfficeRole(roles, role)));
}

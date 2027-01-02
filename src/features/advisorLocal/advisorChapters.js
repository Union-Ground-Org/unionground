// Plain
// helpers with no component imports, so they stay out of the cold shell
// (tests/route-styles.test.js).

// The starting access an Advisor's invitation may carry besides Member (W18).
const ADVISOR_INVITE_ROLES = ["steward", "coordinator", "advisor"];

// The chapters an Advisor manages roles in, within the worn Advisor hat's
// reach: an organization-wide
// Advisor reaches every chapter of the local, a chapter Advisor only the
// selected chapter. The invitation read lists every chapter the account may
// invite into, under any of its roles, with the starting roles it may give
// there (grantableRoles; null with grantsAccess for an Admin). A chapter the
// account reaches only as Admin or President stays on that desk.
export function advisorRoleChapters(invitations, { organizationWide = false, chapterId = null } = {}) {
  const chapters = Array.isArray(invitations?.chapters) ? invitations.chapters : [];
  const manages = chapters.filter((chapter) => chapter.grantsAccess === true
    || (Array.isArray(chapter.grantableRoles) && chapter.grantableRoles.includes("advisor")));
  return organizationWide ? manages : manages.filter((chapter) => chapter.id === chapterId);
}

// "Invite people" (2A) shows the same chapters, and only the invitations an
// Advisor could have sent there: a new-member invitation (kind "provision";
// the read names each row's kind) starting as Member or one of the three
// roles. An Admin or office invitation, and a former member's reactivation
// (an Admin's, with no starting role), stay on the Admin desk, where their
// Resend and Revoke belong.
export function advisorInvitations(read, scope) {
  if (!read || typeof read !== "object") return read;
  const chapters = advisorRoleChapters(read, scope);
  const shown = new Set(chapters.map((chapter) => chapter.id));
  const items = (Array.isArray(read.items) ? read.items : []).filter((item) => shown.has(item?.chapterId)
    && item.kind === "provision" && (!item.initialRole || ADVISOR_INVITE_ROLES.includes(item.initialRole)));
  return { ...read, chapters, items };
}

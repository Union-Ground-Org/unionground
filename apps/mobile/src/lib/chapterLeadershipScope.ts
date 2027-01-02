import { businessRpcProvenance } from '../services/businessWriters';

// BUG-UNIONGROUND-PHONE-CROSS-CHAPTER-DESKS-KEEP-REVOKED-CHAPTER-ROWS-20261216
// (#14474): ChapterInvitationsScreen and ChapterNoticesScreen display cross-chapter
// rows governed by admin/vp grants across all active chapter memberships as well as
// organization-wide admin/vp grants. FeatureScreen's partnerScope and useDeskScope
// track only the selected chapter and selected-chapter/organization roles.
//
// This canonical projection summarizes every chapter admin/vp grant and organization
// admin/vp grant for the current organization, sorted by chapterID and ignoring
// non-grant metadata (order, pinned state, labels, timestamps, non-leadership roles)
// so an in-session refresh that revokes a non-selected chapter clears stale rows
// immediately while metadata-only changes keep in-progress drafts intact.

export type ChapterLeadershipMembership = {
  chapterID: string;
  organizationID?: string | null;
  selected: boolean;
  chapterRoles?: readonly string[];
  organizationRoles?: readonly string[];
};

export type ChapterLeadershipScopeInput = {
  organizationID?: string | null;
  organizationRoles?: readonly string[];
  chapterRoles?: readonly string[];
  chapterMemberships?: readonly ChapterLeadershipMembership[];
};

export type ChapterLeadershipScope = {
  fingerprint: string;
  hasOrgAdmin: boolean;
  hasOrgVp: boolean;
  hasOrgWideAccess: boolean;
  grantedChapterIDs: ReadonlySet<string>;
  canAccessChapter: (chapterID: string) => boolean;
};

const SIGN_IN_CODES: ReadonlySet<string> = new Set(['PGRST301', 'PGRST302', 'PGRST303']);

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function readChapterLeadershipScope({
  organizationID,
  organizationRoles,
  chapterRoles,
  chapterMemberships,
}: ChapterLeadershipScopeInput): ChapterLeadershipScope {
  const relevant = (chapterMemberships ?? []).filter((entry) => (
    !organizationID || !entry.organizationID || entry.organizationID === organizationID
  ));
  const topOrgAdmin = organizationRoles?.includes('admin') === true;
  const topOrgVp = organizationRoles?.includes('vp') === true;
  const membershipsWithOrgRoles = relevant.filter((entry) => Array.isArray(entry.organizationRoles));
  const membershipOrgAdmin = membershipsWithOrgRoles.length > 0
    ? membershipsWithOrgRoles.some((entry) => entry.organizationRoles?.includes('admin') === true)
    : topOrgAdmin;
  const membershipOrgVp = membershipsWithOrgRoles.length > 0
    ? membershipsWithOrgRoles.some((entry) => entry.organizationRoles?.includes('vp') === true)
    : topOrgVp;
  const hasOrgAdmin = topOrgAdmin && membershipOrgAdmin;
  const hasOrgVp = topOrgVp && membershipOrgVp;
  const hasOrgWideAccess = hasOrgAdmin || hasOrgVp;

  const topChapterAdmin = chapterRoles?.includes('admin') === true;
  const topChapterVp = chapterRoles?.includes('vp') === true;

  const grantsByChapter = new Map<string, [boolean, boolean]>();
  for (const entry of relevant) {
    const admin = Array.isArray(entry.chapterRoles)
      ? entry.chapterRoles.includes('admin')
      : entry.selected && topChapterAdmin;
    const vp = Array.isArray(entry.chapterRoles)
      ? entry.chapterRoles.includes('vp')
      : entry.selected && topChapterVp;
    if (!admin && !vp) continue;
    const previous = grantsByChapter.get(entry.chapterID);
    grantsByChapter.set(entry.chapterID, [
      (previous?.[0] ?? false) || admin,
      (previous?.[1] ?? false) || vp,
    ]);
  }

  const sortedGrants: [string, boolean, boolean][] = [...grantsByChapter.entries()]
    .sort(([left], [right]) => compareCodeUnits(left, right))
    .map(([chapterID, [admin, vp]]) => [chapterID, admin, vp]);

  const grantedChapterIDs = new Set<string>(sortedGrants.map(([chapterID]) => chapterID));
  const fingerprint = JSON.stringify([
    topOrgAdmin,
    topOrgVp,
    membershipOrgAdmin,
    membershipOrgVp,
    topChapterAdmin,
    topChapterVp,
    sortedGrants,
  ]);

  return {
    fingerprint,
    hasOrgAdmin,
    hasOrgVp,
    hasOrgWideAccess,
    grantedChapterIDs,
    canAccessChapter: (chapterID: string) => hasOrgWideAccess || grantedChapterIDs.has(chapterID),
  };
}

/** True when a read error indicates an expired or invalid sign-in session (401 / PGRST301-303). */
export function isSessionSignInRefusal(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 3) return false;
  const { code, sqlState, status, cause } = error as {
    code?: unknown;
    sqlState?: unknown;
    status?: unknown;
    cause?: unknown;
  };
  const httpStatus = typeof status === 'number' ? status : businessRpcProvenance(error)?.httpStatus;
  return httpStatus === 401
    || (typeof code === 'string' && SIGN_IN_CODES.has(code))
    || (typeof sqlState === 'string' && SIGN_IN_CODES.has(sqlState))
    || isSessionSignInRefusal(cause, depth + 1);
}

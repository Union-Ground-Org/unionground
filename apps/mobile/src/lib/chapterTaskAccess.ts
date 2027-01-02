// Who gets the Chapter view of My work, and the two tools kept from the retired
// Chapter tasks screen (record #13579 area 3). Kept apart from the tools'
// screens (features/ChapterTaskTools.tsx) so the Work tab and the feature
// router carry no screen code they do not draw.
import { useApp } from '../state/AppProvider';
import { canOpenFeature } from './featureCatalog';
import { explicitLiveStaffHat } from './hatFunctions';

// The hats the task archive server function accepts (as the Chapter tasks
// screen offered Archived to).
const TASK_ARCHIVE_ROLES = new Set(['steward', 'coordinator', 'advisor', 'admin', 'vp']);

export type ChapterTaskTools = {
  /** Mine | Chapter shows: the person may read the chapter's tasks (staff only). */
  canSeeChapter: boolean;
  /** Saved filters shows: this session can keep them for its account and chapter. */
  canKeepFilters: boolean;
  /** Archived tasks shows, with Restore. */
  canArchive: boolean;
  /** Add creates a chapter task, under the create RPC's five staff roles. */
  canCreate: boolean;
};

/** By the retired screen's own rules. */
export function useChapterTaskTools(): ChapterTaskTools {
  const { session, mode, organizationID, chapterMemberships, sessionRestricted, chapterRoles = [], organizationRoles = [], authorizedRoles = [], dashboard, sampleHat } = useApp();
  const canSeeChapter = canOpenFeature(mode, 'tasks', chapterRoles, organizationRoles);
  if (!canSeeChapter) return { canSeeChapter, canKeepFilters: false, canArchive: false, canCreate: false };
  const membership = chapterMemberships.find((entry) => entry.selected);
  const live = mode === 'authenticated' && !sessionRestricted && Boolean(session?.user.id);
  const canKeepFilters = live && Boolean(organizationID && membership?.organizationID === organizationID && membership.chapterID);
  const canArchive = live && !sampleHat
    && Boolean(membership?.chapterID && membership.chapterID === dashboard?.member.chapterID && organizationID && membership.organizationID === organizationID)
    && [...chapterRoles, ...organizationRoles].some((value) => TASK_ARCHIVE_ROLES.has(value));
  const role = explicitLiveStaffHat(authorizedRoles);
  const organizationPresidentInChapter = role === 'vp' && organizationRoles.includes(role)
    && Boolean(organizationID && membership?.organizationID === organizationID && membership.chapterID === dashboard?.member.chapterID);
  const canCreate = live && Boolean(dashboard?.member.chapterID && membership?.chapterID === dashboard.member.chapterID && organizationID && membership.organizationID === organizationID)
    && role !== null && TASK_ARCHIVE_ROLES.has(role) && (chapterRoles.includes(role) || organizationPresidentInChapter);
  return { canSeeChapter, canKeepFilters, canArchive, canCreate };
}

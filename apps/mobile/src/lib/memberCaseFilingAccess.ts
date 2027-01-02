import type { useApp } from '../state/AppProvider';
import type { MemberCaseScope } from '../services/memberCaseFiling';
import { isStaffDeskFeatureKey } from './featureCatalog';

type App = Pick<ReturnType<typeof useApp>, 'mode' | 'session' | 'organizationID' | 'confirmedMembershipScope' | 'dashboard'
  | 'privacyCovered' | 'locked' | 'assuranceUnavailable' | 'sessionRestricted' | 'sessionRestrictionPending'>;

/** Whether this signed-in person is looking at their own unlocked workspace. */
export function memberCaseFilingShown(app: App): boolean {
  return app.mode === 'authenticated' && !app.privacyCovered && !app.locked && !app.assuranceUnavailable
    && !app.sessionRestricted && !app.sessionRestrictionPending && app.session?.user.id === app.dashboard?.member.id;
}

/**
 * Where the person may open their own case: their one confirmed chapter, as
 * open_member_case reads it for a person who names nobody else, whatever hat
 * they wear. Null for everybody else. My cases, My work and + all ask here, so
 * none of them offers a case another one refuses.
 */
export function memberCaseFilingScope(app: App): MemberCaseScope | null {
  if (!memberCaseFilingShown(app)) return null;
  const { session, organizationID, confirmedMembershipScope } = app;
  const selected = confirmedMembershipScope?.length === 1 ? confirmedMembershipScope[0] : null;
  const userId = session?.user.id;
  return userId && organizationID && selected?.chapterID && selected.organizationID === organizationID
    ? { userId, chapterId: selected.chapterID, organizationId: organizationID } : null;
}

/**
 * Whether the person opens cases for others too, so theirs is named as their
 * own. Someone with several staff roles counts before they choose one.
 */
export function namesOwnCase(roles: readonly string[] | null | undefined): boolean {
  return (roles ?? []).some(isStaffDeskFeatureKey);
}

/** My cases with the form open: where + and My work send a person to open a case. */
export const OPEN_CASE_LINK = { pathname: '/feature/[key]', params: { key: 'cases', add: 'case' } } as const;

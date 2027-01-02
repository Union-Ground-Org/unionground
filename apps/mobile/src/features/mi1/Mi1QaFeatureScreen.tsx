import { useMemo } from 'react';
import { useRouter } from 'expo-router';

import { buildNativeQaActor, QA_RETALIATION_GUIDE_NATIVE_ROUTE } from '../../lib/mi1QaShared';
import { explicitLiveStaffHat } from '../../lib/hatFunctions';
import { useApp } from '../../state/AppProvider';
import { MemberQaScreen } from './MemberQaScreen';

export function Mi1QaFeatureScreen() {
  const { mode, dashboard, previewHat, authorizedRoles, chapterMemberships, organizationID, organizationRoles, chapterRoles, regionalFormats } = useApp();
  const router = useRouter();
  const selectedMembership = chapterMemberships.find((entry) => entry.selected) ?? null;
  const actor = useMemo(() => buildNativeQaActor({
    userId: dashboard?.member.id ?? null,
    organizationId: organizationID,
    chapterId: selectedMembership?.chapterID ?? dashboard?.member.chapterID ?? null,
    roles: authorizedRoles,
    organizationRoles,
    chapterRoles,
    selectedHat: mode === 'preview' ? previewHat : explicitLiveStaffHat(authorizedRoles),
    authenticated: mode === 'authenticated',
    mfaSatisfied: mode === 'authenticated',
  }), [authorizedRoles, chapterRoles, dashboard?.member.chapterID, dashboard?.member.id, mode, organizationID, organizationRoles, previewHat, selectedMembership?.chapterID]);

  // #14158 (A5): the retaliation guide is a built-in rights guide, which
  // exists only for organizations in the United States (the rights screen's
  // own test, LiveLivedInScreens). Until the country is known, no link.
  const openRetaliationGuide = regionalFormats?.country === 'US'
    ? () => router.push(QA_RETALIATION_GUIDE_NATIVE_ROUTE as never)
    : null;

  return <MemberQaScreen actor={actor} language={dashboard?.member.language ?? 'en'} live={mode === 'authenticated'} onOpenRetaliationGuide={openRetaliationGuide} />;
}

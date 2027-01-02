import { useCallback, useMemo } from 'react';

import { compassPlaceRequest, compassPlaces, type CompassPlace } from '../lib/compassPlaces';
import { nativeChapterText } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
import type { HatFunction } from '../lib/hatFunctions';
import { useMemberNavigationLabels } from '../services/memberSwitches';
import { useApp } from '../state/AppProvider';
import { searchableToolGroups } from './searchTools';
import { useWorkplaceIssuesReleased, withoutHeldWorkplaceIssueGroups } from './workplaceIssues/workplaceIssuesRelease';

/**
 * The pages a question asks for, from the list All features and Search use for
 * this person's role, so a page they do not have is never offered.
 */
export function useCompassPlaces(): (question: string) => { direct: boolean; places: CompassPlace[] } {
  const { t, catalogLabel, language } = useNativeUi();
  const { chapterRoles, organizationRoles, coordinatorNotices, duesContext } = useApp();
  const issuesReleased = useWorkplaceIssuesReleased();
  const runsDues = duesContext?.runsDues ?? null;
  const groups = useMemo(() => withoutHeldWorkplaceIssueGroups(
    searchableToolGroups(chapterRoles ?? [], organizationRoles ?? [], coordinatorNotices, runsDues), issuesReleased,
  ), [chapterRoles, organizationRoles, coordinatorNotices, runsDues, issuesReleased]);
  const { chapterTerm, casesLabel, rightsLabel } = useMemberNavigationLabels({ chapter: true, cases: language === 'en', rights: language === 'en' });
  const label = useCallback((item: HatFunction) => {
    if (item.href === '/feature/chapter' && item.label === 'My campaign') return nativeChapterText(t('My campaign'), chapterTerm, language);
    if (item.key === 'cases' && casesLabel) return casesLabel;
    if (item.key === 'rights' && rightsLabel) return rightsLabel;
    if (item.href === '/account') return t('Settings');
    return catalogLabel(item.label);
  }, [casesLabel, catalogLabel, chapterTerm, language, rightsLabel, t]);
  return useCallback((question: string) => {
    const request = compassPlaceRequest(question);
    const { exact, places } = compassPlaces(request, groups, label);
    return { direct: exact && request?.direct === true, places };
  }, [groups, label]);
}

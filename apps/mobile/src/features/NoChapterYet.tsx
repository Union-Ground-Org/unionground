import { useEffect, useState } from 'react';

import { StateMessage } from '../components/ui';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { noChapterYetMessage, type ChapterTermText, type NoChapterPlace } from '../lib/noChapterYetCopy';
import { withReadDeadline } from '../lib/readDeadline';
import { loadMobileAdminChapterScope } from '../services/supabase';
import { useApp } from '../state/AppProvider';

// #11708 (background #9594): the phone's shared "not in a chapter yet" state.

/**
 * True only when the membership read confirmed an organization-only row for
 * this organization (the rule Org structure uses). A missing, pending or
 * restricted read never proves that the person has no chapter.
 */
export function useConfirmedNoChapter(): boolean {
  const { confirmedMembershipScope, mode, organizationID, sessionRestricted } = useApp();
  const selection = confirmedMembershipScope?.length === 1 ? confirmedMembershipScope[0] : null;
  return mode === 'authenticated' && !sessionRestricted
    && Boolean(selection?.organizationID) && selection?.organizationID === organizationID && selection?.chapterID === null;
}

type FirstChapterAnswer = { membershipRead: unknown; organizationID: string; noChapters: boolean };

/**
 * True only when an organization administrator's organization-wide chapter
 * read answers with organization scope and no chapters. The answer belongs to
 * the membership read it was made for: each new membership read (the app's
 * revalidation) asks again, and until it answers, or when it answers with
 * chapters or fails, the general wording shows.
 */
export function useFirstChapterSetup(chapterless: boolean): boolean {
  const { confirmedMembershipScope, mode, organizationID, organizationRoles } = useApp();
  const ask = chapterless && mode === 'authenticated' && organizationRoles?.includes('admin') === true && Boolean(organizationID);
  const [answer, setAnswer] = useState<FirstChapterAnswer | null>(null);
  useEffect(() => {
    if (!ask || !organizationID) return undefined;
    let current = true;
    const membershipRead = confirmedMembershipScope;
    void withReadDeadline(loadMobileAdminChapterScope())
      .then((scope) => {
        if (current) setAnswer({ membershipRead, organizationID, noChapters: scope?.scope === 'organization' && scope.chapters.length === 0 });
      })
      .catch(() => { if (current) setAnswer({ membershipRead, organizationID, noChapters: false }); }); // swallow-ok: an unconfirmed read keeps the general wording.
    return () => { current = false; };
  }, [ask, organizationID, confirmedMembershipScope]);
  return ask && answer !== null && answer.noChapters
    && answer.organizationID === organizationID && answer.membershipRead === confirmedMembershipScope;
}

/** The screen-sized message for a place a person in no chapter opened. */
export function NoChapterYetMessage({ place, language, chapterText }: { place: NoChapterPlace; language: NativeLanguage; chapterText?: ChapterTermText }) {
  const firstChapter = useFirstChapterSetup(true);
  const message = noChapterYetMessage(language, place, firstChapter, chapterText);
  return <StateMessage title={message.title} body={message.body} compact fitWords />;
}

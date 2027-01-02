import type { PropsWithChildren } from 'react';
import { SecondStepNotice } from '../components/ChapterListNotice';
import { PageNoticeContext } from '../components/pageNotice';
import { useApp } from '../state/AppProvider';

// The second sign-in step ran out while a page was open: the page stays, with
// what the person typed, and says what to do. Nothing shows while the app is
// locked, covered or checking the session, because the page is hidden then too.
export function SecondStepOffer({ children }: PropsWithChildren) {
  const { mode, locked, privacyCovered, secondStepNeeded } = useApp();
  const shown = secondStepNeeded && mode === 'authenticated' && !locked && !privacyCovered;
  return <PageNoticeContext.Provider value={shown ? <SecondStepNotice /> : null}>{children}</PageNoticeContext.Provider>;
}

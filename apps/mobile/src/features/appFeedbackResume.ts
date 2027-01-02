import { useLayoutEffect, useRef } from 'react';
import {
  defineRetainedSurface, retainedDraftKey, retireRetainedDraft, type RetainedDraftKey,
} from '../lib/resumeDraftHolder';
import { resumeDraftOwnerFacts } from '../lib/resumeDraftOwnership';
import { appFeedbackLogin } from './appFeedbackSession';
import { useApp } from '../state/AppProvider';
import { appFeedbackScope } from './appFeedbackAccess';
import type { AppFeedbackDraft } from './AppFeedbackForm';

const surface = defineRetainedSurface<AppFeedbackDraft>('appFeedback', { retireOnChapterSwitch: true });
export type FeedbackKey = RetainedDraftKey<AppFeedbackDraft>;

// The item includes the login, demo persona and actual chapter (possibly
// none). The holder adds the selected hat and every confirmed role set.
export function feedbackDraftKey(app: ReturnType<typeof useApp>, item: string) {
  return retainedDraftKey(app, surface, item, 'organization');
}

// The tab tree can be gone for the entire lock or role change. Observe
// those departures at the root, even when there is no sheet to close.
export function AppFeedbackDraftRetirement(): null {
  const app = useApp();
  const previous = useRef<{ key: FeedbackKey; login: string } | null>(null);
  useLayoutEffect(() => {
    const login = appFeedbackLogin(app.session);
    const prior = previous.current;
    if (prior && login === prior.login && !app.locked && !app.signOutBusy
      && (resumeDraftOwnerFacts(app, null).checking || app.sessionRestrictionPending)) return;
    const scope = appFeedbackScope({ ...app, privacyCovered: false });
    const key = scope && feedbackDraftKey(app, scope.key);
    if (prior && prior.key.id !== key?.id) retireRetainedDraft(prior.key);
    previous.current = key && login ? { key, login } : null;
  }, [app]);
  return null;
}

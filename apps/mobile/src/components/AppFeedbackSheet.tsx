import { lazy, Suspense, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { appFeedbackScope, publishAppFeedbackRelease, useRefreshFeedbackOnActive } from '../features/appFeedbackAccess';
import { feedbackDraftKey, type FeedbackKey } from '../features/appFeedbackResume';
import { useFeedbackDestination } from '../../../../src/features/appFeedback/feedbackDestination.js';
import { useFeedbackOwner } from '../../../../src/features/appFeedback/useFeedbackOwner.js';
import { PLUS_FEEDBACK_CHOICE, usePlusChoiceHandler, type PlusTab } from '../lib/plusChooser';
import {
  readRetainedDraft, resumeDraftChapterSwitch, retainedDraftScopeIsActive, subscribeResumeDrafts,
} from '../lib/resumeDraftHolder';
import { appFeedbackLogin } from '../features/appFeedbackSession';
import { useBusinessWriter, useLoginBoundWriter } from '../lib/useBusinessWriter';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import { feedbackDestination, readAppFeedbackContext, type AppFeedbackScope } from '../services/appFeedback';
import type { MobileSessionWriter } from '../services/supabase';
import { useApp } from '../state/AppProvider';

const AppFeedbackForm = lazy(() => import('../features/AppFeedbackForm'));

// A cover only closes the form. A verification removes the whole release
// owner: a retained draft is never proof that App feedback is released. It
// only keeps "View feedback draft" in the + column for the same login and
// scope, which opens the words to copy, never to edit or send.
export function AppFeedbackSheet({ enabled, tab }: { enabled: boolean; tab: PlusTab | null }) {
  const app = useApp();
  const writer = useBusinessWriter();
  const scope = writer?.userId && writer.userId === app.session?.user?.id
    ? appFeedbackScope({ ...app, privacyCovered: false }) : null;
  const key = scope && feedbackDraftKey(app, scope.key);
  const login = appFeedbackLogin(app.session);
  const active = useSyncExternalStore(subscribeResumeDrafts, () => retainedDraftScopeIsActive(key)
    && !resumeDraftChapterSwitch(writer.userId, login).pending, () => false);
  if (!scope || !key || !active) return null;
  return <FeedbackOwner key={key.id} draftKey={key} scope={scope} writer={writer}
    tab={enabled && !app.privacyCovered ? tab : null} />;
}

function FeedbackOwner({ scope, draftKey, writer, tab }: {
  scope: AppFeedbackScope; draftKey: FeedbackKey; writer: MobileSessionWriter; tab: PlusTab | null;
}) {
  const login = useLoginBoundWriter(scope.key);
  const bound = useMemo(() => ({ ...writer, client: login.client }), [login, writer]);
  // #13905 area 6: the gateway checks this login's own session before and
  // after dispatch; the owner never outlives the login or the scope.
  const owner = useFeedbackOwner(bound, writer.userId, scope.login, scope.key);
  const read = useCallback(() => feedbackDestination(owner), [owner]);
  // Each tab visit needs fresh routing and admission, even Home → Work →
  // Home. It does not replace the draft owner or the original attempt.
  const visit = useMemo(() => tab ? { tab } : null, [tab]);
  const { destination, settled, retry } = useFeedbackDestination(visit, read);
  useRefreshFeedbackOnActive(retry);
  const requests = useRequestGeneration(visit);
  const [released, setReleased] = useState<typeof visit>(null);
  const [opened, setOpened] = useState<PlusTab | null>(null);
  // Words or an unconfirmed attempt, not a settled send's notice.
  const drafted = useSyncExternalStore(subscribeResumeDrafts, () => {
    const value = readRetainedDraft(draftKey)?.value;
    return Boolean(value && (value.words || value.attempt));
  }, () => false);
  useEffect(() => {
    // A pushed screen may have crossed a cutover or a suspension. Never
    // reuse the old + answer after coming back.
    if (!visit || destination !== 'developers') { requests.invalidate(); setReleased(null); return; }
    if (opened) { requests.invalidate(); return; }
    const ticket = requests.begin();
    void readAppFeedbackContext(owner, scope).then(
      (answer) => { if (ticket.isCurrent() && login.current()) setReleased(answer.released ? visit : null); },
      () => { if (ticket.isCurrent()) setReleased(null); },
    );
    // Only a change of owner remounts this component; the visit, the owner
    // and the route carry everything else the read depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visit, requests, owner, destination, settled, opened]);

  // A scoped draft has a recovery route even if the next read fails.
  // The form itself refuses to dispatch until a fresh context is ready.
  const ready = destination === 'developers' && released !== null && released === visit;
  const available = visit !== null && (ready || drafted);
  useEffect(() => {
    publishAppFeedbackRelease(available ? scope.key : null, !ready);
    return () => publishAppFeedbackRelease(null);
  }, [available, ready, scope.key]);
  useEffect(() => { if (!visit) setOpened(null); }, [visit]);
  const open = useCallback(() => {
    if (!tab || !login.current()) return;
    setOpened(tab);
    if (!ready) retry();
  }, [tab, login, ready, retry]);
  usePlusChoiceHandler(PLUS_FEEDBACK_CHOICE, available ? open : null);

  if (!visit || !opened) return null;
  return (
    <Suspense fallback={null}>
      <AppFeedbackForm
        scope={scope}
        tab={opened}
        close={() => setOpened(null)}
        draftKey={draftKey}
        writer={owner}
        destination={destination}
        settled={settled}
        recheck={retry}
        onAvailability={(admitted) => setReleased(admitted ? visit : null)}
      />
    </Suspense>
  );
}

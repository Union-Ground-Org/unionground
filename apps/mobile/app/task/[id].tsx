import { Redirect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { PinnedHeaderScreen, type PinnedHeaderMore } from '../../src/components/PinnedHeader';
import { Screen } from '../../src/components/ui';
import { TaskDocumentHandoffProvider } from '../../src/features/TaskDocumentHandoffProvider';
import { TaskScreenContent, useTaskCommentDropped } from '../../src/features/TaskScreen';
import { useHeldScreenScope } from '../../src/lib/heldScreenScope';
import { useNativeUi } from '../../src/lib/useNativeUi';
import { useApp } from '../../src/state/AppProvider';

// REQ-UNIONGROUND-PHONE-TASK-SCREEN-FIELDS-AS-ROWS-20261209 (#13580): a task's
// own screen (TaskScreenContent). Its title and More belong to the scope they
// were read for, as on the peer conversation screen: a sign-out, another
// account or another chapter replaces them, and a restricted session sees the
// step-up prompt and nothing of the task. The task document handoff sits above
// those branches, as on the Chapter tasks route (app/feature/[key].tsx), so a
// file picked for the task survives a session check (#13716).
export default function TaskRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { mode, session, dashboard, organizationID, sessionRestricted } = useApp();
  const { t, language } = useNativeUi();
  const scope = useHeldScreenScope(mode === 'booting', [session?.user.id, id], [organizationID, dashboard?.member.chapterID]);
  const [titled, setTitled] = useState<{ scope: string; title: string | null }>({ scope, title: null });
  const onTitle = useCallback((title: string | null) => setTitled((previous) => previous.scope === scope && previous.title === title ? previous : { scope, title }), [scope]);
  const [held, setHeld] = useState<{ scope: string; more: PinnedHeaderMore | null }>({ scope, more: null });
  const onMore = useCallback((more: PinnedHeaderMore | null) => setHeld((previous) => previous.scope === scope && previous.more === more ? previous : { scope, more }), [scope]);
  const commentDropped = useTaskCommentDropped(session?.user.id ?? null, typeof id === 'string' ? id : '');
  if (mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  const title = !sessionRestricted && titled.scope === scope ? titled.title : null;
  const more = !sessionRestricted && held.scope === scope ? held.more : null;
  return (
    <TaskDocumentHandoffProvider key={typeof id === 'string' ? id : ''}>
      <PinnedHeaderScreen title={title ?? t('Task')} screenName={title ?? t('Task')} language={language} more={more}>
        <TaskScreenContent key={scope} taskID={typeof id === 'string' ? id : ''} commentDropped={commentDropped} onTitle={onTitle} onMore={onMore} />
      </PinnedHeaderScreen>
    </TaskDocumentHandoffProvider>
  );
}

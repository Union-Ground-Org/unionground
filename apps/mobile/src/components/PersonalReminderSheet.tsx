import { lazy, Suspense, useEffect, useRef, useState, type RefObject } from 'react';
import type { PersonalReminderDraft } from '../features/PersonalReminderForm';
import { usePersonalReminderAccess } from '../features/usePersonalReminderAccess';
import { useClosedSheetWords } from '../lib/closedSheetWords';
import { usePlusChoiceHandler } from '../lib/plusChooser';
import { defineRetainedSurface } from '../lib/resumeDraftHolder';
import { useApp } from '../state/AppProvider';

const ReminderForm = lazy(() => import('../features/PersonalReminderForm'));

type ScopedDraft = { scope: string; draft: PersonalReminderDraft };
const reminderWords = defineRetainedSurface<ScopedDraft>('personal-reminder');

export function PersonalReminderSheet({ enabled }: { enabled: boolean }) {
  // The tabs and an opened page each hold one of these, one of them off. Both
  // share the kept words, so being off decides only whether this one can open.
  const access = usePersonalReminderAccess();
  const place = access.scope;
  const { mode, locked, privacyCovered, sessionRestricted } = useApp();
  // Every return to the app covers it and checks the session: nobody else has
  // come, so the words wait (#16042). So does a PIN session that is asked for
  // the password (#15526). A lock or a lost sign-in still ends them,
  // a lock also when it is opened again before the check has ended.
  const returning = !locked && (mode === 'booting'
    || (mode === 'authenticated' && access.hasBoundIdentity && (privacyCovered || sessionRestricted)));
  const wasLocked = useRef(false);
  // Only the holder knows whether a new login came from our password prompt.
  // Drop the sheet's local copy while hidden so it cannot refill a cleared entry.
  if (place === null && returning) return null;
  return <ReminderSheet enabled={enabled} place={place} locked={locked} wasLocked={wasLocked} />;
}

function ReminderSheet({ enabled, place, locked, wasLocked }: {
  enabled: boolean; place: string | null; locked: boolean; wasLocked: RefObject<boolean>;
}) {
  const scope = enabled ? place : null;
  const [opened, setOpened] = useState<string | null>(null);
  const [retained, changeRetained] = useClosedSheetWords(reminderWords, 'sheet', 'organization');
  usePlusChoiceHandler('reminder', scope ? () => setOpened(scope) : null);
  useEffect(() => {
    if (opened !== scope) setOpened(null);
    if (locked) wasLocked.current = true;
    const afterLock = wasLocked.current && place !== null;
    if (afterLock) wasLocked.current = false;
    if (retained && (afterLock || retained.scope !== place)) changeRetained(() => null);
  }, [opened, retained, scope, place, locked, wasLocked, changeRetained]);

  if (!scope || opened !== scope) return null;
  const activeDraft = retained && retained.scope === scope ? retained.draft : null;
  return (
    <Suspense fallback={null}>
      <ReminderForm
        key={scope}
        initialDraft={activeDraft}
        onDraftChange={(next) => changeRetained(() => next && { scope, draft: next })}
        close={() => setOpened(null)}
      />
    </Suspense>
  );
}

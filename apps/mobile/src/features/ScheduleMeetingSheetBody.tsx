import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Notice } from '../components/ui';
import { meetingSheetItem } from '../lib/plusSheetDrafts';
import { withReadDeadline } from '../lib/readDeadline';
import { isAuthoritativeReadRefusal } from '../lib/readRefusal';
import { needsStepUp } from '../lib/sessionRestriction';
import { useBusinessRequests, useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { loadMobileEventsHistory } from '../services/livedIn';
import { spacing } from '../theme/tokens';
import { ScheduleMeetingCard } from './ScheduleMeetingCard';

type EventsReadState = {
  scopeKey: string;
  status: 'loading' | 'ready' | 'failed' | 'refused';
};

// #13762 (area 4): Scoped Events read and ScheduleMeetingCard inside the +
// chooser bottom sheet. Reads Events before enabling the writable form, keeps
// refusal/retry and draft retirement parity with the Events desk, and confirms
// saved meetings against a real Events reload.
export function ScheduleMeetingSheetBody({
  scopeKey,
  canSchedule,
  onDismiss,
  onDashboardRefresh,
}: {
  scopeKey: string;
  canSchedule: boolean;
  onDismiss: () => void;
  onDashboardRefresh: () => Promise<void>;
}) {
  const { t } = useNativeUi();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, scopeKey);
  const [eventsRead, setEventsRead] = useState<EventsReadState>({ scopeKey, status: 'loading' });
  const [readAttempt, setReadAttempt] = useState(0);
  const readGeneration = useRef(0);

  const loadEvents = useCallback(async (forScope: string): Promise<boolean> => {
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return false;
    const generation = ++readGeneration.current;
    const current = () => generation === readGeneration.current && ticket.isCurrent();
    setEventsRead({ scopeKey: forScope, status: 'loading' });
    try {
      await withReadDeadline(loadMobileEventsHistory());
      if (!current()) return false;
      setEventsRead({ scopeKey: forScope, status: 'ready' });
      return true;
    } catch (error: unknown) {
      if (current()) {
        setEventsRead({
          scopeKey: forScope,
          status: isAuthoritativeReadRefusal(error) && !needsStepUp(error) ? 'refused' : 'failed',
        });
      }
      return false;
    }
  }, [requests]);

  useEffect(() => {
    void loadEvents(scopeKey);
    return () => { readGeneration.current += 1; };
  }, [scopeKey, readAttempt, loadEvents]);

  const activeRead = eventsRead.scopeKey === scopeKey ? eventsRead.status : 'loading';
  const eventsReady = activeRead === 'ready';
  const eventsRefused = activeRead === 'refused';
  const eventsError = activeRead === 'failed' || eventsRefused;

  return (
    <>
      {eventsError ? (
        <View style={styles.errorBox}>
          <Notice accessibilityRole="alert">{t('Meetings could not be refreshed.')}</Notice>
          <Button
            label={t('Try again')}
            variant="secondary"
            onPress={() => setReadAttempt((value) => value + 1)}
          />
        </View>
      ) : null}
      <ScheduleMeetingCard
        key={scopeKey}
        startOpen
        embedded
        freshAccess={canSchedule && eventsReady}
        accessRetired={!canSchedule || eventsRefused}
        resumeItemID={meetingSheetItem}
        onDismiss={onDismiss}
        onScheduled={async () => {
          const refreshed = await loadEvents(scopeKey);
          if (refreshed) void onDashboardRefresh();
          return refreshed;
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  errorBox: { gap: spacing.sm, marginBottom: spacing.sm },
});

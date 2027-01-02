import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { STAFF_TWO_STEP_NOTICE_TITLE, staffTwoStepSettings } from '../lib/staffTwoStepNotice';
import { withReadDeadline } from '../lib/readDeadline';
import { useNativeUi } from '../lib/useNativeUi';
import { useDashboardReading, useFailedReadRetry } from '../lib/workspaceReading';
import { loadStaffTwoStepPaused } from '../services/staffTwoStepStanding';
import { useApp } from '../state/AppProvider';
import { spacing } from '../theme/tokens';
import { Body, Button, Card, Heading } from './ui';

const twoStep = staffTwoStepSettings();

// Home notice for a staff member whose roles are paused until a second step is
// set up. Renders nothing for everyone else and while the answer is unknown.
export function StaffTwoStepNotice() {
  const { mode, session, dashboard } = useApp();
  const { t } = useNativeUi();
  const userID = session?.user.id;
  const [paused, setPaused] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const reading = useDashboardReading(dashboard);
  const check = useFailedReadRetry(readFailed);

  // Another account or mode starts from nothing.
  useEffect(() => {
    setPaused(false);
    setOpenFailed(false);
  }, [mode, userID]);

  // The standing is read again whenever Home's data is (re)loaded, so a pull to
  // refresh picks up a pause an administrator just applied or lifted. After a
  // failed read, the next check for messages reads it again.
  useEffect(() => {
    if (mode !== 'authenticated' || !userID) return undefined;
    let active = true;
    void withReadDeadline(loadStaffTwoStepPaused()).then((next) => { if (active) { setPaused(next); setReadFailed(false); } }).catch(() => { if (active) setReadFailed(true); });
    return () => { active = false; };
  }, [mode, userID, reading, check]);

  if (!paused) return null;
  return (
    <Card>
      <View style={styles.stack}>
        <Heading level={3}>{t(STAFF_TWO_STEP_NOTICE_TITLE)}</Heading>
        <Body muted>{t(twoStep.body)}</Body>
        <Button
          label={t(twoStep.action)}
          variant="secondary"
          onPress={() => {
            setOpenFailed(false);
            void Linking.openURL(twoStep.url).catch(() => setOpenFailed(true));
          }}
        />
        {openFailed ? <Body accessibilityRole="alert">{t(twoStep.openFailed)}</Body> : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.sm },
});

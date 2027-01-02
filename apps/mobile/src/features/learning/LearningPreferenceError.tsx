import { useContext } from 'react';
import { StyleSheet } from 'react-native';
import { Text } from '../../components/Text';
import { useOutcomeAnnouncement } from '../../components/ui';
import { AppCoverContext } from '../../lib/appCover';
import { NoticeAnnouncementsDeferred } from '../../lib/hatSwitchCover';
import { useTheme } from '../../theme/ThemeProvider';
import { typeface } from '../../theme/typeface';
import { useLearningCopy } from './useLearningContent';

type PreferenceError = { reason: 'hideError' | 'restoreError' | 'homeUnchanged' | 'homeUnconfirmed' | 'practice' };

// The lock and session check cover a still-mounted page. Defer the same
// outcome instead of clearing and replaying it each time the cover lifts.
export function LearningPreferenceError({ reason }: PreferenceError) {
  const covered = useContext(AppCoverContext) !== 'none';
  const deferred = useContext(NoticeAnnouncementsDeferred);
  return (
    <NoticeAnnouncementsDeferred.Provider value={covered || deferred}>
      <RetryLine reason={reason} />
    </NoticeAnnouncementsDeferred.Provider>
  );
}

function RetryLine({ reason }: PreferenceError) {
  const theme = useTheme();
  const message = useLearningCopy()[reason];
  // DemoPracticeNotice already speaks through the system alert.
  const practice = reason === 'practice';
  useOutcomeAnnouncement(practice ? null : message);
  return <Text accessibilityRole={practice ? undefined : 'alert'} style={[styles.error, { color: theme.destructive }]}>{message}</Text>;
}

const styles = StyleSheet.create({
  error: { fontSize: 14, lineHeight: 19, ...typeface.control },
});

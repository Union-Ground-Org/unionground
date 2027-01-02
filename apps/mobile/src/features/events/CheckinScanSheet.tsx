import { ScrollView, StyleSheet, View } from 'react-native';
import { Modal } from '../../components/AdaptiveModal';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../../components/Text';
import { Button } from '../../components/ui';
import { useReduceMotion } from '../../lib/reduceMotion';
import { useNativeUi } from '../../lib/useNativeUi';
import { useTheme } from '../../theme/ThemeProvider';
import { typography } from '../../theme/tokens';
import { CheckinCamera } from './CheckinCamera';

// REQ-UNIONGROUND-PHONE-EVENT-CHECK-IN-STATION-20261218 (#14589): the events
// desk's Scan reads one member's code with the camera and closes; the desk
// then checks that code in with the same write as the typed field, and shows
// its result or refusal on the event's card. Close returns to the desk.
type Props = {
  eventTitle: string;
  onCode: (token: string) => void;
  onClose: () => void;
  // False when the sheet comes back after the resume re-check (no slide).
  animated?: boolean;
};

export function CheckinScanSheet({ eventTitle, onCode, onClose, animated = true }: Props) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  return (
    <Modal visible animationType={reduceMotion || !animated ? 'none' : 'slide'} presentationStyle="pageSheet" supportedOrientations={['portrait', 'landscape']} onRequestClose={onClose}>
      <View style={[styles.page, { backgroundColor: theme.background, paddingBottom: insets.bottom }]} accessibilityViewIsModal>
        <ScrollView contentContainerStyle={styles.scroll}>
          <Text style={[styles.title, { color: theme.foreground }]} accessibilityRole="header">{t('Scan a check-in code')}</Text>
          <Text style={[styles.body, { color: theme.mutedForeground }]}>{eventTitle}</Text>
          <CheckinCamera scanning onCode={onCode} />
          <Button variant="secondary" label={t('Close')} onPress={onClose} />
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  scroll: { padding: 20, gap: 16 },
  title: { ...typography.heading, fontSize: 24 },
  body: { ...typography.body, fontSize: 16, lineHeight: 22 },
});

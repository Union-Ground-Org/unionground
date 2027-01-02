import { Redirect } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { OfflineAvailabilityScreen } from '../src/features/OfflineAvailabilityScreen';
import { usePhoneFeatureReleased, usePhoneFeatureReleaseReadFinished } from '../src/services/phoneFeatureRelease';
import { useTheme } from '../src/theme/ThemeProvider';

// #12991: the offline guides are held until they are released. Every
// link here is hidden meanwhile; a person who still reaches this route (an old
// link) waits for the first release read and is then sent to the start. The
// route acts only once that read answers or fails (8 s deadline), never on the
// answer saved on the phone alone (#13133); a failed read then keeps the saved
// answer, so released guides still open with no connection.
export default function OfflineRoute() {
  const theme = useTheme();
  const readFinished = usePhoneFeatureReleaseReadFinished();
  const released = usePhoneFeatureReleased('phone_offline_and_low_data');
  if (!readFinished) return <View style={[styles.held, { backgroundColor: theme.background }]}><ActivityIndicator color={theme.primary} /></View>;
  if (released) return <OfflineAvailabilityScreen />;
  return <Redirect href="/" />;
}

const styles = StyleSheet.create({
  held: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});

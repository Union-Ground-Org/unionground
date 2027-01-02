import { Redirect, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { nativeQuickActionDestinationPath } from '../../src/services/nativeQuickActionRoutes';
import { usePhoneFeatureReleased, usePhoneFeatureReleaseReadFinished } from '../../src/services/phoneFeatureRelease';
import { useApp } from '../../src/state/AppProvider';
import { useTheme } from '../../src/theme/ThemeProvider';

export default function NativeQuickActionScreen() {
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const { mode } = useApp();
  const theme = useTheme();
  const identifier = Array.isArray(id) ? null : id;
  const destination = nativeQuickActionDestinationPath(identifier);
  // #12991: home-screen icon shortcuts, Android shortcut links and Siri
  // shortcuts all land here. While they are held the app opens and nothing is
  // routed. The route waits for the first release read to answer or fail (8 s
  // deadline), never acting on the answer saved on the phone: a cold launch
  // just after the release is not taken for held, nor one just after a hold
  // for released (#13133).
  const readFinished = usePhoneFeatureReleaseReadFinished();
  const released = usePhoneFeatureReleased('phone_widgets_and_shortcuts');

  if (!destination || (readFinished && !released)) return <Redirect href="/" />;
  if (mode === 'booting' || !readFinished) {
    return (
      <View style={[styles.center, { backgroundColor: theme.background }]}>
        <ActivityIndicator color={theme.primary} />
      </View>
    );
  }
  if (mode === 'signedOut') {
    return <Redirect href={{ pathname: '/sign-in', params: { quickAction: identifier } }} />;
  }
  if (mode === 'mfaRequired') {
    return <Redirect href={{ pathname: '/mfa-challenge', params: { quickAction: identifier } }} />;
  }
  return <Redirect href={destination as never} />;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});

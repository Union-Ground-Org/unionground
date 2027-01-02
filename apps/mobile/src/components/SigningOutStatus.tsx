import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { queueAccessibilityAnnouncement } from '../lib/announce';
import { nativeUiText } from '../lib/nativeUiCopy';
import { useHatSwitchCover } from '../lib/hatSwitchCover';
import { useOutcomeAnnouncement } from '../lib/outcomeAnnouncement';
import { deviceLanguage } from '../lib/storeDemoCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { localizeSignOutMessage } from '../services/signOutFailure';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { elevation } from '../theme/elevation';
import { radii, spacing } from '../theme/tokens';
import { Body, Button } from './ui';

/** What the app's cover says from the confirmed press until a sign-out is settled (#16275). */
export function SigningOutStatus() {
  const theme = useTheme();
  const { privacyCoverLanguage } = useApp();
  // Kept from the first moment: the saved language goes with the session.
  const [label] = useState(() => nativeUiText(privacyCoverLanguage ?? deviceLanguage())('Signing out…'));
  // An iPhone does not read a live region.
  useEffect(() => (Platform.OS === 'ios' ? queueAccessibilityAnnouncement(label, 'signing-out') : undefined), [label]);
  return (
    <View style={styles.status} accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityLiveRegion="polite">
      <ActivityIndicator color={theme.primary} />
      <Body muted>{label}</Body>
    </View>
  );
}

/**
 * A sign-out that failed, said over whatever page comes back and until it is
 * closed: the line on Settings moves out of view while that page loads. It
 * goes by itself when the session ends after all. The lock and the two-step
 * screen show the same words in their own place.
 */
export function SignOutFailedPanel({ signingOut }: { signingOut: boolean }) {
  const { mode, locked, privacyCovered, signOutError, signOutBusy, storeDemo, storeDemoExitBusy } = useApp();
  const switching = useHatSwitchCover().active !== null;
  const { t, catalogLabel } = useNativeUi();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  // Only a sign-out tried since this person signed in: `signOutError` also
  // carries clean-up messages.
  const [tries, setTries] = useState(0);
  const [open, setOpen] = useState(false);
  // No cover comes down for a sign-out in the store demo, so `signingOut` does
  // not tell of it. Exit demo and a role switch sign out there as well, and say
  // what became of it themselves: what it is, is known only as it begins.
  const trying = signingOut || (storeDemo && signOutBusy && mode !== 'signedOut');
  const [wasTrying, setWasTrying] = useState(false);
  if (trying !== wasTrying) {
    setWasTrying(trying);
    if (trying) {
      const asked = signingOut || (!storeDemoExitBusy && !switching);
      setOpen(asked);
      if (asked) setTries(tries + 1);
    }
  }
  const words = open && !trying && signOutError && mode === 'authenticated' && !locked && !privacyCovered
    ? localizeSignOutMessage(signOutError, catalogLabel) : null;
  // On an iPhone the Sign out card on Settings says it. Once for each try: a
  // lock that comes and goes does not say it again.
  useOutcomeAnnouncement(Platform.OS === 'ios' ? null : words, `try:${tries}`);
  if (!words) return null;
  return (
    <View testID="sign-out-failed-panel"
      style={[styles.panel, elevation.level3, { backgroundColor: theme.card, borderColor: theme.border, bottom: insets.bottom + spacing.xl }]}>
      <ScrollView style={styles.words}><Body accessibilityRole="alert">{words}</Body></ScrollView>
      <Button label={t('Close')} variant="secondary" onPress={() => setOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute', left: spacing.md, right: spacing.md, maxHeight: '55%',
    borderWidth: 1, borderRadius: radii.cardRadius, padding: spacing.lg, gap: spacing.sm,
  },
  words: { flexGrow: 0 },
  status: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
});

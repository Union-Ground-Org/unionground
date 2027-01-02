import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';

import { Text } from './Text';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { useNativeUi } from '../lib/useNativeUi';
import { startAuthenticatedScreenProtection } from '../services/screenProtection';
import { useTheme } from '../theme/ThemeProvider';
import { radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

const SCREENSHOT_NOTICE_MS = 4_000;

// The session owns capture protection. canShow only controls the feedback.
export function ProtectedScreenshotNotice({ canShow }: { canShow: boolean }) {
  const [notice, setNotice] = useState<string | null>(null);
  const dismiss = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { language } = useNativeUi();
  const { top } = useSafeAreaInsets();
  const theme = useTheme();
  const announce = useAccessibilityAnnouncementQueue(canShow ? 'protected-screenshot' : 'protected-screenshot-hidden');

  const onScreenshot = useEffectEvent(() => {
    if (!canShow || dismiss.current !== null) return;
    const message = language === 'es'
      ? 'Las capturas de pantalla están bloqueadas para proteger la privacidad de los trabajadores.'
      : "Screenshots are blocked to protect workers' privacy.";
    setNotice(message);
    announce(message);
    dismiss.current = setTimeout(() => {
      dismiss.current = null;
      setNotice(null);
    }, SCREENSHOT_NOTICE_MS);
  });

  useEffect(() => startAuthenticatedScreenProtection(() => onScreenshot()), []);
  useEffect(() => {
    if (!canShow) setNotice(null);
    return () => {
      if (dismiss.current === null) return;
      clearTimeout(dismiss.current);
      dismiss.current = null;
    };
  }, [canShow]);

  if (!canShow || !notice) return null;
  // Expo only delivers feedback on iOS. Attach to its window so an open
  // native modal cannot hide the notice, while leaving that modal interactive.
  return <FullWindowOverlay unstable_accessibilityContainerViewIsModal={false}>
    <View pointerEvents="none" style={[styles.frame, { top: top + spacing.md }]}>
      <Text style={[styles.message, { color: theme.cardForeground, backgroundColor: theme.card, borderColor: theme.border }]}>
        {notice}
      </Text>
    </View>
  </FullWindowOverlay>;
}

const styles = StyleSheet.create({
  frame: { position: 'absolute', left: spacing.lg, right: spacing.lg, alignItems: 'center' },
  message: { maxWidth: 360, fontSize: 15, ...typeface.control, borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, overflow: 'hidden' },
});

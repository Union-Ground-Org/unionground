import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Body, Button } from './ui';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';
import { nativeUiText, type NativeUiKey } from '../lib/nativeUiCopy';
import { deviceLanguage } from '../lib/storeDemoCopy';
import { useApp } from '../state/AppProvider';

export function SessionCheckStatus({ label, onRetry, busy = false }: { label: NativeUiKey; onRetry(): Promise<boolean>; busy?: boolean }) {
  const theme = useTheme();
  const { privacyCoverLanguage } = useApp();
  const t = nativeUiText(privacyCoverLanguage ?? deviceLanguage());
  const progressLabel = t(label);
  const [delayed, setDelayed] = useState(false);
  const [pending, setPending] = useState(false);
  const checking = busy || pending;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const timer = setTimeout(() => setDelayed(true), 5_000);
    return () => { mounted.current = false; clearTimeout(timer); };
  }, []);
  return (
    <View style={styles.status}>
      <View accessible accessibilityRole="progressbar" accessibilityLabel={progressLabel} accessibilityLiveRegion="polite">
        <ActivityIndicator color={theme.primary} />
        <Body muted>{progressLabel}</Body>
      </View>
      {delayed ? <>
        <View accessible accessibilityLiveRegion="polite">
          <Body muted>{t('This check is taking longer than expected. Check your connection and retry.')}</Body>
        </View>
        <Button label={checking ? t('Retrying…') : t('Retry')} busy={checking} disabled={checking} onPress={() => {
          setPending(true);
          void onRetry().catch(() => false).finally(() => { if (mounted.current) setPending(false); });
        }} />
      </> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  status: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
});

import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SystemBButtons } from '../../src/theme/buttonSystem';
import { PinnedHeaderScreen } from '../../src/components/PinnedHeader';
import { PinnedHeaderTitle } from '../../src/components/PinnedHeaderTitle';
import { contentStartInset, useNativeTabContentInset } from '../../src/lib/chrome';
import { CompassPanel } from '../../src/components/CompassPanel';
import { useLocalSearchParams } from 'expo-router';
import { useApp } from '../../src/state/AppProvider';
import { useNativeUi } from '../../src/lib/useNativeUi';
import { useTheme } from '../../src/theme/ThemeProvider';
import { usePinnedHeaderChrome } from '../../src/components/PinnedHeader';

// The Guide is a dock root: no Back control, and its composer rests above the
// native tab bar rather than the bare safe area.
export default function GuideScreen() {
  const { language, t } = useNativeUi();
  return <SystemBButtons><PinnedHeaderScreen screenName={t('Guide')} language={language} onBack={null}><GuideScreenContent /></PinnedHeaderScreen></SystemBButtons>;
}

function GuideScreenContent() {
  const insets = useSafeAreaInsets();
  const bottomInset = useNativeTabContentInset();
  const theme = useTheme();
  const pinned = usePinnedHeaderChrome();
  // The screen that opened the Guide, when it named one (#14107).
  const { from, thread } = useLocalSearchParams<{ from?: string; thread?: string }>();
  const origin = typeof from === 'string' && from ? from : null;
  // CompassPanel scopes itself to the signed-in identity, so a session check
  // (booting) keeps the typed question instead of remounting the panel. Its
  // messages scroll inside it, below its top padding, so the title stays
  // painted above that inner scroll and nothing passes under it.
  const topPad = pinned?.contentInset ?? contentStartInset(insets.top);
  return (
    <View style={[styles.host, { backgroundColor: theme.background, paddingLeft: insets.left, paddingRight: insets.right }]}>
      <CompassPanel topPad={topPad} bottomSafeArea={bottomInset} origin={origin} thread={typeof thread === 'string' && thread ? thread : null} />
      <PinnedHeaderTitle chrome={pinned} />
    </View>
  );
}

const styles = StyleSheet.create({ host: { flex: 1 } });

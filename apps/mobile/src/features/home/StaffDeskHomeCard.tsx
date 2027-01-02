// REQ-UG-LOVABLE-NATIVE-SCREENS-BATCH-C-PORT-20261103: the Batch C
// role Home opens with the desk of the role the person is working as ("STEWARD
// DESK · Casework"), so a staff member reaches their desk from Home without
// the drawer. Live Home had no route to the desk at all. The card shows the
// role, the desk's work noun and what the desk holds; it shows no counts,
// because the live desk supplies none here and the card never invents them.
// A person holding several staff roles sees it once they choose one, and only
// when their assignment has the scope that desk needs.

import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View, type TextStyle } from 'react-native';
import { Text } from '../../components/Text';
import { useWordFit } from '../../components/useWordFit';
import type { WordFitFace } from '../../lib/wordFit';

import { FEATURE_TITLES, canOpenFeature } from '../../lib/featureCatalog';
import { LIVE_STAFF_DESK_LINES, LIVE_STAFF_DESK_NAMES, liveStaffDeskEyebrow, staffDeskHomeRole, type LiveStaffRole } from '../../lib/hatFunctions';
import { nativeCatalogLabel, nativeUiText, type NativeLanguage } from '../../lib/nativeUiCopy';
import { useNativeUi } from '../../lib/useNativeUi';
import { haptics } from '../../services/haptics';
import { useApp } from '../../state/AppProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../../theme/tokens';
import { elevation } from '../../theme/elevation';

import { typeface } from '../../theme/typeface';

// #15032: the kicker is left off when it would say the card's title again
// ("ESCRITORIO DE CASOS" over "Escritorio de casos"; "ADVISOR DESK" over
// "Advisor desk"), so the card names its desk once. #15104: the two are
// compared as a reader sees them, so a decomposed accent, a non-breaking space
// or a stray space in a catalogue edit cannot bring the repeat back.
const asRead = (text: string, locale: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase(locale);
export function deskCardEyebrow(kicker: string, title: string, locale: string): string | null {
  return asRead(kicker, locale) === asRead(title, locale) ? null : kicker;
}

// The saved member language (#8302); role, desk and line are app-owned copy.
export function staffDeskCardCopy(role: LiveStaffRole, language: NativeLanguage, locale: string) {
  const kicker = language === 'en' ? liveStaffDeskEyebrow(role)
    : nativeUiText(language)(LIVE_STAFF_DESK_NAMES[role]).toLocaleUpperCase(locale);
  const title = nativeCatalogLabel(language, FEATURE_TITLES[role]);
  return { eyebrow: deskCardEyebrow(kicker, title, locale), title, line: nativeCatalogLabel(language, LIVE_STAFF_DESK_LINES[role]) };
}

export function StaffDeskHomeCard() {
  const router = useRouter();
  const theme = useTheme();
  const { t, language, locale } = useNativeUi();
  const { mode, sessionRestricted, chosenStaffRole, authorizedRoles, chapterRoles, organizationRoles } = useApp();
  const role = staffDeskHomeRole({ mode, sessionRestricted, chosenStaffRole, authorizedRoles });
  // The card offers only a desk its destination will open: the same scope
  // check FeatureScreen runs, so an organization-only Steward or Coordinator
  // grant (those desks need chapter scope) gets no card that would refuse.
  if (!role || !canOpenFeature(mode, role, chapterRoles, organizationRoles)) return null;
  const { eyebrow, title, line } = staffDeskCardCopy(role, language, locale);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[eyebrow, title, line].filter(Boolean).join('. ')}
      accessibilityHint={t('Opens your desk.')}
      onPress={() => { void haptics.select(); router.push(`/feature/${role}` as never); }}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: pressed ? theme.secondary : theme.card, borderColor: pressed ? theme.primary : theme.border },
      ]}
    >
      <View style={styles.copy}>
        {/* #14829 area 1: each line grows only while its longest word fits, so
            nothing splits mid-word at the largest text ("COORDINADO / R/A"). */}
        {eyebrow ? <FitLine text={eyebrow} metrics={styles.eyebrow} face="caps" color={theme.primary} /> : null}
        <FitLine text={title} metrics={styles.title} face="heading" color={theme.cardForeground} />
        <FitLine text={line} metrics={styles.line} face="body" color={theme.mutedForeground} />
      </View>
      <Ionicons name="chevron-forward" size={18} color={theme.mutedForeground} accessibilityElementsHidden />
    </Pressable>
  );
}

function FitLine({ text, metrics, face, color }: { text: string; metrics: TextStyle & { fontSize: number; lineHeight: number }; face: WordFitFace; color: string }) {
  const fit = useWordFit(true, text, metrics, face);
  return <Text onLayout={fit.onLayout} allowFontScaling={fit.allowFontScaling} style={[metrics, { color }, fit.style]}>{text}</Text>;
}

const styles = StyleSheet.create({
  card: {
    minHeight: minimumTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radii.cardRadius,
    borderWidth: StyleSheet.hairlineWidth,
    // Record 12862 (android-vp-093): the Card and summary panel inset, so the
    // stacked Home surfaces share one text edge.
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    ...elevation.level1,
  },
  copy: { flex: 1, gap: 2 },
  eyebrow: { fontSize: 11, lineHeight: 15, ...typeface.controlStrong, letterSpacing: 1.2 },
  title: { fontSize: 18, lineHeight: 24, ...typeface.heading },
  line: { fontSize: 14, lineHeight: 20, ...typeface.bodyMedium },
});

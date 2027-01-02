import { StyleSheet, View } from 'react-native';

import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, resolveTheme, spacing, themeOptions } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { Text } from './Text';
import { Body, Card, Heading } from './ui';

// Union Ground is the only theme: there is nothing to pick, so the section
// states the theme. The app is light only, so it shows one swatch.
export function ThemeSection() {
  const { t, catalogLabel } = useNativeUi();
  const theme = useTheme();
  const option = themeOptions[0]!;
  const light = resolveTheme(option.key);
  return (
    <Card>
      <Heading level={2}>{t("App theme")}</Heading>
      <View
        accessible
        accessibilityRole="text"
        accessibilityLabel={`${catalogLabel(option.label)}. ${catalogLabel(option.description)}`}
        style={[styles.themeOption, { backgroundColor: theme.card, borderColor: theme.primary }]}
      >
        {[light].map((swatch) => (
          <View key={swatch.appearance} style={[styles.themeSwatch, { backgroundColor: swatch.background, borderColor: swatch.border }]}>
            <View style={[styles.themeSwatchPrimary, { backgroundColor: swatch.primary }]} />
            <View style={[styles.themeSwatchAccent, { backgroundColor: swatch.accent }]} />
          </View>
        ))}
        <View style={styles.flex}>
          <Text style={[styles.themeTitle, { color: theme.foreground }]}>{catalogLabel(option.label)}</Text>
          <Body muted>{t('Union Ground is the theme on every desk you can open on this phone.')} {catalogLabel(option.description)}</Body>
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  themeOption: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderWidth: 1, borderRadius: radii.md, padding: spacing.md },
  themeSwatch: { width: minimumTouchTarget, height: minimumTouchTarget, borderWidth: 1, borderRadius: radii.sm, overflow: 'hidden', padding: 5, justifyContent: 'flex-end', gap: 3 },
  themeSwatchPrimary: { height: 13, borderRadius: 4 },
  themeSwatchAccent: { width: 16, height: 5, borderRadius: radii.pill, alignSelf: 'flex-end' },
  themeTitle: { fontSize: 16, lineHeight: 22, ...typeface.heading },
});

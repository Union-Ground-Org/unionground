import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from './Text';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { PULSE_HEALTH_BANDS } from '../lib/pulseCatalog';
import { useTextScale } from '../lib/textScale';
import { WORD_FIT_GLYPH_EM, wordFitMultiplier } from '../lib/wordFit';
import { useTheme } from '../theme/ThemeProvider';
import { pulsePalette } from '../theme/pulsePalette';
import { spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

// Record #12818, ios-advisor-026,
// android-steward-218, ios-steward-561, ios-steward-614: the five score bands'
// key sits inside the card it explains, on one row of five, each a dot in its
// band colour over its name and its
// range. It replaces the key that floated above the card and the run-on
// sentence of ranges.
//
// REQ-UNIONGROUND-PULSE-CHARTING-REMAINING-20261218 (#14614): past this text
// size five names in a row of five are too small to read, so the key is a list:
// a band a line, its name and range at the reader's own size. Where the longest
// name and a range do not fit side by side, every range goes under its name; the
// text stops growing only where a name would no longer stay whole (iPhone Duo
// closed: "Preocu / pante").
const LIST_TEXT_SCALE = 1.3;
// Equal-width digits measure 0.68 em a character in Public Sans.
const RANGE_GLYPH_EM = 0.72;

export function PulseBandLegend({ language }: { language: NativeLanguage }) {
  const theme = useTheme();
  const tiers = pulsePalette(theme).tiers;
  const textScale = useTextScale();
  const [listWidth, setListWidth] = useState(0);
  const spoken = PULSE_HEALTH_BANDS.map(({ min, max, label }) => `${label[language]} ${min}–${max}`).join(', ');
  if (textScale > LIST_TEXT_SCALE) {
    const column = listWidth - styles.dot.width - spacing.sm;
    const longest = (words: string[]) => Math.max(...words.map((word) => word.length));
    const nameEm = longest(PULSE_HEALTH_BANDS.map(({ label }) => label[language])) * styles.name.fontSize * WORD_FIT_GLYPH_EM.body;
    const rangeEm = longest(PULSE_HEALTH_BANDS.map(({ min, max }) => `${min}–${max}`)) * styles.range.fontSize * RANGE_GLYPH_EM;
    const under = listWidth > 0 && (nameEm + rangeEm) * textScale + spacing.sm > column;
    const cap = Math.min(...PULSE_HEALTH_BANDS.map(({ label }) => wordFitMultiplier(label[language], styles.name.fontSize, column) ?? textScale));
    const fitted = cap < textScale;
    const size = (text: { fontSize: number; lineHeight: number }) => fitted ? { fontSize: text.fontSize * cap, lineHeight: text.lineHeight * cap } : null;
    return (
      <View testID="pulse-band-key" accessible accessibilityLabel={spoken} style={styles.list} onLayout={({ nativeEvent }) => setListWidth(nativeEvent.layout.width)}>
        {PULSE_HEALTH_BANDS.map(({ min, max, label }, index) => (
          <View key={min} style={styles.line}>
            <View style={[styles.dot, { backgroundColor: tiers[index] }]} />
            <View style={under ? styles.under : styles.beside}>
              <Text allowFontScaling={!fitted} style={[styles.name, under ? null : styles.listName, { color: theme.foreground }, size(styles.name)]}>{label[language]}</Text>
              <Text allowFontScaling={!fitted} style={[styles.range, { color: theme.mutedForeground }, size(styles.range)]}>{`${min}–${max}`}</Text>
            </View>
          </View>
        ))}
      </View>
    );
  }
  return (
    <View testID="pulse-band-key" accessible accessibilityLabel={spoken} style={styles.row}>
      {PULSE_HEALTH_BANDS.map(({ min, max, label }, index) => (
        <View key={min} style={styles.band}>
          <View style={[styles.dot, { backgroundColor: tiers[index] }]} />
          <Text style={[styles.name, { color: theme.foreground }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{label[language]}</Text>
          <Text style={[styles.range, { color: theme.mutedForeground }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>{`${min}–${max}`}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.xs },
  band: { flex: 1, alignItems: 'center', gap: 2, minWidth: 0 },
  list: { gap: spacing.xs },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  beside: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  under: { flex: 1 },
  listName: { flex: 1 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  name: { fontSize: 12, lineHeight: 16, ...typeface.controlStrong },
  range: { fontSize: 11, lineHeight: 15, ...typeface.control, fontVariant: ['tabular-nums'] },
});

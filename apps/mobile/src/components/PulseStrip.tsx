import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, View } from 'react-native';

import { useRevealAboveKeyboard } from './ScreenKeyboardReveal';
import { TabTools, ToolLabel, type ToolIcon } from './TabTool';
import { Text, TextInput } from './Text';
import { Body, Button, Card } from './ui';
import type { PulseChartStyle } from '../lib/pulseStrip';
import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

const PULSE_ICONS: Record<'search' | 'week' | 'columns' | 'trend', ToolIcon> = { search: 'search', week: 'calendar-outline', columns: 'bar-chart-outline', trend: 'trending-up' };

// #13762 (area 3): Pulse's own controls in a strip just above the tabs:
// Search, This week, and Columns or Trend (when at least one chart can switch).
export function PulseStrip({
  searchOpen,
  onToggleSearch,
  weekOpen,
  onToggleWeek,
  chartStyle,
  showChartSwitch,
  onSelectChartStyle,
}: {
  searchOpen: boolean;
  onToggleSearch: () => void;
  weekOpen: boolean;
  onToggleWeek: () => void;
  chartStyle: PulseChartStyle;
  showChartSwitch: boolean;
  onSelectChartStyle: (next: PulseChartStyle) => void;
}) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const chip = (id: keyof typeof PULSE_ICONS, label: string, selected: boolean, onPress: () => void) => (
    <Pressable
      key={id}
      testID={`pulse-strip-${id}`}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: selected ? theme.primary : pressed ? theme.muted : theme.card, borderColor: selected ? theme.primary : theme.border },
      ]}
    >
      <ToolLabel icon={PULSE_ICONS[id]} selected={selected}>
        <Text
          maxFontSizeMultiplier={1.5}
          style={[styles.word, { color: selected ? theme.primaryForeground : theme.foreground }]}
        >
          {label}
        </Text>
      </ToolLabel>
    </Pressable>
  );

  return (
    <TabTools testID="pulse-strip">
      {chip('search', t('Search'), searchOpen, onToggleSearch)}
      {chip('week', t('This week'), weekOpen, onToggleWeek)}
      {showChartSwitch ? chip('columns', t('Columns'), chartStyle === 'columns', () => { if (chartStyle !== 'columns') onSelectChartStyle('columns'); }) : null}
      {showChartSwitch ? chip('trend', t('Trend'), chartStyle === 'trend', () => { if (chartStyle !== 'trend') onSelectChartStyle('trend'); }) : null}
    </TabTools>
  );
}

type SearchFieldInstance = TextInput;

/** Inline search input opened by the Pulse strip's Search control. */
export function PulseSearchField({ value, onChangeText, onClose }: {
  value: string;
  onChangeText: (next: string) => void;
  onClose: () => void;
}) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const placeholder = t('Search Pulse charts');
  const input = useRef<SearchFieldInstance>(null);
  const { bringIntoView, reveal, release } = useRevealAboveKeyboard();
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    // Wait for the screen's scroll to settle before the keyboard moves it.
    bringIntoView(field, () => {
      if (input.current !== field) return;
      field.focus();
      AccessibilityInfo.sendAccessibilityEvent(field, 'focus');
    });
    return () => release(field);
  }, [bringIntoView, release]);
  return (
    <View style={[styles.searchRow, { backgroundColor: theme.input, borderColor: theme.border }]}>
      <TextInput
        ref={input}
        onFocus={() => reveal(input.current)}
        onBlur={() => release(input.current)}
        accessibilityLabel={placeholder}
        placeholder={placeholder}
        placeholderTextColor={theme.quietForeground}
        value={value}
        onChangeText={onChangeText}
        keyboardAppearance={theme.appearance}
        selectionColor={theme.primary}
        style={[styles.searchInput, { color: theme.foreground }]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('Close')}
        onPress={onClose}
        style={styles.searchClose}
      >
        <Text accessibilityElementsHidden importantForAccessibility="no" style={[styles.searchCloseGlyph, { color: theme.mutedForeground }]}>×</Text>
      </Pressable>
    </View>
  );
}

/** Honest search verdict when no displayed Pulse chart matched the query. */
export function PulseSearchEmptyState({ query, loading, incomplete, onReset }: {
  query: string;
  loading: boolean;
  incomplete: boolean;
  onReset: () => void;
}) {
  const { t } = useNativeUi();
  const message = incomplete
    ? t('Some Pulse charts didn’t load, so matching results may be incomplete.')
    : loading
      ? t('Some Pulse charts are still loading.')
      : t('No Pulse charts match “{query}”.', { query: query.trim() });
  return (
    <Card>
      <Body muted>{message}</Body>
      <Button label={t('Show all charts')} variant="secondary" onPress={onReset} />
    </Card>
  );
}

const styles = StyleSheet.create({
  chip: {
    minWidth: minimumTouchTarget,
    minHeight: minimumTouchTarget,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    // A keyline keeps the chip clear of the iPhone's accessory glass and, on
    // Android, of the white cards it floats over.
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  word: { fontSize: 14, lineHeight: 19, ...typeface.controlStrong, textAlign: 'center' },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: minimumTouchTarget,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
  },
  searchInput: { flex: 1, minHeight: minimumTouchTarget, fontSize: 15, lineHeight: 20, paddingVertical: spacing.xs },
  searchClose: { width: minimumTouchTarget, height: minimumTouchTarget, alignItems: 'center', justifyContent: 'center' },
  searchCloseGlyph: { fontSize: 20, lineHeight: 22, ...typeface.controlStrong },
});

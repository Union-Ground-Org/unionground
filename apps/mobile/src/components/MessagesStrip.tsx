import { Pressable, StyleSheet } from 'react-native';

import { TabTools, ToolLabel, type ToolIcon } from './TabTool';
import { Text } from './Text';
import { messageInboxCopy } from '../lib/messageInboxCopy';
import type { MessagesStripFilter } from '../lib/messagesStrip';
import { useNativeUi } from '../lib/useNativeUi';
import { haptics } from '../services/haptics';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

const MESSAGE_ICONS: Record<MessagesStripFilter, ToolIcon> = { all: 'file-tray-full-outline', dms: 'mail-outline', mentions: 'at' };

// #13762 (area 2): Messages' own controls in a strip just above the tabs.
// Matches WorkKindStrip's 48-point pills, selected state and font scaling.
export function MessagesStrip({ options, selected, onSelect }: {
  options: readonly MessagesStripFilter[];
  selected: MessagesStripFilter | null;
  onSelect: (next: MessagesStripFilter) => void;
}) {
  const { language, t } = useNativeUi();
  const theme = useTheme();
  const labelFor = (value: MessagesStripFilter): string => (
    value === 'all' ? messageInboxCopy[language].filters.all
      : value === 'dms' ? t('DMs')
        : t('Mentions')
  );
  return (
    <TabTools testID="messages-strip">
      {options.map((value) => {
        const active = value === selected;
        const label = labelFor(value);
        return (
          <Pressable
            key={value}
            testID={`messages-strip-${value}`}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected: active }}
            onPress={() => {
              if (!active) {
                void haptics.select();
                onSelect(value);
              }
            }}
            style={({ pressed }) => [
              styles.chip,
              { backgroundColor: active ? theme.primary : pressed ? theme.muted : theme.card, borderColor: active ? theme.primary : theme.border },
            ]}
          >
            <ToolLabel icon={MESSAGE_ICONS[value]} selected={active}>
              <Text
                maxFontSizeMultiplier={1.5}
                style={[styles.word, { color: active ? theme.primaryForeground : theme.foreground }]}
              >
                {label}
              </Text>
            </ToolLabel>
          </Pressable>
        );
      })}
    </TabTools>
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
});

import { Ionicons } from '@expo/vector-icons';
import { useContext, type ComponentProps, type PropsWithChildren } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { SideTools } from '../lib/sideTabTools';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

export function TabTools({ children, testID }: PropsWithChildren<{ testID: string }>) {
  const vertical = useContext(SideTools);
  return (
    <ScrollView
      testID={testID}
      horizontal={!vertical}
      scrollsToTop={false}
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="never"
      showsHorizontalScrollIndicator={false}
      style={vertical ? styles.side : styles.bottom}
      contentContainerStyle={styles.tools}
    >
      {children}
    </ScrollView>
  );
}

export type ToolIcon = ComponentProps<typeof Ionicons>['name'];

// Retain the button's translated name and selected state in both layouts.
export function ToolLabel({ icon, selected, children }: PropsWithChildren<{
  icon: ToolIcon; selected: boolean;
}>) {
  const vertical = useContext(SideTools);
  const theme = useTheme();
  return vertical ? (
    <Ionicons name={icon} size={22} color={selected ? theme.primaryForeground : theme.primary}
      accessible={false} allowFontScaling={false} />
  ) : children;
}

const styles = StyleSheet.create({
  side: { flexGrow: 0, flexShrink: 1, width: minimumTouchTarget, borderRadius: radii.pill },
  bottom: { flexGrow: 0, maxWidth: '100%', height: minimumTouchTarget, borderRadius: radii.pill },
  tools: { gap: spacing.xs },
});

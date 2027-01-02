// REQ-UNIONGROUND-PHONE-SHARED-BOTTOM-SHEET-AND-DISPLAY-SHEET-20261209 (#13570):
// sort, group and what a row shows live in one Display sheet, opened from the
// list's Display button; no switch sits on the working page (W7 and W9 as read
// in standards 1.2).
//
//   <DisplaySheet open onClose returnFocusRef spec labels value onChange />
//
// `spec` (lib/displaySettings.ts) names the choices the list really has; a
// section with one choice is not drawn (W1). `onChange` saves the new choice
// (services/displayPreference.ts, kept per person); when it rejects, the sheet
// shows the choice the list went back to and says why in words.
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { Platform, Pressable, StyleSheet, View, type View as NativeView } from 'react-native';

import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { toggleDisplayProperty, type DisplaySettings, type DisplaySpec } from '../lib/displaySettings';
import { useNativeUi } from '../lib/useNativeUi';
import { haptics } from '../services/haptics';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { BottomSheet } from './BottomSheet';
import { SwitchControl } from './SwitchControl';
import { Text } from './Text';

export type DisplayLabels<V extends string, G extends string, O extends string, P extends string> = {
  views: Record<V, string>;
  groupings: Record<G, string>;
  orderings: Record<O, string>;
  properties: Record<P, string>;
  /** The done switch, named for the list ("Show Done"). */
  showDone: string;
};

export type DisplaySheetProps<V extends string, G extends string, O extends string, P extends string> = {
  open: boolean;
  onClose: () => void;
  returnFocusRef?: RefObject<NativeView | null>;
  spec: DisplaySpec<V, G, O, P>;
  labels: DisplayLabels<V, G, O, P>;
  value: DisplaySettings<V, G, O, P>;
  onChange: (next: DisplaySettings<V, G, O, P>) => Promise<void>;
  /**
   * A last titled section of rows that open something of the list's own
   * (My work under Chapter: Saved filters and Archived tasks, record #13579). Pressing one closes the sheet first. Not drawn when empty.
   */
  links?: { title: string; items: readonly DisplaySheetLink[] };
  /** Explain why changing a display choice is temporarily unavailable; links remain readable. */
  disabledReason?: string;
  testID?: string;
};

export type DisplaySheetLink = { key: string; label: string; hint?: string; onPress: () => void };

export function DisplaySheet<V extends string, G extends string, O extends string, P extends string>({
  open, onClose, returnFocusRef, spec, labels, value, onChange, links, disabledReason, testID,
}: DisplaySheetProps<V, G, O, P>) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const [failure, setFailure] = useState<string | null>(null);
  const announce = useAccessibilityAnnouncementQueue(useId());
  useEffect(() => (failure ? announce(failure) : undefined), [announce, failure]);
  // #16015: a link may open another sheet (Member questions: Status and the
  // archives), and an iPhone refuses one that is asked for while this one is
  // still up. There the link runs once this sheet has gone.
  const next = useRef<(() => void) | null>(null);
  useEffect(() => { if (open) next.current = null; else setFailure(null); }, [open]);
  const follow = (link: DisplaySheetLink) => {
    onClose();
    if (Platform.OS === 'ios') next.current = link.onPress;
    else link.onPress();
  };
  const closed = () => { const run = next.current; next.current = null; run?.(); };

  const choose = (next: DisplaySettings<V, G, O, P>) => {
    if (disabledReason) return;
    void haptics.select();
    setFailure(null);
    onChange(next).catch(() => {
      setFailure(t('This phone could not save that choice, so the list is back as it was. Try again.'));
    });
  };
  const grouped = spec.groupedViews === undefined || spec.groupedViews.includes(value.view);

  return (
    <BottomSheet open={open} onClose={onClose} title={t('Display')} returnFocusRef={returnFocusRef} onClosed={closed} testID={testID}>
      {disabledReason ? <Text accessibilityLiveRegion="polite" style={{ color: theme.foreground }}>{disabledReason}</Text> : null}
      {failure ? (
        <View accessibilityRole="alert" style={[styles.failure, { borderColor: theme.destructive }]}>
          <Ionicons name="alert-circle-outline" size={18} color={theme.destructive} accessibilityElementsHidden />
          <Text style={[styles.failureText, { color: theme.foreground }]}>{failure}</Text>
        </View>
      ) : null}
      {spec.views.length > 1 ? (
        <Choices disabledReason={disabledReason} title={t('View')} keys={spec.views} labels={labels.views} selected={value.view} onChoose={(view) => choose({ ...value, view })} />
      ) : null}
      {grouped && spec.groupings.length > 1 ? (
        <Choices disabledReason={disabledReason} title={t('Grouping')} keys={spec.groupings} labels={labels.groupings} selected={value.grouping} onChoose={(grouping) => choose({ ...value, grouping })} />
      ) : null}
      {spec.orderings.length > 1 ? (
        <Choices disabledReason={disabledReason} title={t('Ordering')} keys={spec.orderings} labels={labels.orderings} selected={value.ordering} onChoose={(ordering) => choose({ ...value, ordering })} />
      ) : null}
      {spec.hasDone ? (
        <View style={[styles.row, styles.switchRow]}>
          <Text style={[styles.rowText, { color: theme.foreground }]}>{labels.showDone}</Text>
          <SwitchControl value={value.showDone} accessibilityLabel={labels.showDone} disabled={Boolean(disabledReason)} accessibilityHint={disabledReason} onValueChange={(showDone) => choose({ ...value, showDone })} />
        </View>
      ) : null}
      {spec.properties.length > 0 ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.mutedForeground }]}>{t('What a row shows')}</Text>
          {spec.properties.map((key) => {
            const checked = value.properties.includes(key);
            return (
              // blocked-control: disabledReason is visible above the choices and repeated in each accessibility hint.
              <Pressable
                key={key}
                accessibilityRole="checkbox"
                accessibilityState={{ checked, disabled: Boolean(disabledReason) }}
                disabled={Boolean(disabledReason)} accessibilityHint={disabledReason}
                accessibilityLabel={labels.properties[key]}
                onPress={() => choose(toggleDisplayProperty(spec, value, key))}
                style={({ pressed }) => [styles.row, pressed ? { backgroundColor: theme.muted } : null]}
              >
                <Text style={[styles.rowText, { color: theme.foreground }]}>{labels.properties[key]}</Text>
                <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={22} color={checked ? theme.primary : theme.mutedForeground} accessibilityElementsHidden />
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {links && links.items.length > 0 ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.mutedForeground }]}>{links.title}</Text>
          {links.items.map((item) => (
            <Pressable
              key={item.key}
              testID={`display-link-${item.key}`}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              accessibilityHint={item.hint}
              onPress={() => follow(item)}
              style={({ pressed }) => [styles.row, pressed ? { backgroundColor: theme.muted } : null]}
            >
              <Text style={[styles.rowText, { color: theme.foreground }]}>{item.label}</Text>
              <Ionicons name="chevron-forward" size={20} color={theme.mutedForeground} accessibilityElementsHidden />
            </Pressable>
          ))}
        </View>
      ) : null}
    </BottomSheet>
  );
}

function Choices<K extends string>({ title, keys, labels, selected, onChoose, disabledReason }: {
  disabledReason?: string;
  title: string;
  keys: readonly K[];
  labels: Record<K, string>;
  selected: K;
  onChoose: (key: K) => void;
}) {
  const theme = useTheme();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.mutedForeground }]}>{title}</Text>
      {keys.map((key) => {
        const isSelected = key === selected;
        return (
          // Q19: a button that carries its selected state, which iOS conveys.
          // blocked-control: the sheet displays disabledReason above these choices and each choice carries the same hint.
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected, disabled: Boolean(disabledReason) }}
            disabled={Boolean(disabledReason)} accessibilityHint={disabledReason}
            accessibilityLabel={labels[key]}
            onPress={() => { if (!isSelected) onChoose(key); }}
            style={({ pressed }) => [styles.row, pressed ? { backgroundColor: theme.muted } : null]}
          >
            <Text style={[styles.rowText, { color: theme.foreground }, isSelected ? styles.rowTextSelected : null]}>{labels[key]}</Text>
            {isSelected ? <Ionicons name="checkmark" size={22} color={theme.primary} accessibilityElementsHidden /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 2 },
  sectionTitle: { ...typeface.controlStrong, fontSize: 13, lineHeight: 18, paddingBottom: spacing.xs },
  row: {
    minHeight: minimumTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    borderRadius: radii.sm,
    paddingVertical: spacing.sm,
  },
  switchRow: { paddingVertical: 0 },
  rowText: { flexShrink: 1, fontSize: 16, lineHeight: 22 },
  rowTextSelected: { ...typeface.controlStrong },
  failure: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, borderWidth: 1, borderRadius: radii.sm, padding: spacing.md },
  failureText: { flex: 1, fontSize: 14, lineHeight: 20 },
});

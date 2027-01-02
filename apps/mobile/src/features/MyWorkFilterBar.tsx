// My work's Mine | Chapter switch, on the page under the title (record #13579
// area 3). Staff only: it shows only to people the server lets read the
// chapter's tasks, so members never see it (W1). One tap switches, and the
// screen always shows which list is open. It is the one on-page exception to
// the shared sheet rule (standards 3.5); how the list is shown stays in the
// Display sheet.
//
// Ledger 1699: when the two words no longer fit side by side (the largest text
// sizes), the switch stacks them, one full-width row each in a rounded box,
// instead of wrapping Chapter under Mine inside one oversized pill.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';

import { TabTools, ToolLabel, type ToolIcon } from '../components/TabTool';
import { Text } from '../components/Text';
import { MY_WORK_SCOPE_WORDS, type MyWorkScope } from '../lib/myWorkFilters';
import type { MyWorkKind, MyWorkRow } from '../lib/myWorkList';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import { usePublishWorkStrip } from '../lib/tabBarAction';
import { useNativeUi } from '../lib/useNativeUi';
import { haptics } from '../services/haptics';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

const SCOPES: readonly MyWorkScope[] = ['mine', 'chapter'];

const KIND_LABELS = {
  all: 'All', task: 'Tasks', case: 'Issues', form: 'Forms', reminder: 'Reminders', vote: 'Votes', appointment: 'One-on-ones',
} satisfies Record<'all' | MyWorkKind, NativeUiKey>;
type KindFilter = keyof typeof KIND_LABELS;
const OPTIONS = Object.keys(KIND_LABELS) as KindFilter[];

// Only offer a choice when it can narrow this view. Never derive the choices
// from the already filtered list, or the other kinds disappear on the first tap.
const WORK_ICONS: Record<KindFilter, ToolIcon> = { all: 'grid-outline', task: 'checkbox-outline', case: 'folder-outline', form: 'document-text-outline', reminder: 'alarm-outline', vote: 'checkmark-circle-outline', appointment: 'calendar-outline' };

export function useWorkKindFilter(rows: readonly MyWorkRow[], owner: string, board: boolean, showDone: boolean, focused: boolean) {
  const available = new Set<MyWorkKind>();
  for (const row of rows) {
    if (!showDone && row.done) continue;
    if (board && row.kind !== 'task' && row.kind !== 'case') continue;
    available.add(row.kind);
  }
  const [choice, choose] = useState<{ owner: string; kind: KindFilter }>({ owner, kind: 'all' });
  const kind = choice.kind;
  if (choice.owner !== owner || (kind !== 'all' && (available.size < 2 || !available.has(kind)))) {
    choose({ owner, kind: 'all' });
  }
  // Rows can be rebuilt on every render. Publish only when the visible
  // controls change, so the tab host can render without republishing.
  const keys = available.size > 1 ? OPTIONS.filter((key) => key === 'all' || available.has(key)).join(' ') : '';
  const strip = useMemo(() => focused && keys ? (
    <WorkKindStrip options={keys.split(' ') as KindFilter[]} selected={kind} onSelect={(next) => choose({ owner, kind: next })} />
  ) : null, [focused, keys, kind, owner]);
  usePublishWorkStrip(strip);
  return { kind, strip, casesOffered: available.size > 1 && available.has('case') };
}

function WorkKindStrip({ options, selected, onSelect }: {
  options: KindFilter[]; selected: KindFilter; onSelect: (kind: KindFilter) => void;
}) {
  const { t } = useNativeUi();
  const theme = useTheme();
  return (
    <TabTools testID="my-work-kinds">
      {options.map((value) => {
        const active = value === selected;
        const label = t(KIND_LABELS[value]);
        return (
          <Pressable key={value} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: active }}
            onPress={() => { if (!active) { void haptics.select(); onSelect(value); } }}
            style={({ pressed }) => [styles.chip, { backgroundColor: active ? theme.primary : pressed ? theme.muted : theme.card, borderColor: active ? theme.primary : theme.border }]}>
            <ToolLabel icon={WORK_ICONS[value]} selected={active}>
              <Text maxFontSizeMultiplier={1.5} style={[styles.segmentWord, { color: active ? theme.primaryForeground : theme.foreground }]}>{label}</Text>
            </ToolLabel>
          </Pressable>
        );
      })}
    </TabTools>
  );
}

export function MyWorkFilterBar({ scope, onScope, chapterWord }: {
  scope: MyWorkScope;
  onScope: (next: MyWorkScope) => void;
  // The organization's own word for a chapter, when it has one.
  chapterWord?: string;
}) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const { fontScale, width } = useWindowDimensions();
  // Whether the segments wrapped onto two lines at the last layout. A new
  // text size or width measures again from side by side.
  const [stacked, setStacked] = useState(false);
  const tops = useRef<Partial<Record<MyWorkScope, number>>>({});
  useEffect(() => { tops.current = {}; setStacked(false); }, [fontScale, width]);
  const measure = (value: MyWorkScope, y: number) => {
    tops.current[value] = y;
    const { mine, chapter } = tops.current;
    if (!stacked && mine !== undefined && chapter !== undefined && chapter > mine) setStacked(true);
  };
  const scopeWord = (value: MyWorkScope) => (value === 'chapter' && chapterWord ? chapterWord : t(MY_WORK_SCOPE_WORDS[value]));
  return (
    <View
      style={[styles.segments, stacked ? styles.segmentsStacked : null, { backgroundColor: theme.muted }]}
      testID="my-work-filters"
      accessibilityRole="tablist"
      accessibilityLabel={t('Whose work')}
    >
      {SCOPES.map((value) => {
        const selected = value === scope;
        return (
          <Pressable
            key={value}
            testID={`my-work-scope-${value}`}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={scopeWord(value)}
            onLayout={stacked ? undefined : (event) => measure(value, event.nativeEvent.layout.y)}
            onPress={() => { if (!selected) { void haptics.select(); onScope(value); } }}
            style={[styles.segment, stacked ? styles.segmentStacked : null, selected ? [styles.segmentOn, { backgroundColor: theme.card, borderColor: theme.border }] : null]}
          >
            <Text style={[styles.segmentWord, { color: selected ? theme.foreground : theme.mutedForeground }]}>{scopeWord(value)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { minWidth: minimumTouchTarget, minHeight: minimumTouchTarget, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  segments: { flexDirection: 'row', flexWrap: 'wrap', borderRadius: radii.pill, padding: 3, gap: 3, alignSelf: 'flex-start', maxWidth: '100%' },
  segmentsStacked: { flexDirection: 'column', flexWrap: 'nowrap', alignSelf: 'stretch', borderRadius: radii.lg },
  segment: { minHeight: minimumTouchTarget, minWidth: 96, flexShrink: 1, paddingHorizontal: spacing.lg, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  segmentStacked: { alignSelf: 'stretch', borderRadius: radii.md },
  segmentOn: { borderWidth: StyleSheet.hairlineWidth },
  segmentWord: { fontSize: 14, lineHeight: 19, ...typeface.controlStrong, textAlign: 'center' },
});

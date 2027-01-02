import { useEffect, useEffectEvent, useRef, type ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';

import { SectionSwitch } from '../components/SectionSwitch';
import type { NativeUiKey, NativeUiText } from '../lib/nativeUiCopy';
import { spacing } from '../theme/tokens';

// The phone case screen is four role-matched sections on the shared
// SectionSwitch. A member reads Status, Timeline, Evidence and Safety, as the
// website's member case window does; a steward or Grievance coordinator on
// another member's case reads Overview, Timeline, Files and Tools. The last
// section of either row is offered only while it holds something (W1, W6, W13).
//
// A section is a slot, not a name: the files of a case sit in the third slot
// under both rows, so the attachment panel keeps its place, and a picked file
// or a running upload, when the row changes under a session revalidation.
export type CaseTabSlot = 0 | 1 | 2 | 3;
export type CaseTabKey = 'status' | 'timeline' | 'evidence' | 'safety' | 'overview' | 'files' | 'tools';
export type CaseTab = { slot: CaseTabSlot; key: CaseTabKey; label: NativeUiKey };

const MEMBER_TABS: readonly CaseTab[] = [
  { slot: 0, key: 'status', label: 'Status' },
  { slot: 1, key: 'timeline', label: 'Timeline' },
  { slot: 2, key: 'evidence', label: 'Evidence' },
  { slot: 3, key: 'safety', label: 'Safety' },
];
const STAFF_TABS: readonly CaseTab[] = [
  { slot: 0, key: 'overview', label: 'Overview' },
  { slot: 1, key: 'timeline', label: 'Timeline' },
  { slot: 2, key: 'files', label: 'Files' },
  { slot: 3, key: 'tools', label: 'Tools' },
];

export function caseTabs({ staffView, lastOffered }: { staffView: boolean; lastOffered: boolean }): readonly CaseTab[] {
  const row = staffView ? STAFF_TABS : MEMBER_TABS;
  return lastOffered ? row : row.slice(0, 3);
}

/** The section on screen: the chosen one while it is offered, the first one otherwise. */
export function shownCaseTab(selected: CaseTabSlot, tabs: readonly CaseTab[]): CaseTabSlot {
  return tabs.some((tab) => tab.slot === selected) ? selected : 0;
}

export function CaseSectionSwitch({ tabs, shown, withdrawn, t, onSelect, onWithdrawn }: {
  tabs: readonly CaseTab[];
  shown: CaseTabSlot;
  /** The chosen section stopped being offered while the person is signed in. */
  withdrawn: boolean;
  t: NativeUiText;
  onSelect: (slot: CaseTabSlot) => void;
  onWithdrawn: () => void;
}) {
  const row = useRef<View>(null);
  const fallBack = useEffectEvent(() => {
    onWithdrawn();
    if (row.current) AccessibilityInfo.sendAccessibilityEvent(row.current, 'focus');
  });
  useEffect(() => { if (withdrawn) fallBack(); }, [withdrawn]);
  const selected = tabs.find((tab) => tab.slot === shown) ?? tabs[0]!;
  return (
    <View ref={row}>
      <SectionSwitch
        testID="case-sections"
        options={tabs.map((tab) => ({ key: tab.key, label: t(tab.label) }))}
        selected={selected.key}
        onSelect={(key) => {
          const next = tabs.find((tab) => tab.key === key);
          if (next) onSelect(next.slot);
        }}
      />
    </View>
  );
}

// A section that is not on screen stays mounted: what was typed in it, a write
// it is still waiting on, a picked file and a running upload or export all
// live in its cards. It takes no room and a screen reader skips it.
export function CaseTabPanel({ shown, testID, children }: { shown: boolean; testID?: string; children: ReactNode }) {
  return (
    <View
      testID={testID}
      style={shown ? styles.panel : styles.hidden}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: spacing.lg },
  hidden: { display: 'none' },
});

import { type PropsWithChildren, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { SectionSwitch, type SectionSwitchOption } from './SectionSwitch';
import { useReadingFrame, useReadingRegions, useWindowEdges, useWindowMetrics } from '../lib/readingRegions';
import { sectionPairColumns } from '../lib/sectionPairs';
import { spacing } from '../theme/tokens';

// Record of the duo layout page: a page
// with sections keeps them beside the selection on a wide iPhone. The width
// is the shared reading frame's (a route already paired as a narrow detail
// pane reads its own pane, so it never pairs again), or the window after its
// safe edges when no frame is set. Pages that use it pass wideLayout="full"
// to Screen, so the readable 680pt measure does not squeeze the pair.
export function useSectionPair() {
  const frame = useReadingFrame();
  const window = useWindowMetrics();
  // The window's own safe edges (the camera side on a turned iPhone).
  const insets = useWindowEdges();
  const regions = useReadingRegions(window.width, window.height);
  return sectionPairColumns({
    available: frame?.contentWidth ?? Math.max(0, window.width - insets.left - insets.right),
    height: frame?.height ?? window.height,
    fontScale: window.fontScale,
    // A frame already places the page on one side of a fold.
    unaccountedDivision: !frame && (regions?.divisions.length ?? 0) > 0,
    padding: spacing.lg,
    gap: spacing.lg,
  });
}

/**
 * Sections above the content in one column; on a wide iPhone, the same
 * sections as a list beside it. The content keeps one position in the tree in
 * both layouts, so a rotation or fold never remounts it (drafts, scroll
 * anchors, selection and pending actions stay), and the sections keep the
 * selection whichever way they are drawn.
 */
export function SectionBeside<Key extends string>({ options, selected, onSelect, testID, accessibilityLabel, header, children, onTopChange }: PropsWithChildren<{
  options: readonly SectionSwitchOption<Key>[];
  selected: Key | null;
  onSelect: (key: Key) => void;
  testID?: string;
  accessibilityLabel?: string;
  /** Drawn above the sections in the list column only, such as a label for the list. */
  header?: ReactNode;
  /** Position in the parent scroll content, including its title and padding. */
  onTopChange?: (top: number) => void;
}>) {
  const pair = useSectionPair();
  const shown = options.length > 1 ? options : [];
  const paired = pair !== null && shown.length > 0 && selected !== null;
  const switcher = shown.length > 0 && selected !== null
    ? <SectionSwitch testID={testID} accessibilityLabel={accessibilityLabel} orientation={paired ? 'vertical' : 'horizontal'}
      options={shown} selected={selected} onSelect={onSelect} />
    : null;
  return (
    <View testID={testID ? `${testID}-layout` : undefined} style={paired ? styles.pair : styles.single}
      onLayout={onTopChange ? event => onTopChange(event.nativeEvent.layout.y) : undefined}>
      {/* Always the first slot when drawn: the content below never changes position. */}
      {switcher ? (
        <View testID={paired && testID ? `${testID}-beside` : undefined} style={paired ? [styles.list, { width: pair.list }] : styles.single}>
          {paired ? header : null}
          {switcher}
        </View>
      ) : null}
      <View style={paired ? [styles.content, { width: pair.content }] : styles.single}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  single: { gap: spacing.lg },
  pair: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.lg },
  list: { gap: spacing.sm },
  content: { minWidth: 0, gap: spacing.lg },
});

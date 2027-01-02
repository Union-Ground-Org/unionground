import { Platform, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { floatingControlTop } from '../lib/chrome';
import {
  FLOATING_CONTROL_HIT_WIDTH,
  PINNED_TITLE_FONT_SIZE,
  PINNED_TITLE_LINE_HEIGHT,
  compactDemoPillWidth,
  pinnedTitleLeft,
  pinnedTitleRight,
  pinnedTitleScaleForWidth,
  pinnedTitleTop,
} from '../lib/chromeGeometry';
import { sideBarTopOffset, useWindowEdges } from '../lib/readingRegions';
import { TRAILING_CONTROL_SHIFT, useDemoPillVisibility, useTrailingControlShown } from '../lib/trailingControl';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { FontScaleRelayout } from './FontScaleRelayout';
import type { PinnedHeaderChrome } from './pinnedHeaderContext';
import { Text } from './Text';

/**
 * The pushed screen's painted title, beside the back control at rest. A scroll
 * surface draws it as the first thing in its content (PinnedHeaderTitle), so it
 * scrolls away with the page instead of sitting on a canvas band
 * (UX-UNIONGROUND-NATIVE-HOME-BOTTOM-BAND-CUT-PILLS-AND-TOP-EDGE-20261122,
 * unit 2). Two lines at most, then an ellipsis. The row's heading slot
 * carries its full words for a screen reader, so this copy stays out of the
 * accessibility tree.
 */
function PaintedPinnedTitle({ words, hasBack, whole = false, onTitleLayout }: {
  words: string;
  hasBack: boolean;
  whole?: boolean;
  onTitleLayout: (height: number) => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { fontScale, width } = useWindowDimensions();
  const demoPill = useDemoPillVisibility();
  const besideMore = useTrailingControlShown() && demoPill.role;
  const demoPillWidth = demoPill.shown ? compactDemoPillWidth(fontScale, Platform.OS) : FLOATING_CONTROL_HIT_WIDTH;
  const left = pinnedTitleLeft(hasBack);
  const right = pinnedTitleRight(demoPillWidth) + (besideMore ? TRAILING_CONTROL_SHIFT : 0);
  // The title's own size for this text size, font and line together, capped
  // and fitted so its longest word fits the title row (#15973).
  const titleScale = pinnedTitleScaleForWidth(fontScale, words, width - left - right);
  const controlTop = floatingControlTop(insets.top, spacing.xs);
  const windowEdges = useWindowEdges();
  const effectiveControlTop = controlTop + (Platform.OS === 'ios' ? sideBarTopOffset(insets, windowEdges) : 0);
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.titleRow, { top: pinnedTitleTop(effectiveControlTop), left, right }]}
    >
      {/* A text size change while the screen is open mounts the title
          again, so it is never drawn in the frame measured at the old
          size (iOS kept that frame and cut the words off). */}
      <FontScaleRelayout>
        {/* Match PinnedHeaderScreen's measurement key. Native skips onLayout
            when the loaded title and its placeholder have the same frame,
            leaving only one line reserved above the issue status (#15752). */}
        <Text
          key={`${words}|${fontScale}`}
          numberOfLines={2}
          ellipsizeMode="tail"
          allowFontScaling={false}
          {...(whole ? { numberOfLines: undefined, ellipsizeMode: undefined } : {})}
          onLayout={(event: LayoutChangeEvent) => onTitleLayout(event.nativeEvent.layout.height)}
          style={[styles.title, { color: theme.foreground, fontSize: PINNED_TITLE_FONT_SIZE * titleScale, lineHeight: PINNED_TITLE_LINE_HEIGHT * titleScale }]}
        >
          {words}
        </Text>
      </FontScaleRelayout>
    </View>
  );
}

/** Draw the pushed title on its page so it scrolls with the content. */
export function PinnedHeaderTitle({ chrome }: { chrome: PinnedHeaderChrome | null }) {
  if (!chrome?.title) return null;
  return <PaintedPinnedTitle words={chrome.title} hasBack={chrome.hasBack} whole={chrome.whole} onTitleLayout={chrome.onTitleLayout} />;
}

const styles = StyleSheet.create({
  // The one title scale, 22/28 at the
  // default text size, two lines at most; the row scales both numbers
  // together (pinnedTitleScale).
  titleRow: { position: 'absolute' },
  // The page title is a heading: Archivo 800 from the typography tokens.
  title: { ...typeface.heading, fontSize: 22, lineHeight: 28, letterSpacing: -0.25 },
});

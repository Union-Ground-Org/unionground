import { useContext, useMemo, type PropsWithChildren, type ReactNode } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

import { EdgeReserve } from '../lib/openedEdge';
import { readingPanes, singlePane } from '../lib/readingSpace';
import { protectedEdges, ReadingFrame, TabHalves, useReadingRegions } from '../lib/readingRegions';

type PanesProps = PropsWithChildren<{
  list: ReactNode;
  /** The list kept beside the page only while a fold or hinge divides the window. */
  foldList?: ReactNode;
  /** The page lays itself out on both sides of a fold or hinge (the four tabs). */
  halves?: boolean;
}>;

export function ReadingPanes({ children, list, foldList, halves = false }: PanesProps) {
  const window = useWindowDimensions();
  const system = useSafeAreaInsets();
  // An open Android foldable's side column stands to the right of the page,
  // which then has no right edge of its own (as the tab pages have none).
  const reserve = useContext(EdgeReserve);
  const insets = useMemo(() => reserve ? { ...system, right: 0 } : system, [reserve, system]);
  const regions = useReadingRegions(window.width, window.height);
  const outer = protectedEdges(system, regions);
  const division = regions?.divisions[0];
  // A side-by-side fold sets the two halves whatever stands on the edge, as on
  // the tab pages: the column's room then comes out of the half beside it.
  const fromHalf = division && division.height > division.width ? reserve : 0;
  const safe = reserve && !fromHalf ? { ...outer, right: outer.right + reserve } : outer;
  const space = { ...window, ...safe, division };
  const beside = list ?? (space.division ? foldList : null);
  const panes = beside != null ? readingPanes(space) : null;
  const divided = halves && space.division ? readingPanes(space) : null;
  const chosen = panes || divided ? safe : singlePane(space);
  const edges = fromHalf ? { ...chosen, right: Math.max(chosen.right, outer.right + fromHalf) } : chosen;
  // Above a fold, Android's system bar is under the other half: the pane ends
  // at the fold and owes that bar nothing.
  const bottomInset = Platform.OS === 'android' && edges.bottom > safe.bottom ? 0 : insets.bottom;
  const contentWidth = panes ? panes.trailing - fromHalf : window.width - edges.left - edges.right;
  const frame = {
    contentWidth,
    windowY: edges.top - insets.top,
    width: contentWidth + (panes ? 0 : insets.left) + insets.right,
    height: window.height - edges.top - edges.bottom + insets.top + bottomInset,
  };
  // Each pane reads only the window edges it touches (#14617): the
  // detail pane is not at the leading edge, and the list pane, which pads its
  // own edges, is not at the trailing one. The provider stays in place in
  // both layouts, so the active route is never remounted.
  const paired = panes != null;
  const detailInsets = useMemo(() => paired || bottomInset !== insets.bottom
    ? { ...insets, left: paired ? 0 : insets.left, bottom: bottomInset } : insets, [insets, paired, bottomInset]);
  const leading = divided?.leading;
  const gap = divided?.gap;
  const tabHalves = useMemo(() => leading === undefined || gap === undefined ? null : { leading, gap }, [leading, gap]);
  // A pane never becomes the parent of the active route. The text input,
  // selection, scroll ref and pending action all belong to that same route.
  return (
    <View style={[styles.row, {
      paddingLeft: edges.left - insets.left, paddingRight: edges.right - insets.right,
      paddingTop: frame.windowY, paddingBottom: edges.bottom - bottomInset,
    }]}>
      {panes ? (
        <View testID="reading-list" style={{ marginLeft: insets.left, width: panes.leading,
          marginRight: panes.gap, paddingTop: insets.top, paddingBottom: insets.bottom,
          borderRightWidth: panes.gap === 0 ? StyleSheet.hairlineWidth : 0, borderRightColor: PANE_DIVIDER_COLOR }}>
          <SafeAreaInsetsContext.Provider value={NO_INSETS}>{beside}</SafeAreaInsetsContext.Provider>
        </View>
      ) : null}
      <View key="active" style={styles.detail}>
        <SafeAreaInsetsContext.Provider value={detailInsets}>
          <ReadingFrame.Provider value={frame}>
            <TabHalves.Provider value={tabHalves}>{children}</TabHalves.Provider>
          </ReadingFrame.Provider>
        </SafeAreaInsetsContext.Provider>
      </View>
    </View>
  );
}

const NO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };
// Translucent neutral hairline adapts naturally across both light and dark themes.
export const PANE_DIVIDER_COLOR = 'rgba(128, 128, 128, 0.26)';

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row' },
  detail: { flex: 1, minWidth: 0 },
});

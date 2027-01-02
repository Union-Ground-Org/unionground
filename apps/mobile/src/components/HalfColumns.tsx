import { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useState, type ComponentProps, type PropsWithChildren } from 'react';
import { View } from 'react-native';

import { ReadingFrame, TabHalves, useReadingFrame } from '../lib/readingRegions';
import { ToolLane, usePageHalves } from '../lib/sideTabTools';
import { spacing } from '../theme/tokens';

// Record 15492: while a vertical fold or
// hinge divides an Android foldable or the iPhone Duo, Home and Pulse put cards
// in both halves. On every other phone and pose these parts draw nothing and
// take no room, and a page never mounts again when the phone folds, so drafts
// and reads stay. Messages and My work use ./ListHalf.

type Side = 'left' | 'right';
type Group = { side: Side; order: number; height: number };
type Groups = Readonly<Record<string, Group>>;
type Columns = { halves: ReturnType<typeof usePageHalves>; top: number | null; groups: Groups; report: (id: string, group: Group | null) => void };

/** The place of what follows a page's charts, whatever their number. */
export const AFTER_THE_CHARTS = 1000;

// The group's parts lay out in the page itself, as if this view were not there.
const DISSOLVED: ComponentProps<typeof View> = { style: { display: 'contents' } };

const ColumnsContext = createContext<Columns | null>(null);

/** How far a side's groups reach, up to a place in it; an empty group takes no gap. */
export function columnHeight(groups: Groups, side: Side, before = Infinity) {
  return Object.values(groups).reduce((sum, group) => (
    group.side === side && group.order < before && group.height > 0 ? sum + group.height + spacing.lg : sum), 0);
}

/**
 * A page's groups in two columns, one on each side of the fold, starting where
 * this stands in the page, below anything here that is in no group (a notice
 * that part of the page did not load). Each `Half` names its side and its place there, so
 * the page keeps its own order on an undivided screen.
 */
export function HalfColumns({ children }: PropsWithChildren) {
  const halves = usePageHalves();
  const [top, setTop] = useState<number | null>(null);
  const [groups, setGroups] = useState<Groups>({});
  const report = useCallback((id: string, group: Group | null) => setGroups((current) => {
    if (group) return { ...current, [id]: group };
    const { [id]: _gone, ...rest } = current;
    return rest;
  }), []);
  const height = Math.max(0, Math.max(columnHeight(groups, 'left'), columnHeight(groups, 'right')) - spacing.lg);
  return (
    <ColumnsContext.Provider value={{ halves, top, groups, report }}>
      {children}
      {halves ? <View testID="half-columns" pointerEvents="none" onLayout={(event) => setTop(event.nativeEvent.layout.y)} style={{ height }} /> : null}
    </ColumnsContext.Provider>
  );
}

/** Whether the parts here stand in two columns, so a row of cards hands its cells to them. */
export function useHalfColumns() {
  return Boolean(useContext(ColumnsContext)?.halves);
}

type HalfProps = PropsWithChildren<{
  side: Side;
  order: number;
  /** How the group is drawn on an undivided page; by default as if it were not wrapped. */
  whole?: ComponentProps<typeof View>;
}>;

export function Half({ side, order, whole = DISSOLVED, children }: HalfProps) {
  const columns = useContext(ColumnsContext);
  const halves = columns?.halves ?? null;
  const report = columns?.report;
  const id = useId();
  const [height, setHeight] = useState<number | null>(null);
  const placed = halves !== null;
  useLayoutEffect(() => {
    if (!placed || height === null) return undefined;
    report?.(id, { side, order, height });
    return () => report?.(id, null);
  }, [placed, report, id, side, order, height]);
  const frame = useReadingFrame();
  const lane = useContext(ToolLane);
  const width = halves ? halves[side] : null;
  const half = useMemo(() => (width === null || !frame ? frame : { ...frame, width, contentWidth: width }), [frame, width]);
  const box: ComponentProps<typeof View> = halves && columns ? {
    testID: `half-${side}-${order}`,
    onLayout: (event) => setHeight(event.nativeEvent.layout.height),
    style: {
      position: 'absolute', gap: spacing.lg,
      top: (columns.top ?? 0) + columnHeight(columns.groups, side, order),
      left: side === 'left' ? spacing.lg : spacing.lg + halves.left + halves.gap,
      width: Math.floor(halves[side] - 2 * spacing.lg),
      // Not drawn until it knows its place, so nothing is seen to jump.
      opacity: columns.top === null || height === null ? 0 : 1,
    },
  } : whole;
  return (
    <View {...box}>
      <ReadingFrame.Provider value={half}>
        <TabHalves.Provider value={null}>
          <ToolLane.Provider value={halves ? null : lane}>{children}</ToolLane.Provider>
        </TabHalves.Provider>
      </ReadingFrame.Provider>
    </View>
  );
}

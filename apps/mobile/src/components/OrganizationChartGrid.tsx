import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, View } from 'react-native';

import { Body, Button, InnerTile } from './ui';
import { organizationChartColumns, organizationChartFocusTarget, organizationChartLevel, type OrganizationChartCard, type OrganizationChartNode } from '../lib/organizationChartRows';
import { useTextScale } from '../lib/textScale';
import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

/** What one card says beyond its name, when a screen knows more than the unit's kind. */
export type OrganizationCardFacts = {
  /** The grey line under the name; the default is the kind and how many units sit inside. */
  facts?: readonly string[];
  /** Read after the name, the kind, the level and the unit above. */
  spoken?: readonly string[];
  /** A status pill under the name (a vacant seat, standards 2.8). */
  badge?: ReactNode;
};

// A chart card or a plain search row (standards 4.1, Organization charts): the
// unit's name and a grey line of facts, with an arrow when units sit inside it.
// A card with units inside opens them; a card with none is pressable only when
// the screen has something to show for it (Org structure's seat details).
export function OrganizationUnit({ label, facts, spoken, badge, opens, selected, layout, cardRef, onPress, testID }: {
  label: string;
  facts: readonly string[];
  spoken: string;
  badge?: ReactNode;
  opens: boolean;
  selected?: boolean;
  layout: 'cell' | 'cellWide' | 'match';
  cardRef?: (node: View | null) => void;
  onPress?: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  const content = <>
    <View style={styles.copy}>
      <View style={layout === 'match' ? styles.matchTitle : undefined}>
        <Body style={styles.name}>{label}</Body>
        {badge}
      </View>
      {facts.length ? <Body muted>{facts.join(' · ')}</Body> : null}
    </View>
    {opens ? <Body muted accessibilityElementsHidden importantForAccessibility="no-hide-descendants">›</Body> : null}
  </>;
  const tile = layout === 'match' ? content : (
    <InnerTile style={[styles.tile, selected && { borderColor: theme.primary, borderWidth: 2, padding: spacing.md - 2 }]}>
      {content}
    </InnerTile>
  );
  const cell = styles[layout];
  return onPress
    ? <Pressable ref={cardRef} testID={testID} accessibilityRole="button" accessibilityState={opens ? undefined : { selected: Boolean(selected), expanded: Boolean(selected) }} accessibilityLabel={spoken} onPress={onPress} style={({ pressed }) => [cell, { opacity: pressed ? 0.82 : 1 }]}>{tile}</Pressable>
    : <View ref={cardRef} testID={testID} accessible accessibilityLabel={spoken} style={cell}>{tile}</View>;
}

// Record 12818: each chart opens as the website's card grid, the top
// units first. Tapping a card opens that unit's chart: a breadcrumb of where it
// sits, then its own units as cards, one full-width card per row from the third
// level down. Each card is read as "Name, Kind, level n, under Parent, k units
// inside" (standards 2.4).
export function OrganizationChartGrid({ forest, kindLabel, path, onPath, describe, onLeaf, onOpen, selectedId, detail }: {
  forest: readonly OrganizationChartNode[];
  kindLabel: (kind: string) => string;
  path: readonly string[];
  onPath: (path: string[]) => void;
  /** Org structure: a seat's status, vacancy and title. */
  describe?: (card: OrganizationChartCard) => OrganizationCardFacts;
  /** Org structure: a card with no units inside shows its details. */
  onLeaf?: (card: OrganizationChartCard) => void;
  /** Org structure: opening a unit also shows its details. */
  onOpen?: (card: OrganizationChartCard) => void;
  selectedId?: string | null;
  detail?: ReactNode;
}) {
  const { t } = useNativeUi();
  const level = organizationChartLevel(forest, path);
  // At larger text half a card broke every name a few letters at a time ("Tam / arac / k").
  const columns = useTextScale() >= 1.3 ? 1 : organizationChartColumns(level.path.length + 1);
  // Keep a pair together, even when its first seat was tapped. The last row can
  // be a single seat.
  const selectedIndex = detail ? level.cards.findIndex((card) => card.id === selectedId) : -1;
  const rowEnd = columns === 2 && selectedIndex % 2 === 0
    ? Math.min(selectedIndex + 1, level.cards.length - 1)
    : selectedIndex;
  // Ledger 1433: opening a unit or going up replaces the cards under the
  // reader's focus, so focus moves to the breadcrumb or the first card.
  const breadcrumbRef = useRef<View | null>(null);
  const firstCardRef = useRef<View | null>(null);
  // A unit opened from search mounts a fresh grid already inside that unit.
  const moved = useRef(Boolean(selectedId && selectedId === level.path.at(-1)));
  const go = (next: string[]) => { moved.current = true; onPath(next); };
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    const target = organizationChartFocusTarget(level);
    const node = target === 'breadcrumb' ? breadcrumbRef.current : target === 'first-card' ? firstCardRef.current : null;
    if (node) requestAnimationFrame(() => AccessibilityInfo.sendAccessibilityEvent(node, 'focus'));
  }, [level]);
  return <View style={styles.stack}>
    {level.crumbs.length ? <>
      <View ref={breadcrumbRef} accessible accessibilityLabel={level.crumbs.join(', ')}><Body muted>{level.crumbs.join(' › ')}</Body></View>
      <Button label={t('Up one level')} variant="quiet" onPress={() => go(level.path.slice(0, -1))} />
      {selectedId === level.path.at(-1) ? detail : null}
    </> : null}
    <View style={styles.grid}>{level.cards.map((card, index) => {
      const kind = kindLabel(card.nodeKind);
      const inside = card.inside === 1 ? t('1 unit inside') : card.inside > 1 ? t('{count} units inside', { count: card.inside }) : null;
      const more: OrganizationCardFacts = describe?.(card) ?? {};
      const spoken = [card.label, kind, ...(more.spoken ?? []), t('level {level}', { level: card.level }), card.parentLabel ? t('under {name}', { name: card.parentLabel }) : null, inside].filter(Boolean).join(', ');
      const opens = card.inside > 0;
      const press = opens
        ? () => { go([...level.path, card.id]); onOpen?.(card); }
        : onLeaf ? () => onLeaf(card) : undefined;
      return <Fragment key={card.id}>
        <OrganizationUnit
          label={card.label}
          facts={[...(more.facts ?? [kind]), inside].flatMap((value) => (value ? [value] : []))}
          spoken={spoken}
          badge={more.badge}
          opens={opens}
          selected={card.id === selectedId}
          layout={columns === 1 ? 'cellWide' : 'cell'}
          cardRef={index === 0 ? (node) => { firstCardRef.current = node; } : undefined}
          onPress={press}
        />
        {index === rowEnd ? <View style={styles.cellWide}>{detail}</View> : null}
      </Fragment>;
    })}</View>
    {level.path.length === 0 && level.cards.some((card) => card.inside > 0) ? <Body muted>{t('Tap a card to open its chart.')}</Body> : null}
  </View>;
}

const styles = StyleSheet.create({
  stack: { gap: spacing.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  cell: { width: '47%', flexGrow: 1, minHeight: minimumTouchTarget },
  cellWide: { width: '100%', minHeight: minimumTouchTarget },
  tile: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  match: { flexDirection: 'row', alignItems: 'center', minHeight: minimumTouchTarget, gap: spacing.xs, paddingVertical: spacing.sm },
  matchTitle: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  copy: { flex: 1, minWidth: 0, gap: 2 },
  name: { ...typeface.controlStrong },
});

import { ReasonedPressable } from './ReasonedPressable';
import { useNativeUi } from "../lib/useNativeUi";
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from './Text';
import { wordFitMultiplier, type WordFitFace } from '../lib/wordFit';
import { useBoldText } from '../lib/boldText';

import { defaultShortcutKeys, reconcileShortcutKeys } from '../lib/deskCopy';
import { destinationIcon } from '../lib/destinationIcons';
import { featureNameHolds, type HatFunction, type HatFunctionGroup } from '../lib/hatFunctions';
import { haptics } from '../services/haptics';
import { useMemberNavigationLabels } from '../services/memberSwitches';
import { PINNED_DESTINATIONS_STORE_PREFIX as SHORTCUT_STORE_KEY } from '../lib/quickActions';
import { elevation } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { FontScaleRelayout } from './FontScaleRelayout';
import { HighlightList, HighlightRow } from './RowHighlight';
import { Body, SearchField } from './ui';
import { BrandMark } from './BrandMark';
import { nativeFeatureMatches } from '../lib/nativeUiCopy';
import { nativeChapterText } from '../lib/nativeUiCopy';

import { typeface } from '../theme/typeface';
export const functionIcons: Record<HatFunction['icon'], keyof typeof Ionicons.glyphMap> = {
  briefcase: 'briefcase-outline',
  chatbubbles: 'chatbubbles-outline',
  calendar: 'calendar-outline',
  document: 'document-text-outline',
  megaphone: 'megaphone-outline',
  checkmark: 'checkmark-circle-outline',
  people: 'people-outline',
  home: 'home-outline',
  stats: 'stats-chart-outline',
  shield: 'shield-checkmark-outline',
  gift: 'gift-outline',
  alert: 'warning-outline',
  flag: 'flag-outline',
  time: 'time-outline',
  search: 'search-outline',
  settings: 'settings-outline',
  notifications: 'notifications-outline',
  person: 'person-circle-outline',
  business: 'business-outline',
  link: 'link-outline',
  analytics: 'analytics-outline',
  map: 'git-network-outline',
  pulse: 'pulse-outline',
  cash: 'cash-outline',
  receipt: 'receipt-outline',
  folder: 'folder-open-outline',
  mail: 'mail-outline',
  help: 'help-circle-outline',
  key: 'key-outline',
  qr: 'qr-code-outline',
  trending: 'trending-up-outline',
  hand: 'hand-left-outline',
  server: 'server-outline',
  puzzle: 'extension-puzzle-outline',
  'mail-open': 'mail-open-outline',
  compass: 'compass-outline',
};

const MAX_SHORTCUTS = 4;

// Measure words in the rendered face and system text size. Fixed thresholds
// from #7927 missed Public Sans and let the flex cells compress under their
// circles (#9312). Until native text layout arrives, one full-width cell is
// the safe starting layout. No line cap hides the label.
export type ShortcutRailColumns = 1 | 2 | 4;

export function shortcutRailColumns(railWidth: number, wordWidth?: number): ShortcutRailColumns {
  if (wordWidth === undefined) return 1;
  const needed = Math.max(56, Math.ceil(wordWidth) + 2);
  if ((railWidth - 3 * spacing.sm) / 4 >= needed) return 4;
  if ((railWidth - spacing.sm) / 2 >= needed) return 2;
  return 1;
}

// Record 14689, area 2: on an iPhone the hidden measurement still let Spanish
// "Notificaciones" into a quarter of the row, where it broke as
// "Notificacion / es". Each drawn label reports its own lines too: a line
// that ends inside a word (or more lines than words, when the lines do not
// spell the label back) means the cells are too narrow, and the rail drops
// to the next layout.
export function breaksInsideWord(label: string, drawn: readonly { text: string }[]): boolean {
  if (drawn.length < 2) return false;
  // The unseen character that holds a role name together (Text.tsx) is no part of the label.
  const lines = drawn.map(line => ({ text: line.text.replaceAll('\u2060', '') }));
  if (lines.map(line => line.text).join('') !== label) return lines.length > label.split(/\s+/u).filter(Boolean).length;
  let at = 0;
  for (const line of lines.slice(0, -1)) {
    at += line.text.length;
    if (/\S/u.test(label[at - 1] ?? ' ') && /\S/u.test(label[at] ?? ' ')) return true;
  }
  return false;
}

export function narrowerRail(columns: ShortcutRailColumns): ShortcutRailColumns {
  return columns === 4 ? 2 : 1;
}

// Record 14723: the cell widths each label is laid out at before the row draws.
export const RAIL_CELL_COLUMNS: readonly ShortcutRailColumns[] = [4, 2];
export function cellReadingId(columns: ShortcutRailColumns, index: number): string {
  return `${columns}:${index}`;
}

// The most columns at which every label's hidden reading is in and none broke
// inside a word; one column until then.
export function cellRailColumns(labelCount: number, breaks: Readonly<Record<string, boolean>>): ShortcutRailColumns {
  if (labelCount === 0) return 1;
  for (const columns of RAIL_CELL_COLUMNS) {
    const readings = Array.from({ length: labelCount }, (_, index) => breaks[cellReadingId(columns, index)]);
    if (readings.some((reading) => reading === undefined)) return 1;
    if (readings.every((reading) => reading === false)) return columns;
  }
  return 1;
}

// Record 14723: at the largest text size the Customize button said
// "Personaliz / ar" and drawer rows said "Rewar / ds". A label grows with the
// system size only while its longest word fits its line (the same rule as
// Heading and Body's fitWords, #6929), so labels wrap between words and never
// inside one. The rows share one size, the largest at which every row's longest
// word fits, so one list never mixes sizes. Lines are measured from layout that
// does not depend on the text's own size, so the fit cannot shrink itself.
// Record 14763: the all-capitals headings above them (Shortcuts and each
// group's name) take the same fit with the caps letter width, so SHORTCUTS no
// longer splits as SHORTCUT / S.
type WordFitDraw = { allowFontScaling?: false; style?: { fontSize: number; lineHeight: number } };
export function wordFitDraw(labels: readonly string[], metrics: { fontSize: number; lineHeight: number }, lineWidth: number, fontScale: number, face: WordFitFace = 'heading'): WordFitDraw {
  let cap = Infinity;
  for (const label of labels) {
    const fit = wordFitMultiplier(label, metrics.fontSize, lineWidth, face);
    if (fit !== undefined) cap = Math.min(cap, fit);
  }
  if (cap === Infinity) return {};
  return cap < fontScale ? { allowFontScaling: false, style: { fontSize: metrics.fontSize * cap, lineHeight: metrics.lineHeight * cap } } : {};
}

export function FunctionDeck({
  width,
  height,
  topPad,
  bottomPad,
  groups,
  onHome,
  shortcutScope,
  footer = null,
}: {
  width: number;
  height: number;
  topPad: number;
  bottomPad: number;
  groups: HatFunctionGroup[];
  onHome: () => void;
  shortcutScope: string;
  /** Rendered after the groups: the onboarding guide's Show everything control. */
  footer?: ReactNode;
}) {
  const { t, catalogLabel, language } = useNativeUi();
  const router = useRouter();
  const theme = useTheme();
  const windowSize = useWindowDimensions();
  const [railWidth, setRailWidth] = useState<number | null>(null);
  const [wordMeasurement, setWordMeasurement] = useState<{ key: string; width: number } | null>(null);
  const [railCap, setRailCap] = useState<{ key: string; columns: ShortcutRailColumns } | null>(null);
  const [cellReadings, setCellReadings] = useState<{ key: string; breaks: Readonly<Record<string, boolean>> } | null>(null);
  const boldText = useBoldText();
  // Record 14723: the drawer rows' label line, which a flex row sets apart from the text's own size.
  const [rowLineWidth, setRowLineWidth] = useState(0);
  function openDestination(href: string) {
    // A handled tap can navigate while the retained drawer's filter is still focused.
    Keyboard.dismiss();
    router.push(href as never);
  }
  const shortcutStoreKey = `${SHORTCUT_STORE_KEY}.${shortcutScope}`;
  const [query, setQuery] = useState('');
  const [shortcutKeys, setShortcutKeys] = useState<string[] | null>(null);
  const [editingShortcuts, setEditingShortcuts] = useState(false);
  const { drawerGroups, membershipAlias, profileAlias } = useMemo(() => {
    const items = groups.flatMap((group) => group.items);
    const roles = items.find((item) => item.key === 'admin-access');
    const alias = items.find((item) => item.key === 'chapter-memberships' && item.href === roles?.href);
    const account = items.find((item) => item.key === 'settings' && item.href === '/account');
    const profile = items.find((item) => item.key === 'profile' && item.href === account?.href);

    // Keep the catalog entries for other surfaces, but show each shared
    // destination once here. Keep the aliases for search and saved pins.
    return {
      drawerGroups: alias || profile ? groups.map((group) => ({
        ...group,
        items: group.items.filter((item) => ![alias, profile].some((entry) => item.key === entry?.key && item.href === entry.href)),
      })) : groups,
      membershipAlias: alias,
      profileAlias: profile,
    };
  }, [groups]);
  const allItems = useMemo(() => {
    const seen = new Set<string>();
    const items: HatFunction[] = [];
    for (const group of drawerGroups) {
      for (const item of group.items) {
        if (seen.has(item.key)) continue;
        seen.add(item.key);
        items.push(item);
      }
    }
    return items;
  }, [drawerGroups]);
  const chapter = allItems.find((item) => item.href === '/feature/chapter' && item.label === 'My campaign');
  const cases = allItems.find((item) => item.href === '/feature/cases' && item.key === 'cases');
  const rights = allItems.find((item) => item.href === '/feature/rights' && item.key === 'rights');
  const { chapterTerm, casesLabel, rightsLabel } = useMemberNavigationLabels({
    chapter: chapter !== undefined,
    cases: cases !== undefined && language === 'en',
    rights: rights !== undefined && language === 'en',
  });
  const chapterLabel = nativeChapterText(t('My campaign'), chapterTerm, language);
  const account = allItems.find((item) => item.key === 'settings' && item.href === '/account');
  const accountLabel = t('Settings');
  const destinationLabel = (item: HatFunction) => {
    if (item === chapter) return chapterLabel;
    if (item === cases && casesLabel) return casesLabel;
    if (item === rights && rightsLabel) return rightsLabel;
    if (item === account) return accountLabel;
    return catalogLabel(item.label);
  };
  useEffect(() => {
    let active = true;
    setShortcutKeys(null);
    void SecureStore.getItemAsync(shortcutStoreKey).then((raw) => {
      if (!active || !raw) return;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.every((key: unknown) => typeof key === 'string')) setShortcutKeys(parsed);
      } catch {
        // Ignore a corrupt stored selection and fall back to the defaults.
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [shortcutStoreKey]);
  const shortcuts = useMemo(() => {
    const byKey = new Map(allItems.map((item) => [item.key, item]));
    // Defaults take one destination per group: the row sits directly above
    // the directory, so mirroring its first four rows told the worker nothing.
    // A stored selection is reconciled with the current catalog, so a renamed
    // or removed destination backfills from the defaults instead of leaving a
    // stale or empty row.
    const stored = shortcutKeys?.map((key) => {
      if (key === membershipAlias?.key) return 'admin-access';
      if (key === profileAlias?.key) return 'settings';
      if (key === 'steward-checkins' && byKey.has('events-desk')) return 'events-desk';
      return key;
    }) ?? null;
    const keys = reconcileShortcutKeys(stored, [...byKey.keys()], defaultShortcutKeys(drawerGroups, MAX_SHORTCUTS), MAX_SHORTCUTS);
    return keys
      .map((key) => byKey.get(key))
      .filter((item): item is HatFunction => Boolean(item));
  }, [allItems, drawerGroups, membershipAlias, profileAlias, shortcutKeys]);
  const shortcutLabels = shortcuts.map((item) => destinationLabel(item));
  const shortcutWords = shortcutLabels.flatMap(label => label.split(/\s+/u)).join('\n');
  // Record 14723: Bold Text widens words without changing the text size, so it
  // is part of what a measurement was taken for.
  const measurementKey = `${windowSize.fontScale}:${boldText ? 'bold' : 'regular'}:${shortcutWords}`;
  const measuredWordWidth = wordMeasurement?.key === measurementKey ? wordMeasurement.width : undefined;
  const availableWidth = railWidth ?? Math.max(56, width - 2 * spacing.lg);
  const measuredColumns = shortcutRailColumns(availableWidth, measuredWordWidth);
  const pixelRatio = windowSize.scale || 1;
  // Yoga wraps on strict float32 overflow. Round down so the fourth cell
  // cannot spill onto its own row at a fractional drawer width.
  const cellWidthFor = (columns: ShortcutRailColumns) => Math.floor((availableWidth - (columns - 1) * spacing.sm) / columns * pixelRatio) / pixelRatio;
  // At accessibility XXXL even a full row cannot fit Administración. Grow
  // with the system size up to the exact whole-word fit, as WordFitText does
  // elsewhere, without shrinking the base font or clipping the label.
  const labelScaleLimit = measuredWordWidth !== undefined && measuredWordWidth + 2 > availableWidth
    ? Math.max(1, windowSize.fontScale * (availableWidth - 2) / measuredWordWidth)
    : undefined;
  // Record 14723: each label is laid out, hidden, at the width its cell would
  // have in four and in two columns before the row is drawn. The row takes
  // the most columns at which no label breaks inside a word; until every
  // reading for this set of labels, text size, Bold Text and width is in, it
  // keeps the one-column safe start, so it never shows more columns than its
  // labels fit, not even for one frame after a Customize edit.
  const cellKey = `${measurementKey}:${availableWidth}:${labelScaleLimit ?? ''}`;
  const cellBreaks = cellReadings?.key === cellKey ? cellReadings.breaks : {};
  const cellColumns = cellRailColumns(shortcutLabels.length, cellBreaks);
  const railCapKey = `${cellKey}`;
  const fitColumns: ShortcutRailColumns = Math.min(measuredColumns, cellColumns) as ShortcutRailColumns;
  const railColumns = railCap?.key === railCapKey && railCap.columns < fitColumns ? railCap.columns : fitColumns;
  const railCellWidth = cellWidthFor(railColumns);
  // Record 14723: the Customize label's line is the rail less the pill's
  // padding, its 16pt icon and the gap.
  const editLabel = editingShortcuts ? t("Done") : t("Customize");
  const editFit = wordFitDraw([editLabel], styles.railEditLabel, availableWidth - 2 * spacing.md - 16 - spacing.xs, windowSize.fontScale);
  const addableShortcuts = useMemo(() => {
    const chosen = new Set(shortcuts.map((item) => item.key));
    return allItems.filter((item) => !chosen.has(item.key));
  }, [allItems, shortcuts]);

  function persistShortcuts(next: string[]) {
    setShortcutKeys(next);
    void SecureStore.setItemAsync(shortcutStoreKey, JSON.stringify(next)).catch(() => undefined);
  }
  const visible = useMemo(() => {
    // A destination is shown once. Searching uses the full directory and
    // hides the rail, so a pinned destination remains searchable too.
    const searching = Boolean(query.trim());
    const seen = new Set(searching ? [] : shortcuts.map(item => item.key));
    const aliasMatches = searching && membershipAlias && nativeFeatureMatches(membershipAlias, query);
    const chapterMatches = searching && chapterTerm && featureNameHolds(chapterLabel, query);
    const casesMatch = searching && casesLabel && featureNameHolds(casesLabel, query);
    const rightsMatch = searching && rightsLabel && featureNameHolds(rightsLabel, query);
    const accountMatches = searching && (featureNameHolds(accountLabel, query)
      || (profileAlias && nativeFeatureMatches(profileAlias, query)));
    return drawerGroups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => {
          if (seen.has(item.key)) return false;
          if (searching && !(item.key === 'admin-access' && aliasMatches)
            && !(item === chapter && chapterMatches) && !(item === cases && casesMatch)
            && !(item === rights && rightsMatch) && !(item === account && accountMatches)
            && !nativeFeatureMatches(item, query)) return false;
          seen.add(item.key);
          return true;
        }),
      }))
      .filter((group) => group.items.length > 0);
  }, [account, accountLabel, cases, casesLabel, chapter, chapterLabel, chapterTerm, drawerGroups, membershipAlias, profileAlias, query, rights, rightsLabel, shortcuts]);
  // Record 14723 (pull request 14727): before a row reports its width, its
  // label line is the card's width less what the row draws beside the label:
  // the card's two hairlines, the row's padding, the 36pt icon, two gaps and
  // the 18pt chevron. The first frame never draws at the uncapped size.
  const rowLineEstimate = Math.floor(availableWidth - 2 * StyleSheet.hairlineWidth - 2 * spacing.md - 36 - 2 * spacing.md - 18);
  const rowFit = wordFitDraw(visible.flatMap((group) => group.items.map((item) => destinationLabel(item))), styles.rowLabel, rowLineWidth || rowLineEstimate, windowSize.fontScale);
  // Record 14763: a heading takes the whole rail line (the head row wraps the
  // Customize pill below it), and every group name shares one size.
  const railHeadingFit = wordFitDraw([t("Shortcuts")], styles.railHeading, availableWidth, windowSize.fontScale, 'caps');
  const groupLabelFit = wordFitDraw(visible.map((group) => catalogLabel(group.label)), styles.groupLabel, availableWidth, windowSize.fontScale, 'caps');

  return (
    <View style={{ width, height: '100%', backgroundColor: theme.muted }}>
      {/* BUG-UNIONGROUND-AUDIT-APPS-TEXT-CUT-OFF-20261207 (#12780,
          ios-advisor-412, ios-coordinator-168, ios-steward-294): the list
          started below the status bar with its own clipped edge, so a
          scrolled card was cut flat under an empty band. The scroll view now
          runs to the screen's top edge and the status bar space is the
          content's own padding: at rest nothing moves, and a scrolled card
          passes under the clock whole (the no-band rule). */}
      <ScrollView
        style={styles.fill}
        contentContainerStyle={[styles.page, { minHeight: height - bottomPad, paddingTop: topPad, paddingBottom: bottomPad + spacing.lg }]}
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        nestedScrollEnabled
        directionalLockEnabled
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        accessibilityLabel={t("All tools")}
      >
        {/* BUG-UG-NATIVE-IOS-PILLS-KEEP-LAUNCH-TEXT-SIZE-FRAME-20261103:
            the drawer sits outside Screen's relayout, so a text size lowered
            while the app was open left the Customize pill in the frame it
            measured at launch. The content mounts again at a size change; the
            search text and the shortcut choices are held above it. */}
        <FontScaleRelayout>
          <View style={styles.brandBlock}>
            {/* The close control is a cross, not a chevron: every row below uses
                a chevron to mean "open", so the same glyph meaning "close" here
                was the one ambiguous affordance in the drawer. */}
            <Pressable accessibilityRole="button" accessibilityLabel={t("Close and return to home")} onPress={onHome} style={styles.brand}>
              <View style={styles.wordmarkRow}>
              <BrandMark size={28} />
              <Text style={[styles.wordmark, { color: theme.foreground }]}>Union Ground</Text>
            </View>
              <View style={[styles.homeAffordance, { backgroundColor: theme.secondary }]}>
                <Ionicons name="close" size={20} color={theme.secondaryForeground} />
              </View>
            </Pressable>
          </View>
          {!query.trim() ? <View style={styles.railBlock} onLayout={(event) => { setRailWidth(event.nativeEvent.layout.width); }}>
            <View style={styles.railMeasure} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Text
                key={measurementKey}
                style={styles.railLabel}
                onTextLayout={(event) => {
                  const measured = Math.max(0, ...event.nativeEvent.lines.map(line => line.width));
                  if (measured > 0) setWordMeasurement(current => current?.key === measurementKey && current.width === measured ? current : { key: measurementKey, width: measured });
                }}
              >{shortcutWords}</Text>
              {RAIL_CELL_COLUMNS.flatMap((columns) => shortcutLabels.map((label, index) => (
                <Text
                  key={`${cellKey}:${columns}:${index}`}
                  style={[styles.railLabel, { width: cellWidthFor(columns) }]}
                  maxFontSizeMultiplier={labelScaleLimit}
                  onTextLayout={(event) => {
                    const id = cellReadingId(columns, index);
                    const breaks = breaksInsideWord(label, event.nativeEvent.lines);
                    setCellReadings((current) => {
                      const base = current?.key === cellKey ? current.breaks : {};
                      return base[id] === breaks ? current : { key: cellKey, breaks: { ...base, [id]: breaks } };
                    });
                  }}
                >{label}</Text>
              )))}
            </View>
            <View style={styles.railHead}>
              <Text allowFontScaling={railHeadingFit.allowFontScaling} style={[styles.railHeading, { color: theme.mutedForeground }, railHeadingFit.style]}>{t("Shortcuts")}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={editingShortcuts ? t("Done customizing shortcuts") : t("Customize shortcuts")}
                onPress={() => { void haptics.select(); setEditingShortcuts((value) => !value); }}
                style={({ pressed }) => [styles.railEdit, { backgroundColor: theme.secondary, opacity: pressed ? 0.9 : 1 }]}
              >
                <Ionicons name={editingShortcuts ? 'checkmark' : 'options-outline'} size={16} color={theme.secondaryForeground} />
                <Text allowFontScaling={editFit.allowFontScaling} style={[styles.railEditLabel, { color: theme.secondaryForeground }, editFit.style]}>{editLabel}</Text>
              </Pressable>
            </View>
            {shortcuts.length ? (
              <View style={styles.rail} accessibilityRole="tablist" accessibilityLabel={t("Shortcuts")}>
                {shortcuts.map((item) => (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    accessibilityLabel={editingShortcuts ? t('Remove {name} shortcut', { name: destinationLabel(item) }) : destinationLabel(item)}
                    onPress={() => {
                      if (editingShortcuts) {
                        void haptics.select();
                        persistShortcuts(shortcuts.map((entry) => entry.key).filter((key) => key !== item.key));
                        return;
                      }
                      void haptics.impact();
                      openDestination(item.href);
                    }}
                    style={({ pressed }) => [styles.railItem, { width: railCellWidth, opacity: pressed ? 0.82 : 1 }]}
                  >
                    <View style={[styles.railCircle, { backgroundColor: theme.card, borderColor: theme.border }]}>
                      <Ionicons name={destinationIcon(item.href, functionIcons[item.icon])} size={22} color={theme.primary} />
                      {editingShortcuts ? (
                        <View style={[styles.railRemove, { backgroundColor: theme.destructive }]} accessibilityElementsHidden>
                          <Ionicons name="remove" size={12} color={theme.destructiveForeground} />
                        </View>
                      ) : null}
                    </View>
                    <Text
                      style={[styles.railLabel, { width: '100%', color: theme.foreground }]}
                      maxFontSizeMultiplier={labelScaleLimit}
                      onTextLayout={(event) => {
                        if (railColumns > 1 && breaksInsideWord(destinationLabel(item), event.nativeEvent.lines)) setRailCap({ key: railCapKey, columns: narrowerRail(railColumns) });
                      }}
                    >{destinationLabel(item)}</Text>
                  </Pressable>
                ))}
              </View>
            ) : <Body muted>{t("No shortcuts selected. Add up to four below.")}</Body>}
            {editingShortcuts ? (
              <View style={styles.railChoices}>
                {addableShortcuts.map((item) => {
                  const full = shortcuts.length >= MAX_SHORTCUTS;
                  return (
                    <ReasonedPressable
                      key={item.key}
                      accessibilityRole="button"
                      accessibilityLabel={t('Add {name} shortcut', { name: destinationLabel(item) })}
                      accessibilityState={{ disabled: full }}
                      disabled={full} disabledReason={t('Remove a shortcut to add another (limit {count}).', { count: MAX_SHORTCUTS })} reasonShown
                      onPress={() => {
                        void haptics.select();
                        persistShortcuts([...shortcuts.map((entry) => entry.key), item.key]);
                      }}
                      style={({ pressed }) => [styles.railChoice, {
                        backgroundColor: full ? theme.muted : theme.card,
                        borderColor: theme.border,
                        opacity: pressed && !full ? 0.82 : 1,
                      }]}
                    >
                      <Ionicons name="add" size={14} color={full ? theme.mutedForeground : theme.primary} />
                      <Text style={[styles.railChoiceLabel, { color: full ? theme.mutedForeground : theme.foreground }]}>{destinationLabel(item)}</Text>
                    </ReasonedPressable>
                  );
                })}
                {shortcuts.length >= MAX_SHORTCUTS ? <Body muted>{t('Remove a shortcut to add another (limit {count}).', { count: MAX_SHORTCUTS })}</Body> : null}
              </View>
            ) : null}
          </View> : null}
          <SearchField value={query} onChangeText={setQuery} placeholder={t("Search")} accessibilityLabel={t("Search features")} />
          {visible.map((group) => (
            <View key={group.key} style={styles.group}>
              <Text allowFontScaling={groupLabelFit.allowFontScaling} style={[styles.groupLabel, { color: theme.mutedForeground }, groupLabelFit.style]}>{catalogLabel(group.label)}</Text>
              <HighlightList style={[styles.groupCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
                {group.items.map((item, index) => (
                  <HighlightRow key={item.key}>
                    {index > 0 ? <View style={[styles.rowDivider, { backgroundColor: theme.border }]} /> : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={destinationLabel(item)}
                      onPress={() => { void haptics.select(); openDestination(item.href); }}
                      style={styles.row}
                    >
                      <View style={[styles.rowIcon, { backgroundColor: theme.secondary }]}>
                        <Ionicons name={destinationIcon(item.href, functionIcons[item.icon])} size={20} color={theme.primary} />
                      </View>
                      <Text
                        onLayout={(event) => { const width = Math.round(event.nativeEvent.layout.width); setRowLineWidth((current) => (current === width ? current : width)); }}
                        allowFontScaling={rowFit.allowFontScaling}
                        style={[styles.rowLabel, { color: theme.foreground }, rowFit.style]}
                      >{destinationLabel(item)}</Text>
                      <Ionicons name="chevron-forward" size={18} color={theme.mutedForeground} accessibilityElementsHidden />
                    </Pressable>
                  </HighlightRow>
                ))}
              </HighlightList>
            </View>
          ))}
          {query.trim().length > 0 && visible.length === 0 ? (
            <View style={styles.noResults}>
              <Body muted>{t("No features match that search.")}</Body>
            </View>
          ) : null}
          {footer}
        </FontScaleRelayout>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: 'hidden' },
  page: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.xl },
  brandBlock: { gap: spacing.xs },
  brand: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  homeAffordance: { width: 40, height: 40, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  wordmarkRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 1 },
  wordmark: { fontSize: 20, lineHeight: 26, ...typeface.name, letterSpacing: -0.3 },
  railBlock: { gap: spacing.md },
  railHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  railHeading: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong, letterSpacing: 0.4, textTransform: 'uppercase' },
  railEdit: { minHeight: minimumTouchTarget, maxWidth: '100%', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radii.pill, flexDirection: 'row', gap: spacing.xs, alignItems: 'center', justifyContent: 'center' },
  railEditLabel: { fontSize: 14, lineHeight: 18, ...typeface.controlStrong, flexShrink: 1 },
  railRemove: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  railChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  railChoice: {
    minHeight: minimumTouchTarget, // iOS review 2026-09-13 D2: 34pt chips were below the 48pt floor
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
  },
  railChoiceLabel: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  // Record 14723: no height and no clip. In a zero-height clipped box iOS laid
  // a hidden label out in one truncated line ("Votaciones" read as one line at
  // a cell 11 pt narrower than the word), so a reading never showed the break
  // the drawn label made, and the word measurement read short at large sizes.
  railMeasure: { position: 'absolute', top: 0, left: 0, width: 10000, opacity: 0 },
  rail: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: spacing.sm },
  railItem: { flexShrink: 0, alignItems: 'center', gap: spacing.sm, minHeight: minimumTouchTarget },
  railCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    // The deck is a level-3 surface (brief §A): its own contents are flat, so
    // the shortcut circles separate by hairline and fill, never by a level-1
    // card shadow that would compete with the drawer's elevation.
    ...elevation.level0,
  },
  railLabel: { fontSize: 11, lineHeight: 14, ...typeface.controlStrong, textAlign: 'center' },
  group: { gap: spacing.xs },
  groupLabel: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong, letterSpacing: 0.4, textTransform: 'uppercase', marginBottom: spacing.xs },
  groupCard: {
    borderRadius: radii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    // Nested radii: the first and last icon tiles sat almost tangent to the
    // card's 24pt corner arc. A little vertical padding keeps the inner
    // corners clear of the outer curve.
    paddingVertical: spacing.xs,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: spacing.md + 36 + spacing.md,
    // Inset on both sides: a rule that stopped short of the icon but ran under
    // the chevron to the card edge read as asymmetric.
    marginRight: spacing.md,
  },
  row: {
    minHeight: minimumTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowLabel: { flex: 1, fontSize: 16, lineHeight: 22, ...typeface.controlStrong },
  noResults: { alignItems: 'center', paddingVertical: spacing.xxl },
});
